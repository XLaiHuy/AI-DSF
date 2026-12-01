import { describe, expect, it } from 'vitest'
import { amortizeLoan, type InterestBasis, type ScheduleRow } from './index'

type BenchmarkCase = {
  id: string
  principal: number
  annualRatePct: number
  termMonths: number
  method: 'REDUCING_BALANCE' | 'DECLINING_PRINCIPAL' | 'FLAT_RATE'
  monthlyFeeVnd?: number
  flatInterestBaseVnd?: number
  interestBasis?: InterestBasis
  disbursementDate?: string
  laterRate?: { afterMonths: number; annualRatePct: number }
}

const roundVnd = (value: number) => Math.round(value)
const addMonthsClamped = (value: Date, months: number) => {
  const day = value.getUTCDate()
  const result = new Date(Date.UTC(value.getUTCFullYear(), value.getUTCMonth() + months, 1))
  const lastDay = new Date(Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0)).getUTCDate()
  result.setUTCDate(Math.min(day, lastDay))
  return result
}
const dateText = (value: Date) => value.toISOString().slice(0, 10)
const periodDays = (base: Date, month: number) => (addMonthsClamped(base, month).getTime() - addMonthsClamped(base, month - 1).getTime()) / 86400000

function periodRate(annualRatePct: number, basis: InterestBasis, base: Date | undefined, month: number) {
  return basis === 'ACTUAL_365' ? annualRatePct / 100 * periodDays(base!, month) / 365 : annualRatePct / 1200
}

function paymentForPeriods(balance: number, rates: number[]) {
  let discount = 1
  let factors = 0
  for (const rate of rates) {
    discount *= 1 + rate
    factors += 1 / discount
  }
  return roundVnd(balance / factors)
}

/** Independent Number-based oracle. It deliberately does not call the production calculator. */
function referenceAmortize(item: BenchmarkCase) {
  const basis = item.interestBasis ?? 'MONTHLY_12'
  const base = basis === 'ACTUAL_365' ? new Date(`${item.disbursementDate}T00:00:00.000Z`) : undefined
  const original = roundVnd(item.principal)
  const monthlyFee = roundVnd(item.monthlyFeeVnd ?? 0)
  const flatBase = roundVnd(item.flatInterestBaseVnd ?? original)
  let balance = original
  let payment = basis === 'ACTUAL_365'
    ? paymentForPeriods(balance, Array.from({ length: item.termMonths }, (_, index) => periodRate(item.annualRatePct, basis, base, index + 1)))
    : (() => {
        const rate = item.annualRatePct / 1200
        return rate === 0 ? roundVnd(balance / item.termMonths) : roundVnd(balance * rate * (1 + rate) ** item.termMonths / ((1 + rate) ** item.termMonths - 1))
      })()
  const principalPart = roundVnd(original / item.termMonths)
  const schedule: ScheduleRow[] = []
  for (let month = 1; month <= item.termMonths; month += 1) {
    if (item.laterRate && month === item.laterRate.afterMonths + 1) {
      const remaining = item.termMonths - month + 1
      payment = basis === 'ACTUAL_365'
        ? paymentForPeriods(balance, Array.from({ length: remaining }, (_, index) => periodRate(item.laterRate!.annualRatePct, basis, base, month + index)))
        : (() => {
            const rate = item.laterRate!.annualRatePct / 1200
            return rate === 0 ? roundVnd(balance / remaining) : roundVnd(balance * rate * (1 + rate) ** remaining / ((1 + rate) ** remaining - 1))
          })()
    }
    const due = base ? addMonthsClamped(base, month) : undefined
    const days = base ? periodDays(base, month) : undefined
    const rate = periodRate(item.laterRate && month > item.laterRate.afterMonths ? item.laterRate.annualRatePct : item.annualRatePct, basis, base, month)
    const interest = roundVnd((item.method === 'FLAT_RATE' ? flatBase : balance) * rate)
    const plannedPrincipal = item.method === 'REDUCING_BALANCE' ? payment - interest : principalPart
    const principalPaid = month === item.termMonths ? balance : Math.min(balance, Math.max(0, plannedPrincipal))
    const fee = balance > 0 ? monthlyFee : 0
    const total = principalPaid + interest + fee
    balance -= principalPaid
    schedule.push({ month, paymentVnd: String(roundVnd(total)), principalVnd: String(roundVnd(principalPaid)), interestVnd: String(interest),
      remainingBalanceVnd: String(roundVnd(balance)), ...(fee > 0 ? { feeVnd: String(fee) } : {}),
      ...(due ? { paymentDate: dateText(due), interestDays: days } : {}) })
  }
  return schedule
}

const benchmarkCases: BenchmarkCase[] = [
  ...Array.from({ length: 25 }, (_, index) => ({
    id: `monthly-emi-${index + 1}`, principal: 5_000_000 + index * 7_500_000, annualRatePct: [0, 5, 8.5, 12, 14.5, 18][index % 6],
    termMonths: [6, 12, 18, 24, 36, 60][index % 6], method: 'REDUCING_BALANCE' as const, monthlyFeeVnd: index % 5 === 0 ? 12_000 : 0,
  })),
  ...Array.from({ length: 20 }, (_, index) => ({
    id: `monthly-principal-${index + 1}`, principal: 10_000_000 + index * 11_000_000, annualRatePct: 4 + (index % 8) * 2.25,
    termMonths: [6, 12, 24, 36][index % 4], method: 'DECLINING_PRINCIPAL' as const,
  })),
  ...Array.from({ length: 15 }, (_, index) => ({
    id: `monthly-flat-${index + 1}`, principal: 8_000_000 + index * 5_000_000, annualRatePct: 8 + (index % 5) * 3,
    termMonths: [6, 12, 18, 24][index % 4], method: 'FLAT_RATE' as const, flatInterestBaseVnd: 8_000_000 + index * 5_000_000,
  })),
  ...Array.from({ length: 20 }, (_, index) => ({
    id: `actual-365-principal-${index + 1}`, principal: 100_000_000 + index * 25_000_000, annualRatePct: 6 + (index % 6) * 1.5,
    termMonths: [12, 24, 36, 60][index % 4], method: 'DECLINING_PRINCIPAL' as const, interestBasis: 'ACTUAL_365' as const,
    disbursementDate: ['2024-01-31', '2024-02-29', '2025-03-30', '2025-08-15'][index % 4], monthlyFeeVnd: index % 3 === 0 ? 20_000 : 0,
  })),
  ...Array.from({ length: 20 }, (_, index) => ({
    id: `promo-${index + 1}`, principal: 200_000_000 + index * 30_000_000, annualRatePct: 5 + (index % 4),
    termMonths: [24, 36, 60, 84][index % 4], method: 'REDUCING_BALANCE' as const, interestBasis: index % 2 ? 'ACTUAL_365' as const : 'MONTHLY_12' as const,
    disbursementDate: index % 2 ? '2024-01-31' : undefined, laterRate: { afterMonths: 12, annualRatePct: 10 + (index % 5) },
  })),
]

function withinVnd(actual: string, expected: string, tolerance = 1) {
  return Math.abs(Number(actual) - Number(expected)) <= tolerance
}

describe('Financial calculator benchmark', () => {
  it('contains 100 deterministic cases across methods, fees, promo rates and Actual/365', () => {
    expect(benchmarkCases).toHaveLength(100)
    expect(new Set(benchmarkCases.map(({ id }) => id)).size).toBe(100)
    expect(benchmarkCases.filter(({ interestBasis }) => interestBasis === 'ACTUAL_365')).not.toHaveLength(0)
    expect(benchmarkCases.filter(({ laterRate }) => laterRate).length).toBeGreaterThan(0)
  })

  it('matches the independent oracle in at least 90% of cases', () => {
    const results = benchmarkCases.map((item) => {
      const actual = amortizeLoan(String(item.principal), String(item.annualRatePct), item.termMonths, item.method, {
        monthlyFeeVnd: String(item.monthlyFeeVnd ?? 0), flatInterestBaseVnd: item.flatInterestBaseVnd == null ? undefined : String(item.flatInterestBaseVnd),
        interestBasis: item.interestBasis, disbursementDate: item.disbursementDate,
        laterRate: item.laterRate && { afterMonths: item.laterRate.afterMonths, annualRatePct: String(item.laterRate.annualRatePct) },
      })
      const expected = referenceAmortize(item)
      const rowsMatch = actual.schedule.length === expected.length && actual.schedule.every((row, index) => {
        const oracle = expected[index]
        return withinVnd(row.paymentVnd, oracle.paymentVnd) && withinVnd(row.principalVnd, oracle.principalVnd) &&
          withinVnd(row.interestVnd, oracle.interestVnd) && withinVnd(row.remainingBalanceVnd, oracle.remainingBalanceVnd) &&
          row.paymentDate === oracle.paymentDate && row.interestDays === oracle.interestDays
      })
      return { id: item.id, passed: rowsMatch }
    })
    const passed = results.filter(({ passed: ok }) => ok)
    expect(passed.length / results.length).toBeGreaterThanOrEqual(0.9)
    expect(results.filter(({ passed: ok }) => !ok).length).toBeLessThanOrEqual(10)
  })
})
