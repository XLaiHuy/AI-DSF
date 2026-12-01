import { relevantArticleWhere } from '../radar/legal-feed'
import { Controller, Get, Header, Optional } from '@nestjs/common'
import { Prisma } from '@prisma/client'
import { handoffRoutes, ROUTES } from '@fincopilot/shared-types'
import { PrismaService } from '../../common/prisma.service'
import { homeMarketCacheKey, publicRadarCacheControl } from '../../common/public-cache-keys'
import { RedisService } from '../../common/redis.service'
import { activeCatalogRates } from '../survey-calc/product-catalog'
import { sourceBackedRateDelta } from '../radar/radar-source-grounding'

const categoryBenchmarkLabels: Record<string, string> = {
  UNSECURED_LOAN: 'Vay tín chấp',
  SECURED_LOAN: 'Vay thế chấp',
  SAVING: 'Tiết kiệm',
  ACCUMULATION: 'Tích lũy',
  OPEN_FUND: 'Quỹ mở',
}

function proxyImageUrl(imageUrl: string | null | undefined): string | null {
  if (!imageUrl) return null
  try {
    const parsed = new URL(imageUrl)
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return null
    return `/api/v1/radar/image-proxy?url=${encodeURIComponent(parsed.toString())}`
  } catch {
    return null
  }
}

function estimateReadMinutes(title: string): number {
  const words = title.trim().split(/\s+/).length
  return Math.max(2, Math.min(6, Math.round(words / 4)))
}

function medianOf(values: Prisma.Decimal[]) {
  const sorted = [...values].sort((a, b) => a.comparedTo(b))
  const mid = Math.floor(sorted.length / 2)
  return (sorted.length % 2 ? sorted[mid] : sorted[mid - 1].plus(sorted[mid]).div(2)).toNumber()
}

@Controller('home')
export class HomeController {
  constructor(private readonly prisma: PrismaService, @Optional() private readonly redis?: RedisService) {}

  @Get('market')
  @Header('Cache-Control', publicRadarCacheControl)
  async market() {
    const cached = await this.redis?.readVersionedJson<Awaited<ReturnType<HomeController['loadMarket']>>>(homeMarketCacheKey)
    if (cached?.value) return cached.value
    const market = await this.loadMarket()
    if (cached) await this.redis?.writeVersionedJson(homeMarketCacheKey, cached.version, market, 60)
    return market
  }

  private async loadMarket() {
    const select = {
      id: true,
      title: true,
      summaryText: true,
      imageUrl: true,
      publishedAt: true,
      categories: { select: { categoryCode: true } },
      sources: {
        take: 1,
        select: { source: { select: { name: true } } },
      },
      impactAnalyses: {
        where: { analysisMode: 'GENERAL', profileId: null },
        orderBy: { createdAt: 'desc' },
        take: 1,
        select: { suggestedRateDelta: true, aiAssessmentJson: true },
      },
    } as const
    const orderBy = [{ publishedAt: { sort: 'desc', nulls: 'last' } }, { createdAt: 'desc' }] as const
    const [alerts, withImages, activeProducts] = await Promise.all([
      this.prisma.threatAlert.findMany({
        where: { verificationStatus: 'VERIFIED', publishedAt: { not: null } },
        orderBy: [{ publishedAt: 'desc' }, { id: 'asc' }],
        take: 3,
        select: {
          id: true,
          tacticSummary: true,
          preventionGuidance: true,
          publishedAt: true,
          evidence: {
            take: 1,
            select: { articleSource: { select: { source: { select: { name: true } }, article: { select: { imageUrl: true } } } } },
          },
        },
      }),
      this.prisma.marketArticle.findMany({
        where: { ...relevantArticleWhere, feedStatus: 'ACTIVE', duplicateOfId: null, imageUrl: { not: null } },
        orderBy: [...orderBy],
        select,
        take: 10,
      }),
      this.prisma.financialProduct.findMany({
        where: activeCatalogRates(),
        select: { effectiveDate: true, institution: { select: { name: true } }, productCategory: true, nominalRateMin: true, nominalRateMax: true },
      }),
    ])

    const remaining = Math.max(0, 6 - withImages.length)
    const fallback = remaining > 0 ? await this.prisma.marketArticle.findMany({
      where: { ...relevantArticleWhere, feedStatus: 'ACTIVE', duplicateOfId: null, imageUrl: null },
      orderBy: [...orderBy],
      select,
      take: remaining,
    }) : []

    const combined = [...withImages, ...fallback]
    const articles = combined.slice(0, 6).map(({ id, title, publishedAt, categories, sources, imageUrl }) => ({
      id,
      title,
      publishedAt,
      imageUrl,
      proxyUrl: proxyImageUrl(imageUrl),
      sourceName: sources[0]?.source.name ?? null,
      categories: categories.map(({ categoryCode }) => categoryCode),
    }))

    const trendingCandidates = [...withImages, ...fallback].slice(0, 2)
    const trending = trendingCandidates.map((item, index) => {
      const cats = item.categories.map(({ categoryCode }) => categoryCode)
      const analysis = item.impactAnalyses[0]
      const assessmentText = analysis?.aiAssessmentJson && typeof analysis.aiAssessmentJson === 'object' && 'text' in analysis.aiAssessmentJson
        ? String((analysis.aiAssessmentJson as { text?: unknown }).text ?? '')
        : null
      const suggestedRateDelta = sourceBackedRateDelta(item, analysis)
      return {
        rank: (index === 0 ? 1 : 2) as 1 | 2,
        id: item.id,
        title: item.title,
        summary: assessmentText ? assessmentText.slice(0, 180) : null,
        imageUrl: item.imageUrl,
        proxyUrl: proxyImageUrl(item.imageUrl),
        sourceName: item.sources[0]?.source.name ?? null,
        publishedAt: item.publishedAt,
        readMinutes: estimateReadMinutes(item.title),
        categories: cats,
        suggestedRateDelta,
        trendReason: cats.includes('FINANCIAL_FRAUD')
          ? 'Cảnh báo an toàn tài chính đáng chú ý'
          : suggestedRateDelta
            ? `Biến động lãi suất ${suggestedRateDelta} điểm %`
            : 'Tin tài chính nổi bật mới ghi nhận',
      }
    })

    const alertItems = alerts.map((item) => {
      const alertImg = item.evidence[0]?.articleSource.article.imageUrl ?? null
      return {
        id: item.id,
        kind: 'ALERT' as const,
        title: item.tacticSummary,
        badge: 'Cảnh báo Scam · Đã xác minh',
        imageUrl: alertImg,
        proxyUrl: proxyImageUrl(alertImg),
        sourceName: item.evidence[0]?.articleSource.source.name ?? 'Radar FinCopilot',
        publishedAt: item.publishedAt,
        handoffHref: handoffRoutes.radarAlertToForensic({
          alertId: item.id,
          summary: item.tacticSummary.trim().slice(0, 500) || undefined,
        }),
      }
    })

    const focusArticles = combined.filter((item) => item.categories.some(({ categoryCode }) => ['FINANCIAL_FRAUD', 'INTEREST_RATE', 'INFLATION'].includes(categoryCode)))
    const focusIds = new Set(focusArticles.map(({ id }) => id))
    const railPool = [...focusArticles, ...combined.filter(({ id }) => !focusIds.has(id))]
    const financeFocusArticles = railPool
      .slice(0, Math.max(0, 6 - alertItems.length))
      .map((item) => {
        const cats = item.categories.map(({ categoryCode }) => categoryCode)
        const isFraud = cats.includes('FINANCIAL_FRAUD')
        const delta = sourceBackedRateDelta(item, item.impactAnalyses[0])
        return {
          id: item.id,
          kind: (isFraud ? 'SCAM_NEWS' : 'FINANCE_NEWS') as 'SCAM_NEWS' | 'FINANCE_NEWS',
          title: item.title,
          badge: isFraud ? 'Tin lừa đảo' : 'Tài chính · Lãi suất',
          imageUrl: item.imageUrl,
          proxyUrl: proxyImageUrl(item.imageUrl),
          sourceName: item.sources[0]?.source.name ?? null,
          publishedAt: item.publishedAt,
          handoffHref: isFraud
            ? ROUTES.radarArticle(item.id)
            : delta
              ? handoffRoutes.radarToSurvey({ shockDelta: delta, articleId: item.id })
              : ROUTES.radarArticle(item.id),
        }
      })

    const grouped = new Map<string, { mins: Prisma.Decimal[]; maxes: Prisma.Decimal[]; latest: Date; names: Set<string> }>()
    for (const row of activeProducts) {
      const bucket = grouped.get(row.productCategory) ?? { mins: [], maxes: [], latest: row.effectiveDate, names: new Set<string>() }
      bucket.names.add(row.institution.name)
      if (row.effectiveDate > bucket.latest) bucket.latest = row.effectiveDate
      bucket.mins.push(new Prisma.Decimal(row.nominalRateMin.toString()))
      bucket.maxes.push(new Prisma.Decimal(row.nominalRateMax.toString()))
      grouped.set(row.productCategory, bucket)
    }
    const marketRates = [...grouped.entries()].map(([category, { mins, maxes, latest, names }]) => ({
      category,
      label: categoryBenchmarkLabels[category] ?? category,
      group: category.endsWith('_LOAN') ? 'LOAN' : 'INVESTMENT',
      latestEffectiveDate: latest.toISOString().slice(0, 10), institutions: [...names].sort(),
      minRatePct: Prisma.Decimal.min(...mins).toNumber(),
      medianRatePct: medianOf(mins),
      maxRatePct: Prisma.Decimal.max(...maxes).toNumber(),
      sampleCount: mins.length,
    }))

    const latestAlert = alerts[0]
      ? {
          id: alerts[0].id,
          tacticSummary: alerts[0].tacticSummary,
          preventionGuidance: alerts[0].preventionGuidance,
          publishedAt: alerts[0].publishedAt,
        }
      : null

    return {
      alert: latestAlert,
      articles,
      trending,
      scamFinanceRail: [...alertItems, ...financeFocusArticles].slice(0, 6),
      marketRates,
    }
  }
}
