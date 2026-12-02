import { describe, expect, it } from 'vitest'
import {
  portfolioDebtTotals, portfolioPromoPaymentDelta, portfolioRatePaymentDelta, resolveEarlySettlementFeePct,
  schedulePortfolioLoan, simulateDebtPayoffStrategies, simulatePortfolioStress, simulateRefinanceBreakEven, type PortfolioLoan,
} from './index'

const loan: PortfolioLoan = {
  id: 'A', remainingPrincipalVnd: '3000000', remainingTermMonths: 3, annualRatePct: '12',
  rateType: 'FIXED', calcMethod: 'DECLINING_PRINCIPAL', interestBasis: 'MONTHLY_12',
}

describe('Loan portfolio', () => {
  it('keeps original principal for the scheduled payment on a flat loan', () => {
    const flat = { ...loan, remainingPrincipalVnd: '6000000', remainingTermMonths: 6, elapsedMonths: 6, calcMethod: 'FLAT_RATE' } as const
    expect(portfolioDebtTotals([flat], '80000')).toEqual({
      loanMonthlyDebtVnd: '1120000', otherMonthlyDebtVnd: '80000', totalMonthlyDebtVnd: '1200000',
    })
    expect(schedulePortfolioLoan({ ...flat, flatInterestBaseVnd: '15000000' }).monthlyPaymentVnd).toBe('1150000')
    expect(simulateDebtPayoffStrategies([flat], '6000000').flatRateLoanIds).toEqual(['A'])
  })

  it('keeps the contractual month-end payment day through February', () => {
    const actual = schedulePortfolioLoan({ ...loan, interestBasis: 'ACTUAL_365', disbursementDate: '2026-01-31', nextPaymentDay: 31 }, 0, '2026-01-31')
    expect(actual.schedule.map(month => [month.paymentDate, month.interestDays])).toEqual([
      ['2026-02-28', 28], ['2026-03-31', 31], ['2026-04-30', 30],
    ])
    const current = schedulePortfolioLoan({ ...loan, interestBasis: 'ACTUAL_365', nextPaymentDay: 15, annualRatePct: '36.5',
      remainingPrincipalVnd: '1000000', remainingTermMonths: 1 }, 0, '2026-01-01')
    expect(current.schedule[0]).toMatchObject({ paymentDate: '2026-01-15', interestDays: 14, interestVnd: '14000' })
  })

  it('orders avalanche by net marginal interest, including a jump after the promotion', () => {
    const promotion = { ...loan, id: 'B', annualRatePct: '0', rateType: 'PROMO_THEN_FLOATING',
      promoRemainingMonths: 2, postPromoAnnualRatePct: '30' } as const
    const result = simulateDebtPayoffStrategies([loan, promotion], '500000')
    expect(result.baseline.totalInterestVnd).toBe('85000')
    expect(result.avalanche.totalInterestVnd).toBe('60000')
    expect(result.avalanche.paidOff[0]).toEqual({ id: 'B', month: 2 })
    expect(result.snowball.totalInterestVnd).toBe('69875')
  })

  it('uses both elapsed months and month offset to locate the current fee', () => {
    const tiers = [{ throughMonths: 12, ratePct: '3' }, { throughMonths: 36, ratePct: '1' }]
    expect(resolveEarlySettlementFeePct(11, tiers, '0', 1)).toBe('3')
    expect(resolveEarlySettlementFeePct(11, tiers, '0', 2)).toBe('1')
    const result = simulateDebtPayoffStrategies([{ ...loan, remainingPrincipalVnd: '3000', minPrepaymentFeeVnd: '8' }], '500')
    expect(result.avalanche).toMatchObject({ totalInterestVnd: '50', totalFeesVnd: '8' })
  })

  it('uses rounded fees for affordability and counts monthly fees saved at early payoff', () => {
    const result = simulateDebtPayoffStrategies([{ ...loan, remainingPrincipalVnd: '20003', remainingTermMonths: 2,
      annualRatePct: '24', earlySettlementFeePct: '1', monthlyFeeVnd: '100' }], '10101')
    expect(result.avalanche).toMatchObject({ months: 1, totalInterestVnd: '400', totalFeesVnd: '200' })
    const feeOnly = simulateDebtPayoffStrategies([{ ...loan, remainingPrincipalVnd: '1200000', remainingTermMonths: 2,
      annualRatePct: '0', monthlyFeeVnd: '25000' }], '600000')
    expect(feeOnly.snowball).toMatchObject({ months: 1, totalFeesVnd: '25000' })
  })

  it('prioritizes avoided recurring fees and reports the actual closing month', () => {
    const fixed = { ...loan, remainingPrincipalVnd: '1000000', remainingTermMonths: 2 }
    const result = simulateDebtPayoffStrategies([{ ...fixed, monthlyFeeVnd: '100000', annualRatePct: '0' }, { ...fixed, id: 'B' }], '500000')
    expect(result.avalanche.totalPaidVnd).toBe('2115000')
    expect(result.avalanche.paidOff[0]).toEqual({ id: 'A', month: 1 })
    expect(simulateDebtPayoffStrategies([{ ...loan, remainingPrincipalVnd: '300', remainingTermMonths: 600,
      annualRatePct: '0', monthlyFeeVnd: '100' }], '0').baseline).toMatchObject({ months: 300, totalFeesVnd: '30000' })
  })

  it('separates this month’s stressed disposable from the job-loss runway at peak debt', () => {
    const promo = { ...loan, remainingPrincipalVnd: '1200000', remainingTermMonths: 2, annualRatePct: '0',
      rateType: 'PROMO_THEN_FLOATING', promoRemainingMonths: 1, postPromoAnnualRatePct: '100' } as const
    expect(simulatePortfolioStress({ monthlyIncomeVnd: '1500000', monthlyExpenseVnd: '400000', liquidSavingsVnd: '2120000' },
      [promo], { rateShockPct: '20', incomeDropPct: '0' })).toEqual({
      currentMonthlyDebtVnd: '600000', stressedCurrentMonthlyDebtVnd: '600000', stressedPeakDebtVnd: '660000',
      stressedMonthlyDisposableVnd: '500000', jobLossRunwayMonths: '2.00',
    })
    expect(portfolioPromoPaymentDelta(promo)).toBe('50000')
    expect(portfolioRatePaymentDelta(promo, '20')).toBe('10000')
    expect(schedulePortfolioLoan({ ...promo, promoRemainingMonths: 0 }, '20').monthlyPaymentVnd).toBe('720000')
  })

  it('adds the current promo cliff, minimum penalty and fixed costs to refinance math', () => {
    const result = simulateRefinanceBreakEven({
      remainingPrincipalVnd: '1200000', remainingTermMonths: 2, currentAnnualRatePct: '0',
      currentCalcMethod: 'FLAT_RATE', currentLaterRate: { afterMonths: 1, annualRatePct: '24' },
      earlySettlementFeePct: '0.2', minPrepaymentFeeVnd: '10000', newAnnualRatePct: '0',
      newUpfrontFeeRatePct: '1', newUpfrontFeeVnd: '18000',
    })
    expect(result).toMatchObject({ currentTotalRemainingPayableVnd: '1224000', newUpfrontFeeVnd: '30000',
      earlySettlementPenaltyVnd: '10000', netSavingsVnd: '-16000', recommendation: 'KEEP_CURRENT' })
    expect(result.settlementNote).toContain('tất toán')
  })

  it('uses the stated day basis for both sides of a refinance comparison', () => {
    const result = simulateRefinanceBreakEven({
      remainingPrincipalVnd: '1200000', remainingTermMonths: 1, currentAnnualRatePct: '11.75',
      newAnnualRatePct: '12', earlySettlementFeePct: '0', newInterestBasis: 'ACTUAL_365', comparisonDate: '2026-01-31',
    }, { verify: true })
    expect(result).toMatchObject({ newTotalPayableVnd: '1211047', netSavingsVnd: '703', verificationReceipt: { verified: true } })
  })
})
