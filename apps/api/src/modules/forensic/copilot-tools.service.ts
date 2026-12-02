import { assessDti, compoundDca, comparableFinancialFigures, loanRepaymentHeadroom, maxSafeLoanPrincipal, requiredMonthlyContribution } from '@fincopilot/financial-math'
import { Injectable, Optional } from '@nestjs/common'
import {
  AI_TASK_SCHEMAS, ForensicGuidanceSchema, SurveyInvestRequestSchema, SurveyLoanRequestSchema, SurveyRefinanceTermsSchema, handoffRoutes, loanUseCaseCategory,
  type CopilotRichCard, type CopilotToolTraceItem, type FinancialHealthRequest, type ForensicGuidance, type SurveyInvestResponse,
} from '@fincopilot/shared-types'
import Decimal from 'decimal.js'
import { PrismaService } from '../../common/prisma.service'
import { hasInternalIdentifierLeak } from '../../common/untrusted-text'
import { AiGatewayService } from '../ai-gateway/ai-gateway.service'
import { calculateFinancialHealth } from '../profile-auth/financial-health.engine'
import { PortfolioService } from '../profile-auth/portfolio.service'
import { readThreatTrends } from '../radar/threat-trends'
import { RadarSpotlightService } from '../radar/radar-spotlight.service'
import { compareCatalogQuality } from '../survey-calc/product-catalog'
import { SurveyCalcService } from '../survey-calc/survey-calc.service'
import { copilotAmounts, copilotBankCodes, copilotGoalAmounts, copilotLoanGoal, copilotLoanUseCase, copilotProfileAmounts,
  copilotRefinanceRates, copilotTerm, segmentClausesByIntent, type CopilotInput, type CopilotIntent } from './copilot-input'
import { copilotReferenceRate, decimalMedian } from './copilot-reference-rates'
import { normalizeVietnamese } from './data/trusted-institutions'
import { screened } from './forensic-chat-stream'
import { financialNumericGrounding } from './forensic-narrative'
import { formatCaseAmount } from './payment-qr-description'
import { maskForensicText } from './qr-evidence'
import { publicThreatAlertWhere } from './threat-draft'
import { vnScamTaxonomy } from './vn-scam-taxonomy'

type Guidance = Omit<ForensicGuidance, 'type'>
type VoiceOptions = { signal?: AbortSignal; onProvider?: (provider: string) => void }
type Tool = CopilotToolTraceItem['tool']
const labels: Record<Tool, string> = {
  PROFILE_HEALTH: 'Hồ sơ DTI', LOAN_SURVEY: 'Kho ngân hàng NHNN', INVESTMENT_SURVEY: 'Danh mục đầu tư đã xác minh',
  REFINANCE_SIM: 'Mô phỏng đổi khoản vay', RADAR_ALERTS: 'Radar cảnh báo đã xác minh',
  RADAR_NEWS_TODAY: 'Tin tài chính và cảnh báo gần đây',
  SAFE_LOAN_LIMIT: 'Tính số tiền vay tối đa', GOAL_PLANNER: 'Tính khoản góp để đạt mục tiêu',
}
const investmentCategories = { SAVING: 'Tiết kiệm', ACCUMULATION: 'Tích lũy', OPEN_FUND: 'Quỹ mở' } as const
const marketCategories = { UNSECURED_LOAN: 'Vay tín chấp', SECURED_LOAN: 'Vay thế chấp', SAVING: 'Tiết kiệm', ACCUMULATION: 'Tích lũy' } as const
const profileFields = ['monthlyIncomeVnd', 'monthlyExpenseVnd', 'existingDebtPaymentVnd', 'liquidSavingsVnd'] as const
const Precise = Decimal.clone({ precision: 40, rounding: Decimal.ROUND_HALF_UP })
const safeText = (input: string, fallback: string, max = 200) => {
  const masked = maskForensicText(input).trim()
  const text = masked.length > max ? masked.slice(0, max - 1).replace(/\s+\S*$/u, '') + '…' : masked
  return !text || hasInternalIdentifierLeak([input, text]) ? fallback : text
}
const offerNames = (offer: { institutionName: string; productName: string }) => ({
  institutionName: safeText(offer.institutionName, 'Tổ chức trong danh mục'),
  productName: safeText(offer.productName, 'Sản phẩm trong danh mục'),
})
const offerProvenance = (offer: {
  dataProvenance: 'CATALOG_VERIFIED' | 'WEB_REFERENCE'
  sourceLabel: string
  effectiveDate: string
  freshnessTier?: NonNullable<SurveyInvestResponse['offers'][number]['freshnessTier']>
  verificationReceipt?: SurveyInvestResponse['offers'][number]['verificationReceipt']
}) => ({
  dataProvenance: offer.dataProvenance,
  sourceLabel: safeText(offer.sourceLabel, 'Nguồn công bố', 120),
  effectiveDate: offer.effectiveDate, freshnessTier: offer.freshnessTier, verificationReceipt: offer.verificationReceipt,
})
const safeResult = (trace: CopilotToolTraceItem[], result: Guidance): Guidance => {
  const parsed = ForensicGuidanceSchema.safeParse({ type: 'guidance', ...result, toolTrace: trace })
  if (!parsed.success || hasInternalIdentifierLeak([
    result.message, result.cta?.label ?? '', result.extractedSlots?.goalNote ?? '', ...(result.suggestedPrompts ?? []), ...(result.checklist ?? []),
    ...trace.flatMap(({ label, summary }) => [label, summary]),
  ])) return { intent: 'NEEDS_DETAILS', message: 'Chưa thể hiển thị kết quả đối chiếu. Vui lòng thử lại.' }
  return { ...result, toolTrace: trace }
}

const toolCost: Record<CopilotIntent, number> = {
  LOAN: 2, SAFE_LOAN_LIMIT: 2, GOAL_PLANNER: 2, INVEST: 1, SAVINGS: 1, PROFILE: 1, RADAR: 1, RADAR_NEWS_TODAY: 1, REFINANCE: 1,
}

function derivedFigures(cards: readonly CopilotRichCard[]) {
  const loans = cards.flatMap(card => card.kind === 'LOAN_PLAN' ? card.topOffers : [])
  const investments = cards.flatMap(card => card.kind === 'INVESTMENT_PLAN' ? card.topOffers : [])
  return {
    termYears: cards.flatMap(card => 'termMonths' in card && card.termMonths % 12 === 0 ? [card.termMonths / 12] : []),
    comparable: [
      ...comparableFinancialFigures(loans.map(offer => offer.monthlyPaymentFirstVnd)).map(differenceVnd => ({ differenceVnd })),
      ...comparableFinancialFigures(loans.map(offer => offer.totalInterestAndFeesVnd)).map(differenceVnd => ({ differenceVnd })),
      ...comparableFinancialFigures(investments.map(offer => offer.netValueVnd)).map(differenceVnd => ({ differenceVnd })),
      ...cards.flatMap(card => card.kind === 'LOAN_PLAN' ? card.topOffers.map(offer => ({
        totalVnd: comparableFinancialFigures([card.principalVnd, offer.totalInterestAndFeesVnd], 'sum')[0],
      })) : []),
    ],
  }
}

@Injectable()
export class CopilotToolsService {
  // Verified calculations do not need an AI provider.
  constructor(private readonly survey: SurveyCalcService, private readonly prisma: PrismaService,
    @Optional() private readonly ai?: AiGatewayService, @Optional() private readonly portfolio?: PortfolioService,
    @Optional() private readonly spotlight?: RadarSpotlightService) {}

  async planAndExecute(input: CopilotInput, options?: VoiceOptions): Promise<Guidance | undefined> {
    if (input.rawText.length > 2000) return
    const clauses = segmentClausesByIntent(input.rawText, input.domain)
    const trace: CopilotToolTraceItem[] = []
    const results: Guidance[] = []
    for (const clause of clauses) {
      options?.signal?.throwIfAborted()
      const { intent } = clause
      if (!intent || trace.length + toolCost[intent] > 3) continue
      const result = await this.execute({ ...input, rawText: clauses.length === 1 ? input.rawText : clause.text,
        ...(clauses.length > 1 && { slots: {}, profileText: input.rawText }) }, intent, trace)
      if (result) results.push(result)
    }
    options?.signal?.throwIfAborted()
    const [first] = results
    if (!first) return undefined
    const cards = results.flatMap(result => result.richCard ? [result.richCard] : [])
    const result = { ...first, richCard: cards[0], ...(cards.length && { richCards: cards }),
      message: results.map(item => item.message).join(' ') }
    const guidance = safeResult(trace, result)
    const voice = cards.some(card => card.kind === 'RADAR_NEWS_TODAY') ? undefined : await this.synthesize(guidance.richCards ?? [], input, options)
    return voice ? { ...guidance, message: voice } : guidance
  }

  private execute(input: CopilotInput, intent: CopilotIntent, trace: CopilotToolTraceItem[]) {
    if (intent === 'RADAR_NEWS_TODAY') return this.radarToday(trace)
    return intent === 'SAFE_LOAN_LIMIT' ? this.safeLoanLimit(input, trace)
      : intent === 'GOAL_PLANNER' ? this.goalPlanner(input, trace)
        : intent === 'RADAR' ? this.radar(trace)
          : intent === 'PROFILE' ? this.profileSnapshot(input, trace)
            : intent === 'LOAN' ? this.loan(input, trace)
              : intent === 'REFINANCE' ? this.refinance(input, trace)
                : this.investment(input, intent, trace)
  }

  private async radarToday(trace: CopilotToolTraceItem[]): Promise<Guidance> {
    const digest = await this.step(trace, 'RADAR_NEWS_TODAY', async () => {
      if (!this.spotlight) throw new Error('Thiếu nguồn tin Radar')
      const data = await this.spotlight.publicDigest()
      return { data, empty: !data.items.length, summary: 'Đã đối chiếu tin công khai và cảnh báo đã xác minh.' }
    })
    return { intent: 'FINANCIAL_EDUCATION', message: digest?.lead ?? 'Mình chưa tải được tin Radar. Bạn có thể mở Radar để xem tin mới.',
      ...(digest?.items.length && { richCard: { kind: 'RADAR_NEWS_TODAY',
        items: digest.items.map(({ score: _score, ...item }, index) => ({ ...item, summary: digest.synthesis[index] ?? item.title })) } }),
    }
  }

  private async synthesize(cards: readonly CopilotRichCard[], { rawText, threadContext }: CopilotInput, options?: VoiceOptions) {
    if (!this.ai || !cards.length || options?.signal?.aborted) return
    const multi = cards.length > 1
    const figures = multi ? derivedFigures(cards) : undefined
    const question = maskForensicText(rawText)
    const deadline = new AbortController()
    const signal = options?.signal ? AbortSignal.any([deadline.signal, options.signal]) : deadline.signal
    const timeout = setTimeout(() => deadline.abort(), 6_000)
    let provider: string | undefined
    try {
      const task = 'SURVEY_EXPLAIN'
      const stopped = new Promise<undefined>(resolve => signal.addEventListener('abort', () => resolve(undefined), { once: true }))
      const verified = JSON.parse(JSON.stringify(multi ? cards : cards[0], (key, value: unknown) => key === 'id' || key.endsWith('Href') ? undefined : value)) as unknown
      const payload = { question, verified, derivedFigures: figures, threadContext,
        task: `Giải thích ý nghĩa thực tế của kết quả bằng 2–${multi ? '6' : '4'} câu tiếng Việt tự nhiên. Chỉ dùng dữ kiện đã cung cấp, dùng chữ số khi nêu số liệu. Nêu điều nên so sánh hoặc kiểm tra. Không hứa duyệt vay, không chỉ dẫn giao dịch và không lặp tên trường dữ liệu.` }
      const proposed = await Promise.race([
        this.ai.generateStructured(task, AI_TASK_SCHEMAS[task], payload, { signal, onProvider: value => { provider = value } }),
        stopped,
      ])
      if (!proposed || signal.aborted) return
      const text = [proposed.summary, ...proposed.tradeoffs, ...(proposed.warnings ?? [])].join(' ').trim()
      const sentences = text.split(/(?<=[.!?。！？])\s+/u)
      const grounded = financialNumericGrounding([...cards, figures], [question], { allFigures: true })
      if (text.length > (multi ? 1100 : 800) || sentences.length < 2 || sentences.length > (multi ? 6 : 4) ||
        hasInternalIdentifierLeak([text]) || !grounded(text) ||
        /\b(?:chac chan|bao dam|dam bao|cam ket|se duoc|chac suat)\b.{0,55}\b(?:duyet|chap thuan|giai ngan|sinh loi|co lai|loi nhuan)\b/.test(normalizeVietnamese(text))) return
      const safe = screened(text, true)
      if (!safe || /(?<!khong )\b(?:nen|hay|vui long|cu|can|co the) (?:chuyen|nop|gui|nap|dong|tra) (?:luon |ngay |truoc )?\d/u.test(normalizeVietnamese(safe))) return
      if (provider) options?.onProvider?.(provider)
      return safe
    } catch {
      return undefined
    } finally {
      clearTimeout(timeout)
      deadline.abort()
    }
  }

  private async step<T>(trace: CopilotToolTraceItem[], tool: Tool, run: () => Promise<{
    data: T; summary: string; empty?: boolean
  }>): Promise<T | undefined> {
    const start = performance.now()
    try {
      const { data, summary, empty } = await run()
      trace.push({ tool, label: labels[tool], status: empty ? 'empty' : 'done', summary, durationMs: Math.round(performance.now() - start) })
      return data
    } catch {
      trace.push({ tool, label: labels[tool], status: 'skipped', summary: 'Tạm thời chưa truy cập được dữ liệu.', durationMs: Math.round(performance.now() - start) })
    }
  }

  private profile(input: CopilotInput, trace: CopilotToolTraceItem[]) {
    return this.step(trace, 'PROFILE_HEALTH', async () => {
      const stated = copilotProfileAmounts(input.profileText ?? input.rawText)
      const inline = profileFields.some(key => stated[key] != null)
      const stored = await this.prisma.financialProfile.findUnique({
        where: input.session.kind === 'user' ? { userId: input.session.userId } : { guestSessionId: input.session.guestSessionId },
        select: { monthlyIncomeVnd: true, monthlyExpenseVnd: true, existingDebtPaymentVnd: true, liquidSavingsVnd: true, otherMonthlyDebtVnd: true },
      }).catch((cause: unknown) => {
        if (!inline) throw cause
        return null
      })
      const tracked = input.session.kind === 'user' ? await this.portfolio?.trackedDebt(input.session.userId, stored) : undefined
      const values: FinancialHealthRequest = {
        monthlyIncomeVnd: stated.monthlyIncomeVnd ?? stored?.monthlyIncomeVnd?.toFixed() ?? null,
        monthlyExpenseVnd: stated.monthlyExpenseVnd ?? stored?.monthlyExpenseVnd?.toFixed() ?? null,
        existingDebtPaymentVnd: stated.existingDebtPaymentVnd ?? (tracked?.trackedLoanCount ? tracked.totalMonthlyDebtVnd : stored?.existingDebtPaymentVnd?.toFixed()) ?? null,
        liquidSavingsVnd: stated.liquidSavingsVnd ?? stored?.liquidSavingsVnd?.toFixed() ?? null,
      }
      const assumedDebt = inline && values.existingDebtPaymentVnd == null && values.monthlyIncomeVnd != null && values.monthlyExpenseVnd != null
      if (assumedDebt) values.existingDebtPaymentVnd = '0'
      const { monthlyIncomeVnd: income, monthlyExpenseVnd: expense, existingDebtPaymentVnd: debt } = values
      const baseline = income != null && expense != null && debt != null ? assessDti(income, expense, debt, '0') : null
      const empty = profileFields.every(key => values[key] == null)
      const summary = empty ? 'Chưa có số liệu thu nhập, chi phí hoặc khoản trả nợ.'
        : assumedDebt ? 'Dùng số liệu bạn nhập. Tạm tính khoản trả nợ hiện tại bằng 0 đ vì chưa có số liệu.'
          : inline ? 'Đã đối chiếu số liệu bạn nhập với thông tin sẵn có trong hồ sơ.'
            : 'Đã dùng số liệu tài chính từ hồ sơ của phiên này.'
      return { data: { values, inline, summary, baseline }, summary, empty }
    })
  }

  private async safeLoanLimit(input: CopilotInput, trace: CopilotToolTraceItem[]): Promise<Guidance> {
    const termMonths = copilotTerm(input.rawText, input.slots.termMonths)
    if (!termMonths) return { intent: 'NEEDS_DETAILS', message: 'Bạn dự định vay trong bao nhiêu tháng hoặc năm?' }

    const profile = await this.profile(input, trace)
    const income = profile?.values.monthlyIncomeVnd
    const expense = profile?.values.monthlyExpenseVnd
    const debt = profile?.values.existingDebtPaymentVnd
    if (income == null || expense == null || debt == null) {
      return { intent: 'NEEDS_DETAILS', message: 'Cho mình biết thu nhập, chi phí sinh hoạt và khoản trả nợ mỗi tháng để tính số tiền có thể vay.',
        cta: { label: 'Mở Hồ sơ tài chính', href: '/profile' } }
    }
    const safeDtiCapPct = '35'
    const useCase = copilotLoanUseCase(input.rawText)
    const category = (useCase && loanUseCaseCategory[useCase] === 'SECURED_LOAN') || /\bthe chap\b/.test(normalizeVietnamese(input.rawText))
      ? 'SECURED_LOAN' : 'UNSECURED_LOAN'
    const richCard = await this.step(trace, 'SAFE_LOAN_LIMIT', async () => {
      const reference = await copilotReferenceRate(this.prisma, category, termMonths)
      if (!reference) return { data: undefined, empty: true, summary: 'Chưa có lãi suất công bố phù hợp với kỳ hạn này.' }
      const { comfortableEmiVnd, safeEmiVnd: maxSafeEmiVnd } = loanRepaymentHeadroom(income, expense, debt)
      const maxSafePrincipalVnd = maxSafeLoanPrincipal(maxSafeEmiVnd, reference.rate, termMonths)
      const openSurveyHref = maxSafePrincipalVnd === '0' ? '/survey?mode=loan'
        : handoffRoutes.quickSurvey({ amount: maxSafePrincipalVnd, term: termMonths })
      const data: Extract<CopilotRichCard, { kind: 'SAFE_LOAN_LIMIT' }> = {
        kind: 'SAFE_LOAN_LIMIT', monthlyIncomeVnd: income, monthlyExpenseVnd: expense, existingDebtPaymentVnd: debt, maxSafeEmiVnd,
        termMonths, referenceRatePct: reference.rate, maxSafePrincipalVnd, safeDtiCapPct, comfortableEmiVnd, openSurveyHref,
      }
      return { data, summary: reference.summary }
    })
    return { intent: 'FINANCIAL_EDUCATION', richCard,
      message: richCard ? 'Mức trả góp thoải mái giữ tổng nợ trong 30% thu nhập và dành lại 20% để tiết kiệm. Trần vay tối đa an toàn dùng lãi sau ưu đãi, giới hạn trả nợ ở 35% thu nhập và trong phần tiền còn lại.'
        : 'Chưa có lãi suất đủ để ước tính số tiền vay. Bạn có thể xem gói vay hoặc nhập lãi suất trong Khảo sát.',
      cta: { label: 'Mở Khảo sát khoản vay', href: richCard?.openSurveyHref ?? '/survey?mode=loan' } }
  }

  private async goalPlanner(input: CopilotInput, trace: CopilotToolTraceItem[]): Promise<Guidance> {
    const termMonths = copilotTerm(input.rawText, input.slots.termMonths)
    const { target, initial, ambiguous } = copilotGoalAmounts(input.rawText)
    if (!termMonths || !target || new Precise(target).lte(0) || ambiguous) {
      return { intent: 'NEEDS_DETAILS', message: 'Bạn muốn có bao nhiêu tiền, sau bao lâu và đã dành riêng được bao nhiêu cho mục tiêu này?' }
    }
    const stored = !initial && /\b(?:dung|tinh ca) (?:tien |khoan )?tiet kiem\b/.test(normalizeVietnamese(input.rawText))
      ? await this.profile(input, trace) : undefined
    const initialVnd = initial ?? stored?.values.liquidSavingsVnd ?? '0'
    const richCard = await this.step(trace, 'GOAL_PLANNER', async () => {
      const reference = await copilotReferenceRate(this.prisma, 'SAVING', termMonths)
      const referenceAnnualReturnPct = reference?.rate ?? '0'
      const requiredMonthlyContributionVnd = requiredMonthlyContribution(target, initialVnd, termMonths, referenceAnnualReturnPct)
      const { netValueVnd } = compoundDca(initialVnd, requiredMonthlyContributionVnd, termMonths, referenceAnnualReturnPct, '0', '0')
      const data: Extract<CopilotRichCard, { kind: 'GOAL_PLANNER' }> = {
        kind: 'GOAL_PLANNER', targetVnd: target, initialVnd, termMonths,
        referenceCategoryLabel: reference ? 'Tiết kiệm ngân hàng' : 'Tích lũy không tính lãi',
        referenceAnnualReturnPct, requiredMonthlyContributionVnd, projectedNetValueVnd: netValueVnd,
        openSurveyHref: handoffRoutes.investmentPrefill({ amount: initialVnd, contribution: requiredMonthlyContributionVnd, term: termMonths }),
      }
      const summary = reference?.summary ?? 'Chưa có mức lãi phù hợp. Tính theo phương án góp đều với lợi suất giả định 0%.'
      return { data, summary: summary + (initialVnd === '0' ? ' Vốn ban đầu tạm tính 0 đ.' : '') }
    })
    return { intent: 'FINANCIAL_EDUCATION', richCard,
      message: richCard ? 'Đã tính khoản cần góp vào cuối mỗi tháng để đạt số tiền mục tiêu.' : 'Chưa tính được khoản góp cho mục tiêu này.',
      cta: { label: 'Mở Khảo sát đầu tư và tích lũy', href: richCard?.openSurveyHref ?? '/survey?mode=invest' } }
  }

  private async loan(input: CopilotInput, trace: CopilotToolTraceItem[]): Promise<Guidance | undefined> {
    const { amount, term } = copilotAmounts(input.rawText, 'LOAN', input.slots)
    const goalNote = copilotLoanGoal(input.rawText) ?? input.slots.goalNote
    const { includeBanks, excludeBanks } = copilotBankCodes(input.rawText)
    const requestedFinanceCompany = includeBanks.some(code => ['FEC', 'HMC', 'MCR'].includes(code))
    const loanUseCase = copilotLoanUseCase(goalNote ?? '') ?? (requestedFinanceCompany ? 'CONSUMER_FLAT_INSTALLMENT' : undefined)
    const plain = normalizeVietnamese(input.rawText)
    const category = loanUseCase ? loanUseCaseCategory[loanUseCase] : /\bthe chap\b/.test(plain)
      ? 'SECURED_LOAN' : 'UNSECURED_LOAN'
    const explicitUnsecured = Boolean(loanUseCase && loanUseCaseCategory[loanUseCase] === 'UNSECURED_LOAN')
      || requestedFinanceCompany
      || /\btin chap\b/.test(plain)
    const checked = SurveyLoanRequestSchema.safeParse({
      principalVnd: amount, termMonths: term, loanUseCase, productCategory: category,
      priority: 'LOWEST_APR', enableWebFallback: true,
    })
    if (!checked.success || new Precise(checked.data.principalVnd).lt(1)) return undefined
    const terms = checked.data
    const profile = await this.profile(input, trace)
    const income = profile?.values.monthlyIncomeVnd
    const expense = profile?.values.monthlyExpenseVnd
    const debt = profile?.values.existingDebtPaymentVnd
    const dtiOverride = income != null && expense != null && debt != null
      ? { monthlyIncomeVnd: income, monthlyExpenseVnd: expense, existingDebtPaymentVnd: debt } : undefined
    const loanOptions = {
      verifiedBanksOnly: !requestedFinanceCompany, deterministic: true, persistDtiOverride: !profile?.inline,
      ...(includeBanks.length ? { institutionCodes: includeBanks } : {}),
      ...(excludeBanks.length ? { excludedInstitutionCodes: excludeBanks } : {}),
    }
    let effectiveCategory: 'UNSECURED_LOAN' | 'SECURED_LOAN' = category
    let switchedToSecured = false
    const result = await this.step(trace, 'LOAN_SURVEY', async () => {
      let data = await this.survey.loan({ ...terms, dtiOverride }, input.session, loanOptions)
      if (data.meta?.catalogStatus === 'CATALOG_UNAVAILABLE') throw new Error('Catalog unavailable')
      if (!data.offers.length && data.meta?.catalogStatus === 'NO_MATCH' && category === 'UNSECURED_LOAN' && !explicitUnsecured) {
        const secured = await this.survey.loan(
          { ...terms, productCategory: 'SECURED_LOAN', loanUseCase: undefined, dtiOverride },
          input.session,
          loanOptions,
        )
        if (secured.offers.length) {
          data = secured
          effectiveCategory = 'SECURED_LOAN'
          switchedToSecured = true
        }
      }
      return { data, empty: !data.offers.length, summary: data.offers.length
        ? switchedToSecured
          ? 'Khoản vay vượt hạn mức tín chấp; đã đối chiếu gói Vay thế chấp có giấy phép.'
          : 'Đã đối chiếu gói của tổ chức cho vay có giấy phép và phân loại nguồn lãi suất.'
        : 'Chưa tìm thấy gói phù hợp với số tiền và kỳ hạn đã nhập.' }
    })
    const openSurveyHref = result?.meta?.savedToHistory
      ? handoffRoutes.surveySession({ sessionId: result.sessionId, mode: 'loan' })
      : handoffRoutes.quickSurvey({ amount: terms.principalVnd, term: terms.termMonths })
    const dti = result?.dtiAssessment
    const richCard = result && {
      kind: 'LOAN_PLAN' as const, principalVnd: terms.principalVnd, termMonths: terms.termMonths,
      categoryLabel: marketCategories[effectiveCategory],
      profileUsed: Boolean(dtiOverride), dtiPct: dti?.bestOfferDtiPct ?? profile?.baseline?.dtiPct ?? null,
      dtiRiskBand: dti?.riskBand ?? profile?.baseline?.riskBand ?? 'UNAVAILABLE' as const,
      disposableCashflowVnd: dti?.disposableCashflowVnd ?? profile?.baseline?.disposableVnd ?? null, openSurveyHref,
      topOffers: result.offers.slice(0, 3).map(offer => ({
        ...offerNames(offer), ...offerProvenance(offer), monthlyPaymentFirstVnd: offer.monthlyPaymentFirstVnd, effectiveAprPct: offer.effectiveAprPct,
        totalInterestAndFeesVnd: offer.totalInterestAndFeesVnd, trustScore: offer.trustScore,
      })),
    }
    const best = result?.offers[0]
    const message = best
      ? switchedToSecured
        ? 'Khoản vay ' + formatCaseAmount(terms.principalVnd) + ' vượt hạn mức vay tín chấp trong danh mục (tối đa 600 000 000 đ) nên thường cần tài sản bảo đảm. Dưới đây là phương án Vay thế chấp tham khảo: gói đứng đầu của ' +
          offerNames(best).institutionName + ' có khoản trả tháng đầu ' + formatCaseAmount(best.monthlyPaymentFirstVnd) + '. Bạn nên so cả tổng lãi và phí, rồi xem khoản trả có tăng sau ưu đãi không.'
        : 'Với khoản vay ' + formatCaseAmount(terms.principalVnd) + ' trong ' + terms.termMonths +
          ' tháng, gói đứng đầu của ' + offerNames(best).institutionName + ' có khoản trả tháng đầu ' +
          formatCaseAmount(best.monthlyPaymentFirstVnd) + '. Bạn nên so cả tổng lãi và phí, rồi xem khoản trả có tăng sau ưu đãi không.'
      : result
        ? (includeBanks.length ? 'Chưa tìm thấy gói phù hợp tại ngân hàng bạn nêu.' : result.meta?.noMatchReason ?? 'Danh mục ngân hàng chưa có gói phù hợp với số tiền và kỳ hạn bạn nhập.')
        : 'Chưa đối chiếu được danh mục ngân hàng. Bạn có thể mở Khảo sát để thử lại.'
    return {
      intent: 'FINANCIAL_EDUCATION', message, richCard,
      extractedSlots: { domain: 'LOAN', amountVnd: terms.principalVnd, termMonths: terms.termMonths, goalNote },
      cta: { label: best ? 'Mở bảng trả nợ trong Khảo sát' : 'Mở Khảo sát khoản vay', href: openSurveyHref },
    }
  }

  private async investment(input: CopilotInput, domain: 'INVEST' | 'SAVINGS', trace: CopilotToolTraceItem[]): Promise<Guidance | undefined> {
    const { amount, contribution, term } = copilotAmounts(input.rawText, domain, input.slots)
    const checked = SurveyInvestRequestSchema.safeParse({
      initialVnd: amount ?? '0', monthlyContributionVnd: contribution ?? '0', termMonths: term, enableWebFallback: true,
    })
    if (!checked.success || ![checked.data.initialVnd, checked.data.monthlyContributionVnd].some(value => new Precise(value).gte(1))) return undefined
    const terms = checked.data
    const result = await this.step(trace, 'INVESTMENT_SURVEY', async () => {
      const data = await this.survey.investment(terms, input.session)
      if (data.meta?.catalogStatus === 'CATALOG_UNAVAILABLE') throw new Error('Catalog unavailable')
      return { data, empty: !data.offers.length, summary: data.offers.length
        ? 'Đã so sánh giá trị cuối kỳ sau phí và thuế trong danh mục.'
        : 'Chưa có sản phẩm phù hợp với số vốn và kỳ hạn đã nhập.' }
    })
    const bestByCategory = new Map<string, SurveyInvestResponse['offers'][number]>()
    for (const offer of result?.offers ?? []) {
      const previous = bestByCategory.get(offer.productCategory)
      if (!previous || (compareCatalogQuality(offer, previous) || new Precise(previous.scenario.netValueVnd).cmp(offer.scenario.netValueVnd)) < 0) bestByCategory.set(offer.productCategory, offer)
    }
    const openSurveyHref = result?.meta?.savedToHistory
      ? handoffRoutes.surveySession({ sessionId: result.sessionId, mode: 'invest' })
      : '/survey?' + new URLSearchParams({ mode: 'invest', amount: terms.initialVnd, term: String(terms.termMonths) })
    const richCard = result && {
      kind: 'INVESTMENT_PLAN' as const, initialVnd: terms.initialVnd, monthlyContributionVnd: terms.monthlyContributionVnd,
      termMonths: terms.termMonths, openSurveyHref,
      topOffers: [...bestByCategory.values()].map(({ scenario, ...offer }) => ({
        ...offerNames(offer), ...offerProvenance(offer), categoryLabel: investmentCategories[offer.productCategory], annualReturnPct: scenario.annualReturnPct,
        totalContributedVnd: scenario.totalContributedVnd, netValueVnd: scenario.netValueVnd, netProfitVnd: scenario.netProfitVnd,
      })),
    }
    return {
      intent: 'FINANCIAL_EDUCATION', richCard,
      message: bestByCategory.size ? 'Mình đã tính giá trị dự phóng sau phí và thuế cho từng kênh có sản phẩm phù hợp.'
        : result ? 'Danh mục chưa có kênh phù hợp với số vốn và thời hạn này.' : 'Chưa truy cập được danh mục đầu tư. Bạn có thể thử lại trong Khảo sát.',
      extractedSlots: { domain, amountVnd: terms.initialVnd, termMonths: terms.termMonths },
      cta: { label: 'Mở Khảo sát đầu tư và tích lũy', href: openSurveyHref },
    }
  }

  private async refinance(input: CopilotInput, trace: CopilotToolTraceItem[]): Promise<Guidance> {
    const { amount, term } = copilotAmounts(input.rawText, 'REFINANCE', input.slots)
    const { rate, exitFee } = copilotRefinanceRates(input.rawText)
    const plain = normalizeVietnamese(input.rawText)
    const checked = SurveyRefinanceTermsSchema.safeParse({
      remainingPrincipalVnd: amount, remainingTermMonths: term, currentAnnualRatePct: rate,
      currentCalcMethod: /\blai phang\b/.test(plain) ? 'FLAT_RATE' : /\bgoc deu\b/.test(plain) ? 'DECLINING_PRINCIPAL' : 'REDUCING_BALANCE',
      currentMonthlyFeeVnd: '0', earlySettlementFeePct: exitFee,
      productCategory: /\b(?:the chap|mua nha|mua xe)\b/.test(plain) ? 'SECURED_LOAN' : 'UNSECURED_LOAN',
    })
    const fallbackHref = '/survey?mode=refinance'
    const cta = { label: 'Mở mô phỏng đổi khoản vay', href: fallbackHref }
    if (!checked.success) return { intent: 'NEEDS_DETAILS',
      message: 'Bạn còn nợ bao nhiêu tiền gốc, trong bao nhiêu tháng, đang trả lãi bao nhiêu phần trăm mỗi năm và phí tất toán là bao nhiêu? Xác nhận 0% nếu được miễn phí.', cta }
    const result = await this.step(trace, 'REFINANCE_SIM', async () => {
      const data = await this.survey.refinance(checked.data, input.session)
      if (data.meta.catalogStatus === 'CATALOG_UNAVAILABLE') throw new Error('Catalog unavailable')
      return { data, empty: !data.offers.length, summary: data.offers.length
        ? 'Đã so sánh dòng tiền giữ khoản vay và đổi khoản vay.'
        : 'Chưa có gói đổi khoản vay phù hợp trong danh mục.' }
    })
    if (!result) return { intent: 'FINANCIAL_EDUCATION', message: 'Chưa đối chiếu được các phương án đổi khoản vay.', cta }
    const best = result.offers[0]
    const openSurveyHref = result.meta.savedToHistory
      ? handoffRoutes.surveySession({ sessionId: result.sessionId, mode: 'refinance' }) : fallbackHref
    const richCard: Extract<CopilotRichCard, { kind: 'REFINANCE_PLAN' }> = {
      kind: 'REFINANCE_PLAN', remainingPrincipalVnd: checked.data.remainingPrincipalVnd,
      remainingTermMonths: checked.data.remainingTermMonths, currentAnnualRatePct: checked.data.currentAnnualRatePct,
      bestBankName: best ? offerNames(best).institutionName : null, monthlySavingsVnd: best?.result.monthlySavingsVnd ?? null,
      totalSwitchCostVnd: best?.result.totalSwitchCostVnd ?? null, breakEvenMonth: best?.result.breakEvenMonth ?? null,
      netSavingsVnd: best?.result.netSavingsVnd ?? null, recommendation: best?.result.recommendation ?? null, verificationReceipt: best?.verificationReceipt, openSurveyHref,
    }
    return { intent: 'FINANCIAL_EDUCATION', richCard, cta: { ...cta, href: openSurveyHref },
      message: safeText(result.bestOptionSummary, 'Đã đối chiếu chi phí giữ và đổi khoản vay.') +
        ' Mô phỏng tạm tính phí tháng bằng 0 đ. Hãy bổ sung các khoản phí thực tế trong Khảo sát.' }
  }

  private async radar(trace: CopilotToolTraceItem[]): Promise<Guidance> {
    const now = new Date()
    const richCard = await this.step(trace, 'RADAR_ALERTS', async () => {
      const [trends, rows, products] = await Promise.all([
        readThreatTrends(this.prisma, { window: '30d', audience: 'ALL' }, now),
        this.prisma.threatAlert.findMany({
          where: { ...publicThreatAlertWhere, publishedAt: { not: null, gte: new Date(now.getTime() - 30 * 86_400_000), lte: now } },
          orderBy: [{ publishedAt: 'desc' }, { id: 'asc' }], take: 3,
          select: { id: true, tacticSummary: true, vnAisCode: true, publishedAt: true },
        }),
        this.prisma.financialProduct.findMany({
          where: { isActive: true, effectiveDate: { lte: now }, dataProvenance: { in: ['CATALOG_VERIFIED', 'WEB_REFERENCE'] },
            productCategory: { in: Object.keys(marketCategories) },
            institution: { trustStatus: 'LICENSED', institutionType: 'BANK', licenseIssuer: 'NHNN' } },
          select: { productCategory: true, nominalRateMin: true, nominalRateMax: true },
        }),
      ])
      const alerts = rows.flatMap(row => {
        if (!row.publishedAt) return []
        const category = vnScamTaxonomy.find(item => item.vnAisCode === row.vnAisCode)
        const title = safeText(row.tacticSummary, category?.vnAisLabel ?? 'Cảnh báo đã xác minh')
        return [{ id: row.id, title, vnAisCode: category?.vnAisCode ?? null, vnAisLabel: category?.vnAisLabel ?? null,
          publishedAt: row.publishedAt.toISOString(), handoffHref: handoffRoutes.radarAlertToForensic({ alertId: row.id, summary: title }) }]
      })
      const marketRates = Object.entries(marketCategories).flatMap(([category, label]) => {
        const ranges = products.filter(item => item.productCategory === category).map(item => ({
          min: new Precise(item.nominalRateMin.toFixed()), max: new Precise(item.nominalRateMax.toFixed()),
        }))
        if (!ranges.length) return []
        const median = decimalMedian(ranges.map(({ min, max }) => min.plus(max).div(2)))
        return [{ label, minRatePct: Precise.min(...ranges.map(item => item.min)).toFixed(),
          maxRatePct: Precise.max(...ranges.map(item => item.max)).toFixed(), medianRatePct: median.toFixed(4), sampleCount: ranges.length }]
      })
      const data: Extract<CopilotRichCard, { kind: 'RADAR_BRIEF' }> = {
        kind: 'RADAR_BRIEF', windowLabel: '30 ngày qua', totalVerified: trends.totalVerifiedInWindow,
        alerts, marketRates, openRadarHref: '/radar?tab=alerts',
      }
      return { data, empty: !trends.totalVerifiedInWindow && !marketRates.length,
        summary: 'Đã đọc các cảnh báo công khai và mức lãi trong danh mục ngân hàng.' }
    })
    return { intent: 'FINANCIAL_EDUCATION', richCard,
      message: richCard ? 'Radar ghi nhận ' + richCard.totalVerified +
        ' cảnh báo đã xác minh trong 30 ngày qua. Mức lãi bên dưới lấy từ các sản phẩm đang có trong danh mục.'
        : 'Chưa tải được dữ liệu Radar. Bạn có thể mở Radar để thử lại.',
      extractedSlots: { domain: 'SCAM' }, cta: { label: 'Mở Radar cảnh báo', href: '/radar?tab=alerts' },
    }
  }

  private async profileSnapshot(input: CopilotInput, trace: CopilotToolTraceItem[]): Promise<Guidance> {
    const profile = await this.profile(input, trace)
    const cta = { label: 'Mở Hồ sơ tài chính', href: '/profile' }
    if (!profile || profileFields.every(key => profile.values[key] == null)) {
      return { intent: 'PROFILE_HEALTH_NAV', message: 'Bạn có thể mở Hồ sơ để thêm thu nhập, chi phí, khoản trả nợ và quỹ dự phòng.', cta }
    }
    const { monthlyIncomeVnd, monthlyExpenseVnd, existingDebtPaymentVnd } = profile.values
    const health = calculateFinancialHealth(profile.values)
    const monthlySurplusVnd = monthlyIncomeVnd != null && monthlyExpenseVnd != null && existingDebtPaymentVnd != null
      ? new Precise(monthlyIncomeVnd).minus(monthlyExpenseVnd).minus(existingDebtPaymentVnd).toFixed(2) : null
    return {
      intent: 'PROFILE_HEALTH_NAV', cta, extractedSlots: { domain: 'PROFILE' },
      message: health.score == null ? 'Đã tính các chỉ số có đủ số liệu. Bạn có thể bổ sung thông tin trong Hồ sơ.'
        : 'Điểm sức khỏe tài chính dựa trên thu nhập, chi phí, khoản trả nợ và quỹ dự phòng.',
      richCard: { kind: 'PROFILE_SNAPSHOT', score: health.score, dtiPct: health.dtiPct, emergencyMonths: health.emergencyMonths,
        maxSafeEmiVnd: health.maxSafeEmiVnd, safeEmiVnd: health.safeEmiVnd, monthlySurplusVnd, summary: profile.summary, openProfileHref: cta.href },
    }
  }
}
