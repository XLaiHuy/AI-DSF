import { expect, test, type Page } from '@playwright/test'

test.beforeEach(async ({ page, baseURL }) => {
  if (!baseURL) throw new Error('Missing Playwright base URL.')
  await page.context().addCookies([{ name: 'fincopilot_e2e_mode', value: 'phase-two', url: baseURL }])
  expect((await page.request.post('/api/v1/auth/session/guest')).ok()).toBe(true)
  await page.emulateMedia({ reducedMotion: 'reduce' })
})

async function submitAndCheck(page: Page, endpoint: string, buttonName: string, minimumCount?: number) {
  const reply = page.waitForResponse(response => response.url().endsWith(endpoint) && response.request().method() === 'POST')
  await page.getByRole('button', { name: buttonName, exact: true }).click()
  const response = await reply
  expect(response.ok()).toBe(true)
  const body = await response.json() as { offers: unknown[] }
  const status = page.getByRole('status').filter({ hasText: 'Đã tính xong' })
  await expect(status).toContainText(body.offers.length > 0 ? body.offers.length + ' phương án' : 'chưa có phương án phù hợp')
  await expect(status).toBeFocused()
  await expect(status).toBeInViewport()
  if (minimumCount != null) expect(body.offers.length).toBeGreaterThanOrEqual(minimumCount)
  const targetId = endpoint === '/survey/refinance' ? 'refinance-results' : 'survey-results'
  const jump = page.getByRole('link', { name: body.offers.length > 0 ? 'Xem kết quả chi tiết' : 'Xem lý do' })
  await page.keyboard.press('Tab')
  await expect(jump).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(new RegExp('#' + targetId + '$'))
  await expect(page.locator('#' + targetId)).toBeInViewport()
  await expect(page.locator('#' + targetId)).toBeFocused()
  await page.getByRole('link', { name: 'Sửa thông tin' }).click()
  await expect(page).toHaveURL(new RegExp('#(?:refinance|survey)-form$'))
  await expect(page.locator(endpoint === '/survey/refinance' ? '#refinance-form' : '#survey-form')).toBeFocused()
}

test('bốn chế độ Survey thông báo kết quả và cho phép đi tới kết quả rồi sửa form ở 390 px', async ({ page }) => {
  test.setTimeout(120_000)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/survey')
  await page.getByLabel('Số tiền cần vay (VNĐ)').fill('100000000')
  await submitAndCheck(page, '/survey/loan', 'Tính và xem phương án')

  await page.getByRole('tab', { name: 'Tích lũy & Mục tiêu' }).click()
  await page.getByRole('button', { name: 'Đầu tư / tích lũy' }).click()
  await page.getByLabel('Vốn ban đầu (VNĐ)').fill('50000000')
  await submitAndCheck(page, '/survey/investment', 'Tính và xem phương án')

  await page.getByRole('tab', { name: 'Vay & Đảo nợ' }).click()
  await page.getByRole('button', { name: 'Tự nhập so sánh' }).click()
  await submitAndCheck(page, '/calculator/manual-compare', 'Tính và xem phương án', 2)

  await page.getByRole('button', { name: 'Đổi khoản vay / Đảo nợ' }).click()
  await page.getByLabel('Số tiền gốc còn nợ (VNĐ)').fill('60000000')
  await page.getByLabel('Kỳ hạn còn lại (tháng)').fill('24')
  await page.getByLabel('Lãi suất hiện tại (%/năm)').fill('19')
  await submitAndCheck(page, '/survey/refinance', 'So sánh khoản vay')
})

test('màn 320 px vẫn thấy phản hồi sau khi tính khoản vay và không tràn ngang', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 844 })
  await page.goto('/survey')
  await page.getByLabel('Số tiền cần vay (VNĐ)').fill('100000000')
  await submitAndCheck(page, '/survey/loan', 'Tính và xem phương án')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})
