import { expect, test } from '@playwright/test'

const userId = '11111111-1111-4111-8111-111111111111'
const loanId = '22222222-2222-4222-8222-222222222222'

test('shows the loan portfolio and personal summary at 320px and 360px', async ({ page }) => {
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
  for (const width of [320, 360]) {
    await page.setViewportSize({ width, height: 844 })
    await page.goto('/profile')
    const income = page.getByRole('tab', { name: 'Hồ sơ thu chi' })
    await expect(income).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByLabel('Thu nhập thực nhận mỗi tháng (VNĐ)')).toBeVisible()
    await expect(page.getByLabel('Chi tiêu cố định mỗi tháng (VNĐ)')).toBeVisible()
    await expect(page.getByLabel('Trả nợ hằng tháng (VNĐ)')).toBeVisible()
    await expect(page.getByLabel('Khoản tiết kiệm / dự phòng hiện có (VNĐ)')).toBeVisible()
    await income.focus()
    await page.keyboard.press('ArrowRight')
    await expect(page.getByRole('tab', { name: 'Sổ vay & Trả nợ' })).toBeFocused()
    await expect(page.getByRole('heading', { name: 'Vay mua nhà', exact: true })).toBeVisible()
    await expect(page.getByLabel('Tên khoản vay / ngân hàng')).toBeVisible()
    await expect(page.getByLabel('Phí trả trước tối thiểu (VNĐ)')).toBeHidden()
    await page.getByText('Điều khoản và phí', { exact: true }).click()
    await expect(page.getByLabel('Phí trả trước tối thiểu (VNĐ)')).toBeVisible()
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)

    await page.goto('/')
    const strip = page.getByRole('complementary', { name: 'Tóm tắt tài chính của bạn' })
    await expect(strip).toBeVisible()
    await expect(strip.getByText('Vay mua nhà sắp hết ưu đãi.', { exact: false })).toBeVisible()
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  }
  for (const target of ['/?tab=alerts', '/?feed=saved', '/?feed=history']) {
    await page.goto(target)
    await expect(page.getByRole('complementary', { name: 'Tóm tắt tài chính của bạn' })).toHaveCount(0)
  }
})
