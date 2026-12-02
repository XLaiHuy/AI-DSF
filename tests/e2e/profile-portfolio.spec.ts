import { expect, test } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { ForensicAuditListResponseSchema, ForensicAuditResponseSchema, UserLoanAccountSchema } from '../../packages/shared-types/src'
import { liveApiCookie } from './live-api'

const userId = '11111111-1111-4111-8111-111111111111'
const loanId = '22222222-2222-4222-8222-222222222222'

test('the seeded judge can open both audits, read the portfolio and import the annual quote', async ({ page, context, baseURL }) => {
  await context.addCookies([liveApiCookie(baseURL)])
  const login = await page.request.post('/api/v1/auth/login', { data: {
    email: process.env.DEMO_JUDGE_EMAIL ?? 'demo@fincopilot.vn',
    password: process.env.DEMO_JUDGE_PASSWORD ?? 'Demo@FinCopilot2026!',
  } })
  expect(login.ok()).toBe(true)
  const loans = await page.request.get('/api/v1/profile/loans')
  expect(loans.ok()).toBe(true)
  expect(UserLoanAccountSchema.array().parse((await loans.json()).loans)).toContainEqual(expect.objectContaining({
    label: 'Vay tiêu dùng tín chấp (Mẫu demo)', calcMethod: 'REDUCING_BALANCE', remainingPrincipalVnd: '120000000',
  }))
  const history = await page.request.get('/api/v1/forensic/audits')
  expect(history.ok()).toBe(true)
  const { audits } = ForensicAuditListResponseSchema.parse(await history.json())
  const samples = [92, 78].map(score => audits.find(audit => audit.riskScore === score && audit.claimedEntityName === 'Công ty Tài chính ABC'))
  expect(samples.every(Boolean)).toBe(true)
  for (const sample of samples) {
    const id = sample!.auditId
    const report = await page.request.get(`/api/v1/forensic/audits/${id}`)
    expect(report.ok()).toBe(true)
    const audit = ForensicAuditResponseSchema.parse(await report.json())
    expect(audit.findings.length).toBeGreaterThan(0)
    await page.goto(`/forensic/${id}`)
    await expect(page.getByRole('link', { name: 'Xuất báo cáo JSON' })).toBeVisible()
    if (audit.riskScore === 92) expect(audit.qrPayloads[0]?.qrScheme).toBe('VIETQR_NAPAS')
    else {
      expect(audit.mathBreakdown?.effectiveAprPct).toBe('40.2398')
      await page.locator('details.forensic-report-scope > summary').click()
      await page.getByText('Soi kỹ điều khoản hợp đồng', { exact: true }).click()
      await expect(page.getByText('Câu hỏi cần làm rõ trước khi ký')).toBeVisible()
      await page.getByRole('link', { name: 'So sánh hợp đồng này với ngân hàng' }).click()
      await expect(page).toHaveURL(/\/survey\?mode=refinance/)
      await expect(page.getByLabel('Số tiền gốc còn nợ (VNĐ)')).toHaveValue('50 000 000')
      await expect(page.getByLabel('Lãi suất hiện tại (%/năm)')).toHaveValue('10.8')
    }
  }
})

test('dropping memory refreshes the Home digest during client-side navigation', async ({ page }) => {
  let enabled = true
  await page.addInitScript(ownerId => localStorage.setItem('fincopilot.radar.interests',
    JSON.stringify({ ownerId, enabled: true, includeMemory: true })), userId)
  await page.route('**/api/v1/auth/session', route => route.fulfill({ json: {
    kind: 'user', user: { id: userId, email: 'memory@example.test', displayName: 'Hồ sơ thử', authProvider: 'EMAIL', role: 'USER' },
    oauthProviders: { google: false },
  } }))
  await page.route('**/api/v1/profile/memories', route => route.fulfill({ json: { enabled, items: [] } }))
  await page.route('**/api/v1/profile/memories/settings', route => {
    enabled = route.request().postDataJSON().enabled
    return route.fulfill({ json: { enabled } })
  })
  await page.route('**/api/v1/radar/spotlight**', route => {
    const consented = new URL(route.request().url()).searchParams.has('includeMemory') && enabled
    return route.fulfill({ json: {
      mode: consented ? 'PERSONALIZED' : 'HOT_TREND', generatedAt: '2026-11-30T03:00:00Z',
      lead: consented ? 'Tin ưu tiên theo trí nhớ.' : 'Tin công khai trong ngày.',
      personalSummary: consented ? 'Trả nợ mỗi tháng 612.000 ₫' : null, synthesis: [], items: [],
    } })
  })
  await page.goto('/')
  const digest = page.getByRole('complementary', { name: 'FinCopilot tổng hợp hôm nay' })
  await expect(digest.getByText('Tin ưu tiên theo trí nhớ.')).toBeVisible()
  await digest.getByRole('link', { name: 'Tài chính của tôi' }).click()
  await page.getByRole('tab', { name: 'Trí nhớ & Riêng tư' }).click()
  await page.locator('summary').filter({ hasText: 'Trí nhớ & Riêng tư' }).click()
  const consent = page.getByRole('checkbox', { name: /Cho phép FinCopilot ghi nhớ/ })
  await consent.click()
  await expect(consent).not.toBeChecked()
  await page.getByRole('link', { name: 'FinCopilot', exact: true }).click()
  await expect(digest.getByText('Tin công khai trong ngày.')).toBeVisible()
  await expect(digest.getByText('Tin ưu tiên theo trí nhớ.')).toHaveCount(0)
})

test('shows the loan portfolio and personal summary at 320px, 360px and 1280px', async ({ page }) => {
  await page.addInitScript(ownerId => localStorage.setItem('fincopilot.radar.interests',
    JSON.stringify({ ownerId, enabled: true, includeLoans: true })), userId)
  await page.route('**/api/v1/auth/session', route => route.fulfill({ json: {
    kind: 'user', user: { id: userId, email: 'portfolio@example.test', displayName: 'Hồ sơ thử', authProvider: 'EMAIL', role: 'USER' },
    oauthProviders: { google: false },
  } }))
  await page.route('**/api/v1/profile/loans', route => route.fulfill({ json: {
    loans: [{ id: loanId, label: 'Vay mua nhà', institutionName: 'BIDV', loanCategory: 'SECURED_LOAN', remainingPrincipalVnd: '1200000',
      remainingTermMonths: 2, annualRatePct: '12', rateType: 'FIXED', calcMethod: 'DECLINING_PRINCIPAL', interestBasis: 'MONTHLY_12',
      createdAt: '2026-11-28T08:00:00.000Z', updatedAt: '2026-11-28T08:00:00.000Z' }],
    loanMonthlyDebtVnd: '612000', otherMonthlyDebtVnd: '0', totalMonthlyDebtVnd: '612000',
  } }))
  await page.route('**/api/v1/profile/proactive-alerts', route => route.fulfill({ json: {
    enabled: true, requiresLogin: false, items: [{
      key: 'promo:' + loanId + ':2026-11-28', kind: 'PROMO_ENDING', summary: 'Vay mua nhà sắp hết ưu đãi.', monthlyDeltaVnd: '200000',
    }],
  } }))
  await page.route('**/api/v1/radar/spotlight**', route => {
    const consented = new URL(route.request().url()).searchParams.has('includeLoans')
    return route.fulfill({ json: {
      mode: consented ? 'PERSONALIZED' : 'HOT_TREND', generatedAt: '2026-11-30T03:00:00Z', lead: 'Tin tài chính đáng chú ý.',
      synthesis: [], items: [], personalSummary: consented ? 'Trả nợ mỗi tháng 612.000 ₫ · Khoản trả có thể đổi 200.000 ₫/tháng' : null,
    } })
  })
  for (const width of [320, 360, 1280]) {
    await page.setViewportSize({ width, height: 844 })
    await page.goto('/profile')
    const income = page.getByRole('tab', { name: 'Tài chính của tôi' })
    await expect(income).toHaveAttribute('aria-selected', 'true')
    const finance = page.getByRole('tabpanel', { name: 'Tài chính của tôi' })
    await expect(finance).toHaveAttribute('id', (await income.getAttribute('aria-controls'))!)
    await expect(page.locator('#profile-number-editor')).toBeHidden()
    await page.getByRole('button', { name: 'Chỉnh sửa thông số' }).click()
    await expect(page.getByLabel('Thu nhập hằng tháng (thực nhận) (VNĐ)', { exact: true })).toBeVisible()
    await expect(page.getByLabel('Chi phí sinh hoạt hằng tháng (VNĐ)', { exact: true })).toBeVisible()
    await expect(page.getByLabel('Trả nợ hằng tháng (VNĐ)')).toBeVisible()
    await expect(page.getByLabel('Khoản tiết kiệm / dự phòng hiện có (VNĐ)')).toBeVisible()
    await income.focus()
    await page.keyboard.press('ArrowRight')
    await expect(page.getByRole('tab', { name: 'Trí nhớ & Riêng tư' })).toBeFocused()
    await page.keyboard.press('ArrowLeft')
    await expect(income).toBeFocused()
    await expect(page.getByRole('complementary', { name: 'Hoạt động gần đây' })).toBeVisible()
    await expect(finance.getByRole('heading', { name: 'Dự phóng Dư nợ & Tích lũy 12 tháng tới' })).toBeVisible()
    await expect(finance.getByText(/Nhập thu nhập, chi phí và thêm một khoản vay/)).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Vay mua nhà', exact: true })).toBeVisible()
    await expect(page.getByLabel('Tên khoản vay / ngân hàng')).toBeVisible()
    await expect(page.getByLabel('Phí trả trước tối thiểu (VNĐ)')).toBeHidden()
    await page.getByText('Điều khoản và phí', { exact: true }).click()
    await expect(page.getByLabel('Phí trả trước tối thiểu (VNĐ)')).toBeVisible()
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)

    await page.goto('/')
    const strip = page.getByRole('complementary', { name: 'FinCopilot tổng hợp hôm nay' })
    await expect(strip).toBeVisible()
    await expect(strip.getByText(/612\.000 ₫/)).toBeVisible()
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  }
  for (const target of ['/?tab=alerts', '/?feed=saved', '/?feed=history']) {
    await page.goto(target)
    await expect(page.getByRole('complementary', { name: 'FinCopilot tổng hợp hôm nay' })).toHaveCount(0)
  }
})

test('Projects saved loans and goals and reads the projection with arrow keys', async ({ page, context, baseURL }, info) => {
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
  await context.addCookies([liveApiCookie(baseURL)])
  const api = context.request
  expect((await api.post('/api/v1/auth/register', {
    data: { email: randomUUID() + '@example.test', password: 'profile-projection-fixture' },
  })).ok()).toBe(true)
  expect((await api.put('/api/v1/profile', {
    data: { monthlyIncomeVnd: '18000000', monthlyExpenseVnd: '8000000', existingDebtPaymentVnd: '2000000', liquidSavingsVnd: '12000000' },
  })).ok()).toBe(true)
  expect((await api.post('/api/v1/profile/loans', {
    data: { label: 'Khoản vay kiểm thử', loanCategory: 'UNSECURED_LOAN', remainingPrincipalVnd: '12000000',
      remainingTermMonths: 12, annualRatePct: '12', rateType: 'FIXED', calcMethod: 'DECLINING_PRINCIPAL', interestBasis: 'MONTHLY_12' },
  })).ok()).toBe(true)
  expect((await api.post('/api/v1/profile/goals', {
    data: { title: 'Quỹ dự phòng', goalType: 'EMERGENCY', targetAmountVnd: '6000000', currentSavedVnd: '3000000',
      monthlyContributionVnd: '250000', targetMonths: 12, expectedReturnPct: '0' },
  })).ok()).toBe(true)
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/profile')
  const plot = page.getByRole('group', { name: 'Dự phóng Dư nợ & Tích lũy 12 tháng tới' })
  await expect(plot).toBeVisible()
  await plot.hover({ position: { x: 40, y: 60 } })
  await expect(plot.locator('.financial-svg-tooltip').getByText('Hiện tại', { exact: true })).toBeVisible()
  await plot.press('Home')
  await expect(plot.getByText(/Dư nợ 12\.000\.000/)).toBeVisible()
  await expect(plot.getByText(/Tích lũy 3\.000\.000/)).toBeVisible()
  await plot.press('ArrowRight')
  await expect(plot.getByText(/Dư nợ 11\.000\.000/)).toBeVisible()
  await expect(plot.getByText(/Tích lũy 3\.250\.000/)).toBeVisible()
  await plot.press('End')
  await expect(plot.getByText(/Tích lũy 6\.000\.000/)).toBeVisible()
  const horizons = page.getByRole('group', { name: 'Kỳ dự phóng' })
  await expect(horizons.getByRole('button', { name: '1N' })).toHaveAttribute('aria-pressed', 'true')
  await horizons.getByRole('button', { name: '6T' }).click()
  const sixMonth = page.getByRole('group', { name: 'Dự phóng Dư nợ & Tích lũy 6 tháng tới' })
  await sixMonth.press('End')
  await expect(sixMonth.getByText(/Dư nợ 6\.000\.000/)).toBeVisible()
  await expect(sixMonth.getByText(/Tích lũy 4\.500\.000/)).toBeVisible()
  await horizons.getByRole('button', { name: '2N' }).click()
  const twoYear = page.getByRole('group', { name: 'Dự phóng Dư nợ & Tích lũy 24 tháng tới' })
  await twoYear.press('End')
  await expect(twoYear.getByText('Tháng 24')).toBeVisible()
  await expect(twoYear.getByText(/Tích lũy 6\.000\.000/)).toBeVisible()
  await horizons.getByRole('button', { name: '1N' }).click()
  await page.locator('.desk-workspace-content').evaluate(element => { element.scrollTop = 0 })
  await page.screenshot({ path: resolve('test-results/v6-fix-verify/profile-populated-light.png') })
  await page.getByRole('button', { name: 'Chuyển sang giao diện tối', exact: true }).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await page.screenshot({ path: info.outputPath('profile-projection-obsidian.png') })
  await page.screenshot({ path: resolve('test-results/v6-fix-verify/profile-populated-dark.png') })
})
