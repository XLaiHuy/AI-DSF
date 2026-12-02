import { z } from 'zod'
import { DataProvenance, DtiRiskBand, FindingSeverity, QrScheme, QrServiceCode, RuleCode, VerdictLevel } from '../enums'
import { decimalString, nonnegativeDecimal } from './decimal'
import { FinancialHealthRequestSchema } from './profile.dto'
import { UserFinancialGoalInputSchema, UserLoanAccountInputSchema } from './portfolio.dto'
import { ProductFreshnessSchema, VerificationReceiptSchema } from './verification.dto'

export const LearningTraceSchema = z.strictObject({
  retrievalMode: z.enum(['hybrid_rrf', 'lexical', 'exact_only']),
  tier1ExactMatches: z.number().int().nonnegative(),
  matchedTacticsCount: z.number().int().nonnegative(),
  matchedTacticSummaries: z.array(z.string().max(140)).max(3),
  fewShotScamCount: z.number().int().nonnegative(),
  fewShotSafeCount: z.number().int().nonnegative(),
  expandedTeencodeCount: z.number().int().nonnegative(),
  zeroShotEscalated: z.boolean(),
})

const domain = z.enum(['LOAN', 'INVEST', 'SAVINGS', 'PROFILE', 'SCAM'])
const count = z.number().int().nonnegative()
const months = z.number().int().min(1).max(600)
const copilotHref = (route: 'survey' | 'profile' | 'radar' | 'forensic') =>
  z.string().regex(new RegExp('^/' + route + '(?:[?][^\\s#]*)?$'))
const offerName = {
  institutionName: z.string().max(200), productName: z.string().max(200),
  dataProvenance: DataProvenance.optional(), sourceLabel: z.string().max(120).optional(),
  effectiveDate: z.string().max(32).optional(), freshnessTier: ProductFreshnessSchema.optional(),
  verificationReceipt: VerificationReceiptSchema.optional(),
}

export const CopilotToolTraceItemSchema = z.strictObject({
  tool: z.enum(['PROFILE_HEALTH', 'LOAN_SURVEY', 'INVESTMENT_SURVEY', 'REFINANCE_SIM', 'RADAR_ALERTS', 'RADAR_NEWS_TODAY', 'SAFE_LOAN_LIMIT', 'GOAL_PLANNER']),
  label: z.string().max(120),
  status: z.enum(['done', 'empty', 'skipped']),
  durationMs: count,
  summary: z.string().max(240),
})
export type CopilotToolTraceItem = z.infer<typeof CopilotToolTraceItemSchema>

export const CopilotRichCardSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('LOAN_PLAN'),
    principalVnd: nonnegativeDecimal, termMonths: months, categoryLabel: z.string().max(120),
    profileUsed: z.boolean(), dtiPct: nonnegativeDecimal.nullable(), dtiRiskBand: DtiRiskBand,
    disposableCashflowVnd: decimalString.nullable(),
    topOffers: z.array(z.strictObject({
      ...offerName, monthlyPaymentFirstVnd: nonnegativeDecimal, effectiveAprPct: decimalString,
      totalInterestAndFeesVnd: nonnegativeDecimal, trustScore: z.number().int().min(0).max(100),
    })).max(3),
    openSurveyHref: copilotHref('survey'),
  }),
  z.strictObject({
    kind: z.literal('INVESTMENT_PLAN'),
    initialVnd: nonnegativeDecimal, monthlyContributionVnd: nonnegativeDecimal, termMonths: months,
    topOffers: z.array(z.strictObject({
      ...offerName, categoryLabel: z.string().max(120), annualReturnPct: decimalString,
      totalContributedVnd: nonnegativeDecimal, netValueVnd: nonnegativeDecimal, netProfitVnd: decimalString,
    })).max(3),
    openSurveyHref: copilotHref('survey'),
  }),
  z.strictObject({
    kind: z.literal('REFINANCE_PLAN'),
    remainingPrincipalVnd: nonnegativeDecimal, remainingTermMonths: months, currentAnnualRatePct: nonnegativeDecimal,
    verificationReceipt: VerificationReceiptSchema.optional(),
    bestBankName: z.string().max(200).nullable(), monthlySavingsVnd: decimalString.nullable(),
    totalSwitchCostVnd: nonnegativeDecimal.nullable(), breakEvenMonth: months.nullable(), netSavingsVnd: decimalString.nullable(),
    recommendation: z.enum(['WORTH_REFINANCING', 'MARGINAL', 'KEEP_CURRENT']).nullable(),
    openSurveyHref: copilotHref('survey'),
  }),
  z.strictObject({
    kind: z.literal('RADAR_NEWS_TODAY'),
    items: z.array(z.strictObject({
      id: z.uuid(), title: z.string().min(1).max(300), category: z.enum(['FINANCE', 'SCAM']),
      publishedAt: z.iso.datetime(), sourceName: z.string().max(200).nullable(),
      href: z.string(), summary: z.string().min(1).max(300),
    }).refine(item => item.href === `/radar/${item.id}` || (item.category === 'SCAM' && item.href === `/radar/${item.id}?kind=alert`))).max(4),
  }),
  z.strictObject({
    kind: z.literal('RADAR_BRIEF'),
    windowLabel: z.string().max(80), totalVerified: count,
    alerts: z.array(z.strictObject({
      id: z.uuid(), title: z.string().max(200), vnAisCode: z.string().max(20).nullable(),
      vnAisLabel: z.string().max(200).nullable(), publishedAt: z.iso.datetime(), handoffHref: copilotHref('forensic'),
    })).max(3),
    marketRates: z.array(z.strictObject({
      label: z.string().max(120), minRatePct: decimalString, maxRatePct: decimalString, medianRatePct: decimalString, sampleCount: count,
    })).max(4),
    openRadarHref: copilotHref('radar'),
  }),
  z.strictObject({
    kind: z.literal('SAFE_LOAN_LIMIT'),
    monthlyIncomeVnd: nonnegativeDecimal, monthlyExpenseVnd: nonnegativeDecimal, existingDebtPaymentVnd: nonnegativeDecimal,
    maxSafeEmiVnd: nonnegativeDecimal, comfortableEmiVnd: nonnegativeDecimal.optional(), termMonths: months, referenceRatePct: nonnegativeDecimal,
    maxSafePrincipalVnd: nonnegativeDecimal, safeDtiCapPct: z.literal('35'), openSurveyHref: copilotHref('survey'),
  }),
  z.strictObject({
    kind: z.literal('GOAL_PLANNER'),
    targetVnd: nonnegativeDecimal, initialVnd: nonnegativeDecimal, termMonths: months,
    referenceCategoryLabel: z.string().max(120), referenceAnnualReturnPct: nonnegativeDecimal,
    requiredMonthlyContributionVnd: nonnegativeDecimal, projectedNetValueVnd: nonnegativeDecimal, openSurveyHref: copilotHref('survey'),
  }),
  z.strictObject({
    kind: z.literal('PROFILE_SNAPSHOT'),
    score: z.number().int().min(0).max(100).nullable(), dtiPct: nonnegativeDecimal.nullable(), emergencyMonths: nonnegativeDecimal.nullable(),
    maxSafeEmiVnd: nonnegativeDecimal.nullable(), safeEmiVnd: nonnegativeDecimal.nullable().optional(), monthlySurplusVnd: decimalString.nullable(),
    summary: z.string().max(240), openProfileHref: copilotHref('profile'),
  }),
])
export type CopilotRichCard = z.infer<typeof CopilotRichCardSchema>

const copilotActionState = {
  confirmationToken: z.string().regex(/^[\w-]{43}$/),
  executedAt: z.iso.datetime().optional(),
}
export const CopilotActionCardSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('UPDATE_PROFILE'), values: FinancialHealthRequestSchema.partial().extend({
    otherMonthlyDebtVnd: FinancialHealthRequestSchema.shape.existingDebtPaymentVnd.optional(),
  }), ...copilotActionState }),
  z.strictObject({ kind: z.literal('ADD_LOAN_ACCOUNT'), values: UserLoanAccountInputSchema, ...copilotActionState }),
  z.strictObject({ kind: z.literal('ADD_FINANCIAL_GOAL'), values: UserFinancialGoalInputSchema, ...copilotActionState }),
])
export type CopilotActionCard = z.infer<typeof CopilotActionCardSchema>

export const ForensicGuidanceSchema = z.strictObject({
  type: z.literal('guidance'),
  intent: z.enum(['ASSISTANT_INFO', 'NEEDS_DETAILS', 'FINANCIAL_EDUCATION', 'SCAM_CHECK_INCOMPLETE', 'EMERGENCY_SCAM_RECOVERY', 'PROFILE_HEALTH_NAV', 'ACK_SMALLTALK']),
  message: z.string(), suggestedPrompts: z.array(z.string()).optional(),
  checklist: z.array(z.string().max(300)).max(6).optional(),
  cta: z.strictObject({ label: z.string(), href: z.string().regex(/^\/(?:survey|profile|radar|forensic)(?:\?[^\s#]*)?$/) }).optional(),
  toolTrace: z.array(CopilotToolTraceItemSchema).max(3).optional(),
  richCard: CopilotRichCardSchema.optional(),
  richCards: z.array(CopilotRichCardSchema).min(1).max(3).optional(),
  actionCard: CopilotActionCardSchema.optional(),
  threadId: z.uuid().optional(),
  extractedSlots: z.strictObject({ domain: domain.optional(), amountVnd: nonnegativeDecimal.optional(), termMonths: z.number().int().min(1).max(600).optional(), goalNote: z.string().trim().min(1).max(160).optional() }).optional(),
})
export type ForensicGuidance = z.infer<typeof ForensicGuidanceSchema>
export const PreAuditTurnSchema = z.strictObject({
  role: z.enum(['user', 'assistant']), content: z.string().trim().min(1).max(800), intent: ForensicGuidanceSchema.shape.intent.optional(),
})
const assessment = z.enum(['ACCURATE', 'INCORRECT'])
export const UserAuditFeedbackSchema = z.strictObject({
  assessment, suggestedVerdict: VerdictLevel.optional(), note: z.string().trim().max(500).optional(),
})
export type UserAuditFeedback = z.infer<typeof UserAuditFeedbackSchema>
export const UserAuditFeedbackResponseSchema = z.strictObject({
  id: z.uuid(), assessment, reviewStatus: z.literal('PENDING'), createdAt: z.iso.datetime(),
})

export const ForensicAuditFieldsSchema = z.strictObject({
  conversationId: z.uuid().optional(),
  preAuditHistory: z.preprocess(value => {
    if (typeof value !== 'string' || value.length > 32000) return value
    try { return JSON.parse(value) as unknown } catch { return value }
  }, z.array(PreAuditTurnSchema).max(6)).optional(),
  rawText: z.string().trim().min(1).max(50_000).optional(),
  rawQrString: z.string().trim().min(1).max(4096).optional(),
  claimedEntityName: z.string().trim().min(1).max(200).optional(),
  sourceAlertId: z.uuid().optional(),
  sourceArticleId: z.uuid().optional(),
})
export type ForensicAuditFields = z.infer<typeof ForensicAuditFieldsSchema>

export const ForensicIntentSignalsSchema = z.strictObject({
  provider: z.string(),
  recoveryScamProb: z.number().min(0).max(1),
  biometricPhishingProb: z.number().min(0).max(1),
  urgentCoercionProb: z.number().min(0).max(1),
  advanceFeeLoanProb: z.number().min(0).max(1).optional(),
  phishingChannelProb: z.number().min(0).max(1).optional(),
})
export type ForensicIntentSignals = z.infer<typeof ForensicIntentSignalsSchema>

export const ChannelIntelligenceSchema = z.strictObject({
  channelGroup: z.enum(['VIETQR_BANK', 'EWALLET_VN', 'EMVCO_CARD', 'CRYPTO_WALLET', 'URL_LINK', 'UNKNOWN']),
  reputationStatus: z.enum(['CLEAN_PUBLIC', 'FLAGGED_SCAM', 'HIGH_RISK_ANONYMOUS', 'UNVERIFIABLE_PRIVATE_BANK']),
  sourceName: z.string(),
  checkedLive: z.boolean(),
  activitySummary: z.string(),
  riskFlags: z.array(z.string()),
  legalNotice: z.string().nullable().optional(),
})
export type ChannelIntelligence = z.infer<typeof ChannelIntelligenceSchema>

export const ForensicQrMetadataSchema = z.strictObject({
  qrScheme: QrScheme.optional(),
  providerLabel: z.string().nullable().optional(),
  currencyCode: z.string().nullable().optional(),
  countryCode: z.string().nullable().optional(),
  targetUrl: z.string().nullable().optional(),
  walletNetwork: z.string().nullable().optional(),
  merchantName: z.string().nullable().optional(),
  merchantCategoryCode: z.string().nullable().optional(),
  channelIntelligence: ChannelIntelligenceSchema.nullable().optional(),
  amount: nonnegativeDecimal.nullable().optional(),
})

export const ComplexityTierSchema = z.enum(['EASY', 'MEDIUM', 'HARD'])

export const LegalReferenceSchema = z.strictObject({
  status: z.enum(['WITHIN_CIVIL_LIMIT', 'EXCEEDS_CIVIL_CEILING', 'POTENTIAL_USURY_CRIME', 'REGULATED_INSTITUTION_EXEMPT']),
  lawCitation: z.string(),
  legalCeilingPct: decimalString.nullable(),
  excessOverCeilingPct: decimalString.nullable(),
  multipleOfCeiling: decimalString.nullable(),
  plainSummary: z.string(),
})

export const ReasoningFindingSchema = z.strictObject({
  title: z.string(), explanation: z.string(), evidenceQuote: z.string(), severity: z.enum(['CAUTION', 'HIGH_RISK']),
})

export const LegalCitationItemSchema = z.strictObject({
  code: z.string(), title: z.string(), articleRef: z.string(),
  status: z.enum(['IN_FORCE', 'AMENDING', 'SUPPLEMENTARY']),
  effectiveDate: z.string(), replacesOrSupplements: z.string(), plainMeaning: z.string(),
  sourceUrl: z.url(), sourceLabel: z.string(),
  caseRelevance: z.string().optional(),
})
export type LegalCitationItem = z.infer<typeof LegalCitationItemSchema>

export const ForensicPersonalImpactSchema = z.strictObject({
  kind: z.enum(['LOAN_MONTHLY', 'ONE_TIME_PAYMENT']),
  status: z.enum(['WITHIN_BUDGET', 'STRETCHED', 'OVER_CAPACITY']),
  monthlyIncomeVnd: nonnegativeDecimal.nullable(),
  currentDtiPct: nonnegativeDecimal.nullable(),
  projectedDtiPct: nonnegativeDecimal.nullable(),
  maxSafeEmiVnd: nonnegativeDecimal.nullable(),
  proposedMonthlyPaymentVnd: nonnegativeDecimal.nullable(),
  emiExcessVnd: nonnegativeDecimal.nullable(),
  monthlySurplusAfterVnd: decimalString.nullable(),
  paymentAmountVnd: nonnegativeDecimal.nullable(),
  shareOfSavingsPct: nonnegativeDecimal.nullable(),
  shareOfMonthlyIncomePct: nonnegativeDecimal.nullable(),
  plainSummary: z.string(),
})
export type ForensicPersonalImpact = z.infer<typeof ForensicPersonalImpactSchema>

export const RiskTierSchema = z.enum(['T0', 'T1', 'T2', 'T3'])
export const EvidenceConfidenceSchema = z.enum(['A1', 'B2', 'C3', 'D4'])
export const EvidenceGradeSchema = z.enum(['A', 'B', 'C'])
export const ThreatAudienceSchema = z.enum(['STUDENT', 'WORKER', 'BUSINESS_OWNER', 'ELDERLY', 'GENERAL'])
export const ForensicTaxonomyMatchSchema = z.strictObject({
  vnAisCode: z.string().regex(/^VN-AIS-(?:0[1-9]|1\d|2[0-4])$/),
  vnAisGroup: z.enum(['BRAND_IMPERSONATION', 'ACCOUNT_HIJACK', 'COMBINED_SCAM']),
  vnAisLabel: z.string(), gasaCategory: z.string(), targetAudience: ThreatAudienceSchema,
})
export const ForensicEvidenceChainItemSchema = z.strictObject({
  grade: EvidenceGradeSchema, gradeLabel: z.string(), sourceType: z.string(),
  quoteOrDecoded: z.string(), ruleOrLawRef: z.string(), financialImpact: z.string().nullable(),
})
export const ForensicRiskAssessmentSchema = z.strictObject({
  standardVersion: z.literal('FERS-v1'), riskTier: RiskTierSchema, actionLabelVi: z.string(),
  abstention: z.boolean(), abstentionPrompt: z.string().nullable(),
  evidenceConfidence: EvidenceConfidenceSchema, confidenceLabelVi: z.string(),
  taxonomy: z.array(ForensicTaxonomyMatchSchema), evidenceChain: z.array(ForensicEvidenceChainItemSchema), standardsCited: z.array(z.string()),
}).refine(item => item.evidenceConfidence === 'D4'
  ? item.abstention && item.riskTier === 'T1' && Boolean(item.abstentionPrompt)
  : !item.abstention && item.abstentionPrompt === null,
{ message: 'Không đủ bằng chứng thì phải hoãn kết luận.' })

export type RiskTier = z.infer<typeof RiskTierSchema>
export type EvidenceConfidence = z.infer<typeof EvidenceConfidenceSchema>
export type EvidenceGrade = z.infer<typeof EvidenceGradeSchema>
export type ForensicTaxonomyMatch = z.infer<typeof ForensicTaxonomyMatchSchema>
export type ForensicEvidenceChainItem = z.infer<typeof ForensicEvidenceChainItemSchema>
export type ForensicRiskAssessment = z.infer<typeof ForensicRiskAssessmentSchema>

export const ForensicAuditResponseSchema = z.strictObject({
  userFeedback: z.strictObject({ assessment, reviewStatus: z.enum(['PENDING', 'APPROVED', 'REJECTED']), createdAt: z.iso.datetime() }).optional(),
  auditId: z.guid(),
  createdAt: z.iso.datetime().optional(),
  verdictLevel: VerdictLevel,
  riskAssessment: ForensicRiskAssessmentSchema.optional(),
  riskScore: z.number().int().min(0).max(100),
  deterministicOverride: z.boolean(),
  claimedEntityName: z.string().nullable(),
  mathBreakdown: z.strictObject({
    principalNominalVnd: nonnegativeDecimal,
    upfrontFeeVnd: nonnegativeDecimal,
    principalNetVnd: nonnegativeDecimal,
    quotedRateLabel: z.string(),
    effectiveAprPct: decimalString.nullable(),
    effectiveEarPct: decimalString.nullable(),
    termMonths: z.number().int().positive().optional(),
    monthlyPaymentVnd: nonnegativeDecimal.optional(),
    periodicRepayment: z.strictObject({
      unit: z.enum(['DAY', 'WEEK']),
      count: z.number().int().positive(),
      paymentVnd: nonnegativeDecimal,
    }).optional(),
    totalPayableVnd: nonnegativeDecimal.optional(),
    totalExtraCostVnd: nonnegativeDecimal.optional(),
    flatRateExplainer: z.string().optional(),
    legalReference: LegalReferenceSchema.nullable().optional(),
    scheduleType: z.enum(['FIXED_FLAT', 'MULTI_PHASE', 'DECLINING_WITH_FEES']).optional(),
    minMonthlyPaymentVnd: nonnegativeDecimal.optional(),
    maxMonthlyPaymentVnd: nonnegativeDecimal.optional(),
    phaseBreakdown: z.array(z.strictObject({
      label: z.string(), fromMonth: z.number().int().positive(), toMonth: z.number().int().positive(),
      monthlyPaymentVnd: nonnegativeDecimal, quotedRateLabel: z.string(), recurringFeeVnd: nonnegativeDecimal,
    })).optional(),
    stressScenario: z.strictObject({
      triggerCondition: z.string(), evidenceQuote: z.string(),
      minMonthlyPaymentVnd: nonnegativeDecimal, maxMonthlyPaymentVnd: nonnegativeDecimal,
      totalPayableVnd: nonnegativeDecimal, totalExtraCostVnd: nonnegativeDecimal, extraDeltaOverBaseVnd: nonnegativeDecimal,
      effectiveAprPct: decimalString, effectiveEarPct: decimalString, legalReference: LegalReferenceSchema.nullable().optional(),
    }).nullable().optional(),
    hasUncappedFloatingClause: z.boolean().optional(),
    uncappedFloatingNote: z.string().nullable().optional(),
  }).nullable(),
  legalCitations: z.array(LegalCitationItemSchema).optional(),
  personalImpact: ForensicPersonalImpactSchema.nullable().optional(),
  complexityTier: ComplexityTierSchema.optional(),
  reasoningFindings: z.array(ReasoningFindingSchema).optional(),
  qrPayloads: z.array(z.strictObject({
    acqBin: z.string().nullable(),
    bankName: z.string().nullable(),
    accountNumberMasked: z.string().nullable(),
    serviceCode: QrServiceCode.nullable(),
    qrAmountVnd: nonnegativeDecimal.nullable(),
    purposeText: z.string().nullable(),
    crcValid: z.boolean(),
    visionBeneficiaryName: z.string().nullable(),
    entityMismatchFlag: z.boolean(),
    ...ForensicQrMetadataSchema.shape,
  })),
  findings: z.array(z.strictObject({
    ruleCode: RuleCode,
    severity: FindingSeverity,
    scoreImpact: z.number().int(),
    title: z.string(),
    description: z.string(),
    evidenceQuote: z.string(),
    matchedIndicatorId: z.uuid().nullable(),
  })),
  privacyProof: z.strictObject({
    sourceFilesPurgedAt: z.iso.datetime(),
    rawTextMasked: z.string().nullable(),
  }),
  aiNarrative: z.string(),
  immediateActions: z.array(z.string()),
  intentSignals: ForensicIntentSignalsSchema.nullable().optional(),
  entityLicense: z.strictObject({
    issuer: z.enum(['NHNN', 'UBCKNN']),
    status: z.enum(['LICENSED', 'SUSPENDED', 'BLACKLISTED']),
  }).nullable().optional(),
  handoffPayload: z.strictObject({
    suggestedAmountVnd: nonnegativeDecimal,
    suggestedTermMonths: z.number().int().positive(),
  }).nullable(),
  meta: z.strictObject({
    learningTrace: LearningTraceSchema.optional(),
    llmProvider: z.string().nullable(),
    degradedMode: z.boolean(),
    errorCode: z.literal('ERR_AI_DEGRADED_FALLBACK').optional(),
  }),
})
export type ForensicAuditResponse = z.infer<typeof ForensicAuditResponseSchema>

export const ForensicAuditStageSchema = z.strictObject({
  step: z.enum(['EXTRACT', 'RULES', 'REASONING', 'NARRATIVE']),
  status: z.enum(['running', 'done']),
  label: z.string(),
  detail: z.string().optional(),
})
export type ForensicAuditStage = z.infer<typeof ForensicAuditStageSchema>

export const ForensicRefusalSchema = z.strictObject({
  type: z.literal('refusal'),
  code: z.literal('FORENSIC_OFF_TOPIC'),
  message: z.string(),
})
export const ForensicAuditResultSchema = z.union([ForensicAuditResponseSchema, ForensicRefusalSchema, ForensicGuidanceSchema])

export const ForensicAuditStreamEventSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('stage'), stage: ForensicAuditStageSchema }),
  z.strictObject({ type: z.literal('result'), audit: ForensicAuditResponseSchema }),
  ForensicRefusalSchema,
  ForensicGuidanceSchema,
  z.strictObject({ type: z.literal('error'), errorCode: z.string().optional(), message: z.string() }),
  z.strictObject({ type: z.literal('done') }),
])
export type ForensicAuditStreamEvent = z.infer<typeof ForensicAuditStreamEventSchema>

export const ForensicAuditSummarySchema = ForensicAuditResponseSchema.pick({
  auditId: true, verdictLevel: true, riskScore: true, claimedEntityName: true,
}).extend({ createdAt: z.iso.datetime() })
export const ForensicAuditListResponseSchema = z.strictObject({
  audits: z.array(ForensicAuditSummarySchema),
})
export type ForensicAuditListResponse = z.infer<typeof ForensicAuditListResponseSchema>

export const ForensicChatTurnSchema = z.strictObject({
  role: z.enum(['user', 'assistant']),
  content: z.string().trim().min(1).max(4000),
})
export const ForensicFollowUpRequestSchema = z.strictObject({
  question: z.string().trim().min(1).max(2000),
  history: z.array(ForensicChatTurnSchema).max(6).optional(),
})
export const ForensicFollowUpResponseSchema = z.strictObject({
  answer: z.string(),
  threadId: z.uuid().optional(),
  toolTrace: z.array(CopilotToolTraceItemSchema).max(3).optional(),
  richCard: CopilotRichCardSchema.optional(),
  richCards: ForensicGuidanceSchema.shape.richCards,
  actionCard: CopilotActionCardSchema.optional(),
  cta: ForensicGuidanceSchema.shape.cta,
  meta: z.strictObject({
    llmProvider: z.string().nullable(),
    degradedMode: z.boolean(),
    intent: z.enum(['FINANCIAL_QA', 'NEW_CONTEXT', 'ACK', 'OFF_TOPIC', 'ASSISTANT_INFO', 'FINANCIAL_EDUCATION', 'EMERGENCY_SCAM_RECOVERY', 'NEEDS_DETAILS']).optional(),
    suggestReaudit: z.boolean().optional(),
    reAuditAppendText: z.string().max(2000).optional(),
  }),
})
export type ForensicChatTurn = z.infer<typeof ForensicChatTurnSchema>
export type ForensicFollowUpRequest = z.infer<typeof ForensicFollowUpRequestSchema>
export type ForensicFollowUpResponse = z.infer<typeof ForensicFollowUpResponseSchema>

export const CopilotPageContextSchema = z.strictObject({
  route: z.enum(['/', '/radar', '/forensic', '/survey', '/profile']),
  articleId: z.uuid().optional(), productId: z.uuid().optional(), surveySessionId: z.uuid().optional(),
})
export const CopilotThreadChatSchema = ForensicFollowUpRequestSchema.extend({ pageContext: CopilotPageContextSchema.optional() })
export type CopilotThreadChat = z.infer<typeof CopilotThreadChatSchema>
export type CopilotPageContext = z.infer<typeof CopilotPageContextSchema>
export const CopilotThreadCreateSchema = z.strictObject({ title: z.string().trim().min(1).max(120).optional(), linkedAuditId: z.uuid().optional() })
export const CopilotThreadRenameSchema = z.strictObject({ title: z.string().trim().min(1).max(120) })
export const CopilotThreadSummarySchema = z.strictObject({
  id: z.uuid(), title: z.string(), linkedAuditId: z.uuid().nullable(), lastMessageAt: z.iso.datetime(),
  verdictLevel: VerdictLevel.nullable().optional(), riskScore: z.number().int().nullable().optional(),
})
export type CopilotThreadSummary = z.infer<typeof CopilotThreadSummarySchema>
export const CopilotThreadListSchema = z.strictObject({ threads: z.array(CopilotThreadSummarySchema) })
export const CopilotThreadDetailSchema = CopilotThreadSummarySchema.extend({ messages: z.array(ForensicChatTurnSchema.extend({
  id: z.uuid(), intent: z.string().nullable(), auditId: z.uuid().nullable(), createdAt: z.iso.datetime(),
  richCards: ForensicGuidanceSchema.shape.richCards, toolTrace: ForensicGuidanceSchema.shape.toolTrace,
  actionCard: CopilotActionCardSchema.optional(),
})) })
export const CopilotActionRequestSchema = z.strictObject({ threadId: z.uuid(), confirmationToken: copilotActionState.confirmationToken })
