import Decimal from 'decimal.js'
import { SurveyTermMonthsSchema, type FinancialHealthRequest, type ForensicGuidance, type LoanUseCase, type SessionContext } from '@fincopilot/shared-types'
import { parseNaturalProfile } from '../profile-auth/profile-natural'
import { normalizeVietnamese } from './data/trusted-institutions'
import { parseVnd } from './hard-rules.engine'
import { normalizeColloquialMoney } from './vn-colloquial-money'
import type { ConversationThreadContext } from './forensic-conversation'

export type ExtractedSlots = NonNullable<ForensicGuidance['extractedSlots']>
export type SurveyDomain = 'LOAN' | 'INVEST' | 'SAVINGS'
export type CopilotIntent = SurveyDomain | 'RADAR' | 'RADAR_NEWS_TODAY' | 'REFINANCE' | 'PROFILE' | 'SAFE_LOAN_LIMIT' | 'GOAL_PLANNER'
export type CopilotInput = { rawText: string; session: SessionContext; slots: ExtractedSlots; domain?: SurveyDomain; profileText?: string; threadContext?: ConversationThreadContext }

const namedBanks = [
  ['VPB', /\bvp ?bank\b/], ['VCB', /\b(?:vietcombank|vcb)\b/], ['CTG', /\b(?:vietinbank|ctg)\b/],
  ['AGR', /\bagribank\b/], ['BIDV', /\bbidv\b/], ['TCB', /\b(?:techcombank|tcb)\b/],
  ['MBB', /\b(?:mb(?: ?bank)?|mbb)\b/], ['ACB', /\bacb\b/], ['VIB', /\bvib\b/], ['TPB', /\btp ?bank\b/],
  ['STB', /\b(?:sacombank|stb)\b/],
  ['FEC', /\bfe ?credit\b/], ['HMC', /\bhome ?credit\b/], ['MCR', /\bm ?credit\b/],
] as const

export function copilotBankCodes(raw: string) {
  const includeBanks = new Set<string>()
  const excludeBanks = new Set<string>()
  for (const group of raw.split(/[;!?\n]|\.(?!\d)|\s+(?:nhưng|nhung|còn|con)\s+/iu)) {
    let excludingList: boolean = false
    for (const clause of group.split(/,(?!\d)/u)) {
      const plain = normalizeVietnamese(clause)
      const names = namedBanks.flatMap(([code, name]) =>
        [...plain.matchAll(new RegExp(name.source, 'gu'))].map(match => ({ code, match }))).sort((a, b) => a.match.index - b.match.index)
      const remaining = namedBanks.reduce((value, [, name]) => value.replace(new RegExp(name.source, 'gu'), ' '), plain)
      const continued: boolean = excludingList && names.length > 0 && !remaining.replace(/\b(?:ngan hang|va|hoac)\b/gu, ' ').trim()
      let excluded = false
      for (const { code, match } of names) {
        const prefix = plain.slice(0, match.index)
        const exclude: boolean = continued || /\b(?:ngoai tru|loai tru|bo qua|tru|khong (?:muon |can |chon |tinh )?(?:vay|gui|lay|o|tai)?)\s*(?:[\w ]{0,24})$/.test(prefix)
        if (exclude) excludeBanks.add(code)
        else includeBanks.add(code)
        excluded = exclude
      }
      excludingList = excluded
    }
  }
  return {
    includeBanks: namedBanks.map(([code]) => code).filter(code => includeBanks.has(code) && !excludeBanks.has(code)),
    excludeBanks: [...excludeBanks],
  }
}

export function isPlanningIntent(intent?: CopilotIntent): intent is Exclude<CopilotIntent, 'PROFILE'> {
  return intent !== undefined && intent !== 'PROFILE'
}

export const amountToken = /(?<![\p{L}\d.,-])(\d{1,16}(?:[.,]\d{1,3}| \d{3}(?!\d)){0,5})\s*(triệu|trieu|tr|tỷ|tỉ|ty|ti|nghìn|nghin|ngàn|ngan|k|đồng|dong|vnđ|vnd|đ|₫)(?![\p{L}\d])(?:\s*(?:đồng|dong|vnđ|vnd|đ|₫)(?![\p{L}\d]))?/giu
export const rateToken = /\d+(?:[.,]\d+)?\s*%(?:\s*\/\s*(?:tháng|năm|thang|nam))?/giu
export const termToken = /(?<![\p{L}\d.,-])(\d{1,3})\s*(tháng|thang|năm|nam)(?![\p{L}\d])/giu

const safeLoan = /\bvay\b.{0,28}\b(?:toi da|bao nhieu (?:thi|de) an toan)\b/
const goalPlanner = /\b(?:can|nen|phai) (?:gop|tich luy|de danh) bao nhieu\b|\b(?:gop|de danh) bao nhieu (?:moi|hang) thang\b/

const refinance = /\b(?:dao no|doi khoan vay|chuyen khoan vay|tai cap von|tai tai tro(?: khoan vay)?)\b/
const loan = /\b(?:(?:muon|can|dinh|tinh|du dinh|neu|nen|ke hoach|tinh thu) vay\b|vay (?:them\b|mua\b|tin chap\b|the chap\b|\d)|(?:tinh|so sanh) (?:tien tra gop|khoan vay|lich tra no)\b)/
const invest = /\b(?:dau tu|quy mo)\b/
const savings = /\b(?:gui tiet kiem|tich luy)\b/
const profile = /\b(?:suc khoe tai chinh|danh gia tai chinh ca nhan)\b/
const alertTopic = /\b(?:canh bao|thu doan|lua dao|scam)\b/
const rateTopic = /\b(?:lai suat|mat bang lai)\b/
const recent = /\b(?:gan day|moi nhat|moi nao|hien nay|hien tai|hom nay|bay gio|dang chu y|moi khong)\b/
const today = /\b(?:hom nay|sang nay|trua nay|toi nay)\b/
const newsRequest = /\b(?:diem tin|ban tin|tin tuc|tin gi|tin nong|tin moi|mat bang lai|lai suat thi truong|lai suat ngan hang|thi truong(?: tai chinh)? (?:co gi|bien dong|dien bien))\b/
const ownRate = /\b(?:lai suat|lai vay) (?:cua )?(?:khoan vay )?(?:cua )?(?:toi|minh|em)\b/
const cashInput = /\b(?:luong|thu nhap|chi|chi tieu|chi phi|tra no|tra gop|tiet kiem|de danh)(?: (?:hang|moi|thang|hien|tai|thuc|nhan|sinh|hoat|da|co|cua|toi|minh|la|khoang))*$/
const contributionPrefix = /\b(?:gop|tich luy)(?: (?:them|dinh|ky|hang|moi|thang|la))*$/
const monthlyPrefix = /\b(?:moi thang|hang thang|dinh ky)(?: (?:toi|minh|muon|gop|them|tich|luy|la))*$/

export function copilotIntent(raw: string, domain?: SurveyDomain): CopilotIntent | undefined {
  if (raw.length > 2000) return undefined
  const plain = normalizeVietnamese(normalizeColloquialMoney(raw))
  if (refinance.test(plain)) return 'REFINANCE'
  if (safeLoan.test(plain)) return 'SAFE_LOAN_LIMIT'
  if (goalPlanner.test(plain)) return 'GOAL_PLANNER'
  if (loan.test(plain)) return 'LOAN'
  if (profile.test(plain)) return 'PROFILE'
  if (today.test(plain) && newsRequest.test(plain) && !ownRate.test(plain)) return 'RADAR_NEWS_TODAY'
  if (recent.test(plain) && (alertTopic.test(plain) || (rateTopic.test(plain) && !ownRate.test(plain)))) return 'RADAR'
  if (invest.test(plain)) return 'INVEST'
  if (savings.test(plain)) return 'SAVINGS'
  if (domain) return domain
  const stated = copilotProfileAmounts(raw)
  if (stated.monthlyIncomeVnd != null || [stated.monthlyExpenseVnd, stated.existingDebtPaymentVnd, stated.liquidSavingsVnd].filter(value => value != null).length >= 2) {
    return 'PROFILE'
  }
}

export function segmentClausesByIntent(raw: string, domain?: SurveyDomain) {
  const text = normalizeColloquialMoney(raw).trim()
  const pieces = text.split(/(?:[;\n]+|,(?!\d))\s*|\s+(?:và|va|đồng thời|dong thoi|sau đó|sau do)\s+/iu).filter(Boolean)
  const clauses: { text: string; intent?: CopilotIntent }[] = []
  for (const piece of pieces) {
    const previous = clauses.at(-1)
    const detected = copilotIntent(piece)
    // A quoted current rate belongs with the preceding loan, not with market news.
    const quotedRate = /^lai(?: suat)? hien tai (?:la )?\d/u.test(normalizeVietnamese(piece))
    const intent = previous && detected === 'RADAR' && quotedRate ? undefined : detected
    if (previous && (!previous.intent || !intent || intent === previous.intent)) {
      previous.text += `, ${piece}`
      previous.intent ??= intent
    } else {
      clauses.push({ text: piece, intent })
    }
  }
  if (clauses.length && !clauses[0].intent) clauses[0].intent = copilotIntent(clauses[0].text, domain)
  return clauses.some(clause => clause.intent && clause.intent !== 'PROFILE')
    ? clauses.filter(clause => clause.intent !== 'PROFILE' || profile.test(normalizeVietnamese(clause.text)))
    : clauses
}

export function copilotProfileAmounts(raw: string): FinancialHealthRequest {
  // Natural profile parsing uses clause boundaries to ignore unrelated amounts.
  return parseNaturalProfile(raw
    .replace(/\bchi(?=\s+\d)/giu, 'chi tiêu')
    .replace(/(?<!dư )\bnợ (?=(?:mỗi|hằng|hàng) tháng|\d)/giu, 'trả nợ ')
    .replace(/\s+((?:muốn|cần|định) vay|muốn đầu tư|góp thêm)\b/giu, ', $1'))
}

const single = <T,>(values: T[]) => values.length === 1 ? values[0] : undefined

export function copilotTerm(raw: string, priorTerm?: number) {
  raw = normalizeColloquialMoney(raw)
  const terms = [...raw.matchAll(termToken)].map(match =>
    Number(match[1]) * (normalizeVietnamese(match[2]) === 'nam' ? 12 : 1))
  return SurveyTermMonthsSchema.safeParse(single(terms) ?? (terms.length ? undefined : priorTerm)).data
}

export function copilotGoalAmounts(raw: string) {
  raw = normalizeColloquialMoney(raw)
  const figures = [...raw.matchAll(amountToken)].flatMap(match => {
    const value = parseVnd(match)
    if (value == null) return []
    const prefix = normalizeVietnamese(raw.slice(Math.max(0, match.index - 80), match.index))
    return [{ value,
      target: /\b(?:muon co|dat|muc tieu|tich luy du|can du)(?: (?:la|du|khoang))*$/.test(prefix),
      initial: /\b(?:dang co|hien co|da co|co san|von ban dau|(?:toi|minh|em|anh|chi) co)(?: (?:la|khoang))*$/.test(prefix),
    }]
  })
  const targets = figures.filter(item => item.target)
  const initial = figures.filter(item => item.initial)
  return { target: single(targets)?.value, initial: single(initial)?.value, ambiguous: initial.length > 1 }
}

export function copilotAmounts(raw: string, intent: CopilotIntent, slots: ExtractedSlots) {
  raw = normalizeColloquialMoney(raw)
  const amounts = [...raw.matchAll(amountToken)].flatMap(match => {
    const value = parseVnd(match)
    if (value == null) return []
    const prefix = normalizeVietnamese(raw.slice(Math.max(0, match.index - 100), match.index))
    const suffix = raw.slice(match.index + match[0].length, match.index + match[0].length + 24)
    const investment = intent === 'INVEST' || intent === 'SAVINGS'
    const contribution = investment && (monthlyPrefix.test(prefix) ||
      (/^\s*(?:\/\s*tháng\b|mỗi tháng\b|hàng tháng\b)/iu.test(suffix) && contributionPrefix.test(prefix)))
    const unclassifiedContribution = investment && !contribution && /\bgop(?: them)?$/.test(prefix)
    const primary = intent === 'LOAN' ? /\bvay(?: (?:them|tien|mua|nha|xe|von|khoang|la|tin|chap|the))*$/.test(prefix)
      : intent === 'REFINANCE' ? /\b(?:du no|goc|con no|no goc)(?: (?:con|lai|la|hien|tai|khoang))*$/.test(prefix)
        : /\b(?:dau tu|gui|von|ban dau|tich luy|tiet kiem)(?: (?:ban|dau|khoang|la))*$/.test(prefix)
    return [{ value, contribution, unclassifiedContribution, primary, isProfile: cashInput.test(prefix) && !primary }]
  })
  if (amounts.some(item => item.unclassifiedContribution) || amounts.filter(item => item.contribution).length > 1) {
    return { amount: undefined, contribution: undefined, term: undefined }
  }
  const candidates = amounts.filter(item => !item.isProfile && !item.contribution)
  const primary = candidates.filter(item => item.primary)
  const amount = single(primary.length ? primary : candidates)?.value ?? (candidates.length ? undefined : slots.amountVnd)
  const contribution = single(amounts.filter(item => item.contribution))?.value
  const term = copilotTerm(raw, slots.termMonths)
  return { amount, contribution, term }
}

export function copilotLoanUseCase(raw: string): LoanUseCase | undefined {
  const plain = normalizeVietnamese(raw)
  if (/\b(?:sua nha|cai tao nha)\b/.test(plain)) return 'HOME_RENOVATION'
  if (/\b(?:mua dat|nhan chuyen nhuong dat)\b/.test(plain)) return 'LAND_PURCHASE'
  if (/\b(?:mua nha|mua can ho)\b/.test(plain)) return 'HOME_MORTGAGE'
  if (/\b(?:mua xe|mua o to)\b/.test(plain)) return 'AUTO_LOAN'
  if (/\b(?:vay von kinh doanh|bo sung von)\b/.test(plain)) return 'BUSINESS_WORKING_CAPITAL'
  if (/\b(?:hoc phi|du hoc|di hoc)\b/.test(plain)) return 'EDUCATION_STUDY'
  if (/\b(?:y te|chua benh|kham benh|vien phi)\b/.test(plain)) return 'MEDICAL_FAMILY'
  if (/\b(?:cuoi hoi|dam cuoi|su kien ca nhan)\b/.test(plain)) return 'PERSONAL_EVENT'
  if (/\b(?:tra gop tieu dung|vay tieu dung tra gop)\b/.test(plain)) return 'CONSUMER_FLAT_INSTALLMENT'
  if (/\b(?:tin chap|theo luong)\b/.test(plain)) return 'UNSECURED_SALARY'
}

export function copilotLoanGoal(raw: string) {
  const useCase = copilotLoanUseCase(raw)
  if (!useCase) return undefined
  const labels: Record<LoanUseCase, string> = {
    HOME_MORTGAGE: 'Vay mua nhà',
    HOME_RENOVATION: 'Vay sửa nhà',
    LAND_PURCHASE: 'Vay mua đất',
    AUTO_LOAN: 'Vay mua xe',
    BUSINESS_WORKING_CAPITAL: 'Vay vốn kinh doanh',
    UNSECURED_SALARY: 'Vay tín chấp theo lương',
    CONSUMER_FLAT_INSTALLMENT: 'Vay trả góp tiêu dùng',
    EDUCATION_STUDY: 'Vay đóng học phí',
    MEDICAL_FAMILY: 'Vay chi phí y tế',
    PERSONAL_EVENT: 'Vay cho sự kiện cá nhân',
  }
  return labels[useCase]
}

export function copilotRefinanceRates(raw: string) {
  raw = normalizeColloquialMoney(raw)
  const rates = [...raw.matchAll(rateToken)].map(match => {
    const prefix = normalizeVietnamese(raw.slice(Math.max(0, match.index - 70), match.index))
    const suffix = normalizeVietnamese(raw.slice(match.index + match[0].length, match.index + match[0].length + 20))
    const rate = new Decimal(match[0].replace(/\s*%.*/, '').replace(',', '.'))
    const isFee = /\b(?:phi tat toan|phi tra no truoc han)(?: la)?$/.test(prefix)
    const monthly = !isFee && (/thang$/.test(normalizeVietnamese(match[0])) || /^(?:moi )?thang\b/.test(suffix))
    return {
      rate: rate.times(monthly ? 12 : 1).toFixed(), isFee,
      current: /\b(?:lai(?: suat)? (?:hien tai|dang tra|cu)|dang tra)(?: la)?$/.test(prefix) || /^hien tai\b/.test(suffix),
    }
  })
  const nonFees = rates.filter(item => !item.isFee)
  const current = nonFees.filter(item => item.current)
  return {
    rate: single(current.length ? current : nonFees)?.rate,
    exitFee: single(rates.filter(item => item.isFee))?.rate ?? '0',
  }
}
