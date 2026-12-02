import { createHash } from 'node:crypto'
import { RadarSpotlightResponseSchema, ROUTES, type RadarSpotlightResponse, type SessionContext } from '@fincopilot/shared-types'
import { Injectable } from '@nestjs/common'
import type { Prisma } from '@prisma/client'
import Decimal from 'decimal.js'
import { PrismaService } from '../../common/prisma.service'
import { radarSpotlightCacheKey } from '../../common/public-cache-keys'
import { RedisService } from '../../common/redis.service'
import { normalizeVietnamese } from '../forensic/data/trusted-institutions'
import { copilotBankCodes } from '../forensic/copilot-input'
import { publicThreatAlertWhere } from '../forensic/threat-draft'
import { PortfolioService, reconcilePortfolioDebt } from '../profile-auth/portfolio.service'
import { ProactiveAlertsService } from './proactive-alerts.service'
import { cleanArticleSummary, looksEnglishAnalysis } from './radar-article-insight'
import { sourceBackedRateDelta } from './radar-source-grounding'

const hour = 3_600_000
const cacheKey = radarSpotlightCacheKey
const financeTopics = ['INTEREST_RATE', 'BANKING', 'POLICY']
const marketTopics = ['INFLATION', 'MARKET']
const scamHeadline = /\b(?:lua dao|chiem doat|gia mao|gia danh|mao danh|truy na|canh bao thu doan|tin dung den|bay lua)\b/u
const accentedScamHeadline = /(?<!\p{L})(?:hợp\s+đồng\s+khống|lừa\s+(?:ngân\s+hàng|tiền))(?!\p{L})/iu
const redactionMarker = /\[(?:ĐÃ CHE|Ä\u0090Ãƒ CHE)\]/giu
const editorialFeeds = new Set(['cafef', 'vneconomy', 'vietstock'])
const stopWords = new Set('mot cac nhung cho cua voi nay hom trong dang theo nhat tren tu den viec vao hay khi'.split(' '))
const goalTopics: Record<string, string[]> = { BORROW_SAFE: ['INTEREST_RATE', 'BANKING'], OPTIMIZE_DEBT: ['INTEREST_RATE'], SAVE_INVEST: ['MARKET', 'INFLATION'] }
const goalLabels: Record<string, string> = { BORROW_SAFE: 'vay an toàn', OPTIMIZE_DEBT: 'giảm nợ', SAVE_INVEST: 'tiết kiệm và đầu tư' }
const memoryTopics: Record<string, string[]> = {
  rate: ['INTEREST_RATE'], bank: ['BANKING'], cost: ['INTEREST_RATE', 'BANKING'], debt: ['INTEREST_RATE', 'BANKING'],
  liquidity: ['BANKING', 'MARKET'], risk: ['FINANCIAL_FRAUD'], term: ['INTEREST_RATE'],
}

const selectArticle = {
  id: true, title: true, summaryText: true, publishedAt: true,
  categories: { select: { categoryCode: true } },
  sources: { where: { source: { isActive: true } }, orderBy: { sourceId: 'asc' }, take: 10,
    select: { sourceUrl: true, source: { select: { sourceKey: true, name: true, endpointUrl: true, isTrustedForAlerts: true } } } },
  impactAnalyses: { where: { analysisMode: 'GENERAL', profileId: null }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: 1, select: { suggestedRateDelta: true, aiAssessmentJson: true } },
} satisfies Prisma.MarketArticleSelect
type Article = Prisma.MarketArticleGetPayload<{ select: typeof selectArticle }>
type Story = { id: string; title: string; summary: string; publishedAt: string; categories: string[]; domains: string[];
  sourceName: string | null; hasRateDelta: boolean; verified: boolean }
type PersonalContext = { banks: string[]; topics: string[]; summary: string | null }
type PublicEdition = { stories: Story[]; response: RadarSpotlightResponse }

function sameStory(left: Set<string>, right: Set<string>) {
  const movement = (words: Set<string>) => [words.has('tang'), words.has('giam')].join()
  const figures = (words: Set<string>) => [...words].filter(word => /^\d/u.test(word)).sort().join()
  if (movement(left) !== movement(right) || figures(left) !== figures(right)) return false
  const shared = [...left].filter(word => right.has(word)).length
  return shared >= 4 && shared / Math.max(left.size, right.size) >= 0.7
}

function storyWords(title: string) {
  return new Set(normalizeVietnamese(title).split(' ').filter(word => (word.length >= 2 || /^\d/u.test(word)) && !stopWords.has(word)))
}

function publicStory(article: Article, publishedAt: Date | null = article.publishedAt, verified = false): Story | undefined {
  const title = cleanPublic(article.title, { headline: true })
  if (!title || !publishedAt) return
  const domains = article.sources.filter(({ source }) => source.isTrustedForAlerts || editorialFeeds.has(source.sourceKey))
    .map(({ source }) => URL.parse(source.endpointUrl)?.hostname.toLowerCase().replace(/^www\./u, '')).filter((domain): domain is string => Boolean(domain))
  return { id: article.id, title, summary: cleanPublic(article.summaryText), publishedAt: publishedAt.toISOString(), verified,
    categories: article.categories.map(item => item.categoryCode), domains: [...new Set(domains)],
    sourceName: article.sources[0]?.source.name?.trim().slice(0, 200) || null,
    hasRateDelta: sourceBackedRateDelta(article, article.impactAnalyses[0]) !== null }
}

function cleanPublic(value?: string | null, { headline = false, maskNames = false } = {}) {
  const summary = cleanArticleSummary(value ?? '', { maskNames }) ?? ''
  const text = summary.replace(redactionMarker, '…')
  // A synthesis fallback reads more naturally than an excerpt with missing words.
  if (text === '…' || (!headline && text !== summary)) return ''
  const maxLength = headline ? 300 : 170
  if (text.length <= maxLength) return text
  const abbreviated = text.slice(0, maxLength - 1)
  const boundary = abbreviated.lastIndexOf(' ')
  return (boundary > maxLength - 22 ? abbreviated.slice(0, boundary) : abbreviated).trimEnd() + '…'
}

function storySynthesis(story: Story, scam: boolean) {
  if (story.summary && !looksEnglishAnalysis([], story.summary)) return story.summary
  if (story.verified) return 'Xem thông tin xác minh và cách phòng tránh trong cảnh báo.'
  if (scam) return 'Xem tình huống được ghi nhận và dấu hiệu cần lưu ý trong bài viết.'
  if (story.hasRateDelta || story.categories.includes('INTEREST_RATE')) return 'Xem mức lãi suất và thời điểm áp dụng được nêu trong bài viết.'
  return 'Mở bài viết để xem chi tiết thông tin được công bố.'
}

function digest(stories: readonly Story[], now: Date, personal?: PersonalContext) {
  const fresh = stories.filter(story => +now - Date.parse(story.publishedAt) <= 72 * hour && Date.parse(story.publishedAt) <= +now)
    .map(story => ({ ...story, words: storyWords(story.title) }))
  const ranked = fresh.map(story => {
    const published = Date.parse(story.publishedAt)
    const domains = new Set(story.domains)
    for (const other of fresh) {
      if (+now - published > 48 * hour || +now - Date.parse(other.publishedAt) > 48 * hour ||
        !sameStory(story.words, other.words)) continue
      for (const domain of other.domains) domains.add(domain)
    }
    const age = (+now - published) / hour
    const recency = age <= 6 ? 25 : age <= 24 ? 18 : age <= 48 ? 10 : 5
    const scam = story.verified || story.categories.includes('FINANCIAL_FRAUD') ||
      scamHeadline.test(normalizeVietnamese(story.title)) || accentedScamHeadline.test(story.title)
    const impact = scam || story.hasRateDelta ? 25 : story.categories.some(topic => financeTopics.includes(topic)) ? 20
      : story.categories.some(topic => marketTopics.includes(topic)) ? 12 : 0
    const relevant = personal && ((scam && personal.topics.includes('FINANCIAL_FRAUD')) ||
      story.categories.some(topic => personal.topics.includes(topic)) ||
      copilotBankCodes(story.title + ' ' + story.summary).includeBanks.some(bank => personal.banks.includes(bank)))
    return { story, published, scam, score: Math.min(100, Math.max(0, Math.min(35, (domains.size - 1) * 35)) + recency + impact + (relevant ? 15 : 0)) }
  }).filter(item => item.scam || item.story.hasRateDelta || item.story.categories.some(topic => [...financeTopics, ...marketTopics].includes(topic)))
    .sort((a, b) => b.score - a.score || b.published - a.published || a.story.id.localeCompare(b.story.id))
  const distinct: typeof ranked = []
  for (const row of ranked) {
    if (!distinct.some(item => item.story.id === row.story.id || (item.scam === row.scam && sameStory(item.story.words, row.story.words)))) distinct.push(row)
  }
  const finance = distinct.filter(item => !item.scam)
  const safety = distinct.filter(item => item.scam)
  const chosen = new Set([...finance.slice(0, 2), ...safety.slice(0, 1)])
  for (const row of distinct) {
    if (chosen.size >= 4) break
    if (row.scam ? [...chosen].filter(item => item.scam).length < 2 : [...chosen].filter(item => !item.scam).length < 3) chosen.add(row)
  }
  const selected = distinct.filter(item => chosen.has(item))
  const localDate = (date: Date) => date.toLocaleDateString('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' })
  const today = selected.filter(item => localDate(new Date(item.published)) === localDate(now)).length
  return RadarSpotlightResponseSchema.parse({
    mode: personal ? 'PERSONALIZED' : 'HOT_TREND', generatedAt: now.toISOString(),
    lead: selected.length ? `Có ${selected.length} tin đáng chú ý trong 72 giờ qua${today ? `, trong đó ${today} tin công bố hôm nay` : ''}.`
      : 'Chưa có tin tài chính hoặc cảnh báo phù hợp trong 72 giờ qua.',
    items: selected.map(({ story, score, scam }) => ({ id: story.id, title: story.title, href: ROUTES.radarArticle(story.id) + (story.verified ? '?kind=alert' : ''),
      category: scam ? 'SCAM' : 'FINANCE', score, publishedAt: story.publishedAt, sourceName: story.sourceName })),
    synthesis: selected.map(({ story, scam }) => storySynthesis(story, scam)),
    personalSummary: personal?.summary ?? null,
  })
}

@Injectable()
export class RadarSpotlightService {
  private pending?: Promise<PublicEdition>

  constructor(private readonly db: PrismaService, private readonly redis: RedisService, private readonly portfolio: PortfolioService,
    private readonly alerts: ProactiveAlertsService) {}

  private async publicEdition(now: Date) {
    const cached = await this.redis.getJson<PublicEdition>(cacheKey)
    if (cached) return cached
    this.pending ??= this.readStories(now).then(async stories => {
      const edition = { stories, response: digest(stories, now) }
      await this.redis.setJson(cacheKey, edition, 900)
      return edition
    }).finally(() => { this.pending = undefined })
    return this.pending
  }

  private async readStories(now: Date) {
    const publishedAt = { gte: new Date(+now - 72 * hour), lte: now }
    const orderBy = [{ publishedAt: 'desc' }, { id: 'asc' }] as const
    const filter = { feedStatus: 'ACTIVE', publishedAt }
    const fraud = { some: { categoryCode: 'FINANCIAL_FRAUD' } }
    const [articles, fraudArticles, alerts] = await Promise.all([
      this.db.marketArticle.findMany({ where: { ...filter, categories: { none: fraud.some } }, orderBy: [...orderBy], take: 100, select: selectArticle }),
      this.db.marketArticle.findMany({ where: { ...filter, categories: fraud }, orderBy: [...orderBy], take: 35, select: selectArticle }),
      this.db.threatAlert.findMany({ where: { ...publicThreatAlertWhere, publishedAt }, orderBy: [...orderBy], take: 35,
        select: { id: true, tacticSummary: true, preventionGuidance: true, publishedAt: true,
          evidence: { where: { articleSource: { source: { isActive: true } } }, orderBy: [{ articleId: 'asc' }, { sourceId: 'asc' }], take: 8,
            select: { articleSource: { select: { source: { select: { name: true } } } } } } } }),
    ])
    const stories = new Map([...articles, ...fraudArticles].flatMap(article => {
      const story = publicStory(article)
      return story ? [[story.id, story] as const] : []
    }))
    for (const alert of alerts) {
      const title = cleanPublic(alert.tacticSummary, { headline: true, maskNames: true })
      if (!title || !alert.publishedAt) continue
      stories.set(alert.id, { id: alert.id, title, summary: cleanPublic(alert.preventionGuidance, { maskNames: true }), publishedAt: alert.publishedAt.toISOString(),
        categories: ['FINANCIAL_FRAUD'], domains: [], sourceName: alert.evidence[0]?.articleSource.source?.name?.trim().slice(0, 200) ?? null,
        hasRateDelta: false, verified: true })
    }
    return [...stories.values()]
  }

  async publicDigest(): Promise<RadarSpotlightResponse> {
    return (await this.publicEdition(new Date())).response
  }

  async forViewer(session: SessionContext, consent?: {
    enabled: boolean; includeProfileGoal?: boolean; includeLoans?: boolean; includeMemory?: boolean
  }): Promise<RadarSpotlightResponse> {
    if (session.kind === 'guest' || !consent?.enabled) return this.publicDigest()
    const { includeProfileGoal, includeLoans, includeMemory } = consent
    if (!includeProfileGoal && !includeLoans && !includeMemory) return this.publicDigest()
    const { userId } = session
    const [profile, loans, goals] = await Promise.all([
      this.db.financialProfile.findUnique({ where: { userId }, select: {
        primaryGoal: includeProfileGoal === true,
        memoryEnabled: includeMemory === true,
        proactiveAlertsEnabled: includeLoans === true || includeMemory === true,
        dismissedAlertKeys: includeLoans === true || includeMemory === true,
        existingDebtPaymentVnd: includeLoans === true, otherMonthlyDebtVnd: includeLoans === true,
      } }),
      includeLoans ? this.portfolio.getLoans(userId) : [],
      includeProfileGoal ? this.db.userFinancialGoal.findMany({ where: { userId }, take: 5, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        select: { title: true, goalType: true } }) : [],
    ])
    const memories = !includeMemory || profile?.memoryEnabled === false ? [] : await this.db.userMemory.findMany({ where: { userId }, take: 30,
      orderBy: [{ lastUsedAt: 'desc' }, { id: 'asc' }], select: { factKey: true, summaryText: true } })
    const primaryGoal = includeProfileGoal ? profile?.primaryGoal : null
    const debtProfile = includeLoans ? profile : null
    if (!primaryGoal && !debtProfile && !loans.length && !goals.length && !memories.length) return this.publicDigest()
    const banks = [...new Set([...loans.map(loan => loan.institutionName ?? ''), ...goals.map(goal => goal.title), ...memories.map(memory => memory.summaryText)]
      .flatMap(text => copilotBankCodes(text).includeBanks))].sort()
    const topics = [...new Set([...(primaryGoal ? goalTopics[primaryGoal] ?? [] : []),
      ...(loans.length ? ['INTEREST_RATE', 'BANKING'] : []), ...(goals.length ? ['INFLATION', 'MARKET'] : []),
      ...memories.flatMap(memory => memoryTopics[memory.factKey.split(':')[1]] ?? [])])].sort()
    const debt = reconcilePortfolioDebt(loans, debtProfile)
    const now = new Date()
    const edition = await this.publicEdition(now)
    const fingerprint = createHash('sha256').update(JSON.stringify([
      userId, banks, topics, debt.totalMonthlyDebtVnd, loans.map(loan => [loan.id, loan.updatedAt]),
      includeProfileGoal, includeLoans, includeMemory, primaryGoal,
      profile?.proactiveAlertsEnabled ?? true, profile?.dismissedAlertKeys ?? null,
      goals.length, edition.response.generatedAt,
    ])).digest('hex')
    const key = cacheKey + ':user:' + fingerprint
    const cached = RadarSpotlightResponseSchema.safeParse(await this.redis.getJson(key))
    if (cached.success && cached.data.mode === 'PERSONALIZED') return cached.data
    const alerts = profile?.proactiveAlertsEnabled === false || (!loans.length && !memories.length)
      ? [] : (await this.alerts.list(session, { profile, loans, memories })).items
    const alert = alerts.find(item => item.monthlyDeltaVnd && item.monthlyDeltaVnd !== '0')
    const cash = new Intl.NumberFormat('vi-VN')
    const formatCash = (value: string) => cash.format(BigInt(new Decimal(value).toFixed(0, Decimal.ROUND_HALF_UP)))
    const summary = [
      debt.totalMonthlyDebtVnd !== '0' && `Trả nợ mỗi tháng ${formatCash(debt.totalMonthlyDebtVnd)} ₫`,
      primaryGoal && goalLabels[primaryGoal] && `Mục tiêu ${goalLabels[primaryGoal]}`,
      !primaryGoal && goals.length && `Đang theo dõi ${goals.length} mục tiêu`,
      alert?.monthlyDeltaVnd && `${alert.kind === 'PROMO_ENDING' ? 'Sắp hết ưu đãi' : 'Biến động lãi suất'}: khoản trả có thể đổi ${formatCash(alert.monthlyDeltaVnd)} ₫/tháng`,
    ].filter(Boolean).join(' · ') || null
    const result = digest(edition.stories, now, { banks, topics, summary })
    await this.redis.setJson(key, result, 120)
    return result
  }
}
