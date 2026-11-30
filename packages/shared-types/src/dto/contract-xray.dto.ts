import { z } from 'zod'
import { InterestBasis } from '../enums'
import { nonnegativeDecimal } from './decimal'
import { EarlySettlementFeeTiersSchema } from './loan-fees.dto'

const evidenceQuote = z.string().trim().min(1).max(1200)
const evidence = <T extends z.ZodType>(value: T) => z.strictObject({ value, evidenceQuote })
const months = z.number().int().min(0).max(600)
export const ExtractedContractTermsSchema = z.strictObject({
  disbursementDate: evidence(z.iso.date()).optional(),
  firstPaymentDate: evidence(z.iso.date()).optional(),
  gracePeriodMonths: evidence(months).optional(),
  interestBasis: evidence(InterestBasis).optional(),
  earlySettlementFeePct: evidence(nonnegativeDecimal).optional(),
  earlySettlementFeeTiers: evidence(EarlySettlementFeeTiersSchema).optional(),
  promoMonths: evidence(months).optional(),
  floatingRatePct: evidence(nonnegativeDecimal).optional(),
  inTermAnnualRatePct: evidence(nonnegativeDecimal).optional(),
  mandatoryInsuranceQuote: evidenceQuote.optional(),
  overduePenaltyRatePct: evidence(nonnegativeDecimal).extend({ basis: z.enum(['ANNUAL', 'IN_TERM_RATE_MULTIPLIER']) }).optional(),
  uncappedFloatingQuote: evidenceQuote.optional(),
})
export type ExtractedContractTerms = z.infer<typeof ExtractedContractTermsSchema>

export const ContractHandoffFieldSchema = z.enum([
  'principalVnd', 'termMonths', 'annualRatePct', 'calcMethod', 'disbursementDate', 'firstPaymentDate', 'gracePeriodMonths',
  'interestBasis', 'earlySettlementFeePct', 'earlySettlementFeeTiers', 'promoMonths', 'floatingRatePct',
  'mandatoryInsuranceQuote', 'overduePenaltyRatePct', 'uncappedFloatingQuote', 'remainingPrincipalVnd', 'remainingTermMonths',
  'upfrontFeeVnd', 'monthlyFeeVnd',
])
export type ContractHandoffField = z.infer<typeof ContractHandoffFieldSchema>
export const ContractLenderTypeSchema = z.enum(['BANK', 'FINANCE_COMPANY', 'CIVIL_LENDER', 'UNLICENSED', 'UNKNOWN'])
export const ManualFromAuditResponseSchema = z.strictObject({
  auditId: z.uuid(),
  values: z.strictObject({
    label: z.string().max(120).optional(),
    principalVnd: nonnegativeDecimal.optional(), annualRatePct: nonnegativeDecimal.optional(),
    termMonths: months.min(1).optional(),
    calcMethod: z.enum(['REDUCING_BALANCE', 'DECLINING_PRINCIPAL', 'FLAT_RATE']).optional(),
    interestBasis: InterestBasis.optional(), disbursementDate: z.iso.date().optional(), firstPaymentDate: z.iso.date().optional(),
    gracePeriodMonths: months.optional(), earlySettlementFeePct: nonnegativeDecimal.optional(),
    earlySettlementFeeTiers: EarlySettlementFeeTiersSchema.optional(),
    upfrontFeeVnd: nonnegativeDecimal.optional(), monthlyFeeVnd: nonnegativeDecimal.optional(),
    promoMonths: months.min(1).optional(), floatingRatePct: nonnegativeDecimal.optional(),
  }),
  missingFields: z.array(ContractHandoffFieldSchema),
})
export type ManualFromAuditResponse = z.infer<typeof ManualFromAuditResponseSchema>

export const ContractXRayResponseSchema = z.strictObject({
  auditId: z.uuid(),
  lenderType: ContractLenderTypeSchema,
  terms: ExtractedContractTermsSchema,
  missingFields: z.array(ContractHandoffFieldSchema),
  findings: z.array(z.strictObject({
    kind: z.enum(['OVERDUE_RATE', 'CIVIL_RATE', 'INSURANCE_BUNDLING', 'UNCAPPED_FLOATING', 'FEE_DISCLOSURE', 'DAY_COUNT']),
    title: z.string(), detail: z.string(), evidenceQuote: evidenceQuote.optional(),
  })),
  legalCitations: z.array(z.strictObject({ code: z.string(), title: z.string(), articleRef: z.string(), plainMeaning: z.string(), sourceUrl: z.url() })),
  preSignChecklist: z.array(z.string()),
})
export type ContractXRayResponse = z.infer<typeof ContractXRayResponseSchema>
