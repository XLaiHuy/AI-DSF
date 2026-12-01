import { expect, test } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import type { ManualCompareRequest, ManualCompareResponse, SurveyInvestResponse, SurveyLoanRequest, SurveyLoanResponse } from '@fincopilot/shared-types'
import { amortizeLoan, compoundDca, effectiveLoanApr, openFundScenarioBands, simulateEarlySettlement } from '../../packages/financial-math/src'

const articleId = '11111111-1111-4111-8111-111111111111'
const alertId = '22222222-2222-4222-8222-222222222222'
const viewports = [{ width: 1280, height: 800 }, { width: 390, height: 844 }]

test('FIN-04 keeps the grace-period cash-flow segments consistent with peak DTI', async ({ page }) => {
  const loan = amortizeLoan('12000000', '12', 12, 'DECLINING_PRINCIPAL', { gracePeriodMonths: 3 })
  const dti = { bestOfferDtiPct: '17.27', riskBand: 'SAFE', disposableCashflowVnd: '5926667', disclaimer: 'Kết quả ước tính.' } as const
  await page.route('**/api/v1/survey/loan', async route => {
    expect(route.request().postDataJSON()).toMatchObject({ principalVnd: '12000000', termMonths: 12, gracePeriodMonths: 3 })
    const result: SurveyLoanResponse = {
      sessionId: loanSessionId, aiExplanation: null, dtiAssessment: dti, trustFilterSummary: { totalLicensedFound: 1, blockedEntities: [] },
      offers: [{ ...source, productId: 'grace', productName: 'Khoản vay có ân hạn', trustScore: 78, fitScore: 62,
        calcMethod: 'DECLINING_PRINCIPAL', interestBasis: 'MONTHLY_12', nominalRatePct: '12', effectiveAprPct: '12',
        principalNetVnd: '12000000', upfrontFeeVnd: '0', monthlyFeeVnd: '0', monthlyPaymentFirstVnd: loan.monthlyPaymentVnd,
        totalInterestAndFeesVnd: loan.totalInterestVnd, totalPayableVnd: loan.totalPayableVnd, dtiPct: '17.27', dtiAssessment: dti,
        schedule: loan.schedule, stressPaymentFirstVnd: loan.monthlyPaymentVnd, stressSchedule: loan.schedule }],
    }
    await route.fulfill({ json: result })
  })
  await page.goto('/survey')
  await page.getByLabel('Số tiền cần vay (VNĐ)').fill('12000000')
  await page.getByLabel('Kỳ hạn (tháng)', { exact: true }).fill('12')
  await page.getByLabel('Thu nhập hằng tháng (VNĐ)').fill('20000000')
  await page.getByLabel('Chi phí sinh hoạt hằng tháng (VNĐ)').fill('10620000')
  await page.getByLabel('Trả nợ hằng tháng hiện tại (VNĐ)').fill('2000000')
  await page.getByText('Ngày giải ngân, ân hạn và tùy chỉnh nâng cao', { exact: true }).click()
  await page.getByLabel('Ân hạn gốc (tháng, nếu có)').fill('3')
  await page.getByRole('button', { name: 'Tính và xem phương án' }).click()
  const legend = page.locator('.cashflow-strip-legend')
  await expect(legend.getByText('Nợ mới (kỳ cao nhất)', { exact: true })).toBeVisible()
  const amounts = (await legend.locator('dd').allTextContents()).map(amount => BigInt(amount.replace(/[^\d-]/g, '')))
  expect(amounts).toEqual([10620000n, 2000000n, 1453333n, 5926667n])
  expect(amounts.reduce((sum, amount) => sum + amount)).toBe(20000000n)
})
for (const viewport of viewports) {
  test.describe('Luồng cơ bản ' + viewport.width + 'px', () => {
    test.use({ viewport })
    const errors = new WeakMap<object, string[]>()
    test.beforeEach(async ({ page }) => {
      const seen: string[] = []
      errors.set(page, seen)
      page.on('pageerror', (error) => seen.push(error.message))
      page.on('console', (message) => { if (message.type() === 'error') seen.push(message.text()) })
    })
    test.afterEach(async ({ page }) => {
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
      expect(errors.get(page)).toEqual([])
    })

    test('Luồng 1: Radar phân tích tin và chuyển cú sốc lãi suất sang Khảo sát', async ({ page }) => {
      await page.goto('/radar')
      const article = page.getByRole('link', { name: /NHNN điều chỉnh/ }).first()
      await expect(article).toHaveAttribute('href', '/radar/' + articleId)
      await page.goto('/radar/' + articleId)
      await page.getByRole('button', { name: 'Phân tích tác động tổng quát' }).click()
      await expect(page.getByRole('heading', { name: 'Ảnh hưởng gì tới bạn?' })).toBeVisible()
      await page.getByRole('link', { name: /Mô phỏng cú sốc lãi suất/ }).click()
      await expect(page).toHaveURL(/\/survey\?/)
      const query = new URL(page.url()).searchParams
      expect(query.get('shockDelta')).toBe('-1.0')
      expect(query.get('articleId')).toBe(articleId)
      await expect(page.getByText('-1.0 điểm phần trăm')).toBeVisible()
      const advanced = page.locator('details').filter({ has: page.getByText('Ngày giải ngân, ân hạn và tùy chỉnh nâng cao', { exact: true }) })
      await expect(advanced).toHaveJSProperty('open', true)
      await expect(page.getByLabel('Giả định lãi suất tăng thêm (%)')).toHaveValue('-1.0')
      await expect(page.getByRole('link', { name: 'Xem bài viết nguồn' })).toHaveAttribute('href', '/radar/' + articleId)
    })

    test('Luồng 2: cảnh báo Radar hiển thị threat_indicator và chuyển đối chiếu Giám định', async ({ page }) => {
      await page.goto('/radar')
      await page.getByRole('button', { name: 'Cảnh báo lừa đảo' }).click()
      const alert = page.getByRole('link', { name: /Mạo danh ngân hàng/ })
      const detailPath = '/radar/' + alertId + '?kind=alert'
      await expect(alert).toHaveAttribute('href', detailPath)
      await page.goto(detailPath)
      await expect(page.getByText('Đã xác minh', { exact: true })).toBeVisible()
      await expect(page.getByText('lỗi 102', { exact: true }).first()).toBeVisible()
      await page.getByRole('link', { name: /Đối chiếu trong Giám định/ }).click()
      await expect(page).toHaveURL(new RegExp(`/forensic\\?from=radar&alertId=${alertId}&indicator=`))
    })

    test('Luồng 3: kết quả Giám định chuyển số tiền và kỳ hạn sang Khảo sát', async ({ page }) => {
      const auditId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
      await page.goto('/survey?mode=loan&amount=62000000&term=36&from=forensic&auditId=' + auditId)
      await expect(page.getByLabel('Số tiền cần vay (VNĐ)')).toHaveValue('62 000 000')
      await expect(page.getByLabel('Kỳ hạn (tháng)')).toHaveValue('36')
      await expect(page.getByRole('link', { name: 'Xem báo cáo nguồn' })).toHaveAttribute('href', '/forensic/' + auditId)
    })

    test('Luồng 4: Trust Filter chuyển tên tổ chức đáng ngờ sang Giám định', async ({ page }) => {
      await page.goto('/forensic?claimedEntity=Cong%20ty%20Tai%20chinh%20Gia%20mao&from=trust-filter')
      await expect(page.getByText('Đơn vị từ Bộ lọc Tin cậy: Cong ty Tai chinh Gia mao')).toBeVisible()
    })

    test.describe('Survey & financial calculator', () => {
      test('opens advanced fields by hand and applies the two-point stress test', async ({ page }) => {
        await page.goto('/survey')
        const amount = page.getByLabel('Số tiền cần vay (VNĐ)')
        const amountSlider = page.getByRole('slider', { name: 'Điều chỉnh số tiền cần vay' })
        await amount.fill('62123456')
        await expect(amountSlider).toHaveValue('62123456')
        await amountSlider.press('ArrowRight')
        await expect(amount).toHaveValue('62 123 457')
        const term = page.getByLabel('Kỳ hạn (tháng)')
        const termSlider = page.getByRole('slider', { name: 'Điều chỉnh kỳ hạn vay' })
        await term.fill('35')
        await expect(termSlider).toHaveValue('35')
        await termSlider.press('ArrowRight')
        await expect(term).toHaveValue('36')
        const advanced = page.locator('details.survey-advanced')
        const field = page.getByLabel('Giả định lãi suất tăng thêm (%)')
        await expect(advanced).toHaveJSProperty('open', false)
        await advanced.locator('summary').press('Enter')
        await expect(field).toBeVisible()
        await advanced.locator('summary').press('Enter')
        await expect(field).toBeHidden()
        await page.getByRole('checkbox', { name: 'Thử lãi suất tăng 2 điểm %' }).check()
        await expect(advanced).toHaveJSProperty('open', true)
        await expect(field).toHaveValue('2')
      })

      test('groups the five survey modes and remembers the selected mode in each group', async ({ page }) => {
        await page.goto('/survey')
        await expect(page.getByRole('heading', { name: 'Mình cùng tìm phương án phù hợp nhé' })).toBeVisible()
        const groups = page.getByRole('tablist', { name: 'Nhóm công cụ tính toán' })
        const borrowing = groups.getByRole('tab', { name: 'Vay & Đảo nợ' })
        const wealth = groups.getByRole('tab', { name: 'Tích lũy & Mục tiêu' })
        const modes = page.getByRole('group', { name: 'Chế độ khảo sát' })
        await expect(groups.getByRole('tab')).toHaveCount(2)
        await expect(borrowing).toHaveAttribute('aria-selected', 'true')
        await expect(modes.getByRole('button')).toHaveText(['Khảo sát vay', 'Đổi khoản vay / Đảo nợ', 'Tự nhập so sánh'])
        await modes.getByRole('button', { name: 'Tự nhập so sánh' }).click()
        await borrowing.focus()
        await page.keyboard.press('ArrowRight')
        await expect(wealth).toBeFocused()
        await expect(wealth).toHaveAttribute('aria-selected', 'true')
        await expect(modes.getByRole('button')).toHaveText(['Đầu tư / tích lũy', 'Lập kế hoạch mục tiêu'])
        await expect(modes.getByRole('button', { name: 'Đầu tư / tích lũy' })).toHaveAttribute('aria-pressed', 'true')
        await modes.getByRole('button', { name: 'Lập kế hoạch mục tiêu' }).click()
        await wealth.focus()
        await page.keyboard.press('ArrowLeft')
        await expect(borrowing).toBeFocused()
        await expect(modes.getByRole('button', { name: 'Tự nhập so sánh' })).toHaveAttribute('aria-pressed', 'true')
        await page.keyboard.press('ArrowRight')
        await expect(modes.getByRole('button', { name: 'Lập kế hoạch mục tiêu' })).toHaveAttribute('aria-pressed', 'true')
      })

      test('switches to manual comparison inputs', async ({ page }) => {
        await page.goto('/survey')
        await page.getByRole('button', { name: 'Tự nhập so sánh' }).click()
        await expect(page.getByLabel(/Gói A.*Số tiền/i)).toBeVisible()
        await expect(page.getByLabel('Gói B · Lãi suất năm (%)', { exact: true })).toBeVisible()
      })

      test('switches to investment inputs', async ({ page }) => {
        await page.goto('/survey')
        await page.getByRole('tab', { name: 'Tích lũy & Mục tiêu' }).click()
        await page.getByRole('button', { name: 'Đầu tư / tích lũy' }).click()
        await expect(page.getByLabel(/Vốn ban đầu/i)).toBeVisible()
        await expect(page.getByLabel(/Góp thêm mỗi tháng/i)).toBeVisible()
      })
    })
  })
}

for (const width of [320, 360, 1280]) {
  test(`Direct survey handoffs select the right group at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 })
    const handoffs = [
      ['loan', 'Vay & Đảo nợ', 'Khảo sát vay'], ['invest', 'Tích lũy & Mục tiêu', 'Đầu tư / tích lũy'],
      ['goal', 'Tích lũy & Mục tiêu', 'Lập kế hoạch mục tiêu'], ['refinance', 'Vay & Đảo nợ', 'Đổi khoản vay / Đảo nợ'],
      ['manual', 'Vay & Đảo nợ', 'Tự nhập so sánh'],
    ]
    for (const [mode, group, label] of handoffs) {
      await page.goto(`/survey?mode=${mode}`)
      await expect(page.getByRole('tab', { name: group })).toHaveAttribute('aria-selected', 'true')
      const panel = page.getByRole('tabpanel', { name: group })
      await expect(panel.getByRole('button', { name: label, exact: true })).toHaveAttribute('aria-pressed', 'true')
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    }
  })
}

const loanSessionId = '90000000-0000-4000-8000-000000000001'
const manualSessionId = '90000000-0000-4000-8000-000000000002'
const investSessionId = '90000000-0000-4000-8000-000000000003'
const useCases = [
  ['UNSECURED_SALARY', '50 000 000', '24'],
  ['HOME_MORTGAGE', '1 000 000 000', '240'],
  ['AUTO_LOAN', '400 000 000', '60'],
  ['BUSINESS_WORKING_CAPITAL', '200 000 000', '12'],
  ['CONSUMER_FLAT_INSTALLMENT', '20 000 000', '12'],
] as const
const source = {
  institutionName: 'Ngân hàng mô phỏng',
  dataProvenance: 'WEB_REFERENCE',
  sourceUrl: 'https://example.test/product',
  effectiveDate: '2026-11-25',
  sourceLabel: 'Tham khảo từ nguồn công bố',
  rateType: 'FIXED',
} as const

for (const viewport of [...viewports, { width: 320, height: 844 }]) {
  test('Survey offers, charts and history at ' + viewport.width + 'px', async ({ page }, info) => {
    await page.setViewportSize(viewport)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.addInitScript(() => {
      const scrollIntoView = Element.prototype.scrollIntoView
      Element.prototype.scrollIntoView = function (options) {
        if (this.matches('.survey-results-column') && typeof options === 'object') {
          const { dataset } = document.documentElement
          dataset.surveyScrollCount = String(Number(dataset.surveyScrollCount ?? 0) + 1)
          dataset.surveyScrollBehavior = options.behavior
        }
        scrollIntoView.call(this, options)
      }
    })
    const expectResultScrolls = (count: number) => expect.poll(() => page.evaluate(() =>
      Number(document.documentElement.dataset.surveyScrollCount ?? 0))).toBe(viewport.width <= 1020 ? count : 0)
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    page.on('console', (message) => {
      if (message.type() === 'error' || /width.*height.*chart|hydration/i.test(message.text())) errors.push(message.text())
    })
    const casesSeen: SurveyLoanRequest[] = []
    await page.route('**/api/v1/survey/loan', async (route) => {
      const input: SurveyLoanRequest = route.request().postDataJSON()
      casesSeen.push(input)
      const loan = amortizeLoan(input.principalVnd, '12', input.termMonths, 'DECLINING_PRINCIPAL')
      const stress = amortizeLoan(input.principalVnd, '14', input.termMonths, 'DECLINING_PRINCIPAL')
      const dti = { bestOfferDtiPct: '38.5', riskBand: 'MODERATE' as const, disposableCashflowVnd: '10000000', disclaimer: 'Kết quả ước tính.' }
      const result: SurveyLoanResponse = {
        sessionId: loanSessionId, aiExplanation: null, dtiAssessment: dti,
        trustFilterSummary: { totalLicensedFound: 1, blockedEntities: [] },
        offers: [{ ...source, productId: 'loan-1', productName: viewport.width === 320 ? 'Khoản vay thử nghiệm ' + 'TênSảnPhẩmRấtDài'.repeat(7) : 'Khoản vay thử nghiệm', loanUseCase: input.loanUseCase,
          trustScore: 78, fitScore: 62, calcMethod: 'DECLINING_PRINCIPAL', interestBasis: 'MONTHLY_12', nominalRatePct: '12', effectiveAprPct: '12',
          principalNetVnd: input.principalVnd, upfrontFeeVnd: '0', monthlyFeeVnd: '0',
          feeSummary: { rateBasedVnd: '0', fixedVnd: '0', insuranceVnd: '0', appraisalVnd: '0', registrationVnd: '0', otherVnd: '0', earlySettlementFeePct: '0' },
          monthlyPaymentFirstVnd: viewport.width === 320 ? '99999999' : loan.monthlyPaymentVnd, totalInterestAndFeesVnd: loan.totalInterestVnd,
          totalPayableVnd: loan.totalPayableVnd, dtiPct: '38.5', dtiAssessment: dti,
          schedule: loan.schedule, stressPaymentFirstVnd: stress.monthlyPaymentVnd, stressSchedule: stress.schedule }],
      }
      await route.fulfill({ json: result })
    })
    let savedManual: { inputParams: ManualCompareRequest; result: ManualCompareResponse } | undefined
    await page.route('**/api/v1/calculator/manual-compare', async (route) => {
      const inputParams: ManualCompareRequest = route.request().postDataJSON()
      const offers = inputParams.offers.map((offer) => {
        const calcMethod = offer.calcMethod ?? 'REDUCING_BALANCE'
        const monthlyFeeVnd = offer.monthlyFeeVnd ?? '0'
        const loan = amortizeLoan(offer.principalVnd, offer.annualRatePct, offer.termMonths, calcMethod, {
          monthlyFeeVnd, laterRate: offer.promoMonths != null && offer.floatingRatePct != null
            ? { afterMonths: offer.promoMonths, annualRatePct: offer.floatingRatePct } : undefined,
          interestBasis: offer.interestBasis, disbursementDate: offer.disbursementDate,
          firstPaymentDate: offer.firstPaymentDate, gracePeriodMonths: offer.gracePeriodMonths,
        })
        return { ...loan, label: offer.label, calcMethod, interestBasis: offer.interestBasis ?? 'MONTHLY_12', monthlyFeeVnd, principalNetVnd: offer.principalVnd,
          upfrontFeeVnd: '0', effectiveAprPct: effectiveLoanApr(offer.principalVnd, loan.schedule),
          earlySettlement: offer.earlySettlementMonth
            ? simulateEarlySettlement(offer.principalVnd, loan.schedule, offer.earlySettlementMonth, offer.earlySettlementFeePct ?? '0') : null }
      })
      savedManual = { inputParams, result: { sessionId: manualSessionId, offers } }
      await route.fulfill({ json: savedManual.result })
    })
    await page.route('**/api/v1/survey/sessions/' + manualSessionId, async (route) => {
      if (!savedManual) throw new Error('Manual calculation has not been saved')
      await route.fulfill({ json: { ...savedManual, id: manualSessionId, sessionMode: 'MANUAL_COMPARE', createdAt: '2026-11-25T12:00:00.000Z' } })
    })
    await page.route('**/api/v1/survey/investment', async (route) => {
      const bands = (month: number) => openFundScenarioBands('20000000', '3000000', month, '9', '0', '0.1')
      const scenarios = bands(12)
      const toScenario = (rate: string) => ({ annualReturnPct: rate, ...compoundDca('20000000', '3000000', 12, rate, '0', '0') })
      const result: SurveyInvestResponse = { sessionId: investSessionId, offers: [
        { ...source, productId: 'saving', productName: 'Tiết kiệm kỳ hạn', productCategory: 'SAVING', scenario: toScenario('5') },
        { ...source, productId: 'accumulation', productName: 'Tích lũy định kỳ', productCategory: 'ACCUMULATION', scenario: toScenario('6') },
        { ...source, productId: 'fund', productName: 'Quỹ trái phiếu', productCategory: 'OPEN_FUND', rateType: 'VARIABLE_NAV',
          scenario: scenarios.base, scenarios,
          projection: [0, 6, 12].map((month) => {
            const { base, conservative, optimistic } = bands(month)
            return { month, contributedVnd: base.totalContributedVnd, baseVnd: base.netValueVnd,
              conservativeVnd: conservative.netValueVnd, optimisticVnd: optimistic.netValueVnd }
          }),
        },
      ] }
      await route.fulfill({ json: result })
    })

    const submit = page.getByRole('button', { name: 'Tính và xem phương án' })
    const chart = (name: string) => page.locator('section').filter({ has: page.getByRole('heading', { name, exact: true }) }).last()
    const noOverflow = () => expect.poll(() => page.evaluate(() =>
      document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    await page.goto('/survey')
    const purpose = page.getByLabel('Mục đích vay')
    await expect(purpose.locator('option')).toHaveCount(6)
    for (const [loanUseCase, amount, term] of useCases) {
      await purpose.selectOption(loanUseCase)
      await expect(page.getByLabel('Số tiền cần vay (VNĐ)')).toHaveValue(amount)
      await expect(page.getByLabel('Kỳ hạn (tháng)', { exact: true })).toHaveValue(term)
      await submit.click()
      await expect(page.getByText('Uy tín 78/100')).toBeVisible()
      await expect(page.getByText('Phù hợp hồ sơ 62/100')).toBeVisible()
      await expect(chart('Lịch trả nợ theo dòng tiền').locator('svg.recharts-surface')).toBeVisible()
    }
    await expectResultScrolls(useCases.length)
    expect(casesSeen.map(({ loanUseCase }) => loanUseCase)).toEqual(useCases.map(([loanUseCase]) => loanUseCase))
    await expect(chart('Lãi công bố và chi phí thực tế (EAR)').locator('svg.recharts-surface')).toBeVisible()
    await expect(chart('Tỷ lệ trả nợ (DTI)').locator('svg.recharts-surface')).toBeVisible()
    const offer = page.getByRole('button', { name: /Khoản vay thử nghiệm/ }).first()
    if (viewport.width === 320) {
      await expect(offer).toContainText('99.999.999')
      expect(await offer.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true)
    }
    await offer.scrollIntoViewIfNeeded()
    await page.screenshot({ path: info.outputPath('loan-offer.png') })
    const progress = page.getByRole('progressbar', { name: 'Tỷ lệ thu nhập dùng trả nợ' })
    await expect(progress).toHaveAttribute('value', '38.5')
    await progress.scrollIntoViewIfNeeded()
    await page.screenshot({ path: info.outputPath('loan-dti.png') })
    await expect(page.getByRole('heading', { name: 'Cơ cấu khoản trả theo tháng' })).toBeVisible()
    const schedule = page.getByRole('table', { name: /Lịch trả nợ theo tháng/ })
    await expect(schedule.getByRole('row')).toHaveCount(5)
    await page.getByRole('button', { name: 'Xem toàn bộ lịch' }).click()
    await expect(schedule.getByRole('row')).toHaveCount(13)
    const downloading = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Tải lịch trả nợ CSV' }).click()
    const csv = await downloading
    expect(csv.suggestedFilename()).toBe('lich-tra-no.csv')
    const rows = (await readFile((await csv.path())!, 'utf8')).trim().split(/\r?\n/)
    expect(rows).toHaveLength(13)
    expect(rows[1]).toMatch(/^1,\d+,\d+,\d+,0,\d+$/)
    await noOverflow()

    await page.getByRole('button', { name: 'Tự nhập so sánh' }).click()
    const add = page.getByRole('button', { name: 'Thêm phương án' })
    await add.click()
    await add.click()
    await expect(add).toBeDisabled()
    await page.getByRole('button', { name: 'Xóa Gói D' }).click()
    await expect(add).toBeEnabled()
    await page.getByLabel('Gói A · Phương thức tính lãi').selectOption('FLAT_RATE')
    await page.getByLabel('Gói A · Phí quản lý mỗi tháng (VNĐ)').fill('25000')
    await page.getByText('Gói A · Ưu đãi và tất toán', { exact: true }).click()
    await page.getByLabel('Gói A · Số tháng ưu đãi').fill('3')
    await page.getByLabel('Gói A · Lãi suất sau ưu đãi (%/năm)').fill('18')
    await page.getByLabel('Gói A · Tháng tất toán trước hạn').fill('6')
    await page.getByLabel('Gói A · Phí tất toán (% dư nợ)').fill('2')
    await submit.click()
    await expect(page.getByRole('heading', { name: 'Tất toán vào tháng 6' })).toBeVisible()
    await expectResultScrolls(useCases.length + 1)
    await page.getByRole('heading', { name: 'Tất toán vào tháng 6' }).scrollIntoViewIfNeeded()
    await page.screenshot({ path: info.outputPath('manual.png') })
    expect(savedManual?.inputParams.offers).toHaveLength(3)
    expect(savedManual?.inputParams.offers[0]).toMatchObject({
      calcMethod: 'FLAT_RATE', monthlyFeeVnd: '25000', promoMonths: 3, floatingRatePct: '18',
      earlySettlementMonth: 6, earlySettlementFeePct: '2',
    })
    await expect(chart('Lãi suất nhập và chi phí thực tế (EAR)').locator('svg.recharts-surface')).toBeVisible()
    await noOverflow()

    await page.goto('/survey?sessionId=' + manualSessionId)
    await expect(page.getByRole('button', { name: 'Tự nhập so sánh' })).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByLabel('Gói A · Phí quản lý mỗi tháng (VNĐ)')).toHaveValue('25 000')
    await expect(page.getByLabel('Gói A · Tháng tất toán trước hạn')).toHaveValue('6')
    await expect(chart('Lịch trả nợ theo dòng tiền').locator('svg.recharts-surface')).toBeVisible()
    await noOverflow()
    await expectResultScrolls(0)

    await page.getByRole('tab', { name: 'Tích lũy & Mục tiêu' }).click()
    await page.getByRole('button', { name: 'Đầu tư / tích lũy' }).click()
    await expectResultScrolls(0)
    await submit.click()
    await expect(page.getByRole('heading', { name: /Tiết kiệm kỳ hạn/ })).toBeVisible()
    await expectResultScrolls(1)
    if (viewport.width <= 1020) await expect(page.locator('html')).toHaveAttribute('data-survey-scroll-behavior', 'auto')
    await expect(page.getByRole('heading', { name: /Tích lũy định kỳ/ })).toBeVisible()
    await page.getByRole('button', { name: 'Quỹ mở', exact: true }).click()
    await expect(page.getByRole('heading', { name: /Tiết kiệm kỳ hạn/ })).toHaveCount(0)
    const fund = page.locator('article').filter({ has: page.getByRole('heading', { name: /Quỹ trái phiếu/ }) })
    for (const label of ['Thận trọng', 'Cơ sở', 'Tích cực']) await expect(fund.getByText(new RegExp('^' + label))).toBeVisible()
    await expect(chart('Dự phóng tăng trưởng tài sản').locator('svg.recharts-surface')).toBeVisible()
    await noOverflow()
    await fund.scrollIntoViewIfNeeded()
    await page.screenshot({ path: info.outputPath('investment.png') })
    const submitted = page.waitForRequest((request) => request.method() === 'POST' && request.url().endsWith('/survey/investment'))
    await submit.click()
    expect((await submitted).postDataJSON()).toMatchObject({ productCategory: 'OPEN_FUND' })
    await expect(fund).toBeVisible()
    await page.getByRole('button', { name: 'Tất cả', exact: true }).click()
    await expect(page.getByRole('status').filter({ hasText: 'tra danh mục' })).toBeVisible()
    expect(errors).toEqual([])
  })
}
