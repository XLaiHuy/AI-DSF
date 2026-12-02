import { expect, test } from '@playwright/test'
import { liveApiCookie } from './live-api'

test('reviews quoted terms and hands them off to comparison at 320px and 360px', async ({ page, context, request, baseURL }) => {
  test.setTimeout(60_000)
  await context.addCookies([liveApiCookie(baseURL)])
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  const audit = await context.request.post('/api/v1/forensic/audit', { data: {
    claimedEntityName: 'Home Credit',
    rawText: 'Bên cho vay: Home Credit\nKhoản vay 50 000 000 đồng. Kỳ hạn 24 tháng. Lãi phẳng 3%/tháng.\nPhí trả nợ trước hạn: 2% dư nợ gốc.\nLãi suất quá hạn: 155% lãi suất trong hạn.\nNgười vay: Nguyễn Văn Sinh, ngày giải ngân: 31/01/2024',
  } })
  expect(audit.ok()).toBe(true)
  const { auditId } = await audit.json()
  const path = '/api/v1/forensic/audits/' + auditId
  const report = await context.request.get(path)
  expect(await report.json()).not.toHaveProperty('extractedContractTerms')
  const xray = await context.request.get(path + '/contract-xray')
  expect((await xray.json()).terms.disbursementDate).toEqual({ value: '2024-01-31', evidenceQuote: 'ngày giải ngân: 31/01/2024' })
  const outsiderMode = liveApiCookie(baseURL)
  for (const privatePath of [path + '/contract-xray', '/api/v1/calculator/manual-from-audit/' + auditId]) {
    expect((await request.get(privatePath, { headers: { cookie: `${outsiderMode.name}=${outsiderMode.value}` } })).status()).toBe(404)
  }
  const fee = await context.request.get('/api/v1/survey/refinance/from-audit/' + auditId)
  expect(await fee.json()).toMatchObject({ earlySettlementFeePct: '2',
    missingFields: expect.arrayContaining(['remainingPrincipalVnd', 'remainingTermMonths']) })
  for (const width of [320, 360]) {
    await page.setViewportSize({ width, height: 844 })
    await page.goto('/forensic/' + auditId)
    await page.locator('details.forensic-report-scope > summary').click()
    await page.getByText('Soi kỹ điều khoản hợp đồng', { exact: true }).click()
    await expect(page.getByRole('button', { name: 'Đang xem trước khi ký' })).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByText('Lãi trên gốc quá hạn cần đối chiếu')).toBeVisible()
    await page.getByText('Căn cứ pháp lý theo loại bên cho vay', { exact: true }).click()
    await expect(page.getByRole('link', { name: '43/2016/TT-NHNN', exact: true })).toBeVisible()
    await expect(page.getByRole('link', { name: '91/2015/QH13', exact: true })).toHaveCount(0)
    await page.getByRole('button', { name: 'Sao chép danh sách' }).click()
    await expect(page.getByText('Đã sao chép danh sách kiểm tra.')).toBeVisible()
    expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('biểu phí trả trước hạn')
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    if (width === 320) {
      await page.getByRole('link', { name: 'Tự nhập so sánh điều khoản' }).click()
      await expect(page.getByLabel('Home Credit · Số tiền (VNĐ)')).toHaveValue('50 000 000')
      await expect(page.getByText('Chưa thấy trong hợp đồng — vui lòng tự kiểm tra')).toBeVisible()
      await expect(page.getByLabel('Home Credit · Phí tất toán (% dư nợ)')).toHaveValue('2')
      await page.getByRole('button', { name: 'Tính và xem phương án' }).click()
      await expect(page.getByRole('heading', { name: 'So sánh số liệu bạn nhập' })).toBeVisible()
    } else {
      await page.getByRole('button', { name: 'Hợp đồng đang vay' }).click()
      await expect(page.getByRole('link', { name: 'Đăng nhập để thêm vào Sổ vay' })).toBeVisible()
      await page.getByRole('link', { name: 'Kiểm tra phương án đổi khoản vay' }).click()
      await expect(page.getByText('Chưa thấy trong hợp đồng — vui lòng tự kiểm tra')).toBeVisible()
      await expect(page.getByLabel('Số tiền gốc còn nợ (VNĐ)')).toHaveValue('')
      await expect(page.getByLabel(/Phí.*tất toán.*%/iu)).toHaveValue('2')
    }
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  }
  let savedLoan: unknown
  await page.route('**/api/v1/auth/session', route => route.fulfill({ json: {
    kind: 'user', user: { id: '15111111-1111-4111-8111-111111111111', email: 'loan@example.test',
      displayName: 'Người theo dõi khoản vay', authProvider: 'EMAIL', role: 'USER' }, oauthProviders: { google: false },
  } }))
  await page.route('**/api/v1/profile/loans', route => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { loans: [], loanMonthlyDebtVnd: '0', otherMonthlyDebtVnd: '0', totalMonthlyDebtVnd: '0' } })
    const input = route.request().postDataJSON()
    savedLoan = input
    return route.fulfill({ json: { ...input, id: '23222222-2222-4222-8222-222222222222',
      createdAt: '2026-11-28T08:00:00.000Z', updatedAt: '2026-11-28T08:00:00.000Z' } })
  })
  await page.goto('/forensic/' + auditId)
  await page.locator('details.forensic-report-scope > summary').click()
  await page.getByText('Soi kỹ điều khoản hợp đồng', { exact: true }).click()
  await page.getByRole('button', { name: 'Hợp đồng đang vay' }).click()
  await page.getByRole('link', { name: 'Thêm vào Sổ vay', exact: true }).click()
  await expect(page.getByLabel('Tên khoản vay / ngân hàng')).toHaveValue('Home Credit')
  await expect(page.getByLabel('Dư nợ còn lại (VNĐ)')).toHaveValue('')
  await page.getByLabel('Dư nợ còn lại (VNĐ)').fill('32000000')
  await page.getByLabel('Lãi suất (%/năm)', { exact: true }).fill('36')
  await page.getByLabel('Số tháng còn lại').fill('18')
  await page.getByRole('button', { name: 'Lưu khoản vay' }).click()
  await expect(page.getByText('Đã lưu khoản vay.')).toBeVisible()
  expect(savedLoan).toMatchObject({ sourceAuditId: auditId, remainingPrincipalVnd: '32000000', remainingTermMonths: 18,
    earlySettlementFeePct: '2', calcMethod: 'FLAT_RATE' })
})

test('calculates an AUTO savings-and-loan plan on mobile and saves the calculated goal', async ({ page, context, baseURL }) => {
  await context.addCookies([liveApiCookie(baseURL)])
  const userId = '15111111-1111-4111-8111-111111111111'
  await page.route('**/api/v1/auth/session', route => route.fulfill({ json: {
    kind: 'user', user: { id: userId, email: 'goal@example.test', displayName: 'Người lập kế hoạch', authProvider: 'EMAIL', role: 'USER' },
    oauthProviders: { google: false },
  } }))
  let saved: unknown
  await page.route('**/api/v1/profile/goals', route => {
    const input = route.request().postDataJSON()
    saved = input
    return route.fulfill({ json: { ...input, id: '23222222-2222-4222-8222-222222222222',
      createdAt: '2026-11-28T08:00:00.000Z', updatedAt: '2026-11-28T08:00:00.000Z' } })
  })
  for (const width of [320, 360]) {
    await page.setViewportSize({ width, height: 844 })
    await page.goto('/survey?mode=goal')
    await expect(page.getByRole('button', { name: 'Lập kế hoạch mục tiêu' })).toHaveAttribute('aria-pressed', 'true')
    await page.getByLabel('Loại mục tiêu').selectOption('AUTO')
    await expect(page.getByLabel('Chi phí lúc mua (% giá sau trượt giá)')).toHaveValue('11')
    await page.getByLabel('Giá mục tiêu hôm nay (VNĐ)').fill('700000000')
    await page.getByLabel('Đã tích lũy (VNĐ)').fill('240000000')
    await page.getByLabel('Thời gian tích lũy (tháng)').fill('12')
    await page.getByLabel('Vay phần còn thiếu sau khi tích lũy').check()
    await expect(page.getByLabel('Tỷ lệ vay tối đa (% giá tài sản)')).toHaveValue('75')
    await page.getByLabel('Thu nhập hằng tháng (VNĐ)', { exact: true }).fill('45000000')
    await page.getByLabel('Chi phí sinh hoạt hằng tháng (VNĐ)', { exact: true }).fill('10000000')
    await page.getByRole('button', { name: 'Tính kế hoạch' }).click()
    await expect(page.getByText('Tỷ lệ vay 76.71% · Vượt giới hạn')).toBeVisible()
    await expect(page.getByText('Góp thêm mỗi tháng', { exact: true })).toBeVisible()
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    if (width === 360) {
      await page.getByRole('button', { name: 'Lưu vào Sổ Mục tiêu' }).click()
      await expect(page.getByText('Đã lưu vào Sổ Mục tiêu.')).toBeVisible()
      expect(saved).toMatchObject({ goalType: 'AUTO', targetAmountVnd: '700000000', targetMonths: 12, maxLoanSharePct: '75' })
    }
  }
})
