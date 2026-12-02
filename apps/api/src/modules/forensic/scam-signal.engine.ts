import type { FindingSeverity, ForensicAuditResponse, RuleCode } from '@fincopilot/shared-types'
import { findInstitution, normalizeVietnamese, type CatalogInstitution } from './data/trusted-institutions'
import type { DiscourseAnalysis, ScopedClause } from './discourse-guard'
import type { CanonicalizedText } from './text-canonicalizer'

type Finding = ForensicAuditResponse['findings'][number]

export type ScamFamily = 'PHISHING_DEVICE' | 'ADVANCE_FEE' | 'FREEZE_TRAP' | 'LEGAL_COERCION' | 'CIC_AND_ILLEGAL_CREDIT'

export interface CompositionalSignalResult {
  findings: Finding[]
  families: ScamFamily[]
  calibratedScore: number
  userNotTransferredYet: boolean
  matchedOfficialBankNotice: boolean
}

const officialDomains = new Set([
  'vietcombank.com.vn', 'portal.vietcombank.com.vn',
  'techcombank.com', 'techcombank.com.vn',
  'bidv.com.vn', 'vietinbank.vn', 'agribank.com.vn',
  'vpbank.com.vn', 'mbbank.com.vn', 'acb.com.vn',
  'tpb.vn', 'sacombank.com.vn', 'vib.com.vn',
  'hdbank.com.vn', 'seabank.com.vn', 'ocb.com.vn',
  'fecredit.com.vn', 'homecredit.vn', 'miraeasset.com.vn',
  'shinhanfinance.com.vn', 'mcredit.com.vn', 'momo.vn',
  'zalopay.vn', 'sbv.gov.vn', 'cic.gov.vn', 'dichvucong.gov.vn',
  'example.com', 'example.org',
])

const riskyTlds = /\.(?:vip|xyz|top|click|online|icu|cfd|buzz|loan|club|site|shop|work|fun)$/i
const shortenerHosts = new Set(['bit.ly', 'tinyurl.com', 't.ly', 'cutt.ly', 'is.gd', 'rb.gy', 'shorturl.at'])
const financeContext = /\b(?:vay|han muc|tin chap|ngan hang|giai ngan|cic|no xau|vneid|sinh trac hoc|the tin dung|otp|internet banking|smartotp|xac nhan nhan tien|truy cap|dang nhap|tai app|cau hinh)\b/

const urlRegex = /(?:https?:\/\/|(?<![a-z0-9@._-]))((?:[a-z0-9-]+\.)+[a-z]{2,24})(?:\/[^\s<>"'()[\]]*)?/giu
const apkRegex = /\b[a-z0-9_.-]{2,60}\.apk\b/iu

function pickQuote(rawText: string, clauses: readonly ScopedClause[], pattern: RegExp): string {
  const matchedClause = clauses.find(clause => pattern.test(clause.normalized))
  if (matchedClause?.raw) return matchedClause.raw.slice(0, 320)
  const firstLine = rawText.split(/\r?\n/).map(line => line.trim()).find(Boolean) ?? rawText
  return firstLine.slice(0, 320)
}

function isOfficialHost(host: string) {
  const lower = host.toLowerCase().replace(/\.$/, '')
  for (const domain of officialDomains) {
    if (lower === domain || lower.endsWith('.' + domain)) return true
  }
  return false
}

function extractSuspiciousUrls(defangedText: string) {
  const hits: string[] = []
  for (const match of defangedText.matchAll(urlRegex)) {
    const full = match[0]
    const host = (match[1] ?? '').toLowerCase()
    if (!host || isOfficialHost(host)) continue
    if (shortenerHosts.has(host) || riskyTlds.test(host) ||
      (/\b(?:vay|no-?xau|cic|sinh-?trac|giai-?ngan|han-?muc|card|taichinh)\b/i.test(host) && /\.\w+$/.test(host))) {
      hits.push(full)
    }
  }
  return hits
}

const advanceFeeTransferVerb = /\b(?:chuyen(?: khoan)?|nap(?: them)?|dong(?: truoc)?|dat coc|coc truoc|thanh toan|nop|ton phi|ck|transfer)\b/
const advanceFeeReason = /\b(?:phi bao hiem|tien bao chung|chong bung no|chung minh nang luc tai chinh|ky gop dau tien|phi cong chung.{0,20}dien tu|dau moc do|phi nang diem tin dung|luong uu tien vip|thue vat giai ngan|chong rua tien|xac minh dong tien sach|phi lam ho so|lam dep(?: ho so)? sao ke|quet dong tien|quy bao lanh|tien bao lanh|phi cong he thong|phi xuat giay xac nhan xoa no|phi coc|phi dich vu|insurance fee|advance fee)\b/
const legitimateCollateralClause = /\bphi (?:tham dinh tai san|cong chung(?!.{0,20}dien tu)|dang ky giao dich bao dam|bao hiem chay no bat buoc)\b/
const explicitBankContext = /\b(?:vietcombank|vcb|bidv|vietinbank|agribank|techcombank|tcb|vpbank|mb ?bank|mbb|acb|vib|tp ?bank|sacombank)\b/
const explicitOnlineNotaryScam = /\b(?:hop dong dien tu|dau moc do|qua momo|stk ca nhan|tai khoan ca nhan|stk ke toan|stk thu quy)\b/
const personalSettlementChannel = /\b(?:tai khoan ca nhan|stk ca nhan|stk ke toan|stk thu quy|ke toan ca nhan|tai khoan bao lanh|tai khoan lien ket tham dinh|qua momo|vi ca nhan)\b/
const refundAfterDisbursement = /\b(?:hoan lai.*?(?:giai ngan|nhan tien|thanh cong)|hoan tien gap doi|tra lai du|cong (?:them|ca|chung).*?(?:giai ngan|ve the))\b/

const freezeState = /\b(?:bi dong bang|khoan vay.{0,30}dong bang|bi phong toa|phong toa.{0,30}sai stk|lenh rut.{0,25}bi treo|bi treo|tam (?:thoi )?bi khoa|bi khoa do sai|tam giu khoan giai ngan|sai so tai khoan|sai stk|sai 1 so cuoi|sai ten(?: chu)? tai khoan|sai thong tin thu huong|loi giai ngan|sai ma rut tien|khong khop dau|diem uy tin.{0,20}tut|tai khoan thuong khong nhan duoc han muc|phi huy hop dong)\b/
const freezeAction = /\b(?:nap(?: them| doi ung| ky quy)?|chuyen(?: lai| them| doi ung| xac minh| xac thuc)?|de xac thuc|dong(?: tien| phi)?|nop.{0,20}bao lanh|mo khoa|mo cong|sua lai stk|giai bang|giai toa|nang cap luong|reset ma|xoa du lieu|xac minh chinh chu|20%|30%|15%)\b/

const legalHarassmentPressure = /\b(?:khoi kien|bo phan phap ly|phong phap che|cong van.{0,30}cong an|bao ve dia phuong|co quan noi lam viec|chiu trach nhiem phap ly|toi co y lam sai lech|day thong tin len no xau cic|thu hoi no theo quy dinh phap luat|ngan hang nha nuoc.{0,25}tam giu|dang anh.{0,25}len mang|danh ba nguoi than)\b/
const urgencyDeadline = /\b(?:1 tieng|2 gio|24h|trong 60 giay|truoc 1[678]h(?:00)?|trong hom nay)\b/

const cicErasureOffer = /\b(?:xoa no xau|xoa lich su cham tra|ha nhom no|sach lich su tin dung|day sach lich su xuong nhom 1|ho so trang tach ma dinh danh cic|xoa sach du lieu.{0,55}cic|goi xoa nhanh lich su|xoa lich su tin dung|phi xuat giay xac nhan xoa no|can thiep.{0,20}cic|bung app vay tien)\b/
const badDebtSolicitation = /\b(?:bao no xau|ke ca no xau|no xau van lam duoc|bad debt ok|dinh vet den ngan hang|boc.{0,15}bat ho|bao dau ho so|duyet 100%)\b/
const informalFastLure = /\b(?:khong tham dinh|khong goi nguoi than|khong giu giay to|khong can phu huynh biet|khong can chung minh thu nhap|chi can cccd|chup.{0,15}can cuoc|zalo|telegram|inbox|cham bai|5p|10p|15p|5 phut|10 phut|15 phut|0[., ][4-8]%|0% lai suat|fast cash|no call family)\b/

export function evaluateCompositionalScamSignals(input: {
  rawText: string
  canonical: CanonicalizedText
  discourse: DiscourseAnalysis
  existingRuleCodes: ReadonlySet<RuleCode>
  institutions: readonly CatalogInstitution[]
}): CompositionalSignalResult {
  const empty: CompositionalSignalResult = {
    findings: [],
    families: [],
    calibratedScore: 0,
    userNotTransferredYet: input.discourse.userNotTransferredYet,
    matchedOfficialBankNotice: input.discourse.isOfficialBenignBankNotice,
  }
  const { discourse, canonical } = input
  if (discourse.isOfficialAntiScamAdvisory || discourse.isCasualPeerLoan || discourse.isOfficialBenignBankNotice) {
    return empty
  }

  const findings: Finding[] = []
  const families: ScamFamily[] = []
  const add = (
    family: ScamFamily,
    ruleCode: RuleCode,
    severity: FindingSeverity,
    scoreImpact: number,
    title: string,
    description: string,
    quotePattern: RegExp,
  ) => {
    families.push(family)
    if (input.existingRuleCodes.has(ruleCode) || findings.some(f => f.ruleCode === ruleCode)) return
    findings.push({
      ruleCode,
      severity,
      scoreImpact,
      title,
      description,
      evidenceQuote: pickQuote(input.rawText, discourse.clauses, quotePattern),
      matchedIndicatorId: null,
    })
  }

  const plain = canonical.normalized
  const defangedPlain = normalizeVietnamese(canonical.defanged)
  const fullContext = plain + ' ' + defangedPlain

  // 1. Cross-Document Phishing URL / Shortener / Sideload APK / iOS Profile / iCloud / OTP Takeover
  const urls = extractSuspiciousUrls(canonical.defanged)
  const hasApk = apkRegex.test(canonical.defanged) || /\b[\w-]+ apk\b/.test(fullContext)
  const storeMaintenanceLure = /\b(?:ch play|app store|google play)\b.{0,30}\b(?:bao tri|loi)\b/.test(fullContext) &&
    /\b(?:tai file|cai dat truc tiep|file apk|cap quyen)\b/.test(fullContext)
  const invasivePerm = /\b(?:tro nang|accessibility|quyen truy cap danh ba|cap quyen.{0,25}danh ba|dong bo ma otp)\b/.test(fullContext)
  const iosProfileTrap = /\btai cau hinh\b/.test(fullContext) && /\b(?:quan ly vpn|tin cay nha phat trien)\b/.test(fullContext)
  const icloudTrap = /\b(?:thoat icloud|dang nhap tai khoan icloud)\b/.test(fullContext) && /\b(?:vay|tien|tai san dam bao)\b/.test(fullContext)
  const otpTakeover = (/\b(?:ma so 6 chu so|6 chu so|mat khau smartotp|nhap ma otp xac nhan)\b/.test(fullContext) &&
      /\b(?:doc nhanh|doc ma|nhap ma|60 giay|giai ngan|nang han muc|nhan tien|kich hoat)\b/.test(fullContext)) ||
    (/\bquet ma qr\b.{0,45}\bdang nhap internet banking\b/.test(fullContext)) ||
    (/\brut tien mat tu vi tra sau\b/.test(fullContext) && /\b(?:cccd|otp)\b/.test(fullContext))

  if (iosProfileTrap || icloudTrap) {
    add(
      'PHISHING_DEVICE',
      'RULE_09_BIOMETRIC_OTP_PHISHING',
      'CRITICAL',
      90,
      icloudTrap ? 'Bẫy chiếm quyền iCloud làm tài sản đảm bảo' : 'Dụ cài cấu hình VPN/Enterprise trái phép trên iOS',
      'Kẻ gian yêu cầu thoát/đăng nhập iCloud lạ hoặc tin cậy cấu hình thiết bị để khóa máy từ xa và tống tiền hoặc đọc trộm dữ liệu.',
      /(?:icloud|cau hinh|tin cay nha phat trien)/,
    )
  } else if (hasApk || storeMaintenanceLure || (invasivePerm && /\b(?:cai|tai|app|apk)\b/.test(fullContext))) {
    add(
      'PHISHING_DEVICE',
      'RULE_09_BIOMETRIC_OTP_PHISHING',
      'CRITICAL',
      88,
      'Dụ cài tệp .apk ngoài kho ứng dụng chính thức',
      'Viện lý do kho ứng dụng bảo trì để gửi file .apk và xin quyền Trợ năng/Danh bạ là chiêu cài mã độc đánh cắp OTP và kiểm soát điện thoại.',
      /(?:apk|ch play|tro nang|danh ba)/,
    )
  } else if (otpTakeover) {
    add(
      'PHISHING_DEVICE',
      'RULE_09_BIOMETRIC_OTP_PHISHING',
      'CRITICAL',
      88,
      'Chiếm đoạt mã OTP hoặc đăng nhập ngân hàng/ví điện tử',
      'Không bao giờ đọc mã xác thực OTP, nhập mật khẩu SmartOTP hay quét QR đăng nhập Internet Banking cho người lạ dưới áp lực thời gian.',
      /(?:otp|smartotp|internet banking|vi tra sau)/,
    )
  } else if (urls.length > 0 && financeContext.test(fullContext)) {
    add(
      'PHISHING_DEVICE',
      'RULE_09_BIOMETRIC_OTP_PHISHING',
      'CRITICAL',
      86,
      'Đường dẫn lạ giả mạo ngân hàng hoặc cổng xác nhận vay',
      `Phát hiện liên kết đáng ngờ (${urls[0].slice(0, 60)}) không thuộc tên miền chính thức của ngân hàng hay cơ quan nhà nước.`,
      /(?:http|bit\.ly|vip|xyz|top|click|online|vay|cic|truy cap|nhan tien)/,
    )
  }

  // 2. Advance-Fee / Pre-Disbursement Transfer (clause-scoped negation!)
  const activeClauses = discourse.clauses.filter(clause => !clause.hasReassuringNegation)
  const loanOrFeeContext = /\b(?:vay|giai ngan|khoan vay|ho so|phi|coc|bao lanh|bao chung|quy|xoa no|han muc)\b/
  const isLegitimateBankCollateralClause = (t: string) =>
    legitimateCollateralClause.test(t) && !explicitOnlineNotaryScam.test(fullContext) &&
    (explicitBankContext.test(fullContext) || normalizeClaimedInstitutions(input.rawText, input.institutions).some(inst => inst?.status === 'LICENSED'))
  const hasScopedAdvanceFee = activeClauses.some((clause) => {
    const t = clause.normalized
    if (isLegitimateBankCollateralClause(t)) return false
    const hasTransfer = advanceFeeTransferVerb.test(t) || /\b(?:phi|coc|bao chung|bao lanh)\b/.test(t)
    const isPreDisbursement = /\b(?:de.{0,25}(?:giai ngan|nhan tien|mo luong|mo cong|duyet)|truoc khi|khi giai ngan)\b/.test(fullContext) ||
      (personalSettlementChannel.test(t) && loanOrFeeContext.test(fullContext)) || refundAfterDisbursement.test(t) || refundAfterDisbursement.test(fullContext)
    return hasTransfer && (
      advanceFeeReason.test(t) ||
      (advanceFeeTransferVerb.test(t) && ((personalSettlementChannel.test(t) && loanOrFeeContext.test(fullContext)) || (refundAfterDisbursement.test(t) && /\bvay|giai ngan\b/.test(fullContext)))) ||
      (advanceFeeTransferVerb.test(t) && isPreDisbursement && /\b(?:phi|coc|thue vat|bao chung|bao lanh|ky gop)\b/.test(t))
    )
  })
  const crossClauseAdvanceFee = !hasScopedAdvanceFee &&
    activeClauses.some(c => !isLegitimateBankCollateralClause(c.normalized) && advanceFeeTransferVerb.test(c.normalized)) &&
    activeClauses.some(c => !isLegitimateBankCollateralClause(c.normalized) && (advanceFeeReason.test(c.normalized) || refundAfterDisbursement.test(c.normalized)))
  if (hasScopedAdvanceFee || crossClauseAdvanceFee) {
    add(
      'ADVANCE_FEE',
      'RULE_01_UPFRONT_FEE_QR',
      'CRITICAL',
      86,
      'Dấu hiệu lừa đảo thu phí hoặc đặt cọc trước khi giải ngân',
      'Ngân hàng và công ty tài chính hợp pháp không thu phí bảo hiểm, thuế VAT, phí công chứng, phí chống rửa tiền hay tiền bảo chứng vào tài khoản cá nhân trước khi giải ngân.',
      /(?:phi |bao chung|bao lanh|dat coc|coc truoc|ky gop|vat|chong rua tien|quet dong tien|stk |chuyen khoan|chuyen |nap )/,
    )
  }

  // 3. Account Freeze / Sai STK / Escalation Trap
  if (freezeState.test(fullContext) && (freezeAction.test(fullContext) || activeClauses.some(c => c.isConditionalThreat))) {
    add(
      'FREEZE_TRAP',
      'RULE_02_ERROR_102_FREEZE_TRAP',
      'CRITICAL',
      89,
      'Bẫy báo đóng băng khoản vay hoặc sai số tài khoản để ép nạp tiền',
      'Kẻ gian tự tạo lỗi sai số tài khoản, phong tỏa lệnh rút hoặc hạ điểm uy tín để ép chuyển thêm tiền mở khóa. Đây là bẫy thu tiền liên hoàn.',
      /(?:dong bang|phong toa|sai s(?:o )?t(?:ai )?k|sai ten|bi treo|bi khoa|sai ma rut|diem uy tin|phi huy|mo khoa)/,
    )
  }

  // 4. Coercive Legal / Harassment Ultimatum
  if (legalHarassmentPressure.test(fullContext) &&
    (advanceFeeTransferVerb.test(fullContext) || urgencyDeadline.test(fullContext) || freezeState.test(fullContext))) {
    add(
      'LEGAL_COERCION',
      'RULE_11_DEEPFAKE_URGENT_COERCION',
      'CRITICAL',
      87,
      'Đe dọa khởi kiện, báo công an hoặc bêu riếu để ép chuyển tiền',
      'Sử dụng danh nghĩa phòng pháp chế, công văn giả hoặc đe dọa danh bạ người thân kèm hạn chót ngắn là thủ đoạn cưỡng ép tâm lý nhằm chiếm đoạt tiền.',
      /(?:khoi kien|phap ly|phap che|cong an|dia phuong|cic|dang anh|danh ba|chiu trach nhiem)/,
    )
  }

  // 5. Impossible Credit Guarantees (Fake CIC Erasure, Bad-Debt Solicitation, Evasion)
  const cicOffer = cicErasureOffer.test(fullContext) &&
    !activeClauses.every(c => c.hasReassuringNegation) &&
    !/\bkhong co bat ky ca nhan hay to chuc nao\b/.test(fullContext)
  if (cicOffer) {
    add(
      'CIC_AND_ILLEGAL_CREDIT',
      'RULE_04_UNLICENSED_OR_IMPERSONATION',
      'CRITICAL',
      86,
      'Quảng cáo dịch vụ xóa nợ xấu CIC giả mạo',
      'Theo quy định của Ngân hàng Nhà nước, không cá nhân hay tổ chức nào có thể xóa hoặc can thiệp lịch sử tín dụng CIC bằng tiền hay “tách mã định danh”.',
      /(?:cic|no xau|cham tra|ha nhom no|xoa)/,
    )
  } else if (badDebtSolicitation.test(fullContext) && (informalFastLure.test(fullContext) || canonical.hasEvasionObfuscation)) {
    add(
      'CIC_AND_ILLEGAL_CREDIT',
      'RULE_04_UNLICENSED_OR_IMPERSONATION',
      'CRITICAL',
      78,
      'Quảng cáo cho vay bao nợ xấu, không thẩm định bất thường',
      'Lời mời vay giải ngân siêu tốc, bao nợ xấu, không thẩm định qua Zalo/Telegram là đặc trưng của bẫy thu phí trước hoặc tín dụng đen.',
      /(?:no xau|tham dinh|bat ho|bad debt|zalo|telegram|cccd)/,
    )
  } else if (canonical.hasEvasionObfuscation &&
    /\b(?:vay|han muc|ho tro von|giai ngan|lai suat)\b/.test(fullContext) &&
    (informalFastLure.test(fullContext) || advanceFeeTransferVerb.test(fullContext) || urls.length > 0)) {
    add(
      'CIC_AND_ILLEGAL_CREDIT',
      'RULE_04_UNLICENSED_OR_IMPERSONATION',
      'CRITICAL',
      80,
      'Nội dung chào vay cố tình lách bộ lọc bằng ký tự biến dạng',
      'Tổ chức tín dụng hợp pháp không chèn dấu chấm, emoji hay ký tự số thay chữ để né bộ lọc khi chào mời vay vốn.',
      /(?:vay|von|giai ngan|zalo|inbox|link|chuyen)/,
    )
  }

  // Avoid generic institution impersonation check falsely matching inside already-caught official notice;
  // check named institution mismatch only if no family fired yet.
  const distinctFamilies = [...new Set(families)]
  if (!findings.length) {
    return { ...empty, families: distinctFamilies }
  }
  const base = Math.max(...findings.map(f => f.scoreImpact))
  const familyBonus = Math.min(8, Math.max(0, distinctFamilies.length - 1) * 4)
  const evasionBonus = canonical.hasEvasionObfuscation ? 3 : 0
  const calibratedScore = Math.min(95, Math.max(75, base + familyBonus + evasionBonus))

  return {
    findings,
    families: distinctFamilies,
    calibratedScore,
    userNotTransferredYet: discourse.userNotTransferredYet,
    matchedOfficialBankNotice: false,
  }
}

export function normalizeClaimedInstitutions(text: string, institutions: readonly CatalogInstitution[]) {
  const plain = normalizeVietnamese(text)
  const known = ['Vietcombank', 'Techcombank', 'BIDV', 'VPBank', 'MBBank', 'ACB', 'TPBank', 'FE Credit', 'Home Credit', 'Mirae Asset Finance', 'Shinhan Finance', 'MoMo']
  return known.filter(name => plain.includes(normalizeVietnamese(name))).map(name => findInstitution(name, institutions)).filter(Boolean)
}
