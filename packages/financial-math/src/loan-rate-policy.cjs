const DecimalJs = require('decimal.js')
const Decimal = DecimalJs.clone({ precision: 40, rounding: DecimalJs.ROUND_HALF_UP })

/**
 * @param {string} institutionType
 * @param {import('decimal.js').Decimal.Value} ratePct
 * @param {'YEAR' | 'MONTH'} [period]
 * @param {import('decimal.js').Decimal.Value | null} [referenceRatePct]
 * @param {import('decimal.js').Decimal.Value | null} [floatingMarginPct]
 */
exports.loanRateRequiresAnomalyReview = function (institutionType, ratePct, period = 'YEAR', referenceRatePct, floatingMarginPct) {
  const cap = institutionType === 'BANK' ? 45 : institutionType === 'FINANCE_COMPANY' ? 65 : null
  if (cap === null) return false
  const annualRate = new Decimal(ratePct).mul(period === 'MONTH' ? 12 : 1)
  return annualRate.gt(cap) || (referenceRatePct != null && new Decimal(referenceRatePct).plus(floatingMarginPct ?? 0).gt(cap))
}
