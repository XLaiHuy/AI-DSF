import { BadRequestException, Injectable, Optional, Logger, InternalServerErrorException, NotFoundException, ServiceUnavailableException, UnprocessableEntityException } from '@nestjs/common'
import { Prisma, type FinancialProduct } from '@prisma/client'
import { randomUUID } from 'node:crypto'
import {
  AI_TASK_SCHEMAS, DataProvenance, InterestBasis, InvestmentCategory, LoanCategory, LoanFormulaVerificationStatus, LoanUseCase, RateType,
  SurveyRefinanceHandoffSchema, SurveyRefinanceTermsSchema, SurveySessionDetailResponseSchema, handoffRoutes,
  type LifeGoalPlanRequest, type ManualCompareRequest, type ManualCompareResponse, type SessionContext,
  type SurveyInvestRequest, type SurveyInvestResponse, type SurveyLoanRequest, type SurveyLoanResponse, type SurveySessionDetailResponse,
  type SurveyRefinanceContract, type SurveyRefinanceHandoff, type SurveyRefinanceRequest, type SurveyRefinanceResponse,
} from '@fincopilot/shared-types'
import { amortizeLoan, assessDti, compoundDca, effectiveLoanApr, effectiveLoanEarFromApr, openFundScenarioBands, planTwoStageLifeGoal, simulateEarlySettlement, simulateRefinanceBreakEven,
  verifyInvestmentCalculation, verifyLoanCalculation, vietnamCalendarDate, type VerificationReceipt, type ScheduleRow } from '@fincopilot/financial-math'
import { z } from 'zod'
import { maskPii } from '../../common/pii-masker'
import { PrismaService } from '../../common/prisma.service'
import { homeMarketCacheKey } from '../../common/public-cache-keys'
import { RedisService } from '../../common/redis.service'
import { AiGatewayService } from '../ai-gateway/ai-gateway.service'
import { normalizeVietnamese } from '../forensic/data/trusted-institutions'
import { manualContractHandoff, storedContractSchema } from '../forensic/contract-xray.engine'
import { activeCatalogRates, catalogEarlySettlementFeeTiers, classifyProductFreshness, compareCatalogQuality, redemptionFeeTiers, syncProductCatalog } from './product-catalog'
import { PortfolioService, reconcilePortfolioDebt } from '../profile-auth/portfolio.service'
import { isGroundedSurveyExplanation } from './survey-grounding'

const D = Prisma.Decimal
const sessionIdSchema = z.guid()
const investmentCategories = InvestmentCategory.options
const loanMethods = ['REDUCING_BALANCE', 'DECLINING_PRINCIPAL', 'FLAT_RATE'] as const
const refinanceMethods = ['REDUCING_BALANCE', 'DECLINING_PRINCIPAL'] as const
const compatibleCatalogUseCases: Partial<Record<LoanUseCase, readonly LoanUseCase[]>> = {
  EDUCATION_STUDY: ['EDUCATION_STUDY', 'UNSECURED_SALARY', 'CONSUMER_FLAT_INSTALLMENT'],
  MEDICAL_FAMILY: ['MEDICAL_FAMILY', 'UNSECURED_SALARY', 'CONSUMER_FLAT_INSTALLMENT'],
  PERSONAL_EVENT: ['PERSONAL_EVENT', 'UNSECURED_SALARY', 'CONSUMER_FLAT_INSTALLMENT'],
  HOME_RENOVATION: ['HOME_RENOVATION', 'HOME_MORTGAGE'],
  LAND_PURCHASE: ['LAND_PURCHASE', 'HOME_MORTGAGE'],
}
const storedRate = z.string().max(64).regex(/^\d+(?:\.\d+)?$/)
const stressRecipeSchema = z.strictObject({
  annualRatePct: storedRate,
  laterRate: z.strictObject({ afterMonths: z.number().int().min(1).max(600), annualRatePct: storedRate }).optional(),
  interestBasis: InterestBasis.optional(),
  disbursementDate: z.iso.date().optional(),
  firstPaymentDate: z.iso.date().optional(),
  gracePeriodMonths: z.number().int().min(0).max(599).optional(),
})
const storedLoanSchema = z.strictObject({ result: z.unknown(), stressRecipes: z.array(stressRecipeSchema), baseRecipes: z.array(stressRecipeSchema).optional() })
const blockedTerms = ['app vay', 'vay nong', 'tin dung den', 'tindungden', 'ponzi', 'lua dao', 'bao loi']
const fallbackExplanation = {
  summary: 'Kết quả được tính từ dòng tiền của từng phương án.',
  tradeoffs: ['Khoản trả tháng thấp có thể đi kèm tổng chi phí cao hơn.', 'Kiểm tra phí và điều kiện thay đổi lãi suất trước khi ký.'],
}

function owner(session: SessionContext) {
  return session.kind === 'guest' ? { guestSessionId: session.guestSessionId } : { userId: session.userId }
}

function invalid(message: string): never {
  throw new BadRequestException({ errorCode: 'ERR_VALIDATION_FAILED', message })
}

function validateRate(rate: Prisma.Decimal) {
  if (rate.lt(0) || rate.gt(200)) invalid('Lãi suất hằng năm sau điều chỉnh phải từ 0% đến 200%.')
  return rate
}

function validateFirstPaymentDate(disbursementDate: string, firstPaymentDate?: string) {
  if (!firstPaymentDate) return
  const diffDays = Math.round((new Date(`${firstPaymentDate}T00:00:00.000Z`).getTime() - new Date(`${disbursementDate}T00:00:00.000Z`).getTime()) / 86400000)
  if (!Number.isFinite(diffDays) || diffDays < 1 || diffDays > 366) {
    invalid('Ngày trả kỳ đầu phải sau ngày giải ngân từ 1 đến 366 ngày.')
  }
}

function disbursement(principal: Prisma.Decimal, fee: Prisma.Decimal) {
  if (fee.gte(principal)) invalid('Phí trả trước phải nhỏ hơn số tiền vay.')
  const net = principal.sub(fee).toDecimalPlaces(0)
  if (!net.gt(0)) invalid('Số tiền thực nhận phải lớn hơn 0 đồng.')
  return net
}

function catalogFloatingRate(product: FinancialProduct) {
  if (product.referenceRatePct != null && product.floatingMargin != null) return product.referenceRatePct.add(product.floatingMargin)
  if (product.rateType === 'PROMO_THEN_FLOATING') return product.nominalRateMax.gt(product.nominalRateMin) ? product.nominalRateMax : null
  return D.max(product.referenceRatePct ?? product.nominalRateMax, product.nominalRateMax)
}

function offerSettlementTiers(product: FinancialProduct, termMonths: number) {
  const tiers = catalogEarlySettlementFeeTiers.safeParse(product.earlySettlementFeeTiers).data
  if (!tiers || Array.isArray(tiers)) return tiers
  if (termMonths <= 12) return undefined
  return termMonths <= 60 ? tiers.mediumTerm : tiers.longTerm
}

function catalogFees(principal: Prisma.Decimal, product: FinancialProduct) {
  const rateBasedVnd = principal.mul(new D(product.upfrontFeeRate ?? 0).add(product.insuranceFeeRate ?? 0)).div(100).toDecimalPlaces(0)
  const fixed = new D(product.upfrontFeeVnd ?? 0).add(product.appraisalFeeVnd ?? 0)
    .add(product.registrationFeeVnd ?? 0).add(product.otherUpfrontFeeVnd ?? 0).toDecimalPlaces(0)
  return {
    rateBasedVnd, fixed,
    insuranceVnd: principal.mul(product.insuranceFeeRate ?? 0).div(100).toDecimalPlaces(0),
    appraisalVnd: new D(product.appraisalFeeVnd ?? 0).toDecimalPlaces(0),
    registrationVnd: new D(product.registrationFeeVnd ?? 0).toDecimalPlaces(0),
    otherVnd: new D(product.otherUpfrontFeeVnd ?? 0).toDecimalPlaces(0),
    total: rateBasedVnd.add(fixed).toDecimalPlaces(0),
  }
}

function offerSource(product: FinancialProduct & { institution: { name: string } }) {
  const dataProvenance = DataProvenance.parse(product.dataProvenance)
  return {
    productId: product.id, institutionName: product.institution.name, productName: product.productName,
    dataProvenance, sourceUrl: product.sourceUrl, effectiveDate: product.effectiveDate.toISOString().slice(0, 10),
    freshnessTier: classifyProductFreshness(product.effectiveDate),
    rateValidUntil: product.rateValidUntil?.toISOString().slice(0, 10) ?? null,
    rateType: RateType.parse(product.rateType),
    interestBasis: InterestBasis.parse(product.interestBasis ?? 'MONTHLY_12'),
    referenceRateName: product.referenceRateName ?? null,
    referenceRatePct: product.referenceRatePct?.toFixed() ?? null,
    floatingMarginPct: product.floatingMargin?.toFixed() ?? null,
    sourceLabel: dataProvenance === 'CATALOG_VERIFIED' ? 'Danh mục đã xác minh' : 'Tham khảo từ nguồn công bố',
  }
}

function requireVerification(result: VerificationReceipt) {
  if (!result.verified) throw new InternalServerErrorException('Không thể xác nhận phép tính tài chính.')
  return result
}

function checkedLoan(principal: Prisma.Decimal, net: Prisma.Decimal, schedule: readonly ScheduleRow[]) {
  const apr = effectiveLoanApr(net, schedule)
  const isActual365 = schedule.length > 0 && schedule.every((row) => row.paymentDate != null && row.interestDays != null)
  const ear = isActual365 ? apr : effectiveLoanEarFromApr(apr)
  return { effectiveAprPct: apr, verificationReceipt: requireVerification(verifyLoanCalculation(
    principal, net, schedule, apr, ear,
  )) }
}

function dtiAssessment(input: SurveyLoanRequest['dtiOverride'], payment: string) {
  if (!input) return null
  const dti = assessDti(input.monthlyIncomeVnd, input.monthlyExpenseVnd, input.existingDebtPaymentVnd, payment)
  return {
    bestOfferDtiPct: dti.dtiPct, riskBand: dti.riskBand, disposableCashflowVnd: dti.disposableVnd,
    disclaimer: 'Kết quả ước tính không thay thế đánh giá tín dụng của tổ chức cho vay.',
  }
}

const loanCategoryLabels: Record<z.infer<typeof LoanCategory>, string> = {
  UNSECURED_LOAN: 'Vay tín chấp',
  SECURED_LOAN: 'Vay có tài sản bảo đảm',
}

function formatVndSpaced(value: Prisma.Decimal | string) {
  return new D(value).toFixed(0).replace(/\B(?=(\d{3})+(?!\d))/g, ' ') + ' đ'
}

function formatVndInExplanation(text: string) {
  return text.replace(/(?<![\d.,])(\d{1,3}(?:[.,\s]\d{3})+|\d+)(?=\s*(?:VND|VNĐ|đồng|đ|₫)(?!\p{L}))/giu,
    (_, raw: string) => {
      const digits = raw.replace(/\D/gu, '')
      return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
    })
}

function formatSurveyExplanation(explanation: SurveyLoanResponse['aiExplanation']) {
  if (!explanation) return explanation
  return {
    ...explanation,
    summary: formatVndInExplanation(explanation.summary),
    tradeoffs: explanation.tradeoffs.map(formatVndInExplanation),
    warnings: explanation.warnings?.map(formatVndInExplanation),
  }
}

function highestScheduledPayment(schedule: readonly { paymentVnd: string }[]) {
  return D.max(...schedule.map(({ paymentVnd }) => paymentVnd)).toFixed(0)
}

@Injectable()
export class SurveyCalcService {
  private readonly logger = new Logger(SurveyCalcService.name)

  constructor(private readonly prisma: PrismaService, private readonly ai: AiGatewayService,
    @Optional() private readonly redis?: RedisService, @Optional() private readonly portfolio?: PortfolioService) {}

  async syncTrustedProducts() {
    try {
      return await syncProductCatalog(this.prisma)
    } finally {
      await this.redis?.invalidateVersionedJson(homeMarketCacheKey)
    }
  }

  private async catalog(selection: Pick<Prisma.FinancialProductWhereInput, 'productCategory' | 'loanUseCase'>, input: {
    enableWebFallback?: boolean; bankOnly?: boolean; institutionCodes?: readonly string[]; excludedInstitutionCodes?: readonly string[]
    termMonths: number; amount: Prisma.Decimal
  }, calcMethod: Prisma.StringFilter) {
    const purpose = LoanUseCase.safeParse(selection.loanUseCase).data
    const compatible = purpose && compatibleCatalogUseCases[purpose]
    const base = {
      ...activeCatalogRates(), ...selection, ...(compatible && { loanUseCase: { in: [...compatible] } }), calcMethod,
      institution: { trustStatus: 'LICENSED', ...(input.bankOnly ? { licenseIssuer: 'NHNN', institutionType: 'BANK' } : {}),
        ...(input.institutionCodes?.length || input.excludedInstitutionCodes?.length ? { code: {
          ...(input.institutionCodes?.length ? { in: [...input.institutionCodes] } : {}),
          ...(input.excludedInstitutionCodes?.length ? { notIn: [...input.excludedInstitutionCodes] } : {}),
        } } : {}) },
      dataProvenance: { in: input.enableWebFallback === false ? ['CATALOG_VERIFIED'] : [...DataProvenance.options] },
    } satisfies Prisma.FinancialProductWhereInput
    try {
      const products = await this.prisma.financialProduct.findMany({
        where: { ...base, minAmountVnd: { lte: input.amount }, maxAmountVnd: { gte: input.amount },
          minTermMonths: { lte: input.termMonths }, maxTermMonths: { gte: input.termMonths } },
        include: { institution: { select: { name: true } } }, orderBy: [{ nominalRateMin: 'asc' }, { id: 'asc' }],
      })
      if (products.length) return { products, catalogStatus: 'AVAILABLE' as const }
      const active = await this.prisma.financialProduct.count({ where: base })
      return { products, catalogStatus: active ? 'NO_MATCH' as const : 'EMPTY_CATALOG' as const }
    } catch {
      this.logger.warn({ event: 'survey_catalog_unavailable' })
      return { products: [], catalogStatus: 'CATALOG_UNAVAILABLE' as const }
    }
  }

  private async checkTrust(name?: string) {
    if (!name?.trim()) return
    const normalized = normalizeVietnamese(name)
    const block = () => { throw new UnprocessableEntityException({
      errorCode: 'ERR_TRUST_FILTER_BLOCKED',
      message: 'Tên tổ chức chưa được xác minh. Hãy chuyển sang Giám định để kiểm tra.',
      details: { claimedEntity: name, redirect: handoffRoutes.trustFilterToForensic({ claimedEntity: name }) },
    }) }
    if (blockedTerms.some((term) => normalized.includes(term))) block()
    let institutions
    try {
      institutions = await this.prisma.financialInstitution.findMany({
        where: { trustStatus: 'LICENSED' }, select: { name: true, code: true },
      })
    } catch {
      throw new ServiceUnavailableException({ errorCode: 'ERR_SERVICE_UNAVAILABLE', message: 'Chưa kết nối được danh mục để xác minh tổ chức.' })
    }
    const aliases: Record<string, string[]> = {
      VCB: ['ngan hang tmcp ngoai thuong viet nam'], BIDV: ['ngan hang tmcp dau tu va phat trien viet nam'],
      MBB: ['mb', 'ngan hang tmcp quan doi'], ACB: ['ngan hang tmcp a chau'],
      CTG: ['ngan hang tmcp cong thuong viet nam'], AGR: ['ngan hang nong nghiep va phat trien nong thon viet nam'],
    }
    const matched = institutions.find(({ name: registeredName, code }) =>
      [normalizeVietnamese(registeredName), normalizeVietnamese(code), ...(aliases[code] ?? [])].includes(normalized),
    )
    if (!matched) block()
    return matched
  }

  private async noMatchDiagnostics(
    input: SurveyLoanRequest,
    principal: Prisma.Decimal,
    calcMethod: Prisma.StringFilter,
    options: { verifiedBanksOnly?: boolean; institutionCodes?: readonly string[]; excludedInstitutionCodes?: readonly string[] },
  ) {
    if (!this.prisma.financialProduct?.aggregate) return {}
    const purpose = LoanUseCase.safeParse(input.loanUseCase).data
    const compatible = purpose && compatibleCatalogUseCases[purpose]
    const institution = {
      trustStatus: 'LICENSED' as const,
      ...(options.verifiedBanksOnly ? { licenseIssuer: 'NHNN', institutionType: 'BANK' } : {}),
      ...(options.institutionCodes?.length || options.excludedInstitutionCodes?.length ? {
        code: {
          ...(options.institutionCodes?.length ? { in: [...options.institutionCodes] } : {}),
          ...(options.excludedInstitutionCodes?.length ? { notIn: [...options.excludedInstitutionCodes] } : {}),
        },
      } : {}),
    }
    const common = {
      ...activeCatalogRates(), calcMethod, institution,
      dataProvenance: { in: input.enableWebFallback === false ? ['CATALOG_VERIFIED'] : [...DataProvenance.options] },
    } satisfies Prisma.FinancialProductWhereInput
    const altCategory = input.productCategory === 'UNSECURED_LOAN' ? 'SECURED_LOAN' : 'UNSECURED_LOAN'
    const [currentAgg, altAgg] = await Promise.all([
      this.prisma.financialProduct.aggregate({
        where: { ...common, productCategory: input.productCategory, ...(compatible && { loanUseCase: { in: [...compatible] } }) },
        _min: { minAmountVnd: true, minTermMonths: true },
        _max: { maxAmountVnd: true, maxTermMonths: true },
      }).catch(() => null),
      this.prisma.financialProduct.aggregate({
        where: {
          ...common, productCategory: altCategory,
          minAmountVnd: { lte: principal }, maxAmountVnd: { gte: principal },
          minTermMonths: { lte: input.termMonths }, maxTermMonths: { gte: input.termMonths },
        },
        _count: { _all: true },
        _min: { minAmountVnd: true, minTermMonths: true },
        _max: { maxAmountVnd: true, maxTermMonths: true },
      }).catch(() => null),
    ])

    let noMatchReason: string | undefined
    const label = loanCategoryLabels[input.productCategory]
    const minAmt = currentAgg?._min.minAmountVnd
    const maxAmt = currentAgg?._max.maxAmountVnd
    const minTerm = currentAgg?._min.minTermMonths
    const maxTerm = currentAgg?._max.maxTermMonths
    if (minAmt != null && maxAmt != null && minTerm != null && maxTerm != null) {
      if (principal.gt(maxAmt)) {
        noMatchReason = `Các gói ${label} trong danh mục hiện hỗ trợ tối đa ${formatVndSpaced(maxAmt)} (kỳ hạn ${minTerm}–${maxTerm} tháng). Khoản vay ${formatVndSpaced(principal)} vượt hạn mức ${label.toLowerCase()}.`
      } else if (principal.lt(minAmt)) {
        noMatchReason = `Các gói ${label} trong danh mục áp dụng từ ${formatVndSpaced(minAmt)} (kỳ hạn ${minTerm}–${maxTerm} tháng).`
      } else if (input.termMonths > maxTerm || input.termMonths < minTerm) {
        noMatchReason = `Các gói ${label} trong danh mục hỗ trợ kỳ hạn ${minTerm}–${maxTerm} tháng (khoản vay ${formatVndSpaced(minAmt)}–${formatVndSpaced(maxAmt)}).`
      } else {
        noMatchReason = `Chưa có gói ${label.toLowerCase()} khớp đồng thời số tiền ${formatVndSpaced(principal)} và kỳ hạn ${input.termMonths} tháng.`
      }
    }

    const matchingCount = altAgg?._count._all ?? 0
    const alternativeCategory = matchingCount > 0 && altAgg?._min.minAmountVnd != null && altAgg?._max.maxAmountVnd != null &&
      altAgg._min.minTermMonths != null && altAgg._max.maxTermMonths != null ? {
      productCategory: altCategory as z.infer<typeof LoanCategory>,
      matchingCount,
      minAmountVnd: altAgg._min.minAmountVnd.toFixed(0),
      maxAmountVnd: altAgg._max.maxAmountVnd.toFixed(0),
      minTermMonths: altAgg._min.minTermMonths,
      maxTermMonths: altAgg._max.maxTermMonths,
    } : undefined
    return { noMatchReason, alternativeCategory }
  }

  private async profile(session: SessionContext) {
    try {
      const profile = await this.prisma.financialProfile.findUnique({ where: owner(session) })
      if (!profile || session.kind !== 'user' || !this.portfolio) return profile
      const debt = await this.portfolio.trackedDebt(session.userId, profile)
      return debt.trackedLoanCount ? { ...profile, existingDebtPaymentVnd: new Prisma.Decimal(debt.totalMonthlyDebtVnd) } : profile
    } catch {
      this.logger.warn({ event: 'survey_profile_unavailable' })
      return null
    }
  }

  private async sourceLinks(input: SurveyLoanRequest, session: SessionContext) {
    const { sourceArticleId, sourceAuditId } = input
    if (sourceArticleId && !await this.prisma.marketArticle.findFirst({
      where: { id: sourceArticleId, feedStatus: 'ACTIVE' }, select: { id: true },
    })) invalid('Bài viết nguồn không khả dụng.')
    if (sourceAuditId && !await this.prisma.forensicAudit.findFirst({
      where: { id: sourceAuditId, ...owner(session) }, select: { id: true },
    })) invalid('Kết quả giám định nguồn không khả dụng trong phiên này.')
    return { sourceArticleId, sourceAuditId }
  }

  private async saveSession(
    session: SessionContext, mode: string, input: object, result: { sessionId: string; aiExplanation?: unknown; meta?: object },
    links: { profileId?: string; sourceArticleId?: string; sourceAuditId?: string } = {},
    dti?: NonNullable<SurveyLoanResponse['dtiAssessment']> | null, shock?: string, storedResult: object = result,
  ) {
    try {
      await this.prisma.calculationSession.create({ data: {
        id: result.sessionId, sessionMode: mode, ...owner(session), ...links,
        inputParamsJson: input as Prisma.InputJsonValue, mathResultsJson: storedResult as Prisma.InputJsonValue,
        dtiRatioPct: dti?.bestOfferDtiPct, dtiRiskBand: dti?.riskBand, rateShockDelta: shock,
        aiExplanationJson: result.aiExplanation ? result.aiExplanation as Prisma.InputJsonValue : undefined,
      } })
      return true
    } catch (error) {
      const code = error instanceof Prisma.PrismaClientKnownRequestError ? error.code : undefined
      this.logger.warn({ event: 'survey_session_save_failed', mode, code })
      return false
    }
  }

  async loan(input: SurveyLoanRequest, session: SessionContext, options: {
    verifiedBanksOnly?: boolean; deterministic?: boolean; persistDtiOverride?: boolean
    institutionCodes?: readonly string[]; excludedInstitutionCodes?: readonly string[]
  } = {}): Promise<SurveyLoanResponse> {
    const checkedInstitution = await this.checkTrust(input.checkEntityName)
    const shock = new D(input.rateShockDeltaPct ?? 0).toDecimalPlaces(3)
    if (shock.abs().gt(200)) invalid('Mức điều chỉnh lãi suất nằm ngoài phạm vi mô phỏng.')
    const principal = new D(input.principalVnd).toDecimalPlaces(0)
    const disbursementDate = input.disbursementDate ?? vietnamCalendarDate()
    const gracePeriodMonths = input.gracePeriodMonths ?? 0
    const firstPaymentDate = input.firstPaymentDate
    if (!principal.gt(0)) invalid('Số tiền vay phải từ 1 đồng.')
    if (gracePeriodMonths >= input.termMonths) invalid('Thời gian ân hạn gốc phải ngắn hơn kỳ hạn vay.')
    validateFirstPaymentDate(disbursementDate, firstPaymentDate)
    const [links, profile, catalog] = await Promise.all([
      this.sourceLinks(input, session), this.profile(session),
      this.catalog({ productCategory: input.productCategory, ...(input.loanUseCase ? { loanUseCase: input.loanUseCase } : {}) },
        { ...input, amount: principal, bankOnly: options.verifiedBanksOnly, institutionCodes: options.institutionCodes,
          excludedInstitutionCodes: options.excludedInstitutionCodes }, { in: [...loanMethods] }),
    ])
    const dtiInput = input.dtiOverride ?? (profile?.monthlyIncomeVnd != null && profile.monthlyExpenseVnd != null && profile.existingDebtPaymentVnd != null
      ? { monthlyIncomeVnd: profile.monthlyIncomeVnd.toString(), monthlyExpenseVnd: profile.monthlyExpenseVnd.toString(),
        existingDebtPaymentVnd: profile.existingDebtPaymentVnd.toString() }
      : undefined)
    const recipes = new Map<string, z.infer<typeof stressRecipeSchema>>()
    const baseRecipes = new Map<string, z.infer<typeof stressRecipeSchema>>()
    let rateOutOfRange = false
    const offers = catalog.products.flatMap((product): SurveyLoanResponse['offers'] => {
      const calcMethod = loanMethods.find((method) => method === product.calcMethod)
      if (!calcMethod) return []
      const source = offerSource(product)
      const floating = catalogFloatingRate(product)
      const initialCatalogRate = source.rateType === 'FLOATING' ? floating ?? product.nominalRateMin : product.nominalRateMin
      const initialRate = initialCatalogRate.add(shock)
      if (initialRate.lt(0) || initialRate.gt(200)) {
        rateOutOfRange = true
        return []
      }
      let rateAssumption = product.rateNote ?? undefined
      let laterRate
      if (source.rateType === 'FLOATING' || source.rateType === 'PROMO_THEN_FLOATING') {
        const promo = product.promoMonths
        if (source.rateType === 'PROMO_THEN_FLOATING' && (!promo || (promo < input.termMonths && !floating))) return []
        if (source.rateType === 'PROMO_THEN_FLOATING' && promo && promo < input.termMonths && floating) {
          const rate = floating.add(shock)
          if (rate.lt(0) || rate.gt(200)) {
            rateOutOfRange = true
            return []
          }
          laterRate = { afterMonths: promo, annualRatePct: rate }
          rateAssumption = [rateAssumption, 'Mức lãi áp dụng sau ưu đãi tùy hợp đồng.'].filter(Boolean).join(' ')
        } else if (!product.referenceRatePct && source.rateType === 'FLOATING') {
          rateAssumption = [rateAssumption, 'Mô phỏng giữ mức lãi công bố vì danh mục chưa có lãi tham chiếu cho các kỳ tiếp theo.'].filter(Boolean).join(' ')
        }
      }
      const fees = catalogFees(principal, product)
      const upfrontFee = fees.total
      const monthlyFee = new D(product.monthlyFeeVnd ?? 0).toDecimalPlaces(0)
      const net = principal.sub(upfrontFee).toDecimalPlaces(0)
      if (upfrontFee.gte(principal) || !net.gt(0)) return []
      const offerFirstPaymentDate = source.interestBasis === 'ACTUAL_365' ? firstPaymentDate : undefined
      const mathOptions = {
        monthlyFeeVnd: monthlyFee, laterRate, interestBasis: source.interestBasis, disbursementDate,
        ...(offerFirstPaymentDate ? { firstPaymentDate: offerFirstPaymentDate } : {}),
        ...(gracePeriodMonths > 0 ? { gracePeriodMonths } : {}),
      }
      const calculation = amortizeLoan(principal, initialRate, input.termMonths, calcMethod, mathOptions)
      const shockedRate = (rate: Prisma.Decimal) => D.min(200, rate.add(2))
      const recipe = {
        annualRatePct: (laterRate ? initialRate : shockedRate(initialRate)).toFixed(),
        ...(laterRate && { laterRate: { afterMonths: laterRate.afterMonths, annualRatePct: shockedRate(laterRate.annualRatePct).toFixed() } }),
        interestBasis: source.interestBasis, disbursementDate,
        ...(offerFirstPaymentDate ? { firstPaymentDate: offerFirstPaymentDate } : {}),
        ...(gracePeriodMonths > 0 ? { gracePeriodMonths } : {}),
      }
      baseRecipes.set(product.id, { annualRatePct: initialRate.toFixed(),
        ...(laterRate && { laterRate: { afterMonths: laterRate.afterMonths, annualRatePct: laterRate.annualRatePct.toFixed() } }),
        interestBasis: source.interestBasis, disbursementDate,
        ...(offerFirstPaymentDate ? { firstPaymentDate: offerFirstPaymentDate } : {}),
        ...(gracePeriodMonths > 0 ? { gracePeriodMonths } : {}) })
      recipes.set(product.id, recipe)
      const stressSchedule = amortizeLoan(principal, recipe.annualRatePct, input.termMonths, calcMethod, {
        ...mathOptions, laterRate: recipe.laterRate,
      }).schedule
      checkedLoan(principal, net, stressSchedule)
      const stressStart = Math.max(laterRate?.afterMonths ?? 0, gracePeriodMonths)
      const stressPaymentFirstVnd = stressStart > 0
        ? D.max(...stressSchedule.slice(stressStart).map(({ paymentVnd }) => paymentVnd)).toFixed(0)
        : stressSchedule[0].paymentVnd
      const dti = dtiAssessment(dtiInput, highestScheduledPayment(calculation.schedule))
      const fitScore = dti?.bestOfferDtiPct == null ? 50
        : D.max(0, D.min(100, new D(100).sub(dti.bestOfferDtiPct))).toDecimalPlaces(0).toNumber()
      const assumptionParts = [
        rateAssumption,
        source.interestBasis === 'ACTUAL_365'
          ? `Tính lãi theo số ngày thực tế/365 từ ngày ${disbursementDate}${offerFirstPaymentDate ? `, kỳ đầu ngày ${offerFirstPaymentDate}` : ''}.`
          : undefined,
        gracePeriodMonths > 0 ? `Ân hạn gốc ${gracePeriodMonths} tháng đầu (chỉ trả lãi).` : undefined,
      ].filter(Boolean)
      return [{
        ...source, calcMethod,
        rateAssumption: assumptionParts.length ? assumptionParts.join(' ') : undefined,
        upfrontFeeVnd: upfrontFee.toFixed(0),
        feeSummary: {
          rateBasedVnd: fees.rateBasedVnd.toFixed(0), fixedVnd: fees.fixed.toFixed(0), insuranceVnd: fees.insuranceVnd.toFixed(0),
          appraisalVnd: fees.appraisalVnd.toFixed(0), registrationVnd: fees.registrationVnd.toFixed(0), otherVnd: fees.otherVnd.toFixed(0),
          earlySettlementFeePct: new D(product.earlySettlementFeeRate ?? 0).toFixed(),
        },
        monthlyFeeVnd: monthlyFee.toFixed(0),
        loanUseCase: LoanUseCase.safeParse(product.loanUseCase).data ?? null,
        formulaVerificationStatus: LoanFormulaVerificationStatus.safeParse(product.formulaVerificationStatus).data ?? 'ASSUMED_STANDARD',
        earlySettlementFeeTiers: offerSettlementTiers(product, input.termMonths),
        nominalRatePct: initialCatalogRate.toFixed(), stressPaymentFirstVnd, stressSchedule,
        principalNetVnd: net.toFixed(0), monthlyPaymentFirstVnd: calculation.monthlyPaymentVnd,
        ...checkedLoan(principal, net, calculation.schedule), totalPayableVnd: calculation.totalPayableVnd,
        totalInterestAndFeesVnd: new D(calculation.totalPayableVnd).sub(net).toFixed(0),
        trustScore: source.dataProvenance === 'CATALOG_VERIFIED' ? 94 : 78, fitScore,
        dtiPct: dti?.bestOfferDtiPct ?? null, dtiAssessment: dti, schedule: calculation.schedule,
      }]
    })
    if (!offers.length && rateOutOfRange) invalid('Lãi suất hằng năm sau điều chỉnh phải từ 0% đến 200%.')
    const catalogStatus = catalog.catalogStatus === 'AVAILABLE' && !offers.length ? 'NO_MATCH' as const : catalog.catalogStatus
    const noMatchInfo = !offers.length && catalogStatus === 'NO_MATCH'
      ? await this.noMatchDiagnostics(input, principal, { in: [...loanMethods] }, options)
      : {}
    const cost = (offer: (typeof offers)[number]) => {
      if (input.priority === 'LOWEST_APR') {
        return offer.interestBasis === 'ACTUAL_365' ? offer.effectiveAprPct : effectiveLoanEarFromApr(offer.effectiveAprPct)
      }
      return input.priority === 'LOWEST_MONTHLY_PAYMENT' ? offer.monthlyPaymentFirstVnd : offer.totalInterestAndFeesVnd
    }
    offers.sort((a, b) => compareCatalogQuality(a, b) || new D(cost(a)).cmp(cost(b)) || (b.fitScore ?? 0) - (a.fitScore ?? 0))
    let aiExplanation: SurveyLoanResponse['aiExplanation'] = offers.length ? fallbackExplanation : null
    let degradedMode = false
    if (offers.length && !options.deterministic) {
      try {
        const computed = { ...input, offers: offers.slice(0, 5).map(
          ({ institutionName, productName, principalNetVnd, monthlyPaymentFirstVnd, totalInterestAndFeesVnd, totalPayableVnd, effectiveAprPct, rateType }) =>
            ({ label: `${institutionName} · ${productName}`, principalNetVnd, monthlyPaymentFirstVnd, totalInterestAndFeesVnd,
              totalPayableVnd, effectiveAprPct: new D(effectiveAprPct).toFixed(2), rateType })) }
        const proposed = await this.ai.generateStructured('SURVEY_EXPLAIN', AI_TASK_SCHEMAS.SURVEY_EXPLAIN, {
          instruction: 'Giải thích bằng tiếng Việt sự đánh đổi giữa khoản trả tháng và tổng chi phí. Chỉ dùng đúng các số trong offers; giữ tiền ở dạng số nguyên VND, không đổi sang đơn vị triệu/tỷ và không tự tính lại. Khi nêu APR, bắt buộc dùng đúng 2 chữ số thập phân, ví dụ 12.90%. Không sửa số liệu, nhắc thông tin định danh hay khuyên chọn một gói.',
          termMonths: computed.termMonths, offers: computed.offers,
        })
        if (!isGroundedSurveyExplanation(proposed, [computed])) throw new Error('Unverified survey narrative')
        aiExplanation = formatSurveyExplanation(proposed)
      } catch {
        degradedMode = true
      }
    }
    const dti = offers[0]?.dtiAssessment ?? null
    const result = {
      sessionId: randomUUID(), offers, dtiAssessment: dti, aiExplanation,
      trustFilterSummary: { totalLicensedFound: offers.length, blockedEntities: [] },
    }
    const meta = { degradedMode, catalogStatus, savedToHistory: true,
      ...(checkedInstitution && { checkedInstitution }),
      ...(noMatchInfo.noMatchReason && { noMatchReason: noMatchInfo.noMatchReason }),
      ...(noMatchInfo.alternativeCategory && { alternativeCategory: noMatchInfo.alternativeCategory }),
      ...(input.loanUseCase && compatibleCatalogUseCases[input.loanUseCase] && { catalogMatchNote:
        'Kết quả có thể gồm gói vay tương đương để tham khảo. Hãy xác nhận với bên cho vay xem mục đích của bạn có được chấp nhận.' }),
      ...(degradedMode ? { errorCode: 'ERR_AI_DEGRADED_FALLBACK' as const } : {}) }
    const savedInput = { ...(options.persistDtiOverride === false ? { ...input, dtiOverride: undefined } : input), disbursementDate,
      ...(input.customPurposeNote && { customPurposeNote: maskPii(input.customPurposeNote, true) }) }
    const savedToHistory = await this.saveSession(session, 'LOAN_SURVEY', savedInput, { ...result, meta },
      { ...links, profileId: profile?.id }, dti, shock.toString(), {
        result: { ...result, meta, offers: offers.map(({ stressSchedule: _schedule, ...offer }) => ({ ...offer, schedule: [] })) },
        baseRecipes: offers.map(offer => baseRecipes.get(offer.productId)),
        stressRecipes: offers.map((offer) => recipes.get(offer.productId)),
      })
    return { ...result, meta: { ...meta, savedToHistory } }
  }

  async goalPlan(input: LifeGoalPlanRequest, session: SessionContext) {
    if (!input.borrow) return planTwoStageLifeGoal({ ...input, borrow: undefined })
    const [profile, loans] = await Promise.all([
      this.prisma.financialProfile.findUnique({ where: owner(session) }),
      session.kind === 'user' && this.portfolio ? this.portfolio.getLoans(session.userId) : [],
    ])
    const existingOther = reconcilePortfolioDebt(loans, profile).otherMonthlyDebtVnd
    return planTwoStageLifeGoal({ ...input, borrow: {
      ...input.borrow,
      monthlyIncomeVnd: input.borrow.monthlyIncomeVnd ?? profile?.monthlyIncomeVnd?.toFixed(),
      monthlyExpenseVnd: input.borrow.monthlyExpenseVnd ?? profile?.monthlyExpenseVnd?.toFixed(),
      otherMonthlyDebtVnd: input.borrow.otherMonthlyDebtVnd ?? existingOther,
      existingLoans: loans,
    } })
  }

  async investment(input: SurveyInvestRequest, session: SessionContext): Promise<SurveyInvestResponse> {
    await this.checkTrust(input.checkEntityName)
    const initial = new D(input.initialVnd)
    const monthly = new D(input.monthlyContributionVnd)
    const [profile, catalog] = await Promise.all([
      this.profile(session),
      this.catalog({ productCategory: input.productCategory ?? { in: investmentCategories } }, {
        ...input, amount: initial.isZero() ? monthly : initial,
      }, { equals: 'COMPOUND_DCA' }),
    ])
    const offers = catalog.products.map((product) => {
      const source = offerSource(product)
      const productCategory = InvestmentCategory.parse(product.productCategory)
      const annualReturnPct = product.nominalRateMin.toString()
      const tiers = redemptionFeeTiers.safeParse(product.redemptionFeeTiers)
      const tax = product.investmentTaxPct ?? 0
      const options = { effectiveAnnualYield: source.rateType === 'VARIABLE_NAV',
        taxFreeAfterMonths: product.investmentTaxFreeAfterMonths ?? undefined, redemptionFeeTiers: tiers.data }
      const bandsAt = (month: number) => productCategory === 'OPEN_FUND'
        ? openFundScenarioBands(initial, monthly, month, annualReturnPct, '0', tax, options)
        : undefined
      const project = (month: number) => {
        const bands = bandsAt(month)
        const base = bands?.base ?? { annualReturnPct, ...compoundDca(initial, monthly, month, annualReturnPct, '0', tax, options) }
        return { base, bands }
      }
      const { base: scenario, bands: scenarios } = project(input.termMonths)
      const verificationReceipt = requireVerification(verifyInvestmentCalculation(scenario))
      if (scenarios) {
        requireVerification(verifyInvestmentCalculation(scenarios.conservative))
        requireVerification(verifyInvestmentCalculation(scenarios.optimistic))
      }
      const step = Math.max(1, Math.ceil(input.termMonths / 24))
      const months = Array.from({ length: Math.ceil(input.termMonths / step) }, (_, index) => index * step)
      const projection = [...months, input.termMonths].map((month) => {
        if (month === 0) return { month, contributedVnd: initial.toFixed(0), baseVnd: initial.toFixed(0),
          ...(scenarios ? { conservativeVnd: initial.toFixed(0), optimisticVnd: initial.toFixed(0) } : {}) }
        const { base, bands } = month === input.termMonths ? { base: scenario, bands: scenarios } : project(month)
        return { month, contributedVnd: base.totalContributedVnd, baseVnd: base.netValueVnd,
          ...(bands ? { conservativeVnd: bands.conservative.netValueVnd, optimisticVnd: bands.optimistic.netValueVnd } : {}) }
      })
      return {
        ...source, productCategory,
        rateNote: product.rateNote ?? undefined,
        scenario, scenarios, projection, verificationReceipt,
      }
    }).sort(compareCatalogQuality)
    const result = { sessionId: randomUUID(), offers, meta: { catalogStatus: catalog.catalogStatus, savedToHistory: true } }
    const savedToHistory = await this.saveSession(session, 'INVESTMENT_SURVEY', input, result, { profileId: profile?.id })
    return { ...result, meta: { catalogStatus: catalog.catalogStatus, savedToHistory } }
  }

  async manualCompare(input: ManualCompareRequest, session: SessionContext): Promise<ManualCompareResponse> {
    const offers = input.offers.map((item) => {
      const principal = new D(item.principalVnd).toDecimalPlaces(0)
      const fee = new D(item.upfrontFeeVnd ?? 0).toDecimalPlaces(0)
      const net = disbursement(principal, fee)
      const { termMonths, promoMonths, floatingRatePct, earlySettlementMonth, earlySettlementFeePct, interestBasis = 'MONTHLY_12', disbursementDate, firstPaymentDate, gracePeriodMonths = 0 } = item
      if ((promoMonths === undefined) !== (floatingRatePct === undefined) || (promoMonths != null && promoMonths >= termMonths)) {
        invalid('Nhập cả lãi suất thả nổi và thời gian ưu đãi ngắn hơn kỳ hạn vay.')
      }
      if (gracePeriodMonths >= termMonths) invalid('Thời gian ân hạn gốc phải ngắn hơn kỳ hạn vay.')
      if (firstPaymentDate) {
        if (interestBasis !== 'ACTUAL_365' || !disbursementDate) {
          invalid('Ngày trả kỳ đầu tùy chỉnh chỉ áp dụng khi tính theo ngày thực tế/365 và có ngày giải ngân.')
        }
        validateFirstPaymentDate(disbursementDate, firstPaymentDate)
      }
      if ((earlySettlementMonth != null && earlySettlementMonth > termMonths) ||
        (earlySettlementFeePct != null && (earlySettlementMonth == null || new D(earlySettlementFeePct).gt(100)))) {
        invalid('Tháng tất toán phải nằm trong kỳ hạn vay và phí tất toán phải từ 0% đến 100%.')
      }
      const calcMethod = item.calcMethod ?? 'REDUCING_BALANCE'
      const monthlyFeeVnd = new D(item.monthlyFeeVnd ?? 0).toFixed(0)
      const laterRate = promoMonths != null && floatingRatePct != null
        ? { afterMonths: promoMonths, annualRatePct: validateRate(new D(floatingRatePct)) } : undefined
      const calc = amortizeLoan(principal, validateRate(new D(item.annualRatePct)), termMonths, calcMethod, {
        monthlyFeeVnd, laterRate, interestBasis, disbursementDate,
        ...(firstPaymentDate ? { firstPaymentDate } : {}),
        ...(gracePeriodMonths > 0 ? { gracePeriodMonths } : {}),
      })
      return {
        label: item.label, monthlyPaymentVnd: calc.monthlyPaymentVnd, totalInterestVnd: calc.totalInterestVnd,
        totalPayableVnd: calc.totalPayableVnd, ...checkedLoan(principal, net, calc.schedule),
        principalNetVnd: net.toFixed(0), upfrontFeeVnd: fee.toFixed(0),
        calcMethod, interestBasis, monthlyFeeVnd, schedule: calc.schedule,
        earlySettlement: earlySettlementMonth != null
          ? simulateEarlySettlement(net, calc.schedule, earlySettlementMonth, earlySettlementFeePct ?? '0') : null,
      }
    })
    const profile = await this.profile(session)
    const result = { sessionId: randomUUID(), offers, meta: { savedToHistory: true } }
    const savedToHistory = await this.saveSession(session, 'MANUAL_COMPARE', input, result, { profileId: profile?.id }, undefined, undefined,
      { ...result, offers: offers.map(offer => ({ ...offer, schedule: [] })) })
    return { ...result, meta: { savedToHistory } }
  }

  private async ownedAuditContract(id: string, session: SessionContext) {
    const notFound = () => new NotFoundException('Không tìm thấy báo cáo giám định trong phiên này.')
    if (!sessionIdSchema.safeParse(id).success) throw notFound()
    const row = await this.prisma.forensicAudit.findFirst({
      where: { id, ...owner(session), ...(session.kind === 'guest' ? { userId: null } : {}) },
      select: { claimedEntityName: true, principalNominalVnd: true, quotedRatePct: true, effectiveAprPct: true, extractedClaimsJson: true },
    })
    if (!row) throw notFound()
    return row
  }

  async manualFromAudit(id: string, session: SessionContext) {
    return manualContractHandoff(id, await this.ownedAuditContract(id, session))
  }

  async refinanceFromAudit(id: string, session: SessionContext): Promise<SurveyRefinanceHandoff> {
    const row = await this.ownedAuditContract(id, session)
    const stored = storedContractSchema.safeParse(row.extractedClaimsJson).data
    const { values, missingFields } = manualContractHandoff(id, row)
    const math = stored?.mathBreakdown
    const phase = math?.phaseBreakdown?.length === 1 ? math.phaseBreakdown[0] : undefined
    const quotedRate = row.quotedRatePct?.toFixed() ?? phase?.quotedRateLabel.match(/^(\d+(?:\.\d+)?)%\/tháng$/u)?.[1]
    const referenceApr = math?.effectiveAprPct ?? row.effectiveAprPct?.toFixed() ?? null
    const principal = row.principalNominalVnd?.toFixed(0) ?? (math ? new D(math.principalNominalVnd).toFixed(0) : undefined)
    const flat = values.calcMethod === 'FLAT_RATE' || (quotedRate != null && math?.scheduleType === 'FIXED_FLAT')
    const extracted = stored?.extractedContractTerms
    const promoMonths = extracted?.promoMonths?.value
    const postPromoRate = extracted?.floatingRatePct?.value
    const requiresCurrentTerms = Boolean(promoMonths || postPromoRate || extracted?.uncappedFloatingQuote ||
      (math?.phaseBreakdown?.length ?? 0) > 1)
    const handoff = SurveyRefinanceHandoffSchema.safeParse({
      remainingPrincipalVnd: principal, remainingTermMonths: math?.termMonths ?? undefined,
      currentAnnualRatePct: values.annualRatePct ?? referenceApr ?? undefined,
      currentCalcMethod: flat ? 'FLAT_RATE' : stored?.repaymentMethod === 'DECLINING_EQUAL_PRINCIPAL' ? 'DECLINING_PRINCIPAL' : 'REDUCING_BALANCE',
      currentFlatInterestBaseVnd: flat ? principal : undefined,
      currentInterestBasis: values.interestBasis,
      currentMonthlyFeeVnd: values.monthlyFeeVnd ?? phase?.recurringFeeVnd ?? '0',
      currentLaterRate: promoMonths && postPromoRate != null ? { afterMonths: promoMonths, annualRatePct: postPromoRate } : undefined,
      earlySettlementFeePct: values.earlySettlementFeePct, productCategory: 'UNSECURED_LOAN',
      earlySettlementFeeTiers: values.earlySettlementFeeTiers,
      sourceAuditId: id, claimedEntityName: row.claimedEntityName,
      referenceAprPct: referenceApr, rateIsEstimate: requiresCurrentTerms || values.annualRatePct === undefined || (!flat && !stored?.repaymentMethod),
      ...(requiresCurrentTerms && { requiresCurrentTerms: true }),
      missingFields,
    })
    if (!handoff.success) throw new UnprocessableEntityException('Điều khoản trong báo cáo nằm ngoài phạm vi so sánh.')
    return handoff.data
  }

  async refinance(input: SurveyRefinanceRequest, session: SessionContext): Promise<SurveyRefinanceResponse> {
    const { sourceAuditId, ...overrides } = input
    const source = sourceAuditId ? await this.refinanceFromAudit(sourceAuditId, session) : null
    if (source?.requiresCurrentTerms && [overrides.remainingPrincipalVnd, overrides.remainingTermMonths,
      overrides.currentAnnualRatePct, overrides.earlySettlementFeePct].some(value => value == null)) {
      invalid('Nhập dư nợ, thời hạn còn lại, lãi suất hiện tại và phí tất toán trước khi so sánh.')
    }
    if (source?.earlySettlementFeeTiers && overrides.earlySettlementFeePct == null) {
      invalid('Chọn mức phí trả trước hạn đang áp dụng theo biểu phí của hợp đồng.')
    }
    if (source && (source.earlySettlementFeePct == null || source.missingFields?.includes('earlySettlementFeePct'))
      && !overrides.earlySettlementFeePct?.trim()) {
      invalid('Hợp đồng chưa nêu phí tất toán trước hạn. Nhập mức phí trước khi tính phương án đổi khoản vay (0 nếu miễn phí).')
    }
    const terms = SurveyRefinanceTermsSchema.safeParse({
      ...Object.fromEntries(Object.keys(SurveyRefinanceTermsSchema.shape).map((key) => [key, source?.[key as keyof typeof overrides]])),
      ...(source?.requiresCurrentTerms && { currentLaterRate: undefined }),
      ...overrides,
    })
    if (!terms.success && source) throw new UnprocessableEntityException('Báo cáo chưa có đủ số tiền, kỳ hạn và lãi suất để so sánh.')
    if (!terms.success) invalid('Nhập đủ số tiền còn nợ, thời hạn, lãi suất và phí của hợp đồng.')
    if (new D(terms.data.earlySettlementFeePct).gt(100)) invalid('Phí tất toán phải từ 0% đến 100%.')
    if (terms.data.currentLaterRate && (terms.data.currentLaterRate.afterMonths >= terms.data.remainingTermMonths
      || new D(terms.data.currentLaterRate.annualRatePct).gt(200))) invalid('Kiểm tra lãi suất và thời điểm hết ưu đãi.')
    const flatBase = terms.data.currentCalcMethod === 'FLAT_RATE' ? terms.data.currentFlatInterestBaseVnd : undefined
    if (flatBase && new D(flatBase).lt(terms.data.remainingPrincipalVnd)) invalid('Số tiền vay ban đầu phải bằng hoặc lớn hơn phần gốc còn nợ.')
    const currentContract: SurveyRefinanceContract = {
      ...terms.data, currentFlatInterestBaseVnd: flatBase, sourceAuditId, claimedEntityName: source?.claimedEntityName ?? null,
      referenceAprPct: source?.referenceAprPct ?? null, rateIsEstimate: Boolean(source?.rateIsEstimate && !source.requiresCurrentTerms
        && source.currentAnnualRatePct && new D(source.currentAnnualRatePct).eq(terms.data.currentAnnualRatePct)),
      missingFields: source?.missingFields,
    }
    const term = currentContract.newTermMonths ?? currentContract.remainingTermMonths
    const [profile, { products, catalogStatus }] = await Promise.all([
      this.profile(session), this.catalog({ productCategory: currentContract.productCategory }, {
        termMonths: term, amount: new D(currentContract.remainingPrincipalVnd), bankOnly: true,
      }, { in: [...refinanceMethods] }),
    ])
    const ranked = products.flatMap((product) => {
      const calcMethod = refinanceMethods.find((method) => method === product.calcMethod)
      if (!calcMethod || product.rateType === 'VARIABLE_NAV') return []
      const promo = product.rateType === 'PROMO_THEN_FLOATING' ? product.promoMonths : null
      const floating = catalogFloatingRate(product)
      if (product.rateType === 'PROMO_THEN_FLOATING' && (!promo || (promo < term && !floating))) return []
      const initialRate = product.rateType === 'FLOATING' ? floating ?? product.nominalRateMin : product.nominalRateMin
      const newLaterRate = promo && promo < term && floating ? { afterMonths: promo, annualRatePct: floating.toFixed() } : undefined
      const newAnnualRatePct = initialRate.toFixed()
      const { verificationReceipt, ...result } = simulateRefinanceBreakEven({
        ...currentContract, newAnnualRatePct, newCalcMethod: calcMethod, newLaterRate,
        newInterestBasis: InterestBasis.safeParse(product.interestBasis).data,
        newUpfrontFeeVnd: catalogFees(new D(currentContract.remainingPrincipalVnd), product).total.toFixed(),
        newMonthlyFeeVnd: product.monthlyFeeVnd?.toFixed(),
      }, { verify: true })
      return [{ institutionId: product.institutionId, offer: {
        ...offerSource(product), newAnnualRatePct, calcMethod, newTermMonths: term, newLaterRate, result, rateAssumption: product.rateNote ?? undefined,
        verificationReceipt: requireVerification(verificationReceipt!),
      } }]
    }).sort((a, b) => new D(b.offer.result.netSavingsVnd).cmp(a.offer.result.netSavingsVnd))
    const institutions = new Set<string>()
    const offers = ranked.filter(({ institutionId }) => {
      if (institutions.has(institutionId)) return false
      institutions.add(institutionId)
      return true
    }).slice(0, 3).map(({ offer }) => offer)
    const best = offers[0]?.result
    const messages = {
      WORTH_REFINANCING: 'Phương án đứng đầu có tổng chi phí thấp hơn hợp đồng hiện tại.',
      MARGINAL: 'Phương án đứng đầu chỉ tiết kiệm dưới 1% số tiền còn nợ. Hãy kiểm tra phí trước khi quyết định.',
      KEEP_CURRENT: 'Chưa nên đổi khoản vay. Tổng chi phí sau khi chuyển bằng hoặc cao hơn chi phí giữ hợp đồng.',
    }
    const result = {
      sessionId: randomUUID(), currentContract, offers,
      bestOptionSummary: best ? messages[best.recommendation] : 'Chưa có gói vay phù hợp trong danh mục ngân hàng có giấy phép.',
      meta: { catalogStatus, savedToHistory: true },
    }
    const savedToHistory = await this.saveSession(session, 'REFINANCE_COMPARE', input, result, {
      profileId: profile?.id, sourceAuditId,
    })
    return { ...result, meta: { catalogStatus, savedToHistory } }
  }

  async history(session: SessionContext) {
    const rows = await this.prisma.calculationSession.findMany({
      where: owner(session), orderBy: { createdAt: 'desc' }, take: 20,
      select: { id: true, sessionMode: true, createdAt: true, dtiRatioPct: true, dtiRiskBand: true, rateShockDelta: true },
    })
    return { sessions: rows.map((row) => ({
      ...row, dtiRatioPct: row.dtiRatioPct?.toString() ?? null, rateShockDelta: row.rateShockDelta?.toString() ?? null,
    })) }
  }

  async sessionDetail(session: SessionContext, id: string): Promise<SurveySessionDetailResponse> {
    const notFound = () => new NotFoundException('Không tìm thấy phiên khảo sát.')
    if (!sessionIdSchema.safeParse(id).success) throw notFound()
    const row = await this.prisma.calculationSession.findFirst({ where: { id, ...owner(session) },
      select: { id: true, sessionMode: true, createdAt: true, inputParamsJson: true, mathResultsJson: true } })
    if (!row) throw notFound()
    const compact = row.sessionMode === 'LOAN_SURVEY' ? storedLoanSchema.safeParse(row.mathResultsJson).data : undefined
    const detail = SurveySessionDetailResponseSchema.safeParse({
      id: row.id, sessionMode: row.sessionMode, createdAt: row.createdAt.toISOString(),
      inputParams: row.inputParamsJson, result: compact ? compact.result : row.mathResultsJson,
    })
    if (!detail.success) throw notFound()
    const saved = detail.data
    if (saved.sessionMode === 'LOAN_SURVEY' && compact) {
      if (saved.result.offers.length !== compact.stressRecipes.length) throw notFound()
      saved.result.offers.forEach((offer, index) => {
        const recipe = compact.stressRecipes[index]
        const method = loanMethods.find((candidate) => candidate === offer.calcMethod)
        if (!method) throw notFound()
        if (!offer.schedule.length) {
          const base = compact.baseRecipes?.[index]
          if (!base) throw notFound()
          offer.schedule = amortizeLoan(saved.inputParams.principalVnd, base.annualRatePct, saved.inputParams.termMonths,
            method, { monthlyFeeVnd: offer.monthlyFeeVnd, laterRate: base.laterRate,
              interestBasis: base.interestBasis, disbursementDate: base.disbursementDate ?? saved.inputParams.disbursementDate,
              firstPaymentDate: base.firstPaymentDate ?? (base.interestBasis === 'ACTUAL_365' ? saved.inputParams.firstPaymentDate : undefined),
              gracePeriodMonths: base.gracePeriodMonths ?? saved.inputParams.gracePeriodMonths }).schedule
        }
        offer.stressSchedule = amortizeLoan(saved.inputParams.principalVnd, recipe.annualRatePct,
          saved.inputParams.termMonths, method, { monthlyFeeVnd: offer.monthlyFeeVnd, laterRate: recipe.laterRate,
            interestBasis: recipe.interestBasis, disbursementDate: recipe.disbursementDate ?? saved.inputParams.disbursementDate,
            firstPaymentDate: recipe.firstPaymentDate ?? (recipe.interestBasis === 'ACTUAL_365' ? saved.inputParams.firstPaymentDate : undefined),
            gracePeriodMonths: recipe.gracePeriodMonths ?? saved.inputParams.gracePeriodMonths }).schedule
      })
    }
    if (saved.sessionMode === 'MANUAL_COMPARE') {
      saved.result.offers.forEach((offer, index) => {
        const input = saved.inputParams.offers[index]
        if (!offer.schedule.length && input) {
          offer.schedule = amortizeLoan(input.principalVnd, input.annualRatePct, input.termMonths, offer.calcMethod, {
            monthlyFeeVnd: offer.monthlyFeeVnd,
            laterRate: input.promoMonths != null && input.floatingRatePct != null
              ? { afterMonths: input.promoMonths, annualRatePct: input.floatingRatePct } : undefined,
            interestBasis: input.interestBasis, disbursementDate: input.disbursementDate,
            firstPaymentDate: input.firstPaymentDate, gracePeriodMonths: input.gracePeriodMonths,
          }).schedule
        }
      })
    }
    return saved
  }
}
