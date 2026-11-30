import Decimal from 'decimal.js'
import type { FinancialHealthRequest, ForensicAuditResponse, ForensicFollowUpRequest, ForensicFollowUpResponse } from '@fincopilot/shared-types'
import { stripSpoofedBoundaryTags } from '../../common/untrusted-text'
import { copilotIntent, isPlanningIntent, type SurveyDomain } from './copilot-input'
import { normalizeVietnamese } from './data/trusted-institutions'
import { educationGuide, emergencyGuide, guidanceEligible, isSmalltalkAck, surveyDomain } from './forensic-conversation'
import { buildForensicDossier, financialNumericGrounding, followUpAnchor } from './forensic-narrative'
import { evaluateHardRules, parseVnd } from './hard-rules.engine'
import { formatCaseAmount } from './payment-qr-description'
import { evaluatePersonalImpact } from './personal-impact.engine'
import { maskForensicText } from './qr-evidence'
import { assistantIntro, expandTeencode, isOffTopicPrompt, shouldRefuseForensicPrompt, type TeencodeAlias } from './forensic-prompt-guard'

type Intent = NonNullable<ForensicFollowUpResponse['meta']['intent']>
const vnd = /(?<![\p{L}\d.,])(\d+(?:[., ]\d+){0,5})\s*(triệu|tr|tỷ|tỉ|nghìn|ngàn|k|đồng|vnd|vnđ|đ|₫)(?![\p{L}\d])/giu
const foreignAmount = /(?:\$\s*\d|\b\d+(?:[., ]\d+)*\s*(?:usd|usdt|eur|jpy|btc|eth)\b)/iu
const newTerms = /\b(?:lai(?: suat)?|ky han|phi)\b.{0,28}\b\d|\b(?:loi 102|dong bang von)\b/
const newDemand = /\b(?:doi|bat|yeu cau|bao minh|bao toi|bieu minh|bieu toi)\b.{0,70}\b(?:them|tra|gui|chuyen|nop|nap|dong|otp|link|phi)\b/
const explicitSignal = /\b(?:ben kia|ben cho vay|nguoi nhan|ho|san)\b.{0,28}\b(?:gui|dua|hoi|doi|can|bao)\b.{0,40}\b(?:otp|link|duong dan|phi|mat khau|bao hiem|tai app)\b/
const newCue = /\b(?:bo sung|quen noi|thong tin moi|vua bao|moi bao|thuc ra)\b/
const purpose = /(?:^|[,;\s])(?:nội dung|ghi chú)\s*(?:là\s+|[:=]\s*)?([^,;.!?\n]{1,160})/iu
const ack = /^(?:ok|oke|okay|u|uh|vang|da|cam on|thank you|thanks|hieu roi|ro roi|minh hieu roi|tot roi)(?: (?:nhe|nha|a|ban|roi|nhieu|lam|cam on)){0,2}$/
const recallQuestion = /^(?:(?:vua nay|luc nay|ban nay) )?(?:(?:toi|minh|em) )?(?:vua )?(?:hoi|gui|noi) (?:gi|cau gi)(?: (?:vua roi|a|nhi|vay|nhe))?$|^(?:ban )?(?:tom tat|nhac) lai (?:giup (?:toi|minh) )?(?:cau hoi|cau|noi dung) (?:truoc|vua hoi|vua roi|truoc do)(?: (?:giup (?:toi|minh)|duoc khong|nhe))?$|^cau hoi (?:truoc|vua roi) cua (?:toi|minh|em) la gi$/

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
  if (isOffTopicPrompt(question) || shouldRefuseForensicPrompt(question, aliases)) return 'OFF_TOPIC'
  if (recallQuestion.test(plain)) return 'FINANCIAL_QA'
  if (assistantIntro(question)) return 'ASSISTANT_INFO'
  const emergency = emergencyGuide(question)
  if (emergency) return 'EMERGENCY_SCAM_RECOVERY'
  if (guidanceEligible(question, aliases)) {
    if (educationGuide(question)) return 'FINANCIAL_EDUCATION'
    if (surveyDomain(question) && !facts(question).amountVnd) return 'NEEDS_DETAILS'
  }
  const { amountVnd, purposeText, foreign } = facts(question)
  const sameAmount = amountVnd && audit.qrPayloads.some((qr) => qr.qrAmountVnd && new Decimal(qr.qrAmountVnd).eq(amountVnd))
  const samePurpose = purposeText && audit.qrPayloads.some((qr) => normalizeVietnamese(qr.purposeText ?? '') === normalizeVietnamese(purposeText))
  const isQuestion = /^(?:(?:cho|theo) (?:minh|ban|toi) )?(?:tai sao|vi sao|co phai|(?:minh|toi) co nen|co nen|giai thich|the nao|bao nhieu)\b/.test(plain)
  if (newCue.test(plain) || newDemand.test(plain) || explicitSignal.test(plain) || (amountVnd && !sameAmount) ||
    (!isQuestion && (purposeText && !samePurpose || foreign || newTerms.test(plain) || /\d\s*%/u.test(question)))) return 'NEW_CONTEXT'
  return 'FINANCIAL_QA'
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
    .map(({ ruleCode, title }) => ({ ruleCode, title: maskForensicText(title) }))
  const largeTransfer = amountVnd !== null && new Decimal(amountVnd).gte(10_000_000)
  return {
    amountVnd, purposeText: purposeText ? maskForensicText(purposeText) : null, personalImpact, riskFindings, largeTransfer,
    hasFraudSignal: foreign || additionalSignal || rules.findings.length > 0,
    hasNewMaterialRisk: largeTransfer || foreign || additionalSignal || riskFindings.length > 0 ||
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
  const recall = intent === 'FINANCIAL_QA' && recallQuestion.test(normalizeVietnamese(input.question))
  const recovery = intent === 'EMERGENCY_SCAM_RECOVERY' ? emergencyGuide(input.question) : null
  const directAnswer = recovery ? [recovery.message, ...(recovery.checklist ?? [])].join('\n\n')
    : intent === 'FINANCIAL_EDUCATION' ? educationGuide(input.question)
    : intent === 'ACK' || intent === 'ASSISTANT_INFO' || intent === 'OFF_TOPIC' || intent === 'NEEDS_DETAILS' ? directAnswers[intent] : null
  const question = maskForensicText(input.question)
  const history = input.history?.map(({ role, content }) => ({ role, content: maskForensicText(content) }))
  const previousQuestion = recall ? history?.slice().reverse().find(({ role, content }) =>
    role === 'user' && !recallQuestion.test(normalizeVietnamese(content)))?.content : undefined
  const caseText = recall ? maskForensicText(stripSpoofedBoundaryTags(audit.privacyProof.rawTextMasked ?? '')).trim() : undefined
  const newContext = intent === 'NEW_CONTEXT' ? recheckFollowUpContext(input.question, audit, profile) : null
  const highRisk = audit.verdictLevel === 'HIGH_RISK'
  const guard = recall || highRisk || newContext?.hasNewMaterialRisk === true
  const contextGuidance = newContext && [
    newContext.hasNewMaterialRisk ? 'Thông tin bạn vừa bổ sung chưa nằm trong lần giám định ban đầu, nên mức đánh giá cũ chưa phản ánh tình tiết này.' : '',
    newContext.personalImpact?.plainSummary ?? (newContext.amountVnd ? 'Số tiền bổ sung là ' + formatCaseAmount(newContext.amountVnd) + '.' : ''),
    newContext.purposeText ? 'Hãy đối chiếu nội dung “' + newContext.purposeText + '” với hợp đồng hoặc chứng từ và xác minh người nhận qua kênh chính thức.' : '',
    newContext.largeTransfer ? 'Với khoản tiền lớn này, hãy kiểm tra yêu cầu xác thực sinh trắc học và hạn mức trong ứng dụng ngân hàng chính thức.' : '',
    ...newContext.riskFindings.map(({ title }) => title + '.'),
  ].filter(Boolean).join(' ')
  const anchor = highRisk ? followUpAnchor(audit) : ''
  const header = 'Mức nguy hiểm cao (' + audit.riskScore + '/100).'
  const seenAnchor = highRisk && input.history?.some(({ role, content }) =>
    role === 'assistant' && content.split(/\n\s*\n/u).some(paragraph => paragraph.trimStart().startsWith(header)))
  const prefix = recall ? '' : [contextGuidance, !seenAnchor || newContext?.hasNewMaterialRisk ? anchor : ''].filter(Boolean).join('\n\n')
  const fallback = recall
    ? 'Mình chưa thể nhắc lại chính xác câu hỏi vừa rồi. Bạn có thể xem nội dung đã gửi ở đầu cuộc trò chuyện.'
    : guard
    ? 'Nếu đã chuyển tiền, hãy gọi tổng đài chính thức của ngân hàng và giữ lại biên lai. Nếu chưa chuyển, hãy dừng lại để xác minh.'
    : 'Bạn có thể đối chiếu thông tin trên báo cáo với ứng dụng hoặc hỏi lại người nhận qua kênh chính thức.'
  return {
    directAnswer, prefix, guard, fallback,
    isGrounded: financialNumericGrounding([audit.mathBreakdown, audit.personalImpact, audit.qrPayloads, newContext], [
      question, previousQuestion ?? '', audit.privacyProof.rawTextMasked ?? '', ...audit.findings.map(({ evidenceQuote }) => evidenceQuote),
    ]),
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
