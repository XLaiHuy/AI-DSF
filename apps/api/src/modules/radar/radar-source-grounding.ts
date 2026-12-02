import Decimal from 'decimal.js'
import { normalizeVietnamese } from '../forensic/data/trusted-institutions'
import { classifyVnScamTaxonomy } from '../forensic/vn-scam-taxonomy'

export function numericClaims(text: string) {
  return Array.from(text.normalize('NFC').toLocaleLowerCase('vi-VN').matchAll(
    /(?<![\p{L}\d.,])[-+−]?\d+(?:[.,/]\d+)*(?:\s*(?:điểm\s*(?:%|phần\s*trăm)|%|bps\b|triệu\b|tỷ\b|tỉ\b|đồng\b|₫))?/gu,
  ), ([claim]) => claim.replace(/\s+/gu, '').replace(/^−/u, '-').replace(/^\+/u, '').replace(/(?:đồng|₫)$/u, 'đ')
    .replace(/^(-?\d+),(\d{1,2})(?![\d.,])/u, '$1.$2').replace(/tỉ$/u, 'tỷ'))
}

const rateTopic = /\b(?:lai suat|lai vay|lai huy dong|lai tien gui|chinh sach tien te|interest rates?|policy rates?|lending rates?|deposit rates?)\b/u
const figures = String.raw`(\d+(?:[.,]\d+)?)`
const increases = /^(?:tang|nang|increase[sd]?|raise[sd]?|hike[sd]?)$/u
const movement = new RegExp(String.raw`\b(tang|nang|ha|giam|cat|increase[sd]?|raise[sd]?|hike[sd]?|reduce[sd]?|cut)\s+(?:(?:lai suat(?: cho vay| huy dong| tien gui)?|lai vay|rates?)\s+)?(?:(?:them|bot|by)\s+)?${figures}\s*(diem\s*(?:%|phan tram)|bps\b)`, 'gu')
const beforeAfter = new RegExp(String.raw`\b(?:tu|from)\s+${figures}\s*%\s*(?:(?:tang|giam)\s+)?(len|xuong|den|ve|to)\s+${figures}\s*%`, 'gu')
const rateChange = /\b(?:tang|nang|ha|giam|cat|dieu chinh|increase[sd]?|raise[sd]?|hike[sd]?|reduce[sd]?|cut|rose|fell)\b/u
const rateNumber = (value: string) => new Decimal(value.replace(',', '.'))

export function sourceConfirmsRateDelta(text: string, delta: string) {
  if (!/^-?\d+(?:\.\d+)?$/u.test(delta)) return false
  const expected = new Decimal(delta)
  return text.split(/\n+|(?<=[.!?])\s+/u).some(clause => {
    const normalized = normalizeVietnamese(clause)
    if (!rateTopic.test(normalized) || /\b(?:khong|chua|giu nguyen|not|unchanged)\b/u.test(normalized)) return false
    const plain = clause.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/đ/gu, 'd')
    return Array.from(plain.matchAll(movement)).some(([, verb, amount, unit]) => {
      const change = rateNumber(amount).div(unit === 'bps' ? 100 : 1)
      return expected.eq(increases.test(verb) ? change : change.negated())
    }) || Array.from(plain.matchAll(beforeAfter)).some(([, oldRate, connector, newRate]) =>
      (connector === 'len' || connector === 'xuong' || rateChange.test(normalized)) &&
      expected.eq(rateNumber(newRate).sub(rateNumber(oldRate))))
  })
}

export function sourceBackedRateDelta(
  article: { title: string; summaryText?: string | null },
  analysis?: { suggestedRateDelta?: string | { toString(): string } | null; aiAssessmentJson?: unknown } | null,
) {
  const delta = analysis?.suggestedRateDelta
  if (delta == null) return null
  const assessment = analysis?.aiAssessmentJson
  const verified = assessment && typeof assessment === 'object' && 'sourceRateVerified' in assessment &&
    assessment.sourceRateVerified === true
  const value = delta.toString()
  return verified || sourceConfirmsRateDelta([article.title, article.summaryText].join('\n'), value) ? value : null
}

export function radarThreatCategory(sourceText: string) {
  const text = normalizeVietnamese(sourceText)
  if (/\b(?:ma doc|phan mem doc hai|malware|trojan)\b/u.test(text)) return 'MALWARE'
  if (/\b(?:tin dung den|cho vay nang lai|vay nang lai|loan shark)\b/u.test(text)) return 'LOAN_SHARK'
  const matches = classifyVnScamTaxonomy({ text })
  if (/\b(?:tien ao|tien ma hoa|crypto)\b/u.test(text)) return 'CRYPTO_SCAM'
  if (matches.some(match => match.vnAisCode === 'VN-AIS-18')) return 'RECOVERY_SCAM'
  if (/\b(?:vay (?:tien )?gia mao|gia mao (?:ho so |app )?(?:cho )?vay|phi giai ngan|loi 102)\b/u.test(text)) return 'FAKE_LOAN'
  if (matches.some(match => match.vnAisCode === 'VN-AIS-11') || /\b(?:lua dao dau tu|dau tu gia mao)\b/u.test(text)) {
    return 'INVESTMENT_SCAM'
  }
  if (matches.some(match => match.vnAisGroup === 'BRAND_IMPERSONATION') || /\b(?:gia danh|mao danh|impersonation)\b/u.test(text)) {
    return 'IMPERSONATION'
  }
  return 'PHISHING'
}
