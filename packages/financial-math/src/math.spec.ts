import Decimal from 'decimal.js'
import { describe, expect, it } from 'vitest'
import { actual365DayCountNote, amortizeLoan, assessDti, compoundDca, decliningPrincipalLoan, effectiveLoanApr, effectiveLoanEarFromApr, flatRateLoan, openFundScenarioBands, reducingBalanceLoan, simulateEarlySettlement, simulateRefinanceBreakEven, summarizeAmortizationForChart, maxSafeLoanPrincipal, requiredMonthlyContribution, verifyLoanCalculation } from './index'

describe('effective annual rate from monthly compounding', () => {
  it.each([
    ['0', '0.0000'],
    ['12', '12.6825'],
    ['14.5', '15.5035'],
    ['16', '17.2271'],
    ['0.00005', '0.0001'],
  ])('converts %s%% nominal APR to %s%% EAR', (apr, expected) => {
    expect(effectiveLoanEarFromApr(apr)).toBe(expected)
  })
})

describe('Refinance with Decimal cash flows', () => {
  const contract = {
    remainingPrincipalVnd: '12000000', remainingTermMonths: 12, currentAnnualRatePct: '24', currentCalcMethod: 'FLAT_RATE',
    earlySettlementFeePct: '0', newAnnualRatePct: '12', newCalcMethod: 'DECLINING_PRINCIPAL',
  } as const

  it('compares a flat loan with declining principal and counts the terminal cash flows', () => {
    const result = simulateRefinanceBreakEven({ ...contract, newMonthlyFeeVnd: '10000' })
    expect(result).toMatchObject({
      currentMonthlyPaymentVnd: '1240000', currentTotalRemainingPayableVnd: '14880000',
      earlySettlementPenaltyVnd: '0', newMonthlyPaymentVnd: '1130000', newTotalPayableVnd: '12900000',
      monthlySavingsVnd: '110000', netSavingsVnd: '1980000', breakEvenMonth: 1, recommendation: 'WORTH_REFINANCING',
    })
    expect(result.comparisonPoints.at(-1)).toEqual({ month: 12, currentCumulativeVnd: '14880000', refinanceCumulativeVnd: '12900000' })
  })

  it('keeps flat interest on the original principal after some principal has been repaid', () => {
    const result = simulateRefinanceBreakEven({ ...contract, remainingPrincipalVnd: '6000000',
      remainingTermMonths: 6, currentFlatInterestBaseVnd: '12000000' })
    expect(result).toMatchObject({ currentMonthlyPaymentVnd: '1240000', currentTotalRemainingPayableVnd: '7440000' })
  })

  it('keeps an expensive current exit even when the advertised new rate is lower', () => {
    expect(simulateRefinanceBreakEven({ ...contract, earlySettlementFeePct: '25', newUpfrontFeeRatePct: '0.2' })).toMatchObject({
      earlySettlementPenaltyVnd: '3000000', newUpfrontFeeVnd: '24000', totalSwitchCostVnd: '3024000',
      breakEvenMonth: null, netSavingsVnd: '-924000', recommendation: 'KEEP_CURRENT',
    })
  })

  it('finds the first improving month from actual variable payments and retains it when sampling', () => {
    const result = simulateRefinanceBreakEven({ ...contract, remainingTermMonths: 60, earlySettlementFeePct: '2', newUpfrontFeeRatePct: '1' })
    expect(result.breakEvenMonth).toBe(3)
    const crossing = result.comparisonPoints.find((point) => point.month === 3)
    expect(crossing).toEqual({ month: 3, currentCumulativeVnd: '1320000', refinanceCumulativeVnd: '1314000' })
    const long = simulateRefinanceBreakEven({ ...contract, remainingTermMonths: 600, newTermMonths: 480 })
    expect(long.comparisonPoints.length).toBeLessThanOrEqual(36)
    expect(long.comparisonPoints.at(-1)?.month).toBe(600)
  })

  it('handles exactly equal zero-rate contracts and changes in term length', () => {
    const zero = { ...contract, currentAnnualRatePct: '0', newAnnualRatePct: '0' }
    expect(simulateRefinanceBreakEven(zero)).toMatchObject({ breakEvenMonth: null, netSavingsVnd: '0', recommendation: 'KEEP_CURRENT' })
    expect(simulateRefinanceBreakEven({ ...zero, newTermMonths: 18 })).toMatchObject({ breakEvenMonth: null, netSavingsVnd: '0' })
  })

  it('reports month seven when the first break-even at month three is temporary', () => {
    const result = simulateRefinanceBreakEven({
      ...contract, currentAnnualRatePct: '12', newAnnualRatePct: '0', newCalcMethod: 'FLAT_RATE',
      newUpfrontFeeVnd: '250000', newLaterRate: { afterMonths: 3, annualRatePct: '20' },
      currentLaterRate: { afterMonths: 6, annualRatePct: '60' },
    })
    const savings = result.comparisonPoints.map(point => new Decimal(point.currentCumulativeVnd).minus(point.refinanceCumulativeVnd).toFixed())
    expect(savings.slice(3, 8)).toEqual(['110000', '30000', '-50000', '-130000', '270000'])
    expect(result.breakEvenMonth).toBe(7)
  })
})

it('keeps a 0.5% fund base return between the conservative and optimistic scenarios', () => {
  const bands = openFundScenarioBands('1000000', '0', 12, '0.5', '0', '0')
  expect(new Decimal(bands.conservative.annualReturnPct).lte(bands.base.annualReturnPct)).toBe(true)
  expect(new Decimal(bands.base.annualReturnPct).lte(bands.optimistic.annualReturnPct)).toBe(true)
})

describe('Survey cash flows', () => {
  it('uses actual calendar days and exposes payment dates for Actual/365', () => {
    const result = amortizeLoan('36500000', '36.5', 2, 'DECLINING_PRINCIPAL', {
      interestBasis: 'ACTUAL_365', disbursementDate: '2024-01-31',
    })
    expect(result.schedule[0]).toMatchObject({ paymentDate: '2024-02-29', interestDays: 29, interestVnd: '1058500' })
    expect(result.schedule[1]).toMatchObject({ paymentDate: '2024-03-31', interestDays: 31, interestVnd: '565750' })
    expect(result.schedule.at(-1)?.remainingBalanceVnd).toBe('0')
  })

  it('requires a real disbursement date for Actual/365', () => {
    expect(() => amortizeLoan('1000000', '12', 12, 'REDUCING_BALANCE', { interestBasis: 'ACTUAL_365' })).toThrow(RangeError)
  })

  it('verifies Actual/365 schedules for both declining principal with promo and reducing balance', () => {
    const declining = amortizeLoan('400000000', '7', 24, 'DECLINING_PRINCIPAL', {
      interestBasis: 'ACTUAL_365', disbursementDate: '2026-01-31',
      laterRate: { afterMonths: 12, annualRatePct: '12' },
    })
    const decliningApr = effectiveLoanApr('400000000', declining.schedule)
    const decliningReceipt = verifyLoanCalculation('400000000', '400000000', declining.schedule, decliningApr, decliningApr)
    expect(decliningReceipt.verified).toBe(true)
    expect(decliningReceipt.dayCountNote).toBe(actual365DayCountNote)

    const reducing = amortizeLoan('50000000', '14.5', 12, 'REDUCING_BALANCE', {
      interestBasis: 'ACTUAL_365', disbursementDate: '2026-03-15',
    })
    const reducingApr = effectiveLoanApr('49000000', reducing.schedule)
    expect(verifyLoanCalculation('50000000', '49000000', reducing.schedule, reducingApr, reducingApr).verified).toBe(true)
    expect(verifyLoanCalculation('50000000', '49000000', reducing.schedule, '5', '5').verified).toBe(false)
  })

  it('supports custom first payment dates under Actual/365 and reconciles XIRR verification', () => {
    const shortFirst = amortizeLoan('36500000', '36.5', 3, 'DECLINING_PRINCIPAL', {
      interestBasis: 'ACTUAL_365', disbursementDate: '2026-01-28', firstPaymentDate: '2026-02-15',
    })
    expect(shortFirst.schedule[0]).toMatchObject({ paymentDate: '2026-02-15', interestDays: 18, interestVnd: '657000' })
    expect(shortFirst.schedule[1]).toMatchObject({ paymentDate: '2026-03-15', interestDays: 28 })
    expect(shortFirst.schedule[2]).toMatchObject({ paymentDate: '2026-04-15', interestDays: 31, remainingBalanceVnd: '0' })
    const shortApr = effectiveLoanApr('36500000', shortFirst.schedule)
    expect(verifyLoanCalculation('36500000', '36500000', shortFirst.schedule, shortApr, shortApr).verified).toBe(true)

    const longFirst = amortizeLoan('100000000', '12', 6, 'REDUCING_BALANCE', {
      interestBasis: 'ACTUAL_365', disbursementDate: '2026-01-28', firstPaymentDate: '2026-03-05',
    })
    expect(longFirst.schedule[0]).toMatchObject({ paymentDate: '2026-03-05', interestDays: 36 })
    const longApr = effectiveLoanApr('100000000', longFirst.schedule)
    expect(verifyLoanCalculation('100000000', '100000000', longFirst.schedule, longApr, longApr).verified).toBe(true)
  })

  it('models principal grace periods across all methods and combinations with laterRate', () => {
    for (const method of ['REDUCING_BALANCE', 'DECLINING_PRINCIPAL', 'FLAT_RATE'] as const) {
      const monthly = amortizeLoan('120000000', '12', 12, method, { gracePeriodMonths: 3 })
      expect(monthly.schedule.slice(0, 3).every((row) => row.principalVnd === '0' && row.remainingBalanceVnd === '120000000')).toBe(true)
      expect(monthly.schedule[3].principalVnd).not.toBe('0')
      expect(monthly.schedule.at(-1)?.remainingBalanceVnd).toBe('0')
      const apr = effectiveLoanApr('120000000', monthly.schedule)
      expect(verifyLoanCalculation('120000000', '120000000', monthly.schedule, apr, effectiveLoanEarFromApr(apr)).verified).toBe(true)
    }

    for (const afterMonths of [2, 3, 6]) {
      const combo = amortizeLoan('240000000', '7', 12, 'REDUCING_BALANCE', {
        interestBasis: 'ACTUAL_365', disbursementDate: '2026-01-20', firstPaymentDate: '2026-02-05',
        gracePeriodMonths: 3, laterRate: { afterMonths, annualRatePct: '11.5' },
      })
      expect(combo.schedule[0]).toMatchObject({ paymentDate: '2026-02-05', interestDays: 16, principalVnd: '0' })
      expect(combo.schedule.slice(0, 3).every((row) => row.principalVnd === '0' && row.remainingBalanceVnd === '240000000')).toBe(true)
      expect(combo.schedule.at(-1)?.remainingBalanceVnd).toBe('0')
      const comboApr = effectiveLoanApr('240000000', combo.schedule)
      expect(verifyLoanCalculation('240000000', '240000000', combo.schedule, comboApr, comboApr).verified).toBe(true)
    }
  })

  it('rejects invalid grace periods or first payment dates', () => {
    expect(() => amortizeLoan('10000000', '12', 12, 'REDUCING_BALANCE', { gracePeriodMonths: -1 })).toThrow(RangeError)
    expect(() => amortizeLoan('10000000', '12', 12, 'REDUCING_BALANCE', { gracePeriodMonths: 12 })).toThrow(RangeError)
    expect(() => amortizeLoan('10000000', '12', 12, 'REDUCING_BALANCE', { firstPaymentDate: '2026-02-15' })).toThrow(RangeError)
    expect(() => amortizeLoan('10000000', '12', 12, 'REDUCING_BALANCE', {
      interestBasis: 'ACTUAL_365', disbursementDate: '2026-02-01', firstPaymentDate: '2026-02-01',
    })).toThrow(RangeError)
    expect(() => amortizeLoan('10000000', '12', 12, 'REDUCING_BALANCE', {
      interestBasis: 'ACTUAL_365', disbursementDate: '2026-01-01', firstPaymentDate: '2027-01-03',
    })).toThrow(RangeError)
  })

  it('adds principal and penalty to the last payment of the shortened schedule', () => {
    const { schedule } = amortizeLoan('12000000', '12', 12, 'DECLINING_PRINCIPAL', { monthlyFeeVnd: '20000' })
    const exit = simulateEarlySettlement('11800000', schedule, 3, '2')
    expect(exit).toEqual({
      month: 3, remainingPrincipalVnd: '9000000', penaltyFeeVnd: '180000',
      totalPaidUntilExitVnd: '12570000',
      effectiveAprAtExitPct: effectiveLoanApr('11800000', [
        schedule[0], schedule[1], { ...schedule[2], paymentVnd: '10300000' },
      ]),
    })
  })

  it('reconciles a settlement at maturity and rejects an out-of-range month', () => {
    const loan = reducingBalanceLoan('12000000', '9', 12)
    expect(simulateEarlySettlement('12000000', loan.schedule, 12, '2')).toMatchObject({
      penaltyFeeVnd: '0', remainingPrincipalVnd: '0', totalPaidUntilExitVnd: loan.totalPayableVnd,
    })
    expect(() => simulateEarlySettlement('12000000', loan.schedule, 0, '2')).toThrow(RangeError)
    expect(() => simulateEarlySettlement('12000000', loan.schedule, 13, '2')).toThrow(RangeError)
    expect(() => simulateEarlySettlement('12000000', loan.schedule, 1, '-1')).toThrow(RangeError)
  })

  it('models three NAV bands with the same fees and cash contributions', () => {
    const options = { effectiveAnnualYield: true, redemptionFeeTiers: [{ throughMonths: 12, ratePct: '1' }] }
    const bands = openFundScenarioBands('20000000', '1000000', 12, '3', '0', '0.1', options)
    expect(bands.conservative.annualReturnPct).toBe('1')
    expect(bands.base).toEqual({ annualReturnPct: '3', ...compoundDca('20000000', '1000000', 12, '3', '0', '0.1', options) })
    expect(bands.optimistic.annualReturnPct).toBe('6.5')
    expect(BigInt(bands.optimistic.netValueVnd)).toBeGreaterThan(BigInt(bands.base.netValueVnd))
    expect(BigInt(bands.base.netValueVnd)).toBeGreaterThan(BigInt(bands.conservative.netValueVnd))
  })

  it('keeps 36 monthly points and aligns stress payments by month', () => {
    const loan = reducingBalanceLoan('36000000', '12', 36)
    const stress = reducingBalanceLoan('36000000', '14', 36)
    const summary = summarizeAmortizationForChart(loan.schedule, stress.schedule)
    expect(summary).toHaveLength(36)
    expect(summary[0]).toMatchObject({ ...loan.schedule[0], stressPaymentVnd: stress.schedule[0].paymentVnd })
    expect(summarizeAmortizationForChart([])).toEqual([])
  })

  it('sums yearly cash flows and takes the closing balance for a partial year', () => {
    const loan = amortizeLoan('37000000', '12', 37, 'DECLINING_PRINCIPAL', { monthlyFeeVnd: '10000' })
    const stress = decliningPrincipalLoan('37000000', '14', 37)
    const summary = summarizeAmortizationForChart(loan.schedule, stress.schedule)
    expect(summary.map(({ month }) => month)).toEqual([12, 24, 36, 37])
    expect(summary[0]).toMatchObject({ principalVnd: '12000000', feeVnd: '120000', remainingBalanceVnd: '25000000' })
    expect(summary[0].stressPaymentVnd).toBe(stress.schedule.slice(0, 12).reduce((sum, row) => sum + BigInt(row.paymentVnd), 0n).toString())
    expect(summary.reduce((sum, row) => sum + BigInt(row.paymentVnd), 0n).toString()).toBe(loan.totalPayableVnd)
    expect(summary.at(-1)).toMatchObject({ ...loan.schedule[36], stressPaymentVnd: stress.schedule[36].paymentVnd })
  })
})

it.each([reducingBalanceLoan, decliningPrincipalLoan])('reconciles a rounded 600-month schedule', (calculate) => {
  const result = calculate('100000', '0', 600)
  expect(result.schedule).toHaveLength(600)
  for (const row of result.schedule) {
    expect(BigInt(row.remainingBalanceVnd)).toBeGreaterThanOrEqual(0n)
    expect(BigInt(row.principalVnd)).toBeGreaterThanOrEqual(0n)
    expect(BigInt(row.paymentVnd)).toBe(BigInt(row.principalVnd) + BigInt(row.interestVnd))
  }
  expect(result.schedule.at(-1)?.remainingBalanceVnd).toBe('0')
  expect(result.schedule.reduce((sum, row) => sum + BigInt(row.principalVnd), 0n)).toBe(100000n)
  expect(result.schedule.reduce((sum, row) => sum + BigInt(row.paymentVnd), 0n).toString()).toBe(result.totalPayableVnd)
})

it('reports DTI as unavailable if there is no positive income', () => {
  expect(assessDti('0', '100', '0', '200')).toEqual({ dtiPct: null, disposableVnd: '-300', riskBand: 'UNAVAILABLE' })
})

describe('Financial math golden vectors', () => {
  it('rejects invalid amortisation inputs instead of returning an empty or broken schedule', () => {
    expect(() => amortizeLoan('1000000', '12', 0, 'REDUCING_BALANCE')).toThrow(RangeError)
    expect(() => amortizeLoan('1000000', '-1', 12, 'REDUCING_BALANCE')).toThrow(RangeError)
    expect(() => amortizeLoan('1000000', '12', 12, 'REDUCING_BALANCE', { laterRate: { afterMonths: 12, annualRatePct: '18' } })).toThrow(RangeError)
  })

  it('V1 - reducing balance EMI', () => {
    const r = reducingBalanceLoan('50000000', '14.5', 24)
    expect(r.monthlyPaymentVnd).toBe('2412471'); expect(r.totalInterestVnd).toBe('7899316'); expect(r.totalPayableVnd).toBe('57899316')
    expect(r.schedule[0]).toEqual({ month: 1, paymentVnd: '2412471', principalVnd: '1808304', interestVnd: '604167', remainingBalanceVnd: '48191696' })
    expect(r.schedule[23]).toEqual({ month: 24, paymentVnd: '2412483', principalVnd: '2383680', interestVnd: '28803', remainingBalanceVnd: '0' })
  })
  it('V2 - flat rate APR and EAR', () => { const r = flatRateLoan('50000000', '5000000', '0.9', 24); expect(r).toMatchObject({ principalNetVnd: '45000000', monthlyPaymentVnd: '2533333', totalPayableVnd: '60799992' }); expect(Number(r.effectiveAprPct)).toBeCloseTo(30.7436, 3); expect(Number(r.effectiveEarPct)).toBeCloseTo(35.4678, 3) })
  it('equal principal amortisation has declining payments', () => {
    const r = decliningPrincipalLoan('12000000', '12', 12)
    expect(r.schedule[0]).toMatchObject({ paymentVnd: '1120000', principalVnd: '1000000', interestVnd: '120000' })
    expect(r.schedule[11]).toMatchObject({ paymentVnd: '1010000', principalVnd: '1000000', interestVnd: '10000', remainingBalanceVnd: '0' })
  })
  it('V3 - DTI thresholds', () => { expect(assessDti('18000000', '8000000', '2000000', '2412471')).toEqual({ dtiPct: '24.51', disposableVnd: '5587529', riskBand: 'SAFE' }); expect(assessDti('18000000', '8000000', '4600000', '2412471').riskBand).toBe('MODERATE'); expect(assessDti('18000000', '8000000', '6000000', '2412471').riskBand).toBe('HIGH_PRESSURE'); expect(assessDti('18000000', '8000000', '7000000', '2412471').riskBand).toBe('CRITICAL_OVERLOAD') })
  it('V4 - DCA, redemption fee and tax', () => { expect(compoundDca('20000000', '3000000', 24, '10.0', '0.5', '0.1')).toEqual({ totalContributedVnd: '92000000', grossValueVnd: '103748565', sellFeeVnd: '518743', taxVnd: '103749', netValueVnd: '103126073', netProfitVnd: '11126073' }) })
})


describe('reverse loan and contribution plans', () => {
  it('floors the annuity principal and verifies the first payment', () => {
    expect(maxSafeLoanPrincipal('100.75', '0', 12)).toBe('1200')
    expect(maxSafeLoanPrincipal('0', '12', 36)).toBe('0')
    const principal = maxSafeLoanPrincipal('5300000', '23.5', 36)
    expect(new Decimal(reducingBalanceLoan(principal, '23.5', 36).monthlyPaymentVnd).lte('5300000')).toBe(true)
    expect(() => maxSafeLoanPrincipal('100', '12', 0)).toThrow(RangeError)
  })

  it('finds the monthly amount after fees and lot-based tax rounding', () => {
    const options = { taxPct: '0.1', taxFreeAfterMonths: 24, redemptionFeeTiers: [{ throughMonths: 12, ratePct: '2' }] }
    const contribution = requiredMonthlyContribution('300000000', '50000000', 36, '6', options)
    const value = (monthly: Decimal.Value) =>
      new Decimal(compoundDca('50000000', monthly, 36, '6', 0, options.taxPct, options).netValueVnd)
    expect(value(contribution).gte('300000000')).toBe(true)
    expect(value(new Decimal(contribution).minus(1)).lt('300000000')).toBe(true)
    expect(requiredMonthlyContribution('1000000', '1000000', 12, '0')).toBe('0')
    expect(requiredMonthlyContribution('100', '0', 3, '0')).toBe('34')
    expect(() => requiredMonthlyContribution('1e50', '0', 1, '0')).toThrow(RangeError)
  })
})
