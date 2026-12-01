import { expect, test, type Page } from '@playwright/test'
import { mkdir } from 'node:fs/promises'

const publishedAt = '2026-11-24T09:00:00.000Z'
const source = { sourceId: '33333333-3333-4333-8333-333333333333', sourceKey: 'nhnn', sourceName: 'NHNN', url: 'https://example.test/brief-source', firstSeenAt: publishedAt, lastSeenAt: publishedAt }
const emptyMarket = { alert: null, articles: [], trending: [], scamFinanceRail: [], marketRates: [] }

const briefing = (page: Page) => page.getByRole('complementary', { name: 'FinCopilot tổng hợp hôm nay' })
const entries = (page: Page) => briefing(page).locator('#fincopilot-spotlight-list > li')

function makeBrief(count: number) {
  return {
    date: '2026-11-24', dateLabel: '24/11/2026', status: count === 0 ? 'EMPTY' : 'AI_SUMMARY', updatedAt: publishedAt, isStale: false,
    personalization: { enabled: false, usedSignals: [] },
    items: Array.from({ length: Math.min(count, 10) }, (_, index) => ({
      id: `00000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
      kind: index === 0 ? 'ALERT' : 'ARTICLE', summary: `Nội dung minh họa kiểm thử số ${index + 1}.`,
      interpretation: index === 1 ? 'Góc nhìn chung được đánh dấu là nội dung AI.' : null, generatedByAi: true,
      category: index === 0 ? 'FINANCIAL_FRAUD' : 'INTEREST_RATE', publishedAt, verificationStatus: index === 0 ? 'VERIFIED' : null,
      inclusionReason: index === 0 ? 'Cảnh báo đã xác minh, được ưu tiên theo ngày công bố.' : 'Tin tài chính minh họa.', relevance: null,
      citations: [{ sourceName: 'NHNN', sourceTitle: `Tiêu đề nguồn ${index + 1}`, url: `https://example.test/brief-source/${index + 1}`, publishedAt }],
    })),
  }
}

async function installStubs(page: import('@playwright/test').Page, count: number) {
  await page.route('**/api/v1/home/market', (route) => route.fulfill({ json: emptyMarket }))
  await page.route('**/api/v1/radar/spotlight', route => route.fulfill({ json: {
    mode: 'HOT_TREND', generatedAt: publishedAt, lead: 'Tóm lược thị trường', synthesis: [], personalSummary: null, items: [],
  } }))
  const article = {
    id: '11111111-1111-4111-8111-111111111111', title: 'Tin minh họa kiểm thử giao diện · lãi suất',
    canonicalUrl: 'https://example.test/article', publishedAt, image: null, categories: ['INTEREST_RATE'], sources: [source],
  }
  await page.route('**/api/v1/radar/daily-brief', (route) => route.fulfill({ json: makeBrief(count) }))
  await page.route('**/api/v1/radar/articles/highlights', (route) => route.fulfill({ json: { items: [], ranking: 'Fixture' } }))
  await page.route('**/api/v1/radar/articles?**', (route) => {
    const fraud = new URL(route.request().url()).searchParams.get('category') === 'FINANCIAL_FRAUD'
    return route.fulfill({ json: { items: fraud ? [] : [article], page: { limit: 20, hasMore: false, nextCursor: null }, sources: [] } })
  })
  await page.route('**/api/v1/radar/articles', (route) => route.fulfill({ json: { items: [article], page: { limit: 20, hasMore: false, nextCursor: null }, sources: [] } }))
  await page.route('**/api/v1/radar/alerts**', (route) => route.fulfill({ json: { items: [] } }))
  await page.route('**/api/v1/radar/recommendation-signals', (route) => route.fulfill({ json: { signals: [] } }))
}

test('Bản tin ngày hiển thị 0, 1, 3, 5, 10 và hơn 10 mục đúng trạng thái', async ({ page }) => {
  for (const count of [0, 1, 3, 5, 10, 12]) {
    await page.unrouteAll()
    await installStubs(page, count)
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/radar')
    const brief = briefing(page)
    await expect(brief).toBeVisible()
    if (count === 0) {
      await expect(brief).toContainText('Hôm nay chưa có tin phù hợp để tổng hợp.')
      await expect(brief.getByRole('button', { name: /Xem thêm|Xem nguồn tóm tắt/ })).toHaveCount(0)
    } else {
      await expect(entries(page)).toHaveCount(Math.min(count, 2))
      await brief.getByRole('button', { name: /Xem thêm|Xem nguồn tóm tắt/ }).click()
      await expect(entries(page)).toHaveCount(Math.min(count, 10))
      await expect(brief.getByRole('button', { name: 'Thu gọn' })).toHaveAttribute('aria-expanded', 'true')
    }
    await page.goto('about:blank')
  }
})

test('Daily brief chụp ảnh desktop/mobile và mở rộng không che điều hướng', async ({ browser }, info) => {
  const path = info.outputPath('screenshots')
  await mkdir(path, { recursive: true })
  for (const viewport of [
    { width: 1280, height: 800, key: 'desktop' },
    { width: 390, height: 844, key: 'mobile' },
  ]) {
    const page = await browser.newPage({ viewport })
    await installStubs(page, 8)
    await page.goto('/radar')
    const brief = briefing(page)
    await expect(entries(page)).toHaveCount(2)
    await expect(brief).toHaveCSS('border-left-width', '3px')
    await expect(entries(page).first()).toContainText('An toàn')
    await expect(brief.getByText(/ưu tiên theo ngày công bố/)).toHaveCount(0)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await brief.screenshot({ path: `${path}/radar-daily-brief-collapsed-${viewport.key}.png`, animations: 'disabled', style: '.desk-nav { visibility: hidden }' })
    await brief.getByRole('button', { name: 'Xem thêm 6 tin' }).click()
    await expect(entries(page)).toHaveCount(8)
    await expect(brief.getByText('Đã xác minh', { exact: true })).toBeVisible()
    await page.screenshot({ path: `${path}/radar-daily-brief-expanded-${viewport.key}.png`, animations: 'disabled' })
    if (viewport.key === 'mobile') {
      const nav = page.getByRole('navigation', { name: 'Điều hướng chính' })
      await expect(nav).toBeVisible()
      await nav.getByRole('button', { name: 'Menu điều hướng' }).click()
      await nav.getByRole('link', { name: 'Bảng tin & Thị trường' }).click()
      await expect(page).toHaveURL(/\/$/)
      await page.setViewportSize({ width: 320, height: 844 })
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
      await brief.screenshot({ path: `${path}/radar-daily-brief-mobile-320.png`, animations: 'disabled', style: '.desk-nav { visibility: hidden }' })
    }
    await page.close()
  }
})

test('Daily brief giữ citation gốc, hiển thị fallback và tôn trọng reduced motion', async ({ page }) => {
  await installStubs(page, 2)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/radar')
  const brief = briefing(page)
  await page.route('**/api/v1/radar/daily-brief', route => route.fulfill({ json: { ...makeBrief(2), status: 'SOURCE_FALLBACK' } }))
  await brief.getByRole('button', { name: 'Làm mới tóm tắt' }).click()
  await brief.getByRole('button', { name: 'Xem nguồn tóm tắt' }).click()
  await expect(brief.getByRole('link', { name: /NHNN/ }).first()).toHaveAttribute('href', 'https://example.test/brief-source/1')
  await expect(brief).toContainText('Tổng hợp từ các nguồn đã công bố.')
  await expect(entries(page).first()).toHaveCSS('animation-name', 'none')
})

test('Thanh Giám định nhanh hoạt động bằng bàn phím', async ({ page }) => {
  await installStubs(page, 2)
  await page.goto('/radar')
  const input = page.getByRole('textbox', { name: 'Nội dung cần giám định' })
  await input.fill('Tin nhắn yêu cầu chuyển phí xác minh')
  await input.focus()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/\/forensic\?prefillText=.+/)
})

test('Daily brief tự làm mới khi qua nửa đêm tại Việt Nam', async ({ page }) => {
  await installStubs(page, 1)
  let requests = 0
  await page.unroute('**/api/v1/radar/daily-brief')
  await page.route('**/api/v1/radar/daily-brief', (route) => {
    requests += 1
    const body = makeBrief(1)
    body.date = requests === 1 ? '2026-11-24' : '2026-11-25'
    body.dateLabel = requests === 1 ? '24/11/2026' : '25/11/2026'
    body.updatedAt = requests === 1 ? publishedAt : '2026-11-25T09:00:00.000Z'
    return route.fulfill({ json: body })
  })
  await page.clock.install({ time: new Date('2026-11-24T16:59:50.000Z') })
  await page.goto('/radar')
  const brief = briefing(page)
  await brief.getByRole('button', { name: 'Xem nguồn tóm tắt' }).click()
  await expect(brief.locator('.fincopilot-spotlight-provenance time')).toHaveAttribute('datetime', publishedAt)
  await page.clock.fastForward(15_000)
  await expect(brief.locator('.fincopilot-spotlight-provenance time')).toHaveAttribute('datetime', '2026-11-25T09:00:00.000Z')
  expect(requests).toBeGreaterThanOrEqual(2)
})

test('Tin thứ cấp hiện ảnh có nguồn và dùng minh họa chủ đề nếu thiếu ảnh', async ({ page }) => {
  const articles = Array.from({ length: 4 }, (_, index) => ({
    id: `11111111-1111-4111-8111-${String(index + 1).padStart(12, '0')}`,
    title: `Tin thứ cấp minh họa ${index + 1}`, canonicalUrl: `https://example.test/article-${index + 1}`,
    publishedAt, categories: ['INTEREST_RATE'], sources: [{ ...source, url: `https://example.test/article-${index + 1}` }],
    image: index === 2 ? { url: 'https://example.test/cleared.jpg', proxyUrl: '/api/v1/radar/image-proxy?url=' + encodeURIComponent('https://example.test/cleared.jpg'), alt: 'Biểu đồ lãi suất được cấp quyền', credit: 'NHNN', sourceUrl: `https://example.test/article-${index + 1}` } : null,
  }))
  await page.route('**/api/v1/radar/daily-brief', (route) => route.fulfill({ json: makeBrief(0) }))
  await page.route('**/api/v1/radar/articles/highlights', (route) => route.fulfill({ json: { items: [], ranking: 'Fixture' } }))
  await page.route('**/api/v1/radar/articles?**', (route) => route.fulfill({ json: { items: articles, page: { limit: 20, hasMore: false, nextCursor: null }, sources: [] } }))
  await page.route('**/api/v1/radar/articles', (route) => route.fulfill({ json: { items: articles, page: { limit: 20, hasMore: false, nextCursor: null }, sources: [] } }))
  await page.route('**/api/v1/radar/alerts**', (route) => route.fulfill({ json: { items: [] } }))
  await page.route('**/api/v1/radar/recommendation-signals', (route) => route.fulfill({ json: { signals: [] } }))
  await page.route('**/api/v1/radar/image-proxy?url=*', route => route.fulfill({
    contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="190"><rect width="320" height="190" fill="#d6ded3"/></svg>',
  }))
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/radar')
  const image = page.locator('.desk-row').getByRole('img', { name: 'Biểu đồ lãi suất được cấp quyền' })
  await image.scrollIntoViewIfNeeded()
  await expect(image).toBeVisible()
  await expect.poll(() => image.evaluate(element => {
    const picture = element as HTMLImageElement
    return picture.naturalWidth > 2 ? new URL(picture.currentSrc).pathname : null
  })).toBe('/api/v1/radar/image-proxy')
  await expect(page.locator('.desk-row .radar-category-art').first()).toHaveAttribute('aria-label', /Minh họa chủ đề Lãi suất/)
  await expect(page.locator('.desk-row .editorial-image-credit').filter({ hasText: 'NHNN' })).toBeVisible()
})
