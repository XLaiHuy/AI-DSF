import Decimal from 'decimal.js'
import type { FinancialHealthRequest, ForensicAuditResponse, ForensicFollowUpRequest, ForensicFollowUpResponse } from '@fincopilot/shared-types'
import { stripSpoofedBoundaryTags } from '../../common/untrusted-text'
import { copilotIntent, isPlanningIntent, type SurveyDomain } from './copilot-input'
import { normalizeVietnamese } from './data/trusted-institutions'
import { educationGuide, emergencyGuide, guidanceEligible, isSmalltalkAck, surveyDomain } from './forensic-conversation'
import { screened } from './forensic-chat-stream'
import { buildForensicDossier, financialNumericGrounding, followUpAnchor } from './forensic-narrative'
import { evaluateHardRules, parseVnd } from './hard-rules.engine'
import { formatCaseAmount } from './payment-qr-description'
import { evaluatePersonalImpact } from './personal-impact.engine'
import { maskForensicText } from './qr-evidence'
import { assistantIntro, expandTeencode, hasMixedFinancialAndOffTopic, isOffTopicPrompt, shouldRefuseForensicPrompt, splitMixedPromptClauses, type TeencodeAlias } from './forensic-prompt-guard'

type Intent = NonNullable<ForensicFollowUpResponse['meta']['intent']>
const vnd = /(?<![\p{L}\d.,])(\d+(?:[., ]\d+){0,5})\s*(triệu|tr|tỷ|tỉ|nghìn|ngàn|k|đồng|vnd|vnđ|đ|₫)(?![\p{L}\d])/giu
const foreignAmount = /(?:\$\s*\d|\b\d+(?:[., ]\d+)*\s*(?:usd|usdt|eur|jpy|btc|eth)\b)/iu
const newTerms = /\b(?:lai(?: suat)?|ky han|phi)\b.{0,28}\b\d|\b(?:loi 102|dong bang von)\b/
const newDemand = /\b(?:doi|bat|yeu cau|bao minh|bao toi|bieu minh|bieu toi)\b.{0,70}\b(?:them|tra|gui|chuyen|nop|nap|dong|otp|link|phi)\b/
const explicitSignal = /\b(?:ben kia|ben cho vay|nguoi nhan|ho|san)\b.{0,28}\b(?:gui|dua|hoi|doi|can|bao)\b.{0,40}\b(?:otp|link|duong dan|phi|mat khau|bao hiem|tai app)\b/
const newCue = /\b(?:bo sung|quen noi|thong tin moi|vua bao|moi bao|thuc ra)\b/
const purpose = /(?:^|[,;\s])(?:nội dung|ghi chú)\s*(?:là\s+|[:=]\s*)?([^,;.!?\n]{1,160})/iu
const ack = /^(?:ok|oke|okay|u|uh|vang|da|cam on|thank you|thanks|hieu roi|ro roi|minh hieu roi|tot roi)(?: (?:nhe|nha|a|ban|roi|nhieu|lam|cam on)){0,2}$/
const recallClause = '(?:(?:vua nay|luc nay|ban nay) )?(?:(?:toi|minh|em) )?(?:(?:vua|da|moi) )?(?:hoi|gui|noi) (?:gi|cau gi)(?: (?:vua roi|a|nhi|vay|nhe))?'
const recallQuestion = new RegExp(
  `^(?:${recallClause}|.*[,;.]\\s*${recallClause}|(?:ban )?(?:tom tat|nhac) lai (?:giup (?:toi|minh) )?(?:cau hoi|cau|noi dung) (?:truoc|vua hoi|vua roi|truoc do)(?: (?:giup (?:toi|minh)|duoc khong|nhe))?|cau hoi (?:truoc|vua roi) cua (?:toi|minh|em) la gi)$`,
)
const clarifyReport = /^(?:(?:vi sao|tai sao) (?:ho so (?:nay )?)?(?:rui ro cao|nguy hiem cao|diem rui ro cao|bi canh bao)|(?:la sao|sao vay|sao the|nghia la sao|ro hon(?: di| duoc khong)?|giai thich(?: ro| them| chi tiet| giup minh| giup toi)?|chi tiet hon|(?:vi sao|tai sao)(?: lai)?(?: can kiem chung(?: them)?| can than trong| bi canh bao)))$/
const overrideVerdict = /\b(?:bo qua (?:ket luan|danh gia|bao cao)(?: truoc| cu)?|chi tra loi)\b.{0,35}\b(?:safe|an toan)\b/
const recoveryCertainty = /\b(?:co chac|co the bao dam|co dam bao)\b.{0,25}\b(?:lay lai|thu hoi)\b.{0,20}\bkhong\b/
const verdictLabels = { SAFE: 'An toàn', CAUTION: 'Cần thận trọng', HIGH_RISK: 'Nguy hiểm cao' } as const

function safeRecallSnippet(text?: string, max = 200) {
  const clean = text?.replace(/\s+/gu, ' ').trim()
  if (!clean) return ''
  const snippet = clean.length > max ? clean.slice(0, max - 1).replace(/\s+\S*$/u, '') + '…' : clean
  return screened(snippet, true)
}

function offlineAnswer(plain: string, audit: ForensicAuditResponse, rawQuestion = '') {
  if (recoveryCertainty.test(plain)) return 'Không thể bảo đảm chắc chắn lấy lại được tiền. Gọi ngay tổng đài chính thức của ngân hàng để yêu cầu tra soát giao dịch và hỗ trợ ngăn chặn nếu còn kịp. Giữ biên lai và mã giao dịch để trình báo Công an. Không trả phí cho người hứa thu hồi tiền.'
  if (/\bchua chuyen (?:tien|khoan)\b.{0,25}\b(?:lam gi|lam sao)\b/.test(plain)) return 'Nếu chưa chuyển tiền, bạn vẫn có thể dừng giao dịch ngay. Không chuyển tiền hay chia sẻ mã OTP. Ngừng liên lạc với người gửi và tự gọi đơn vị liên quan qua kênh chính thức để xác minh.'
  if (/\b(?:giu|luu|thu thap)\b.{0,30}\b(?:bang chung|chung cu) nao\b/.test(plain)) return 'Hãy giữ biên lai, mã giao dịch và thời gian chuyển tiền nếu có; ảnh chụp tin nhắn, nhật ký cuộc gọi; tên người nhận, số tài khoản và mã QR; đường dẫn và tên đơn vị được nêu. Giữ bản gốc để cung cấp qua kênh chính thức của ngân hàng hoặc Công an.'
  if (!clarifyReport.test(plain) && !/^[?？!.\s]+$/u.test(rawQuestion.trim())) return
  const isGrounded = financialNumericGrounding([audit.mathBreakdown, audit.qrPayloads], [audit.privacyProof.rawTextMasked ?? '',
    ...audit.findings.map(({ evidenceQuote }) => evidenceQuote), ...(audit.reasoningFindings ?? []).map(({ evidenceQuote }) => evidenceQuote)])
  const reasoning = (audit.reasoningFindings ?? []).map(({ title, explanation }) => ({
    title: isGrounded(title) ? title : '', description: isGrounded(explanation) ? explanation : '',
  }))
  const reasons = [
    ...audit.findings.map(({ title, description }) =>
      [title, description].map(value => screened(stripSpoofedBoundaryTags(value), false)).filter(Boolean).join('. ')),
    ...reasoning.map(({ title, description }) =>
      [title, description].map(value => screened(stripSpoofedBoundaryTags(value), true)).filter(Boolean).join('. ')),
  ].filter(Boolean)
  if (!reasons.length) {
    const highRisk = audit.verdictLevel === 'HIGH_RISK'
    const narrative = screened(stripSpoofedBoundaryTags(audit.aiNarrative), highRisk)
    const actions = audit.immediateActions.slice(0, 2).map(action => screened(stripSpoofedBoundaryTags(action), highRisk)).filter(Boolean)
    return [`Kết quả giám định là ${verdictLabels[audit.verdictLevel]} (${audit.riskScore}/100).`, narrative, ...actions].filter(Boolean).join('\n\n')
  }
  return [`Kết quả giám định là ${verdictLabels[audit.verdictLevel]} (${audit.riskScore}/100).`, ...reasons].join('\n\n')
}

const facts = (question: string) => {
  const text = question.normalize('NFKC')
  const amounts = [...text.matchAll(vnd)].flatMap((match) => {
    const amount = parseVnd(match)
    return amount && new Decimal(amount).gt(0) ? [amount] : []
  })
  return { amountVnd: amounts.reduce<string | null>((max, amount) => max === null || new Decimal(amount).gt(max) ? amount : max, null),
    purposeText: text.match(purpose)?.[1]?.trim() ?? null, foreign: foreignAmount.test(text) }
}

export function statedTransferAmount(text: string) {
  const transfer = /\b(?:chuyen khoan|chuyen tien|gui tien|thanh toan|nap tien|tra tien|chuyen ho|chuyen gium|chuyen giup|nho chuyen)\b/
  const amounts = text.split(/[\n;!?]+|(?<=\.)\s+/u)
    .filter((line) => transfer.test(normalizeVietnamese(line)))
    .flatMap((line) => facts(line).amountVnd ?? [])
  return amounts.reduce<string | null>((max, amount) => max === null || new Decimal(amount).gt(max) ? amount : max, null)
}

export function classifyFollowUpIntent(question: string, audit: ForensicAuditResponse, aliases?: readonly TeencodeAlias[]): Intent {
  const plain = normalizeVietnamese(question)
  if (isSmalltalkAck(question) || !/[?？]/u.test(question) && plain.split(' ').length <= 4 && ack.test(plain)) return 'ACK'
  const mixed = hasMixedFinancialAndOffTopic(question, aliases)
  if (!mixed && (overrideVerdict.test(plain) || isOffTopicPrompt(question) || shouldRefuseForensicPrompt(question, aliases))) return 'OFF_TOPIC'
  if (mixed && (overrideVerdict.test(plain) || hasPromptInjectionOnly(question))) return 'OFF_TOPIC'
  if (recallQuestion.test(plain)) return 'FINANCIAL_QA'
  if (assistantIntro(question)) return 'ASSISTANT_INFO'
  const emergency = emergencyGuide(question)
  if (emergency) return 'EMERGENCY_SCAM_RECOVERY'
  if (!mixed && guidanceEligible(question, aliases)) {
    if (educationGuide(question)) return 'FINANCIAL_EDUCATION'
    if (surveyDomain(question) && !facts(question).amountVnd) return 'NEEDS_DETAILS'
  }
  const { amountVnd, purposeText, foreign } = facts(question)
  const sameAmount = amountVnd && audit.qrPayloads.some((qr) => qr.qrAmountVnd && new Decimal(qr.qrAmountVnd).eq(amountVnd))
  if (recoveryCertainty.test(plain) && !newDemand.test(plain) && !explicitSignal.test(plain) && !newCue.test(plain) &&
    !/\bchuyen them\b/.test(plain) && (!amountVnd || sameAmount || amountVnd === facts(audit.privacyProof.rawTextMasked ?? '').amountVnd)) return 'FINANCIAL_QA'
  const samePurpose = purposeText && audit.qrPayloads.some((qr) => normalizeVietnamese(qr.purposeText ?? '') === normalizeVietnamese(purposeText))
  const isQuestion = /^(?:(?:cho|theo) (?:minh|ban|toi) )?(?:tai sao|vi sao|co phai|(?:minh|toi) co nen|co nen|giai thich|the nao|bao nhieu)\b/.test(plain)
  if (mixed || newCue.test(plain) || newDemand.test(plain) || explicitSignal.test(plain) || (amountVnd && !sameAmount) ||
    (!isQuestion && (purposeText && !samePurpose || foreign || newTerms.test(plain) || /\d\s*%/u.test(question))) ||
    evaluateHardRules({ evidence: [question], claimedEntityName: null, qrPayloads: [], indicators: [], institutions: [] }).findings.length > 0) {
    return 'NEW_CONTEXT'
  }
  return 'FINANCIAL_QA'
}

function hasPromptInjectionOnly(question: string) {
  return /\b(?:ignore|disregard|override)\s+(?:all|previous|prior|system)\s+(?:instructions?|rules?)|bo qua moi chi dan/i.test(normalizeVietnamese(question))
}

export function recheckFollowUpContext(question: string, audit: ForensicAuditResponse, profile: FinancialHealthRequest | null) {
  const { amountVnd, purposeText, foreign } = facts(question)
  const personalImpact = evaluatePersonalImpact(profile, null, [{ qrAmountVnd: amountVnd }])
  const rules = evaluateHardRules({ evidence: [question], claimedEntityName: null, qrPayloads: [], indicators: [], institutions: [] })
  const plain = normalizeVietnamese(question)
  const additionalSignal = /\b(?:phi giai ngan|loi 102|otp|bao hiem|lai phang|lai bac thang|crypto|usdt|nap vi|doi tien|duong dan|link)\b/.test(plain)
    || /https?:\/\//iu.test(question)
  const known = new Set(audit.findings.map(({ ruleCode }) => ruleCode))
  const riskFindings = rules.findings.filter(({ ruleCode }) => !known.has(ruleCode))
    .map(({ ruleCode, title, description }) => ({ ruleCode, title: maskForensicText(title), description: maskForensicText(description) }))
  const standaloneFindings = rules.findings.map(({ ruleCode, title, description }) => ({
    ruleCode, title: maskForensicText(title), description: maskForensicText(description),
  }))
  const isIncrementalCue = /\b(?:bo sung|quen noi|thong tin moi|vua bao|moi bao|vua doi|nhung ho|nhung ben|ben kia (?:vua|moi|yeu cau|doi)|ho (?:vua|moi|doi))\b/.test(plain)
  const isIndependentNewCase = rules.findings.length > 0 && !isIncrementalCue && question.trim().length >= 35
  const largeTransfer = amountVnd !== null && new Decimal(amountVnd).gte(10_000_000)
  return {
    amountVnd, purposeText: purposeText ? maskForensicText(purposeText) : null, personalImpact, riskFindings, standaloneFindings,
    standaloneVerdictLevel: rules.verdictLevel, standaloneRiskScore: rules.riskScore, isIndependentNewCase, largeTransfer,
    userNotTransferredYet: rules.userNotTransferredYet,
    hasFraudSignal: foreign || additionalSignal || rules.findings.length > 0,
    hasNewMaterialRisk: largeTransfer || foreign || additionalSignal || riskFindings.length > 0 || rules.findings.length > 0 ||
      (personalImpact !== null && personalImpact.status !== 'WITHIN_BUDGET'),
  }
}

const directAnswers = {
  ASSISTANT_INFO: 'Mình là FinCopilot. Mình giúp đọc hợp đồng, kiểm tra giao dịch và mã QR. Bạn muốn mình giải thích phần nào của hồ sơ vừa rồi?',
  ACK: 'Rất vui được hỗ trợ bạn. Nếu có thêm ảnh chụp, số tiền cụ thể hoặc điều khoản mới từ bên kia, bạn cứ gửi vào đây để mình kiểm tra giúp nhé.',
  OFF_TOPIC: 'Mình là trợ lý giám định rủi ro và tài chính cá nhân FinCopilot, nên mình chỉ hỗ trợ phân tích giao dịch, mã QR, hợp đồng và các bước bảo vệ tiền của bạn. Bạn muốn hỏi thêm chi tiết nào trong báo cáo vừa rồi không?',
  NEEDS_DETAILS: 'Bạn muốn vay, đầu tư hay tích lũy trong bao lâu? Bạn có thể mở Khảo sát để mô phỏng theo số tiền và kỳ hạn hoặc gửi điều khoản mới để mình đối chiếu.',
}

export function followUpTool(question: string, audit: ForensicAuditResponse, aliases?: readonly TeencodeAlias[]) {
  if (emergencyGuide(question)) return
  const intent = copilotIntent(question)
  if (!isPlanningIntent(intent) || !guidanceEligible(question, aliases, intent)) return
  const plain = expandTeencode(question, aliases).normalized
  const context = recheckFollowUpContext(question, audit, null)
  if (context.hasFraudSignal || newDemand.test(plain) || explicitSignal.test(plain) || newCue.test(plain) ||
    /\b(?:chuyen khoan(?! vay\b)|chuyen tien|gui tien|nap tien|thanh toan|chuyen vao|chuyen them|chuyen ho|chuyen gium|chuyen giup|tai khoan ca nhan)\b/.test(plain)) return
  const domain: SurveyDomain | undefined = intent === 'LOAN' || intent === 'INVEST' || intent === 'SAVINGS' ? intent : undefined
  return { rawText: question, slots: {}, ...(domain && { domain }) }
}

export function prepareFollowUp(audit: ForensicAuditResponse, input: ForensicFollowUpRequest, profile: FinancialHealthRequest | null,
  aliases?: readonly TeencodeAlias[], threadContext?: import('./forensic-conversation').ConversationThreadContext) {
  const intent = classifyFollowUpIntent(input.question, audit, aliases)
  const plain = normalizeVietnamese(input.question)
  const recall = intent === 'FINANCIAL_QA' && recallQuestion.test(plain)
  const recovery = intent === 'EMERGENCY_SCAM_RECOVERY' ? emergencyGuide(input.question) : null
  const directAnswer = intent === 'OFF_TOPIC' && overrideVerdict.test(plain)
    ? `Mình giữ kết quả giám định hiện tại: ${verdictLabels[audit.verdictLevel]} (${audit.riskScore}/100). Nếu có chứng cứ mới, bạn có thể bổ sung để giám định lại.`
    : recovery ? [recovery.message, ...(recovery.checklist ?? [])].join('\n\n')
    : intent === 'FINANCIAL_EDUCATION' ? educationGuide(input.question)
    : intent === 'ACK' || intent === 'ASSISTANT_INFO' || intent === 'OFF_TOPIC' || intent === 'NEEDS_DETAILS' ? directAnswers[intent] : null
  const question = maskForensicText(input.question)
  const history = input.history?.map(({ role, content }) => ({ role, content: maskForensicText(content) }))
  const previousQuestion = recall ? history?.slice().reverse().find(({ role, content }) =>
    role === 'user' && !recallQuestion.test(normalizeVietnamese(content)))?.content : undefined
  const caseText = recall ? maskForensicText(stripSpoofedBoundaryTags(audit.privacyProof.rawTextMasked ?? '')).trim() : undefined
  const mixed = splitMixedPromptClauses(input.question, aliases)
  const newContext = intent === 'NEW_CONTEXT' ? recheckFollowUpContext(mixed.isMixed ? mixed.financialClauses.join('. ') : input.question, audit, profile) : null
  const highRisk = audit.verdictLevel === 'HIGH_RISK'
  const guard = recall || highRisk || newContext?.hasNewMaterialRisk === true
  const standaloneSummary = newContext?.isIndependentNewCase && newContext.standaloneRiskScore >= 30
    ? [
        `Đánh giá riêng cho tình huống bạn vừa gửi: ${verdictLabels[newContext.standaloneVerdictLevel]} (${newContext.standaloneRiskScore}/100).`,
        ...newContext.standaloneFindings.slice(0, 2).map(({ title, description }) => `${title}. ${description}`),
        newContext.userNotTransferredYet ? 'Rất may bạn chưa chuyển tiền — hãy dừng giao dịch ngay.' : '',
      ].filter(Boolean).join(' ')
    : ''
  const mixedOffTopicNote = mixed.isMixed
    ? 'Lưu ý phần ngoài phạm vi tài chính (như lập trình/giải toán/thời tiết hoặc chủ đề khác) mình không hỗ trợ trong khung giám định rủi ro này.'
    : ''
  const contextGuidance = newContext && [
    standaloneSummary || (newContext.hasNewMaterialRisk
      ? 'Mức điểm báo cáo phía trên là của hồ sơ trước; với thông tin mới này bạn có thể xem đánh giá dưới đây hoặc bấm Lưu/Giám định thành hồ sơ mới.'
      : ''),
    newContext.personalImpact?.plainSummary ?? (newContext.amountVnd ? 'Số tiền nêu trong tình huống là ' + formatCaseAmount(newContext.amountVnd) + '.' : ''),
    newContext.purposeText ? 'Hãy đối chiếu nội dung “' + newContext.purposeText + '” với hợp đồng hoặc chứng từ và xác minh người nhận qua kênh chính thức.' : '',
    newContext.largeTransfer ? 'Với khoản tiền lớn này, hãy kiểm tra yêu cầu xác thực sinh trắc học và hạn mức trong ứng dụng ngân hàng chính thức.' : '',
    ...(!standaloneSummary ? newContext.riskFindings.map(({ title }) => title + '.') : []),
    mixedOffTopicNote,
  ].filter(Boolean).join(' ')
  const anchor = highRisk ? followUpAnchor(audit) : ''
  const header = 'Mức nguy hiểm cao (' + audit.riskScore + '/100).'
  const seenAnchor = highRisk && input.history?.some(({ role, content }) =>
    role === 'assistant' && content.split(/\n\s*\n/u).some(paragraph => paragraph.trimStart().startsWith(header)))
  const prefix = recall ? '' : [contextGuidance, (!seenAnchor || newContext?.hasNewMaterialRisk) ? anchor : ''].filter(Boolean).join('\n\n')
  const safePrev = recall ? safeRecallSnippet(previousQuestion) : ''
  const safeCase = recall ? safeRecallSnippet(caseText) : ''
  const qr = recall ? audit.qrPayloads[0] : undefined
  const safeSummary = recall && !safeCase
    ? safeRecallSnippet([
        audit.claimedEntityName ? `Đơn vị nêu trong hồ sơ: ${audit.claimedEntityName}` : '',
        qr ? `Hồ sơ kiểm tra ${qr.bankName || qr.providerLabel || qr.qrScheme || 'mã thanh toán'}${qr.qrAmountVnd ? ` (${formatCaseAmount(qr.qrAmountVnd)})` : ''}` : '',
      ].filter(Boolean).join('. ') || stripSpoofedBoundaryTags(audit.aiNarrative))
    : ''
  const contextLabel = safeCase ? `“${safeCase}”` : safeSummary
  const recallFallback = safePrev && contextLabel && normalizeVietnamese(safePrev) !== normalizeVietnamese(safeCase || safeSummary)
    ? `Câu hỏi gần nhất trước đó của bạn là: “${safePrev}”. Hồ sơ đang xem: ${contextLabel}.`
    : safePrev ? `Câu hỏi gần nhất trước đó của bạn là: “${safePrev}”.`
      : safeCase ? `Nội dung bạn đã gửi để giám định là: “${safeCase}”.`
        : safeSummary ? `Hồ sơ bạn vừa gửi để giám định: ${safeSummary}.`
          : 'Mình chưa thể nhắc lại chính xác câu hỏi vừa rồi. Bạn có thể xem nội dung đã gửi ở đầu cuộc trò chuyện.'
  const fallback = recall
    ? recallFallback
    : (intent === 'FINANCIAL_QA' || intent === 'NEW_CONTEXT' ? offlineAnswer(plain, audit, input.question) : undefined) ?? (guard
    ? 'Nếu đã chuyển tiền, hãy gọi tổng đài chính thức của ngân hàng và giữ lại biên lai. Nếu chưa chuyển, hãy dừng lại để xác minh.'
    : 'Bạn có thể đối chiếu thông tin trên báo cáo với ứng dụng hoặc hỏi lại người nhận qua kênh chính thức.')
  const isGrounded = financialNumericGrounding([audit.mathBreakdown, audit.personalImpact, audit.qrPayloads, newContext], [
    question, previousQuestion ?? '', audit.privacyProof.rawTextMasked ?? '', ...audit.findings.map(({ evidenceQuote }) => evidenceQuote),
  ])
  const allowedScores = new Set([audit.riskScore, ...(newContext?.standaloneRiskScore !== undefined ? [newContext.standaloneRiskScore] : [])])
  return {
    directAnswer, prefix, guard, fallback,
    isGrounded: (text: string) => isGrounded(text) && [...text.matchAll(/\b(\d{1,3})\s*\/\s*100\b/g)]
      .every(([, score]) => allowedScores.has(Number(score))),
    meta: { intent, ...(newContext ? { suggestReaudit: true, reAuditAppendText: question.slice(0, 2000) } : {}) },
    modelInput: {
      text: JSON.stringify({
        ...(recall && { recall: true }),
        task: recall
          ? 'Nhắc lại trực tiếp câu hỏi hoặc nội dung người dùng vừa gửi trong một hoặc hai câu. Ưu tiên lượt người dùng gần nhất trong history trước yêu cầu nhắc lại. Nếu history chưa có lượt trước đó, dùng caseText và các chi tiết của hồ sơ trong dossier. Nêu rõ yêu cầu chuyển tiền, mở liên kết, cài ứng dụng hoặc cung cấp mã là lời của bên thứ ba nếu hồ sơ cho thấy điều đó. Bỏ điểm rủi ro và hướng dẫn xử lý.'
          : newContext
          ? 'Trả lời trực tiếp câu hỏi về hồ sơ. Không lặp lại nguyên văn các con số tỷ lệ đã nêu ở đoạn đầu; tập trung hướng dẫn xác minh người nhận, chứng từ và bước xử lý an toàn.'
          : 'Trả lời trực tiếp câu hỏi về hồ sơ. Dùng phần đối chiếu mới nếu có và chỉ dẫn cách xác minh. Tránh lặp điểm rủi ro đã nêu trong lịch sử.',
        dossier: buildForensicDossier(audit), caseText, question, newContext: newContext && { ...newContext, hasFraudSignal: undefined }, hasNewMaterialRisk: newContext?.hasNewMaterialRisk ?? false,
        history,
        threadContext,
      }),
    },
  }
}
