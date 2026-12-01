import { relevantHeadline } from './legal-feed'
import { createHash } from 'node:crypto'
import { Readable } from 'node:stream'
import { brotliCompressSync, gzipSync } from 'node:zlib'
import { describe, expect, it, vi } from 'vitest'
import type { Job } from 'bullmq'
import type { PrismaService } from '../../common/prisma.service'
import * as threatSafety from '../admin/threat-safety'
import { fetchPublicImage } from '../admin/threat-safety'
import * as threatDraft from '../forensic/threat-draft'
import { cleanArticleSummary, extractArticleExcerpt, extractArticleMetaSummary, looksEnglishAnalysis, redactArticlePii } from './radar-article-insight'
import { articleImageUrl, categoriesFor, dateOnly, extractOgImageUrl, parseFeed, RadarService } from './radar.service'

describe('Radar analysis reuse and ingestion limits', () => {
  const session = { kind: 'guest', guestSessionId: 'guest-1' } as const
  const user = { kind: 'user', userId: 'user-1' } as const
  const article = { id: 'article-1', title: 'Lãi suất điều chỉnh', summaryText: 'Ngân hàng công bố mức lãi mới.', publishedAt: new Date(), sources: [] }
  const stamp = (goal: string | null = null, hasBody = false) => createHash('sha256')
    .update(JSON.stringify(['v3', hasBody, article.title, article.summaryText, goal, null, null, null, null, null, []])).digest('hex')
  const saved = { extractedFactsJson: ['Dữ kiện nguồn'], aiAssessmentJson: { text: 'Phân tích đã lưu', contextStamp: stamp(), sourceRateVerified: true },
    suggestedRateDelta: '1.25', createdAt: new Date() }
  function analysisHarness() {
    const findFirst = vi.fn().mockResolvedValue(saved)
    const create = vi.fn().mockResolvedValue(saved)
    const analysis = { findFirst, create }
    const tx = { articleImpactAnalysis: analysis, $queryRaw: vi.fn() }
    const prisma = { articleImpactAnalysis: analysis, marketArticle: { findUnique: vi.fn().mockResolvedValue(article) },
      userLoanAccount: { findMany: vi.fn().mockResolvedValue([]) },
      $transaction: vi.fn((run: (client: typeof tx) => unknown) => run(tx)) }
    const generateStructured = vi.fn().mockResolvedValue({ extractedFacts: ['Dữ kiện nguồn'], aiAssessment: 'Phân tích đã lưu', topics: [], isFraudAlert: false })
    const getActiveProfile = vi.fn().mockResolvedValue({ id: 'profile-1', primaryGoal: 'BORROW_SAFE' })
    const service = Object.create(RadarService.prototype) as RadarService
    Object.assign(service, {
      prisma, ai: { generateStructured }, profiles: { getActiveProfile }, impactInFlight: new Map(), bodyInFlight: new Map(), logger: { warn: vi.fn() },
    })
    return { service, prisma, findFirst, create, generateStructured, tx, getActiveProfile }
  }

  it('reuses the latest general analysis without another model call or write', async () => {
    const { service, prisma, findFirst, create, generateStructured, getActiveProfile } = analysisHarness()
    await expect(service.analyzeArticle(article.id, session)).resolves.toMatchObject({
      mode: 'GENERAL', assessment: 'Phân tích đã lưu', facts: ['Dữ kiện nguồn'], suggestedRateDelta: '1.25',
    })
    expect(findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { articleId: article.id, analysisMode: 'GENERAL', profileId: null } }))
    expect(generateStructured).not.toHaveBeenCalled()
    expect(getActiveProfile).not.toHaveBeenCalled()
    expect(prisma.$transaction).not.toHaveBeenCalled()
    expect(create).not.toHaveBeenCalled()
  })

  it('does not expose a previously cached rate suggestion without supporting source evidence', async () => {
    const { service, findFirst } = analysisHarness()
    findFirst.mockResolvedValue({ ...saved, aiAssessmentJson: { text: 'Phân tích đã lưu', contextStamp: stamp() } })
    await expect(service.analyzeArticle(article.id, session)).resolves.toMatchObject({ suggestedRateDelta: null })
  })

  it.each([
    ['Thông báo lịch nghỉ lễ', 'Chi nhánh mở cửa lại ngày 5 tháng 1.', '0.5', null],
    ['Ngân hàng công bố lãi suất mới', 'Xem thông báo trên trang ngân hàng.', '0.5', null],
    ['Ngân hàng giữ nguyên lãi suất 5%', 'Xem thông báo trên trang ngân hàng.', '2', null],
    ['Lãi suất tiền gửi từ 5% đến 6% tùy kỳ hạn', 'Xem biểu lãi theo kỳ hạn.', '1', null],
    ['Ngân hàng không giảm lãi suất cho vay 0,5 điểm %', 'Áp dụng từ hôm nay.', '-0.5', null],
    ['Ngân hàng hạ lãi suất cho vay 0,5 điểm %', 'Áp dụng biểu lãi mới từ hôm nay.', '0.5', null],
    ['Ngân hàng hạ lãi suất cho vay 0,5 điểm %', 'Áp dụng biểu lãi mới từ hôm nay.', '-0.5', '-0.5'],
    ['Ngân hàng giảm lãi suất từ 5% xuống 4,5%', 'Áp dụng biểu lãi mới từ hôm nay.', '-0.5', '-0.5'],
  ])('grounds the suggested rate change for %s', async (title, summaryText, proposed, expected) => {
    const { service, prisma, findFirst, create, generateStructured } = analysisHarness()
    prisma.marketArticle.findUnique.mockResolvedValue({ ...article, title, summaryText })
    findFirst.mockResolvedValue(null)
    generateStructured.mockResolvedValue({
      extractedFacts: [summaryText], aiAssessment: 'Đọc thông báo chính thức.', topics: [], isFraudAlert: false, suggestedRateDelta: proposed,
    })
    await service.analyzeArticle(article.id, session)
    expect(create).toHaveBeenCalledWith({ data: expect.objectContaining({ suggestedRateDelta: expected }) })
  })

  it('classifies a securities scam draft by source evidence instead of phishing', async () => {
    const { service, prisma, findFirst, generateStructured } = analysisHarness()
    prisma.marketArticle.findUnique.mockResolvedValue({
      ...article, title: 'Cảnh báo sàn chứng khoán quốc tế giả mạo',
      summaryText: 'Đối tượng dụ nạn nhân đầu tư chứng khoán để chiếm đoạt tiền.',
      sources: [{ sourceId: 'trusted', sourceUrl: 'https://publisher.example/story', source: { name: 'Nguồn báo', isTrustedForAlerts: true } }],
    })
    findFirst.mockResolvedValue(null)
    generateStructured.mockResolvedValue({
      extractedFacts: ['Cảnh báo sàn chứng khoán giả.'], aiAssessment: 'Đề nghị xác minh đơn vị đầu tư.',
      isFraudAlert: true, indicators: [{ indicatorType: 'KEYWORD', indicatorText: 'sàn chứng khoán giả' }], topics: [],
    })
    Object.assign(service, { threatMemory: { get: vi.fn().mockResolvedValue({ trusted: [] }) } })
    const attach = vi.spyOn(threatDraft, 'attachThreatDraft').mockResolvedValue({ proposal: 1, attached: 0 })
    try {
      await service.analyzeArticle(article.id, session)
      expect(attach).toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.objectContaining({
        origin: 'RADAR_AUTO', draft: expect.objectContaining({ threatCategory: 'INVESTMENT_SCAM' }),
      }))
    } finally { attach.mockRestore() }
  })

  it('replaces an English cache row and supplies the Vietnamese article lead to the model', async () => {
    const { service, findFirst, create, generateStructured } = analysisHarness()
    findFirst.mockResolvedValue({ ...saved, extractedFactsJson: ['There is a scam involving livestream.'],
      aiAssessmentJson: { text: 'The bank has changed its lending rate this month.' } })
    await expect(service.analyzeArticle(article.id, session)).resolves.toMatchObject({ assessment: 'Phân tích đã lưu' })
    expect(generateStructured).toHaveBeenCalledWith('RADAR_CLASSIFY_IMPACT', expect.anything(), expect.objectContaining({
      article: expect.objectContaining({ summaryText: article.summaryText }),
      instruction: expect.stringContaining('tiếng Việt'),
    }))
    expect(create).toHaveBeenCalledOnce()
  })

  it('rejects terse English in legacy facts and new provider output', async () => {
    const { service, findFirst, create, generateStructured } = analysisHarness()
    const english = ['Police arrest suspects.', 'Victims lost money.']
    const assessment = 'Customers lost money after opening fraudulent links.'
    const actions = ['Contact local authorities immediately.']
    findFirst.mockResolvedValue({ ...saved, extractedFactsJson: english, aiAssessmentJson: { text: assessment, actionItems: actions } })
    generateStructured.mockResolvedValue({ extractedFacts: english, aiAssessment: assessment, actionItems: actions })
    await expect(service.analyzeArticle(article.id, session)).resolves.toMatchObject({ assessment: null, unavailable: true })
    expect(generateStructured).toHaveBeenCalledTimes(2)
    expect(create).not.toHaveBeenCalled()
  })

  it('refreshes a cached Vietnamese assessment when a legacy article gains a summary', async () => {
    const { service, prisma, create, generateStructured } = analysisHarness()
    const updateMany = vi.fn().mockResolvedValue({ count: 1 })
    Object.assign(prisma.marketArticle, { updateMany })
    Object.assign(service, { summaryInFlight: new Map() })
    prisma.marketArticle.findUnique.mockResolvedValue({ ...article, summaryText: null, canonicalUrl: 'https://publisher.example/article' })
    const fetchDocument = vi.spyOn(threatSafety, 'fetchPublicDocument').mockResolvedValue({
      url: 'https://publisher.example/article', text: '<head><meta name="description" content="Ngân hàng hạ lãi suất cho vay thêm nửa điểm."></head>',
    } as Awaited<ReturnType<typeof threatSafety.fetchPublicDocument>>)
    try {
      await expect(service.analyzeArticle(article.id, session)).resolves.toMatchObject({ assessment: 'Phân tích đã lưu' })
      expect(fetchDocument).toHaveBeenCalledWith('https://publisher.example/article', { timeoutMs: 3500 })
      expect(updateMany).toHaveBeenCalledWith({ where: { id: article.id, summaryText: null },
        data: { summaryText: 'Ngân hàng hạ lãi suất cho vay thêm nửa điểm.' } })
      expect(generateStructured).toHaveBeenCalledWith('RADAR_CLASSIFY_IMPACT', expect.anything(), expect.objectContaining({
        article: expect.objectContaining({ summaryText: 'Ngân hàng hạ lãi suất cho vay thêm nửa điểm.' }),
      }))
      expect(create).toHaveBeenCalledOnce()
    } finally { fetchDocument.mockRestore() }
  })

  it('uses the general path for a guest who requests the personalized mode', async () => {
    const { service, getActiveProfile } = analysisHarness()
    await expect(service.analyzeArticle(article.id, session, 'PERSONALIZED')).resolves.toMatchObject({ mode: 'GENERAL' })
    expect(getActiveProfile).not.toHaveBeenCalled()
  })

  it('checks the most recent 24 hours for the active profile only', async () => {
    const { service, findFirst, generateStructured } = analysisHarness()
    findFirst.mockResolvedValue({ ...saved, aiAssessmentJson: { ...saved.aiAssessmentJson, contextStamp: stamp('BORROW_SAFE', true) } })
    const start = Date.now()
    await service.analyzeArticle(article.id, user, 'PERSONALIZED')
    expect(findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: {
      articleId: article.id, analysisMode: 'PERSONALIZED', profileId: 'profile-1', createdAt: { gte: expect.any(Date) },
    } }))
    const cutoff = (findFirst.mock.calls[0][0] as { where: { createdAt: { gte: Date } } }).where.createdAt.gte.getTime()
    expect(cutoff).toBeGreaterThanOrEqual(start - 86_400_000)
    expect(cutoff).toBeLessThanOrEqual(Date.now() - 86_400_000)
    expect(generateStructured).not.toHaveBeenCalled()
  })

  it('coalesces concurrent requests and rechecks for other workers after taking the DB lock', async () => {
    const { service, findFirst, create, generateStructured, tx } = analysisHarness()
    findFirst.mockResolvedValueOnce(null)
    const both = await Promise.all([service.analyzeArticle(article.id, session), service.analyzeArticle(article.id, session)])
    expect(both[0]).toEqual(both[1])
    expect(generateStructured).toHaveBeenCalledOnce()
    expect(findFirst).toHaveBeenCalledTimes(2)
    expect(tx.$queryRaw).toHaveBeenCalledWith(expect.arrayContaining([expect.stringContaining('pg_advisory_xact_lock')]), 'radar-impact:article-1:general')
    expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(findFirst.mock.invocationCallOrder[1])
    expect(create).not.toHaveBeenCalled()
  })

  it('creates a replacement for an expired personalized analysis once', async () => {
    const { service, findFirst, create, generateStructured, tx } = analysisHarness()
    findFirst.mockResolvedValue(null)
    await expect(service.analyzeArticle(article.id, user, 'PERSONALIZED')).resolves.toMatchObject({
      mode: 'PERSONALIZED', facts: saved.extractedFactsJson,
    })
    expect(findFirst).toHaveBeenCalledTimes(2)
    expect(generateStructured).toHaveBeenCalledWith('RADAR_CLASSIFY_IMPACT', expect.anything(), expect.objectContaining({
      profile: {
        primaryGoal: 'BORROW_SAFE',
        riskAppetite: null,
        monthlyIncomeVnd: null,
        monthlyExpenseVnd: null,
        existingDebtPaymentVnd: null,
        liquidSavingsVnd: null,
        loans: [],
      },
    }))
    expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(create.mock.invocationCallOrder[0])
    expect(create).toHaveBeenCalledExactlyOnceWith({ data: expect.objectContaining({
      articleId: article.id, profileId: 'profile-1', analysisMode: 'PERSONALIZED',
    }) })
  })

  it('strips encoded HTML and personal numbers from RSS and page metadata', () => {
    const description = '&lt;p&gt;Lãi vay mới&lt;/p&gt; &lt;script&gt;ẩn&lt;/script&gt; STK: 1234567'
    expect(cleanArticleSummary(description)).toBe('Lãi vay mới STK: [ĐÃ CHE]')
    expect(extractArticleMetaSummary(`<head><script>'<meta name="description" content="Sai">'</script><meta content='${description}' property="og:description"></head>`))
      .toBe('Lãi vay mới STK: [ĐÃ CHE]')
    const [item] = parseFeed(`<rss><item><title>Tin tài chính</title><link>https://publisher.example/tin</link><description>${description}</description></item></rss>`,
      'RSS', 'https://publisher.example')
    expect(item.description).toBe('Lãi vay mới STK: [ĐÃ CHE]')
  })

  it('extracts figure-rich article body excerpts without navigation noise, short sidebar cards, or phone leaks', () => {
    const html = `<html><body>
      <article class="sidebar-card">Quỹ tái cơ cấu không cứu được thanh khoản.</article>
      <nav><p>Menu trang chủ và quảng cáo không liên quan dài hơn 30 ký tự.</p></nav>
      <main>
        <p>Kết phiên 29/11, VN-Index giảm 1,26 điểm xuống 1.652,64 điểm theo BVSC.</p>
        <p>HNX-Index giảm 1,81 điểm đóng cửa ở mức 226,30 điểm trong khi thanh khoản duy trì dưới mức trung bình 20 phiên gần nhất.</p>
        <p>Lãi suất huy động kỳ hạn 12 tháng giữ ở mức 5,8%/năm; liên hệ 0912345678 nếu cần hỗ trợ.</p>
      </main></body></html>`
    const excerpt = extractArticleExcerpt(html)
    expect(excerpt).toContain('1.652,64 điểm theo BVSC')
    expect(excerpt).toContain('226,30 điểm')
    expect(excerpt).toContain('5,8%/năm')
    expect(excerpt).not.toContain('Quỹ tái cơ cấu')
    expect(excerpt).not.toContain('Menu trang chủ')
    expect(excerpt).not.toContain('0912345678')
  })

  it('decompresses gzip and brotli text streams cleanly', async () => {
    const html = '<article><p>VN-Index giảm 1,26 điểm xuống 1.652,64 điểm.</p></article>'
    await expect(threatSafety.readDecodedTextStream(Readable.from([gzipSync(html)]), 'gzip')).resolves.toBe(html)
    await expect(threatSafety.readDecodedTextStream(Readable.from([brotliCompressSync(html)]), 'br')).resolves.toBe(html)
  })

  it('passes decompressed bodyExcerpt into RADAR_CLASSIFY_IMPACT and skips refetch when body-backed analysis is cached', async () => {
    const { service, prisma, findFirst, create, generateStructured } = analysisHarness()
    const bodyHtml = `<article><p>Kết phiên 29/11, VN-Index giảm 1,26 điểm xuống 1.652,64 điểm.</p><p>HNX-Index giảm 1,81 điểm đóng cửa ở 226,30 điểm với thanh khoản thấp hơn trung bình 20 phiên.</p><p>Công ty Chứng khoán Bảo Việt khuyến nghị nhà đầu tư thận trọng ở vùng 1.650 điểm.</p></article>`
    const withSource = { ...article, canonicalUrl: 'https://vneconomy.vn/test.htm', sources: [{ sourceId: 's1', sourceUrl: 'https://vneconomy.vn/test.htm', source: { name: 'VnEconomy', isTrustedForAlerts: false } }] }
    prisma.marketArticle.findUnique.mockResolvedValue(withSource)
    findFirst.mockResolvedValue(null)
    generateStructured.mockResolvedValue({
      extractedFacts: ['VN-Index giảm 1,26 điểm xuống 1.652,64 điểm', 'HNX-Index giảm 1,81 điểm xuống 226,30 điểm', 'BVSC khuyến nghị thận trọng quanh 1.650 điểm', 'Thanh khoản dưới trung bình 20 phiên'],
      aiAssessment: 'Thị trường dao động quanh 1.650 điểm nên cần giữ tỷ trọng hợp lý.',
      topics: ['MARKET'],
      actionItems: ['Theo dõi mốc 1.650 điểm'],
      isFraudAlert: false,
      indicators: [],
    })
    const cachedRow = {
      extractedFactsJson: ['VN-Index giảm 1,26 điểm xuống 1.652,64 điểm', 'HNX-Index giảm 1,81 điểm xuống 226,30 điểm', 'BVSC khuyến nghị thận trọng quanh 1.650 điểm', 'Thanh khoản dưới trung bình 20 phiên'],
      aiAssessmentJson: { text: 'Thị trường dao động quanh 1.650 điểm nên cần giữ tỷ trọng hợp lý.', contextStamp: stamp(null, true) },
      suggestedRateDelta: null,
      createdAt: new Date(),
    }
    create.mockResolvedValue(cachedRow)
    const fetchSpy = vi.spyOn(threatSafety, 'fetchPublicDocument').mockResolvedValue({ url: 'https://vneconomy.vn/test.htm', text: bodyHtml })
    try {
      const first = await service.analyzeArticle(article.id, session, 'GENERAL')
      expect(first.facts).toHaveLength(4)
      expect(generateStructured).toHaveBeenCalledWith('RADAR_CLASSIFY_IMPACT', expect.anything(), expect.objectContaining({
        article: expect.objectContaining({ bodyExcerpt: expect.stringContaining('1.652,64 điểm') }),
      }))
      findFirst.mockResolvedValue(cachedRow)
      await service.analyzeArticle(article.id, session, 'GENERAL')
      expect(fetchSpy).toHaveBeenCalledTimes(1)
    } finally {
      fetchSpy.mockRestore()
    }
  })

  it('removes person names and labeled home addresses without losing financial amounts', () => {
    const source = 'Trần Minh An bị yêu cầu nộp 2,5 triệu đồng. Địa chỉ cư trú: 8 đường Mẫu, phường Ví Dụ.'
    expect(cleanArticleSummary(source)).toBe('Trần Minh An bị yêu cầu nộp 2,5 triệu đồng. Địa chỉ cư trú: [ĐÃ CHE].')
    expect(redactArticlePii(source)).toBe('[ĐÃ CHE] bị yêu cầu nộp 2,5 triệu đồng. Địa chỉ cư trú: [ĐÃ CHE].')
    expect(cleanArticleSummary('Gọi 0912345678. Email safe@example.test. CCCD: 012345678901. STK: 22223333. Thẻ 4555 1234 5678 9012.'))
      .toBe('Gọi [ĐÃ CHE]. Email [ĐÃ CHE]. CCCD: [ĐÃ CHE]. STK: [ĐÃ CHE]. Thẻ [ĐÃ CHE].')
  })

  it('preserves public press person names in article impact analysis while still masking sensitive identifiers', async () => {
    const { service, prisma, findFirst, create, generateStructured } = analysisHarness()
    prisma.marketArticle.findUnique.mockResolvedValue({ ...article, title: 'Cảnh báo số 0912345678, ngân hàng công bố lãi suất 5%.' })
    findFirst.mockResolvedValue(null)
    generateStructured.mockResolvedValue({
      extractedFacts: ['Bị can Nguyễn Văn Minh từng làm tại ngân hàng, gọi 0912345678 để vay.'],
      aiAssessment: 'Cần cảnh giác với thủ đoạn của Nguyễn Văn Minh qua số 0912345678 hoặc STK 22223333.',
      topics: ['FINANCIAL_FRAUD'],
      actionItems: ['Liên hệ cơ quan công an nếu từng giao dịch với Nguyễn Văn Minh qua email test@example.com.'],
      isFraudAlert: true,
      indicators: [],
    })
    create.mockImplementation(async ({ data }: { data: { extractedFactsJson: unknown; aiAssessmentJson: unknown } }) => ({
      extractedFactsJson: data.extractedFactsJson,
      aiAssessmentJson: data.aiAssessmentJson,
      suggestedRateDelta: null,
      createdAt: new Date(),
    }))
    const result = await service.analyzeArticle(article.id, session, 'GENERAL')
    expect(result.facts).toEqual(['Bị can Nguyễn Văn Minh từng làm tại ngân hàng, gọi [ĐÃ CHE] để vay.'])
    expect(result.assessment).toBe('Cần cảnh giác với thủ đoạn của Nguyễn Văn Minh qua số [ĐÃ CHE] hoặc STK [ĐÃ CHE].')
    expect(result.actionItems).toEqual(['Liên hệ cơ quan công an nếu từng giao dịch với Nguyễn Văn Minh qua email [ĐÃ CHE].'])
    expect(create).toHaveBeenCalledWith({ data: expect.objectContaining({
      aiAssessmentJson: expect.objectContaining({ sourceNumbers: ['5%'] }),
    }) })
  })

  it('detects English prose embedded in an otherwise Vietnamese analysis without false positives on Vietnamese accents or homographs', () => {
    expect(looksEnglishAnalysis(['Ngân hàng announces a lending rate hike.'], 'Lãi suất sau ưu đãi có thể thay đổi.')).toBe(true)
    expect(looksEnglishAnalysis(['Commercial lenders across Việt Nam adjusted deposit yields during November.'], 'Phân tích tổng quát.')).toBe(true)
    expect(looksEnglishAnalysis(['NHNN điều chỉnh lãi suất.'], 'Lãi suất sau ưu đãi có thể thay đổi.', ['Đối chiếu APR và phí.'])).toBe(false)
    expect(looksEnglishAnalysis(['Báo cáo tài chính quý 3/2026.', 'Chính sách tài khóa 2026.'], 'Cảnh báo an ninh do Công an phát.', ['Ví USDT TRC-20 thu phí 5%.'])).toBe(false)
  })

  it('persists an empty sentinel when an article has no meta description so later reads avoid refetching', async () => {
    const updateMany = vi.fn().mockResolvedValue({ count: 1 })
    const findUnique = vi.fn()
      .mockResolvedValueOnce({
        id: 'art-empty-meta', title: 'Tin không có mô tả', canonicalUrl: 'https://nhnn.gov.vn/tin',
        publishedAt: null, imageUrl: null, summaryText: null, categories: [],
        sources: [{ sourceId: 's1', sourceUrl: 'https://nhnn.gov.vn/tin', firstSeenAt: new Date(), lastSeenAt: new Date(), source: { id: 's1', name: 'NHNN', sourceKey: 'sbv' } }],
      })
      .mockResolvedValueOnce({
        id: 'art-empty-meta', title: 'Tin không có mô tả', canonicalUrl: 'https://nhnn.gov.vn/tin',
        publishedAt: null, imageUrl: null, summaryText: '', categories: [],
        sources: [{ sourceId: 's1', sourceUrl: 'https://nhnn.gov.vn/tin', firstSeenAt: new Date(), lastSeenAt: new Date(), source: { id: 's1', name: 'NHNN', sourceKey: 'sbv' } }],
      })
    const service = Object.create(RadarService.prototype) as RadarService
    ;(service as unknown as { prisma: PrismaService }).prisma = {
      marketArticle: { findUnique, updateMany },
      articleImpactAnalysis: { findMany: vi.fn().mockResolvedValue([]) },
    } as unknown as PrismaService
    ;(service as unknown as { summaryInFlight: Map<string, Promise<string | null>> }).summaryInFlight = new Map()
    const fetchSpy = vi.spyOn(threatSafety, 'fetchPublicDocument').mockResolvedValue({
      text: '<html><head><title>Tin</title></head><body></body></html>', url: 'https://nhnn.gov.vn/tin',
    })
    try {
      expect((await service.articleDetail('art-empty-meta')).summaryText).toBeNull()
      expect(updateMany).toHaveBeenCalledWith({ where: { id: 'art-empty-meta', summaryText: null }, data: { summaryText: '' } })
      expect((await service.articleDetail('art-empty-meta')).summaryText).toBeNull()
      expect(fetchSpy).toHaveBeenCalledTimes(1)
    } finally {
      fetchSpy.mockRestore()
    }
  })

  it('uses the app-wide BullMQ retention options for manual scans', async () => {
    const add = vi.fn().mockResolvedValue({ id: 'job-1' })
    const service = Object.create(RadarService.prototype) as RadarService
    Object.assign(service, { queue: { add } })
    await expect(service.enqueueFetch('publisher')).resolves.toEqual({ jobId: 'job-1', queued: true })
    expect(add).toHaveBeenCalledExactlyOnceWith('fetch-all', { sourceKey: 'publisher' }, {
      jobId: expect.stringMatching(/^manual-publisher-\d+$/), attempts: 1,
    })
  })

  it('runs no more than three sources concurrently and preserves result order', async () => {
    const sources = Array.from({ length: 8 }, (_, index) => ({ sourceKey: String(index) }))
    let running = 0
    let peak = 0
    const fetchSource = vi.fn(async ({ sourceKey }: { sourceKey: string }) => {
      peak = Math.max(peak, ++running)
      await Promise.resolve()
      running -= 1
      return { sourceKey, status: 'SUCCESS', items: 1 }
    })
    const service = Object.create(RadarService.prototype) as RadarService
    Object.assign(service, {
      prisma: { marketSource: { findMany: vi.fn().mockResolvedValue(sources) } }, fetchSource,
    })
    await expect(service.process({ name: 'fetch-all', data: {} } as Job)).resolves.toEqual({
      results: sources.map(source => ({ ...source, status: 'SUCCESS', items: 1 })),
    })
    expect(peak).toBe(3)
  })

  it('records an HTTP 200 HTML maintenance page as a failed RSS fetch', async () => {
    const source = { id: 'source', sourceKey: 'publisher', endpointUrl: 'https://publisher.example/rss', sourceType: 'RSS' }
    const update = vi.fn()
    const service = Object.create(RadarService.prototype) as RadarService
    Object.assign(service, {
      prisma: { marketSource: { findMany: vi.fn().mockResolvedValue([source]), update } },
      logger: { warn: vi.fn() },
    })
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<!doctype html><html><h1>Bảo trì</h1></html>', {
      headers: { 'content-type': 'text/html' },
    })))
    try {
      await expect(service.process({ name: 'fetch-all', data: {} } as Job))
        .resolves.toMatchObject({ results: [{ status: 'ERROR', items: 0 }] })
      expect(update).toHaveBeenCalledWith({ where: { id: source.id }, data: {
        lastFetchStatus: 'ERROR', lastAttemptAt: expect.any(Date), updatedAt: expect.any(Date),
      } })
    } finally { vi.unstubAllGlobals() }
  })

  it('updates a changed feed entry and replaces its categories within the throttle window', async () => {
    const source = { id: 'source', sourceKey: 'publisher', endpointUrl: 'https://publisher.example/rss', sourceType: 'RSS' }
    const url = 'https://publisher.example/story'
    const prior = { id: 'article', contentHash: 'prior-content', title: 'Cảnh báo lừa đảo', summaryText: 'Bản cũ',
      publishedAt: new Date('2026-11-20T00:00:00Z'), imageUrl: 'https://publisher.example/image.jpg' }
    const update = vi.fn()
    const sourceWrite = vi.fn()
    const service = Object.create(RadarService.prototype) as RadarService
    Object.assign(service, {
      prisma: { marketSource: { findMany: vi.fn().mockResolvedValue([source]), update: vi.fn() },
        marketArticle: { findUnique: vi.fn().mockResolvedValue(prior), update },
        articleSource: { findFirst: vi.fn().mockResolvedValue({ articleId: prior.id, lastSeenAt: new Date(), sourceUrl: url }), upsert: sourceWrite },
      },
      classifyIngestion: vi.fn(), logger: { warn: vi.fn() },
    })
    vi.stubGlobal('fetch', vi.fn(async () => new Response(
      `<rss><item><title>Giá tiêu dùng và CPI</title><link>${url}</link><description>Tóm tắt mới</description><pubDate>2026-11-22T00:00:00Z</pubDate></item></rss>`,
    )))
    try {
      await expect(service.process({ name: 'fetch-all', data: {} } as Job)).resolves.toMatchObject({ results: [{ status: 'SUCCESS' }] })
      expect(update).toHaveBeenCalledWith({ where: { id: prior.id, contentHash: prior.contentHash }, data: expect.objectContaining({
        title: 'Giá tiêu dùng và CPI', summaryText: 'Tóm tắt mới', publishedAt: new Date('2026-11-22T00:00:00Z'),
        contentHash: expect.not.stringMatching(/^prior-content$/), categories: { deleteMany: {}, create: [{ categoryCode: 'INFLATION' }] },
      }) })
      expect(sourceWrite).toHaveBeenCalledOnce()
    } finally { vi.unstubAllGlobals() }
  })

  it('adds a syndicated image only with the exact publisher page that supplied it', async () => {
    const source = { id: 'publisher-B', sourceKey: 'publisher', endpointUrl: 'https://publisher.example/rss', sourceType: 'RSS' }
    const url = 'https://publisher.example/edition-b'
    const imageUrl = 'https://cdn.example/edition-b.jpg'
    const attachImage = vi.fn()
    const articleSource = { findFirst: vi.fn().mockResolvedValue(null), upsert: vi.fn().mockResolvedValue({ sourceUrl: url }) }
    const service = Object.create(RadarService.prototype) as RadarService
    Object.assign(service, {
      prisma: { marketSource: { findMany: vi.fn().mockResolvedValue([source]), update: vi.fn() },
        articleSource, marketArticle: { findFirst: vi.fn().mockResolvedValue({ id: 'syndicated' }), updateMany: attachImage },
        articleCategory: { upsert: vi.fn() } },
      classifyIngestion: vi.fn(), logger: { warn: vi.fn() },
    })
    vi.stubGlobal('fetch', vi.fn(async () => new Response(
      `<rss><item><title>Tin lãi suất</title><link>${url}</link><media:content url="${imageUrl}" medium="image"/></item></rss>`,
    )))
    try {
      const job = { name: 'fetch-all', data: {} } as Job
      await expect(service.process(job)).resolves.toMatchObject({ results: [{ status: 'SUCCESS', items: 1 }] })
      expect(attachImage).toHaveBeenCalledWith({ where: { id: 'syndicated', imageUrl: null }, data: { imageUrl, imageSourceId: source.id } })
      attachImage.mockClear()
      articleSource.upsert.mockResolvedValue({ sourceUrl: 'https://publisher.example/edition-a' })
      await service.process(job)
      expect(attachImage).not.toHaveBeenCalled()
    } finally { vi.unstubAllGlobals() }
  })

  it('persists every feed item but tries AI only for ten new items per source and crawl', async () => {
    const existing = new Set(['https://publisher.example/articles/0'])
    const articleSource = {
      findFirst: vi.fn(({ where }) => existing.has(where.normalizedSourceUrl) ? { articleId: 'prior' } : null),
      upsert: vi.fn(({ create }) => { existing.add(create.normalizedSourceUrl) }),
    }
    const marketArticle = { findFirst: vi.fn().mockResolvedValue(null), findUnique: vi.fn().mockResolvedValue({ id: 'prior' }),
      upsert: vi.fn(({ create }) => create) }
    const classifyIngestion = vi.fn()
    const source = { id: 'source', sourceKey: 'publisher', endpointUrl: 'https://publisher.example/rss', sourceType: 'RSS' }
    const feed = Array.from({ length: 13 }, (_, index) => `<item><title>Tin lãi suất ${index}</title><link>https://publisher.example/articles/${index}</link><media:content url="https://publisher.example/photo.jpg" medium="image"/></item>`)
    vi.stubGlobal('fetch', vi.fn(async () => new Response(`<rss><channel>${feed.join('')}</channel></rss>`)))
    try {
      const service = Object.create(RadarService.prototype) as RadarService
      Object.assign(service, {
        prisma: { articleSource, marketArticle, articleCategory: { upsert: vi.fn() },
          marketSource: { findMany: vi.fn().mockResolvedValue([source]), update: vi.fn() } },
        classifyIngestion, logger: { warn: vi.fn() },
      })
      marketArticle.findUnique.mockResolvedValue({ id: 'prior', imageUrl: 'https://publisher.example/photo.jpg' })
      const job = { name: 'fetch-all', data: {} } as Job
      await expect(service.process(job)).resolves.toMatchObject({ results: [{ status: 'SUCCESS', items: 13 }] })
      expect(classifyIngestion).toHaveBeenCalledTimes(10)
      expect(classifyIngestion).not.toHaveBeenCalledWith('prior')
      expect(articleSource.upsert).toHaveBeenCalledTimes(13)
      await service.process(job)
      expect(classifyIngestion).toHaveBeenCalledTimes(10)
    } finally { vi.unstubAllGlobals() }
  })

  it.each([
    { hours: 1, writes: 0 },
    { hours: 6, writes: 1 },
    { hours: 7, writes: 1 },
  ])('refreshes source and category only after the six-hour window ($hours hours)', async ({ hours, writes }) => {
    const articleSource = {
      findFirst: vi.fn().mockResolvedValue({ articleId: 'prior', lastSeenAt: new Date(Date.now() - hours * 3_600_000) }),
      upsert: vi.fn(),
    }
    const articleCategory = { upsert: vi.fn() }
    const imageUrl = 'https://publisher.example/photo.jpg'
    const source = { id: 's1', sourceKey: 'publisher', endpointUrl: 'https://publisher.example/rss', sourceType: 'RSS' }
    const feed = `<rss><channel><item><title>Tin lãi suất</title><link>https://publisher.example/story</link>
      <media:content url="${imageUrl}" medium="image"/></item></channel></rss>`
    const service = Object.create(RadarService.prototype) as RadarService
    Object.assign(service, { prisma: {
      articleSource, articleCategory, marketArticle: { findUnique: vi.fn().mockResolvedValue({ id: 'prior', imageUrl }) },
      marketSource: { findMany: vi.fn().mockResolvedValue([source]), update: vi.fn() },
    }, logger: { warn: vi.fn() } })
    vi.stubGlobal('fetch', vi.fn(async () => new Response(feed)))
    try {
      await expect(service.process({ name: 'fetch-all', data: {} } as Job))
        .resolves.toMatchObject({ results: [{ status: 'SUCCESS', items: 1 }] })
      expect(articleSource.findFirst).toHaveBeenCalledWith({
        where: { sourceId: 's1', normalizedSourceUrl: 'https://publisher.example/story' },
        select: { articleId: true, lastSeenAt: true, sourceUrl: true },
      })
      expect(articleSource.upsert).toHaveBeenCalledTimes(writes)
      if (writes) expect(articleCategory.upsert).toHaveBeenCalled()
      else expect(articleCategory.upsert).not.toHaveBeenCalled()
    } finally { vi.unstubAllGlobals() }
  })
})

describe('Radar V2 parsing and date rules', () => {
  function dailyBriefHarness({ articles = [], alerts = [], aiResult, aiFailure }: { articles?: unknown[]; alerts?: unknown[]; aiResult?: unknown; aiFailure?: Error } = {}) {
    const prisma = {
      threatAlert: {
        findMany: vi.fn().mockImplementation(() => Promise.resolve(alerts)),
        findFirst: vi.fn().mockResolvedValue(null),
      },
      marketArticle: { findMany: vi.fn().mockImplementation(() => Promise.resolve(articles)) },
      forensicAudit: { findFirst: vi.fn().mockResolvedValue(null) },
      financialProfile: { findUnique: vi.fn().mockResolvedValue(null) },
      calculationSession: { findMany: vi.fn().mockResolvedValue([]) },
    }
    const ai = { generateStructured: vi.fn().mockImplementation(() => aiFailure ? Promise.reject(aiFailure) : Promise.resolve(aiResult ?? { items: [] })) }
    const service = Object.create(RadarService.prototype) as RadarService
    const dailyBriefCache = new Map()
    Object.assign(service, {
      prisma, ai, logger: { warn: vi.fn() },
      dailyBriefCache, dailyBriefInFlight: new Map(),
    })
    return { service, prisma, ai, dailyBriefCache }
  }

  it('evicts the oldest daily brief after caching 32 versions for the day', async () => {
    const articles = [briefArticle('00000000-0000-4000-8000-000000000111')]
    const { service, dailyBriefCache } = dailyBriefHarness({ articles })
    const session = { kind: 'guest', guestSessionId: 'guest-1' } as const
    await service.dailyBrief(session, {})
    const firstKey = dailyBriefCache.keys().next().value
    expect(firstKey).toBeDefined()
    for (let index = 1; index <= 32; index += 1) {
      articles[0].updatedAt = new Date(articles[0].publishedAt.getTime() + index)
      await service.dailyBrief(session, {})
    }
    expect(dailyBriefCache.size).toBe(32)
    expect(dailyBriefCache.has(firstKey)).toBe(false)
  })

  it('requires verified, published alerts at every public read entry point', async () => {
    const { service, prisma } = dailyBriefHarness()
    const session = { kind: 'guest', guestSessionId: '11111111-1111-4111-8111-111111111111' } as const
    await service.listAlerts()
    await service.dailyBrief(session, {})
    await expect(service.alertDetail('draft')).rejects.toMatchObject({ status: 404 })
    expect(prisma.threatAlert.findMany).toHaveBeenCalledTimes(2)
    for (const call of [1, 2]) {
      expect(prisma.threatAlert.findMany).toHaveBeenNthCalledWith(call, expect.objectContaining({
        where: { verificationStatus: 'VERIFIED', publishedAt: { not: null } },
      }))
    }
    expect(prisma.threatAlert.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'draft', verificationStatus: 'VERIFIED', publishedAt: { not: null } },
    }))
  })

  function briefArticle(id: string, publishedAt = new Date()) {
    return {
      id, title: `Tin nguồn ${id}`, canonicalUrl: `https://publisher.example/${id}`, publishedAt,
      updatedAt: publishedAt, feedStatus: 'ACTIVE',
      categories: [{ categoryCode: 'INTEREST_RATE' }],
      sources: [{ sourceUrl: `https://publisher.example/${id}`, source: { name: 'Publisher' } }],
      impactAnalyses: [],
    }
  }

  function briefAlert(id: string, verificationStatus: string, publishedAt = new Date()) {
    return {
      id, tacticSummary: `Cảnh báo nguồn ${id}`, preventionGuidance: 'Xác minh qua kênh chính thức.',
      verificationStatus, publishedAt, updatedAt: publishedAt, indicators: [],
      evidence: [{ articleSource: { sourceUrl: `https://ncsc.example/${id}`, source: { name: 'NCSC' }, article: { publishedAt } } }],
    }
  }

  it('returns valid HTTPS source images without a manual rights review gate', () => {
    const service = Object.create(RadarService.prototype) as RadarService
    const imageDto = service as unknown as { articleDto: (row: Record<string, unknown>) => { image: { url: string } | null } }
    const row: Record<string, unknown> = {
      id: '00000000-0000-4000-8000-000000000119', title: 'Tin có ảnh', canonicalUrl: 'https://publisher.example/story', publishedAt: new Date(),
      imageUrl: 'https://cdn.publisher-cdn.example/photo.jpg', imageSourceId: 's1',
      categories: [{ categoryCode: 'MARKET' }], sources: [{ sourceId: 's1', sourceUrl: 'https://publisher.example/story', firstSeenAt: new Date(), lastSeenAt: new Date(), source: { id: 's1', name: 'Publisher', sourceKey: 'publisher' } }],
    }
    expect(imageDto.articleDto(row).image).toMatchObject({ url: 'https://cdn.publisher-cdn.example/photo.jpg', credit: 'Publisher', sourceUrl: 'https://publisher.example/story' })
    expect(imageDto.articleDto({ ...row, imageUrl: 'http://publisher.example/photo.jpg' }).image).toBeNull()
    expect(imageDto.articleDto({ ...row, imageUrl: null }).image).toBeNull()
    const other = { sourceId: 's2', sourceUrl: 'https://other.example/story', source: { id: 's2', name: 'Other', sourceKey: 'other' } }
    const syndicated = { ...row, sources: [...row.sources as unknown[], other] }
    expect(imageDto.articleDto({ ...syndicated, imageSourceId: 's2' }).image)
      .toMatchObject({ credit: 'Other', sourceUrl: other.sourceUrl })
    expect(imageDto.articleDto({ ...syndicated, imageSourceId: null }).image).toMatchObject({ credit: null, sourceUrl: null })
  })

  it('classifies inflation signals without manufacturing statistics', () => {
    expect(categoriesFor('CPI và giá tiêu dùng tăng')).toContain('INFLATION')
    expect(categoriesFor('Lạm phát và sức mua hộ gia đình')).toContain('INFLATION')
  })

  it('skips a malformed link and still parses valid RSS and Atom siblings', () => {
    const base = 'https://publisher.example/feed'
    expect(parseFeed('<rss><channel><item><title>Sai</title><link>https://[</link></item><item><title>Tin RSS</title><link>/news</link></item></channel></rss>', 'RSS', base))
      .toMatchObject([{ title: 'Tin RSS', url: 'https://publisher.example/news' }])
    expect(parseFeed('<feed><entry><title>Sai</title><link href="https://["/></entry><entry><title>Tin Atom</title><link href="/news"/></entry></feed>', 'ATOM', base))
      .toMatchObject([{ title: 'Tin Atom', url: 'https://publisher.example/news' }])
  })

  it('uses Atom article links and publication dates before feed metadata, falling back to a valid update date', () => {
    const atom = `<feed>
      <entry><title>Article</title><link rel="self" href="/self"/><link href="/default"/><link href="/article?a=1&amp;b=2" rel="alternate"/>
        <updated>2026-11-24T09:00:00Z</updated><published>2026-11-20T09:00:00Z</published></entry>
      <entry><title>Fallback</title><link rel="enclosure" href="/enclosure"/><link href="/fallback"/>
        <published>invalid</published><updated>2026-11-24T09:00:00Z</updated></entry>
      <entry><title>Related only</title><link href="/related" rel="related"/></entry>
    </feed>`
    expect(parseFeed(atom, 'ATOM', 'https://publisher.example/feed')).toMatchObject([
      { url: 'https://publisher.example/article?a=1&b=2', publishedAt: new Date('2026-11-20T09:00:00Z') },
      { url: 'https://publisher.example/fallback', publishedAt: new Date('2026-11-24T09:00:00Z') },
    ])
  })

  it('reads HTTPS RSS media URLs including publisher CDN hosts and CDATA description img tags', () => {
    const feed = `<rss><channel><item><title>Giá tiêu dùng</title><link>https://cafef.vn/tin/1</link><pubDate>Tue, 24 Nov 2026 09:00:00 +0700</pubDate><media:content url="https://cafef.vn/images/tin.jpg" medium="image"/><description>CPI</description></item></channel></rss>`
    expect(parseFeed(feed, 'RSS', 'https://cafef.vn/rss').map((item) => item.imageUrl)).toEqual(['https://cafef.vn/images/tin.jpg'])
    expect(articleImageUrl('<media:content url="http://cafef.vn/image.jpg"/>', 'https://cafef.vn/rss')).toBeNull()
    expect(articleImageUrl('<media:content url="https://images.cdn-example.net/image.jpg"/>', 'https://cafef.vn/rss')).toBe('https://images.cdn-example.net/image.jpg')
    expect(articleImageUrl('<description><![CDATA[<img width="1" height="1" src="https://vnexpress.net/pixel.gif"/><img data-src="https://vneconomy.vn/uploads/chart.png?w=800&amp;h=450"/>]]></description>', 'https://vneconomy.vn/rss')).toBe('https://vneconomy.vn/uploads/chart.png?w=800&h=450')
    expect(articleImageUrl('<description>&lt;a href="https://cafef.vn"&gt;&lt;img src="https://cafefcdn.com/thumb.jpg" /&gt;&lt;/a&gt;</description>', 'https://cafef.vn/rss')).toBe('https://cafefcdn.com/thumb.jpg')
    expect(extractOgImageUrl('<html><head><meta property="og:image" content="https://cafefcdn.com/hero.webp"/></head></html>', 'https://cafef.vn/bai-1')).toBe('https://cafefcdn.com/hero.webp')
  })

  it('treats date-only filters as Asia/Ho_Chi_Minh calendar days', () => {
    expect(dateOnly('2026-11-24').toISOString()).toBe('2026-11-23T17:00:00.000Z')
    expect(dateOnly('2026-11-24', true).toISOString()).toBe('2026-11-24T17:00:00.000Z')
    expect(() => dateOnly('2026-02-30')).toThrow()
  })

  it('rejects invalid historical date filters before querying Prisma', async () => {
    const service = Object.create(RadarService.prototype) as RadarService
    await expect(service.listArticles({ from: '2026-02-30' })).rejects.toThrow('Ngày lọc không hợp lệ.')
  })

  it('prioritizes a verified threat evidence and explains the editorial reasons', async () => {
    const verifiedId = '00000000-0000-4000-8000-000000000001'
    const recentId = '00000000-0000-4000-8000-000000000002'
    const makeArticle = (id: string, publishedAt: Date, categoryCode: string, sourceIds: string[]) => ({
      id, title: `Bài kiểm thử ${id}`, canonicalUrl: `https://publisher.example/${id}`, publishedAt,
      imageUrl: null, imageAlt: null, imageCredit: null, imageSourceUrl: null, imageLicenseStatus: 'UNKNOWN',
      categories: [{ categoryCode }],
      sources: sourceIds.map((sourceId) => ({ sourceId, sourceUrl: `https://publisher.example/${id}`, firstSeenAt: publishedAt, lastSeenAt: publishedAt,
        source: { id: sourceId, name: sourceId, sourceKey: sourceId } })),
    })
    const prisma = {
      marketArticle: { findMany: vi.fn().mockResolvedValue([
        makeArticle(verifiedId, new Date(Date.now() - 48 * 3_600_000), 'FINANCIAL_FRAUD', ['ncsc', 'nhnn']),
        makeArticle(recentId, new Date(), 'MARKET', ['cafef']),
      ]) },
      threatEvidence: { findMany: vi.fn().mockResolvedValue([{ articleId: verifiedId, threatAlert: { verificationStatus: 'VERIFIED' } }]) },
    }
    const service = Object.create(RadarService.prototype) as RadarService
    ;(service as unknown as { prisma: PrismaService }).prisma = prisma as unknown as PrismaService
    const result = await service.articleHighlights()
    expect(result.items[0]).toMatchObject({ id: verifiedId, editorialPriority: 'HIGH' })
    expect(result.items[0].priorityReasons).toContain('Có cảnh báo liên quan đã xác minh')
    expect(result.items[0].priorityReasons).toContain('Chủ đề phòng tránh lừa đảo')
    expect(result.ranking).toContain('no popularity score')
  })

  it('does not read profile or survey records without explicit consent', async () => {
    const prisma = { financialProfile: { findUnique: vi.fn() }, calculationSession: { findMany: vi.fn() }, forensicAudit: { findFirst: vi.fn() } }
    const service = Object.create(RadarService.prototype) as RadarService
    ;(service as unknown as { prisma: PrismaService }).prisma = prisma as unknown as PrismaService
    expect(await service.recommendationSignals({ kind: 'guest', guestSessionId: 'guest-1' }, {})).toEqual({ signals: [] })
    expect(prisma.financialProfile.findUnique).not.toHaveBeenCalled()
    expect(prisma.calculationSession.findMany).not.toHaveBeenCalled()
    expect(prisma.forensicAudit.findFirst).not.toHaveBeenCalled()
  })

  it('reads only the selected profile goal and survey mode for the current guest', async () => {
    const prisma = {
      financialProfile: { findUnique: vi.fn().mockResolvedValue({ primaryGoal: 'SAVE_INVEST' }) },
      calculationSession: { findMany: vi.fn().mockResolvedValue([{ sessionMode: 'INVESTMENT_SURVEY' }]) },
    }
    const service = Object.create(RadarService.prototype) as RadarService
    ;(service as unknown as { prisma: PrismaService }).prisma = prisma as unknown as PrismaService
    const result = await service.recommendationSignals({ kind: 'guest', guestSessionId: 'guest-1' }, { includeProfileGoal: true, includeSurveyTopics: true })
    expect(prisma.financialProfile.findUnique).toHaveBeenCalledWith({ where: { guestSessionId: 'guest-1' }, select: { primaryGoal: true } })
    expect(prisma.calculationSession.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ guestSessionId: 'guest-1', sessionMode: { in: ['LOAN_SURVEY', 'INVESTMENT_SURVEY', 'MANUAL_COMPARE'] } }),
      select: { sessionMode: true }, take: 8,
    }))
    expect(JSON.stringify(prisma.calculationSession.findMany.mock.calls)).not.toContain('inputParamsJson')
    expect(result.signals.map(({ categoryCode }) => categoryCode)).toEqual(['MARKET', 'INFLATION', 'MARKET', 'INFLATION'])
    expect(result.signals.every(({ reason }) => reason.length > 0)).toBe(true)
  })

  it('reads only the current guest latest high-risk verdict with explicit forensic-history consent', async () => {
    const prisma = {
      financialProfile: { findUnique: vi.fn() },
      calculationSession: { findMany: vi.fn() },
      forensicAudit: { findFirst: vi.fn().mockResolvedValue({ id: 'audit-1' }) },
    }
    const service = Object.create(RadarService.prototype) as RadarService
    ;(service as unknown as { prisma: PrismaService }).prisma = prisma as unknown as PrismaService
    const result = await service.recommendationSignals({ kind: 'guest', guestSessionId: 'guest-1' }, { includeForensicHistory: true })
    expect(prisma.forensicAudit.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ guestSessionId: 'guest-1', verdictLevel: 'HIGH_RISK' }),
      select: { id: true },
    }))
    expect(result.signals).toEqual([expect.objectContaining({ categoryCode: 'FINANCIAL_FRAUD', source: 'FORENSIC_HISTORY' })])
    expect(JSON.stringify(prisma.forensicAudit.findFirst.mock.calls)).not.toContain('rawTextMasked')
    expect(prisma.financialProfile.findUnique).not.toHaveBeenCalled()
    expect(prisma.calculationSession.findMany).not.toHaveBeenCalled()
  })

  it('rejects unknown personalization consent fields', async () => {
    const service = Object.create(RadarService.prototype) as RadarService
    await expect(service.recommendationSignals({ kind: 'guest', guestSessionId: 'guest-1' }, { includeProfileGoal: true, includeForensicData: true })).rejects.toThrow('Tùy chọn cá nhân hóa không hợp lệ.')
  })

  it('filters ordinary crime on general legal feeds', () => {
    expect(relevantHeadline('vnexpress_phapluat', 'Tai nạn giao thông')).toBe(false)
    expect(relevantHeadline('dantri_phapluat', 'Mạo danh ngân hàng để lừa đảo')).toBe(true)
  })

  it('builds source citations from records and discards model references that do not exist', async () => {
    const id = '00000000-0000-4000-8000-000000000111'
    const { service, ai } = dailyBriefHarness({ articles: [briefArticle(id)], aiResult: { items: [
      { referenceId: id, sourceTitle: 'Sai tiêu đề', summary: 'Sai nguồn.', interpretation: null },
      { referenceId: id, sourceTitle: 'Tin nguồn ' + id, summary: 'Tóm lược có căn cứ.', interpretation: 'Ý nghĩa chung.' },
      { referenceId: '00000000-0000-4000-8000-000000000999', sourceTitle: 'Unknown', summary: 'Tin bịa.', interpretation: null },
    ] } })
    const result = await service.dailyBrief({ kind: 'guest', guestSessionId: 'g-1' }, {})
    expect(result.items).toHaveLength(1)
    expect(result.items[0].citations).toEqual([{ sourceName: 'Publisher', sourceTitle: `Tin nguồn ${id}`, url: `https://publisher.example/${id}`, publishedAt: expect.any(Date) }])
    expect(result.items[0].summary).toBe('Tóm lược có căn cứ.')
    expect(ai.generateStructured).toHaveBeenCalledOnce()
  })

  it('uses source-backed headlines and labels fallback when AI is unavailable', async () => {
    const id = '00000000-0000-4000-8000-000000000112'
    const { service } = dailyBriefHarness({ articles: [briefArticle(id)], aiFailure: new Error('provider unavailable') })
    const result = await service.dailyBrief({ kind: 'guest', guestSessionId: 'g-2' }, {})
    expect(result.status).toBe('SOURCE_FALLBACK')
    expect(result.items[0]).toMatchObject({ summary: `Tin nguồn ${id}`, generatedByAi: false, citations: [{ sourceName: 'Publisher' }] })
  })

  it('rejects invented numeric claims in a brief summary or interpretation', async () => {
    const id = '00000000-0000-4000-8000-000000000113'
    const id2 = '00000000-0000-4000-8000-000000000114'
    const id3 = '00000000-0000-4000-8000-000000000115'
    const title = 'Lãi suất tiền gửi đạt 5,2%'
    const { service } = dailyBriefHarness({
      articles: [id, id2, id3].map(reference => ({ ...briefArticle(reference), title })),
      aiResult: { items: [
        { referenceId: id, sourceTitle: title, summary: 'Lãi suất lên 7,5%.', interpretation: null },
        { referenceId: id2, sourceTitle: title, summary: 'Lãi suất đạt 5,2%.', interpretation: 'Có thể tăng thêm 12 bps.' },
        { referenceId: id3, sourceTitle: title, summary: 'Lãi suất đạt 5,2%.', interpretation: null },
      ] },
    })
    const result = await service.dailyBrief({ kind: 'guest', guestSessionId: 'g-2' }, {})
    expect(result.items).toEqual(expect.arrayContaining([
      ...[id, id2].map(reference => expect.objectContaining({ id: reference, summary: title, interpretation: null, generatedByAi: false })),
      expect.objectContaining({ id: id3, summary: 'Lãi suất đạt 5,2%.', generatedByAi: true }),
    ]))
  })

  it('prioritizes a newly published verified warning over a general article', async () => {
    const alertId = '00000000-0000-4000-8000-000000000113'
    const articleId = '00000000-0000-4000-8000-000000000114'
    const { service } = dailyBriefHarness({ alerts: [briefAlert(alertId, 'VERIFIED')], articles: [briefArticle(articleId)], aiResult: { items: [
      { referenceId: articleId, sourceTitle: 'Tin nguồn ' + articleId, summary: 'Tin thị trường.', interpretation: null },
    ] } })
    const result = await service.dailyBrief({ kind: 'guest', guestSessionId: 'g-3' }, {})
    expect(result.items[0]).toMatchObject({ id: alertId, kind: 'ALERT', summary: `Cảnh báo nguồn ${alertId}`, verificationStatus: 'VERIFIED', generatedByAi: false })
  })

  it('caches by content version and refreshes when a verified warning arrives', async () => {
    const articleId = '00000000-0000-4000-8000-000000000115'
    const articles = [briefArticle(articleId)]
    const alerts: unknown[] = []
    const { service, ai } = dailyBriefHarness({ articles, alerts, aiResult: { items: [{ referenceId: articleId, sourceTitle: 'Tin nguồn ' + articleId, summary: 'Tin nguồn.', interpretation: null }] } })
    await service.dailyBrief({ kind: 'guest', guestSessionId: 'g-4' }, {})
    await service.dailyBrief({ kind: 'guest', guestSessionId: 'g-4' }, {})
    expect(ai.generateStructured).toHaveBeenCalledOnce()
    alerts.push(briefAlert('00000000-0000-4000-8000-000000000116', 'VERIFIED', new Date()))
    await service.dailyBrief({ kind: 'guest', guestSessionId: 'g-4' }, {})
    expect(ai.generateStructured).toHaveBeenCalledTimes(2)
  })

  it('returns an honest empty state when there are no cited records', async () => {
    const { service, ai } = dailyBriefHarness()
    const result = await service.dailyBrief({ kind: 'guest', guestSessionId: 'g-empty' }, {})
    expect(result.status).toBe('EMPTY')
    expect(result.items).toEqual([])
    expect(ai.generateStructured).not.toHaveBeenCalled()
  })

  it('uses only explicitly consented topic/profile signals for personal relevance, outside the AI prompt', async () => {
    const id = '00000000-0000-4000-8000-000000000118'
    const { service, prisma, ai } = dailyBriefHarness({ articles: [briefArticle(id)], aiResult: { items: [{ referenceId: id, sourceTitle: 'Tin nguồn ' + id, summary: 'Nguồn về lãi suất.', interpretation: null }] } })
    prisma.financialProfile.findUnique.mockResolvedValue({ primaryGoal: 'BORROW_SAFE' })
    const result = await service.dailyBrief({ kind: 'guest', guestSessionId: 'g-consent' }, { personalizationEnabled: true, includeProfileGoal: true })
    expect(prisma.financialProfile.findUnique).toHaveBeenCalledWith({ where: { guestSessionId: 'g-consent' }, select: { primaryGoal: true } })
    expect(result.items[0].relevance).toContain('khoản vay an toàn')
    expect(JSON.stringify(ai.generateStructured.mock.calls)).not.toContain('BORROW_SAFE')
    expect(JSON.stringify(ai.generateStructured.mock.calls)).not.toContain('amount')
  })

  it('rejects profile consent when personalization is disabled', async () => {
    const { service, prisma } = dailyBriefHarness()
    await expect(service.dailyBrief({ kind: 'guest', guestSessionId: 'g-no-consent' }, { personalizationEnabled: false, includeProfileGoal: true })).rejects.toThrow('Tùy chọn bản tin cá nhân chưa hợp lệ.')
    expect(prisma.financialProfile.findUnique).not.toHaveBeenCalled()
  })

  it('starts a new Vietnam-calendar cache entry at midnight and never reads profile signals unless consented', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-11-24T16:59:00.000Z'))
    try {
      const id = '00000000-0000-4000-8000-000000000117'
      const { service, prisma, ai } = dailyBriefHarness({ articles: [briefArticle(id)], aiResult: { items: [{ referenceId: id, sourceTitle: 'Tin nguồn ' + id, summary: 'Tin ngày.', interpretation: null }] } })
      const session = { kind: 'guest' as const, guestSessionId: 'g-5' }
      expect((await service.dailyBrief(session, {})).date).toBe('2026-11-24')
      await service.dailyBrief(session, {})
      expect(ai.generateStructured).toHaveBeenCalledOnce()
      expect(prisma.financialProfile.findUnique).not.toHaveBeenCalled()
      vi.setSystemTime(new Date('2026-11-24T17:01:00.000Z'))
      expect((await service.dailyBrief(session, {})).date).toBe('2026-11-25')
      expect(ai.generateStructured).toHaveBeenCalledTimes(2)
    } finally { vi.useRealTimers() }
  })

  it('blocks non-HTTPS and private/loopback targets in fetchPublicImage', async () => {
    await expect(fetchPublicImage('http://example.com/a.png')).rejects.toThrow('Chỉ hỗ trợ ảnh qua HTTPS.')
    await expect(fetchPublicImage('https://127.0.0.1/a.png')).rejects.toThrow('Địa chỉ mạng không được phép.')
  })
})
