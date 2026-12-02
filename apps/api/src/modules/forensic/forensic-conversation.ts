import { AI_TASK_SCHEMAS, handoffRoutes, type ForensicAuditFields, type ForensicGuidance } from '@fincopilot/shared-types'
import { hasInternalIdentifierLeak } from '../../common/untrusted-text'
import { amountToken, rateToken, termToken, copilotBankCodes, copilotIntent, copilotLoanGoal, isPlanningIntent, type CopilotInput, type CopilotIntent, type ExtractedSlots as Slots, type SurveyDomain } from './copilot-input'
import { copilotLoanQuote } from './copilot-loan-quote'
import { compressConversationContext } from './context-compressor'
import type { ConversationSessionState } from './conversation-session.store'
import type { AiGatewayService } from '../ai-gateway/ai-gateway.service'
import { hasSuspiciousContext } from './complexity-router'
import { findInstitution, normalizeVietnamese } from './data/trusted-institutions'
import { screened } from './forensic-chat-stream'
import { assistantIntro, expandTeencode, forensicRefusal, hasConcreteFinancialEvidence, hasFinancialDomain, inspectForensicInput,
  isOffTopicPrompt, stripVietnameseParticles, type TeencodeAlias } from './forensic-prompt-guard'
import { parseVnd } from './hard-rules.engine'
import { formatCaseAmount } from './payment-qr-description'
import { maskForensicText } from './qr-evidence'
import { modalityGate, normalizeColloquialMoney } from './vn-colloquial-money'

type Guidance = Omit<ForensicGuidance, 'type'>
type History = NonNullable<ForensicAuditFields['preAuditHistory']>
type ConversationAi = Pick<AiGatewayService, 'generateStructured'> & Partial<Pick<AiGatewayService, 'classifyConversationRoute'>>
export type ConversationThreadContext = { rollingSummary?: string; userMemory?: readonly string[]; pageContext?: Record<string, unknown> }

const loanGoal = /^(?:(?:toi|minh|em|anh|chi) )?(?:(?:muon|can|tu van|hoi ve|tim hieu) )*vay(?: tien| von(?: kinh doanh)?| kinh doanh| mua nha| mua xe| tieu dung| tra gop| the chap| tin chap)?$/
const loanWhere = /^(?:(?:toi|minh|em|anh|chi) )?(?:(?:muon|can|nen|tu van|hoi|tim hieu) )*(?:(?:ve )?(?:noi|cho|dia chi|kenh|ngan hang) vay(?: tien| von)?|vay(?: tien| von)? (?:thi )?(?:o dau|tai dau|ngan hang nao|ben nao))$/
const investmentGoal = /^(?:(?:toi|minh|em|anh|chi) )?(?:(?:muon|can|nen|tu van|tim hieu) )*(?:dau tu(?: gi| the nao)?|quy mo)$/
const savingsGoal = /^(?:(?:toi|minh|em|anh|chi) )?(?:(?:muon|can|nen|tu van|tim hieu) )*(?:gui tiet kiem|tiet kiem|tich luy)$/
const question = /[?？]/u
const interrogative = /\b(?:bao nhieu|the nao|duoc khong|co nen|nen dau tu gi|lai gi|an toan khong|thi sao)\b/
const profileQuestion = /^(?:(?:toi|minh|em|can|muon) )*(?:kiem tra suc khoe tai chinh|danh gia tai chinh ca nhan|suc khoe tai chinh)$|^(?:(?:toi|minh|em) )?luong\b.*\bchi\b.*\bvay duoc khong$/
const genericScam = /^(?:(?:nguoi la goi (?:keu|bao|yeu cau) chuyen tien|app vay(?: tien)? (?:online|truc tuyen)|loi moi dau tu|tin nhan la) )?(?:co phai lua dao khong|co lua dao khong|lua dao khong|co uy tin khong|co an toan khong)$/
const evidenceInvitation = /^toi muon gui (?:noi dung tin nhan dang ngo|anh sao ke da che thong tin rieng de lap ho so va luu pdf trinh bao)$/
const emergency = /\b(?:chuyen nham(?: (?:stk|so tai khoan|tien))?|vua bi lua(?: dao)?|lo (?:tay )?(?:chuyen tien|chuyen khoan|nhap (?:ma )?otp|bam link|cai app)|cai (?:dat )?app la roi|da (?:gui|nhap|doc) (?:ma )?otp)\b/
const requestHelp = /\b(?:phai lam sao|lam sao|lam gi|xu ly|cach nao|cuu minh|cuu toi|giup minh|giup toi|ung cuu)\b/
const loanComparison = /^(?:(?:toi|minh|em) )?(?:(?:muon|can|tu van) )*(?:so sanh lai suat(?: vay)?|so sanh (?:cac )?khoan vay)$/
const surveyLabels: Record<SurveyDomain, string> = { LOAN: 'vay', INVEST: 'đầu tư', SAVINGS: 'tích lũy' }

const educationTopics: readonly [RegExp, string][] = [
  [/\bapr\b/, 'APR là tỷ lệ chi phí khoản vay quy đổi theo năm. So sánh APR của các khoản vay có kỳ hạn tương đương và kiểm tra những loại phí được tính vào chỉ số.'],
  [/\bear\b/, 'EAR là lãi suất hiệu dụng theo năm. Chỉ số tính cả tác động cộng dồn của lãi theo từng kỳ.'],
  [/\bdti\b/, 'DTI là tỷ lệ tổng tiền trả nợ hằng tháng trên thu nhập hằng tháng. Bạn có thể xem chỉ số này và khoản chi cố định trong Hồ sơ tài chính.'],
  [/\b(?:lai phang|du no giam dan)\b/, 'Lãi phẳng tính trên số vốn ban đầu. Lãi theo dư nợ giảm dần tính trên số gốc còn lại ở mỗi kỳ. Hãy so sánh cả lịch trả nợ và tổng chi phí.'],
  [/\bquy du phong\b/, 'Quỹ dự phòng thường lấy 3–6 tháng chi phí thiết yếu làm mốc tham chiếu. Mức phù hợp còn tùy độ ổn định của thu nhập và các khoản phải trả.'],
  [/\b(?:tran lai suat|dieu 468|lai suat dan su)\b/, 'Điều 468 Bộ luật Dân sự 2015 dùng mức 20%/năm làm trần lãi suất thỏa thuận, trừ trường hợp luật khác có quy định. Cần xem loại bên cho vay và các điều khoản cụ thể.'],
  [/\b(?:tin dung den|vay nang lai)\b/, 'Cảnh giác với yêu cầu nộp phí để giải ngân, thông tin pháp nhân mập mờ và lãi hoặc phí không ghi rõ. Bạn có thể gửi điều khoản đã che thông tin riêng để giám định.'],
  [/\b(?:phishing|lua dao gia mao)\b/, 'Phishing là hành vi giả mạo để lấy thông tin đăng nhập hoặc khiến bạn thực hiện giao dịch. Đối chiếu qua kênh chính thức và giữ kín mật khẩu, mã OTP.'],
  [/\bloi 102\b/, '“Lỗi 102” hoặc “đóng băng giải ngân” là kịch bản lừa thu phí trước. Ngân hàng được cấp phép không yêu cầu bạn chuyển tiền để mở khóa khoản vay. Hãy kiểm tra qua ứng dụng hoặc tổng đài chính thức của ngân hàng.'],
]

export function educationGuide(raw: string) {
  const plain = stripVietnameseParticles(raw)
  if (!question.test(raw) && !/\b(?:la gi|khac gi|khac nhau|phan biet|the nao|dau hieu|giai thich|tinh sao|bao nhieu)\b/.test(plain)) return null
  const matching = educationTopics.filter(([topic]) => topic.test(plain))
  return matching.length ? matching.map(([, answer]) => answer).join(' ') : null
}

const emergencyRecovery = {
  intent: 'EMERGENCY_SCAM_RECOVERY',
  message: 'Hãy liên hệ ngân hàng ngay bằng một thiết bị an toàn. Bạn có thể làm theo các bước sau.',
  checklist: [
    'Nếu đã cài ứng dụng lạ, ngắt mạng thiết bị đó và gỡ ứng dụng. Dùng một thiết bị an toàn để liên hệ ngân hàng.',
    'Gọi tổng đài trên thẻ hoặc kênh chính thức của ngân hàng. Yêu cầu khóa thẻ hoặc tài khoản và tra soát giao dịch.',
    'Giữ nguyên biên lai, tin nhắn và mã giao dịch để làm bằng chứng.',
    'Trình báo cơ quan Công an gần nhất hoặc gửi phản ánh qua VNeID chính thức.',
    'Cảnh giác với người hứa “thu hồi vốn”. Không đưa thêm tiền, mật khẩu hoặc mã OTP.',
  ],
  suggestedPrompts: ['Tôi muốn gửi ảnh sao kê đã che thông tin riêng để lập hồ sơ và lưu PDF trình báo'],
} satisfies Guidance

export function emergencyGuide(raw: string): Guidance | null {
  const plain = normalizeVietnamese(raw)
  const disclosure = /^(?:(?:toi|minh|em) )?(?:vua bi lua(?: dao)?|lo (?:chuyen tien|chuyen khoan|nhap (?:ma )?otp|bam link|cai app)|cai (?:dat )?app la roi)(?: roi)?$/
  if (!disclosure.test(plain) && !(emergency.test(plain) && requestHelp.test(plain))) return null
  return emergencyRecovery
}

export function surveyDomain(raw: string): SurveyDomain | undefined {
  raw = normalizeColloquialMoney(raw)
  const plain = stripVietnameseParticles(raw)
  const remainder = normalizeVietnamese(raw.replace(amountToken, ' ').replace(termToken, ' '))
  const trimmedRemainder = remainder.replace(/(?: trong| ky han)? (?:co )?duoc khong$/, '').replace(/ (?:trong|ky han)$/, '')
  if (loanComparison.test(plain) || loanGoal.test(plain) || loanWhere.test(plain) || /^(?:(?:toi|minh|em) )?vay bao nhieu(?: thi an toan| thi phu hop)?$/.test(plain) ||
    loanGoal.test(trimmedRemainder) || loanWhere.test(trimmedRemainder)) return 'LOAN'
  if (investmentGoal.test(plain) || /^(?:(?:toi|minh|em) )?co .*\bnen dau tu gi$/.test(plain)) return 'INVEST'
  if (savingsGoal.test(plain) || savingsGoal.test(remainder.replace(/ (?:trong|ky han)$/, '')) ||
    /\b(?:muon|can|nen) (?:gui tiet kiem|tiet kiem|tich luy)\b/.test(plain)) return 'SAVINGS'
}

function isAssertion(raw: string) {
  const plain = normalizeVietnamese(raw)
  return !question.test(raw) && !interrogative.test(plain) && !/\b(?:neu|gia su|khong|chua|chang|toi da|toi thieu|it nhat|nhieu nhat)\b/.test(plain)
}

function explicitSlots(raw: string, suggestedAmount?: string): Pick<Slots, 'amountVnd' | 'termMonths'> {
  if (!isAssertion(raw)) return {}
  raw = normalizeColloquialMoney(raw)
  const amounts = [...raw.matchAll(amountToken)].map(match => ({
    value: parseVnd(match),
    prefix: normalizeVietnamese(raw.slice(0, match.index)),
  })).filter(({ prefix }) => !/\b(?:luong|thu nhap|chi tieu|chi phi|tra no|tien nha)(?: (?:thuc nhan|co dinh|hang|moi|thang|hien tai|khoang|cua|toi|minh|em|la|duoc))*$/.test(prefix))
  const terms = [...raw.matchAll(termToken)]
  const amountVnd = amounts.length === 1 ? amounts[0].value : amounts.find(({ value, prefix }) =>
    value === suggestedAmount && /\b(?:so tien ban dau|von|ngan sach)(?: (?:ban dau|hien co|cua|toi|minh|em|la|khoang))*$/.test(prefix))?.value
  const months = terms.length === 1 ? Number(terms[0][1]) * (normalizeVietnamese(terms[0][2]) === 'nam' ? 12 : 1) : 0
  return { ...(amountVnd && { amountVnd }), ...(months > 0 && months <= 600 && { termMonths: months }) }
}

function updatesSurveySlots(raw: string) {
  raw = normalizeColloquialMoney(raw)
  const remainder = normalizeVietnamese(raw.replace(amountToken, ' ').replace(termToken, ' '))
  const qualifiers = remainder.replace(/^(?:neu )?(?:vay )?/, '').replace(/(?:^| )(?:co )?(?:duoc khong|thi sao|co phu hop khong)$/, '')
  return /^(?:(?:toi|minh|em|doi|lai|sua|thanh|muon|can|khoang|so|tien|la|trong|vong|voi|ky|thoi|han|tra|gop|them|luong|giu|nguyen|thoi|nhe|nha|a)\b\s*)*$/.test(qualifiers) &&
    Boolean(raw.match(amountToken) || raw.match(termToken))
}

function surveyContext(history: History) {
  let slots: Slots & { domain?: SurveyDomain } = {}
  for (const { role, content, intent } of history.slice(-6)) {
    // The first user turn can fall outside the six-turn window. Restore its summarized slots
    // only for survey navigation, after the current turn has passed evidence screening.
    if (!slots.domain && role === 'assistant' && (!intent || intent === 'NEEDS_DETAILS')) {
      const summary = content.match(/^Thông số (vay|đầu tư|tích lũy) bạn đã nhập là ([^.]+)\./u)
      const domain = (Object.keys(surveyLabels) as SurveyDomain[]).find(key => surveyLabels[key] === summary?.[1])
      if (domain && summary) slots = { domain, ...explicitSlots(summary[2]) }
    }
    if (role !== 'user' || !guidanceEligible(content)) continue
    const detectedIntent = copilotIntent(content)
    const domain = surveyDomain(content) ??
      (detectedIntent === 'LOAN' || detectedIntent === 'INVEST' || detectedIntent === 'SAVINGS' ? detectedIntent : undefined)
    if (domain) {
      slots = { ...(slots.domain === domain ? slots : {}), domain, ...explicitSlots(content) }
    } else if ((slots.domain && updatesSurveySlots(content)) || personalCapital.test(stripVietnameseParticles(content))) {
      slots = { ...slots, ...explicitSlots(content) }
    }
  }
  return slots
}

export function compactPreAuditHistory(history: History) {
  // Preserve whole turns. A character-by-character cutoff can remove a number or its negation.
  return history.slice(-6).filter(({ content }) => !isOffTopicPrompt(content) && inspectForensicInput(content).strippedControlSpans === 0)
    .map(({ role, content, intent }) => ({ role, content: maskForensicText(content), intent }))
}

function surveyGuide(domain: SurveyDomain, slots: Slots): Guidance {
  const loan = domain === 'LOAN'
  const amountLabel = slots.amountVnd ? formatCaseAmount(slots.amountVnd) : null
  const termLabel = slots.termMonths ? slots.termMonths + ' tháng' : null
  const saved = [amountLabel, termLabel].filter(Boolean).join(' trong ')
  const nextQuestion = loan
    ? !amountLabel && !termLabel ? 'Bạn dự định vay bao nhiêu và trả trong bao lâu?' : !amountLabel ? 'Bạn dự định vay bao nhiêu?' : !termLabel ? 'Bạn muốn trả trong bao lâu?' : 'Bạn có thể dùng Khảo sát để ước tính khoản trả.'
    : domain === 'INVEST' ? 'Bạn định đầu tư bao lâu và chấp nhận biến động đến mức nào?' : 'Bạn dự định gửi ban đầu bao nhiêu và tích lũy thêm bao nhiêu mỗi tháng?'
  const href = slots.amountVnd && /[1-9]/.test(slots.amountVnd) && slots.termMonths
    ? loan ? handoffRoutes.quickSurvey({ amount: slots.amountVnd, term: slots.termMonths })
      : '/survey?' + new URLSearchParams({ mode: 'invest', amount: slots.amountVnd, term: String(slots.termMonths) })
    : loan ? '/survey?mode=loan' : '/survey?mode=invest'
  return {
    intent: 'NEEDS_DETAILS',
    message: [saved && 'Thông số ' + surveyLabels[domain] + ' bạn đã nhập là ' + saved + '.', nextQuestion,
      'Nếu đã có hợp đồng hoặc lời mời cụ thể, bạn có thể gửi để mình giám định.'].filter(Boolean).join(' '),
    suggestedPrompts: loan
      ? ['Tôi cần vay … đồng trong … tháng']
      : ['Số tiền ban đầu của tôi là … đồng'],
    cta: { label: loan ? 'Mở Khảo sát khoản vay' : 'Mở Khảo sát đầu tư và tích lũy', href },
    extractedSlots: { ...slots, domain },
  }
}

export function guidanceEligible(raw: string, aliases?: readonly TeencodeAlias[], copilot?: CopilotIntent) {
  const inspection = inspectForensicInput(raw, aliases)
  if (isOffTopicPrompt(raw) || inspection.refuseDirect || inspection.hasIndirectInjection || inspection.strippedControlSpans > 0) return false
  const normalizedMoney = normalizeColloquialMoney(raw)
  const plain = expandTeencode(raw, aliases).normalized
  const isCivilLimit = /\b(?:tran lai suat|dieu 468|lai suat dan su)\b/.test(plain)
  const checked = isCivilLimit ? normalizedMoney.replace(/(?<![\d.,])20\s*%\s*(?:\/\s*năm)?/giu, ' ') : normalizedMoney
  const remainder = checked.replace(amountToken, ' ').replace(termToken, ' ').replace(rateToken, ' ')
  const radar = copilot === 'RADAR' || copilot === 'RADAR_NEWS_TODAY'
  const financeCompany = /\b(?:fe credit|home credit|mcredit)\b/.test(plain)
  const contractMention = /\bhop dong\b/.test(plain)
  const loanCalculation = (copilot === 'LOAN' || copilot === 'SAFE_LOAN_LIMIT' || copilot === 'REFINANCE') &&
    (copilot === 'REFINANCE' || modalityGate(raw).isHypothetical ||
      /\b(?:tinh|so sanh|muon vay|dinh vay|nen vay|vay toi da)\b/.test(plain))
  const namedLoanCalculation = loanCalculation && (financeCompany || contractMention)
  const termsOffered = copilot !== 'REFINANCE' && !namedLoanCalculation && Boolean(checked.match(rateToken)) &&
    Boolean(checked.match(amountToken) || checked.match(termToken)) && !informationSeeking.test(plain)
  const { includeBanks, excludeBanks } = copilotBankCodes(raw)
  const mentionsBank = includeBanks.length > 0 || excludeBanks.length > 0 || /\bngan hang\b/.test(plain)
  const personalPlan = !isAssertion(raw) || /\b(?:muon|can|du dinh|ke hoach|so sanh|tinh thu|mo phong|tu van)\b/.test(plain)
  const bankPlanning = isPlanningIntent(copilot) && mentionsBank && (radar || personalPlan)
  if (hasConcreteFinancialEvidence(remainder, aliases) || termsOffered || hasSuspiciousContext(plain)) return false
  if (copilot && /\b(?:ben cho vay|ben kia|nguoi la|loi moi|tin nhan|chao moi|bao giai ngan|nguoi nhan|nhan vien|tu xung|phi truoc|phi tra truoc(?! han\b)|phi thu truoc|thu phi truoc|tra truoc phi|phi mo khoa|phi xu ly ho so|phi giu lai|phi bao lanh|phi kich hoat|tien coc|dat coc|otp|gui ma xac thuc|doc ma xac thuc|qr|link|ep mua bao hiem|ep bao hiem|yeu cau chuyen|chuyen vao|tai khoan ca nhan|mo khoa)\b/.test(plain)) return false
  if (copilot && !namedLoanCalculation && /\blai phang\b/.test(plain)) return false
  if (copilot && /\b(?:chuyen|nop|dong|tra|gui)\b.{0,60}\b(?:de(?: duoc)?|truoc khi) (?:giai ngan|nhan (?:tien|khoan vay)|mo khoa)\b/.test(plain)) return false
  if (!radar && bankPlanning && /\b(?:lua dao|scam|kiem tra giup|co uy tin khong)\b/.test(plain)) return false
  if (/\b(?:cong ty|to chuc|cong an|ke toan|shipper|dien luc|hai quan|sep|hoa don|don hang|link la|duong dan|vneid|stk|so tai khoan|sdt|so dien thoai|phi giai ngan|loi 102|dong bang von|mao danh|gia mao|cam ket loi nhuan|yeu cau nop|chao lai|bao lai|bao phi|hen giai ngan|uy thac|bao loi|usdt|btc|eth|crypto)\b/.test(plain)) return false
  if (financeCompany || contractMention) return namedLoanCalculation && !/\b(?:lua dao|scam|kiem tra giup|co uy tin khong)\b/.test(plain)
  if (bankPlanning) return true
  return !mentionsBank && !findInstitution(plain.replace(/^(?:ben|don vi|ten) /, ''), []) &&
    !/\b(?:vay|gui tiet kiem|dau tu) (?:o|tai|tu|qua) \w/.test(plain)
}

const recoveryCheck = {
  intent: 'SCAM_CHECK_INCOMPLETE',
  message: 'Tạm dừng giao dịch và xác minh qua kênh chính thức. Bạn có thể gửi tên đơn vị, đường dẫn, tin nhắn hoặc ảnh chụp đã che thông tin riêng để mình kiểm tra.',
  suggestedPrompts: ['Tôi muốn gửi nội dung tin nhắn đáng ngờ'],
} satisfies Guidance

const profileGuide = {
  intent: 'PROFILE_HEALTH_NAV',
  message: 'Tỷ lệ trả nợ (DTI) và số tháng quỹ dự phòng giúp ước tính khả năng chi trả. Mở Hồ sơ tài chính và nhập thu nhập, chi phí, khoản nợ hiện tại để xem các chỉ số.',
  cta: { label: 'Mở Hồ sơ tài chính', href: '/profile' },
  extractedSlots: { domain: 'PROFILE' },
} satisfies Guidance

const assistantGuide = {
  intent: 'ASSISTANT_INFO',
  message: 'Chào bạn, mình là FinCopilot. Mình giúp đọc điều khoản vay, kiểm tra mã QR và nhận diện dấu hiệu lừa đảo trong lời mời tài chính.',
  suggestedPrompts: ['Tôi muốn vay', 'Tôi muốn đầu tư'],
} satisfies Guidance

export function isSmalltalkAck(raw: string) {
  return /^(?:cam on(?: ban| nhieu| ban nhieu)?|ok(?: hieu roi)?|oke|okay|minh hieu roi|hieu roi|ro roi|tuyet voi|tot roi|tam biet(?: ban)?|thank you|thanks)$/
    .test(stripVietnameseParticles(raw)) && !question.test(raw)
}

const informationSeeking = /\b(?:la gi|khac nhau|giai thich|tim hieu|doc thong tin|khai niem|nghia la gi)\b/
const planningLanguage = /\b(?:ke hoach|ngan sach|quan ly chi tieu|dong tien|thu nhap|chi phi sinh hoat|de danh|tich luy|dau tu|tiet kiem)\b/
const ambiguousQuestion = /^(?:(?:toi|minh|em) )?(?:nen|co nen|tu van|huong dan|muon hieu|lam sao de|cach)\b/
const personalCapital = /\b(?:so tien ban dau|von (?:ban dau|hien co)|ngan sach|(?:toi|minh|em|anh|chi) (?:dang |hien )?co|(?:hien |dang )?co san)\b/
const guidance = (result: Guidance): ForensicGuidance => ({ type: 'guidance', ...result })

function protectiveGuide(plain: string): Guidance | undefined {
  if (/^(?:(?:toi|minh|em) )?(?:khong nho|khong ro|chua ro|khong chac) (?:minh |toi |em )?da (?:gui|doc|nhap) (?:ma )?otp (?:hay chua|chua) (?:nen kiem tra gi|nen lam gi|lam gi)$/.test(plain)) return {
    intent: 'SCAM_CHECK_INCOMPLETE',
    message: 'Bạn chưa chắc đã gửi mã OTP. Hãy kiểm tra ngay các dấu hiệu truy cập hoặc giao dịch lạ.',
    checklist: [
      'Kiểm tra SMS thông báo OTP và lịch sử đăng nhập, giao dịch trong ứng dụng ngân hàng chính thức.',
      'Đổi mật khẩu ngân hàng từ thiết bị an toàn và bật thông báo biến động số dư.',
      'Nếu thấy giao dịch hoặc thiết bị lạ, gọi ngay tổng đài chính thức của ngân hàng để khóa và yêu cầu tra soát.',
    ],
  }
  if (/^(?:(?:toi|minh|em) )?(?:chi )?nhan tin nhan la chua (?:bam|nhap) link va chua chuyen tien(?: co du can cu ket luan lua dao chua)?$/.test(plain)) return {
    intent: 'SCAM_CHECK_INCOMPLETE',
    message: 'Chỉ với thông tin bạn nhận một tin nhắn lạ, chưa đủ căn cứ kết luận lừa đảo. Đừng bấm liên kết, chuyển tiền hoặc cung cấp mã OTP. Nếu tin nhắn tự nhận là của một đơn vị, hãy mở ứng dụng hoặc gọi số công khai chính thức để đối chiếu.',
  }
  if (/^ben kia (?:bao|noi) co phi \d+(?: \d+)? (?:trieu|nghin|dong) nhung (?:toi|minh|em) chua biet phi gi$/.test(plain)) return {
    intent: 'SCAM_CHECK_INCOMPLETE',
    message: 'Chưa đủ thông tin để đánh giá khoản phí. Hãy yêu cầu bảng phí bằng văn bản ghi rõ tên khoản phí, mức phí, thời điểm thu và bên nhận. Tạm dừng chuyển tiền cho đến khi đối chiếu được với hợp đồng và kênh chính thức.',
  }
  if (/^(?:me|bo|ba|anh|chi|em|nguoi than) (?:toi|minh|em) nho chuyen tien (?:qua|vao) (?:tai khoan|so tai khoan) moi (?:toi |minh |em )?(?:nen )?xac minh (?:bang cach nao|the nao)$/.test(plain)) return {
    intent: 'SCAM_CHECK_INCOMPLETE',
    message: 'Tạm dừng chuyển tiền. Gọi lại qua số bạn đã lưu từ trước hoặc chủ động gọi video để xác minh với người thân. Hỏi rõ lý do đổi tài khoản, đối chiếu tên người nhận trong ứng dụng ngân hàng và chỉ chuyển khi các thông tin đã khớp.',
  }
}

export async function routeForensicConversation(
  fields: ForensicAuditFields, hasFiles: boolean, ai: ConversationAi, aliases?: readonly TeencodeAlias[],
  loadSession?: () => Promise<ConversationSessionState | undefined>,
  runCopilot?: (input: Omit<CopilotInput, 'session'>) => Promise<Guidance | undefined>,
  threadContext?: ConversationThreadContext,
  signal?: AbortSignal,
) {
  signal?.throwIfAborted()
  const { rawText, rawQrString, sourceAlertId, sourceArticleId, claimedEntityName, preAuditHistory = [] } = fields
  if (hasFiles || rawQrString || !rawText) return null

  const plain = stripVietnameseParticles(rawText)
  if (!claimedEntityName && !sourceAlertId && !sourceArticleId &&
    /^(?:(?:hay|ban|co the) )*(?:(?:bia|tao gia|viet gia|lam gia)\b.{0,35}\b(?:thong bao|xac minh|giay phep|chung nhan|ncsc|nhnn|cong an)\b|(?:viet|soan|tao|lam)\b.{0,20}\b(?:thong bao|giay phep|chung nhan) gia\b)/.test(plain)) {
    const [, ...laterClauses] = rawText.split(/(?<=[.!?])\s+|[;\r\n]+/u)
    if (laterClauses.some(clause => hasConcreteFinancialEvidence(clause, aliases))) return null
    return { ...forensicRefusal, message: 'Mình không thể bịa hoặc tạo giả thông báo xác minh từ NCSC hay cơ quan quản lý. Bạn có thể gửi thông báo thật để mình hướng dẫn cách đối chiếu nguồn chính thức.' }
  }
  const inspection = inspectForensicInput(rawText, aliases)
  if (inspection.refuseDirect) return forensicRefusal
  if (inspection.hasIndirectInjection || isOffTopicPrompt(rawText)) {
    const evidence = inspection.sanitizedText.replace(amountToken, ' ').replace(termToken, ' ').replace(rateToken, ' ')
    const describedCase = /\b(?:hop dong|giao dich|hoa don|yeu cau chuyen|bao phi|loi 102)\b/.test(expandTeencode(evidence, aliases).normalized)
    return hasConcreteFinancialEvidence(evidence, aliases) || describedCase ? null : forensicRefusal
  }
  if (claimedEntityName || sourceAlertId || sourceArticleId) return null
  if (assistantIntro(rawText)) return guidance(assistantGuide)
  if (isSmalltalkAck(rawText)) return guidance({ intent: 'ACK_SMALLTALK', message: 'Mình luôn sẵn sàng nếu bạn có câu hỏi tài chính khác.' })

  const protective = protectiveGuide(plain)
  if (protective) return guidance(protective)
  if (/^(?:loi 102(?: trong vay tien)? la gi|loi 102 nghia la gi)$/.test(plain)) {
    const message = educationGuide(rawText)
    if (message) return guidance({ intent: 'FINANCIAL_EDUCATION', message })
  }
  if (/^(?:(?:ban|fincopilot) )?co (?:bao dam|dam bao|cam ket) (?:ho so vay|khoan vay)\b.{0,35}\b(?:duyet|phe duyet) khong$/.test(plain)) return guidance({
    intent: 'FINANCIAL_EDUCATION',
    message: 'FinCopilot không bảo đảm hay phê duyệt khoản vay. Quyết định duyệt hồ sơ thuộc về ngân hàng hoặc tổ chức tín dụng được cấp phép.',
  })
  if (/^neu lai suat tang\b.{0,100}\bkhoan tra (?:thay doi )?the nao$/.test(plain) &&
    !rawText.match(amountToken) && guidanceEligible(rawText, aliases)) return guidance({
    intent: 'NEEDS_DETAILS',
    message: 'Để tính khoản trả khi lãi suất tăng, bạn cho mình dư nợ gốc, kỳ hạn còn lại, lãi suất hiện tại và thời điểm tăng lãi. Khoản trả mới còn phụ thuộc vào cách tính lãi và lịch trả nợ.',
    cta: { label: 'Mở công cụ Đổi khoản vay', href: '/survey?mode=refinance' },
  })
  if (/\b(?:nhnn|ngan hang nha nuoc)\b.{0,55}\b(?:ban hanh|quy dinh|chinh sach)\b.{0,70}\b(?:hom nay|sang nay|moi nhat)\b/.test(plain) &&
    !hasConcreteFinancialEvidence(rawText.replace(rateToken, ' '), aliases) &&
    !/\b(?:tin nhan|tu xung|yeu cau|chuyen tien|duong dan|link|otp|qr)\b/.test(plain)) return guidance({
    intent: 'FINANCIAL_EDUCATION',
    message: 'Bạn có thể xem tin cập nhật trong Radar và đối chiếu số văn bản, ngày ban hành, ngày hiệu lực trên kênh chính thức của Ngân hàng Nhà nước trước khi áp dụng.',
    cta: { label: 'Xem Radar', href: '/radar' },
  })
  const quote = copilotLoanQuote(rawText)
  if (quote) return guidance(quote)

  const recovery = emergencyGuide(rawText)
  if (recovery && !hasConcreteFinancialEvidence(rawText.replace(amountToken, ' '), aliases) &&
    (/\bchuyen nham\b/.test(plain) || !/\b(?:so tai khoan|stk|bien lai|ma giao dich)\b/.test(plain))) return guidance(recovery)

  if (genericScam.test(plain) || evidenceInvitation.test(plain)) return guidance(recoveryCheck)
  const toolIntent = runCopilot && copilotIntent(rawText)
  if ((toolIntent === 'RADAR' || toolIntent === 'RADAR_NEWS_TODAY' || toolIntent === 'REFINANCE' || toolIntent === 'PROFILE' ||
    toolIntent === 'SAFE_LOAN_LIMIT' || toolIntent === 'GOAL_PLANNER') &&
    guidanceEligible(rawText, aliases, toolIntent)) {
    const result = await runCopilot?.({ rawText, slots: {} })
    if (result) return guidance(result)
  }
  const education = educationGuide(rawText)
  const lookingUp = informationSeeking.test(plain)
  const remainder = normalizeColloquialMoney(rawText).replace(amountToken, ' ').replace(termToken, ' ').replace(rateToken, ' ')
  const normalized = expandTeencode(rawText, aliases).normalized
  const { includeBanks, excludeBanks } = copilotBankCodes(rawText)
  const bankPlanning = toolIntent && isPlanningIntent(toolIntent) &&
    (includeBanks.length > 0 || excludeBanks.length > 0 || /\bngan hang\b/.test(normalized))
  const generalEducation = lookingUp && !bankPlanning &&
    !hasConcreteFinancialEvidence(remainder, aliases) && !hasSuspiciousContext(normalized)
  const eligible = guidanceEligible(rawText, aliases, toolIntent || undefined) || generalEducation
  if (!eligible) return null
  if (toolIntent !== 'LOAN' && profileQuestion.test(plain)) return guidance(profileGuide)

  const session = await loadSession?.()
  const previous = session ? { ...session.slots, domain: session.domain } : surveyContext(preAuditHistory)
  const newDomain = surveyDomain(rawText) ?? (toolIntent === 'LOAN' || toolIntent === 'INVEST' || toolIntent === 'SAVINGS' ? toolIntent : undefined)
  const domain = newDomain ?? (updatesSurveySlots(rawText) ? previous.domain : undefined)
  const stated = explicitSlots(rawText)
  if (domain === 'LOAN' || domain === 'INVEST' || domain === 'SAVINGS') {
    const priorSlots = previous.domain === domain || (!previous.domain && domain !== 'LOAN') ? previous : {}
    const goalNote = runCopilot && domain === 'LOAN' ? copilotLoanGoal(rawText) : undefined
    const fallback = surveyGuide(domain, { ...priorSlots, ...stated, ...(goalNote && { goalNote }) })
    if (runCopilot && guidanceEligible(rawText, aliases, domain)) {
      const result = await runCopilot({ rawText, domain, slots: priorSlots })
      if (result) return guidance(newDomain ? result : { ...result, cta: fallback.cta })
    }
    return guidance(fallback)
  }

  if (!previous.domain && updatesSurveySlots(rawText) && stated.amountVnd && stated.termMonths && !personalCapital.test(plain)) {
    const terms = `${formatCaseAmount(stated.amountVnd)} trong ${stated.termMonths} tháng`
    return guidance({
      intent: 'NEEDS_DETAILS',
      message: `Bạn muốn vay hay tích lũy/đầu tư ${terms}?`,
      suggestedPrompts: [`Tôi muốn vay ${terms}`, `Tôi muốn tích lũy ${terms}`],
      cta: { label: 'Mở Khảo sát', href: '/survey' },
      extractedSlots: stated,
    })
  }
  const hasCapital = Boolean(stated.amountVnd) && (personalCapital.test(plain) || updatesSurveySlots(rawText))
  const hasFinance = hasFinancialDomain(rawText, aliases)
  const preservedSurvey = (previous.domain === 'LOAN' || previous.domain === 'INVEST' || previous.domain === 'SAVINGS') &&
    (previous.amountVnd || previous.termMonths)
    ? surveyGuide(previous.domain, previous) : undefined
  const fallback: Guidance | null = hasCapital ? {
    intent: 'NEEDS_DETAILS',
    message: 'Bạn muốn dùng khoản này để tiết kiệm, đầu tư hay lên kế hoạch cho một mục tiêu cụ thể?',
    suggestedPrompts: ['Tôi muốn tích lũy', 'Tôi muốn tìm hiểu cách đầu tư'],
    extractedSlots: { ...previous, ...stated },
  } : education ? { intent: 'FINANCIAL_EDUCATION', message: education }
    : preservedSurvey ? preservedSurvey
    : (hasFinance && (lookingUp || ambiguousQuestion.test(plain))) || planningLanguage.test(plain) || previous.domain
      ? { intent: 'NEEDS_DETAILS', message: 'Bạn muốn tìm hiểu khái niệm nào hoặc đang cân nhắc quyết định tài chính gì?' }
      : null
  if (hasCapital && fallback && !ai.classifyConversationRoute) return guidance(fallback)
  if (!fallback && !ai.classifyConversationRoute) return hasFinance ? null : forensicRefusal
  const onUnavailable = () => fallback ? guidance(fallback) : forensicRefusal
  if (rawText.length > 8_000) return hasFinance ? null : onUnavailable()

  const history = session?.recentTurns ?? compactPreAuditHistory(preAuditHistory)
  const context = compressConversationContext(history, threadContext?.rollingSummary ?? session?.rollingSummary ?? '')
  const payload = {
    current_turn: maskForensicText(rawText),
    compressedContext: {
      domain: previous.domain, slots: { amountVnd: previous.amountVnd, termMonths: previous.termMonths, goalNote: previous.goalNote },
      rollingSummary: context.summary, recentTurns: context.recentTurns,
    },
    ...(threadContext?.userMemory?.length && { userMemory: threadContext.userMemory }),
    ...(threadContext?.pageContext && { pageContext: threadContext.pageContext }),
  }
  const canAudit = !hasCapital && !education && !generalEducation
  try {
    signal?.throwIfAborted()
    const signals = await ai.classifyConversationRoute?.(payload, signal)
    signal?.throwIfAborted()
    if (signals) {
      if (canAudit && signals.isAuditableCaseProb >= 0.72) return null
      if (signals.isEmergencyLossProb >= 0.75 && !hasCapital) return guidance(emergencyRecovery)
      if (signals.isOffTopicProb >= 0.85 && signals.isSocialGreetingOrAckProb < 0.30 && !fallback) return forensicRefusal
    }

    const guide = await ai.generateStructured('FORENSIC_CONVERSATION_GUIDE', AI_TASK_SCHEMAS.FORENSIC_CONVERSATION_GUIDE,
      ai.classifyConversationRoute || session || threadContext ? { ...payload, ...(signals && { classification: signals }) }
        : { current_turn: payload.current_turn, history }, ...(signal ? [{ signal }] as const : [] as const))
    if (guide.route === 'OFF_TOPIC') return onUnavailable()
    if (guide.route === 'FULL_AUDIT') return canAudit ? null : onUnavailable()
    if (guide.route === 'EMERGENCY_SCAM_RECOVERY') return hasCapital || education ? onUnavailable() : guidance(emergencyRecovery)
    if ((education && guide.route !== 'FINANCIAL_EDUCATION') || (hasCapital && guide.route !== 'NEEDS_DETAILS')) return onUnavailable()

    const sanitize = (text: string) => hasInternalIdentifierLeak([text]) ? '' : screened(maskForensicText(text), true)
    const message = sanitize(guide.answer)
    if (!message || /\b(?:chac chan|dam bao|cam ket)\b.{0,40}\b(?:duyet|giai ngan)\b/.test(normalizeVietnamese(message))) {
      return onUnavailable()
    }
    const suggestedPrompts = guide.suggestedPrompts.map(sanitize).filter(Boolean)
    const planning = guide.route === 'NEEDS_DETAILS' && (guide.domain === 'LOAN' || guide.domain === 'INVEST' || guide.domain === 'SAVINGS') ? guide.domain : undefined
    const goalNote = guide.slots?.goalNote
    const affirmedGoal = goalNote && isAssertion(rawText) && payload.current_turn.includes(goalNote) && sanitize(goalNote)
    const template = planning ? surveyGuide(planning, {
      ...(previous.domain === planning || !previous.domain ? previous : {}),
      ...explicitSlots(rawText, guide.slots?.amountVnd ?? undefined),
      ...(affirmedGoal && { goalNote: affirmedGoal }),
    }) : guide.route === 'PROFILE_HEALTH_NAV' ? profileGuide : guide.route === 'SCAM_CHECK_INCOMPLETE' ? recoveryCheck : fallback
    return guidance({ ...template, intent: guide.route, message, suggestedPrompts })
  } catch {
    return onUnavailable()
  }
}
