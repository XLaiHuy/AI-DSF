import { createHash, randomUUID } from 'node:crypto'
import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq'
import { BadRequestException, Injectable, Logger, NotFoundException, OnModuleInit, Optional } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { Prisma, type ArticleImpactAnalysis } from '@prisma/client'
import type { Job, Queue } from 'bullmq'
import { z } from 'zod'
import { PrismaService } from '../../common/prisma.service'
import { homeMarketCacheKey, radarHighlightsCacheKey, radarSpotlightCacheKey } from '../../common/public-cache-keys'
import { RedisService } from '../../common/redis.service'
import { RadarImageCache } from './radar-image-cache'
import { ProfileAuthService } from '../profile-auth/profile-auth.service'
import { AiGatewayService } from '../ai-gateway/ai-gateway.service'
import { AI_TASK_SCHEMAS, RadarDailyBriefRequestSchema } from '@fincopilot/shared-types'
import type { SessionContext, ThreatTrendsQuery, ThreatTrendsResponse } from '@fincopilot/shared-types'
import { fetchPublicDocument, fetchPublicImage } from '../admin/threat-safety'
import { attachThreatDraft, publicThreatAlertWhere } from '../forensic/threat-draft'
import { ThreatMemoryService } from '../forensic/threat-memory.service'
import { backfillThreatTaxonomy } from '../forensic/threat-taxonomy'
import { invalidateThreatTrends, readThreatTrends, threatTrendCacheKey } from './threat-trends'

import { relevantArticleWhere, relevantHeadline } from './legal-feed'
import { cleanArticleSummary, decodeArticleEntities, extractArticleExcerpt, extractArticleMetaSummary, looksEnglishAnalysis, redactArticlePii } from './radar-article-insight'
import { isSyndicationFeed } from './feed-source'
import { numericClaims, radarThreatCategory, sourceBackedRateDelta, sourceConfirmsRateDelta } from './radar-source-grounding'

const categoryKeywords: Record<string, string[]> = {
  INTEREST_RATE: ['lãi suất', 'lãi vay', 'lãi suất huy động', 'rate'],
  BANKING: ['ngân hàng', 'tín dụng', 'sbv', 'nhnn'],
  MARKET: ['chứng khoán', 'thị trường', 'kinh tế', 'cổ phiếu'],
  INFLATION: ['lạm phát', 'cpi', 'giá tiêu dùng', 'sức mua', 'chi phí sinh hoạt'],
  POLICY: ['chính sách', 'nghị định', 'thông tư', 'điều hành'],
  FINANCIAL_FRAUD: ['lừa đảo', 'giả mạo', 'phishing', 'ncsc', 'cảnh báo'],
}


type FeedEntry = { title: string; url: string; publishedAt: Date | null; description: string; imageUrl: string | null }
type ImpactArticle = Prisma.MarketArticleGetPayload<{ include: { sources: { include: { source: true } } } }>
type ImpactLoan = {
  institutionName: string | null
  loanCategory: string
  rateType: string
  remainingPrincipalVnd: string
  annualRatePct: string
  remainingTermMonths: number
  promoRemainingMonths: number | null
  postPromoAnnualRatePct: string | null
}
type ImpactProfile = {
  id: string | null
  userId: string
  primaryGoal: string | null
  riskAppetite: string | null
  monthlyIncomeVnd: string | null
  monthlyExpenseVnd: string | null
  existingDebtPaymentVnd: string | null
  liquidSavingsVnd: string | null
  loans: ImpactLoan[]
}
type ImpactResult = Pick<ArticleImpactAnalysis, 'extractedFactsJson' | 'aiAssessmentJson' | 'createdAt'> & {
  suggestedRateDelta: string | ArticleImpactAnalysis['suggestedRateDelta']
}
const impactAssessment = z.object({ text: z.string(), actionItems: z.array(z.string()).max(3).optional(), contextStamp: z.string().optional() })
const impactFacts = z.array(z.string())
const safeImpactText = (value: string) => redactArticlePii(value, { maskNames: false })

function impactStamp(article: Pick<ImpactArticle, 'title' | 'summaryText'>, profile: ImpactProfile | null, hasBody = false) {
  return createHash('sha256').update(JSON.stringify([
    'v3',
    hasBody,
    article.title,
    article.summaryText ?? null,
    profile?.primaryGoal ?? null,
    profile?.riskAppetite ?? null,
    profile?.monthlyIncomeVnd ?? null,
    profile?.monthlyExpenseVnd ?? null,
    profile?.existingDebtPaymentVnd ?? null,
    profile?.liquidSavingsVnd ?? null,
    profile?.loans ?? [],
  ])).digest('hex')
}

function usableImpact(row: ArticleImpactAnalysis | null | undefined, contextStamp: string | readonly string[]) {
  if (!row) return false
  const facts = impactFacts.safeParse(row.extractedFactsJson).data
  const assessment = impactAssessment.safeParse(row.aiAssessmentJson).data
  const stamps = typeof contextStamp === 'string' ? [contextStamp] : contextStamp
  return Boolean(facts && assessment?.text.trim() && !looksEnglishAnalysis(facts, assessment.text, assessment.actionItems)
    && assessment.contextStamp && stamps.includes(assessment.contextStamp))
}
const dayMs = 86_400_000

const VIETNAM_OFFSET = '+07:00'
const recommendationConsentSchema = z.strictObject({
  includeProfileGoal: z.boolean().default(false),
  includeSurveyTopics: z.boolean().default(false),
  includeForensicHistory: z.boolean().default(false),
})

type BriefCandidate = {
  id: string
  kind: 'ARTICLE' | 'ALERT'
  title: string
  publishedAt: Date | null
  updatedAt: Date
  categories: string[]
  verificationStatus: string | null
  sources: Array<{ sourceName: string; sourceTitle: string; url: string; sourcePublishedAt: Date | null }>
  sourceFacts: string[]
}
type BriefBaseLine = { referenceId: string; summary: string; interpretation: string | null; generatedByAi: boolean }
type BriefBase = { status: 'AI_SUMMARY' | 'SOURCE_FALLBACK' | 'EMPTY'; items: BriefBaseLine[]; updatedAt: string }

function validHttpsUrl(value: string): boolean {
  try { const url = new URL(value); return url.protocol === 'https:' && !url.username && !url.password } catch { return false }
}

function briefInclusionReason(candidate: BriefCandidate): string {
  if (candidate.kind === 'ALERT' && candidate.verificationStatus === 'VERIFIED') return 'Cảnh báo đã xác minh, được ưu tiên theo ngày công bố.'
  if (candidate.kind === 'ALERT') return 'Cảnh báo có dẫn chứng; trạng thái xác minh được hiển thị riêng.'
  if (candidate.categories.includes('FINANCIAL_FRAUD')) return 'Bài viết về dấu hiệu lừa đảo; không đồng nghĩa cảnh báo đã xác minh.'
  return 'Tin tài chính được chọn theo chủ đề và thời điểm công bố.'
}

function vnDay(value = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(value)
  const fields = Object.fromEntries(parts.map((part) => [part.type, part.value]))
  return `${fields.year}-${fields.month}-${fields.day}`
}

function vnDayLabel(day: string): string {
  const [year, month, date] = day.split('-')
  return `${date}/${month}/${year}`
}

export function dateOnly(value: string, endOfDay = false): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new BadRequestException('Ngày phải theo định dạng YYYY-MM-DD.')
  if (!Number.isFinite(new Date(`${value}T00:00:00Z`).getTime()) || new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) !== value) throw new BadRequestException('Ngày lọc không hợp lệ.')
  const date = new Date(`${value}T00:00:00${VIETNAM_OFFSET}`)
  if (endOfDay) date.setTime(date.getTime() + 86_400_000)
  return date
}

function todayInVietnam(): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date())
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]))
  return `${values.year}-${values.month}-${values.day}`
}

const trackingImageUrl = /(?:1x1|pixel|spacer|blank\.gif|clear\.gif|doubleclick|scorecardresearch|beacon)/i

function decodeEntities(value: string): string {
  return decodeArticleEntities(value).trim()
}

function normalizeHttpsImageUrl(candidate: string | undefined | null, base: string): string | null {
  if (!candidate) return null
  const decoded = decodeEntities(candidate)
  if (!decoded || /^data:/i.test(decoded) || trackingImageUrl.test(decoded)) return null
  try {
    const image = new URL(decoded, base)
    if (image.protocol !== 'https:' || image.username || image.password) return null
    return image.toString()
  } catch {
    return null
  }
}

function extractHtmlImageCandidate(block: string): string | undefined {
  const sections = [
    /<content:encoded\b[^>]*>([\s\S]*?)<\/content:encoded>/i.exec(block)?.[1],
    /<description\b[^>]*>([\s\S]*?)<\/description>/i.exec(block)?.[1],
    /<summary\b[^>]*>([\s\S]*?)<\/summary>/i.exec(block)?.[1],
    block,
  ].filter((part): part is string => Boolean(part))
  for (const section of sections) {
    const html = section.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
      .replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&quot;/gi, '"').replace(/&#39;/gi, "'")
    for (const [, attrs] of html.matchAll(/<img\b([^>]*)>/gi)) {
      if (/\b(?:width|height)\s*=\s*["']?(?:0|1)["']?(?:\s|$)/i.test(attrs)) continue
      const src = /\b(?:data-src|data-original|src)\s*=\s*["']([^"']+)["']/i.exec(attrs)?.[1]
      if (src && !/^data:/i.test(src) && !trackingImageUrl.test(src)) return src
    }
  }
  return undefined
}

export function extractOgImageUrl(html: string, pageUrl: string): string | null {
  for (const [, attrs] of html.matchAll(/<meta\b([^>]*)>/gi)) {
    const key = /\b(?:property|name)\s*=\s*["'](og:image(?::secure_url)?|twitter:image(?::src)?)["']/i.exec(attrs)?.[1]
    if (!key) continue
    const content = /\bcontent\s*=\s*["']([^"']+)["']/i.exec(attrs)?.[1]
    const resolved = normalizeHttpsImageUrl(content, pageUrl)
    if (resolved) return resolved
  }
  return null
}

export function articleImageUrl(block: string, endpoint: string): string | null {
  const mediaElement = /<(media:content|media:thumbnail|enclosure)\b([^>]*)>/i.exec(block)
  if (mediaElement?.[1].toLowerCase() === 'enclosure' && !/\btype=["']image\//i.test(mediaElement[2])) return null
  const mediaCandidate = (mediaElement?.[2] ? /\burl=["']([^"']+)["']/i.exec(mediaElement[2])?.[1] : undefined)
    ?? /<image\b[^>]*>[\s\S]*?<url[^>]*>([\s\S]*?)<\/url>[\s\S]*?<\/image>/i.exec(block)?.[1]
  const candidate = mediaCandidate ?? extractHtmlImageCandidate(block)
  return normalizeHttpsImageUrl(candidate, endpoint)
}

function decodeXml(value: string): string {
  return decodeArticleEntities(value.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ').trim()
}

function tagValue(block: string, name: string): string {
  return new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${name}>`, 'i').exec(block)?.[1] ?? ''
}

function tag(block: string, name: string): string {
  return decodeXml(tagValue(block, name))
}

function feedLink(raw: string, base: string) {
  if (!raw.trim()) return null
  try {
    const url = new URL(raw, base)
    return /^https?:$/u.test(url.protocol) && !url.username && !url.password ? url.toString() : null
  } catch {
    return null
  }
}

export function parseFeed(text: string, sourceType: string, endpoint: string): FeedEntry[] {
  const entries = [...text.matchAll(/<(item|entry)\b[^>]*>([\s\S]*?)<\/\1>/gi)].flatMap(([, type, block]) => {
    const atom = type.toLowerCase() === 'entry'
    const links = Array.from(block.matchAll(/<link\b([^>]+)>/gi), ([, attrs]) => ({
      rel: /(?:^|\s)rel\s*=\s*(["'])(.*?)\1/iu.exec(attrs)?.[2].toLowerCase() ?? '',
      url: feedLink(decodeArticleEntities(/(?:^|\s)href\s*=\s*(["'])(.*?)\1/iu.exec(attrs)?.[2] ?? ''), endpoint),
    }))
    const alternate = links.find(link => link.rel === 'alternate' && link.url)?.url
    const defaultLink = links.find(link => !link.rel && link.url)?.url
    const url = atom ? alternate ?? defaultLink : feedLink(tag(block, 'link'), endpoint) ?? alternate ?? defaultLink
    const title = tag(block, 'title')
    if (!url || !title) return []
    const dateTags = atom ? ['published', 'updated'] : ['pubDate', 'published', 'updated']
    const publishedAt = dateTags.map(name => new Date(tag(block, name))).find(date => Number.isFinite(date.getTime())) ?? null
    return [{
      title, url,
      publishedAt,
      description: cleanArticleSummary(tagValue(block, 'description') || tagValue(block, 'summary') || tagValue(block, 'content')) ?? '',
      imageUrl: articleImageUrl(block, endpoint),
    }]
  })
  if (entries.length || sourceType.toUpperCase() !== 'WEB') return entries.slice(0, 100)

  // Basic public-page fallback for the two official web sources; only article links are retained.
  return [...text.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)]
    .flatMap(([, href, label]) => {
      const url = feedLink(href, endpoint)
      const title = decodeXml(label)
      return url && title.length >= 18 && !url.includes('#')
        ? [{ title, url, publishedAt: null, description: '', imageUrl: null }] : []
    })
    .slice(0, 40)
}

function normalizeUrl(raw: string): string {
  const url = new URL(raw)
  url.hash = ''
  for (const key of [...url.searchParams.keys()]) if (/^(utm_|fbclid|gclid|ref)/i.test(key)) url.searchParams.delete(key)
  url.hostname = url.hostname.toLowerCase().replace(/^www\./, '')
  if (url.pathname.length > 1) url.pathname = url.pathname.replace(/\/+$/, '')
  return url.toString()
}

export function categoriesFor(text: string): string[] {
  const value = text.toLocaleLowerCase('vi')
  return Object.entries(categoryKeywords).filter(([, words]) => words.some((word) => value.includes(word))).map(([code]) => code)
}

@Processor('radar-ingestion')
@Injectable()
export class RadarService extends WorkerHost implements OnModuleInit {
  private readonly logger = new Logger(RadarService.name)
  private readonly imageCache = new RadarImageCache()
  private readonly dailyBriefCache = new Map<string, { expiresAt: number; value: BriefBase }>()
  private readonly dailyBriefInFlight = new Map<string, Promise<BriefBase>>()
  private readonly impactInFlight = new Map<string, Promise<ImpactResult>>()
  private readonly summaryInFlight = new Map<string, Promise<string | null>>()
  private readonly bodyInFlight = new Map<string, Promise<string | null>>()

  constructor(
    @InjectQueue('radar-ingestion') private readonly queue: Queue,
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly ai: AiGatewayService,
    private readonly profiles: ProfileAuthService,
    private readonly threatMemory: ThreatMemoryService,
    @Optional() private readonly redis?: RedisService,
  ) { super() }

  scheduler() { return this.queue.getJobScheduler('radar-periodic-scan') }

  async onModuleInit() {
    await this.queue.upsertJobScheduler('radar-periodic-scan', { every: 15 * 60_000 }, { name: 'fetch-all' })
    try {
      const updated = await backfillThreatTaxonomy(this.prisma)
      if (updated) {
        await invalidateThreatTrends(this.redis)
        this.logger.log({ event: 'threat_taxonomy_backfilled', updated })
      }
    } catch (error) {
      this.logger.warn({ event: 'threat_taxonomy_backfill_failed', code: error instanceof Error ? error.name : undefined })
    }
  }

  async process(job: Job<{ sourceKey?: string }>) {
    if (job.name !== 'fetch-all') return { skipped: true }
    const sources = await this.prisma.marketSource.findMany({
      where: { isActive: true, ...(job.data.sourceKey ? { sourceKey: job.data.sourceKey } : {}) },
      orderBy: { sourceKey: 'asc' },
    })
    const results: Array<Awaited<ReturnType<RadarService['fetchSource']>>> = []
    for (let index = 0; index < sources.length; index += 3) {
      results.push(...await Promise.all(sources.slice(index, index + 3).map(source => this.fetchSource(source))))
    }
    await Promise.all([
      this.redis?.invalidateVersionedJson(homeMarketCacheKey),
      this.redis?.del(radarHighlightsCacheKey),
      this.redis?.del(radarSpotlightCacheKey),
    ])
    return { results }
  }

  async enqueueFetch(sourceKey?: string) {
    const job = await this.queue.add('fetch-all', { sourceKey }, {
      jobId: sourceKey ? `manual-${sourceKey}-${Date.now()}` : `manual-all-${Date.now()}`,
      attempts: 1,
    })
    return { jobId: job.id, queued: true }
  }

  async getJob(jobId: string) {
    const job = await this.queue.getJob(jobId)
    if (!job) throw new NotFoundException('Không tìm thấy tác vụ quét.')
    return { jobId, state: await job.getState(), result: job.returnvalue ?? null, error: job.failedReason ?? null }
  }

  async listArticles(query: { category?: string; search?: string; cursor?: string; limit?: number; period?: string; year?: string; from?: string; to?: string }) {
    const requestedLimit = query.limit ?? 20
    if (!Number.isInteger(requestedLimit) || requestedLimit < 1 || requestedLimit > 50) throw new BadRequestException('Số tin mỗi trang phải từ 1 đến 50.')
    const take = requestedLimit
    let publishedAt: { gte?: Date; lt?: Date } | undefined
    if (query.period && (query.from || query.to || query.year)) throw new BadRequestException('Chỉ chọn một trong khoảng ngày, năm hoặc khoảng thời gian nhanh.')
    if (query.year && (query.from || query.to)) throw new BadRequestException('Không thể kết hợp chọn năm với khoảng ngày.')
    if (query.period) {
      const today = todayInVietnam()
      if (query.period === 'today') publishedAt = { gte: dateOnly(today), lt: dateOnly(today, true) }
      else if (query.period === '7d') publishedAt = { gte: new Date(dateOnly(today).getTime() - 6 * 86_400_000), lt: dateOnly(today, true) }
      else if (query.period === 'month') {
        const [year, month] = today.slice(0, 7).split('-').map(Number)
        const nextMonth = month === 12 ? `${year + 1}-01-01` : `${year}-${String(month + 1).padStart(2, '0')}-01`
        publishedAt = { gte: dateOnly(`${today.slice(0, 7)}-01`), lt: dateOnly(nextMonth) }
      }
      else throw new BadRequestException('Khoảng thời gian không được hỗ trợ.')
    } else if (query.year) {
      if (!/^\d{4}$/.test(query.year)) throw new BadRequestException('Năm phải gồm 4 chữ số.')
      publishedAt = { gte: dateOnly(`${query.year}-01-01`), lt: dateOnly(`${Number(query.year) + 1}-01-01`) }
    } else if (query.from || query.to) {
      const gte = query.from ? dateOnly(query.from) : undefined
      const lt = query.to ? dateOnly(query.to, true) : undefined
      if (gte && lt && gte >= lt) throw new BadRequestException('Ngày bắt đầu phải trước hoặc bằng ngày kết thúc.')
      publishedAt = { ...(gte ? { gte } : {}), ...(lt ? { lt } : {}) }
    }
    const where = {
      ...relevantArticleWhere, feedStatus: 'ACTIVE',
      ...(query.category ? { categories: { some: { categoryCode: query.category.toUpperCase() } } } : {}),
      ...(query.search ? { title: { contains: query.search, mode: 'insensitive' as const } } : {}),
      ...(publishedAt ? { publishedAt } : {}),
    }
    const rows = await this.prisma.marketArticle.findMany({
      where, take: take + 1, ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
      orderBy: [{ publishedAt: { sort: 'desc', nulls: 'last' } }, { id: 'desc' }],
      include: { categories: true, sources: { include: { source: true } } },
    })
    const hasMore = rows.length > take
    const items = rows.slice(0, take)
    const sources = await this.prisma.marketSource.findMany({ where: { isActive: true }, orderBy: { sourceKey: 'asc' } })
    return {
      items: items.map((row) => this.articleDto(row)),
      page: { limit: take, hasMore, nextCursor: hasMore ? items.at(-1)?.id ?? null : null },
      sources: sources.map((source) => ({ sourceKey: source.sourceKey, name: source.name, lastFetchStatus: source.lastFetchStatus, lastAttemptAt: source.lastAttemptAt, lastSuccessAt: source.lastSuccessAt })),
    }
  }

  async articleHighlights() {
    const cached = await this.redis?.getJson<Awaited<ReturnType<RadarService['loadHighlights']>>>(radarHighlightsCacheKey)
    if (cached) return cached
    const result = await this.loadHighlights()
    await this.redis?.setJson(radarHighlightsCacheKey, result, 120)
    return result
  }

  private async loadHighlights() {
    const rows = await this.prisma.marketArticle.findMany({
      where: { ...relevantArticleWhere, feedStatus: 'ACTIVE', publishedAt: { not: null } }, take: 80,
      orderBy: [{ publishedAt: 'desc' }, { id: 'desc' }],
      include: { categories: true, sources: { include: { source: true } } },
    })
    const ids = rows.map((row) => row.id)
    const evidence = ids.length ? await this.prisma.threatEvidence.findMany({
      where: { articleId: { in: ids }, threatAlert: { publishedAt: { not: null } } },
      select: { articleId: true, threatAlert: { select: { verificationStatus: true } } },
    }) : []
    const alertStates = new Map<string, string[]>()
    for (const item of evidence) alertStates.set(item.articleId, [...(alertStates.get(item.articleId) ?? []), item.threatAlert.verificationStatus])
    const now = Date.now()
    const ranked = rows.map((row) => {
      const dto = this.articleDto(row)
      const ageHours = row.publishedAt ? Math.max(0, (now - row.publishedAt.getTime()) / 3_600_000) : Number.POSITIVE_INFINITY
      const states = alertStates.get(row.id) ?? []
      const categories = row.categories.map((item) => item.categoryCode)
      const priorityReasons: string[] = []
      let score = ageHours <= 24 ? 30 : ageHours <= 24 * 7 ? 18 : ageHours <= 24 * 30 ? 8 : 0
      if (ageHours <= 24) priorityReasons.push('Công bố trong 24 giờ qua')
      else if (ageHours <= 24 * 7) priorityReasons.push('Công bố trong 7 ngày qua')
      if (states.includes('VERIFIED')) { score += 50; priorityReasons.push('Có cảnh báo liên quan đã xác minh') }
      else if (states.length) { score += 20; priorityReasons.push('Có cảnh báo liên quan, đang/chưa được xác minh') }
      if (categories.includes('FINANCIAL_FRAUD')) { score += 18; priorityReasons.push('Chủ đề phòng tránh lừa đảo') }
      if (categories.includes('INFLATION')) { score += 12; priorityReasons.push('Chủ đề lạm phát') }
      if (categories.includes('INTEREST_RATE')) { score += 10; priorityReasons.push('Chủ đề lãi suất') }
      const sourceCount = new Set(row.sources.map((item) => item.sourceId)).size
      if (sourceCount >= 2) { score += Math.min(sourceCount, 4) * 3; priorityReasons.push(`Được ${sourceCount} nguồn ghi nhận; chưa đánh giá tính độc lập`) }
      return { item: { ...dto, editorialPriority: score >= 35 ? 'HIGH' as const : 'STANDARD' as const, priorityReasons }, score }
    }).sort((a, b) => b.score - a.score
      || (new Date(b.item.publishedAt ?? 0).getTime() - new Date(a.item.publishedAt ?? 0).getTime()))
    return { items: ranked.slice(0, 8).map(({ item }) => item), ranking: 'recency + topic + published alert state + distinct source count; no popularity score' }
  }

  async dailyBrief(session: SessionContext, input: unknown) {
    const parsed = RadarDailyBriefRequestSchema.safeParse(input ?? {})
    if (!parsed.success) throw new BadRequestException('Tùy chọn bản tin cá nhân chưa hợp lệ.')
    const request = parsed.data
    const candidates = await this.dailyBriefCandidates()
    const day = vnDay()
    const fingerprint = createHash('sha256').update(JSON.stringify(candidates.map((item) => [item.id, item.updatedAt.toISOString(), item.verificationStatus, item.sourceFacts, item.sources.map((source) => source.url)]))).digest('hex').slice(0, 20)
    const cacheKey = `${day}:${fingerprint}`
    const base = await this.cachedDailyBrief(cacheKey, day, candidates)

    let signals: Array<{ categoryCode: string; source: 'PROFILE_GOAL' | 'SURVEY_TOPIC' | 'FORENSIC_HISTORY'; reason: string }> = []
    if (request.personalizationEnabled && (request.includeProfileGoal || request.includeSurveyTopics || request.includeForensicHistory)) {
      signals = (await this.recommendationSignals(session, {
        includeProfileGoal: request.includeProfileGoal,
        includeSurveyTopics: request.includeSurveyTopics,
        includeForensicHistory: request.includeForensicHistory,
      })).signals
    }
    const allowedTopics = new Set(request.personalizationEnabled ? [...request.topics, ...signals.map((signal) => signal.categoryCode)] : [])
    const byId = new Map(candidates.map((candidate) => [candidate.id, candidate]))
    const items = base.items.map((line) => {
      const candidate = byId.get(line.referenceId)
      if (!candidate) return null
      const sources = candidate.sources.filter((source) => validHttpsUrl(source.url))
      if (!sources.length) return null
      const matchedTopic = candidate.categories.find((topic) => allowedTopics.has(topic))
      const matchedSignal = matchedTopic ? signals.find((signal) => signal.categoryCode === matchedTopic) : undefined
      const relevance = matchedTopic
        ? matchedSignal?.reason ?? `Liên quan đến chủ đề ${matchedTopic === 'INTEREST_RATE' ? 'lãi suất' : matchedTopic === 'INFLATION' ? 'lạm phát' : matchedTopic === 'BANKING' ? 'ngân hàng' : matchedTopic === 'FINANCIAL_FRAUD' ? 'lừa đảo tài chính' : matchedTopic === 'POLICY' ? 'chính sách' : 'thị trường'} bạn đã chọn.`
        : null
      return {
        id: candidate.id, kind: candidate.kind, summary: line.summary, interpretation: line.interpretation,
        generatedByAi: line.generatedByAi, category: candidate.categories[0] ?? (candidate.kind === 'ALERT' ? 'FINANCIAL_FRAUD' : 'MARKET'),
        publishedAt: candidate.publishedAt, verificationStatus: candidate.verificationStatus,
        inclusionReason: briefInclusionReason(candidate), relevance,
        citations: sources.map((source) => ({ sourceName: source.sourceName, sourceTitle: source.sourceTitle, url: source.url, publishedAt: source.sourcePublishedAt })),
      }
    }).filter((item): item is NonNullable<typeof item> => item !== null)

    return {
      date: day, dateLabel: vnDayLabel(day), status: base.status, updatedAt: base.updatedAt,
      isStale: candidates.length > 0 && !candidates.some((item) => item.publishedAt && Date.now() - item.publishedAt.getTime() <= 24 * 60 * 60_000),
      personalization: { enabled: request.personalizationEnabled, usedSignals: signals.map(({ categoryCode, source }) => ({ categoryCode, source })) },
      items,
    }
  }

  private async dailyBriefCandidates(): Promise<BriefCandidate[]> {
    const since = new Date(Date.now() - 14 * 86_400_000)
    const [alerts, articles] = await Promise.all([
      this.prisma.threatAlert.findMany({
        where: publicThreatAlertWhere, orderBy: [{ publishedAt: 'desc' }], take: 30,
        include: {
          indicators: true,
          evidence: { include: { articleSource: { include: { source: true, article: true } } } },
        },
      }),
      this.prisma.marketArticle.findMany({
        where: { ...relevantArticleWhere, feedStatus: 'ACTIVE', publishedAt: { gte: since } }, orderBy: [{ publishedAt: 'desc' }, { id: 'desc' }], take: 40,
        include: {
          categories: true,
          sources: { include: { source: true } },
          impactAnalyses: { where: { analysisMode: 'GENERAL', profileId: null }, orderBy: { createdAt: 'desc' }, take: 1 },
        },
      }),
    ])
    const alertItems: BriefCandidate[] = alerts.map((alert) => ({
      id: alert.id, kind: 'ALERT', title: alert.tacticSummary, publishedAt: alert.publishedAt,
      updatedAt: alert.updatedAt, categories: ['FINANCIAL_FRAUD'], verificationStatus: alert.verificationStatus,
      sources: alert.evidence.map(({ articleSource }) => ({ sourceName: articleSource.source.name, sourceTitle: articleSource.article.title, url: articleSource.sourceUrl, sourcePublishedAt: articleSource.article.publishedAt })),
      sourceFacts: [alert.tacticSummary, ...alert.indicators.map((indicator) => indicator.indicatorText), alert.preventionGuidance].filter(Boolean).slice(0, 3).map((fact) => fact.slice(0, 180)),
    }))
    const articleItems: BriefCandidate[] = articles.map((article) => {
      const analysis = article.impactAnalyses[0]
      const sourceNumbers = new Set(numericClaims([article.title, article.summaryText].join('\n')))
      const provenNumbers = z.object({ sourceNumbers: z.array(z.string()) }).safeParse(analysis?.aiAssessmentJson).data
      for (const claim of provenNumbers?.sourceNumbers ?? []) sourceNumbers.add(claim)
      const facts = (impactFacts.safeParse(analysis?.extractedFactsJson).data ?? [])
        .filter(fact => numericClaims(fact).every(claim => sourceNumbers.has(claim)))
      const sourceFacts = [article.summaryText, ...facts].filter((fact): fact is string => Boolean(fact))
        .slice(0, 3).map(fact => fact.slice(0, 180))
      return {
        id: article.id, kind: 'ARTICLE', title: article.title, publishedAt: article.publishedAt,
        updatedAt: article.updatedAt, categories: article.categories.map((category) => category.categoryCode), verificationStatus: null,
        sources: article.sources.map((source) => ({ sourceName: source.source.name, sourceTitle: article.title, url: source.sourceUrl, sourcePublishedAt: article.publishedAt })),
        sourceFacts,
      }
    })
    const priority = (item: BriefCandidate) => item.kind === 'ALERT'
      ? item.verificationStatus === 'VERIFIED' && item.publishedAt && Date.now() - item.publishedAt.getTime() <= 48 * 60 * 60_000 ? 4
        : 2
      : item.categories.includes('FINANCIAL_FRAUD') ? 2 : 1
    return [...alertItems, ...articleItems]
      .filter((item) => item.sources.some((source) => validHttpsUrl(source.url)))
      .sort((a, b) => priority(b) - priority(a) || (b.publishedAt?.getTime() ?? 0) - (a.publishedAt?.getTime() ?? 0))
      .slice(0, 20)
  }

  private async cachedDailyBrief(key: string, day: string, candidates: BriefCandidate[]): Promise<BriefBase> {
    for (const cacheKey of this.dailyBriefCache.keys()) if (!cacheKey.startsWith(`${day}:`)) this.dailyBriefCache.delete(cacheKey)
    const cached = this.dailyBriefCache.get(key)
    if (cached && cached.expiresAt > Date.now()) return cached.value
    const pending = this.dailyBriefInFlight.get(key)
    if (pending) return pending
    const build = this.buildDailyBrief(candidates).then((value) => {
      const ttl = value.status === 'AI_SUMMARY' ? 30 * 60_000 : 5 * 60_000
      if (day === vnDay()) {
        this.dailyBriefCache.delete(key)
        this.dailyBriefCache.set(key, { expiresAt: Date.now() + ttl, value })
        const oldest = this.dailyBriefCache.keys().next().value
        if (this.dailyBriefCache.size > 32 && oldest !== undefined) this.dailyBriefCache.delete(oldest)
      }
      return value
    }).finally(() => this.dailyBriefInFlight.delete(key))
    this.dailyBriefInFlight.set(key, build)
    return build
  }

  private async buildDailyBrief(candidates: BriefCandidate[]): Promise<BriefBase> {
    const now = new Date().toISOString()
    if (!candidates.length) return { status: 'EMPTY', items: [], updatedAt: now }
    const byId = new Map(candidates.map((item) => [item.id, item]))
    try {
      const result = await this.ai.generateStructured('RADAR_DAILY_BRIEF', AI_TASK_SCHEMAS.RADAR_DAILY_BRIEF, {
        calendarDate: vnDay(),
        candidates: candidates.map(({ id, kind, title, publishedAt, categories, verificationStatus, sources, sourceFacts }) => ({
          referenceId: id, kind, title, publishedAt, categories, verificationStatus,
          sources: sources.filter((source) => validHttpsUrl(source.url)), sourceFacts,
        })),
        instruction: 'Copy the exact sourceTitle (candidate title) for each referenceId. Return at most ten distinct referenceId values from this list. Prefer materially relevant information and include newly published verified warnings before general market news. Do not cite or create URLs; the application attaches links from stored evidence records.',
      })
      const seen = new Set<string>()
      const generated: BriefBaseLine[] = []
      for (const item of result.items) {
        const candidate = byId.get(item.referenceId)
        if (!candidate || item.sourceTitle !== candidate.title || seen.has(candidate.id) || !candidate.sources.some((source) => validHttpsUrl(source.url))) continue
        seen.add(candidate.id)
        const sourceNumbers = new Set(numericClaims([candidate.title, ...candidate.sourceFacts].join('\n')))
        const grounded = numericClaims([item.summary, item.interpretation].join('\n')).every(claim => sourceNumbers.has(claim))
        generated.push(grounded
          ? { referenceId: candidate.id, summary: item.summary, interpretation: item.interpretation, generatedByAi: true }
          : { referenceId: candidate.id, summary: candidate.title, interpretation: null, generatedByAi: false })
      }
      // Newly published verified warnings are retained and placed first even if the model omits one.
      const recentVerified = candidates.filter((item) => item.kind === 'ALERT' && item.verificationStatus === 'VERIFIED' && item.publishedAt && Date.now() - item.publishedAt.getTime() <= 48 * 60 * 60_000)
      const verifiedLines = recentVerified.map((warning) => {
        const generatedLine = generated.find((line) => line.referenceId === warning.id)
        return generatedLine ?? { referenceId: warning.id, summary: warning.title, interpretation: null, generatedByAi: false }
      })
      const verifiedIds = new Set(verifiedLines.map((line) => line.referenceId))
      const ordered = [...verifiedLines, ...generated.filter((line) => !verifiedIds.has(line.referenceId))].slice(0, 10)
      ordered.sort((a, b) => {
        const left = byId.get(a.referenceId)!
        const right = byId.get(b.referenceId)!
        const score = (candidate: BriefCandidate) => candidate.kind === 'ALERT' && candidate.verificationStatus === 'VERIFIED' && candidate.publishedAt && Date.now() - candidate.publishedAt.getTime() <= 48 * 60 * 60_000 ? 3 : candidate.kind === 'ALERT' ? 2 : 1
        return score(right) - score(left) || (right.publishedAt?.getTime() ?? 0) - (left.publishedAt?.getTime() ?? 0)
      })
      if (!ordered.length) throw new Error('AI trả về nội dung không liên kết được với bản ghi nguồn.')
      return { status: ordered.some((item) => item.generatedByAi) ? 'AI_SUMMARY' : 'SOURCE_FALLBACK', items: ordered, updatedAt: now }
    } catch (error) {
      this.logger.warn(`Radar daily brief AI unavailable: ${error instanceof Error ? error.message : 'unknown error'}`)
      const fallback = candidates.slice(0, 10).map((candidate) => ({ referenceId: candidate.id, summary: candidate.title, interpretation: null, generatedByAi: false }))
      return { status: fallback.length ? 'SOURCE_FALLBACK' : 'EMPTY', items: fallback, updatedAt: now }
    }
  }

  async recommendationSignals(session: SessionContext, input: unknown) {
    const parsed = recommendationConsentSchema.safeParse(input)
    if (!parsed.success) throw new BadRequestException('Tùy chọn cá nhân hóa không hợp lệ.')
    const consent = parsed.data
    const signals: Array<{ categoryCode: string; source: 'PROFILE_GOAL' | 'SURVEY_TOPIC' | 'FORENSIC_HISTORY'; reason: string }> = []
    const owner = session.kind === 'guest' ? { guestSessionId: session.guestSessionId } : { userId: session.userId }
    if (consent.includeProfileGoal === true) {
      const profile = await this.prisma.financialProfile.findUnique({ where: owner, select: { primaryGoal: true } })
      if (profile?.primaryGoal === 'BORROW_SAFE' || profile?.primaryGoal === 'OPTIMIZE_DEBT') {
        signals.push({ categoryCode: 'INTEREST_RATE', source: 'PROFILE_GOAL', reason: profile.primaryGoal === 'BORROW_SAFE' ? 'Theo mục tiêu ưu tiên khoản vay an toàn bạn đã chọn' : 'Theo mục tiêu tối ưu khoản nợ bạn đã chọn' })
      } else if (profile?.primaryGoal === 'SAVE_INVEST') {
        signals.push({ categoryCode: 'MARKET', source: 'PROFILE_GOAL', reason: 'Theo mục tiêu tiết kiệm và đầu tư bạn đã chọn' })
        signals.push({ categoryCode: 'INFLATION', source: 'PROFILE_GOAL', reason: 'Theo mục tiêu tiết kiệm và đầu tư bạn đã chọn' })
      }
    }
    if (consent.includeSurveyTopics === true) {
      const since = new Date(Date.now() - 90 * 86_400_000)
      const sessions = await this.prisma.calculationSession.findMany({
        where: { ...owner, createdAt: { gte: since }, sessionMode: { in: ['LOAN_SURVEY', 'INVESTMENT_SURVEY', 'MANUAL_COMPARE'] } },
        orderBy: { createdAt: 'desc' }, take: 8, select: { sessionMode: true },
      })
      const modes = new Set(sessions.map(({ sessionMode }) => sessionMode))
      if (modes.has('LOAN_SURVEY') || modes.has('MANUAL_COMPARE')) signals.push({ categoryCode: 'INTEREST_RATE', source: 'SURVEY_TOPIC', reason: 'Dựa trên loại Khảo sát đã dùng gần đây (không đọc số tiền hay kết quả)' })
      if (modes.has('INVESTMENT_SURVEY')) {
        signals.push({ categoryCode: 'MARKET', source: 'SURVEY_TOPIC', reason: 'Dựa trên loại Khảo sát đã dùng gần đây (không đọc số tiền hay kết quả)' })
        signals.push({ categoryCode: 'INFLATION', source: 'SURVEY_TOPIC', reason: 'Dựa trên loại Khảo sát đã dùng gần đây (không đọc số tiền hay kết quả)' })
      }
    }
    if (consent.includeForensicHistory === true) {
      const since = new Date(Date.now() - 30 * 86_400_000)
      const recentHighRiskAudit = await this.prisma.forensicAudit.findFirst({
        where: { ...owner, createdAt: { gte: since }, verdictLevel: 'HIGH_RISK' },
        orderBy: { createdAt: 'desc' },
        select: { id: true },
      })
      if (recentHighRiskAudit) signals.push({
        categoryCode: 'FINANCIAL_FRAUD',
        source: 'FORENSIC_HISTORY',
        reason: 'Ưu tiên tin cảnh báo lừa đảo vì bạn đã bật dùng tín hiệu có kết quả Giám định rủi ro cao trong 30 ngày gần đây; nội dung tài liệu không được đọc.',
      })
    }
    return { signals }
  }

  async articleDetail(id: string) {
    const article = await this.prisma.marketArticle.findUnique({ where: { id, feedStatus: 'ACTIVE' },
      include: { categories: true, sources: { include: { source: true } } } })
    if (!article) throw new NotFoundException('Không tìm thấy bài viết.')
    const [summaryText, analyses] = await Promise.all([this.articleSummary(article),
      this.prisma.articleImpactAnalysis.findMany({ where: { articleId: id, analysisMode: 'GENERAL', profileId: null },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 1 })])
    const analysis = usableImpact(analyses[0], [impactStamp({ ...article, summaryText }, null, true), impactStamp({ ...article, summaryText }, null, false)]) ? analyses[0] : undefined
    return {
      ...this.articleDto(article),
      summaryText,
      analysis: analysis ? { mode: analysis.analysisMode, facts: analysis.extractedFactsJson, assessment: analysis.aiAssessmentJson,
        suggestedRateDelta: sourceBackedRateDelta({ ...article, summaryText }, analysis) } : null,
    }
  }

  private articleSummary(article: Pick<ImpactArticle, 'id' | 'summaryText' | 'canonicalUrl' | 'sources'>) {
    if (article.summaryText !== null) return Promise.resolve(article.summaryText ? cleanArticleSummary(article.summaryText) : null)
    const source = article.sources.map(item => item.sourceUrl).find(validHttpsUrl) ?? article.canonicalUrl
    if (!source || !validHttpsUrl(source)) return Promise.resolve(null)
    const existing = this.summaryInFlight.get(article.id)
    if (existing) return existing
    const missKey = `fincopilot:radar:summary-miss:${article.id}`
    const work = (async () => {
      if (await this.redis?.getJson(missKey).catch(() => null)) return null
      try {
        const document = await fetchPublicDocument(source, { timeoutMs: 3500 })
        const summaryText = extractArticleMetaSummary(document.text)
        const excerpt = extractArticleExcerpt(document.text, 5_000)
        if (excerpt) await this.redis?.setJson(`fincopilot:radar:body:${article.id}`, excerpt, 900).catch(() => undefined)
        const updated = await this.prisma.marketArticle.updateMany({ where: { id: article.id, summaryText: null }, data: { summaryText: summaryText ?? '' } })
        if (updated.count) return summaryText
        const stored = await this.prisma.marketArticle.findUnique({ where: { id: article.id }, select: { summaryText: true } })
        return stored?.summaryText ? cleanArticleSummary(stored.summaryText) : null
      } catch {
        await this.redis?.setJson(missKey, 1, 300).catch(() => undefined)
        return null
      }
    })().finally(() => this.summaryInFlight.delete(article.id))
    this.summaryInFlight.set(article.id, work)
    return work
  }

  private articleBodyExcerpt(article: Pick<ImpactArticle, 'id' | 'canonicalUrl' | 'sources'>) {
    const source = article.sources.map(item => item.sourceUrl).find(validHttpsUrl) ?? article.canonicalUrl
    if (!source || !validHttpsUrl(source)) return Promise.resolve(null)
    const inFlight = this.bodyInFlight ?? new Map<string, Promise<string | null>>()
    const existing = inFlight.get(article.id)
    if (existing) return existing
    const cacheKey = `fincopilot:radar:body:${article.id}`
    const missKey = `fincopilot:radar:body-miss:${article.id}`
    const work = (async () => {
      const cached = await this.redis?.getJson<string>(cacheKey).catch(() => null)
      if (typeof cached === 'string' && cached.trim()) return cached
      if (await this.redis?.getJson(missKey).catch(() => null)) return null
      try {
        const document = await fetchPublicDocument(source, { timeoutMs: 4500 })
        const excerpt = extractArticleExcerpt(document.text, 5_000)
        if (excerpt) {
          await this.redis?.setJson(cacheKey, excerpt, 900).catch(() => undefined)
          return excerpt
        }
        await this.redis?.setJson(missKey, 1, 300).catch(() => undefined)
        return null
      } catch {
        await this.redis?.setJson(missKey, 1, 300).catch(() => undefined)
        return null
      }
    })().finally(() => inFlight.delete(article.id))
    inFlight.set(article.id, work)
    return work
  }

  private formatDecimalField(value: unknown): string | null {
    if (value == null) return null
    if (typeof value === 'string') return value
    if (typeof value === 'object' && typeof (value as { toFixed?: () => string }).toFixed === 'function') {
      return (value as { toFixed: () => string }).toFixed()
    }
    return String(value)
  }

  private async impactProfile(session: Extract<SessionContext, { kind: 'user' }>): Promise<ImpactProfile | null> {
    const [profile, accounts] = await Promise.all([
      this.profiles.getActiveProfile(session),
      this.prisma.userLoanAccount.findMany({ where: { userId: session.userId, remainingPrincipalVnd: { gt: 0 }, remainingTermMonths: { gt: 0 } },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: 15,
        select: {
          institutionName: true, loanCategory: true, rateType: true, remainingPrincipalVnd: true,
          annualRatePct: true, remainingTermMonths: true, promoRemainingMonths: true, postPromoAnnualRatePct: true,
        } }),
    ])
    if (!profile && !accounts.length) return null
    const raw = profile as (typeof profile & {
      riskAppetite?: unknown; monthlyIncomeVnd?: unknown; monthlyExpenseVnd?: unknown
      existingDebtPaymentVnd?: unknown; liquidSavingsVnd?: unknown
    }) | null
    const loans: ImpactLoan[] = accounts.map(account => ({
      institutionName: account.institutionName ?? null,
      loanCategory: account.loanCategory,
      rateType: account.rateType,
      remainingPrincipalVnd: this.formatDecimalField(account.remainingPrincipalVnd) ?? '0',
      annualRatePct: account.annualRatePct.toFixed(),
      remainingTermMonths: account.remainingTermMonths,
      promoRemainingMonths: account.promoRemainingMonths ?? null,
      postPromoAnnualRatePct: this.formatDecimalField(account.postPromoAnnualRatePct),
    }))
    return {
      id: profile?.id ?? null,
      userId: session.userId,
      primaryGoal: profile?.primaryGoal ?? null,
      riskAppetite: typeof raw?.riskAppetite === 'string' ? raw.riskAppetite : null,
      monthlyIncomeVnd: this.formatDecimalField(raw?.monthlyIncomeVnd),
      monthlyExpenseVnd: this.formatDecimalField(raw?.monthlyExpenseVnd),
      existingDebtPaymentVnd: this.formatDecimalField(raw?.existingDebtPaymentVnd),
      liquidSavingsVnd: this.formatDecimalField(raw?.liquidSavingsVnd),
      loans,
    }
  }

  async analyzeArticle(id: string, session: SessionContext, requestedMode: 'GENERAL' | 'PERSONALIZED' = 'GENERAL') {
    const article = await this.prisma.marketArticle.findUnique({ where: { id, feedStatus: 'ACTIVE' }, include: { sources: { include: { source: true } } } })
    if (!article) throw new NotFoundException('Không tìm thấy bài viết.')
    const profile = requestedMode === 'PERSONALIZED' && session.kind === 'user' ? await this.impactProfile(session) : null
    const mode = profile ? 'PERSONALIZED' : 'GENERAL'
    const citations = article.sources.map(source => ({ sourceId: source.sourceId, url: source.sourceUrl, sourceName: source.source.name }))
    try {
      const summarized = { ...article, summaryText: await this.articleSummary(article) }
      const saved = await this.resolveImpact(summarized, profile, true)
      const assessment = impactAssessment.safeParse(saved.aiAssessmentJson).data
      const assumptions = profile ? ['Diễn giải theo mục tiêu, khẩu vị rủi ro, thu chi/dự phòng và các khoản vay còn lại đã cung cấp.']
        : ['Phân tích tổng quát từ tiêu đề, tóm tắt và nội dung nguồn; không dùng hồ sơ cá nhân.']
      return {
        mode, facts: impactFacts.safeParse(saved.extractedFactsJson).data ?? [],
        assessment: assessment?.text ?? null, actionItems: assessment?.actionItems ?? [],
        suggestedRateDelta: sourceBackedRateDelta(summarized, saved), assumptions, citations, createdAt: saved.createdAt,
      }
    } catch (error) {
      this.logger.warn({ event: 'radar_impact_unavailable', articleId: id, mode, reason: error instanceof Error ? error.message : 'unknown' })
      return { mode, facts: [], assessment: null, suggestedRateDelta: null, assumptions: ['Dịch vụ AI hiện không khả dụng.'], citations, unavailable: true }
    }
  }

  private resolveImpact(article: ImpactArticle, profile: ImpactProfile | null, fetchBody = true) {
    const contextStamp = impactStamp(article, profile, fetchBody)
    const key = `${article.id}:${profile?.id ?? profile?.userId ?? 'general'}`
    const inFlightKey = `${key}:${contextStamp}`
    const running = this.impactInFlight.get(inFlightKey)
    if (running) return running
    const work = this.loadOrCreateImpact(article, profile, key, fetchBody).finally(() => this.impactInFlight.delete(inFlightKey))
    this.impactInFlight.set(inFlightKey, work)
    return work
  }

  private async loadOrCreateImpact(article: ImpactArticle, profile: ImpactProfile | null, key: string, fetchBody = true): Promise<ImpactResult> {
    const latest = {
      where: { articleId: article.id, analysisMode: profile ? 'PERSONALIZED' : 'GENERAL', profileId: profile?.id ?? null,
        ...(profile && { createdAt: { gte: new Date(Date.now() - dayMs) } }) },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    } satisfies Prisma.ArticleImpactAnalysisFindFirstArgs
    const persist = !profile || Boolean(profile.id)
    const stampWithBody = impactStamp(article, profile, true)
    const stampWithoutBody = impactStamp(article, profile, false)
    const cached = persist ? await this.prisma.articleImpactAnalysis.findFirst(latest) : null
    if (cached && usableImpact(cached, fetchBody ? stampWithBody : [stampWithBody, stampWithoutBody])) return cached

    const bodyExcerpt = fetchBody ? await this.articleBodyExcerpt(article) : null
    const contextStamp = impactStamp(article, profile, Boolean(bodyExcerpt))
    if (!bodyExcerpt && cached && usableImpact(cached, stampWithoutBody)) return cached

    const input = {
      article: { title: safeImpactText(article.title), summaryText: article.summaryText, bodyExcerpt, publishedAt: article.publishedAt,
        sources: article.sources.map(source => ({ name: source.source.name, url: source.sourceUrl })) },
      profile: profile ? {
        primaryGoal: profile.primaryGoal,
        riskAppetite: profile.riskAppetite,
        monthlyIncomeVnd: profile.monthlyIncomeVnd,
        monthlyExpenseVnd: profile.monthlyExpenseVnd,
        existingDebtPaymentVnd: profile.existingDebtPaymentVnd,
        liquidSavingsVnd: profile.liquidSavingsVnd,
        loans: profile.loans,
      } : null,
      instruction: 'Viết bằng tiếng Việt tự nhiên. Nêu 3–5 dữ kiện cụ thể từ tiêu đề, tóm tắt và nội dung trích xuất (bodyExcerpt), giữ nguyên con số, mốc điểm, lãi suất, số tiền, ngày tháng và tên tổ chức được nêu trong nguồn. Giải thích tác động thực tế đến lãi vay, tiết kiệm, đầu tư hoặc rủi ro lừa đảo, rồi đề xuất tối đa 3 việc nên làm ngay. Nếu có hồ sơ, hãy liên hệ trực tiếp với mục tiêu, khẩu vị rủi ro, dự phòng/thu chi và các khoản vay còn lại được cung cấp. Chỉ trích nguồn đã cho. Không tự thêm số liệu hoặc chỉ dấu ngoài nguồn.',
    }
    const generate = (instruction: string) => this.ai.generateStructured('RADAR_CLASSIFY_IMPACT', AI_TASK_SCHEMAS.RADAR_CLASSIFY_IMPACT, { ...input, instruction })
    let output = await generate(input.instruction)
    if (looksEnglishAnalysis(output.extractedFacts, output.aiAssessment, output.actionItems)) {
      output = await generate(input.instruction + ' Hãy viết lại toàn bộ nội dung dành cho người dùng bằng tiếng Việt.')
    }
    if (looksEnglishAnalysis(output.extractedFacts, output.aiAssessment, output.actionItems) || !output.aiAssessment.trim()) {
      throw new Error('Phân tích tiếng Việt chưa khả dụng.')
    }
    const sourceText = [safeImpactText(article.title), article.summaryText, bodyExcerpt].filter(Boolean).join('\n')
    const sourceNumbers = [...new Set(numericClaims(sourceText))]
    const facts = output.extractedFacts.map(safeImpactText)
      .filter(fact => numericClaims(fact).every(claim => sourceNumbers.includes(claim))).slice(0, 5)
    const sourceRateVerified = output.suggestedRateDelta != null && sourceConfirmsRateDelta(sourceText, output.suggestedRateDelta)
    const suggestedRateDelta = sourceRateVerified ? output.suggestedRateDelta ?? null : null
    const assessment = { text: safeImpactText(output.aiAssessment), topics: output.topics,
      actionItems: (output.actionItems ?? []).map(safeImpactText), contextStamp, sourceNumbers, sourceRateVerified }
    if (!persist) return { extractedFactsJson: facts, aiAssessmentJson: assessment, suggestedRateDelta, createdAt: new Date() }

    const bodySource = bodyExcerpt ? article.sources.find(source => validHttpsUrl(source.sourceUrl)) : undefined
    const trustedLink = !profile && output.isFraudAlert && output.indicators.length > 0
      ? article.sources.find(source => source.source.isTrustedForAlerts && (!bodyExcerpt || source === bodySource)) : undefined
    const trusted = trustedLink ? (await this.threatMemory.get()).trusted : undefined
    return this.prisma.$transaction(async tx => {
      // Keep the provider call outside the lock and re-read after acquiring it across workers.
      await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${`radar-impact:${key}`}, 0))`
      const existing = await tx.articleImpactAnalysis.findFirst(latest)
      if (existing && usableImpact(existing, contextStamp)) return existing
      const saved = await tx.articleImpactAnalysis.create({ data: {
        id: randomUUID(), articleId: article.id, profileId: latest.where.profileId, analysisMode: latest.where.analysisMode,
        extractedFactsJson: facts, aiAssessmentJson: assessment,
        suggestedRateDelta, llmProvider: 'gateway', llmModel: 'configured',
      } })
      if (trustedLink && trusted) {
        await attachThreatDraft(tx, this.threatMemory, {
          source: { articleId: article.id, sourceId: trustedLink.sourceId, url: trustedLink.sourceUrl,
            title: article.title, publishedAt: article.publishedAt },
          draft: {
            threatCategory: radarThreatCategory(sourceText), tacticSummary: (assessment.text.trim() || safeImpactText(article.title)).slice(0, 800),
            preventionGuidance: 'Không chia sẻ mã OTP, không chuyển phí để mở khóa khoản vay. Hãy xác minh trực tiếp qua kênh chính thức.',
            indicators: output.indicators.slice(0, 40),
          },
          trusted, origin: 'RADAR_AUTO',
        })
      }
      return saved
    }, { isolationLevel: 'ReadCommitted' })
  }

  async alertTrends(query: ThreatTrendsQuery): Promise<ThreatTrendsResponse> {
    const key = threatTrendCacheKey(query)
    const cached = await this.redis?.getJson<ThreatTrendsResponse>(key)
    if (cached) return cached
    const result = await readThreatTrends(this.prisma, query)
    await this.redis?.setJson(key, result, 300)
    return result
  }

  async listAlerts() {
    const alerts = await this.prisma.threatAlert.findMany({
      where: publicThreatAlertWhere, orderBy: { publishedAt: 'desc' }, take: 50,
      include: { indicators: true, evidence: { include: { articleSource: { include: { source: true, article: true } } } } },
    })
    return { items: alerts.map((alert) => this.alertDto(alert)) }
  }

  async alertDetail(id: string) {
    const alert = await this.prisma.threatAlert.findFirst({
      where: { id, ...publicThreatAlertWhere }, include: { indicators: true, evidence: { include: { articleSource: { include: { source: true, article: true } } } } },
    })
    if (!alert) throw new NotFoundException('Không tìm thấy cảnh báo.')
    return this.alertDto(alert)
  }

  private async fetchSource(source: { id: string; sourceKey: string; endpointUrl: string; sourceType: string }) {
    const attemptedAt = new Date()
    try {
      const response = await fetch(source.endpointUrl, { signal: AbortSignal.timeout(12_000), headers: { 'user-agent': 'FinCopilotRadar/1.0 (+contact project team)', accept: 'application/rss+xml, application/atom+xml, text/html;q=0.8' } })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const body = (await response.text()).slice(0, 2_000_000)
      if (source.sourceType.toUpperCase() !== 'WEB' && !isSyndicationFeed(body)) {
        throw new Error(`Invalid syndication feed (content type: ${response.headers.get('content-type') ?? 'unknown'})`)
      }
      const entries = parseFeed(body, source.sourceType, response.url || source.endpointUrl).filter(entry => relevantHeadline(source.sourceKey, entry.title))
      const ogBudget = { remaining: 5 }
      const analysisBudget = { remaining: 10 }
      for (const entry of entries) await this.upsertEntry(source, entry, ogBudget, analysisBudget)
      await this.prisma.marketSource.update({ where: { id: source.id }, data: { lastFetchStatus: 'SUCCESS', lastAttemptAt: attemptedAt, lastSuccessAt: new Date(), updatedAt: new Date() } })
      return { sourceKey: source.sourceKey, status: 'SUCCESS', items: entries.length }
    } catch (error) {
      await this.prisma.marketSource.update({ where: { id: source.id }, data: { lastFetchStatus: 'ERROR', lastAttemptAt: attemptedAt, updatedAt: new Date() } })
      this.logger.warn(`Radar source ${source.sourceKey} fetch failed: ${error instanceof Error ? error.message : 'unknown error'}`)
      return { sourceKey: source.sourceKey, status: 'ERROR', items: 0 }
    }
  }

  private async resolveOgFallback(sourceUrl: string): Promise<string | null> {
    if (!validHttpsUrl(sourceUrl)) return null
    try {
      const { text, url } = await fetchPublicDocument(sourceUrl, { timeoutMs: 3_500 })
      return extractOgImageUrl(text, url)
    } catch {
      return null
    }
  }

  private async upsertEntry(source: { id: string }, entry: FeedEntry, ogBudget: { remaining: number }, analysisBudget: { remaining: number }) {
    let sourceUrl: string
    let normalizedUrl: string
    try { sourceUrl = new URL(entry.url, 'https://invalid.local').toString(); normalizedUrl = normalizeUrl(sourceUrl) } catch { return }
    if (!/^https?:$/.test(new URL(sourceUrl).protocol) || !entry.title) return
    const summaryText = entry.description || null
    const hash = createHash('sha256').update(`${entry.title.trim().toLocaleLowerCase('vi')}|${entry.description.trim().toLocaleLowerCase('vi')}|${entry.publishedAt?.toISOString() ?? ''}`).digest('hex')
    const exact = await this.prisma.articleSource.findFirst({
      where: { sourceId: source.id, normalizedSourceUrl: normalizedUrl },
      select: { articleId: true, lastSeenAt: true, sourceUrl: true },
    })
    const canonical = exact
      ? await this.prisma.marketArticle.findUnique({ where: { id: exact.articleId } })
      : await this.prisma.marketArticle.findFirst({ where: { contentHash: hash, feedStatus: 'ACTIVE' }, orderBy: { createdAt: 'asc' } })
    const changed = Boolean(exact && canonical?.contentHash && canonical.contentHash !== hash)
    const categories = categoriesFor(`${entry.title} ${entry.description}`)
    if (changed && canonical) {
      try {
        await this.prisma.marketArticle.update({
          where: { id: canonical.id, contentHash: canonical.contentHash },
          data: { title: entry.title, summaryText, publishedAt: entry.publishedAt, contentHash: hash, updatedAt: new Date(),
            categories: { deleteMany: {}, create: categories.map(categoryCode => ({ categoryCode })) } },
        })
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') return
        throw error
      }
    }
    let resolvedImageUrl = entry.imageUrl
    if (!resolvedImageUrl && !canonical?.imageUrl && ogBudget.remaining > 0) {
      ogBudget.remaining -= 1
      resolvedImageUrl = await this.resolveOgFallback(sourceUrl)
    }
    const article = canonical ?? await this.prisma.marketArticle.upsert({
      where: { canonicalUrl: normalizedUrl },
      create: { id: randomUUID(), canonicalUrl: normalizedUrl, title: entry.title, summaryText, publishedAt: entry.publishedAt, contentHash: hash, feedStatus: 'ACTIVE' },
      update: { title: entry.title, summaryText: summaryText ?? undefined, publishedAt: entry.publishedAt ?? undefined, contentHash: hash, updatedAt: new Date() },
    })
    const missingImage = resolvedImageUrl && !article.imageUrl ? resolvedImageUrl : undefined
    const missingSummary = !changed && summaryText && !article.summaryText ? summaryText : undefined
    if (missingSummary) await this.prisma.marketArticle.updateMany({
      where: { id: article.id, summaryText: null }, data: { summaryText: missingSummary },
    })
    const seenAt = new Date()
    const seenRecently = !changed && exact?.lastSeenAt instanceof Date && seenAt.getTime() - exact.lastSeenAt.getTime() < 6 * 3_600_000
    const sourceRecord = seenRecently ? exact : await this.prisma.articleSource.upsert({
      where: { articleId_sourceId: { articleId: article.id, sourceId: source.id } },
      create: { articleId: article.id, sourceId: source.id, sourceUrl, normalizedSourceUrl: normalizedUrl, firstSeenAt: seenAt, lastSeenAt: seenAt },
      update: { lastSeenAt: seenAt },
      select: { sourceUrl: true },
    })
    // One article can have only one link per publisher. Keep the image paired with that exact link.
    if (missingImage && sourceRecord?.sourceUrl === sourceUrl) await this.prisma.marketArticle.updateMany({
      where: { id: article.id, imageUrl: null },
      data: { imageUrl: missingImage, imageSourceId: source.id },
    })
    if (seenRecently) return
    if (!changed) for (const categoryCode of categories) await this.prisma.articleCategory.upsert({ where: { articleId_categoryCode: { articleId: article.id, categoryCode } }, create: { articleId: article.id, categoryCode }, update: {} })
    if ((!exact || changed) && analysisBudget.remaining > 0) {
      analysisBudget.remaining -= 1
      await this.classifyIngestion(article.id)
    }
  }

  private async classifyIngestion(articleId: string) {
    try {
      const article = await this.prisma.marketArticle.findUnique({ where: { id: articleId }, include: { sources: { include: { source: true } } } })
      if (article) await this.resolveImpact({ ...article, summaryText: article.summaryText ? cleanArticleSummary(article.summaryText) : null }, null, false)
    } catch {
      this.logger.warn({ event: 'radar_ingestion_impact_unavailable', articleId })
    }
  }

  async proxyArticleImage(rawUrl: string) {
    const cached = this.imageCache.get(rawUrl)
    if (cached) return cached
    const image = await fetchPublicImage(rawUrl, { timeoutMs: 6_000 })
    this.imageCache.set(rawUrl, image)
    return image
  }

  private articleDto(row: { id: string; title: string; canonicalUrl: string; publishedAt: Date | null; imageUrl: string | null; imageSourceId?: string | null; categories: Array<{ categoryCode: string }>; sources: Array<{ sourceId: string; sourceUrl: string; firstSeenAt: Date; lastSeenAt: Date; source: { id: string; name: string; sourceKey: string } }> }) {
    const imageUrl = row.imageUrl && validHttpsUrl(row.imageUrl) ? row.imageUrl : null
    const imageSource = row.sources.find(source => source.sourceId === row.imageSourceId)
    return { id: row.id, title: row.title, canonicalUrl: row.canonicalUrl, publishedAt: row.publishedAt,
      image: imageUrl ? { url: imageUrl, proxyUrl: `/api/v1/radar/image-proxy?url=${encodeURIComponent(imageUrl)}`, alt: row.title, credit: imageSource?.source.name ?? null, sourceUrl: imageSource?.sourceUrl ?? null } : null,
      categories: row.categories.map((item) => item.categoryCode), sources: row.sources.map((item) => ({ sourceId: item.source.id, sourceKey: item.source.sourceKey, sourceName: item.source.name, url: item.sourceUrl, firstSeenAt: item.firstSeenAt, lastSeenAt: item.lastSeenAt })) }
  }

  private alertDto(alert: { id: string; threatCategory: string; tacticSummary: string; preventionGuidance: string; verificationStatus: string; issuedAt: Date | null; publishedAt: Date | null; verifiedAt: Date | null; indicators: Array<{ id: string; indicatorType: string; indicatorText: string }>; evidence: Array<{ articleSource: { article: { id: string; title: string; publishedAt: Date | null }; source: { id: string; name: string }; sourceUrl: string } }> }) {
    return { id: alert.id, threatCategory: alert.threatCategory, tacticSummary: alert.tacticSummary, preventionGuidance: alert.preventionGuidance, verificationStatus: alert.verificationStatus, issuedAt: alert.issuedAt, publishedAt: alert.publishedAt, verifiedAt: alert.verifiedAt, indicators: alert.indicators, evidence: alert.evidence.map(({ articleSource }) => ({ articleId: articleSource.article.id, title: articleSource.article.title, sourceId: articleSource.source.id, sourceName: articleSource.source.name, url: articleSource.sourceUrl, publishedAt: articleSource.article.publishedAt })) }
  }
}
