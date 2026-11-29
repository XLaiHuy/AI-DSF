import Decimal from 'decimal.js'

Decimal.set({ precision: 40, rounding: Decimal.ROUND_HALF_UP })
export type InterestBasis = 'MONTHLY_12' | 'ACTUAL_365'
export type ScheduleRow = { month: number; paymentVnd: string; principalVnd: string; interestVnd: string; remainingBalanceVnd: string; feeVnd?: string; paymentDate?: string; interestDays?: number }
const money = (value: Decimal.Value) => new Decimal(value).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toFixed(0)
const pct = (value: Decimal.Value, places = 4) => new Decimal(value).toDecimalPlaces(places, Decimal.ROUND_HALF_UP).toFixed(places)

export function comparableFinancialFigures(values: readonly Decimal.Value[], operation: 'difference' | 'sum' = 'difference') {
  return values.flatMap((left, index) => values.slice(index + 1).map(right => operation === 'sum'
    ? new Decimal(left).plus(right).toFixed() : new Decimal(left).minus(right).abs().toFixed()))
}

export function loanRepaymentHeadroom(income: Decimal.Value, expenses: Decimal.Value, debt: Decimal.Value) {
  const monthlyIncome = new Decimal(income)
  const monthlyDebt = new Decimal(debt)
  const disposable = monthlyIncome.minus(expenses).minus(monthlyDebt)
  return {
    comfortableEmiVnd: Decimal.max(0, Decimal.min(monthlyIncome.mul('0.30').minus(monthlyDebt),
      disposable.minus(monthlyIncome.mul('0.20')))).toFixed(2, Decimal.ROUND_DOWN),
    safeEmiVnd: Decimal.max(0, Decimal.min(monthlyIncome.mul('0.35').minus(monthlyDebt), disposable)).toFixed(0, Decimal.ROUND_DOWN),
  }
}

export type EarlySettlementFeeTier = { throughMonths: number; ratePct: Decimal.Value }

export function resolveEarlySettlementFeePct(elapsedMonths: number, tiers?: readonly EarlySettlementFeeTier[], fallbackPct: Decimal.Value = '0') {
  if (!Number.isSafeInteger(elapsedMonths) || elapsedMonths < 0) throw new RangeError('Invalid elapsed months')
  return new Decimal(tiers?.find(tier => elapsedMonths <= tier.throughMonths)?.ratePct ?? fallbackPct).toFixed()
}

export function loanRateRequiresAnomalyReview(institutionType: string, ratePct: Decimal.Value, period: 'YEAR' | 'MONTH' = 'YEAR',
  referenceRatePct?: Decimal.Value | null, floatingMarginPct?: Decimal.Value | null) {
  const cap = institutionType === 'BANK' ? 45 : institutionType === 'FINANCE_COMPANY' ? 65 : null
  if (cap === null) return false
  const annualRate = new Decimal(ratePct).mul(period === 'MONTH' ? 12 : 1)
  return annualRate.gt(cap) || (referenceRatePct != null && new Decimal(referenceRatePct).plus(floatingMarginPct ?? 0).gt(cap))
}

export type LoanCalculation = { monthlyPaymentVnd: string; totalInterestVnd: string; totalPayableVnd: string; schedule: ScheduleRow[] }
export function reducingBalanceLoan(principal: Decimal.Value, annualRatePct: Decimal.Value, termMonths: number): LoanCalculation {
  return amortizeLoan(principal, annualRatePct, termMonths, 'REDUCING_BALANCE')
}

export function maxSafeLoanPrincipal(maxMonthlyPaymentVnd: Decimal.Value, annualRatePct: Decimal.Value, termMonths: number) {
  const budget = new Decimal(maxMonthlyPaymentVnd).floor()
  const rate = new Decimal(annualRatePct).div(1200)
  if (!budget.isFinite() || budget.lt(0) || !rate.isFinite() || rate.lt(0) || !Number.isInteger(termMonths) || termMonths < 1 || termMonths > 600) {
    throw new RangeError('Invalid loan affordability assumptions')
  }
  const annuityFactor = rate.isZero() ? new Decimal(termMonths) : new Decimal(1).minus(rate.plus(1).pow(-termMonths)).div(rate)
  const principal = budget.mul(annuityFactor).floor()
  if (principal.isZero()) return '0'
  const repayment = reducingBalanceLoan(principal, annualRatePct, termMonths)
  if (new Decimal(repayment.monthlyPaymentVnd).gt(budget)) throw new Error('Loan affordability verification failed')
  return principal.toFixed(0)
}

/** Equal-principal amortisation: principal is constant and interest declines monthly. */
export function decliningPrincipalLoan(principal: Decimal.Value, annualRatePct: Decimal.Value, termMonths: number): LoanCalculation {
  return amortizeLoan(principal, annualRatePct, termMonths, 'DECLINING_PRINCIPAL')
}

export function amortizeLoan(
  principal: Decimal.Value, annualRatePct: Decimal.Value, termMonths: number,
  method: 'REDUCING_BALANCE' | 'DECLINING_PRINCIPAL' | 'FLAT_RATE',
  options: { monthlyFeeVnd?: Decimal.Value; flatInterestBaseVnd?: Decimal.Value; laterRate?: { afterMonths: number; annualRatePct: Decimal.Value }; interestBasis?: InterestBasis; disbursementDate?: string; firstPaymentDate?: string; gracePeriodMonths?: number } = {},
): LoanCalculation {
  const principalInput = new Decimal(principal)
  const annualRateInput = new Decimal(annualRatePct)
  const monthlyFeeInput = new Decimal(options.monthlyFeeVnd ?? 0)
  const flatInterestBaseInput = new Decimal(options.flatInterestBaseVnd ?? principal)
  const laterRateInput = options.laterRate ? new Decimal(options.laterRate.annualRatePct) : undefined
  const gracePeriodMonths = options.gracePeriodMonths ?? 0
  if (!principalInput.isFinite() || !principalInput.gt(0) || !annualRateInput.isFinite() || annualRateInput.lt(0)
    || !monthlyFeeInput.isFinite() || monthlyFeeInput.lt(0) || !flatInterestBaseInput.isFinite() || !flatInterestBaseInput.gt(0)
    || !Number.isInteger(termMonths) || termMonths < 1 || termMonths > 600
    || !Number.isInteger(gracePeriodMonths) || gracePeriodMonths < 0 || gracePeriodMonths >= termMonths
    || (options.laterRate != null && (!Number.isInteger(options.laterRate.afterMonths) || options.laterRate.afterMonths < 1
      || options.laterRate.afterMonths >= termMonths || !laterRateInput?.isFinite() || laterRateInput.lt(0)))) {
    throw new RangeError('Loan amortisation inputs are outside the supported range')
  }
  const interestBasis = options.interestBasis ?? 'MONTHLY_12'
  if (interestBasis !== 'ACTUAL_365' && options.firstPaymentDate != null) {
    throw new RangeError('Custom first payment date is only supported for Actual/365')
  }
  const disbursementDate = interestBasis === 'ACTUAL_365' ? parseDate(options.disbursementDate) : undefined
  const firstPaymentDate = interestBasis === 'ACTUAL_365' && options.firstPaymentDate != null
    ? parseDate(options.firstPaymentDate, 'Actual/365 calculations require a valid first payment date')
    : undefined
  if (disbursementDate && firstPaymentDate) {
    const firstDays = daysBetween(disbursementDate, firstPaymentDate)
    if (firstDays < 1 || firstDays > 366) {
      throw new RangeError('First payment date must be between 1 and 366 days after disbursement')
    }
  }
  const dueDateForMonth = (month: number) => {
    if (month === 0) return disbursementDate!
    return firstPaymentDate ? addMonthsClamped(firstPaymentDate, month - 1) : addMonthsClamped(disbursementDate!, month)
  }
  const original = new Decimal(money(principal))
  const monthlyFee = new Decimal(money(options.monthlyFeeVnd ?? 0))
  const flatInterestBase = options.flatInterestBaseVnd == null ? original : new Decimal(money(options.flatInterestBaseVnd))
  const repaymentMonths = termMonths - gracePeriodMonths
  const principalPart = new Decimal(money(original.div(repaymentMonths)))
  let balance = original
  let monthlyRate = new Decimal(annualRatePct).div(1200)
  let regularPayment = new Decimal(0)
  let totalInterest = new Decimal(0)
  let totalPayable = new Decimal(0)
  const schedule: ScheduleRow[] = []
  for (let month = 1; month <= termMonths; month += 1) {
    const rateChangesNow = options.laterRate != null && month === options.laterRate.afterMonths + 1
    if (rateChangesNow) {
      monthlyRate = new Decimal(options.laterRate!.annualRatePct).div(1200)
    }
    const activeAnnualRate = options.laterRate && month > options.laterRate.afterMonths ? laterRateInput! : annualRateInput
    if (month > gracePeriodMonths && (month === gracePeriodMonths + 1 || rateChangesNow)) {
      const remaining = termMonths - month + 1
      regularPayment = interestBasis === 'ACTUAL_365'
        ? scheduledPaymentForRates(balance, periodRates(activeAnnualRate, dueDateForMonth, termMonths, month), remaining)
        : scheduledPayment(balance, monthlyRate, remaining)
    }
    const dueDate = interestBasis === 'ACTUAL_365' ? dueDateForMonth(month) : undefined
    const previousDate = interestBasis === 'ACTUAL_365' ? dueDateForMonth(month - 1) : undefined
    const interestDays = dueDate && previousDate ? daysBetween(previousDate, dueDate) : undefined
    const periodRate = interestBasis === 'ACTUAL_365'
      ? activeAnnualRate.mul(interestDays!).div(36500)
      : monthlyRate
    const interestBase = method === 'FLAT_RATE' && balance.gt(0) ? flatInterestBase : balance
    const interest = new Decimal(money(interestBase.mul(periodRate)))
    const principalPaid = month <= gracePeriodMonths
      ? new Decimal(0)
      : month === termMonths
        ? balance
        : Decimal.min(Decimal.max(method === 'REDUCING_BALANCE' ? regularPayment.sub(interest) : principalPart, 0), balance)
    const fee = balance.gt(0) ? monthlyFee : new Decimal(0)
    const payment = principalPaid.add(interest).add(fee)
    balance = balance.sub(principalPaid)
    totalInterest = totalInterest.add(interest)
    totalPayable = totalPayable.add(payment)
    schedule.push({ month, paymentVnd: money(payment), principalVnd: money(principalPaid), interestVnd: money(interest),
      remainingBalanceVnd: money(balance), ...(fee.gt(0) ? { feeVnd: money(fee) } : {}),
      ...(dueDate ? { paymentDate: formatDate(dueDate), interestDays } : {}) })
  }
  return { monthlyPaymentVnd: schedule[0]?.paymentVnd ?? '0', totalInterestVnd: money(totalInterest), totalPayableVnd: money(totalPayable), schedule }
}

export type RefinanceInput = {
  remainingPrincipalVnd: Decimal.Value
  remainingTermMonths: number
  currentAnnualRatePct: Decimal.Value
  currentCalcMethod?: Parameters<typeof amortizeLoan>[3]
  currentMonthlyFeeVnd?: Decimal.Value
  currentFlatInterestBaseVnd?: Decimal.Value
  earlySettlementFeePct: Decimal.Value
  newAnnualRatePct: Decimal.Value
  newCalcMethod?: Exclude<Parameters<typeof amortizeLoan>[3], 'FLAT_RATE'>
  newUpfrontFeeRatePct?: Decimal.Value
  newMonthlyFeeVnd?: Decimal.Value
  newTermMonths?: number
  newLaterRate?: NonNullable<Parameters<typeof amortizeLoan>[4]>['laterRate']
}

export function simulateRefinanceBreakEven(input: RefinanceInput, options?: { verify?: boolean }) {
  const { remainingTermMonths, earlySettlementFeePct, newUpfrontFeeRatePct = '0', newTermMonths = remainingTermMonths } = input
  const principal = new Decimal(money(input.remainingPrincipalVnd))
  const decimals = [input.currentAnnualRatePct, input.newAnnualRatePct, earlySettlementFeePct, newUpfrontFeeRatePct,
    input.currentMonthlyFeeVnd ?? '0', input.newMonthlyFeeVnd ?? '0', input.newLaterRate?.annualRatePct ?? '0'].map((value) => new Decimal(value))
  const flatBase = new Decimal(money(input.currentFlatInterestBaseVnd ?? principal))
  const horizon = Math.max(remainingTermMonths, newTermMonths)
  if (!principal.isFinite() || !principal.gt(0) || !flatBase.isFinite() || flatBase.lt(principal) || decimals.some((value) => !value.isFinite() || value.lt(0))
    || [remainingTermMonths, newTermMonths].some((term) => !Number.isInteger(term) || term < 1 || term > 600)) {
    throw new RangeError('Thông số khoản vay ngoài phạm vi tính toán.')
  }

  const current = amortizeLoan(principal, input.currentAnnualRatePct, remainingTermMonths, input.currentCalcMethod ?? 'REDUCING_BALANCE', {
    monthlyFeeVnd: input.currentMonthlyFeeVnd, flatInterestBaseVnd: flatBase,
  })
  const next = amortizeLoan(principal, input.newAnnualRatePct, newTermMonths, input.newCalcMethod ?? 'REDUCING_BALANCE', {
    monthlyFeeVnd: input.newMonthlyFeeVnd, laterRate: input.newLaterRate,
  })
  const earlyPenalty = new Decimal(money(principal.mul(earlySettlementFeePct).div(100)))
  const newUpfrontFee = new Decimal(money(principal.mul(newUpfrontFeeRatePct).div(100)))
  const switchCost = earlyPenalty.add(newUpfrontFee)
  const netSavings = new Decimal(current.totalPayableVnd).sub(next.totalPayableVnd).sub(switchCost)
  const interval = horizon <= 35 ? 1 : 12 * Math.ceil(horizon / (12 * 33))
  const comparisonPoints = [{ month: 0, currentCumulativeVnd: '0', refinanceCumulativeVnd: money(switchCost) }]
  let currentPaid = new Decimal(0)
  let refinancePaid = switchCost
  let breakEvenMonth: number | null = null
  for (let month = 1; month <= horizon; month += 1) {
    currentPaid = currentPaid.add(current.schedule[month - 1]?.paymentVnd ?? '0')
    refinancePaid = refinancePaid.add(next.schedule[month - 1]?.paymentVnd ?? '0')
    const crosses = netSavings.gt(0) && breakEvenMonth === null && currentPaid.gte(refinancePaid)
    if (crosses) breakEvenMonth = month
    if (month % interval === 0 || month === horizon || crosses) {
      comparisonPoints.push({ month, currentCumulativeVnd: money(currentPaid), refinanceCumulativeVnd: money(refinancePaid) })
    }
  }

  const recommendation = netSavings.lte(0) ? 'KEEP_CURRENT' : netSavings.lt(principal.div(100)) ? 'MARGINAL' : 'WORTH_REFINANCING'
  const result = {
    currentMonthlyPaymentVnd: current.monthlyPaymentVnd, currentTotalRemainingPayableVnd: current.totalPayableVnd,
    earlySettlementPenaltyVnd: money(earlyPenalty), newUpfrontFeeVnd: money(newUpfrontFee), totalSwitchCostVnd: money(switchCost),
    newMonthlyPaymentVnd: next.monthlyPaymentVnd, newTotalPayableVnd: next.totalPayableVnd,
    monthlySavingsVnd: money(new Decimal(current.monthlyPaymentVnd).sub(next.monthlyPaymentVnd)),
    breakEvenMonth, netSavingsVnd: money(netSavings), recommendation, comparisonPoints,
  } as const
  return { ...result, ...(options?.verify && { verificationReceipt: verifyRefinanceCalculation(principal, current, next, result) }) }
}

function scheduledPayment(balance: Decimal, monthlyRate: Decimal, months: number) {
  if (monthlyRate.isZero()) return new Decimal(money(balance.div(months)))
  const factor = monthlyRate.add(1).pow(months)
  return new Decimal(money(balance.mul(monthlyRate).mul(factor).div(factor.sub(1))))
}

function parseDate(value?: string, errorMessage = 'Actual/365 calculations require a valid disbursement date') {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/u.test(value)) throw new RangeError(errorMessage)
  const date = new Date(`${value}T00:00:00.000Z`)
  if (Number.isNaN(date.getTime()) || formatDate(date) !== value) throw new RangeError(errorMessage)
  return date
}

function formatDate(date: Date) { return date.toISOString().slice(0, 10) }
function addMonthsClamped(base: Date, months: number) {
  const day = base.getUTCDate()
  const result = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth() + months, 1))
  const lastDay = new Date(Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0)).getUTCDate()
  result.setUTCDate(Math.min(day, lastDay))
  return result
}
function daysBetween(start: Date, end: Date) { return Math.round((end.getTime() - start.getTime()) / 86400000) }
function periodRates(annualRate: Decimal, dueDateForMonth: (month: number) => Date, termMonths: number, startMonth: number) {
  return Array.from({ length: termMonths - startMonth + 1 }, (_, index) => {
    const month = startMonth + index
    const days = daysBetween(dueDateForMonth(month - 1), dueDateForMonth(month))
    return annualRate.mul(days).div(36500)
  })
}
function scheduledPaymentForRates(balance: Decimal, rates: Decimal[], months: number) {
  let discount = new Decimal(1)
  let factors = new Decimal(0)
  for (let index = 0; index < months; index += 1) {
    discount = discount.mul(rates[index].add(1))
    factors = factors.add(new Decimal(1).div(discount))
  }
  return factors.isZero() ? new Decimal(money(balance.div(months))) : new Decimal(money(balance.div(factors)))
}

/** Nominal annualized IRR for one net disbursement followed by repayments. */
export function effectiveLoanApr(principalNet: Decimal.Value, schedule: readonly ScheduleRow[]): string {
  const net = new Decimal(principalNet)
  if (!net.gt(0)) throw new RangeError('Net disbursement must be positive')
  const payments = schedule.map(({ paymentVnd }) => new Decimal(paymentVnd))
  if (payments.reduce((total, payment) => total.add(payment), new Decimal(0)).lte(net)) return '0.0000'
  if (schedule.some((row) => row.paymentDate && row.interestDays)) {
    const first = schedule[0]
    const baseDate = new Date(`${first.paymentDate}T00:00:00.000Z`)
    baseDate.setUTCDate(baseDate.getUTCDate() - (first.interestDays ?? 0))
    let previousDate = baseDate
    const periods = schedule.map(row => {
      const date = new Date(`${row.paymentDate}T00:00:00.000Z`)
      const days = daysBetween(previousDate, date)
      previousDate = date
      return days
    })
    const distinctPeriods = [...new Set(periods)]
    const dayFraction = new Decimal(1).div(365)
    const presentValue = (annualRate: Decimal) => {
      const dailyDiscount = annualRate.add(1).pow(dayFraction)
      const periodDiscounts = new Map(distinctPeriods.map(days => [days, dailyDiscount.pow(days)]))
      let value = new Decimal(0)
      for (let index = payments.length - 1; index >= 0; index -= 1) {
        value = value.add(payments[index]).div(periodDiscounts.get(periods[index])!)
      }
      return value
    }
    let low = new Decimal(0); let high = Decimal.sum(...payments).div(net).pow(365 / Math.max(1, (schedule.at(-1)?.interestDays ?? 30) * schedule.length)).sub(1)
    if (high.lt(1)) high = new Decimal(1)
    for (let step = 0; step < 32 && presentValue(high).gt(net); step += 1) high = high.mul(2)
    for (let iteration = 0; iteration < 160 && high.sub(low).gt('0.00000000001'); iteration += 1) {
      const middle = low.add(high).div(2)
      if (presentValue(middle).gt(net)) low = middle
      else high = middle
    }
    return pct(low.add(high).div(2).mul(100))
  }
  const presentValue = (monthlyRate: Decimal) => {
    const discount = monthlyRate.plus(1)
    let value = new Decimal(0)
    for (let index = payments.length - 1; index >= 0; index -= 1) value = value.add(payments[index]).div(discount)
    return value
  }
  let low = new Decimal(0)
  let high = Decimal.sum(...payments).div(net)
  for (let iteration = 0; iteration < 128 && high.sub(low).gt('0.00000000001'); iteration += 1) {
    const middle = low.add(high).div(2)
    if (presentValue(middle).gt(net)) low = middle
    else high = middle
  }
  return pct(low.add(high).mul(600))
}

/** Effective annual interest rate when the nominal APR compounds monthly. */
export function effectiveLoanEarFromApr(effectiveAprPct: Decimal.Value): string {
  const monthly = new Decimal(effectiveAprPct).div(1200)
  return pct(monthly.plus(1).pow(12).minus(1).times(100))
}

/** Pays the scheduled installment first, then closes the outstanding balance that month. */
export function simulateEarlySettlement(
  principalNet: Decimal.Value, schedule: readonly ScheduleRow[], settleAtMonth: number, feePct: Decimal.Value,
) {
  if (!Number.isInteger(settleAtMonth) || settleAtMonth < 1 || settleAtMonth > schedule.length) {
    throw new RangeError('Settlement month must be within the loan term')
  }
  const feeRate = new Decimal(feePct)
  if (!feeRate.isFinite() || feeRate.lt(0)) throw new RangeError('Settlement fee must be nonnegative')
  const scheduled = schedule[settleAtMonth - 1]
  const remainingPrincipal = new Decimal(scheduled.remainingBalanceVnd)
  const penaltyFeeVnd = money(remainingPrincipal.mul(feeRate).div(100))
  const exitPayment = new Decimal(scheduled.paymentVnd).add(remainingPrincipal).add(penaltyFeeVnd)
  const shortened = [...schedule.slice(0, settleAtMonth - 1), { ...scheduled, paymentVnd: money(exitPayment) }]
  return {
    month: settleAtMonth,
    penaltyFeeVnd,
    remainingPrincipalVnd: money(remainingPrincipal),
    totalPaidUntilExitVnd: money(Decimal.sum(...shortened.map(({ paymentVnd }) => paymentVnd))),
    effectiveAprAtExitPct: effectiveLoanApr(principalNet, shortened),
  }
}

export function summarizeAmortizationForChart(schedule: readonly ScheduleRow[], stressSchedule?: readonly ScheduleRow[]) {
  const stressByMonth = new Map(stressSchedule?.map(({ month, paymentVnd }) => [month, paymentVnd]))
  const points: (ScheduleRow & { stressPaymentVnd?: string })[] = []
  const step = schedule.length <= 36 ? 1 : 12
  for (let start = 0; start < schedule.length; start += step) {
    const bucket = schedule.slice(start, start + step)
    const closing = bucket[bucket.length - 1]
    const sum = (key: 'paymentVnd' | 'principalVnd' | 'interestVnd' | 'feeVnd') =>
      money(Decimal.sum(...bucket.map((row) => row[key] ?? 0)))
    const stress = bucket.map(({ month }) => stressByMonth.get(month))
    points.push({
      ...closing,
      ...(step > 1 ? { paymentVnd: sum('paymentVnd'), principalVnd: sum('principalVnd'),
        interestVnd: sum('interestVnd'), feeVnd: sum('feeVnd') } : {}),
      ...(stress.every((value) => value !== undefined) ? { stressPaymentVnd: money(Decimal.sum(...stress)) } : {}),
    })
  }
  return points
}

export function repaymentCostAbovePrincipal(totalPayable: Decimal.Value, principal: Decimal.Value) {
  return money(Decimal.max(0, new Decimal(totalPayable).sub(principal)))
}

function irr(cashflows: Decimal[], guess = new Decimal('0.02')) {
  let rate = guess
  for (let i = 0; i < 100; i += 1) {
    let value = cashflows[0]; let derivative = new Decimal(0)
    for (let t = 1; t < cashflows.length; t += 1) { value = value.add(cashflows[t].div(rate.add(1).pow(t))); derivative = derivative.sub(new Decimal(t).mul(cashflows[t]).div(rate.add(1).pow(t + 1))) }
    const next = rate.sub(value.div(derivative)); if (next.sub(rate).abs().lt('1e-14')) return next; rate = next
  }
  return rate
}
export type FlatRateCalculation = { principalNetVnd: string; monthlyPaymentVnd: string; totalPayableVnd: string; monthlyIrr: string; effectiveAprPct: string; effectiveEarPct: string }
export function flatRateLoan(principalNominal: Decimal.Value, upfrontFee: Decimal.Value, flatMonthlyRatePct: Decimal.Value, termMonths: number): FlatRateCalculation {
  const nominal = new Decimal(principalNominal); const net = nominal.sub(upfrontFee); const payment = nominal.div(termMonths).add(nominal.mul(flatMonthlyRatePct).div(100)); const roundedPayment = new Decimal(money(payment)); const monthlyIrr = irr([net, ...Array.from({ length: termMonths }, () => roundedPayment.neg())])
  return { principalNetVnd: money(net), monthlyPaymentVnd: money(roundedPayment), totalPayableVnd: money(roundedPayment.mul(termMonths)), monthlyIrr: monthlyIrr.toDecimalPlaces(8, Decimal.ROUND_HALF_UP).toFixed(8), effectiveAprPct: pct(monthlyIrr.mul(12).mul(100)), effectiveEarPct: pct(monthlyIrr.add(1).pow(12).sub(1).mul(100)) }
}

export type DtiAssessment = { dtiPct: string | null; disposableVnd: string; riskBand: 'SAFE' | 'MODERATE' | 'HIGH_PRESSURE' | 'CRITICAL_OVERLOAD' | 'UNAVAILABLE' }
export function assessDti(monthlyIncome: Decimal.Value, monthlyExpense: Decimal.Value, existingDebt: Decimal.Value, newPayment: Decimal.Value): DtiAssessment {
  const income = new Decimal(monthlyIncome)
  const debt = new Decimal(existingDebt).add(newPayment)
  const disposableVnd = money(income.sub(monthlyExpense).sub(debt))
  if (income.lte(0)) return { dtiPct: null, disposableVnd, riskBand: 'UNAVAILABLE' }
  const ratio = debt.div(income).mul(100)
  const riskBand = ratio.lte(35) ? 'SAFE' : ratio.lte(45) ? 'MODERATE' : ratio.lte(50) ? 'HIGH_PRESSURE' : 'CRITICAL_OVERLOAD'
  return { dtiPct: pct(ratio, 2), disposableVnd, riskBand }
}
export type FundCalculation = { totalContributedVnd: string; grossValueVnd: string; sellFeeVnd: string; taxVnd: string; netValueVnd: string; netProfitVnd: string }
export type RedemptionFeeTier = { throughMonths: number; ratePct: string }
export type FundOptions = { redemptionFeeTiers?: RedemptionFeeTier[]; effectiveAnnualYield?: boolean; taxFreeAfterMonths?: number }
export function compoundDca(initialVnd: Decimal.Value, monthlyContributionVnd: Decimal.Value, termMonths: number, annualReturnPct: Decimal.Value, sellFeePct: Decimal.Value, taxPct: Decimal.Value, options?: FundOptions): FundCalculation {
  const annualRate = new Decimal(annualReturnPct).div(100)
  const growth = options?.effectiveAnnualYield ? annualRate.add(1).pow(new Decimal(1).div(12)) : annualRate.div(12).add(1)
  let value = new Decimal(initialVnd)
  for (let month = 0; month < termMonths; month += 1) value = value.mul(growth).add(monthlyContributionVnd)
  const contributed = new Decimal(initialVnd).add(new Decimal(monthlyContributionVnd).mul(termMonths))
  const gross = new Decimal(money(value))
  let rawSellFee = gross.mul(sellFeePct).div(100)
  let taxableValue = gross
  if (options?.redemptionFeeTiers || options?.taxFreeAfterMonths !== undefined) {
    if (options.redemptionFeeTiers) rawSellFee = new Decimal(0)
    if (options.taxFreeAfterMonths !== undefined) taxableValue = new Decimal(0)
    let contribution = new Decimal(monthlyContributionVnd)
    for (let age = 0; age <= termMonths; age += 1) {
      const tier = options.redemptionFeeTiers?.find(({ throughMonths }) => age <= throughMonths)
      const lot = age === termMonths ? new Decimal(initialVnd).mul(growth.pow(age)) : contribution
      if (tier) rawSellFee = rawSellFee.add(lot.mul(tier.ratePct).div(100))
      if (options.taxFreeAfterMonths !== undefined && age < options.taxFreeAfterMonths) taxableValue = taxableValue.add(lot)
      contribution = contribution.mul(growth)
    }
  }
  const sellFee = new Decimal(money(rawSellFee))
  const tax = new Decimal(money(taxableValue.mul(taxPct).div(100)))
  const net = gross.sub(sellFee).sub(tax)
  return { totalContributedVnd: money(contributed), grossValueVnd: money(gross), sellFeeVnd: money(sellFee), taxVnd: money(tax), netValueVnd: money(net), netProfitVnd: money(net.sub(contributed)) }
}

export type ContributionOptions = FundOptions & { sellFeePct?: Decimal.Value; taxPct?: Decimal.Value }

export function requiredMonthlyContribution(targetVnd: Decimal.Value, initialVnd: Decimal.Value, termMonths: number,
  annualReturnPct: Decimal.Value, options?: ContributionOptions,
) {
  const target = new Decimal(targetVnd)
  const initial = new Decimal(initialVnd)
  const growth = new Decimal(annualReturnPct)
  const fee = new Decimal(options?.sellFeePct ?? 0)
  const tax = new Decimal(options?.taxPct ?? 0)
  const charges = [fee, tax, ...(options?.redemptionFeeTiers ?? []).map(item => new Decimal(item.ratePct))]
  if (!target.isFinite() || target.lt(0) || !initial.isFinite() || initial.lt(0) || !growth.isFinite() || growth.lte(-100) ||
    !Number.isInteger(termMonths) || termMonths < 1 || termMonths > 600 ||
    charges.some(charge => !charge.isFinite() || charge.lt(0)) ||
    Decimal.max(fee, ...charges.slice(2)).plus(tax).gte(100)) {
    throw new RangeError('Invalid contribution assumptions')
  }
  const reachesGoal = (contribution: Decimal) => new Decimal(compoundDca(
    initial, contribution, termMonths, growth, fee, tax, options,
  ).netValueVnd).gte(target)

  let low = new Decimal(0)
  if (reachesGoal(low)) return '0'
  let high = Decimal.max(1, target.div(termMonths).ceil())
  for (let expansion = 0; !reachesGoal(high); expansion += 1) {
    if (expansion === 64) throw new RangeError('Contribution exceeds the modeled range')
    high = high.mul(2)
  }
  while (high.minus(low).gt(1)) {
    const mid = high.plus(low).div(2).floor()
    if (mid.eq(low) || mid.eq(high)) throw new RangeError('Contribution exceeds whole-VND precision')
    if (reachesGoal(mid)) high = mid
    else low = mid
  }
  if (!reachesGoal(high)) throw new Error('Contribution verification failed')
  return high.toFixed(0)
}

export function openFundScenarioBands(
  initialVnd: Decimal.Value, monthlyContributionVnd: Decimal.Value, termMonths: number,
  baseRatePct: Decimal.Value, sellFeePct: Decimal.Value, taxPct: Decimal.Value, options?: FundOptions,
) {
  const base = new Decimal(baseRatePct)
  const calculate = (rate: Decimal) => ({
    annualReturnPct: rate.toFixed(),
    ...compoundDca(initialVnd, monthlyContributionVnd, termMonths, rate, sellFeePct, taxPct, options),
  })
  return {
    conservative: calculate(Decimal.max(1, base.sub('3.5'))),
    base: calculate(base),
    optimistic: calculate(base.add('3.5')),
  }
}

export const civilLoanAnnualRateCapPct = '20'
export const criminalLoanAnnualRateScreenPct = new Decimal(civilLoanAnnualRateCapPct).mul(5).toFixed()

export function actual365Interest(principalVnd: Decimal.Value, annualRatePct: Decimal.Value, days: number) {
  return money(new Decimal(principalVnd).mul(annualRatePct).mul(days).div(36500))
}

export function exceedsOverdueInterestCap(inTermRatePct: Decimal.Value, overdueRatePct: Decimal.Value) {
  const rate = new Decimal(inTermRatePct)
  return rate.gte(0) && new Decimal(overdueRatePct).gt(rate.mul('1.5'))
}

export type VerificationReceipt = { verified: boolean; checksPassed: string[]; dayCountNote: string }
export const monthlyDayCountNote = 'Mô phỏng theo kỳ tháng với lãi suất năm chia 12. Thông tư 14/2017/TT-NHNN quy đổi lãi theo số ngày thực tế trên cơ sở 365 ngày.'
export const actual365DayCountNote = 'Tính lãi theo số ngày thực tế trên cơ sở 365 ngày (Thông tư 14/2017/TT-NHNN).'

function receipt(checks: [string, boolean][], dayCountNote = monthlyDayCountNote): VerificationReceipt {
  return { verified: checks.every(([, ok]) => ok), checksPassed: checks.filter(([, ok]) => ok).map(([label]) => label),
    dayCountNote }
}

export function verifyLoanCalculation(
  principal: Decimal.Value, netPrincipal: Decimal.Value, schedule: readonly ScheduleRow[],
  effectiveAprPct: Decimal.Value, effectiveEarPct: Decimal.Value,
): VerificationReceipt {
  const net = new Decimal(netPrincipal)
  const apr = new Decimal(effectiveAprPct)
  const ear = new Decimal(effectiveEarPct)
  const isActual365 = schedule.length > 0 && schedule.every((row) => row.paymentDate != null && row.interestDays != null)
  const factor = apr.div(1200).plus(1)
  const annualRate = apr.div(100)
  const baseDate = isActual365 ? new Date(`${schedule[0].paymentDate}T00:00:00.000Z`) : undefined
  if (baseDate) baseDate.setUTCDate(baseDate.getUTCDate() - (schedule[0].interestDays ?? 0))
  let balance = new Decimal(principal)
  let discount = new Decimal(1)
  let npv = new Decimal(0)
  const cashflowsMatch = schedule.every((row, index) => {
    const payment = new Decimal(row.paymentVnd)
    const paid = new Decimal(row.principalVnd)
    const interest = new Decimal(row.interestVnd)
    const fee = new Decimal(row.feeVnd ?? '0')
    if (baseDate && row.paymentDate) {
      const days = (new Date(`${row.paymentDate}T00:00:00.000Z`).getTime() - baseDate.getTime()) / 86400000
      npv = npv.plus(payment.div(annualRate.plus(1).pow(new Decimal(days).div(365))))
    } else {
      discount = discount.mul(factor)
      npv = npv.plus(payment.div(discount))
    }
    balance = balance.minus(paid)
    return row.month === index + 1 && paid.gte(0) && interest.gte(0) && fee.gte(0) && balance.gte(0)
      && balance.eq(row.remainingBalanceVnd) && payment.eq(paid.plus(interest).plus(fee))
  })
  return receipt([
    ['Dòng tiền từng kỳ khớp gốc, lãi và phí', cashflowsMatch],
    ['Tổng tiền gốc trả đúng số tiền vay', cashflowsMatch && balance.isZero()],
    ['Dư nợ kỳ cuối bằng 0 đồng', schedule.at(-1)?.remainingBalanceVnd === '0'],
    ['Giá trị hiện tại khớp tiền thực nhận trong sai số 0,01%', net.gt(0) && npv.minus(net).abs().lte(net.times('0.0001'))],
    [
      isActual365 ? 'EAR không thấp hơn APR theo năm thực tế' : 'EAR khớp lãi suất ghép tháng và không thấp hơn APR',
      apr.gte(0) && ear.gte(apr) && (isActual365 ? (ear.eq(apr) || ear.eq(effectiveLoanEarFromApr(apr))) : ear.eq(effectiveLoanEarFromApr(apr))),
    ],
  ], isActual365 ? actual365DayCountNote : monthlyDayCountNote)
}

export function verifyInvestmentCalculation(result: FundCalculation): VerificationReceipt {
  const gross = new Decimal(result.grossValueVnd)
  const fee = new Decimal(result.sellFeeVnd)
  const tax = new Decimal(result.taxVnd)
  const net = new Decimal(result.netValueVnd)
  const contributed = new Decimal(result.totalContributedVnd)
  return receipt([
    ['Phí và thuế không âm', fee.gte(0) && tax.gte(0)],
    ['Giá trị ròng bằng giá trị gộp trừ phí và thuế', net.gte(0) && net.eq(gross.minus(fee).minus(tax))],
    ['Lãi ròng bằng giá trị ròng trừ vốn góp', contributed.gte(0) && net.minus(contributed).eq(result.netProfitVnd)],
  ])
}

export function verifyRefinanceCalculation(
  principalVnd: Decimal.Value, current: LoanCalculation, next: LoanCalculation,
  result: { totalSwitchCostVnd: string; netSavingsVnd: string; comparisonPoints: { currentCumulativeVnd: string; refinanceCumulativeVnd: string }[] },
): VerificationReceipt {
  const verifySchedule = (calc: LoanCalculation) => {
    const apr = effectiveLoanApr(principalVnd, calc.schedule)
    return verifyLoanCalculation(principalVnd, principalVnd, calc.schedule, apr, effectiveLoanEarFromApr(apr)).verified
  }
  const closing = result.comparisonPoints.at(-1)
  const nextCost = new Decimal(next.totalPayableVnd).plus(result.totalSwitchCostVnd)
  return receipt([
    ['Lịch trả nợ hiện tại đã được đối chiếu', verifySchedule(current)],
    ['Lịch trả nợ mới đã được đối chiếu', verifySchedule(next)],
    ['Dòng tiền cuối kỳ khớp tổng chi phí hai phương án',
      closing != null && new Decimal(closing.currentCumulativeVnd).eq(current.totalPayableVnd)
        && nextCost.eq(closing.refinanceCumulativeVnd)],
    ['Tiết kiệm ròng đã tính cả chi phí chuyển',
      new Decimal(current.totalPayableVnd).minus(nextCost).eq(result.netSavingsVnd)],
  ])
}
