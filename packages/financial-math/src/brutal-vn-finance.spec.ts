import { describe, expect, it } from 'vitest'
import Decimal from 'decimal.js'
import {
  amortizeLoan, assessDti, effectiveLoanApr, planTwoStageLifeGoal, resolveEarlySettlementFeePct, resolvePrepaymentFeeVnd,
  simulateDebtPayoffStrategies, simulateEarlySettlement, simulateRefinanceBreakEven, type LifeGoalPlanInput, type PortfolioLoan,
} from './index'

const basic: LifeGoalPlanInput = {
  goalType: 'CUSTOM', targetAmountVnd: '100000000', currentSavedVnd: '12000000',
  monthlyContributionVnd: '4000000', saveMonths: 12, expectedReturnPct: '0',
}
const loan: PortfolioLoan = {
  id: 'A', remainingPrincipalVnd: '12000000', remainingTermMonths: 2, annualRatePct: '12',
  rateType: 'FIXED', calcMethod: 'DECLINING_PRINCIPAL', interestBasis: 'MONTHLY_12',
}
const tiers = [{ throughMonths: 12, ratePct: '3' }, { throughMonths: 36, ratePct: '1' }]
const refinance = { remainingPrincipalVnd: '12000000', remainingTermMonths: 2, currentAnnualRatePct: '0',
  currentCalcMethod: 'DECLINING_PRINCIPAL' as const, currentLaterRate: { afterMonths: 1, annualRatePct: '24' },
  earlySettlementFeePct: '0', newAnnualRatePct: '0' }

describe('Vietnamese retail finance audit cases', () => {
  it.each([
    ['DECLINING_PRINCIPAL', ['4000000', '4160000', '4080000']],
    ['REDUCING_BALANCE', ['4000000', '4120396', '4120396']],
    ['FLAT_RATE', ['4000000', '4240000', '4240000']],
  ] as const)('reprices three installments for %s at month two', (method, payments) => {
    // Promo is zero. Then 2% a month on 8m and 4m, on the original 12m for flat,
    // or 8m × 0.02 / (1 - 1.02^-2) for the annuity before the final rounding adjustment.
    const result = amortizeLoan('12000000', 0, 3, method, { laterRate: { afterMonths: 1, annualRatePct: 24 } })
    expect(result.schedule.map(row => row.paymentVnd)).toEqual(payments)
  })

  it.each([
    ['2024-01-31', '2024-02-29', 29, '290000'],
    ['2023-01-31', '2023-02-28', 28, '280000'],
    ['2023-12-31', '2024-02-01', 32, '320000'],
    ['2024-02-29', '2024-03-31', 31, '310000'],
  ] as const)('accrues exactly %s to %s at VND 10,000/day', (disbursementDate, paymentDate, days, interestVnd) => {
    const result = amortizeLoan('10000000', '36.5', 1, 'DECLINING_PRINCIPAL',
      { interestBasis: 'ACTUAL_365', disbursementDate, firstPaymentDate: paymentDate })
    expect(result.schedule[0]).toMatchObject({ paymentDate, interestDays: days, interestVnd, remainingBalanceVnd: '0' })
  })

  it('reconciles net proceeds when a large fee is followed by a one-day first payment', () => {
    const result = amortizeLoan('1000000', '0', 2, 'DECLINING_PRINCIPAL', {
      interestBasis: 'ACTUAL_365', disbursementDate: '2024-01-01', firstPaymentDate: '2024-01-02',
    })
    const apr = new Decimal(effectiveLoanApr('400000', result.schedule)).div(100).add(1)
    const presentValue = result.schedule.reduce((value, row) => {
      const days = (Date.parse(row.paymentDate!) - Date.parse('2024-01-01')) / 86400000
      return value.add(new Decimal(row.paymentVnd).div(apr.pow(new Decimal(days).div(365))))
    }, new Decimal(0))
    expect(presentValue.toDecimalPlaces(2).toFixed(2)).toBe('400000.00')
  })

  it.each([
    [10, 2, '3'], [10, 3, '1'], [34, 2, '1'], [34, 3, '0.5'],
  ])('selects the fee after %i elapsed months plus %i payments', (elapsed, offset, expected) => {
    expect(resolveEarlySettlementFeePct(elapsed, tiers, '0.5', offset)).toBe(expected)
  })

  it.each([
    ['12000000', '1', '150000', '150000'],
    ['12000000', '2', '150000', '240000'],
    ['0', '3', '150000', '0'],
  ])('charges the fee floor on principal %s at %s%% with floor %s', (principal, pct, floor, expected) => {
    expect(resolvePrepaymentFeeVnd(principal, pct, floor)).toBe(expected)
  })

  it('settles after the contractual installment and charges a percentage on remaining principal', () => {
    const schedule = amortizeLoan('12000000', 12, 2, 'DECLINING_PRINCIPAL').schedule
    expect(simulateEarlySettlement('12000000', schedule, 1, '1.5')).toMatchObject({
      remainingPrincipalVnd: '6000000', penaltyFeeVnd: '90000', totalPaidUntilExitVnd: '12210000',
    })
  })

  it('deducts a 1% partial prepayment fee from the cash budget before reducing principal', () => {
    // After paying 6m principal and 120k interest, 4.04m of extra cash buys 4m principal + 40k fee.
    // Month two interest is 20k on the remaining 2m. Without extra cash it would be 60k.
    const result = simulateDebtPayoffStrategies([{ ...loan, earlySettlementFeePct: '1' }], '4040000')
    expect(result.baseline.totalInterestVnd).toBe('180000')
    expect(result.avalanche).toMatchObject({ months: 2, totalFeesVnd: '40000', totalInterestVnd: '140000', totalPaidVnd: '12180000' })
  })

  it('waives the minimum charge during an explicitly fee-free prepayment tier', () => {
    const result = simulateDebtPayoffStrategies([{
      ...loan, earlySettlementFeePct: '1', minPrepaymentFeeVnd: '200000',
      earlySettlementFeeTiers: [{ throughMonths: 12, ratePct: '0' }],
    }], '6200000')
    expect(result.avalanche).toMatchObject({ months: 1, totalFeesVnd: '0', totalInterestVnd: '120000' })
    expect(result.snowball).toMatchObject({ months: 1, totalFeesVnd: '0', totalInterestVnd: '120000' })
  })

  it('preserves the flat interest base after part of the original loan was repaid', () => {
    const flat = amortizeLoan('6000000', 12, 2, 'FLAT_RATE', { flatInterestBaseVnd: '12000000' })
    expect(flat.schedule.map(row => row.paymentVnd)).toEqual(['3120000', '3120000'])
  })

  it.each([
    ['70000', '50000'], ['120000', '0'], ['160000', '-40000'],
  ])('nets appraisal and registration of %s from current promo-cliff savings', (upfront, net) => {
    // Current total = 6m + (6m + 2% × 6m). New total = 12m + the cash switching costs.
    expect(simulateRefinanceBreakEven({ ...refinance, newUpfrontFeeVnd: upfront })).toMatchObject({
      currentTotalRemainingPayableVnd: '12120000', totalSwitchCostVnd: upfront, netSavingsVnd: net,
    })
  })

  it.each([
    ['3000000', '30.00', 'SAFE', '1000000'],
    ['3500000', '35.00', 'SAFE', '500000'],
    ['3501000', '35.01', 'MODERATE', '499000'],
    ['4501000', '45.01', 'HIGH_PRESSURE', '-501000'],
  ])('reconciles risk and cashflow at a monthly payment of %s', (payment, dtiPct, riskBand, disposableVnd) => {
    expect(assessDti('10000000', '6000000', '0', payment)).toEqual({ dtiPct, riskBand, disposableVnd })
  })

  it('inflates a 2.5B HOME to 2.575B, charges 51.5M closing, and caps borrowing at 1.93125B', () => {
    const result = planTwoStageLifeGoal({ goalType: 'HOME', targetAmountVnd: '2500000000', currentSavedVnd: '695250000',
      monthlyContributionVnd: '0', saveMonths: 12, expectedReturnPct: '0',
      borrow: { annualRatePct: '10', termMonths: 240, monthlyIncomeVnd: '80000000', monthlyExpenseVnd: '20000000' } })
    expect(result).toMatchObject({ assetPriceVnd: '2575000000', closingCostVnd: '51500000', targetWithCostsVnd: '2626500000',
      loanPrincipalVnd: '1931250000', loanToValuePct: '75.00', stressedAnnualRatePct: '12', feasible: true, maxSafeTargetVnd: '2500000000' })
  })

  it('charges 77M on-road for a 700M AUTO and therefore needs 252M cash at 75% LTV', () => {
    const input: LifeGoalPlanInput = { goalType: 'AUTO', targetAmountVnd: '700000000', currentSavedVnd: '240000000',
      monthlyContributionVnd: '0', saveMonths: 12, expectedReturnPct: '0',
      borrow: { annualRatePct: '8', termMonths: 120, monthlyIncomeVnd: '45000000', monthlyExpenseVnd: '10000000' } }
    expect(planTwoStageLifeGoal(input)).toMatchObject({ assetPriceVnd: '700000000', closingCostVnd: '77000000',
      loanPrincipalVnd: '537000000', withinLtv: false, withinDti: true, extraMonthlySavingNeededVnd: '1000000',
      delayMonthsNeeded: null, maxSafeTargetVnd: '666666668' })
    expect(planTwoStageLifeGoal({ ...input, monthlyContributionVnd: '1000000' }).feasible).toBe(true)
    expect(planTwoStageLifeGoal({ ...input, monthlyContributionVnd: '999999' }).feasible).toBe(false)
  })

  it('agrees on all three self-funded adjustments to bridge the same 40M gap', () => {
    expect(planTwoStageLifeGoal(basic)).toMatchObject({ feasible: false, projectedSavingsVnd: '60000000',
      loanPrincipalVnd: '40000000', extraMonthlySavingNeededVnd: '3333334', delayMonthsNeeded: 10, maxSafeTargetVnd: '60000000' })
    expect(planTwoStageLifeGoal({ ...basic, saveMonths: 21 }).feasible).toBe(false)
    expect(planTwoStageLifeGoal({ ...basic, saveMonths: 22 }).feasible).toBe(true)
  })

  it('compounds opening savings and end-of-month contributions separately', () => {
    // 10m × 1.01² + 2m × (1.01 + 1) = 14,221,000.
    expect(planTwoStageLifeGoal({ ...basic, currentSavedVnd: '10000000', monthlyContributionVnd: '2000000',
      saveMonths: 2, expectedReturnPct: '12' }).projectedSavingsVnd).toBe('14221000')
  })

  it('drops a loan at the exact month it finishes while counting the next month of overlapping debt', () => {
    const input: LifeGoalPlanInput = { ...basic, targetAmountVnd: '100000000', currentSavedVnd: '80000000',
      monthlyContributionVnd: '0', saveMonths: 1, borrow: { annualRatePct: '10', termMonths: 12,
        monthlyIncomeVnd: '10000000', monthlyExpenseVnd: '3000000', existingLoans: [loan] } }
    expect(planTwoStageLifeGoal(input)).toMatchObject({ withinDti: false, delayMonthsNeeded: 1 })
    expect(planTwoStageLifeGoal({ ...input, saveMonths: 2 })).toMatchObject({ feasible: true, stressedPeakDtiPct: '17.77' })
  })

  it('requires positive room in the budget even at low DTI and LTV', () => {
    const result = planTwoStageLifeGoal({ ...basic, currentSavedVnd: '99000000', monthlyContributionVnd: '0',
      borrow: { annualRatePct: '10', termMonths: 12, monthlyIncomeVnd: '10000000', monthlyExpenseVnd: '10050000' } })
    expect(result).toMatchObject({ withinLtv: true, withinDti: false, maxSafeTargetVnd: '99000000', delayMonthsNeeded: null })
  })

  it('includes a dated installment whose calendar due date overlaps stage two', () => {
    const result = planTwoStageLifeGoal({ ...basic, currentSavedVnd: '80000000', monthlyContributionVnd: '0',
      asOf: '2026-01-01', saveMonths: 1,
      borrow: { annualRatePct: '10', termMonths: 12, monthlyIncomeVnd: '20000000', monthlyExpenseVnd: '5000000',
        existingLoans: [{ ...loan, interestBasis: 'ACTUAL_365', remainingTermMonths: 1, disbursementDate: '2026-03-15' }] } })
    expect(result).toMatchObject({ withinDti: false, delayMonthsNeeded: 3 })
  })

  it('keeps one whole-dong payment for every installment with the final amount at or below it', () => {
    const input: LifeGoalPlanInput = { ...basic, targetAmountVnd: '2000000000', currentSavedVnd: '1000000000',
      monthlyContributionVnd: '0', borrow: { annualRatePct: '10', termMonths: 240, monthlyIncomeVnd: '31459607', monthlyExpenseVnd: '10000000' } }
    const result = planTwoStageLifeGoal(input)
    // Rounding the interest monthly, paying 11,010,861 leaves a balance. One dong more per month clears it.
    const finish = (payment: number) => {
      let balance = 1_000_000_000
      for (let month = 0; month < 240; month += 1) balance += Math.floor((balance + 50) / 100) - payment
      return balance
    }
    expect(finish(11_010_861)).toBeGreaterThan(0)
    expect(finish(11_010_862)).toBeLessThanOrEqual(0)
    expect(result).toMatchObject({ stressedPeakLoanPaymentVnd: '11010862', feasible: true })
    expect(planTwoStageLifeGoal({ ...input, targetAmountVnd: result.maxSafeTargetVnd }).feasible).toBe(true)
    expect(planTwoStageLifeGoal({ ...input, targetAmountVnd: String(Number(result.maxSafeTargetVnd) + 1) }).feasible).toBe(false)
  })

  it('leaves stage-two affordability unavailable for a self-funded purchase', () => {
    const result = planTwoStageLifeGoal({ ...basic, currentSavedVnd: '120000000',
      borrow: { annualRatePct: '10', termMonths: 12, monthlyIncomeVnd: '20000000',
        monthlyExpenseVnd: '10000000', otherMonthlyDebtVnd: '12000000' } })
    expect(result).toMatchObject({ feasible: true, loanPrincipalVnd: '0', stressedPeakDtiPct: null, stressedPeakLoanPaymentVnd: '0' })
  })

  it('halts at 600 saving months even if month 601 would buy the target', () => {
    expect(planTwoStageLifeGoal({ ...basic, currentSavedVnd: '0', targetAmountVnd: '601000000',
      monthlyContributionVnd: '1000000', saveMonths: 600 })).toMatchObject({ feasible: false, delayMonthsNeeded: null, maxSafeTargetVnd: '600000000' })
  })

  it.each([601, 0, 8.5])('rejects unsupported saving duration %s', months => {
    expect(() => planTwoStageLifeGoal({ ...basic, saveMonths: months })).toThrow(RangeError)
  })
})
