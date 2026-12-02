import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PrismaService } from '../../common/prisma.service'
import type { RedisService } from '../../common/redis.service'
import { radarSpotlightCacheKey } from '../../common/public-cache-keys'
import type { PortfolioService } from '../profile-auth/portfolio.service'
import type { ProactiveAlertsService } from './proactive-alerts.service'
import { RadarSpotlightService } from './radar-spotlight.service'
import { RadarController } from './radar.controller'
import type { RadarService } from './radar.service'
import type { FastifyRequest } from 'fastify'

const now = new Date('2026-11-30T03:00:00.000Z')
const guest = { kind: 'guest', guestSessionId: 'guest-session' } as const
const owner = { kind: 'user', userId: 'signed-in-owner' } as const
const fullConsent = { enabled: true, includeProfileGoal: true, includeLoans: true, includeMemory: true } as const
const otherOwner = { kind: 'user', userId: 'another-user' } as const
const id = (n: number) => '368235dc-70f3-4ce4-a34f-' + String(n).padStart(12, '0')

function source(sourceKey: string, name: string, endpointUrl: string, isTrustedForAlerts = false) {
  return { source: { sourceKey, name, endpointUrl, isTrustedForAlerts, isActive: true }, sourceUrl: endpointUrl }
}

const cafef = source('cafef', 'CafeF', 'https://cafef.vn/tin-moi')
const economy = source('vneconomy', 'VnEconomy', 'https://www.vneconomy.vn/tin-moi')
const ncsc = source('ncsc', 'Tín nhiệm mạng', 'https://tinnhiemmang.vn/canh-bao', true)
const unknown = source('unknown', 'Nguồn khác', 'https://nguon-khac.example.vn/tin-moi')

function article(n: number, title: string, ageHours: number, categoryCode: string, sources = [cafef], hasRateDelta = false) {
  return {
    id: id(n), title, publishedAt: new Date(+now - ageHours * 3_600_000),
    summaryText: null,
    categories: [{ categoryCode }], sources,
    impactAnalyses: [{ suggestedRateDelta: hasRateDelta ? '0.25' : null, aiAssessmentJson: { sourceRateVerified: hasRateDelta } }],
  }
}

function fixture() {
  const records = new Map<string, unknown>()
  const expiry = new Map<string, number>()
  const cache = {
    getJson: vi.fn(async (key: string) => (expiry.get(key) ?? 0) > Date.now() ? records.get(key) ?? null : null),
    setJson: vi.fn(async (key: string, value: unknown, ttl: number) => { records.set(key, value); expiry.set(key, Date.now() + ttl * 1_000) }),
  }
  const db = {
    marketArticle: { findMany: vi.fn().mockResolvedValue([]) },
    threatAlert: { findMany: vi.fn().mockResolvedValue([]) },
    financialProfile: { findUnique: vi.fn().mockResolvedValue(null) },
    userFinancialGoal: { findMany: vi.fn().mockResolvedValue([]) },
    userMemory: { findMany: vi.fn().mockResolvedValue([]) },
  }
  const portfolio = { getLoans: vi.fn().mockResolvedValue([]) }
  const alerts = { list: vi.fn().mockResolvedValue({ enabled: true, requiresLogin: false, items: [] }) }
  const spotlight = new RadarSpotlightService(db as unknown as PrismaService, cache as unknown as RedisService,
    portfolio as unknown as PortfolioService, alerts as unknown as ProactiveAlertsService)
  return { spotlight, db, portfolio, alerts, cache, records }
}

beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(now) })
afterEach(() => vi.useRealTimers())

describe('Radar Spotlight', () => {
  it('shows the public digest for a signed-in viewer without consent and skips all private reads', async () => {
    const { spotlight, db, portfolio, alerts } = fixture()
    db.financialProfile.findUnique.mockResolvedValue({ primaryGoal: 'BORROW_SAFE' })
    expect(await spotlight.forViewer(owner)).toMatchObject({ mode: 'HOT_TREND', personalSummary: null })
    expect(db.financialProfile.findUnique).not.toHaveBeenCalled()
    expect(db.userFinancialGoal.findMany).not.toHaveBeenCalled()
    expect(db.userMemory.findMany).not.toHaveBeenCalled()
    expect(portfolio.getLoans).not.toHaveBeenCalled()
    expect(alerts.list).not.toHaveBeenCalled()
  })

  it('ignores a stale viewer identifier and isolates a current viewer’s granted profile scope', async () => {
    const { spotlight, db, portfolio } = fixture()
    const controller = new RadarController({} as RadarService, spotlight)
    const request = { session: owner } as FastifyRequest
    expect(await controller.spotlight(request, { personalize: '1', viewer: otherOwner.userId, includeProfileGoal: '1' }))
      .toMatchObject({ mode: 'HOT_TREND', personalSummary: null })
    expect(db.financialProfile.findUnique).not.toHaveBeenCalled()

    db.financialProfile.findUnique.mockResolvedValue({ primaryGoal: 'BORROW_SAFE' })
    expect(await controller.spotlight(request, { personalize: '1', viewer: owner.userId, includeProfileGoal: '1' }))
      .toMatchObject({ mode: 'PERSONALIZED', personalSummary: 'Mục tiêu vay an toàn' })
    expect(db.financialProfile.findUnique).toHaveBeenCalledWith({ where: { userId: owner.userId },
      select: { primaryGoal: true, memoryEnabled: false, proactiveAlertsEnabled: false, dismissedAlertKeys: false,
        existingDebtPaymentVnd: false, otherMonthlyDebtVnd: false } })
    expect(portfolio.getLoans).not.toHaveBeenCalled()
    expect(db.userMemory.findMany).not.toHaveBeenCalled()
  })

  it('uses four signals deterministically, balances finance and scam, and reads no private data for guests', async () => {
    const { spotlight, db, portfolio, alerts, cache } = fixture()
    const rate = article(1, 'Vietcombank điều chỉnh biểu lãi suất tiết kiệm tháng 11', 3, 'INTEREST_RATE', [cafef], true)
    const coverage = article(2, 'Vietcombank điều chỉnh biểu lãi suất tiết kiệm tháng 11 từ hôm nay', 8, 'INTEREST_RATE', [economy])
    const inflation = article(3, 'Giá thực phẩm giảm giúp hạ áp lực lạm phát', 20, 'INFLATION')
    const newAlert = article(4, 'Cảnh báo cuộc gọi giả danh cảnh sát', 80, 'POLICY', [ncsc])
    const scam = article(5, 'Phát hiện trang giả mạo để đánh cắp mã xác thực', 30, 'FINANCIAL_FRAUD', [ncsc])
    const expired = article(6, 'Mức lãi đã hết hạn', 73, 'INTEREST_RATE')
    db.marketArticle.findMany.mockResolvedValue([coverage, scam, inflation, expired, rate])
    db.threatAlert.findMany.mockResolvedValue([{
      id: id(41), tacticSummary: 'Cảnh báo cuộc gọi giả danh cảnh sát',
      publishedAt: new Date(+now - 7 * 3_600_000),
      evidence: [{ articleSource: { ...ncsc, article: newAlert } }],
    }])

    const digest = await spotlight.forViewer(guest)
    expect(digest).toMatchObject({ mode: 'HOT_TREND', personalSummary: null })
    expect(digest.items.map(item => [item.id, item.category, item.score])).toEqual([
      [id(1), 'FINANCE', 85], [id(41), 'SCAM', 43], [id(5), 'SCAM', 35], [id(3), 'FINANCE', 30],
    ])
    expect(digest.items[1].href).toBe('/radar/' + id(41) + '?kind=alert')
    expect(digest.synthesis).toHaveLength(4)
    expect(db.financialProfile.findUnique).not.toHaveBeenCalled()
    expect(db.userFinancialGoal.findMany).not.toHaveBeenCalled()
    expect(db.userMemory.findMany).not.toHaveBeenCalled()
    expect(portfolio.getLoans).not.toHaveBeenCalled()
    expect(alerts.list).not.toHaveBeenCalled()
    expect(db.threatAlert.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ verificationStatus: 'VERIFIED', publishedAt: { gte: new Date(+now - 72 * 3_600_000), lte: now } }),
    }))
    expect(cache.setJson).toHaveBeenCalledWith(expect.any(String), expect.any(Object), 900)
    expect(await spotlight.publicDigest()).toEqual(digest)
    expect(db.threatAlert.findMany).toHaveBeenCalledTimes(1)
  })

  it('does not award corroboration to the same publisher, untrusted publishers, or stories outside the cluster window', async () => {
    const { spotlight, db } = fixture()
    const title = 'Vietcombank tăng biểu lãi suất tiết kiệm tháng 11'
    const secondaryDesk = source('secondary', 'Bàn tin cùng nguồn', 'https://www.cafef.vn/tin-moi', true)
    db.marketArticle.findMany.mockResolvedValue([
      article(1, title, 1, 'INTEREST_RATE', [cafef, secondaryDesk]),
      article(2, title, 10, 'INTEREST_RATE', [unknown]),
      article(3, title, 52, 'INTEREST_RATE', [economy]),
    ])
    const digest = await spotlight.publicDigest()
    expect(digest.items.find(item => item.id === id(1))?.score).toBe(45)
  })

  it('keeps personalized caches viewer scoped and immediately stops using memories when they are disabled', async () => {
    const { spotlight, db, portfolio, alerts, cache, records } = fixture()
    const news = article(1, 'Vietcombank điều chỉnh lãi suất vay', 2, 'BANKING')
    const publicNews = article(2, 'Lạm phát giảm trong tháng', 1, 'INFLATION')
    db.marketArticle.findMany.mockResolvedValue([news, publicNews])
    db.userMemory.findMany.mockResolvedValue([{ factKey: 'PREFERENCE:bank', summaryText: 'Theo dõi Vietcombank, Nguyễn Văn Riêng' }])
    db.financialProfile.findUnique.mockImplementation(async ({ where: { userId } }) => userId === owner.userId
      ? { primaryGoal: 'SAVE_INVEST', memoryEnabled: true, proactiveAlertsEnabled: false, existingDebtPaymentVnd: null, otherMonthlyDebtVnd: null }
      : { primaryGoal: 'SAVE_INVEST', memoryEnabled: false, proactiveAlertsEnabled: false, existingDebtPaymentVnd: null, otherMonthlyDebtVnd: null })
    const customized = await spotlight.forViewer(owner, fullConsent)
    expect(customized.items.find(item => item.id === id(1))?.score).toBe(60)
    expect(customized).toMatchObject({ mode: 'PERSONALIZED', personalSummary: expect.stringContaining('tiết kiệm') })
    expect(JSON.stringify(customized)).not.toContain('Nguyễn Văn Riêng')
    expect(portfolio.getLoans).toHaveBeenCalledWith(owner.userId)
    expect(db.userMemory.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { userId: owner.userId } }))
    expect(await spotlight.forViewer(owner, fullConsent)).toEqual(customized)
    const other = await spotlight.forViewer(otherOwner, fullConsent)
    expect(other.items.find(item => item.id === id(1))?.score).toBe(45)
    db.financialProfile.findUnique.mockResolvedValue({ primaryGoal: 'SAVE_INVEST', memoryEnabled: false, proactiveAlertsEnabled: false })
    const afterOptOut = await spotlight.forViewer(owner, fullConsent)
    expect(afterOptOut.items.find(item => item.id === id(1))?.score).toBe(45)
    expect(cache.setJson.mock.calls.filter((call) => call[2] === 120)).toHaveLength(3)
    expect([...records.keys()].join(' ')).not.toContain('Nguyễn Văn Riêng')
    expect(alerts.list).not.toHaveBeenCalled()
    expect((await spotlight.forViewer(guest)).personalSummary).toBeNull()
  })

  it('uses the public digest for a new user without saved signals', async () => {
    const { spotlight } = fixture()
    expect(await spotlight.forViewer(owner, fullConsent)).toEqual(await spotlight.publicDigest())
  })

  it('keeps opposing rate movements distinct and finds fraud outside the finance query limit', async () => {
    const { spotlight, db } = fixture()
    const rise = article(1, 'Vietcombank tăng biểu lãi suất tiết kiệm tháng 11', 2, 'INTEREST_RATE', [cafef])
    const fall = article(2, 'Vietcombank giảm biểu lãi suất tiết kiệm tháng 11', 3, 'INTEREST_RATE', [economy])
    const scam = article(3, 'Cảnh sát phát hiện cuộc gọi giả mạo', 40, 'FINANCIAL_FRAUD')
    db.marketArticle.findMany.mockImplementation(async ({ where }) => where.categories?.some?.categoryCode === 'FINANCIAL_FRAUD'
      ? [scam] : [rise, fall, ...Array.from({ length: 98 }, (_, i) => article(i + 10, rise.title, 2, 'INTEREST_RATE'))])
    const result = await spotlight.publicDigest()
    expect(result.items.map(item => [item.id, item.score])).toEqual([[id(1), 45], [id(2), 45], [id(3), 35]])
  })

  it('includes a verified manual notice even without article evidence', async () => {
    const { spotlight, db } = fixture()
    db.threatAlert.findMany.mockResolvedValue([{ id: id(7), tacticSummary: 'Cảnh báo cuộc gọi giả danh tổng đài', publishedAt: now, evidence: [] }])
    const result = await spotlight.publicDigest()
    expect(result.items).toEqual([expect.objectContaining({ id: id(7), href: '/radar/' + id(7) + '?kind=alert', score: 50 })])
  })

  it('builds a compact Vietnamese excerpt from a locally stored article lead', async () => {
    const { spotlight, db } = fixture()
    db.marketArticle.findMany.mockResolvedValue([{ ...article(1, 'Cảnh báo mạo danh mới', 3, 'FINANCIAL_FRAUD'),
      summaryText: 'Trần Minh An nhận được một cuộc gọi mạo danh. ' + 'Kẻ gian yêu cầu người nghe cung cấp mã xác thực. '.repeat(8) }])
    const result = await spotlight.publicDigest()
    const excerpt = result.synthesis[0]
    expect(excerpt).toContain('Trần Minh An')
    expect(excerpt.length).toBeLessThanOrEqual(170)
    expect(excerpt).toMatch(/…$/)
  })

  it('classifies a banking fraud headline and bypasses an old digest and redacted excerpts', async () => {
    const { spotlight, db, cache } = fixture()
    const headline = 'Hai chủ công ty lừa ngân hàng 12 tỷ đồng từ hợp đồng khống'
    const neutralHeadline = 'Ngân hàng triển khai hợp đồng không cần chữ ký giấy'
    await cache.setJson('fincopilot:radar:spotlight:v3', { response: { synthesis: ['[ĐÃ CHE]'] } }, 900)
    db.marketArticle.findMany.mockResolvedValue([
      { ...article(1, headline, 2, 'BANKING'), summaryText: '[ĐÃ CHE] bị truy tố.' },
      { ...article(2, 'Ngân hàng công bố biểu phí mới', 2, 'BANKING'), summaryText: 'Chi tiết qua STK: 22223333.' },
      article(3, neutralHeadline, 2, 'BANKING'),
      article(4, 'Phát hiện hợp đồng khống trong bộ hồ sơ tín dụng', 9, 'BANKING'),
    ])
    const digest = await spotlight.publicDigest()
    expect(digest.items.map(({ title, category }) => [title, category])).toEqual([
      [headline, 'SCAM'], ['Ngân hàng công bố biểu phí mới', 'FINANCE'], [neutralHeadline, 'FINANCE'],
      ['Phát hiện hợp đồng khống trong bộ hồ sơ tín dụng', 'SCAM'],
    ])
    expect(digest.synthesis).toEqual([
      'Xem tình huống được ghi nhận và dấu hiệu cần lưu ý trong bài viết.', 'Mở bài viết để xem chi tiết thông tin được công bố.',
      'Mở bài viết để xem chi tiết thông tin được công bố.', 'Xem tình huống được ghi nhận và dấu hiệu cần lưu ý trong bài viết.',
    ])
    expect(cache.getJson).toHaveBeenCalledWith(radarSpotlightCacheKey)
    expect(cache.getJson).not.toHaveBeenCalledWith('fincopilot:radar:spotlight:v3')
  })

  it('uses structured rate memories and the legacy other-debt fallback without exposing private memory text', async () => {
    const { spotlight, db } = fixture()
    db.marketArticle.findMany.mockResolvedValue([article(1, 'Thay đổi mức lãi suất cho vay', 2, 'INTEREST_RATE'),
      article(2, 'Giá thực phẩm giảm giúp hạ áp lực lạm phát', 3, 'INFLATION')])
    db.userMemory.findMany.mockResolvedValue([{ factKey: 'PREFERENCE:rate', summaryText: 'Ưu tiên lãi suất cố định' }])
    db.financialProfile.findUnique.mockResolvedValue({ memoryEnabled: true, proactiveAlertsEnabled: false,
      primaryGoal: null, existingDebtPaymentVnd: null, otherMonthlyDebtVnd: { toFixed: () => '1250000' } })
    const result = await spotlight.forViewer(owner, fullConsent)
    expect(result.items.map(item => item.score)).toEqual([60, 37])
    expect(result.personalSummary).toContain('1.250.000 ₫')
    expect(JSON.stringify(result)).not.toContain('Ưu tiên lãi suất cố định')
    db.financialProfile.findUnique.mockResolvedValue({ memoryEnabled: false, proactiveAlertsEnabled: false })
    expect((await spotlight.forViewer(owner, fullConsent)).items.map(item => item.score)).toEqual([45, 37])
  })

  it('refreshes the public digest within fifteen minutes of reading its sources', async () => {
    const { spotlight, db } = fixture()
    db.financialProfile.findUnique.mockResolvedValue({ memoryEnabled: false, proactiveAlertsEnabled: false, primaryGoal: 'BORROW_SAFE' })
    db.marketArticle.findMany.mockResolvedValue([article(1, 'Ngân hàng điều chỉnh lãi suất', 1, 'INTEREST_RATE')])
    await spotlight.forViewer(owner, fullConsent)
    vi.setSystemTime(+now + 14 * 60_000)
    expect((await spotlight.publicDigest()).items[0]?.id).toBe(id(1))
    db.marketArticle.findMany.mockResolvedValue([article(2, 'Lạm phát thay đổi trong tháng', 1, 'INFLATION')])
    vi.setSystemTime(+now + 16 * 60_000)
    expect((await spotlight.publicDigest()).items[0]?.id).toBe(id(2))
  })

  it('skips proactive alert recomputation on personalized cache hit and passes preloaded records on miss', async () => {
    const { spotlight, db, alerts } = fixture()
    db.marketArticle.findMany.mockResolvedValue([article(1, 'Ngân hàng điều chỉnh lãi suất', 1, 'INTEREST_RATE')])
    db.financialProfile.findUnique.mockResolvedValue({
      primaryGoal: 'BORROW_SAFE', memoryEnabled: true, proactiveAlertsEnabled: true, dismissedAlertKeys: [],
      existingDebtPaymentVnd: null, otherMonthlyDebtVnd: null,
    })
    db.userMemory.findMany.mockResolvedValue([{ factKey: 'PREFERENCE:bank', summaryText: 'Theo dõi VPBank' }])
    const first = await spotlight.forViewer(owner, fullConsent)
    const second = await spotlight.forViewer(owner, fullConsent)
    expect(second).toEqual(first)
    expect(alerts.list).toHaveBeenCalledTimes(1)
    expect(alerts.list).toHaveBeenCalledWith(owner, expect.objectContaining({
      loans: [], memories: [{ factKey: 'PREFERENCE:bank', summaryText: 'Theo dõi VPBank' }],
    }))
  })

  it('distinguishes accented scam headlines from neutral "lựa" choices and detects impersonation keywords', async () => {
    const { spotlight, db } = fixture()
    db.marketArticle.findMany.mockResolvedValue([
      article(1, 'Cách lựa ngân hàng vay mua nhà tốt nhất', 2, 'BANKING'),
      article(2, 'Lựa tiền gửi kỳ hạn nào có lợi?', 3, 'INTEREST_RATE'),
    ])
    const neutral = await spotlight.publicDigest()
    expect(neutral.items.map(({ title, category }) => [title, category])).toEqual([
      ['Cách lựa ngân hàng vay mua nhà tốt nhất', 'FINANCE'],
      ['Lựa tiền gửi kỳ hạn nào có lợi?', 'FINANCE'],
    ])

    const secondFixture = fixture()
    secondFixture.db.marketArticle.findMany.mockResolvedValue([
      article(1, 'Cảnh báo cuộc gọi giả danh nhân viên ngân hàng', 2, 'BANKING'),
      article(2, 'Mạo danh tổng đài yêu cầu chuyển khoản', 3, 'POLICY'),
      article(3, 'Ngân hàng công bố lãi suất mới', 1, 'INTEREST_RATE'),
    ])
    const impersonation = await secondFixture.spotlight.publicDigest()
    expect(impersonation.items.map(({ title, category }) => [title, category])).toEqual([
      ['Cảnh báo cuộc gọi giả danh nhân viên ngân hàng', 'SCAM'],
      ['Mạo danh tổng đài yêu cầu chuyển khoản', 'SCAM'],
      ['Ngân hàng công bố lãi suất mới', 'FINANCE'],
    ])
  })
})
