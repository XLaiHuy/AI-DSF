import { loanRateRequiresAnomalyReview } from '../../packages/financial-math/src/loan-rate-policy.cjs'

const percentage = /(?<![\d.,])(\d{1,3}(?:[.,]\d{1,4})?)\s*%/gu
const interestCue = /lãi\s*(?:suất|vay|cho vay)|interest\s+rate|annual\s+rate/giu
const notInterest = /tỷ lệ (?:cho )?vay|giá trị (?:tài sản|xe|nhà)|tài sản bảo đảm|hạn mức (?:tối đa|đến)|tài trợ|\bLTV\b|bảo lãnh|giảm (?:tối đa|đến)|ưu đãi đến|tỷ lệ phí|phí (?:trả|tất toán|bảo hiểm|dịch vụ|quản lý)|chiết khấu/giu
const otherRate = /lãi(?: suất)?\s+(?:tiền gửi|tiết kiệm|quá hạn|chậm trả)|lãi phạt/giu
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
    const lastOtherRate = lastCue(prefix, otherRate)
    if ((lastExclusion >= 0 && lastExclusion > lastRateCue)
      || (lastOtherRate >= 0 && lastOtherRate >= lastRateCue) || assetSuffix.test(suffix)) continue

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

function* tableEvidence(tables, { rateColumn, feeColumn, vertical }) {
  if (!rateColumn) return
  for (const table of tables) {
    const headingIndex = table.findIndex(row => row.some(cell => rateColumn.test(cell)))
    if (headingIndex < 0) continue
    const headings = table[headingIndex]
    const columns = headings.flatMap((label, index) => rateColumn.test(label) ? [index] : [])
    for (const row of table.slice(headingIndex + 1)) {
      for (const column of columns) {
        const label = headings[column]
        const value = row[column] ?? ''
        const unit = /\/\s*năm|hằng năm|hàng năm|mỗi năm/iu.test(label) ? 'YEAR'
          : /\/\s*tháng|hằng tháng|hàng tháng|mỗi tháng/iu.test(label) ? 'MONTH' : 'UNKNOWN'
        const feeCells = feeColumn ? headings.flatMap((heading, index) =>
          feeColumn.test(heading) && row[index] ? [`${heading}: ${row[index]}`.slice(0, 180)] : []) : []
        if (value) yield { label, value, unit, feeCells, quote: `${headings.join('\t')}\n${row.join('\t')}` }
      }
    }
    if (vertical) {
      for (const row of table) {
        if (row.length !== 2 || !rateColumn.test(row[0]) || !/\d/.test(row[1])) continue
        yield { label: row[0], value: row[1], unit: 'UNKNOWN', feeCells: [], quote: row.join('\t') }
      }
    }
  }
}

export function makeBankParser({ extraCue, rateColumn, feeColumn, vertical = false, promo, floating } = {}) {
  return (text, source, tables = []) => {
    const lines = text.normalize('NFC').slice(0, 200_000).split(/\r?\n+|(?<=[.!?;])\s+(?=\p{Lu})/u).map(line => line.trim()).filter(Boolean)
    const proposals = []
    const seen = new Set()
    const passages = []
    for (const { label, value, unit, feeCells, quote } of tableEvidence(tables, { rateColumn, feeColumn, vertical })) {
      const rate = /%/.test(label) && /^(?:từ\s+)?\d{1,3}(?:[.,]\d{1,4})?(?:\s*(?:đến|[-–])\s*\d{1,3}(?:[.,]\d{1,4})?)?$/iu.test(value)
        ? `${value}%` : value
      passages.push({ passage: `Lãi suất ${rate}`, details: `${label} ${value}`, unit, feeCells, quote })
    }
    for (const [index, line] of lines.entries()) {
      if (!line.includes('%')) continue
      const priorLine = lines[index - 1]
      const passage = priorLine && priorLine.length < 90 && /lãi suất|interest rate/iu.test(priorLine) && /^(?:từ\s+)?\d[\d.,]*\s*%/iu.test(line)
        ? `${priorLine}\n${line}` : line
      passages.push({ passage, details: passage, unit: 'UNKNOWN', feeCells: [], quote: null })
    }
    for (const { passage, details, unit, feeCells, quote } of passages) {
      const methods = scheduleMethods.filter(([, cue]) => cue.test(details))
      const detectedCalcMethod = methods.length === 1 ? methods[0][0] : null
      const detectedInterestBasis = dayCount.test(details) ? 'ACTUAL_365' : monthlyBasis.test(details) ? 'MONTHLY_12' : null
      const feeMentionsJson = [...new Set([...feeCells, ...Array.from(details.matchAll(fees), item => item[0].trim())])].slice(0, 12)
      const diffSummaryJson = floating?.test(details) ? ['Bằng chứng về lãi suất thả nổi.']
        : promo?.test(details) ? ['Bằng chứng về lãi suất ưu đãi.'] : []
      for (const { values, unit: explicitUnit, start, end } of readRateRange(passage, extraCue)) {
        const rateUnit = explicitUnit === 'UNKNOWN' ? unit : explicitUnit
        const ordered = [...values].sort(compareRates)
        const rateRange = { minPct: ordered[0], maxPct: ordered.at(-1) }
        const anomalyFlagsJson = []
        if (rateUnit === 'UNKNOWN') anomalyFlagsJson.push('RATE_UNIT_UNCLEAR')
        if (loanRateRequiresAnomalyReview(source.institutionType ?? 'BANK', rateRange.maxPct, rateUnit === 'MONTH' ? 'MONTH' : 'YEAR')) {
          anomalyFlagsJson.push('ANOMALY_REVIEW_REQUIRED')
        }
        const evidenceQuote = quote ?? (passage.length <= 800 ? passage : passage.slice(Math.max(0, start - 60), end + 120))
        if (evidenceQuote.length > 800) continue
        const key = JSON.stringify([evidenceQuote, rateRange, rateUnit])
        if (seen.has(key)) continue
        seen.add(key)
        proposals.push({ institutionCode: source.institutionCode, sourceUrl: source.sourceUrl, evidenceQuote, rateRange, rateUnit,
          detectedCalcMethod, detectedInterestBasis, feeMentionsJson, diffSummaryJson, anomalyFlagsJson })
        if (proposals.length === 30) return proposals
      }
    }
    return proposals
  }
}
