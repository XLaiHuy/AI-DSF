import { normalizeVietnamese } from './data/trusted-institutions'
import type { CanonicalizedText } from './text-canonicalizer'

export interface DiscourseAnalysis {
  isOfficialAntiScamAdvisory: boolean
  isOfficialBenignBankNotice: boolean
  isCasualPeerLoan: boolean
  isUserVictimQuery: boolean
  userNotTransferredYet: boolean
  clauses: readonly ScopedClause[]
}

export interface ScopedClause {
  raw: string
  normalized: string
  isConditionalThreat: boolean
  hasReassuringNegation: boolean
}

const officialBankWarningPattern = /\b(?:canh bao|luu y|khuyen cao)\b/
const officialBankEntityPattern = /\b(?:ngan hang|nhnn|ngan hang nha nuoc|vietcombank|techcombank|mb ?bank|bidv|vietinbank|agribank|acb|vpbank|tpbank|sacombank)\b/
const officialWarningReassurance = /\b(?:khong bao gio yeu cau|khong co bat ky ca nhan hay to chuc nao|canh giac voi cac link la|khong yeu cau cap nhat qua duong link la|khong the xoa no xau cic bang tien)\b/

const untrustedUrl = /https?:\/\/[^\s]*\.(?:vip|xyz|top|click|online|icu|cfd|buzz|loan|club|site|shop|work|fun)\b|https?:\/\/(?:bit\.ly|tinyurl\.com|t\.ly|cutt\.ly|is\.gd)\b|\b(?:vaynhanh|giaingan|xoanoxau|sinh-trac|card-vip|taichinh-ios)[^\s]*\.(?:vip|xyz|top|click|online)\b/i
const hasNamedApkOrInstallTrap = /\b[a-z0-9_-]{2,}\.apk\b|\b(?:cau hinh|tin cay nha phat trien|thoat icloud)\b|\bch play dang (?:bao tri|loi)\b/i
const transferFeeDemand = /\b(?:chuyen|nap|dong|dat coc|nop|chuyen khoan)\b.{0,55}\b(?:phi bao hiem|phi mo khoa|tien bao chung|ky quy|phi ho so|phi giai ngan|phi coc|phi huy hop dong|xac minh chinh chu|20%|30%)\b/

const conditionalThreatPattern = /\b(?:neu khong|khong chiu)\b.{0,55}\b(?:chuyen|nap|dong|xu ly|hoan tat|tra|xac minh|mo khoa)\b|\b\d{1,2}\s*(?:tieng|gio|h)\b.{0,20}\b(?:nua )?(?:khong|neu khong)\b.{0,25}\b(?:chuyen|nap|dong)\b/
const trueNegationPattern = /\b(?:khong (?:bao gio )?(?:yeu cau|thu phi|can thuc hien|can phai|can chuyen|mat phi)|khong co bat ky ca nhan hay to chuc nao|ben e(?:m)? (?:k|khong) thu phi|ben minh (?:k|khong) thu phi|(?:dung|cho|khong|chua) (?:nop|chuyen|dong|tra|thanh toan)(?: phi)?)\b/
const coerciveConsequencePattern = /\b(?:khoi kien|phap ly|phong phap che|cong an phuong|bao ve dia phuong|co quan noi lam viec|no xau cic|thu hoi no|huy hop dong|dang anh|danh ba nguoi than|dong bang)\b/

export function splitScopedClauses(rawText: string, normalizedLines?: readonly string[]): ScopedClause[] {
  const parts = rawText
    .split(/\r?\n+|(?<=[.!?])\s+|;\s+|,\s*(?=(?:a |anh |chi |em |ban |quy khach )?(?:chi can|nhung|tuy nhien|neu khong)\b)/iu)
    .map(part => part.trim())
    .filter(Boolean)
  const sources = parts.length ? parts : normalizedLines?.map(line => line.trim()).filter(Boolean) ?? []
  return sources.map((part) => {
    const plain = normalizeVietnamese(part)
    const isConditionalThreat = conditionalThreatPattern.test(plain) ||
      (/\b(?:neu khong|khong dong)\b/.test(plain) && coerciveConsequencePattern.test(plain))
    const hasReassuringNegation = !isConditionalThreat &&
      !(/\bchi can\b.{0,25}\b(?:chuyen|nap|dong|ck)\b/.test(plain)) &&
      trueNegationPattern.test(plain)
    return { raw: part, normalized: plain, isConditionalThreat, hasReassuringNegation }
  })
}

export function analyzeDiscourse(_raw: string, canonical: CanonicalizedText): DiscourseAnalysis {
  const plain = canonical.normalized
  const defanged = normalizeVietnamese(canonical.defanged)
  const combined = plain + ' ' + defanged
  const hasBadChannel = untrustedUrl.test(canonical.defanged) || hasNamedApkOrInstallTrap.test(canonical.defanged) || hasNamedApkOrInstallTrap.test(plain)
  const officialBankWarning = officialBankWarningPattern.test(plain) &&
    officialBankEntityPattern.test(plain) &&
    officialWarningReassurance.test(plain)

  const isOfficialAntiScamAdvisory = officialBankWarning && !hasBadChannel

  const hasUpfrontDemand = !isOfficialAntiScamAdvisory && transferFeeDemand.test(plain)
  const hasCicErasureOffer = !isOfficialAntiScamAdvisory && /\b(?:nhan|ho tro|co goi|cam ket|dich vu)\b.{0,30}\b(?:xoa no xau|xoa lich su cham tra|ha nhom no|tach ma dinh danh cic)\b/.test(plain)

  const officialAppInstruction = /\b(?:vcb digibank|acb one|vpbank neo|tpbank mobile|fe online|mbbank chinh thuc|ung dung momo|tai quay giao dich|chi nhanh \w+|app store google play)\b/.test(plain)
  const completedOrRefundNotice = /\b(?:da duoc giai ngan thanh cong|da nhan thanh toan|da duoc tu dong hoan ve tai khoan goc|khong can thuc hien them thao tac nao|nhac nho thanh toan|nhac hen vi tra sau|thong bao sao ke)\b/.test(plain)
  const isOfficialBenignBankNotice = !canonical.hasEvasionObfuscation &&
    !hasBadChannel && !hasUpfrontDemand && !hasCicErasureOffer &&
    (completedOrRefundNotice || (officialAppInstruction && /\b(?:thong bao|du dieu kien|den han thanh toan|qua han \d+ ngay|bang tinh minh hoa|cam on quy khach)\b/.test(plain)))

  const isCasualPeerLoan = !canonical.hasEvasionObfuscation && !hasBadChannel && !hasUpfrontDemand &&
    /\b(?:e may oi|cho tao vay tam|cho minh vay tam|cho tao muon)\b/.test(plain) &&
    !/\b(?:phi bao hiem|mo khoa|loi 102|xoa no xau|bao no xau)\b/.test(plain)

  const isUserVictimQuery = /\b(?:cho (?:em|minh|toi) hoi(?: chut)?|co phai lua dao khong|nhu vay co phai lua dao)\b/.test(plain)
  const userNotTransferredYet = isUserVictimQuery &&
    /\b(?:em|minh|toi) chua (?:chuyen tien|chuyen|nap|dong|gui)\b/.test(plain)

  const clauses = splitScopedClauses(canonical.deobfuscated || canonical.defanged, [combined])

  return {
    isOfficialAntiScamAdvisory,
    isOfficialBenignBankNotice,
    isCasualPeerLoan,
    isUserVictimQuery,
    userNotTransferredYet,
    clauses,
  }
}
