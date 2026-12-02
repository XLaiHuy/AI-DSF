import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { expect, test } from '@playwright/test'
import { auditContrast, expandWorkspaceCapture } from './contrast'
import { liveApiCookie } from './live-api'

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

test('Obsidian persists on route changes and a reload', async ({ page }, info) => {
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 1280, height: 800 })
  const clientErrors: string[] = []
  page.on('pageerror', error => clientErrors.push(error.message))
  page.on('console', message => { if (message.type() === 'error') clientErrors.push(message.text()) })
  const expectObsidian = async () => {
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
    await expect(page.locator('html')).toHaveCSS('color-scheme', 'dark')
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  }
  await page.goto('/forensic')
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
  await page.getByRole('button', { name: 'Chuyển sang giao diện tối', exact: true }).click()
  await expectObsidian()
  await page.screenshot({ path: info.outputPath('forensic-obsidian-desktop.png') })
  await page.goto('/radar')
  await expectObsidian()
  await page.goto('/radar/22222222-2222-4222-8222-222222222222?kind=alert')
  await expectObsidian()
  const alert = page.getByRole('heading', { name: /Mạo danh ngân hàng/, level: 1 })
  await expect(alert).toHaveCSS('color', 'rgb(243, 242, 238)')
  await expect(alert).toHaveCSS('font-family', /Newsreader Variable/)
  await page.screenshot({ path: info.outputPath('radar-alert-obsidian-desktop.png') })
  const nav = page.getByRole('navigation', { name: 'Điều hướng chính' })
  await nav.getByRole('link', { name: 'Hồ sơ tài chính', exact: true }).click()
  await expect(page).toHaveURL(/\/profile$/)
  await expectObsidian()
  await page.screenshot({ path: info.outputPath('profile-obsidian-desktop.png') })
  await nav.getByRole('link', { name: 'Khảo sát & Tính toán', exact: true }).click()
  await expect(page).toHaveURL(/\/survey$/)
  await expectObsidian()
  await page.setViewportSize({ width: 390, height: 844 })
  await page.reload()
  await expectObsidian()
  await page.screenshot({ path: info.outputPath('survey-obsidian-mobile.png') })
  await page.getByRole('button', { name: 'Chuyển sang giao diện sáng', exact: true }).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
  expect(clientErrors).toEqual([])
})

test('Unified history opens the audit and keeps both follow-ups in the full composer', async ({ page, context, baseURL }, info) => {
  test.setTimeout(60_000)
  await context.addCookies([liveApiCookie(baseURL)])
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
  const created = await context.request.post('/api/v1/forensic/audit', {
    data: { rawText: 'Bên cho vay báo lỗi 102, yêu cầu đóng phí giải ngân 2.500.000đ vào tài khoản cá nhân.' },
  })
  expect(created.ok()).toBe(true)
  const { auditId } = await created.json()
  const path = '/forensic/' + auditId
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/forensic')
  const history = page.getByRole('region', { name: 'Lịch sử trò chuyện' })
  await expect(page.getByRole('heading', { name: 'Lịch sử giám định' })).toHaveCount(0)
  await history.locator('a[href="' + path + '"]').click()
  await expect(page).toHaveURL(new RegExp(path + '$'))
  await expect(page.getByRole('link', { name: 'Xuất báo cáo JSON' })).toBeVisible()
  const composer = page.getByRole('textbox', { name: 'Câu hỏi tiếp theo' })
  await expect(composer).toBeEnabled()
  await expect(page.getByRole('button', { name: /^Đính kèm ảnh\/PDF/ })).toBeVisible()
  const checklist = page.getByRole('complementary', { name: 'Hành động an toàn' })
  await checklist.getByRole('checkbox').first().check()
  await expect(checklist).toContainText(/1\/\d+ bước/)
  await checklist.getByRole('button', { name: 'Đặt lại' }).click()
  await expect(checklist.getByRole('checkbox').first()).not.toBeChecked()
  await page.screenshot({ path: info.outputPath('unified-audit-light-desktop.png') })

  const previous = 'Mình đã chuyển tiền rồi, giờ nên làm gì?'
  const second = 'Tôi có nên chuyển thêm khoản phí này không?'
  const sendFollowUp = async (question: string) => {
    await composer.fill(question)
    const requested = page.waitForResponse(response => response.url().endsWith('/audits/' + auditId + '/chat/stream'))
    await page.getByRole('button', { name: 'Gửi câu hỏi' }).click()
    expect((await requested).ok()).toBe(true)
    await expect(composer).toBeEnabled()
    await expect(page.getByText(question, { exact: true })).toBeVisible()
  }
  await sendFollowUp(previous)
  await page.goto(path)
  await expect(page.getByText(previous, { exact: true })).toBeVisible()
  const list = await context.request.get('/api/v1/forensic/threads')
  expect(list.ok()).toBe(true)
  const { threads } = await list.json()
  const linked = threads.filter((thread: { linkedAuditId: string }) => thread.linkedAuditId === auditId)
  expect(linked).toHaveLength(1)
  await page.goto('/forensic?threadId=' + linked[0].id)
  await expect(page.getByText(previous, { exact: true })).toBeVisible()
  await sendFollowUp(second)
  await page.reload()
  await expect(page.getByText(previous, { exact: true })).toBeVisible()
  await expect(page.getByText(second, { exact: true })).toBeVisible()
  for (const width of [320, 360, 390]) {
    await page.setViewportSize({ width, height: 844 })
    const box = await composer.boundingBox()
    expect(box && box.y >= 0 && box.y + box.height <= 844).toBe(true)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  }
  await page.getByRole('button', { name: 'Chuyển sang giao diện tối', exact: true }).click()
  await page.screenshot({ path: info.outputPath('unified-audit-obsidian-mobile.png') })
  await page.goto(path)
  await expect(composer).toBeEnabled()
  await page.getByLabel('Chọn tệp giám định').setInputFiles('apps/web/public/demo-qr/demo-lai-phang-hopdong.png')
  await page.getByRole('textbox', { name: 'Nội dung cần giám định' }).fill('Kiểm tra thêm điều khoản lãi phẳng trong hợp đồng đính kèm.')
  const uploading = page.waitForResponse(response => response.url().endsWith('/forensic/audit/stream'))
  await page.getByRole('button', { name: 'Gửi giám định' }).click()
  const upload = await uploading
  expect(upload.ok()).toBe(true)
  expect(upload.request().postData()).toContain(linked[0].id)
  const newReport = page.getByRole('link', { name: 'Xuất báo cáo JSON' })
  await expect(newReport).toHaveAttribute('href', /^\/api\/v1\/forensic\/audits\/[a-f0-9-]+\/export$/i)
  await expect(newReport).not.toHaveAttribute('href', '/api/v1/forensic/audits/' + auditId + '/export')
  const newest = (await newReport.getAttribute('href'))!.match(/\/audits\/(.+)\/export$/)![1]
  const historyPath = '/forensic/' + newest
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.getByRole('button', { name: 'Cuộc trò chuyện mới' }).click()
  await expect(page.getByRole('heading', { name: 'Hôm nay, bạn muốn hiểu rõ điều gì?' })).toBeVisible()
  const row = history.getByRole('listitem').filter({ has: page.locator('a[href="' + historyPath + '"]') })
  await row.hover()
  await row.getByRole('button', { name: /^Đổi tên:/ }).click()
  await history.getByRole('textbox', { name: 'Tên cuộc trò chuyện' }).fill('Giao dịch cần đối chiếu')
  await history.getByRole('button', { name: 'Lưu tên' }).click()
  await expect(row.getByRole('link', { name: /^Giao dịch cần đối chiếu/ })).toBeVisible()
  await row.hover()
  await row.getByRole('button', { name: /^Xóa:/ }).click()
  await row.getByRole('button', { name: 'Xác nhận xóa' }).click()
  await expect(history.locator('a[href="' + historyPath + '"]')).toHaveCount(0)
  expect((await context.request.get('/api/v1/forensic/audits/' + auditId)).ok()).toBe(true)
  expect(errors).toEqual([])
})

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
    await page.getByRole('button', { name: 'Phân tích tác động tổng quát' }).click()
    for (const name of ['Chuyện gì đang xảy ra?', 'Ảnh hưởng gì tới bạn?', 'Việc nên làm ngay']) {
      await expect(page.getByRole('heading', { name })).toBeVisible()
    }
    await page.getByRole('link', { name: 'Đối chiếu dấu hiệu trong Giám định' }).click()
    const preview = page.getByRole('complementary', { name: 'Tin từ Bảng tin dùng để đối chiếu' })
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

test('The unified briefing is available in both news tabs and hidden in other feeds', async ({ page }) => {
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
  for (const path of ['/?tab=alerts', '/?feed=saved', '/?feed=history', '/radar?tab=alerts', '/radar?feed=saved', '/radar?feed=history']) {
    await page.goto(path, { waitUntil: 'networkidle' })
    await expect(spotlight).toHaveCount(0)
  }
  expect(requests).toBe(0)
  await page.goto('/')
  const heading = spotlight.getByRole('heading')
  await expect(heading).toBeVisible()
  expect(await heading.evaluate(el => getComputedStyle(el).animationName)).toBe('none')
  await expect(spotlight).toHaveAttribute('data-busy', 'true')
  releases()
  const lead = spotlight.getByText('Tin tài chính đáng chú ý trong ngày.')
  await expect(lead).toBeVisible()
  await expect(spotlight).toHaveAttribute('data-busy', 'false')
  expect(await lead.evaluate(el => getComputedStyle(el).animationName)).toBe('none')
  for (const path of ['/', '/radar']) {
    await page.goto(path)
    const tabs = page.getByRole('group', { name: 'Loại nội dung' })
    for (const name of ['Dành cho bạn', 'Xu hướng']) {
      const tab = tabs.getByRole('button', { name, exact: true })
      await tab.click()
      await expect(tab).toHaveAttribute('aria-pressed', 'true')
      await expect(spotlight).toHaveCount(1)
      await expect(spotlight).toBeVisible()
    }
  }
  const beforeRefresh = requests
  await spotlight.getByRole('button', { name: 'Làm mới tóm tắt' }).click()
  await expect.poll(() => requests).toBe(beforeRefresh + 1)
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
      if ((page.viewportSize()?.width ?? 1280) <= 900) await page.getByRole('button', { name: 'Menu điều hướng' }).click()
      await page.getByRole('button', { name: 'Cuộc trò chuyện mới' }).click()
      await expect(page.getByRole('heading', { name: 'Hôm nay, bạn muốn hiểu rõ điều gì?' })).toBeVisible()
      await expect(page.locator('html')).toHaveAttribute('data-home-sample-aborted', requestPath)
      expect(submissions).toBe(requestPath.endsWith('/stream') ? 1 : 0)
    } finally {
      release()
    }
  })
}

test('Ảnh chân dung còn sau đăng nhập lại và có thể xóa', async ({ context, baseURL }) => {
  await context.addCookies([liveApiCookie(baseURL)])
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

test('Profile logout from every device revokes the second browser session', async ({ context, browser, page, baseURL }) => {
  await context.addCookies([liveApiCookie(baseURL)])
  const credentials = { email: randomUUID() + '@example.test', password: 'session-revocation-fixture' }
  expect((await context.request.post('/api/v1/auth/register', { data: credentials })).ok()).toBe(true)
  const otherDevice = await browser.newContext({ baseURL })
  try {
    await otherDevice.addCookies([liveApiCookie(baseURL)])
    expect((await otherDevice.request.post('/api/v1/auth/login', { data: credentials })).ok()).toBe(true)
    const session = '/api/v1/auth/session'
    expect((await (await otherDevice.request.get(session)).json()).kind).toBe('user')
    await page.goto('/profile')
    await page.getByRole('button', { name: 'Cài đặt tài khoản' }).click()
    await expect(page.getByRole('region', { name: 'Quản lý phiên' })).toBeVisible()
    const logout = page.waitForResponse(response => response.url().endsWith('/api/v1/auth/logout-all') && response.request().method() === 'POST')
    await page.getByRole('button', { name: 'Đăng xuất khỏi mọi thiết bị' }).click()
    expect((await logout).status()).toBe(204)
    await expect(page.getByRole('status').filter({ hasText: 'Đã đăng xuất.' })).toBeVisible()
    expect((await (await otherDevice.request.get(session)).json()).kind).toBe('guest')
    expect((await otherDevice.request.post('/api/v1/auth/login', { data: credentials })).ok()).toBe(true)
    expect((await (await otherDevice.request.get(session)).json()).kind).toBe('user')
  } finally {
    await otherDevice.close()
  }
})

test('Lời chào và nhu cầu vay dẫn tới hướng dẫn trong hội thoại', async ({ context, page, baseURL }) => {
  await context.addCookies([liveApiCookie(baseURL)])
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
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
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
      path.endsWith('/presence/summary') ? { activeUsers5m: 3, activeGuests5m: 5, activeTotal5m: 8, windowMinutes: 5, storageMode: 'REDIS_BITMAP' } :
      path.endsWith('/hot-crawl-all') ? names.map((name, i) => ({ name, summary: ['Đã xếp hàng', null, 'Hoàn tất'][i], status: ['QUEUED', 'ERROR', 'SUCCESS'][i] })) :
      path.endsWith('/rnd/agent-summary') ? { availableCases: 57, lastRun: null } :
      path.endsWith('/rnd/summary') ? { total: 0, active: 0, byCategory: {} } :
      path.endsWith('/loan-rate-proposals') ? { proposals: decision ? [] : [proposal] } :
      path.endsWith('/crawl-status') ? { scheduled: false, nextAt: null } :
      path.endsWith('/products') ? {
        products: [{ id: 'catalog-fixture', productName: 'Tiết kiệm 24 tháng', institution: { name: 'Ngân hàng mẫu' },
          nominalRateMin: '5.5', nominalRateMax: '5.5', effectiveDate: '2026-09-12T00:00:00Z', isActive: true,
          freshnessTier: 'STALE', ageDays: 77 }],
        freshness: { freshCount: 0, agingCount: 0, staleCount: 1 },
      } : []
    return route.fulfill({ json })
  })
  await page.goto('/admin')
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  const workspace = page.locator('.desk-workspace-content')
  const presence = page.locator('[aria-labelledby="admin-presence-title"]')
  await expect(presence.getByTestId('activeUsers5m')).toHaveText('3')
  await expect(presence.getByTestId('activeGuests5m')).toHaveText('5')
  await expect(presence.getByTestId('activeTotal5m')).toHaveText('8')
  await expect(presence.getByText('Redis Bitmap · ~12KB')).toBeVisible()
  await expect(page.getByText('Chưa bật lịch quét tự động', { exact: true })).toBeVisible()
  await auditContrast(workspace, 'admin threat review')
  await workspace.screenshot({ path: resolve('test-results/v6-dark-report-verify/admin-review-dark.png'), style: expandWorkspaceCapture })
  await page.screenshot({ path: info.outputPath('admin-presence.png') })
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
  await auditContrast(workspace, 'admin data catalog')
  await workspace.screenshot({ path: resolve('test-results/v6-dark-report-verify/admin-catalog-dark.png'), style: expandWorkspaceCapture })
  await page.screenshot({ path: info.outputPath('admin-catalog.png') })
  await page.setViewportSize({ width: 360, height: 844 })
  await page.getByLabel('Gói vay áp dụng').selectOption(targetProductId)
  await page.getByLabel('Ngày thu thập lãi suất').fill('2026-11-27')
  await page.getByRole('button', { name: 'Duyệt và cập nhật gói vay' }).click()
  await expect.poll(() => decision).toEqual({ status: 'APPROVED', targetProductId, observedAt: '2026-11-27T00:00:00.000Z' })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})
