import { loanRateRequiresAnomalyReview } from '../../packages/financial-math/src/index.ts'

const percentage = /(?<![\d.,])(\d{1,3}(?:[.,]\d{1,4})?)\s*%/gu
const interestCue = /lãi\s*(?:suất|vay|cho vay)|interest\s+rate|annual\s+rate/giu
const notInterest = /tỷ lệ (?:cho )?vay|giá trị (?:tài sản|xe|nhà)|tài sản bảo đảm|hạn mức (?:tối đa|đến)|tài trợ|\bLTV\b|bảo lãnh|giảm (?:tối đa|đến)|ưu đãi đến|tỷ lệ phí|phí (?:trả|tất toán|bảo hiểm|dịch vụ|quản lý)|chiết khấu/giu
const assetSuffix = /^(?:\s*(?:của|trên|so với))?\s*(?:giá trị (?:tài sản|xe|nhà)|tài sản bảo đảm|hạn mức|LTV)(?!\p{L})/iu
const years = /^\s*(?:(?:\/|mỗi |một |theo )\s*năm|per year|p\.a\.)/iu
const months = /^\s*(?:(?:\/|mỗi |một |theo )\s*tháng|per month)/iu
const rangeConnector = /^\s*(?:\/\s*(?:năm|tháng)\s*)?(?:(?:đến|tới|to)\s*|[-–—]\s*)$/iu
const rangeLowerBound = /(?<![\d.,])(\d{1,3}(?:[.,]\d{1,4})?)\s*(?:đến|tới|to|[-–—])\s*$/iu
const fees = /phí\s+(?:trả nợ trước hạn|tất toán(?: trước hạn)?|giải ngân|thẩm định|công chứng|bảo hiểm|quản lý|duy trì)[^;\n.]{0,130}/giu
const scheduleMethods = [
  ['FLAT_RATE', /lãi(?: suất)? phẳng|dư nợ(?: gốc)? ban đầu|flat rate/iu],
  ['DECLINING_PRINCIPAL', /gốc (?:trả )?đều|gốc chia đều|gốc cố định mỗi tháng/iu],
  ['REDUCING_BALANCE', /trả góp đều|tổng (?:số )?tiền trả (?:hàng|mỗi) tháng cố định|annuity/iu],
]
const dayCount = /365 ngày|ngày thực tế\s*\/\s*365|actual\s*\/\s*365/iu
const monthlyBasis = /lãi(?: suất)?(?: theo)? năm\s*(?:\/|chia cho|chia)\s*12|lãi suất tháng bằng lãi suất năm chia 12/iu

function lastCue(value, cue) {
  return [...value.matchAll(cue)].at(-1)?.index ?? -1
}

function readRateRange(passage, extraCue) {
  const matches = [...passage.matchAll(percentage)]
  const rates = []
  for (const [index, match] of matches.entries()) {
    const before = matches[index - 1]
    const after = matches[index + 1]
    const from = Math.max((before?.index ?? 0) + (before?.[0].length ?? 0), match.index - 160)
    const end = match.index + match[0].length
    const prefix = passage.slice(from, match.index)
    const suffix = passage.slice(end, Math.min(after?.index ?? passage.length, end + 90))
    const lastRateCue = Math.max(lastCue(prefix, interestCue), extraCue ? lastCue(prefix, extraCue) : -1)
    const lastExclusion = lastCue(prefix, notInterest)
    if ((lastExclusion >= 0 && lastExclusion > lastRateCue) || assetSuffix.test(suffix)) continue

    const rate = match[1].replace(',', '.')
    const unit = years.test(suffix) ? 'YEAR' : months.test(suffix) ? 'MONTH' : 'UNKNOWN'
    const previous = rates.at(-1)
    if (previous && previous.index === index - 1 && rangeConnector.test(prefix) && (unit === previous.unit || previous.unit === 'UNKNOWN' || unit === 'UNKNOWN')) {
      previous.values.push(rate)
      previous.unit = unit === 'UNKNOWN' ? previous.unit : unit
      previous.index = index
      previous.end = end
    } else if (lastRateCue >= 0) {
      const rangeStart = prefix.match(rangeLowerBound)?.[1]
      if (!rangeStart && /[-−]\s*$/u.test(prefix)) continue
      const values = rangeStart ? [rangeStart.replace(',', '.'), rate] : [rate]
      rates.push({ index, unit, values, start: from + lastRateCue, end })
    }
  }
  return rates
}

function compareRates(left, right) {
  // Align the extracted decimal strings without converting a published rate to a binary float.
  const key = value => {
    const [whole, fraction = ''] = value.split('.')
    return whole.padStart(3, '0') + fraction.padEnd(4, '0')
  }
  return key(left).localeCompare(key(right))
}

export function makeBankParser({ extraCue } = {}) {
  return (text, source) => {
    const lines = text.normalize('NFC').slice(0, 200_000).split(/\r?\n+/u).map(line => line.trim()).filter(Boolean)
    const proposals = []
    const seen = new Set()
    for (const [index, line] of lines.entries()) {
      if (!line.includes('%')) continue
      const priorLine = lines[index - 1]
      const passage = priorLine && priorLine.length < 90 && /lãi suất|interest rate/iu.test(priorLine) && /^(?:từ\s+)?\d[\d.,]*\s*%/iu.test(line)
        ? `${priorLine}\n${line}` : line
      const methods = scheduleMethods.filter(([, cue]) => cue.test(passage))
      const detectedCalcMethod = methods.length === 1 ? methods[0][0] : null
      const detectedInterestBasis = dayCount.test(passage) ? 'ACTUAL_365' : monthlyBasis.test(passage) ? 'MONTHLY_12' : null
      const feeMentionsJson = [...passage.matchAll(fees)].map(item => item[0].trim()).slice(0, 12)
      for (const { values, unit: rateUnit, start, end } of readRateRange(passage, extraCue)) {
        const ordered = [...values].sort(compareRates)
        const rateRange = { minPct: ordered[0], maxPct: ordered.at(-1) }
        const anomalyFlagsJson = []
        if (rateUnit === 'UNKNOWN') anomalyFlagsJson.push('RATE_UNIT_UNCLEAR')
        if (loanRateRequiresAnomalyReview(source.institutionType ?? 'BANK', rateRange.maxPct, rateUnit === 'MONTH' ? 'MONTH' : 'YEAR')) {
          anomalyFlagsJson.push('ANOMALY_REVIEW_REQUIRED')
        }
        const evidenceQuote = passage.length <= 800 ? passage : passage.slice(Math.max(0, start - 60), end + 120).slice(0, 800)
        const key = JSON.stringify([evidenceQuote, rateRange, rateUnit])
        if (seen.has(key)) continue
        seen.add(key)
        proposals.push({ institutionCode: source.institutionCode, sourceUrl: source.sourceUrl, evidenceQuote, rateRange, rateUnit,
          detectedCalcMethod, detectedInterestBasis, feeMentionsJson, diffSummaryJson: [], anomalyFlagsJson })
        if (proposals.length === 30) return proposals
      }
    }
    return proposals
  }
}
