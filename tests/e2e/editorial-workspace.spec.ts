import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'

test.beforeEach(async ({ page }) => {
  await page.route('**/api/v1/radar/spotlight', route => route.fulfill({ json: {
    mode: 'HOT_TREND', generatedAt: '2026-11-30T03:00:00Z', lead: 'Tin tài chính đáng chú ý trong ngày.',
    synthesis: [], personalSummary: null, items: [],
  } }))
  await page.route(/\/api\/v1\/profile\/(loans|goals|proactive-alerts)$/, route => {
    const path = new URL(route.request().url()).pathname
    const json = path.endsWith('/loans') ? { loans: [], loanMonthlyDebtVnd: '0', otherMonthlyDebtVnd: '0', totalMonthlyDebtVnd: '0' }
      : path.endsWith('/goals') ? { goals: [] } : { enabled: false, requiresLogin: true, items: [] }
    return route.fulfill({ json })
  })
})

for (const width of [1280, 390, 360, 320]) {
  test('Khung biên tập và điều hướng ' + width, async ({ page }, info) => {
    await page.setViewportSize({ width, height: width === 1280 ? 800 : 844 })
    const errors: string[] = []
    page.on('pageerror', error => errors.push(page.url() + ' ' + error.message))
    page.on('console', message => { if (message.type() === 'error') errors.push(page.url() + ' ' + message.text() + ' ' + message.location().url) })
    for (const path of ['/', '/radar', '/forensic', '/survey', '/profile', '/admin']) {
      await page.goto(path, { waitUntil: 'networkidle' })
      await expect(page.locator('.desk-shell')).toBeVisible()
      await page.evaluate(() => document.fonts.ready)
      if (width < 901) {
        const menu = page.getByRole('button', { name: 'Menu điều hướng' })
        await menu.click()
        await page.locator('.desk-profile').focus()
        await page.keyboard.press('Escape')
        await expect(menu).toBeFocused()
        await expect(menu).toHaveAttribute('aria-expanded', 'false')
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
      await page.screenshot({ path: info.outputPath((path.slice(1) || 'home') + '.png') })
    }
    expect(errors).toEqual([])
  })
}

for (const width of [320, 360, 1280]) {
  test('Lưu tin, hỏi theo ngữ cảnh và chuyển bài báo sang Giám định ở ' + width, async ({ page }, info) => {
    const id = '11111111-1111-4111-8111-111111111111'
    const title = 'Cảnh báo cuộc gọi giả danh ngân hàng'
    const summaryText = 'Kẻ gian gọi điện xin mã xác thực với lý do hỗ trợ tài khoản.'
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
    await page.setViewportSize({ width, height: 900 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.route('**/api/v1/radar/articles/' + id, route => route.fulfill({ json: {
      id, title, summaryText, canonicalUrl: 'https://example.test/canh-bao', publishedAt: '2026-11-30T01:00:00Z',
      categories: ['FINANCIAL_FRAUD'], image: { url: '/icon.svg', alt: 'Ảnh minh họa cảnh báo', credit: null, sourceUrl: null },
      sources: [{ sourceId: id, sourceName: 'Nguồn kiểm thử', url: 'https://example.test/canh-bao', firstSeenAt: '2026-11-30T01:00:00Z',
        lastSeenAt: '2026-11-30T01:00:00Z' }], analysis: null,
    } }))
    await page.goto('/')
    const spotlight = page.getByRole('complementary', { name: 'FinCopilot tổng hợp hôm nay' })
    await expect(spotlight).toBeVisible()
    expect(await spotlight.getByRole('heading').evaluate(el => getComputedStyle(el).animationName)).toBe('none')
    await spotlight.getByRole('link', { name: 'Hỏi FinCopilot về tin hôm nay' }).click()
    await expect(page.getByRole('textbox', { name: 'Nội dung cần giám định' })).toHaveValue(/Hôm nay có tin gì nóng/)
    await page.goto('/radar/' + id)
    await expect(page.getByText(summaryText, { exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Lưu tin' }).click()
    await expect(page.getByRole('button', { name: 'Đã lưu' })).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await page.getByRole('button', { name: 'Hỏi trợ lý về tin này' }).click()
    await expect(page.getByRole('dialog')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await page.getByRole('button', { name: 'Phân tích tác động với tôi' }).click()
    for (const name of ['Chuyện gì đang xảy ra?', 'Ảnh hưởng gì tới bạn?', 'Việc nên làm ngay']) {
      await expect(page.getByRole('heading', { name })).toBeVisible()
    }
    await page.getByRole('link', { name: 'Đối chiếu dấu hiệu trong Giám định' }).click()
    const preview = page.getByRole('complementary', { name: 'Tin Radar dùng để đối chiếu' })
    await expect(preview.getByText(summaryText, { exact: true })).toBeVisible()
    await expect(preview.getByRole('img', { name: 'Ảnh minh họa cảnh báo' })).toBeVisible()
    await expect(preview.getByRole('link', { name: 'Nguồn kiểm thử' })).toHaveAttribute('href', 'https://example.test/canh-bao')
    const evidence = page.getByRole('textbox', { name: 'Nội dung cần giám định' })
    await expect(evidence).toHaveValue('')
    await page.screenshot({ path: info.outputPath('forensic-radar-context.png') })
    await preview.getByRole('link', { name: title }).click()
    await page.getByRole('link', { name: 'Đối chiếu dấu hiệu trong Giám định' }).click()
    await expect(preview).toHaveCount(1)
    await expect(evidence).toHaveValue('')
    let submitted: string | null = null
    await page.route('**/api/v1/forensic/audit/stream', async route => {
      submitted = route.request().postData()
      await route.fulfill({ contentType: 'text/event-stream',
        body: 'data: {"type":"error","errorCode":"ERR_VALIDATION_FAILED","message":"Kết thúc dữ liệu kiểm thử."}\n\n' })
    })
    await evidence.fill('Tôi chia tiền ăn với bạn.')
    await page.getByRole('button', { name: 'Gửi giám định' }).click()
    await expect.poll(() => submitted).toContain('name="sourceArticleId"')
    expect(submitted).toContain(id)
    expect(submitted).toContain('Tôi chia tiền ăn với bạn.')
    expect(submitted).not.toContain(summaryText)
    expect(submitted).not.toContain('https://example.test/canh-bao')
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    expect(errors).toEqual([])
  })
}

test('Spotlight waits for the digest to reveal it and stays absent in other Home tabs', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  let releases!: () => void
  const delay = new Promise<void>(resolve => { releases = resolve })
  let requests = 0
  await page.route('**/api/v1/radar/spotlight', async route => {
    requests++
    await delay
    await route.fulfill({ json: { mode: 'HOT_TREND', generatedAt: '2026-11-30T03:00:00Z',
      lead: 'Tin tài chính đáng chú ý trong ngày.', synthesis: [], personalSummary: null, items: [] } })
  })
  const spotlight = page.getByRole('complementary', { name: 'FinCopilot tổng hợp hôm nay' })
  for (const path of ['/?tab=alerts', '/?feed=saved', '/?feed=history', '/radar']) {
    await page.goto(path, { waitUntil: 'networkidle' })
    await expect(spotlight).toHaveCount(0)
  }
  expect(requests).toBe(0)
  await page.goto('/')
  const heading = spotlight.getByRole('heading')
  await expect(heading).toBeVisible()
  expect(await heading.evaluate(el => getComputedStyle(el).animationName)).toBe('none')
  releases()
  const lead = spotlight.getByText('Tin tài chính đáng chú ý trong ngày.')
  await expect(lead).toBeVisible()
  expect(await lead.evaluate(el => getComputedStyle(el).animationName)).toBe('fincopilot-ink')
  await expect.poll(() => lead.evaluate(el => {
    const style = getComputedStyle(el)
    return style.getPropertyValue('-webkit-text-fill-color') === style.color
  })).toBe(true)
})

test('Spotlight previews both categories and restores API order on expansion', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  const publishedAt = '2026-11-30T03:00:00Z'
  const titles = ['Ngân hàng cập nhật lãi suất', 'Diễn biến giá tiêu dùng', 'Cảnh báo hợp đồng khống', 'Bản tin thị trường']
  const synthesis = titles.map(title => 'Thông tin bổ sung cho tin ' + title)
  const items = titles.map((title, index) => {
    const id = `11111111-1111-4111-8111-11111111111${index}`
    return { id, title, href: '/radar/' + id, category: index === 2 ? 'SCAM' : 'FINANCE', score: 80 - index, publishedAt, sourceName: null }
  })
  await page.route('**/api/v1/radar/spotlight', route => route.fulfill({ json: {
    mode: 'HOT_TREND', generatedAt: publishedAt, lead: 'Có 4 tin đáng chú ý.', items, synthesis, personalSummary: null,
  } }))
  await page.goto('/')
  const spotlight = page.getByRole('complementary', { name: 'FinCopilot tổng hợp hôm nay' })
  const list = spotlight.locator('#fincopilot-spotlight-list')
  const toggle = spotlight.getByRole('button', { name: 'Xem thêm 2 tin' })
  await expect(list.getByRole('listitem')).toHaveCount(2)
  await expect(list.locator('.fincopilot-spotlight-story-title')).toHaveText([titles[0], titles[2]])
  await expect(list.locator('[data-category="SCAM"]')).toHaveText('An toàn')
  await expect(list.locator('p')).toHaveCount(0)
  const collapsedHeight = (await spotlight.boundingBox())!.height
  await expect(toggle).toHaveAttribute('aria-controls', 'fincopilot-spotlight-list')
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await toggle.click()
  await expect(spotlight.getByRole('button', { name: 'Thu gọn' })).toHaveAttribute('aria-expanded', 'true')
  await expect(list.locator('.fincopilot-spotlight-story-title')).toHaveText(titles)
  await expect(list.locator('p')).toHaveText(synthesis)
  expect(collapsedHeight).toBeLessThan((await spotlight.boundingBox())!.height * 0.65)
  await spotlight.getByRole('button', { name: 'Thu gọn' }).press('Enter')
  await expect(list.getByRole('listitem')).toHaveCount(2)
  const feed = page.getByRole('region', { name: 'Tin nổi bật theo thời gian công bố' }).or(page.locator('.desk-features'))
  await expect(feed).toBeVisible()
  expect((await feed.boundingBox())!.y).toBeLessThan(800)
})

const quickSamples = [
  { width: 320, slug: 'loi-102', label: 'Thử mẫu: Bẫy lỗi 102 (VietQR)', filename: 'demo-loi-102-vietqr.png' },
  { width: 360, slug: 'lai-phang', label: 'Thử mẫu: Hợp đồng lãi phẳng', filename: 'demo-lai-phang-hopdong.png' },
  { width: 1280, slug: 'usdt-trc20', label: 'Thử mẫu: Ví USDT lừa đảo', filename: 'demo-crypto-usdt-trc20.png' },
]
for (const { width, slug, label, filename } of quickSamples) {
  test(`Home auto-runs ${slug} once at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 })
    const auditId = '11111111-1111-4111-8111-111111111111'
    const audit = { auditId, verdictLevel: 'HIGH_RISK', riskScore: 92, deterministicOverride: true, claimedEntityName: null,
      mathBreakdown: null, qrPayloads: [], findings: [], privacyProof: { sourceFilesPurgedAt: '2026-11-30T03:00:00Z', rawTextMasked: null },
      aiNarrative: 'Báo cáo mẫu.', immediateActions: ['Đối chiếu thông tin.'], handoffPayload: null, meta: { llmProvider: null, degradedMode: false } }
    const submissions: (string | null)[] = []
    await page.route('**/api/v1/forensic/audit/stream', route => {
      submissions.push(route.request().postData())
      const events = [{ type: 'stage', stage: { step: 'EXTRACT', status: 'running', label: 'Đọc bằng chứng' } },
        { type: 'result', audit }, { type: 'done' }]
      return route.fulfill({ contentType: 'text/event-stream', body: events.map(event => `data: ${JSON.stringify(event)}\n\n`).join('') })
    })
    await page.route(`**/api/v1/forensic/audits/${auditId}`, route => route.fulfill({ json: audit }))
    await page.goto('/')
    const sample = page.getByRole('link', { name: label })
    await expect(sample).toHaveAttribute('href', `/forensic?sample=${slug}`)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await sample.click()
    await expect(page).toHaveURL(/\/forensic$/)
    const report = page.getByRole('link', { name: 'Xuất báo cáo JSON' })
    await expect(report).toBeVisible()
    expect(submissions).toHaveLength(1)
    expect(submissions[0]).toContain(`filename="${filename}"`)
    await page.reload()
    await expect(report).toBeVisible()
    expect(submissions).toHaveLength(1)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  })
}

for (const requestPath of ['demo-qr/demo-loi-102-vietqr.png', 'api/v1/forensic/audit/stream']) {
  test(`Switching to a Copilot chat cancels ${requestPath} for the Home sample`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    let release!: () => void
    const wait = new Promise<void>(resolve => { release = resolve })
    let submissions = 0
    page.on('request', request => { if (request.url().endsWith('/forensic/audit/stream')) submissions++ })
    await page.addInitScript(path => {
      const originalFetch = window.fetch.bind(window)
      window.fetch = (input, init) => {
        const url = input instanceof Request ? input.url : String(input)
        if (url.endsWith('/' + path)) init?.signal?.addEventListener('abort', () => {
          document.documentElement.dataset.homeSampleAborted = path
        }, { once: true })
        return originalFetch(input, init)
      }
    }, requestPath)
    await page.route('**/' + requestPath, async route => {
      await wait
      await route.abort().catch(() => undefined)
    })
    try {
      await page.goto('/')
      const started = page.waitForRequest('**/' + requestPath)
      await page.getByRole('link', { name: 'Thử mẫu: Bẫy lỗi 102 (VietQR)' }).click()
      await started
      await expect(page).toHaveURL(/\/forensic$/)
      await page.locator('summary').filter({ hasText: 'Lịch sử trò chuyện' }).click()
      await page.getByRole('button', { name: 'Cuộc trò chuyện mới' }).click()
      await expect(page.getByRole('heading', { name: 'Trò chuyện với FinCopilot' })).toBeVisible()
      await expect(page.locator('html')).toHaveAttribute('data-home-sample-aborted', requestPath)
      expect(submissions).toBe(requestPath.endsWith('/stream') ? 1 : 0)
    } finally {
      release()
    }
  })
}

test('Ảnh chân dung còn sau đăng nhập lại và có thể xóa', async ({ context, baseURL }) => {
  await context.addCookies([{ name: 'fincopilot_e2e_mode', value: 'phase-two', url: baseURL! }])
  const api = context.request
  const credentials = { email: randomUUID() + '@example.test', password: 'avatar-test-password' }
  expect((await api.post('/api/v1/auth/register', { data: credentials })).ok()).toBe(true)
  const avatar = '/api/v1/profile/avatar'
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAMAAAADCAIAAADZSiLoAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAEElEQVQImWPY42kOQQxYWACrbwsdOwNnEwAAAABJRU5ErkJggg==', 'base64')
  const upload = await api.post(avatar, { multipart: { avatar: { name: 'avatar.png', mimeType: 'image/png', buffer: png } } })
  expect(upload.ok()).toBe(true)
  const { avatarUrl } = await upload.json()
  expect((await api.post('/api/v1/auth/logout')).ok()).toBe(true)
  expect((await api.delete(avatar)).status()).toBe(401)
  const login = await api.post('/api/v1/auth/login', { data: credentials })
  expect((await login.json()).user.avatarUrl).toBe(avatarUrl)
  const image = await api.get(avatarUrl)
  expect(image.headers()['content-type']).toContain('image/webp')
  expect((await image.body()).toString('ascii', 8, 12)).toBe('WEBP')
  expect((await api.delete(avatar)).ok()).toBe(true)
  expect((await api.get(avatarUrl)).status()).toBe(404)
})

test('Lời chào và nhu cầu vay dẫn tới hướng dẫn trong hội thoại', async ({ context, page, baseURL }) => {
  await context.addCookies([{ name: 'fincopilot_e2e_mode', value: 'phase-two', url: baseURL! }])
  await page.goto('/forensic')
  const composer = page.locator('#forensic-text')
  await composer.fill('bạn là ai')
  await composer.press('Enter')
  await page.getByRole('button', { name: 'Tôi muốn vay', exact: true }).click()
  await expect(composer).toHaveValue('Tôi muốn vay')
  await composer.press('Enter')
  await expect(page.getByRole('link', { name: 'Mở Khảo sát khoản vay' })).toHaveAttribute('href', '/survey?mode=loan')
  await expect(page.getByRole('link', { name: 'Xuất báo cáo JSON' })).toHaveCount(0)
})

test('Vận hành hiển thị bốn lịch và kết quả chạy từng luồng thu thập', async ({ page }, info) => {
  const proposalId = randomUUID()
  const targetProductId = randomUUID()
  const proposal = { id: proposalId, institutionCode: 'BIDV', status: 'PENDING_REVIEW', evidenceQuote: 'Lãi suất cho vay 9%/năm',
    sourceUrl: 'https://bidv.com.vn/fixture', rateRange: { minPct: '9', maxPct: '9' }, rateUnit: 'YEAR',
    createdAt: '2026-11-29T00:00:00Z', reviewedAt: null, targetProductId: null, anomalyFlagsJson: [], feeMentionsJson: [],
    diffSummaryJson: [], targetProducts: [{ id: targetProductId, productName: 'Gói vay lãi cố định' }],
  }
  let decision: unknown
  await page.route('**/api/v1/auth/session', route => route.fulfill({ json: {
    kind: 'user', user: { id: randomUUID(), email: 'ops@example.test', displayName: 'Vận hành', authProvider: 'EMAIL', role: 'ADMIN' },
    oauthProviders: { google: false },
  } }))
  const names = ['Tin thị trường', 'Cảnh báo lừa đảo', 'Lãi suất & sản phẩm']
  const schedulerNames = [...names, 'Bảo trì dữ liệu']
  await page.route('**/api/v1/admin/**', route => {
    const path = new URL(route.request().url()).pathname
    if (path.endsWith('/loan-rate-proposals/' + proposalId) && route.request().method() === 'PATCH') {
      decision = route.request().postDataJSON()
      return route.fulfill({ json: { ...proposal, status: 'APPROVED', targetProductId, reviewedAt: '2026-11-30T00:00:00Z' } })
    }
    const json = path.endsWith('/schedulers') ? schedulerNames.map((name, i) => ({ name, intervalLabel: i === 0 ? '15 phút' : '24 giờ', scheduled: true, nextAt: '2026-11-28T00:00:00Z' })) :
      path.endsWith('/hot-crawl-all') ? names.map((name, i) => ({ name, summary: ['Đã xếp hàng', null, 'Hoàn tất'][i], status: ['QUEUED', 'ERROR', 'SUCCESS'][i] })) :
      path.endsWith('/rnd/agent-summary') ? { availableCases: 57, lastRun: null } :
      path.endsWith('/rnd/summary') ? { total: 0, active: 0, byCategory: {} } :
      path.endsWith('/loan-rate-proposals') ? { proposals: decision ? [] : [proposal] } :
      path.endsWith('/crawl-status') ? { scheduled: true, nextAt: null } :
      path.endsWith('/products') ? {
        products: [{ id: 'catalog-fixture', productName: 'Tiết kiệm 24 tháng', institution: { name: 'Ngân hàng mẫu' },
          nominalRateMin: '5.5', nominalRateMax: '5.5', effectiveDate: '2026-09-12T00:00:00Z', isActive: true,
          freshnessTier: 'STALE', ageDays: 77 }],
        freshness: { freshCount: 0, agingCount: 0, staleCount: 1 },
      } : []
    return route.fulfill({ json })
  })
  await page.goto('/admin')
  await page.getByRole('tab', { name: 'Nguồn dữ liệu & Kho sản phẩm' }).click()
  await expect(page.getByRole('table', { name: 'Lịch tự động' }).getByRole('row')).toHaveCount(5)
  await expect(page.getByRole('rowheader', { name: 'Bảo trì dữ liệu' })).toBeVisible()
  const freshness = page.getByRole('region', { name: 'Sức khỏe & Độ tươi kho sản phẩm' })
  await expect(freshness.getByText('> 60 ngày')).toBeVisible()
  const product = page.getByRole('table', { name: 'Kho sản phẩm' }).getByRole('row', { name: /Tiết kiệm 24 tháng/ })
  await expect(product.getByText('Quá 60 ngày', { exact: true })).toBeVisible()
  await expect(product.getByText('77 ngày', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Thu thập ngay từ mọi nguồn' }).click()
  await expect(page.getByText('Tin thị trường · Đã xếp hàng')).toBeVisible()
  await expect(page.getByText('Cảnh báo lừa đảo · Lỗi')).toBeVisible()
  await expect(page.getByText('Lãi suất & sản phẩm · Hoàn tất')).toBeVisible()
  await page.screenshot({ path: info.outputPath('admin-catalog.png') })
  await page.setViewportSize({ width: 360, height: 844 })
  await page.getByLabel('Gói vay áp dụng').selectOption(targetProductId)
  await page.getByLabel('Ngày thu thập lãi suất').fill('2026-11-27')
  await page.getByRole('button', { name: 'Duyệt và cập nhật gói vay' }).click()
  await expect.poll(() => decision).toEqual({ status: 'APPROVED', targetProductId, observedAt: '2026-11-27T00:00:00.000Z' })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})
