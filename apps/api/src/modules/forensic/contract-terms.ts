import { annualizeLoanRatePct } from '@fincopilot/financial-math'
import { EarlySettlementFeeTiersSchema, type ExtractedContractTerms } from '@fincopilot/shared-types'
import Decimal from 'decimal.js'

type Evidence<T> = { value: T; evidenceQuote: string }
const fold = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/đ/g, 'd')
const maximumQuote = 1200
const feeHeading = /\bphi\s+(?:tat toan(?: truoc han)?|tra no truoc han)\b/u
const unsupportedFeeBasis = /\b(?:goc ban dau|khoan vay ban dau|so tien vay ban dau|(?:so tien|goc) giai ngan|tong (?:so tien|du no))\b/u
const annualUnit = /^(?:\s*\/\s*|\s*(?:moi |mot |theo ))nam\b/u
const monthlyUnit = /^(?:\s*\/\s*|\s*(?:moi |mot |theo ))thang\b/u
const percent = /(\d{1,3}(?:[.,]\d{1,4})?)\s*%/gu
export const compulsoryFireInsurance = /\bbao hiem chay[,]?\s*no bat buoc\b/u
const tiedPersonalInsurance = /\bbao hiem (?:nhan tho|suc khoe|khoan vay|tin dung|bao an tin dung)\b/u
export const normalizeContractText = fold

export function hasTiedPersonalInsurance(plain: string) {
  for (const product of plain.matchAll(new RegExp(tiedPersonalInsurance.source, 'gu'))) {
    const before = plain.slice(0, product.index)
    const after = plain.slice(product.index + product[0].length)
    const obligation = /\b(?:phai|can phai|bat buoc(?:\s+phai)?|yeu cau(?:\s+phai)?)\s+(?:mua|tham gia|dong phi)\s+(?:(?:them|kem|goi|hop dong|san pham|\d+)\s+){0,3}$/u.exec(before)
    if ((obligation && !/\bkhong\s+(?:(?:nhat thiet|co nghia vu|can thiet)\s+)?$/u.test(before.slice(0, obligation.index)))
      || /^\s*(?:la\s+)?(?:bat buoc|dieu kien giai ngan)\b/u.test(after)) return true
  }
  return false
}

function clauses(text: string) {
  return text.normalize('NFC').split(/(?<!\r)\r?\n+(?![ \t]*\d{1,4}[./-]\d{1,2}[./-]\d{1,4}\b)|(?<=[;!?])\s*|(?<=\.)\s+(?=\p{Lu})|,\s+(?=(?:ngày giải ngân|ngày trả nợ|lãi suất|phí tất toán|phí trả nợ))/iu).flatMap(part => {
    const clean = part.trim()
    if (!clean || clean.length <= maximumQuote) return clean ? [clean] : []
    return Array.from({ length: Math.ceil(clean.length / 900) }, (_, index) => clean.slice(index * 900, index * 900 + maximumQuote))
  })
}

export function findContractLenderParty(text: string) {
  const parties = text.split(/\r?\n/u).flatMap(clauses).flatMap(part => {
    const name = /^bên cho (?:vay|mượn)(?:\s*\([^)]{1,32}\))?\s*(?::\s*|là\s+)([^,;]{1,200})/iu.exec(part)?.[1].trim()
    return name ? [name.replace(/[.!]$/u, '')] : []
  })
  return parties
}

export function findContractLenderHeaders(text: string) {
  return text.split(/\r?\n/u).map(line => line.trim()).filter(Boolean).slice(0, 12)
    .filter(line => line.length <= 160 && /^(?:ngân hàng|công ty tài chính)\s+[^:]+$/iu.test(line))
}

function evidence<T>(parts: readonly string[], read: (plain: string) => T | undefined): Evidence<T> | undefined {
  const values = new Map<string, Evidence<T>>()
  for (const evidenceQuote of parts) {
    const value = read(fold(evidenceQuote))
    if (value !== undefined) values.set(JSON.stringify(value), { value, evidenceQuote })
  }
  return values.size === 1 ? values.values().next().value : undefined
}

function isoDate(fragment: string, hint: RegExp) {
  const start = hint.exec(fragment)
  if (!start) return
  const after = fragment.slice(start.index + start[0].length, start.index + start[0].length + 55)
  const date = /^\s*(?:[:=]\s*|la\s+)?(\d{4})[/-](\d{1,2})[/-](\d{1,2})\b/u.exec(after)
  const local = /^\s*(?:[:=]\s*|la\s+)?(\d{1,2})[./-](\d{1,2})[./-](\d{4})\b/u.exec(after)
  if (!date && !local) return
  const [year, month, day] = date ? date.slice(1) : [local![3], local![2], local![1]]
  const iso = `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`
  const parsed = new Date(iso + 'T00:00:00Z')
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === iso ? iso : undefined
}

function monthsAfter(fragment: string, hint: RegExp) {
  const start = hint.exec(fragment)
  if (!start) return
  const match = /^\s*(?:toi da |trong |la |[:=]\s*)?(\d{1,3})\s*(thang|nam)\b/u.exec(fragment.slice(start.index + start[0].length))
  if (!match) return
  const months = Number(match[1]) * (match[2] === 'nam' ? 12 : 1)
  return months <= 600 ? months : undefined
}

function percentageAfter(fragment: string, hint: RegExp, kind: 'FEE' | 'RATE' | 'OVERDUE') {
  const start = hint.exec(fragment)
  if (!start) return
  const after = fragment.slice(start.index + start[0].length, start.index + start[0].length + 100)
  if (/^\s*(?:[:=]\s*)?mien phi\b/u.test(after) && kind === 'FEE') return { value: '0', basis: 'ANNUAL' as const }
  const amounts = [...after.matchAll(percent)]
  if (amounts.length !== 1) return
  const item = amounts[0]
  if (!/^\s*(?:(?:[:=]|la|ap dung|muc|bang)\s*)*$/u.test(after.slice(0, item.index))) return
  const suffix = after.slice(item.index + item[0].length)
  const value = new Decimal(item[1].replace(',', '.')).toFixed()
  if (kind === 'FEE') return new Decimal(value).lte(100) && !annualUnit.test(suffix) && !monthlyUnit.test(suffix)
    && !unsupportedFeeBasis.test(suffix)
    ? { value, basis: 'ANNUAL' as const } : undefined
  if (kind === 'OVERDUE' && /^\s*(?:cua\s+)?(?:muc\s+)?lai(?: suat)?\s+(?:trong han|cho vay)(?:\b|$)/u.test(suffix)) {
    return { value, basis: 'IN_TERM_RATE_MULTIPLIER' as const }
  }
  const period = monthlyUnit.test(suffix) ? 'MONTH' : annualUnit.test(suffix) ? 'YEAR' : null
  return period ? { value: annualizeLoanRatePct(value, period), basis: 'ANNUAL' as const } : undefined
}

function feeTiers(text: string) {
  const normalized = text.normalize('NFC')
  const match = feeHeading.exec(fold(normalized))
  if (!match) return
  const window = normalized.slice(match.index, match.index + maximumQuote).trim()
  const afterHeading = fold(window).slice(match[0].length)
  const inline = /^\s*[:=]\s*(?=(?:tu |trong )?(?:nam\b|thang\b|\d{1,3}\s+(?:nam|thang)\b))/u.exec(afterHeading)
  const lineEnd = window.search(/[\r\n;]/u)
  if (!inline && (lineEnd < 0 || /\d\s*%/u.test(window.slice(0, lineEnd)))) return
  const rowsStart = inline ? match[0].length + inline[0].length : lineEnd + 1
  const following = window.slice(rowsStart)
  const nextSection = fold(following).search(/(?:^|[\n;,])\s*(?:dieu\s+\d+|lai(?:\s+suat)?|bao hiem|phi (?!tat toan|tra no truoc han)|ngay tra)/u)
  const source = (nextSection < 0 ? window : window.slice(0, rowsStart + nextSection)).trim()
  const tierPattern = /(?:\b(?:trong\s+)?(\d{1,3})\s*(nam|thang)\s+dau\b|\b(?:tu\s+)?(nam|thang)\s*(?:thu\s*)?(\d{1,3})(?:\s*(?:[-–—]|den(?: het)?)\s*(?:(?:nam|thang)\s*(?:thu\s*)?)?(\d{1,3})|\s*(tro di|ve sau))?)(?:\s*[:=|–—-]\s*|\s+(?:phi\s+)?(?:la|bang|ap dung)\s+|\s+)(?:(\d{1,3}(?:[.,]\d{1,4})?)\s*%|mien phi)/gu
  const folded = fold(source)
  if (unsupportedFeeBasis.test(folded)) return
  const matches = [...folded.matchAll(tierPattern)]
  let expected = 1
  if (matches.length < 2) return
  if (matches.some((item, index) => {
    const suffix = folded.slice(item.index + item[0].length, matches[index + 1]?.index)
    return annualUnit.test(suffix) || monthlyUnit.test(suffix)
  })) return
  const tiers = matches.map(item => {
    const isYear = (item[2] ?? item[3]) === 'nam'
    const low = item[1] ? 1 : Number(item[4])
    const high = item[1] ? Number(item[1]) : Number(item[5] ?? item[4])
    const start = isYear ? (low - 1) * 12 + 1 : low
    const throughMonths = item[6] ? 600 : high * (isYear ? 12 : 1)
    const contiguous = expected === start
    expected = throughMonths + 1
    return { throughMonths: contiguous ? throughMonths : -1, ratePct: new Decimal(item[7]?.replace(',', '.') ?? '0').toFixed() }
  })
  const result = EarlySettlementFeeTiersSchema.safeParse(tiers)
  const last = matches.at(-1)!
  const endOfLastRow = source.indexOf('\n', last.index + last[0].length)
  return result.success ? { value: result.data, evidenceQuote: source.slice(0, endOfLastRow < 0 ? undefined : endOfLastRow).trim() } : undefined
}

export function extractContractTermsFromText(text: string): ExtractedContractTerms {
  const parts = clauses(text)
  const earlySettlementFeeTiers = feeTiers(text)
  const overdue = evidence(parts, part => {
    if (/\b(?:lai cham tra|tren (?:so )?tien lai|tren (?:du )?no lai)\b/u.test(part)) return
    return percentageAfter(part, /\blai(?: suat)?(?: tren du no goc)? qua han\b/u, 'OVERDUE')
  })
  const insurance = parts.find(part => hasTiedPersonalInsurance(fold(part))) ?? parts.find(part => {
    const plain = fold(part)
    return /\bbao hiem\b/u.test(plain) && /\b(?:phai mua|bat buoc(?: mua)?|yeu cau mua|dieu kien giai ngan)\b/u.test(plain) &&
      !tiedPersonalInsurance.test(plain) && !/\b(?:khong bat buoc|khong phai mua|tu nguyen|tuy chon)\b/u.test(plain)
  })
    ?? parts.map(part => /bảo hiểm cháy[,]?\s*nổ bắt buộc/iu.exec(part)?.[0]).find(Boolean)
  const uncapped = parts.find(part => /\blai(?: suat)?(?: .{0,30})? tha noi\b/u.test(fold(part)) &&
    /\b(?:khong gioi han|khong co tran|khong co muc tran|khong ap dung tran)\b/u.test(fold(part)))
  return {
    disbursementDate: evidence(parts, part => isoDate(part, /\b(?:ngay giai ngan|giai ngan ngay)\b/u)),
    firstPaymentDate: evidence(parts, part => isoDate(part, /\b(?:ngay tra(?: no)? ky dau(?: tien)?|ky tra(?: no)? dau tien|ky thanh toan dau tien)\b/u)),
    gracePeriodMonths: evidence(parts, part => {
      const months = monthsAfter(part, /\b(?:thoi gian )?an han(?: tra)?(?: no)? goc\b/u)
      return months === 600 ? undefined : months
    }),
    interestBasis: evidence(parts, part => {
      if (!/\b(?:tinh lai|tien lai|lai suat)\b/u.test(part)) return
      if (/ngay thuc te.{0,35}\b365\b|\b365 ngay.{0,35}ngay thuc te|actual\s*\/\s*365/u.test(part)) return 'ACTUAL_365' as const
      if (/lai(?: suat)? (?:thang|hang thang).{0,35}(?:chia|\/)\s*12\b|monthly\s*\/\s*12/u.test(part)) return 'MONTHLY_12' as const
    }),
    earlySettlementFeePct: !earlySettlementFeeTiers ? evidence(parts, part => percentageAfter(part, feeHeading, 'FEE')?.value) : undefined,
    earlySettlementFeeTiers,
    promoMonths: evidence(parts, part => monthsAfter(part, /\b(?:thoi gian uu dai|uu dai lai suat|lai(?: suat)? uu dai)\b/u)
      ?? (/\b(?:lai suat|muc lai) uu dai\b/u.test(part) ? monthsAfter(part, /\btrong\b/u) : undefined)),
    floatingRatePct: evidence(parts, part => percentageAfter(part, /\blai(?: suat)? (?:tha noi|sau uu dai)\b/u, 'RATE')?.value),
    inTermAnnualRatePct: evidence(parts, part =>
      percentageAfter(part, /\blai(?: suat)?(?: tren du no goc)? trong han\b/u, 'RATE')?.value
      ?? (/^lai suat(?: co dinh)?\s*[:=]/u.test(part) ? percentageAfter(part, /^lai suat(?: co dinh)?/u, 'RATE')?.value : undefined)),
    mandatoryInsuranceQuote: insurance,
    overduePenaltyRatePct: overdue && { ...overdue.value, evidenceQuote: overdue.evidenceQuote },
    uncappedFloatingQuote: uncapped,
  }
}
