import { z } from 'zod'
import { InterestBasis } from '../enums'

export const LoanRateProposalStatusSchema = z.enum(['PENDING_REVIEW', 'APPROVED', 'REJECTED'])
export const LoanRateProposalDecisionSchema = z.strictObject({ status: z.enum(['APPROVED', 'REJECTED']) })
const proposalRate = z.string().regex(/^\d{1,3}(?:\.\d{1,4})?$/)
const note = z.string().trim().min(1).max(500)

export const LoanRateProposalInputSchema = z.strictObject({
  institutionCode: z.string().regex(/^[A-Z0-9_]{2,24}$/),
  sourceUrl: z.url({ protocol: /^https$/ }).max(2500),
  evidenceQuote: z.string().trim().min(1).max(800),
  rateRange: z.strictObject({ minPct: proposalRate, maxPct: proposalRate }),
  rateUnit: z.enum(['YEAR', 'MONTH', 'UNKNOWN']),
  detectedCalcMethod: z.enum(['REDUCING_BALANCE', 'DECLINING_PRINCIPAL', 'FLAT_RATE']).nullable().optional(),
  detectedInterestBasis: InterestBasis.nullable().optional(),
  feeMentionsJson: z.array(note).max(12).default([]),
  diffSummaryJson: z.array(note).max(12).default([]),
  anomalyFlagsJson: z.array(z.enum(['ANOMALY_REVIEW_REQUIRED', 'RATE_UNIT_UNCLEAR'])).max(2).default([]),
})
export const LoanRateProposalImportSchema = z.strictObject({ proposals: z.array(LoanRateProposalInputSchema).min(1).max(100) })
export const LoanRateProposalSchema = LoanRateProposalInputSchema.extend({
  id: z.uuid(), status: LoanRateProposalStatusSchema, createdAt: z.iso.datetime(), reviewedAt: z.iso.datetime().nullable(),
})
export const LoanRateProposalListSchema = z.strictObject({ proposals: z.array(LoanRateProposalSchema) })
export const LoanRateProposalImportResultSchema = z.strictObject({ accepted: z.number().int().nonnegative(), duplicates: z.number().int().nonnegative() })
export type LoanRateProposal = z.infer<typeof LoanRateProposalSchema>
export type LoanRateProposalInput = z.infer<typeof LoanRateProposalInputSchema>
