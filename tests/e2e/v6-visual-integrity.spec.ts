import { expect, test } from '@playwright/test'
import { auditContrast, expandWorkspaceCapture, expectReadable, renderedColors } from './contrast'
import type { ManualCompareRequest, ManualCompareResponse } from '@fincopilot/shared-types'
import { resolve } from 'node:path'
import { liveApiCookie } from './live-api'
import { amortizeLoan, effectiveLoanApr } from '../../packages/financial-math/src'

const routes = [
  { path: '/', name: 'home', ready: '.desk-save' },
  { path: '/radar?tab=personal', name: 'radar-personal', ready: '[data-testid="benchmark-group-LOAN"]' },
  { path: '/radar?tab=alerts', name: 'radar-alerts', ready: '.radar-alert-row' },
  { path: '/forensic', name: 'forensic', ready: 'svg[data-brand="fincopilot-tht"][data-variant="crest"]' },
  { path: '/survey', name: 'survey', ready: '.desk-workspace-content h1' },
  { path: '/profile', name: 'profile', ready: '.profile-kpis' },
] as const

const screenshotDirectory = resolve('test-results/v6-fix-verify')
const darkReportDirectory = resolve('test-results/v6-dark-report-verify')

test('Obsidian report controls and print output stay readable for the full forensic samples', async ({ page, context, baseURL }) => {
  test.setTimeout(120_000)
  await context.addCookies([liveApiCookie(baseURL)])
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
  await page.addInitScript(() => {
    window.print = () => window.dispatchEvent(new Event('beforeprint'))
  })
  for (const { name, rawText } of [
    { name: 'loi-102', rawText: 'Bên cho vay báo lỗi 102, yêu cầu nộp 500.000 đồng phí giải ngân để mở khóa khoản vay.' },
    { name: 'lai-phang', rawText: 'Khoản vay 50 000 000 đồng. Kỳ hạn 24 tháng. Lãi phẳng 3%/tháng. Phí hồ sơ 1 000 000 đồng. Phí tất toán trước hạn 2% dư nợ gốc.' },
    { name: 'lai-bac-thang', rawText: [
      'Khoản vay 50 000 000 đ', 'Kỳ hạn 12 tháng', 'Lãi phẳng trên dư nợ ban đầu', '3 tháng đầu 0,8%/tháng', '9 tháng sau 2,2%/tháng',
      'Phí quản lý 200 000 đ/tháng', 'Nếu trễ hạn dù 1 ngày sẽ mất ưu đãi, áp dụng 2,2%/tháng cho cả 12 tháng.',
    ].join('\n') },
  ]) {
    const response = await context.request.post('/api/v1/forensic/audit', { data: { rawText } })
    expect(response.ok()).toBe(true)
    const { auditId, mathBreakdown } = await response.json()
    if (name === 'lai-bac-thang') expect(mathBreakdown?.stressScenario).toBeTruthy()
    await page.goto('/forensic/' + auditId)
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
    const report = page.locator('.forensic-report')
    await expect(report.getByRole('button', { name: 'In / Lưu PDF trình báo', exact: true })).toBeVisible()
    if (name === 'lai-bac-thang') await expect(report.getByRole('heading', { name: 'Đóng đúng hạn và nếu dính điều kiện gài' })).toBeVisible()
    await report.getByText(/Xem phạm vi xác minh, bằng chứng/).click()
    await report.getByText('Sổ bằng chứng & Chuẩn đối chiếu', { exact: true }).click()
    await expect(report.getByRole('link', { name: 'Tải hồ sơ STIX 2.1 (JSON)' })).toBeVisible()
    await report.getByText('Soi kỹ điều khoản hợp đồng', { exact: true }).click()
    await expect(report.getByText('Đang tải điều khoản hợp đồng…')).toBeHidden()
    await report.getByRole('button', { name: 'Báo sai / Chưa đủ' }).click()
    const incident = report.locator('div[aria-labelledby]').filter({ has: page.getByRole('heading', { name: 'Mẫu trình báo và tra soát' }) })
    await expect(incident).toBeVisible()
    await incident.getByText(/Điền thông tin vào mẫu/).click()
    const transferDate = incident.getByLabel('Thời điểm chuyển tiền')
    await expect(transferDate).toHaveCSS('color-scheme', 'dark')
    await transferDate.fill('2026-11-20T08:30')
    await expect(incident.getByRole('button', { name: /^In \/ Lưu PDF/ }).first()).toBeVisible()
    await auditContrast(report, name + ' screen')
    for (const action of [report.getByRole('button', { name: 'In / Lưu PDF trình báo', exact: true }),
      incident.getByRole('button', { name: /^In \/ Lưu PDF/ }).first()]) {
      await action.hover()
      await action.evaluate(element => Promise.allSettled(element.getAnimations().map(animation => animation.finished)))
      expect.soft((await renderedColors(action))[0].contrast, name + ' hovered PDF action').toBeGreaterThanOrEqual(4.5)
      await page.mouse.move(0, 0)
      await action.focus()
      const [color] = await renderedColors(action)
      expect.soft(color.contrast, name + ' focused PDF action').toBeGreaterThanOrEqual(4.5)
    }
    await report.screenshot({ path: resolve(darkReportDirectory, name + '-dark.png'), style: expandWorkspaceCapture })
    await incident.screenshot({ path: resolve(darkReportDirectory, name + '-incident-dark.png') })
    await report.getByRole('button', { name: 'In / Lưu PDF trình báo', exact: true }).click()
    await page.emulateMedia({ media: 'print' })
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
    await expect(page.locator('html')).toHaveCSS('color-scheme', 'light')
    await expect.soft(page.locator('.desk-shell')).toHaveCSS('overflow-y', 'visible')
    await expect.soft(page.locator('.forensic-transcript')).toHaveCSS('overflow-y', 'visible')
    await expect.soft(page.locator('.desk-shell')).toHaveCSS('background-color', 'rgb(255, 255, 255)')
    await expect.soft(page.locator('.desk-nav')).toBeHidden()
    await expect.soft(report.locator('.report-print-card').filter({ visible: true }).first()).toBeVisible()
    await expect.soft(report.getByText('Dữ kiện dẫn đến đánh giá', { exact: true })).toBeVisible()
    expect.soft((await report.boundingBox())?.width, name + ' fits A4 minus both margins').toBeLessThanOrEqual(704)
    if (mathBreakdown) {
      const charts = report.locator('svg.recharts-surface')
      const dimensions = await charts.evaluateAll(plots => plots.map(plot => {
        const { width, height } = plot.getBoundingClientRect()
        const frameWidth = plot.closest('.financial-chart-canvas')!.clientWidth
        return { width, height, frameWidth }
      }))
      expect(dimensions.length).toBeGreaterThanOrEqual(2)
      expect.soft(dimensions.filter(({ width, height, frameWidth }) => width <= 0 || height <= 0 || width > frameWidth + 1), name + ' printable chart dimensions').toEqual([])
    }
    const backgrounds = await report.locator('.report-print-card:visible').evaluateAll(nodes => nodes.map(node => getComputedStyle(node).backgroundColor))
    expect.soft(backgrounds).not.toContain('rgb(24, 26, 29)')
    await auditContrast(report, name + ' print')
    await page.screenshot({ path: resolve(darkReportDirectory, name + '-print.png'), fullPage: true })
    await page.pdf({ path: resolve(darkReportDirectory, name + '-report.pdf'), preferCSSPageSize: true, printBackground: true })
    await page.emulateMedia({ media: 'screen' })
    await page.evaluate(() => window.dispatchEvent(new Event('afterprint')))
    await incident.getByRole('button', { name: /^In \/ Lưu PDF/ }).first().click()
    await page.emulateMedia({ media: 'print' })
    const template = page.locator('body > .incident-print')
    await expect(template).toBeVisible()
    await expect.soft(template).toHaveCSS('background-color', 'rgb(255, 255, 255)')
    await expect.soft(template).toHaveCSS('color', 'rgb(17, 17, 17)')
    await page.screenshot({ path: resolve(darkReportDirectory, name + '-template-print.png'), fullPage: true })
    await page.pdf({ path: resolve(darkReportDirectory, name + '-template.pdf'), preferCSSPageSize: true, printBackground: true })
    await page.emulateMedia({ media: 'screen' })
    await page.evaluate(() => window.dispatchEvent(new Event('afterprint')))
  }
  await page.emulateMedia({ colorScheme: 'light' })
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
  const report = page.locator('.forensic-report')
  await auditContrast(report, 'stepped-rate report in light mode')
  await report.getByRole('button', { name: 'In / Lưu PDF trình báo', exact: true }).click()
  await page.emulateMedia({ media: 'print' })
  await expect(page.locator('.desk-shell')).toHaveCSS('background-color', 'rgb(255, 255, 255)')
  await auditContrast(report, 'stepped-rate report printed from light mode')
})

test('Obsidian survey inputs and all three borrowing results stay readable', async ({ page, context, baseURL }) => {
  test.setTimeout(90_000)
  await context.addCookies([liveApiCookie(baseURL)])
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
  for (const mode of ['loan', 'manual', 'refinance']) {
    await page.goto('/survey?mode=' + mode)
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
    if (mode === 'loan') await page.getByLabel('Số tiền cần vay (VNĐ)').fill('60000000')
    if (mode === 'manual') await page.getByLabel('Gói A · Cơ sở tính lãi').selectOption('ACTUAL_365')
    if (mode === 'refinance') {
      await page.getByLabel('Số tiền gốc còn nợ (VNĐ)').fill('60000000')
      await page.getByLabel('Kỳ hạn còn lại (tháng)').fill('24')
      await page.getByLabel('Lãi suất hiện tại (%/năm)').fill('19')
      await page.getByLabel('Phí tất toán (% dư nợ)').fill('0')
    }
    await page.getByRole('button', { name: mode === 'refinance' ? 'So sánh khoản vay' : 'Tính và xem phương án', exact: true }).click()
    const result = mode === 'loan' ? 'Phương án từ danh mục'
      : mode === 'manual' ? 'So sánh số liệu bạn nhập' : 'Đối chiếu với ngân hàng có giấy phép'
    await expect(page.getByRole('heading', { name: result })).toBeVisible({ timeout: 15_000 })
    const chart = mode === 'loan' ? 'Lịch trả nợ theo dòng tiền'
      : mode === 'manual' ? 'Lãi suất nhập và chi phí thực tế (EAR)' : 'Điểm hòa vốn theo thời gian'
    await expect(page.getByRole('heading', { name: chart, exact: true })).toBeVisible()
    const workspace = page.locator('.desk-workspace-content')
    await auditContrast(workspace, 'survey ' + mode)
    await workspace.screenshot({ path: resolve(darkReportDirectory, 'survey-' + mode + '-dark.png'), style: expandWorkspaceCapture })
  }
})

test('Obsidian judge profile editor and expanded Radar analysis stay readable', async ({ page, context, baseURL }) => {
  test.setTimeout(60_000)
  await context.addCookies([liveApiCookie(baseURL)])
  const login = await context.request.post('/api/v1/auth/login', { data: {
    email: process.env.DEMO_JUDGE_EMAIL ?? 'demo@fincopilot.vn',
    password: process.env.DEMO_JUDGE_PASSWORD ?? 'Demo@FinCopilot2026!',
  } })
  expect(login.ok()).toBe(true)
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
  await page.goto('/profile')
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await page.getByRole('button', { name: 'Chỉnh sửa thông số' }).click()
  await expect(page.locator('#profile-number-editor')).toBeVisible()
  await expect(page.getByLabel('Thu nhập hằng tháng (thực nhận) (VNĐ)', { exact: true })).not.toHaveValue('')
  const profile = page.locator('.desk-workspace-content')
  await auditContrast(profile, 'populated profile editor')
  await profile.screenshot({ path: resolve(darkReportDirectory, 'profile-editor-dark.png'), style: expandWorkspaceCapture })

  await page.goto('/radar/11111111-1111-4111-8111-111111111111')
  const personal = page.getByRole('button', { name: 'Phân tích tác động với tôi' })
  await personal.click()
  await expect(page.getByRole('heading', { name: 'Ảnh hưởng gì tới bạn?' })).toBeVisible()
  const article = page.locator('.editorial-detail')
  await auditContrast(article, 'radar article and analysis')
  await article.screenshot({ path: resolve(darkReportDirectory, 'radar-article-dark.png'), style: expandWorkspaceCapture })
})

for (const route of routes) {
  for (const width of [1280, 360]) {
    test(`${route.name} stays within the viewport and switches themes at ${width}px`, async ({ page }) => {
      const errors: string[] = []
      page.on('pageerror', error => errors.push(error.message))
      page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
      await page.setViewportSize({ width, height: 800 })
      await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
      if (route.name === 'radar-alerts') {
        await page.route('**/api/v1/radar/articles?category=FINANCIAL_FRAUD&limit=5', request => request.fulfill({ json: {
          items: [{ id: '11111111-1111-4111-8111-000000000003', title: 'Nhận biết cuộc gọi giả danh nhân viên ngân hàng',
            publishedAt: '2026-11-20T08:00:00.000Z', categories: ['FINANCIAL_FRAUD'], image: null, sources: [] }],
          page: { hasMore: false, nextCursor: null },
        } }))
      }
      await page.goto(route.path)
      await expect(page.locator(route.ready).first()).toBeVisible()
      const root = page.locator('html')
      const menu = page.getByRole('button', { name: 'Menu điều hướng', exact: true })
      const toggle = page.getByRole('button', { name: 'Giao diện sáng / tối', exact: true })

      for (const [index, theme] of ['light', 'dark', 'light'].entries()) {
        if (index > 0) {
          if (width === 360) await menu.click()
          await toggle.click()
          await expect(toggle).toHaveAttribute('aria-pressed', String(theme === 'dark'))
          if (theme === 'dark') {
            const [colors] = await renderedColors(toggle)
            expect(colors.background).toBeLessThan(0.6)
            const saves = await renderedColors(page.locator('.desk-save'))
            for (const save of saves) expect(save.background).toBeLessThan(0.6)
          }
          if (width === 360) await page.getByRole('button', { name: 'Đóng menu điều hướng' }).click()
        }
        await expect(root).toHaveAttribute('data-theme', theme)
        await expect(root).toHaveCSS('color-scheme', theme)
        await expect(root).not.toHaveAttribute('data-theme-switching')
        await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true)
        if (width === 1280) {
          await expect.poll(() => page.evaluate(() => document.documentElement.scrollHeight <= window.innerHeight)).toBe(true)
          const backdrop = page.locator('.desk-shell > .desk-backdrop')
          await expect(backdrop).toBeVisible()
          await expect(backdrop).toHaveAttribute('aria-hidden', 'true')
          await expect(backdrop.locator('.desk-backdrop-grid')).toBeVisible()
          const orbs = backdrop.locator('.desk-orb')
          await expect(orbs).toHaveCount(3)
          for (const orb of await orbs.all()) {
            await expect(orb).toBeVisible()
            await expect(orb).toHaveCSS('animation-name', 'none')
          }
          await expect(page.locator('.desk-sidebar svg[data-brand="fincopilot-tht"][data-variant="compact"]')).toBeVisible()
          await expectReadable(page.locator('.desk-crumb-name, .desk-online, .desk-sidebar :is(.desk-brand, .desk-profile-copy, .desk-new-chat, .desk-nav-label, .desk-nav-item, .desk-history-note)'))
        }
        if (width === 360) {
          await expectReadable(page.locator('.desk-bottom-nav a'))
        }
        if (route.name === 'home') {
          await expectReadable(page.locator('.desk-search input, .desk-quick-check input'), '::placeholder')
        }
        if (route.name === 'radar-personal') {
          const chart = page.locator('.radar-personal-feed .financial-chart-panel')
          await expectReadable(chart.locator('h3, section p, section strong, section span.tabular-nums, footer strong, footer p, footer a'))
        }
        if (route.name === 'radar-alerts') {
          await expectReadable(page.locator('.radar-alert-row').first().locator('h2 a, .radar-alert-category, .is-verified, .radar-alert-guidance, .radar-alert-detail'))
          await expectReadable(page.locator('.radar-v2-alerts').locator('h2, h3 a, .radar-context-kicker, .radar-verification'))
        }
        if (route.name === 'profile') {
          const activity = page.getByRole('complementary', { name: 'Hoạt động gần đây' }).locator(':scope > div')
          const cardBorder = await activity.evaluate(element => getComputedStyle(element).borderTopColor)
          await expect(page.getByRole('region', { name: 'Sổ vay & Mục tiêu' })).toHaveCSS('border-top-color', cardBorder)
          await expectReadable(page.locator('.profile-kpis :is(dt, dd, button)'))
        }
        if (route.name === 'forensic') {
          await expectReadable(page.locator('.forensic-welcome-title :is(h1, p), .forensic-welcome-examples summary, .forensic-welcome-footer > *'))
        }
        if (route.name === 'survey') {
          await expectReadable(page.locator('.desk-workspace-content h1'))
        }
        if (width === 1280 && index < 2) {
          await page.evaluate(() => document.fonts.ready.then(() => undefined))
          await page.screenshot({ path: resolve(screenshotDirectory, `${route.name}-${theme}.png`) })
          if (route.name === 'radar-personal' || route.name === 'radar-alerts') {
            const detail = page.locator(route.name === 'radar-personal' ? '.radar-personal-feed .financial-chart-panel' : '.radar-alert-row.is-lead')
            await detail.evaluate(element => element.scrollIntoView({ block: 'start', behavior: 'instant' }))
            if (route.name === 'radar-alerts') await detail.locator('img').evaluate((image: HTMLImageElement) => image.decode())
            await page.screenshot({ path: resolve(screenshotDirectory, `${route.name}-detail-${theme}.png`) })
            await page.locator('.desk-feed').evaluate(element => { element.scrollTop = 0 })
          }
          if (route.name === 'profile') {
            const scroller = page.locator('.desk-workspace-content')
            await scroller.evaluate(element => { element.scrollTop = element.scrollHeight })
            await page.screenshot({ path: resolve(screenshotDirectory, `profile-lower-${theme}.png`) })
            await scroller.evaluate(element => { element.scrollTop = 0 })
          }
        }
      }
      if (route.name === 'home' && width === 1280) {
        await toggle.evaluate((button: HTMLButtonElement) => { button.click(); button.click() })
        await expect(toggle).toHaveAttribute('aria-pressed', 'false')
        await expect(root).toHaveAttribute('data-theme', 'light')
        await expect(root).toHaveCSS('color-scheme', 'light')
        await expect(root).not.toHaveAttribute('data-theme-switching')
      }
      expect(errors).toEqual([])
    })
  }
}

test('the ambient orbs move only when motion is enabled and are hidden in print', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.goto('/')
  const orbs = await page.locator('.desk-backdrop .desk-orb').all()
  for (const [index, name] of ['desk-orb-a', 'desk-orb-b', 'desk-orb-c'].entries()) {
    const orb = orbs[index]
    await expect(orb).toHaveCSS('animation-name', name)
    const [start, middle] = await orb.evaluate(element => {
      const [animation] = element.getAnimations()
      animation.pause()
      animation.currentTime = 0
      const start = getComputedStyle(element).transform
      animation.currentTime = 9000
      return [start, getComputedStyle(element).transform]
    })
    expect(middle).not.toBe(start)
  }
  const root = page.locator('html')
  await root.evaluate(element => element.setAttribute('data-motion', 'off'))
  for (const orb of orbs) await expect(orb).toHaveCSS('animation-name', 'none')
  await root.evaluate(element => element.removeAttribute('data-motion'))
  await expect(orbs[0]).toHaveCSS('animation-name', 'desk-orb-a')
  await page.locator('body').evaluate(element => element.classList.add('no-motion'))
  for (const orb of orbs) await expect(orb).toHaveCSS('animation-name', 'none')
  await page.emulateMedia({ media: 'print' })
  await expect(page.locator('.desk-backdrop')).toBeHidden()
})

test('manual comparison displays the returned Actual/365 yield without compounding it again', async ({ page }) => {
  await page.route('**/api/v1/calculator/manual-compare', async route => {
    const { offers }: ManualCompareRequest = route.request().postDataJSON()
    const result: ManualCompareResponse = {
      sessionId: '11111111-1111-4111-8111-000000000365',
      offers: offers.map(({ label, principalVnd, annualRatePct, termMonths, interestBasis = 'MONTHLY_12', disbursementDate }) => {
        const calcMethod = 'REDUCING_BALANCE'
        const loan = amortizeLoan(principalVnd, annualRatePct, termMonths, calcMethod, { interestBasis, disbursementDate })
        return {
          ...loan, label, calcMethod, interestBasis, principalNetVnd: principalVnd, upfrontFeeVnd: '0', monthlyFeeVnd: '0',
          effectiveAprPct: effectiveLoanApr(principalVnd, loan.schedule),
        }
      }),
    }
    await route.fulfill({ json: result })
  })
  await page.goto('/survey?mode=manual')
  await page.getByLabel('Gói A · Cơ sở tính lãi', { exact: true }).selectOption({ label: 'Theo ngày thực tế / 365' })
  const response = page.waitForResponse(response => response.url().endsWith('/calculator/manual-compare'))
  await page.getByRole('button', { name: 'Tính và xem phương án' }).click()
  const { offers }: ManualCompareResponse = await (await response).json()
  expect(offers[0].interestBasis).toBe('ACTUAL_365')
  const rate = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2 }).format(offers[0].effectiveAprPct as `${number}`)
  const chart = page.locator('.financial-chart-panel').filter({ has: page.getByRole('heading', { name: 'Lãi suất nhập và chi phí thực tế (EAR)' }) })
  await expect(chart.getByText(`Lãi quy đổi Actual/365 ${rate}%`, { exact: true })).toBeVisible()
  await expect(chart.getByText(/APR .* · EAR hiệu dụng/)).toHaveCount(1)
})

test('profile starts collapsed and autofill opens the same draft for review', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.route('**/api/v1/profile/parse-natural', route => route.fulfill({ json: {
    source: 'DETERMINISTIC',
    values: { monthlyIncomeVnd: '18000000', monthlyExpenseVnd: '8000000', existingDebtPaymentVnd: '2000000', liquidSavingsVnd: null },
  } }))
  await page.goto('/profile')
  const finance = page.getByRole('tabpanel', { name: 'Tài chính của tôi' })
  await expect(page.getByRole('link', { name: 'Lập kế hoạch mới' })).toHaveAttribute('href', '/survey')
  const editor = page.locator('#profile-number-editor')
  const edit = page.getByRole('button', { name: 'Chỉnh sửa thông số' })
  await expect(edit).toHaveAttribute('aria-expanded', 'false')
  await expect(editor).toBeHidden()
  await edit.click()
  await expect(editor).toBeVisible()
  await edit.click()
  await expect(editor).toBeHidden()

  const autofill = finance.getByRole('form', { name: 'Cập nhật hồ sơ bằng một câu' })
  const activity = finance.getByRole('heading', { name: 'Hoạt động gần đây' })
  expect(await activity.evaluate((element, form) => Boolean(element.compareDocumentPosition(form) & Node.DOCUMENT_POSITION_FOLLOWING),
    await autofill.elementHandle())).toBe(true)
  await autofill.getByRole('textbox').fill('Lương 18 triệu, sinh hoạt 8 triệu, trả góp 2 triệu')
  await autofill.getByRole('button', { name: 'Tự điền vào hồ sơ' }).click()
  await expect(editor).toBeInViewport()
  await expect(editor.getByLabel('Thu nhập hằng tháng (thực nhận) (VNĐ)', { exact: true })).toHaveValue('18 000 000')
  await expect(editor.getByRole('button', { name: 'Lưu hồ sơ tài chính' })).toBeVisible()
  await finance.getByRole('button', { name: 'Quản lý trí nhớ & cảnh báo' }).click()
  await expect(page.getByRole('tab', { name: 'Trí nhớ & Riêng tư' })).toHaveAttribute('aria-selected', 'true')
  await page.getByRole('tab', { name: 'Tài chính của tôi' }).click()
  await expect(editor.getByLabel('Thu nhập hằng tháng (thực nhận) (VNĐ)', { exact: true })).toHaveValue('18 000 000')
})
