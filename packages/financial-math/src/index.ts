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

export function financialProfileDraftTotals(input: {
  incomeVnd: string; expenseVnd: string; debtVnd: string; trackedDebtVnd?: string
}) {
  const amount = (value: string) => /^[0-9]{1,16}(?:[.,][0-9]{1,2})?$/.test(value) ? new Decimal(value.replace(',', '.')) : null
  const income = amount(input.incomeVnd)
  const expense = amount(input.expenseVnd)
  const otherDebt = amount(input.debtVnd || (input.trackedDebtVnd == null ? '' : '0'))
  const debt = otherDebt?.add(input.trackedDebtVnd ?? 0)
  return {
    debtVnd: debt?.toFixed(2) ?? null,
    disposableVnd: income && expense && debt ? income.sub(expense).sub(debt).toFixed(2) : null,
    dtiPct: income?.gt(0) && debt ? debt.mul(100).div(income).toFixed(2) : null,
  }
}

export type EarlySettlementFeeTier = { throughMonths: number; ratePct: Decimal.Value }

export function resolveEarlySettlementFeePct(elapsedMonths: number, tiers?: readonly EarlySettlementFeeTier[],
  fallbackPct: Decimal.Value = '0', monthOffset = 0) {
  if ([elapsedMonths, monthOffset].some(month => !Number.isSafeInteger(month) || month < 0)) throw new RangeError('Invalid elapsed months')
  return new Decimal(tiers?.find(tier => elapsedMonths + monthOffset <= tier.throughMonths)?.ratePct ?? fallbackPct).toFixed()
}

export function resolvePrepaymentFeeVnd(principalVnd: Decimal.Value, ratePct: Decimal.Value, minFeeVnd: Decimal.Value = '0') {
  const principal = new Decimal(principalVnd)
  if (principal.lte(0)) return '0'
  return money(Decimal.max(minFeeVnd, principal.mul(ratePct).div(100)))
}

export function loanRateRequiresAnomalyReview(institutionType: string, ratePct: Decimal.Value, period: 'YEAR' | 'MONTH' = 'YEAR',
  referenceRatePct?: Decimal.Value | null, floatingMarginPct?: Decimal.Value | null) {
  const cap = institutionType === 'BANK' ? 45 : institutionType === 'FINANCE_COMPANY' ? 65 : null
  if (cap === null) return false
  const annualRate = new Decimal(ratePct).mul(period === 'MONTH' ? 12 : 1)
  return annualRate.gt(cap) || (referenceRatePct != null && new Decimal(referenceRatePct).plus(floatingMarginPct ?? 0).gt(cap))
}

export function annualizeLoanRatePct(ratePct: Decimal.Value, period: 'YEAR' | 'MONTH') {
  return new Decimal(ratePct).mul(period === 'MONTH' ? 12 : 1).toFixed()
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
  options: { monthlyFeeVnd?: Decimal.Value; flatInterestBaseVnd?: Decimal.Value; laterRate?: { afterMonths: number; annualRatePct: Decimal.Value }; interestBasis?: InterestBasis; disbursementDate?: string; firstPaymentDate?: string; paymentDay?: number; gracePeriodMonths?: number } = {},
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
  if (interestBasis !== 'ACTUAL_365' && (options.firstPaymentDate != null || options.paymentDay != null)) {
    throw new RangeError('Custom first payment date is only supported for Actual/365')
  }
  if (options.paymentDay != null && (!Number.isInteger(options.paymentDay) || options.paymentDay < 1 || options.paymentDay > 31)) {
    throw new RangeError('Invalid payment day')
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
    if (month === 1 && firstPaymentDate) return firstPaymentDate
    return firstPaymentDate
      ? addMonthsClamped(firstPaymentDate, month - 1, options.paymentDay)
      : addMonthsClamped(disbursementDate!, month, options.paymentDay)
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
  currentInterestBasis?: InterestBasis
  comparisonDate?: string
  currentMonthlyFeeVnd?: Decimal.Value
  currentFlatInterestBaseVnd?: Decimal.Value
  currentLaterRate?: NonNullable<Parameters<typeof amortizeLoan>[4]>['laterRate']
  earlySettlementFeePct: Decimal.Value
  minPrepaymentFeeVnd?: Decimal.Value
  newAnnualRatePct: Decimal.Value
  newCalcMethod?: Exclude<Parameters<typeof amortizeLoan>[3], 'FLAT_RATE'>
  newInterestBasis?: InterestBasis
  newUpfrontFeeRatePct?: Decimal.Value
  newUpfrontFeeVnd?: Decimal.Value
  newMonthlyFeeVnd?: Decimal.Value
  newTermMonths?: number
  newLaterRate?: NonNullable<Parameters<typeof amortizeLoan>[4]>['laterRate']
}

export function simulateRefinanceBreakEven(input: RefinanceInput, options?: { verify?: boolean }) {
  const { remainingTermMonths, earlySettlementFeePct, newUpfrontFeeRatePct = '0', newTermMonths = remainingTermMonths } = input
  const principal = new Decimal(money(input.remainingPrincipalVnd))
  const decimals = [input.currentAnnualRatePct, input.newAnnualRatePct, earlySettlementFeePct, newUpfrontFeeRatePct,
    input.currentMonthlyFeeVnd ?? '0', input.newMonthlyFeeVnd ?? '0', input.newLaterRate?.annualRatePct ?? '0',
    input.newUpfrontFeeVnd ?? '0', input.minPrepaymentFeeVnd ?? '0'].map((value) => new Decimal(value))
  const flatBase = new Decimal(money(input.currentFlatInterestBaseVnd ?? principal))
  const horizon = Math.max(remainingTermMonths, newTermMonths)
  if (!principal.isFinite() || !principal.gt(0) || !flatBase.isFinite() || flatBase.lt(principal) || decimals.some((value) => !value.isFinite() || value.lt(0))
    || [remainingTermMonths, newTermMonths].some((term) => !Number.isInteger(term) || term < 1 || term > 600)) {
    throw new RangeError('Thông số khoản vay ngoài phạm vi tính toán.')
  }

  const comparisonDate = input.comparisonDate ?? portfolioToday()
  const current = amortizeLoan(principal, input.currentAnnualRatePct, remainingTermMonths, input.currentCalcMethod ?? 'REDUCING_BALANCE', {
    monthlyFeeVnd: input.currentMonthlyFeeVnd, flatInterestBaseVnd: flatBase, laterRate: input.currentLaterRate,
    disbursementDate: comparisonDate, interestBasis: input.currentInterestBasis,
  })
  const next = amortizeLoan(principal, input.newAnnualRatePct, newTermMonths, input.newCalcMethod ?? 'REDUCING_BALANCE', {
    monthlyFeeVnd: input.newMonthlyFeeVnd, laterRate: input.newLaterRate,
    disbursementDate: comparisonDate, interestBasis: input.newInterestBasis,
  })
  const earlyPenalty = new Decimal(resolvePrepaymentFeeVnd(principal, earlySettlementFeePct, input.minPrepaymentFeeVnd))
  const newUpfrontFee = new Decimal(money(principal.mul(newUpfrontFeeRatePct).div(100).add(input.newUpfrontFeeVnd ?? 0)))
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
    ...(input.currentCalcMethod === 'FLAT_RATE' && { settlementNote:
      'Khoản vay tính lãi phẳng có thể có số tiền tất toán riêng. Hãy xin xác nhận dư nợ, lãi còn phải trả và phí tất toán tại ngày chuyển khoản vay.' }),
  } as const
  return { ...result, ...(options?.verify && { verificationReceipt: verifyRefinanceCalculation(principal, current, next, result) }) }
}

export type PortfolioLoan = {
  id: string
  remainingPrincipalVnd: Decimal.Value
  remainingTermMonths: number
  elapsedMonths?: number
  disbursementDate?: string | null
  annualRatePct: Decimal.Value
  rateType: 'FIXED' | 'FLOATING' | 'PROMO_THEN_FLOATING'
  promoRemainingMonths?: number | null
  postPromoAnnualRatePct?: Decimal.Value | null
  calcMethod: Parameters<typeof amortizeLoan>[3]
  flatInterestBaseVnd?: Decimal.Value | null
  interestBasis: InterestBasis
  monthlyFeeVnd?: Decimal.Value
  earlySettlementFeePct?: Decimal.Value
  earlySettlementFeeTiers?: readonly EarlySettlementFeeTier[] | null
  minPrepaymentFeeVnd?: Decimal.Value
  nextPaymentDay?: number | null
}

const vietnamDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit' })
const portfolioToday = () => vietnamDate.format(new Date())

export function schedulePortfolioLoan(loan: PortfolioLoan, rateShockPct: Decimal.Value = '0', asOf = portfolioToday()) {
  const shock = new Decimal(rateShockPct)
  const promo = loan.promoRemainingMonths
  const expired = loan.rateType === 'PROMO_THEN_FLOATING' && promo === 0
  const isFloating = loan.rateType === 'FLOATING' || expired
  const currentRate = expired ? loan.postPromoAnnualRatePct ?? loan.annualRatePct : loan.annualRatePct
  const initialRate = isFloating ? Decimal.max(0, new Decimal(currentRate).add(shock)) : currentRate
  const laterRate = loan.rateType === 'PROMO_THEN_FLOATING' && promo != null && promo > 0 && promo < loan.remainingTermMonths && loan.postPromoAnnualRatePct != null
    ? { afterMonths: promo, annualRatePct: Decimal.max(0, new Decimal(loan.postPromoAnnualRatePct).add(shock)) } : undefined
  let timing: Parameters<typeof amortizeLoan>[4] = { interestBasis: loan.interestBasis }
  if (loan.interestBasis === 'ACTUAL_365') {
    const today = parseDate(asOf)
    const disbursed = loan.disbursementDate ? parseDate(loan.disbursementDate) : null
    const paymentDay = loan.nextPaymentDay ?? disbursed?.getUTCDate()
    const elapsed = loan.elapsedMonths ?? 0
    const lastPayment = disbursed ? addMonthsClamped(disbursed, elapsed, elapsed ? paymentDay : undefined) : null
    const nextFromContract = lastPayment ? addMonthsClamped(lastPayment, 1, paymentDay) : null
    if (lastPayment && nextFromContract && nextFromContract >= today) {
      timing = { ...timing, disbursementDate: formatDate(lastPayment), firstPaymentDate: formatDate(nextFromContract), paymentDay }
    } else {
      const inMonth = addMonthsClamped(today, 0, paymentDay)
      const next = inMonth > today ? inMonth : addMonthsClamped(today, 1, paymentDay)
      timing = { ...timing, disbursementDate: formatDate(today), firstPaymentDate: formatDate(next), paymentDay }
    }
  }
  const flatInterestBaseVnd = loan.calcMethod === 'FLAT_RATE' ? loan.flatInterestBaseVnd
    ?? new Decimal(loan.remainingPrincipalVnd).mul(loan.remainingTermMonths + (loan.elapsedMonths ?? 0)).div(loan.remainingTermMonths) : undefined
  return amortizeLoan(loan.remainingPrincipalVnd, initialRate, loan.remainingTermMonths, loan.calcMethod,
    { ...timing, laterRate, flatInterestBaseVnd, monthlyFeeVnd: loan.monthlyFeeVnd })
}

export function portfolioDebtTotals(loans: readonly PortfolioLoan[], otherDebtVnd: Decimal.Value = '0', asOf = portfolioToday()) {
  const loanDebt = loans.reduce((sum, loan) => sum.add(schedulePortfolioLoan(loan, 0, asOf).monthlyPaymentVnd), new Decimal(0))
  return { loanMonthlyDebtVnd: loanDebt.toFixed(), otherMonthlyDebtVnd: new Decimal(otherDebtVnd).toFixed(),
    totalMonthlyDebtVnd: loanDebt.add(otherDebtVnd).toFixed() }
}

export function portfolioRatePaymentDelta(loan: PortfolioLoan, rateShockPct: Decimal.Value, asOf = portfolioToday()) {
  const current = schedulePortfolioLoan(loan, 0, asOf).schedule
  const stressed = schedulePortfolioLoan(loan, rateShockPct, asOf).schedule
  const month = loan.rateType === 'PROMO_THEN_FLOATING' ? loan.promoRemainingMonths ?? 0 : 0
  return month >= current.length ? '0' : money(new Decimal(stressed[month].paymentVnd).sub(current[month].paymentVnd))
}

export function portfolioPromoPaymentDelta(loan: PortfolioLoan, asOf = portfolioToday()) {
  const schedule = schedulePortfolioLoan(loan, 0, asOf).schedule
  const month = loan.promoRemainingMonths ?? 0
  return !month || month >= schedule.length ? '0' : money(new Decimal(schedule[month].paymentVnd).sub(schedule[month - 1].paymentVnd))
}

type PortfolioProfile = {
  monthlyIncomeVnd?: Decimal.Value | null
  monthlyExpenseVnd?: Decimal.Value | null
  liquidSavingsVnd?: Decimal.Value | null
  otherMonthlyDebtVnd?: Decimal.Value | null
}

export function simulatePortfolioStress(profile: PortfolioProfile, loans: readonly PortfolioLoan[],
  { rateShockPct, incomeDropPct, asOf = portfolioToday() }: { rateShockPct: Decimal.Value; incomeDropPct: Decimal.Value; asOf?: string }) {
  const incomeDrop = new Decimal(incomeDropPct)
  if (!incomeDrop.isFinite() || incomeDrop.lt(0) || incomeDrop.gt(100)) throw new RangeError('Invalid income shock')
  const other = new Decimal(profile.otherMonthlyDebtVnd ?? 0)
  const current = portfolioDebtTotals(loans, other, asOf)
  const schedules = loans.map(loan => schedulePortfolioLoan(loan, rateShockPct, asOf).schedule)
  const horizon = Math.max(1, ...schedules.map(schedule => schedule.length))
  const stressedByMonth = Array.from({ length: horizon }, (_, month) =>
    schedules.reduce((sum, schedule) => sum.add(schedule[month]?.paymentVnd ?? 0), other))
  const peak = Decimal.max(...stressedByMonth)
  const commitments = profile.monthlyExpenseVnd == null ? null : peak.add(profile.monthlyExpenseVnd)
  const disposable = profile.monthlyExpenseVnd != null && profile.monthlyIncomeVnd != null
    ? new Decimal(profile.monthlyIncomeVnd).mul(new Decimal(1).sub(incomeDrop.div(100)))
      .sub(profile.monthlyExpenseVnd).sub(stressedByMonth[0]) : null
  return {
    currentMonthlyDebtVnd: current.totalMonthlyDebtVnd,
    stressedCurrentMonthlyDebtVnd: stressedByMonth[0].toFixed(), stressedPeakDebtVnd: peak.toFixed(),
    stressedMonthlyDisposableVnd: disposable?.toFixed() ?? null,
    jobLossRunwayMonths: commitments?.gt(0) && profile.liquidSavingsVnd != null
      ? new Decimal(profile.liquidSavingsVnd).div(commitments).toFixed(2) : null,
  }
}

function payoffRows(loan: PortfolioLoan, asOf: string) {
  const schedule = schedulePortfolioLoan(loan, 0, asOf).schedule
  const end = schedule.findIndex(row => row.remainingBalanceVnd === '0')
  return (end < 0 ? schedule : schedule.slice(0, end + 1)).map(row => {
    const rate = loan.rateType === 'PROMO_THEN_FLOATING' && row.month > (loan.promoRemainingMonths ?? Infinity)
      ? loan.postPromoAnnualRatePct ?? loan.annualRatePct : loan.annualRatePct
    const fee = new Decimal(row.feeVnd ?? 0)
    const payment = new Decimal(row.paymentVnd)
    return {
      payment, paymentAfterFee: payment.sub(fee), principal: new Decimal(row.principalVnd), fee,
      rate: new Decimal(rate).mul(row.interestDays ?? 1).div(row.interestDays == null ? 1200 : 36500),
      flatInterest: loan.calcMethod === 'FLAT_RATE' ? new Decimal(row.interestVnd) : undefined,
    }
  })
}

type PayoffPlan = { loan: PortfolioLoan; rows: ReturnType<typeof payoffRows>; balance: Decimal }
type PayoffCost = { interest: Decimal; fees: Decimal }
type PayoffAccount = PayoffPlan & { scheduleType: number; future: PayoffCost }

function scheduledDue(account: PayoffPlan, balance: Decimal, index: number) {
  const row = account.rows[index]
  const interest = row.flatInterest ?? balance.mul(row.rate).toDecimalPlaces(0)
  const expectedPrincipal = account.loan.calcMethod === 'REDUCING_BALANCE' ? row.paymentAfterFee.sub(interest) : row.principal
  const principal = index === account.rows.length - 1 ? balance : Decimal.min(balance, Decimal.max(0, expectedPrincipal))
  return { principal, interest, fee: row.fee }
}

function futureCost(account: PayoffPlan, balance: Decimal, from: number): PayoffCost {
  let interest = new Decimal(0)
  let index = from
  const { rows, loan } = account
  const annuity = loan.calcMethod === 'REDUCING_BALANCE'
  while (index < rows.length && balance.gt(0)) {
    const row = rows[index++]
    const accrued = row.flatInterest ?? balance.mul(row.rate).toDecimalPlaces(0)
    interest = interest.add(accrued)
    const principal = annuity ? row.paymentAfterFee.sub(accrued) : row.principal
    if (principal.gte(balance)) break
    if (principal.gt(0)) balance = balance.sub(principal)
  }
  return { interest, fees: rows[0].fee.mul(index - from) }
}

function prepayment(account: PayoffAccount, budget: Decimal, month: number, projections: Map<string, PayoffCost>) {
  const { loan, balance } = account
  if (balance.isZero() || budget.lte(0)) return
  const rate = resolveEarlySettlementFeePct(loan.elapsedMonths ?? 0, loan.earlySettlementFeeTiers ?? undefined, loan.earlySettlementFeePct, month)
  const minimum = new Decimal(money(loan.minPrepaymentFeeVnd ?? 0))
  const bound = Decimal.min(balance, budget.div(new Decimal(rate).div(100).add(1)), budget.sub(minimum)).floor()
  const upper = Decimal.min(balance, bound.add(1))
  const penalty = (principal: Decimal) => new Decimal(resolvePrepaymentFeeVnd(principal, rate, minimum))
  const principal = upper.add(penalty(upper)).lte(budget) ? upper : bound
  if (principal.lte(0)) return
  if (loan.calcMethod === 'FLAT_RATE' && !principal.eq(balance)) return
  const fee = penalty(principal)
  const nextBalance = balance.sub(principal)
  const key = `${account.scheduleType}:${nextBalance.toFixed()}`
  let updated = projections.get(key)
  if (!updated) {
    updated = futureCost(account, nextBalance, month)
    projections.set(key, updated)
  }
  const interestSaved = account.future.interest.sub(updated.interest)
  const netSaved = interestSaved.sub(fee).add(account.future.fees).sub(updated.fees)
  if (netSaved.lt(0)) return
  return { principal, fee, updated, annualNetRate: netSaved.div(principal).mul(1200).div(account.rows.length - month) }
}

function payoffResult(months: number, interest: Decimal, fees: Decimal, principal: Decimal,
  paidOff: { id: string; month: number }[]) {
  return { months, totalInterestVnd: money(interest), totalFeesVnd: money(fees),
    totalPaidVnd: money(principal.add(interest).add(fees)), paidOff }
}

function acceleratePayoff(plans: readonly PayoffAccount[], extra: Decimal, strategy: 'avalanche' | 'snowball') {
  const accounts = plans.map(account => ({ ...account }))
  const principal = accounts.reduce((sum, account) => sum.add(account.balance), new Decimal(0))
  const paidOff: { id: string; month: number }[] = []
  let interest = new Decimal(0)
  let fees = new Decimal(0)
  let months = 0
  const horizon = Math.max(0, ...accounts.map(account => account.rows.length))
  for (let month = 1; month <= horizon && paidOff.length < accounts.length; month += 1) {
    const active = accounts.filter(account => account.balance.gt(0))
    let freed = new Decimal(0)
    for (const account of accounts) {
      const { balance, rows } = account
      const row = rows[month - 1]
      if (balance.isZero()) {
        freed = freed.add((row ?? rows.at(-1))?.payment ?? 0)
        continue
      }
      const due = scheduledDue(account, balance, month - 1)
      interest = interest.add(due.interest)
      fees = fees.add(due.fee)
      freed = freed.add(Decimal.max(0, row.payment.sub(due.principal).sub(due.interest).sub(due.fee)))
      account.balance = balance.sub(due.principal)
      account.future = { interest: account.future.interest.sub(due.interest), fees: account.future.fees.sub(due.fee) }
    }
    const available = extra.add(freed)
    let budget = available
    const projections = new Map<string, PayoffCost>()
    const stableOrder = (a: PayoffAccount, b: PayoffAccount) => a.loan.id.localeCompare(b.loan.id)
    const rank = strategy === 'snowball'
      ? active.sort((a, b) => a.balance.cmp(b.balance) || stableOrder(a, b)).map(account => ({ account, offer: undefined }))
      : active.flatMap(account => {
        const offer = prepayment(account, available, month, projections)
        return offer ? [{ account, offer }] : []
      }).sort((a, b) => b.offer.annualNetRate.cmp(a.offer.annualNetRate) || stableOrder(a.account, b.account))
    for (const { account, offer } of rank) {
      if (budget.lte(0)) break
      const selected = offer && budget.eq(available) ? offer : prepayment(account, budget, month, projections)
      if (!selected) continue
      budget = budget.sub(selected.principal).sub(selected.fee)
      fees = fees.add(selected.fee)
      account.balance = account.balance.sub(selected.principal)
      account.future = selected.updated
    }
    for (const account of active) if (account.balance.isZero()) paidOff.push({ id: account.loan.id, month })
    months = month
  }
  return payoffResult(months, interest, fees, principal, paidOff)
}

export function simulateDebtPayoffStrategies(loans: readonly PortfolioLoan[], extraMonthlyBudgetVnd: Decimal.Value, asOf = portfolioToday()) {
  const extra = new Decimal(money(extraMonthlyBudgetVnd))
  if (!extra.isFinite() || extra.lt(0)) throw new RangeError('Invalid extra monthly debt budget')
  const schedules = new Map<string, number>()
  const plans = loans.map(loan => {
    const plan = { loan, rows: payoffRows(loan, asOf), balance: new Decimal(money(loan.remainingPrincipalVnd)) }
    const signature = JSON.stringify([loan.calcMethod, plan.rows])
    const scheduleType = schedules.get(signature) ?? schedules.size
    schedules.set(signature, scheduleType)
    return { ...plan, scheduleType, future: futureCost(plan, plan.balance, 0) }
  })
  const payoffOrder = plans.map(plan => ({ id: plan.loan.id, month: plan.rows.length }))
    .sort((a, b) => a.month - b.month || a.id.localeCompare(b.id))
  const principal = plans.reduce((sum, account) => sum.add(account.balance), new Decimal(0))
  const totals = plans.reduce((total, account) => {
    const cost = account.future
    return { interest: total.interest.add(cost.interest), fees: total.fees.add(cost.fees) }
  }, { interest: new Decimal(0), fees: new Decimal(0) })
  const baseline = payoffResult(payoffOrder.at(-1)?.month ?? 0, totals.interest, totals.fees, principal, payoffOrder)
  return { baseline,
    avalanche: extra.isZero() ? baseline : acceleratePayoff(plans, extra, 'avalanche'),
    snowball: extra.isZero() ? baseline : acceleratePayoff(plans, extra, 'snowball'),
    flatRateLoanIds: loans.filter(loan => loan.calcMethod === 'FLAT_RATE').map(loan => loan.id),
  }
}

export const lifeGoalDefaults = {
  HOME: { maxLtvPct: '75', closingCostPct: '2', annualInflationPct: '3' },
  AUTO: { maxLtvPct: '75', closingCostPct: '11', annualInflationPct: '0' },
  HOME_RENOVATION: { maxLtvPct: '70', closingCostPct: '0', annualInflationPct: '0' },
  BUSINESS: { maxLtvPct: '60', closingCostPct: '0', annualInflationPct: '0' },
  CUSTOM: { maxLtvPct: '50', closingCostPct: '0', annualInflationPct: '0' },
} as const

export type LifeGoalPlanInput = {
  goalType: keyof typeof lifeGoalDefaults
  targetAmountVnd: Decimal.Value
  currentSavedVnd: Decimal.Value
  monthlyContributionVnd: Decimal.Value
  saveMonths: number
  expectedReturnPct: Decimal.Value
  closingCostPct?: Decimal.Value
  annualInflationPct?: Decimal.Value
  borrow?: {
    annualRatePct: Decimal.Value; termMonths: number; maxLtvPct?: Decimal.Value; safeDtiPct?: Decimal.Value
    monthlyIncomeVnd?: Decimal.Value | null; monthlyExpenseVnd?: Decimal.Value | null
    otherMonthlyDebtVnd?: Decimal.Value | null; existingLoans?: readonly PortfolioLoan[]
  }
  asOf?: string
}

function maxFeasibleWholeAmount(limit: Decimal, meets: (amount: Decimal) => boolean) {
  let low = new Decimal(0)
  let high = limit.floor()
  while (low.lt(high)) {
    const midpoint = low.add(high).add(1).div(2).floor()
    if (meets(midpoint)) low = midpoint
    else high = midpoint.sub(1)
  }
  return low
}

export function planTwoStageLifeGoal(input: LifeGoalPlanInput) {
  const defaults = lifeGoalDefaults[input.goalType]
  const amount = new Decimal(input.targetAmountVnd)
  const saved = new Decimal(input.currentSavedVnd)
  const contribution = new Decimal(input.monthlyContributionVnd)
  const annualReturn = new Decimal(input.expectedReturnPct)
  const inflationRate = new Decimal(input.annualInflationPct ?? defaults.annualInflationPct).div(100)
  const closingRate = new Decimal(input.closingCostPct ?? defaults.closingCostPct).div(100)
  const borrow = input.borrow
  const term = borrow?.termMonths ?? 1
  const ltvLimit = new Decimal(borrow ? borrow.maxLtvPct ?? defaults.maxLtvPct : 0).div(100)
  const dtiLimit = new Decimal(borrow?.safeDtiPct ?? 35).div(100)
  const annualLoanRate = new Decimal(borrow?.annualRatePct ?? 0)
  const otherDebt = new Decimal(borrow?.otherMonthlyDebtVnd ?? 0)
  const borrowerIncome = borrow?.monthlyIncomeVnd == null ? null : new Decimal(borrow.monthlyIncomeVnd)
  const borrowerExpense = borrow?.monthlyExpenseVnd == null ? null : new Decimal(borrow.monthlyExpenseVnd)
  const terms = [input.saveMonths, term]
  if (terms.some(value => !Number.isInteger(value) || value < 1 || value > 600)
    || [amount, saved, contribution, annualReturn, inflationRate, closingRate, ltvLimit, dtiLimit, annualLoanRate, otherDebt,
      borrowerIncome, borrowerExpense].some(value => value && (!value.isFinite() || value.lt(0)))
    || [inflationRate, closingRate, ltvLimit].some(value => value.gt(1))
    || dtiLimit.gt('0.35') || annualReturn.gt(100) || annualLoanRate.gt(200) || amount.lt(1)) {
    throw new RangeError('Life goal inputs are outside the supported range')
  }
  const stressedRate = annualLoanRate.add(2)
  const asOf = input.asOf ?? portfolioToday()
  const start = parseDate(asOf)
  const monthNumber = (date: Date) => date.getUTCFullYear() * 12 + date.getUTCMonth()
  const projectedDebt: Decimal[] = []
  for (const loan of borrow?.existingLoans ?? []) {
    for (const row of schedulePortfolioLoan(loan, '2', asOf).schedule) {
      const due = row.paymentDate ? parseDate(row.paymentDate) : undefined
      const calendarOffset = due ? monthNumber(due) - monthNumber(start) : row.month
      const offset = due && due > addMonthsClamped(start, calendarOffset) ? calendarOffset + 1 : calendarOffset
      const index = Math.max(0, offset - 1)
      projectedDebt[index] = (projectedDebt[index] ?? otherDebt).add(row.paymentVnd)
    }
  }
  const affordableDebt = borrowerIncome && borrowerExpense
    ? Decimal.min(borrowerIncome.mul(dtiLimit), borrowerIncome.sub(borrowerExpense)) : null
  const stressedMonthlyRate = stressedRate.div(1200)
  const factor = stressedMonthlyRate.add(1).pow(term)
  const paymentPerDong = stressedMonthlyRate.mul(factor).div(factor.sub(1))
  const balancesByPayment = new Map<string, Decimal>()
  function principalForPayment(payment: Decimal) {
    const key = payment.toFixed()
    const cached = balancesByPayment.get(key)
    if (cached) return cached
    let balance = new Decimal(0)
    const rateFactor = stressedMonthlyRate.add(1)
    // Undo one payment at a time. B + round(B × r) ≤ payment + next balance
    // is equivalent to B × (1 + r) < payment + next balance + 0.5 for whole VND.
    for (let index = 0; index < term; index += 1) {
      balance = balance.add(payment).add('0.5').div(rateFactor).ceil().sub(1)
    }
    balancesByPayment.set(key, balance)
    return balance
  }
  const peakExisting = new Map<number, Decimal>()
  function peakFrom(months: number) {
    let peak = peakExisting.get(months)
    if (peak) return peak
    peak = projectedDebt.slice(months, months + term).reduce(
      (maximum, debt) => Decimal.max(maximum, debt), otherDebt)
    peakExisting.set(months, peak)
    return peak
  }
  const monthlyReturn = annualReturn.div(1200)
  const growthByMonth = new Map<number, { price: Decimal; balance: Decimal; payments: Decimal }>()
  function growth(months: number) {
    let factors = growthByMonth.get(months)
    if (factors) return factors
    const balance = monthlyReturn.add(1).pow(months)
    factors = { price: inflationRate.add(1).pow(new Decimal(months).div(12)), balance,
      payments: monthlyReturn.isZero() ? new Decimal(months) : balance.sub(1).div(monthlyReturn) }
    growthByMonth.set(months, factors)
    return factors
  }
  function evaluate(target: Decimal, months: number, monthly: Decimal) {
    const factors = growth(months)
    const asset = target.mul(factors.price).toDecimalPlaces(0)
    const closing = asset.mul(closingRate).toDecimalPlaces(0)
    const allIn = asset.add(closing)
    const savings = saved.mul(factors.balance).add(monthly.mul(factors.payments)).toDecimalPlaces(0)
    const principal = Decimal.max(0, allIn.sub(savings))
    const withinLtv = principal.lte(asset.mul(ltvLimit))
    const startsBorrowing = borrow != null && principal.gt(0)
    const availablePayment = affordableDebt?.sub(peakFrom(months)).floor()
    const withinDti = principal.isZero() || (startsBorrowing && availablePayment != null && availablePayment.gt(0)
      && principal.lte(principalForPayment(availablePayment)))
    return { feasible: withinLtv && withinDti, withinLtv, withinDti, asset, closing, allIn, savings, principal, startsBorrowing }
  }
  const current = evaluate(amount, input.saveMonths, contribution)
  let delayMonthsNeeded: number | null = current.feasible ? 0 : null
  if (!current.feasible) {
    for (let months = input.saveMonths + 1; months <= 600; months += 1) {
      if (evaluate(amount, months, contribution).feasible) {
        delayMonthsNeeded = months - input.saveMonths
        break
      }
    }
  }
  const extraMonthlySavingNeeded = current.feasible ? new Decimal(0) : maxFeasibleWholeAmount(
    current.allIn, extra => extra.isZero() || !evaluate(amount, input.saveMonths, contribution.add(extra.sub(1))).feasible,
  )
  const maxSafeTarget = maxFeasibleWholeAmount(new Decimal('9999999999999999'), target =>
    evaluate(target, input.saveMonths, contribution).feasible)
  // Monthly interest rounding can move the required fixed payment by at most half a dong
  // before rounding that payment to whole VND. Increase the lower candidate if it leaves a balance.
  const candidate = Decimal.max(1, current.principal.mul(paymentPerDong).sub('0.5').ceil())
  const peakLoan = current.startsBorrowing
    ? candidate.add(Number(principalForPayment(candidate).lt(current.principal))) : new Decimal(0)
  const peakDebt = peakFrom(input.saveMonths).add(peakLoan)
  return {
    feasible: current.feasible, withinLtv: current.withinLtv, withinDti: current.withinDti,
    assetPriceVnd: current.asset.toFixed(0), closingCostVnd: current.closing.toFixed(0), targetWithCostsVnd: current.allIn.toFixed(0),
    projectedSavingsVnd: current.savings.toFixed(0), loanPrincipalVnd: current.principal.toFixed(0),
    loanToValuePct: current.asset.isZero() ? '0.00' : current.principal.div(current.asset).mul(100).toFixed(2),
    stressedPeakLoanPaymentVnd: peakLoan.toFixed(0),
    stressedPeakDtiPct: current.startsBorrowing && borrowerIncome?.gt(0) && borrowerExpense != null
      ? peakDebt.div(borrowerIncome).mul(100).toFixed(2) : null,
    delayMonthsNeeded, extraMonthlySavingNeededVnd: extraMonthlySavingNeeded.toFixed(0),
    maxSafeTargetVnd: maxSafeTarget.toFixed(0), stressedAnnualRatePct: borrow ? stressedRate.toFixed() : null,
  }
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
function addMonthsClamped(base: Date, months: number, day = base.getUTCDate()) {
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
