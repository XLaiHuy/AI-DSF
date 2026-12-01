import { randomUUID } from 'node:crypto'
import { portfolioPromoPaymentDelta, portfolioRatePaymentDelta } from '@fincopilot/financial-math'
import { ProactiveAlertResponseSchema, type SessionContext } from '@fincopilot/shared-types'
import { Injectable } from '@nestjs/common'
import { z } from 'zod'
import { PrismaService } from '../../common/prisma.service'
import { catalogInstitutions } from '../../common/catalog-institutions'
import { copilotBankCodes } from '../forensic/copilot-input'
import { normalizeVietnamese } from '../forensic/data/trusted-institutions'
import { publicThreatAlertWhere } from '../forensic/threat-draft'
import { PortfolioService, requirePortfolioUser } from '../profile-auth/portfolio.service'
import { sourceBackedRateDelta } from './radar-source-grounding'

const keys = z.array(z.string())
type Item = z.infer<typeof ProactiveAlertResponseSchema>['items'][number]

function bankCodes(text: string) {
  const { includeBanks, excludeBanks } = copilotBankCodes(text)
  const plain = ' ' + normalizeVietnamese(text) + ' '
  return new Set([
    ...includeBanks, ...excludeBanks,
    ...catalogInstitutions.filter(bank => [bank.name, bank.code].some(name => plain.includes(' ' + normalizeVietnamese(name) + ' ')))
      .map(bank => bank.code),
  ])
}

function mentionsInstitution(text: string, name?: string | null) {
  const institution = normalizeVietnamese(name ?? '')
  if (/^(?:(?:ngan hang|tai chinh|vay|cho vay|cong ty|to chuc|tin dung|online|truc tuyen|app)\s*)*$/u.test(institution)) return false
  if (institution.length >= 3 && (' ' + normalizeVietnamese(text) + ' ').includes(' ' + institution + ' ')) return true
  const codes = bankCodes(text)
  return [...bankCodes(name ?? '')].some(code => codes.has(code))
}

type PreloadedAlertContext = {
  profile?: { proactiveAlertsEnabled: boolean; dismissedAlertKeys?: unknown; memoryEnabled: boolean } | null
  loans?: Awaited<ReturnType<PortfolioService['getLoans']>>
  memories?: readonly { summaryText: string }[]
}

@Injectable()
export class ProactiveAlertsService {
  constructor(private readonly prisma: PrismaService, private readonly portfolio: PortfolioService) {}

  async list(session: SessionContext, preloaded?: PreloadedAlertContext) {
    if (session.kind === 'guest') return { enabled: false, requiresLogin: true, items: [] }
    const { userId } = session
    const profile = preloaded && 'profile' in preloaded
      ? preloaded.profile
      : await this.prisma.financialProfile.findUnique({ where: { userId },
        select: { proactiveAlertsEnabled: true, dismissedAlertKeys: true, memoryEnabled: true } })
    if (profile?.proactiveAlertsEnabled === false) return { enabled: false, requiresLogin: false, items: [] }
    const dismissed = new Set(keys.safeParse(profile?.dismissedAlertKeys).data ?? [])
    const loans = preloaded?.loans ?? await this.portfolio.getLoans(userId)
    const memories = profile?.memoryEnabled === false ? [] : (preloaded?.memories ?? await this.prisma.userMemory.findMany({
      where: { userId }, select: { summaryText: true }, orderBy: { lastUsedAt: 'desc' }, take: 30,
    }))
    const memoryBanks = bankCodes(memories.map(memory => memory.summaryText).join(' '))
    const now = new Date()
    const since = new Date(now.getTime() - 45 * 86_400_000)
    const [rates, threats] = await Promise.all([
      loans.some(loan => loan.institutionName && loan.rateType !== 'FIXED') ? this.prisma.articleImpactAnalysis.findMany({
        where: { analysisMode: 'GENERAL', profileId: null, suggestedRateDelta: { not: null },
          article: { feedStatus: 'ACTIVE', publishedAt: { gte: since, lte: now } } },
        select: { articleId: true, extractedFactsJson: true, suggestedRateDelta: true, aiAssessmentJson: true,
          article: { select: { title: true, summaryText: true } } },
        orderBy: [{ article: { publishedAt: 'desc' } }, { createdAt: 'desc' }, { id: 'asc' }], take: 50,
      }) : [],
      loans.some(loan => loan.institutionName) || memoryBanks.size ? this.prisma.threatAlert.findMany({
        where: { ...publicThreatAlertWhere, publishedAt: { gte: since, lte: now } },
        select: { id: true, tacticSummary: true, sourceExcerpt: true }, orderBy: [{ publishedAt: 'desc' }, { id: 'asc' }], take: 40,
      }) : [],
    ])
    const items: Item[] = []
    for (const threat of threats) {
      const text = [threat.tacticSummary, threat.sourceExcerpt].filter(Boolean).join(' ')
      if (loans.some(loan => mentionsInstitution(text, loan.institutionName)) || [...bankCodes(text)].some(code => memoryBanks.has(code))) {
        items.push({ key: 'threat:' + threat.id, kind: 'VERIFIED_THREAT', threatAlertId: threat.id, summary: threat.tacticSummary.slice(0, 240) })
      }
    }
    for (const loan of loans) {
      const promo = loan.promoRemainingMonths
      if (loan.rateType === 'PROMO_THEN_FLOATING' && promo != null && promo > 0 && promo <= 3 && promo < loan.remainingTermMonths) {
        items.push({ key: `promo:${loan.id}:${loan.updatedAt.slice(0, 10)}`, kind: 'PROMO_ENDING',
          summary: `${loan.label} còn ${promo} tháng ưu đãi.`, monthlyDeltaVnd: portfolioPromoPaymentDelta(loan) })
      }
      if (!loan.institutionName || loan.rateType === 'FIXED') continue
      for (const rate of rates) {
        const facts = keys.safeParse(rate.extractedFactsJson).data ?? []
        const rateDelta = sourceBackedRateDelta(rate.article, rate)
        if (!rateDelta || !mentionsInstitution([rate.article.title, ...facts].join(' '), loan.institutionName)) continue
        const delta = portfolioRatePaymentDelta(loan, rateDelta)
        if (delta === '0') continue
        items.push({ key: `rate:${loan.id}:${rate.articleId}`, kind: 'RATE_CHANGE', articleId: rate.articleId,
          summary: `Biến động lãi suất tại ${loan.institutionName} có thể đổi khoản trả của bạn.`, monthlyDeltaVnd: delta })
        break
      }
    }
    return ProactiveAlertResponseSchema.parse({
      enabled: true, requiresLogin: false, items: items.filter(item => !dismissed.has(item.key)).slice(0, 8),
    })
  }

  async dismiss(session: SessionContext, key: string) {
    const userId = requirePortfolioUser(session)
    await this.prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${'proactive-alerts:' + userId}, 0))`
      const profile = await tx.financialProfile.findUnique({ where: { userId }, select: { dismissedAlertKeys: true } })
      const dismissed = keys.safeParse(profile?.dismissedAlertKeys).data ?? []
      if (dismissed.includes(key)) return
      const dismissedAlertKeys = [...dismissed, key].slice(-100)
      await tx.financialProfile.upsert({ where: { userId }, create: { id: randomUUID(), userId, dismissedAlertKeys },
        update: { dismissedAlertKeys, updatedAt: new Date() } })
    })
  }
}
