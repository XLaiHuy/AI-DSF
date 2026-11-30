import { normalizeVietnamese } from './data/trusted-institutions'

const units: Record<string, string> = {
  ty: 'tỷ', ti: 'tỷ', toi: 'tỷ',
  trieu: 'triệu', tr: 'triệu', m: 'triệu', cu: 'triệu', chai: 'triệu',
  xi: 'trăm nghìn', lit: 'trăm nghìn',
}

const quantity = String.raw`(?<![\p{L}\d.,+-])(?:(\d{1,16}(?:[.,]\d{1,3})?)([ \t]*))?(tỷ|tỉ|ty|ti|tỏi|toi|triệu|trieu|tr|m|củ|cu|chai|xị|xi|lít|lit)(?:[ \t]*(rưỡi|ruoi|\d(?!\d|[ \t]*(?:tháng|thang|năm|nam|%))))?(?![\p{L}\d])`
const colloquialAmount = new RegExp(quantity, 'giu')

/** Normalize only the parsing copy. Evidence quotes must retain the original wording. */
export function normalizeColloquialMoney(raw: string) {
  return raw.normalize('NFC')
    .replace(/(?<![\p{L}\d.,+-])(\d{1,2})[ \t]+(?:năm|nam)[ \t]+(?:rưỡi|ruoi)(?!\p{L})/giu,
      (_match, years: string) => `${Number(years) * 12 + 6} tháng`)
    .replace(/(?<![\p{L}\d.,+-])(\d{1,3})[ \t]+(?:chấm|cham)(?:[ \t]+(\d{1,3})(?!\d))?(?!\p{L})/giu,
      (_match, whole: string, fraction?: string) => `${whole}${fraction ? `,${fraction}` : ''}%`)
    .replace(colloquialAmount, (match, whole: string | undefined, gap: string | undefined,
      unit: string, fraction: string | undefined, index: number, source: string) => {
      const unitKey = normalizeVietnamese(unit)
      if (!whole && !fraction) return match
      const following = source.slice(index + match.length, index + match.length + 32)
      if (unitKey === 'm' && (gap || /^[²³]/u.test(following) || (fraction && /^[23]$/u.test(fraction)))) return match
      if (unitKey === 'lit' && /^(?:xang|dau|nuoc|sua|ruou|bia|dung dich)\b/u.test(normalizeVietnamese(following))) return match
      if (fraction && whole && /[.,]/u.test(whole)) return match
      const digit = fraction && /^\d$/.test(fraction) ? fraction : undefined
      const decimal = digit ?? (fraction ? '5' : undefined)
      if (!whole && digit) return match
      const quantity = `${whole ?? '1'}${decimal ? `,${decimal}` : ''}`
      if (units[unitKey] !== 'trăm nghìn') return `${quantity} ${units[unitKey]}`
      // Express units of 100,000 in thousands by moving the decimal two places.
      const [integer, fractional = ''] = quantity.split(/[.,]/u)
      const places = fractional.padEnd(2, '0')
      return `${integer}${places.slice(0, 2)}${places.length > 2 ? ',' + places.slice(2) : ''} nghìn`
    })
}

const hypothetical = /\b(?:neu|gia su|vi du|thu tinh|tinh thu|mo phong|gia dinh)\b/
const thirdParty = /\b(?:ban|anh|chi|chong|vo|em(?: trai| gai)?|bo|me|con|nguoi than) (?:cua )?(?:toi|minh|em)\b/
const negated = /\b(?:khong|chua|chang|dung)\b/
const prospective = /\b(?:muon|dinh|tinh|du dinh|sap|can|se) vay\b/
const existing = /\b(?:dang no|dang tra gop|dang vay|da vay|du no (?:con lai|hien tai))\b/
const preference = /^(?:(?:toi|minh|em) )?(?:khong|chang) (?:thich|ua|uu tien|(?:muon )?(?:vay|chon|gui))\b/u

export function splitModalityClauses(raw: string) {
  return raw.split(/[;\n]+|,(?!\d)|[.!?](?!\d)|\s+(?:nhưng|nhung|còn|con)\s+|\s+(?:và|va)\s+(?=(?:(?:tôi|toi|mình|minh|em)\s+)?(?:không|khong|chưa|chua|chẳng|chang|đừng|dung)(?!\p{L}))/iu)
}

export function modalityGate(raw: string) {
  const plain = normalizeVietnamese(raw)
  const isHypothetical = hypothetical.test(plain)
  const isThirdParty = thirdParty.test(plain)
  const isNegated = negated.test(plain)
  const isProspective = prospective.test(plain)
  const clauses = splitModalityClauses(raw).map(normalizeVietnamese)
  const isNegativePreference = clauses.some(clause => preference.test(clause))
  const hasNegatedAssertion = clauses.some(clause => negated.test(clause) && !preference.test(clause))
  const canWrite = !isHypothetical && !isThirdParty && !hasNegatedAssertion
  return {
    isHypothetical, isThirdParty, isNegated, isProspective, isNegativePreference,
    canWrite,
    canRecordExistingDebt: canWrite && !isProspective && existing.test(plain),
  }
}
