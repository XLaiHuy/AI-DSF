import { normalizeVietnamese } from './data/trusted-institutions'

const units: Record<string, string> = {
  ty: 'tỷ', ti: 'tỷ', toi: 'tỷ',
  trieu: 'triệu', tr: 'triệu', m: 'triệu', cu: 'triệu', chai: 'triệu',
  xi: 'trăm nghìn', lit: 'trăm nghìn',
}

const quantity = String.raw`(?<![\p{L}\d.,+-])(?:(\d{1,16})[ \t]*)?(tỷ|tỉ|ty|ti|tỏi|toi|triệu|trieu|tr|m|củ|cu|chai|xị|xi|lít|lit)(?:[ \t]*(rưỡi|ruoi|\d(?!\d|[ \t]*(?:tháng|thang|năm|nam|%))))?(?![\p{L}\d])`
const colloquialAmount = new RegExp(quantity, 'giu')

/** Normalize only the parsing copy. Evidence quotes must retain the original wording. */
export function normalizeColloquialMoney(raw: string) {
  return raw.normalize('NFC')
    .replace(/(?<![\p{L}\d.,+-])(\d{1,2})[ \t]+(?:năm|nam)[ \t]+(?:rưỡi|ruoi)(?!\p{L})/giu,
      (_match, years: string) => `${Number(years) * 12 + 6} tháng`)
    .replace(/(?<![\p{L}\d.,+-])(\d{1,3})[ \t]+(?:chấm|cham)(?:[ \t]+(\d{1,3})(?!\d))?(?!\p{L})/giu,
      (_match, whole: string, fraction?: string) => `${whole}${fraction ? `,${fraction}` : ''}%`)
    .replace(colloquialAmount, (match, whole: string | undefined, unit: string, fraction?: string) => {
      const unitKey = normalizeVietnamese(unit)
      if (!whole && !fraction) return match
      const digit = fraction && /^\d$/.test(fraction) ? fraction : undefined
      const decimal = digit ?? (fraction ? '5' : undefined)
      if (!whole && digit) return match
      // Moving the decimal one place expresses units of 100,000 in thousands.
      if (units[unitKey] === 'trăm nghìn') return `${whole ?? '1'}${decimal ?? '0'}0 nghìn`
      return `${whole ?? '1'}${decimal ? `,${decimal}` : ''} ${units[unitKey]}`
    })
}

const hypothetical = /\b(?:neu|gia su|vi du|thu tinh|tinh thu|mo phong|gia dinh)\b/
const thirdParty = /\b(?:ban|anh|chi|chong|vo|em(?: trai| gai)?|bo|me|con|nguoi than) (?:cua )?(?:toi|minh|em)\b/
const negated = /\b(?:khong|chua|chang|dung)\b/
const prospective = /\b(?:muon|dinh|tinh|du dinh|sap|can|se) vay\b/
const existing = /\b(?:dang no|dang tra gop|dang vay|da vay|du no (?:con lai|hien tai))\b/

export function modalityGate(raw: string) {
  const plain = normalizeVietnamese(raw)
  const isHypothetical = hypothetical.test(plain)
  const isThirdParty = thirdParty.test(plain)
  const isNegated = negated.test(plain)
  const isProspective = prospective.test(plain)
  const canWrite = !isHypothetical && !isThirdParty && !isNegated
  return {
    isHypothetical, isThirdParty, isNegated, isProspective,
    canWrite,
    canRecordExistingDebt: canWrite && !isProspective && existing.test(plain),
  }
}
