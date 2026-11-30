import { z } from 'zod'
import { InterestBasis, LoanCategory } from '../enums'
import { decimalString, nonnegativeDecimal } from './decimal'
import { EarlySettlementFeeTiersSchema, SurveyTermMonthsSchema } from './survey.dto'

const money = z.string().regex(/^\d{1,16}(?:\.\d{1,2})?$/)
const positiveMoney = money.refine(value => /[1-9]/.test(value.split('.')[0]))
const annualRate = z.string().regex(/^(?:\d{1,2}|1\d{2})(?:\.\d{1,4})?$|^200(?:\.0{1,4})?$/)
const percent = z.string().regex(/^\d{1,2}(?:\.\d{1,4})?$|^100(?:\.0{1,4})?$/)
const loanMethods = z.enum(['REDUCING_BALANCE', 'DECLINING_PRINCIPAL', 'FLAT_RATE'])
const loanRateTypes = z.enum(['FIXED', 'FLOATING', 'PROMO_THEN_FLOATING'])
const identity = { id: z.uuid(), createdAt: z.iso.datetime(), updatedAt: z.iso.datetime() }

const loanAccountFields = z.strictObject({
  label: z.string().trim().min(1).max(120),
  institutionName: z.string().trim().min(1).max(160).nullable().optional(),
  loanCategory: LoanCategory,
  remainingPrincipalVnd: positiveMoney,
  remainingTermMonths: SurveyTermMonthsSchema,
  elapsedMonths: z.number().int().min(0).max(600).optional(),
  disbursementDate: z.iso.date().nullable().optional(),
  annualRatePct: annualRate,
  rateType: loanRateTypes,
  promoRemainingMonths: z.number().int().min(0).max(600).nullable().optional(),
  postPromoAnnualRatePct: annualRate.nullable().optional(),
  calcMethod: loanMethods,
  flatInterestBaseVnd: positiveMoney.nullable().optional(),
  interestBasis: InterestBasis,
  monthlyFeeVnd: money.optional(),
  earlySettlementFeePct: percent.optional(),
  earlySettlementFeeTiers: EarlySettlementFeeTiersSchema.nullable().optional(),
  minPrepaymentFeeVnd: money.optional(),
  nextPaymentDay: z.number().int().min(1).max(31).nullable().optional(),
  sourceAuditId: z.uuid().nullable().optional(),
})
export const UserLoanAccountInputSchema = loanAccountFields.refine(input =>
  input.remainingTermMonths + (input.elapsedMonths ?? 0) <= 600 &&
  (input.rateType !== 'PROMO_THEN_FLOATING' || (input.promoRemainingMonths != null && input.postPromoAnnualRatePct != null)),
{ message: 'Kiểm tra tổng thời gian vay và lãi suất sau ưu đãi.' })
export const UserLoanAccountPatchSchema = loanAccountFields.partial()
export const UserLoanAccountSchema = loanAccountFields.extend(identity)
export const UserLoanAccountsSchema = z.strictObject({
  loans: z.array(UserLoanAccountSchema).max(15),
  loanMonthlyDebtVnd: nonnegativeDecimal,
  otherMonthlyDebtVnd: nonnegativeDecimal,
  totalMonthlyDebtVnd: nonnegativeDecimal,
})
export type UserLoanAccountInput = z.infer<typeof UserLoanAccountInputSchema>
export type UserLoanAccount = z.infer<typeof UserLoanAccountSchema>

export const FinancialGoalType = z.enum(['HOME', 'AUTO', 'HOME_RENOVATION', 'BUSINESS', 'EDUCATION', 'EMERGENCY', 'CUSTOM'])
export const UserFinancialGoalInputSchema = z.strictObject({
  title: z.string().trim().min(1).max(120),
  goalType: FinancialGoalType,
  targetAmountVnd: positiveMoney,
  currentSavedVnd: money.optional(),
  monthlyContributionVnd: money.optional(),
  targetMonths: SurveyTermMonthsSchema,
  expectedReturnPct: percent.optional(),
  maxLoanSharePct: percent.nullable().optional(),
})
export const UserFinancialGoalPatchSchema = UserFinancialGoalInputSchema.partial()
export const UserFinancialGoalSchema = UserFinancialGoalInputSchema.extend(identity)
export const UserFinancialGoalsSchema = z.strictObject({ goals: z.array(UserFinancialGoalSchema) })
export type UserFinancialGoalInput = z.infer<typeof UserFinancialGoalInputSchema>
export type UserFinancialGoal = z.infer<typeof UserFinancialGoalSchema>

export const LifeGoalPlanRequestSchema = z.strictObject({
  goalType: FinancialGoalType.exclude(['EDUCATION', 'EMERGENCY']),
  targetAmountVnd: positiveMoney,
  currentSavedVnd: money,
  monthlyContributionVnd: money,
  saveMonths: SurveyTermMonthsSchema,
  expectedReturnPct: percent,
  closingCostPct: percent.optional(),
  annualInflationPct: percent.optional(),
  borrow: z.strictObject({
    annualRatePct: annualRate,
    termMonths: SurveyTermMonthsSchema,
    maxLtvPct: percent.optional(),
    monthlyIncomeVnd: money.optional(),
    monthlyExpenseVnd: money.optional(),
    otherMonthlyDebtVnd: money.optional(),
  }).optional(),
})
export type LifeGoalPlanRequest = z.infer<typeof LifeGoalPlanRequestSchema>

export const LifeGoalPlanResponseSchema = z.strictObject({
  feasible: z.boolean(), withinLtv: z.boolean(), withinDti: z.boolean(),
  assetPriceVnd: nonnegativeDecimal, closingCostVnd: nonnegativeDecimal, targetWithCostsVnd: nonnegativeDecimal,
  projectedSavingsVnd: nonnegativeDecimal, loanPrincipalVnd: nonnegativeDecimal, loanToValuePct: nonnegativeDecimal,
  stressedPeakLoanPaymentVnd: nonnegativeDecimal, stressedPeakDtiPct: nonnegativeDecimal.nullable(), stressedAnnualRatePct: nonnegativeDecimal.nullable(),
  extraMonthlySavingNeededVnd: nonnegativeDecimal, delayMonthsNeeded: z.number().int().min(0).max(600).nullable(), maxSafeTargetVnd: nonnegativeDecimal,
})

export const DebtOptimizationRequestSchema = z.strictObject({ extraMonthlyBudgetVnd: money })
const payoff = z.strictObject({
  months: z.number().int().min(0).max(600),
  totalInterestVnd: nonnegativeDecimal,
  totalFeesVnd: nonnegativeDecimal,
  totalPaidVnd: nonnegativeDecimal,
  paidOff: z.array(z.strictObject({ id: z.uuid(), month: SurveyTermMonthsSchema })),
})
export const DebtOptimizationResponseSchema = z.strictObject({
  baseline: payoff, avalanche: payoff, snowball: payoff, flatRateLoanIds: z.array(z.uuid()),
})

export const PortfolioStressRequestSchema = z.strictObject({ rateShockPct: percent, incomeDropPct: percent })
export const PortfolioStressResponseSchema = z.strictObject({
  currentMonthlyDebtVnd: nonnegativeDecimal,
  stressedCurrentMonthlyDebtVnd: nonnegativeDecimal,
  stressedPeakDebtVnd: nonnegativeDecimal,
  stressedMonthlyDisposableVnd: decimalString.nullable(),
  jobLossRunwayMonths: nonnegativeDecimal.nullable(),
})

export const ProactiveAlertKeySchema = z.string().regex(/^(?:rate|promo|threat):[\w:-]{1,145}$/)
export const ProactiveAlertResponseSchema = z.strictObject({
  enabled: z.boolean(), requiresLogin: z.boolean(),
  items: z.array(z.strictObject({
    key: ProactiveAlertKeySchema,
    kind: z.enum(['RATE_CHANGE', 'PROMO_ENDING', 'VERIFIED_THREAT']),
    summary: z.string(),
    articleId: z.uuid().optional(),
    threatAlertId: z.uuid().optional(),
    monthlyDeltaVnd: decimalString.optional(),
  })),
})
export const DismissProactiveAlertSchema = z.strictObject({ key: ProactiveAlertKeySchema })
