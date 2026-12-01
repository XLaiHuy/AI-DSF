import { expect, test } from '@playwright/test'
import { liveApiCookie } from './live-api'

for (const width of [1280, 390, 360, 320]) {
  test('Đối chiếu hợp đồng lãi phẳng ở ' + width + 'px', async ({ page, context, baseURL }, info) => {
    await context.addCookies([liveApiCookie(baseURL)])
    await page.setViewportSize({ width, height: width === 1280 ? 800 : 844 })
    await page.addInitScript(() => {
      const scrollIntoView = Element.prototype.scrollIntoView
      Element.prototype.scrollIntoView = function (options) {
        if (this.matches('.survey-results-column') && typeof options === 'object') {
          document.documentElement.dataset.refinanceScroll = options.behavior
        }
        scrollIntoView.call(this, options)
      }
    })
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
    const audit = await context.request.post('/api/v1/forensic/audit', {
      data: { rawText: 'Khoản vay 50 000 000 đồng. Kỳ hạn 24 tháng. Lãi phẳng 3%/tháng. Phí hồ sơ 1 000 000 đồng. Phí tất toán trước hạn 0% dư nợ gốc.' },
    })
    expect(audit.ok()).toBe(true)
    const { auditId, mathBreakdown } = await audit.json()
    expect(mathBreakdown).toMatchObject({ principalNominalVnd: '50000000', termMonths: 24 })
    await page.goto('/forensic/' + auditId)
    if (width < 901) {
      await expect(page.locator('.desk-bottom-nav [aria-current="page"]')).toHaveText('Trợ lý')
    }
    const cta = page.getByRole('link', { name: 'So sánh hợp đồng này với ngân hàng' })
    await expect(cta).toHaveAttribute('href', '/survey?mode=refinance&auditId=' + auditId + '&from=forensic')
    const report = page.waitForResponse((response) => response.url().endsWith('/survey/refinance') && response.request().method() === 'POST')
    await cta.click()
    const compared = await report
    expect(compared.ok()).toBe(true)
    const { sessionId, offers } = await compared.json()
    expect(offers).toHaveLength(3)
    expect(new Set(offers.map((item: { institutionName: string }) => item.institutionName)).size).toBe(3)
    await expect(page.getByRole('button', { name: 'Đổi khoản vay / Đảo nợ' })).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByRole('link', { name: 'Xem báo cáo nguồn' })).toHaveAttribute('href', '/forensic/' + auditId)
    await expect(page.getByLabel('Số tiền gốc còn nợ (VNĐ)')).toHaveValue('50 000 000')
    await expect(page.getByTestId('refinance-bank')).toHaveCount(3)
    const heading = page.getByRole('heading', { name: 'Điểm hòa vốn theo thời gian' })
    await expect(heading).toBeVisible()
    await expect(page.locator('.recharts-line-curve')).toHaveCount(2)
    await expect(page.getByText(/Hòa vốn sau \d+ tháng/)).toBeVisible()
    await expect(page.locator('html')).not.toHaveAttribute('data-refinance-scroll')
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await page.getByRole('region', { name: 'Đổi khoản vay / Đảo nợ' }).screenshot({
      path: info.outputPath('refinance-comparison.png'), style: '.desk-nav { visibility: hidden !important; }',
    })
    await page.goto('/survey?mode=refinance&sessionId=' + sessionId)
    await expect(page.getByTestId('refinance-bank')).toHaveCount(3)
    await expect(heading).toBeVisible()
    await expect(page.locator('html')).not.toHaveAttribute('data-refinance-scroll')
    if (width === 390) {
      await page.getByRole('button', { name: 'So sánh khoản vay', exact: true }).click()
      await expect(page.locator('html')).toHaveAttribute('data-refinance-scroll', 'smooth')
    }
    expect(errors).toEqual([])
  })
}

test('Khoản vay có đổi lãi yêu cầu nhập lãi hiện tại và thời gian ưu đãi còn lại', async ({ page }) => {
  const auditId = '33333333-3333-4333-8333-333333333333'
  await page.setViewportSize({ width: 360, height: 844 })
  await page.route(`**/survey/refinance/from-audit/${auditId}`, route => route.fulfill({ json: {
    sourceAuditId: auditId, claimedEntityName: 'Ngân hàng mẫu', referenceAprPct: '14', rateIsEstimate: true,
    requiresCurrentTerms: true, remainingPrincipalVnd: '30000000', remainingTermMonths: 12,
    currentAnnualRatePct: '6', currentCalcMethod: 'REDUCING_BALANCE', earlySettlementFeePct: '1',
    currentLaterRate: { afterMonths: 2, annualRatePct: '24' }, missingFields: ['remainingPrincipalVnd', 'remainingTermMonths'],
  } }))
  await page.goto('/survey?mode=refinance&auditId=' + auditId)
  await expect(page.getByText('Đã nạp hợp đồng từ Giám định')).toBeVisible()
  await expect(page.getByLabel('Lãi suất hiện tại (%/năm)')).toHaveValue('')
  await expect(page.getByText(/hợp đồng ghi.*24%/i)).toBeVisible()
  await expect(page.getByText(/mức phí.*đang áp dụng/i)).toHaveCount(0)
})

test('FIN-02 requires an explicit fee before comparing an imported contract', async ({ page }) => {
  const auditId = '33333333-3333-4333-8333-333333333333'
  await page.route(`**/survey/refinance/from-audit/${auditId}`, route => route.fulfill({ json: {
    sourceAuditId: auditId, claimedEntityName: null, referenceAprPct: null, rateIsEstimate: false,
    remainingPrincipalVnd: '12000000', remainingTermMonths: 12, currentAnnualRatePct: '20',
    currentCalcMethod: 'REDUCING_BALANCE', productCategory: 'UNSECURED_LOAN', missingFields: ['earlySettlementFeePct'],
  } }))
  const requests: unknown[] = []
  await page.route('**/api/v1/survey/refinance', route => {
    requests.push(route.request().postDataJSON())
    return route.fulfill({ status: 400, json: { message: 'Dừng ở yêu cầu kiểm thử.' } })
  })
  await page.goto('/survey?mode=refinance&auditId=' + auditId)
  await expect(page.getByText(/Hợp đồng chưa nêu phí tất toán trước hạn/)).toBeVisible()
  const fee = page.getByLabel('Phí tất toán (% dư nợ)')
  await expect(fee).toHaveValue('')
  const compare = page.getByRole('button', { name: 'So sánh khoản vay', exact: true })
  await compare.click()
  await expect(page.getByRole('alert').filter({ hasText: 'Nhập phí tất toán trước hạn' })).toBeVisible()
  expect(requests).toHaveLength(0)
  await fee.fill('0')
  await compare.click()
  await expect.poll(() => requests).toEqual([expect.objectContaining({ sourceAuditId: auditId, earlySettlementFeePct: '0' })])
})
