import {
  ContractHandoffFieldSchema, ContractLenderTypeSchema, ExtractedContractTermsSchema, ForensicAuditResponseSchema,
  type ContractXRayResponse, type ManualFromAuditResponse,
} from '@fincopilot/shared-types'
import { annualizeLoanRatePct, exceedsOverdueInterestCap } from '@fincopilot/financial-math'
import Decimal from 'decimal.js'
import { z } from 'zod'
import { compulsoryFireInsurance, hasTiedPersonalInsurance, normalizeContractText } from './contract-terms'
import { vnLegalRegistry as legal } from './data/vn-legal-registry'
import type { findInstitution } from './data/trusted-institutions'

export const storedContractSchema = z.object({
  mathBreakdown: ForensicAuditResponseSchema.shape.mathBreakdown,
  repaymentMethod: z.enum(['FLAT', 'DECLINING_EQUAL_PRINCIPAL', 'DECLINING_ANNUITY']).optional(),
  quotedRateBasis: z.literal('ANNUAL').optional(),
  extractedContractTerms: ExtractedContractTermsSchema.optional(),
  contractLenderType: ContractLenderTypeSchema.optional(),
})

export function classifyContractLender(institution: ReturnType<typeof findInstitution>, lenderParty?: string): ContractXRayResponse['lenderType'] {
  const source = normalizeContractText(lenderParty ?? '')
  if (/^(?:ong|ba|anh|chi|ca nhan)\b/u.test(source)) return 'CIVIL_LENDER'
  if (/^don vi khong co giay phep cho vay\b/u.test(source)) return 'UNLICENSED'
  if (institution?.issuer === 'NHNN' && institution.status === 'LICENSED') {
    if (institution.institutionType === 'BANK' || institution.institutionType === 'FINANCE_COMPANY') return institution.institutionType
  }
  if (/^(?:cong ty|cty|doanh nghiep|tap doan|app|ung dung|nen tang)\s+\S/u.test(source)) return 'UNLICENSED'
  return 'UNKNOWN'
}

type AuditContract = {
  claimedEntityName: string | null
  quotedRatePct: { toFixed(): string } | null
  extractedClaimsJson: unknown
}

export function manualContractHandoff(auditId: string, row: AuditContract): ManualFromAuditResponse {
  const stored = storedContractSchema.safeParse(row.extractedClaimsJson).data
  const math = stored?.mathBreakdown
  const terms = stored?.extractedContractTerms ?? {}
  const phaseRate = math?.phaseBreakdown?.[0]?.quotedRateLabel.match(/^(\d+(?:\.\d+)?)%\/tháng$/u)?.[1]
  const phaseFee = math?.phaseBreakdown?.[0]?.recurringFeeVnd
  const quotedRate = row.quotedRatePct?.toFixed()
  // Persisted live audits use monthly quotes. An imported annual quote declares its basis.
  const annualRate = quotedRate != null
    ? annualizeLoanRatePct(quotedRate, stored?.quotedRateBasis === 'ANNUAL' ? 'YEAR' : 'MONTH')
    : phaseRate ? annualizeLoanRatePct(phaseRate, 'MONTH') : terms.inTermAnnualRatePct?.value
  const calcMethod = row.quotedRatePct || stored?.repaymentMethod === 'FLAT' ? 'FLAT_RATE'
    : stored?.repaymentMethod === 'DECLINING_EQUAL_PRINCIPAL' ? 'DECLINING_PRINCIPAL'
    : stored?.repaymentMethod === 'DECLINING_ANNUITY' ? 'REDUCING_BALANCE' : undefined
  const values: ManualFromAuditResponse['values'] = {
    label: row.claimedEntityName?.slice(0, 120),
    principalVnd: math?.principalNominalVnd,
    termMonths: math?.termMonths ?? undefined,
    annualRatePct: annualRate,
    calcMethod,
    interestBasis: terms.interestBasis?.value,
    disbursementDate: terms.disbursementDate?.value,
    firstPaymentDate: terms.firstPaymentDate?.value,
    gracePeriodMonths: terms.gracePeriodMonths?.value,
    earlySettlementFeePct: terms.earlySettlementFeePct?.value,
    earlySettlementFeeTiers: terms.earlySettlementFeeTiers?.value,
    upfrontFeeVnd: math?.upfrontFeeVnd && new Decimal(math.upfrontFeeVnd).gt(0) ? math.upfrontFeeVnd : undefined,
    monthlyFeeVnd: phaseFee && new Decimal(phaseFee).gt(0) && math?.phaseBreakdown?.every(phase => phase.recurringFeeVnd === phaseFee)
      ? phaseFee : undefined,
    promoMonths: terms.promoMonths?.value || undefined,
    floatingRatePct: terms.floatingRatePct?.value,
  }
  const missingFields = ContractHandoffFieldSchema.options.filter(key => !(key in values && values[key as keyof typeof values] !== undefined)
    && !(key in terms && terms[key as keyof typeof terms] !== undefined))
  return { auditId, values, missingFields }
}

export function buildContractXRay(auditId: string, row: AuditContract): ContractXRayResponse {
  const stored = storedContractSchema.safeParse(row.extractedClaimsJson).data
  const lenderType = stored?.contractLenderType ?? 'UNKNOWN'
  const terms = stored?.extractedContractTerms ?? {}
  const regulated = lenderType === 'BANK' || lenderType === 'FINANCE_COMPANY'
  const civil = lenderType === 'CIVIL_LENDER' || lenderType === 'UNLICENSED'
  const { missingFields } = manualContractHandoff(auditId, row)
  const findings: ContractXRayResponse['findings'] = []
  const legalCitations: ContractXRayResponse['legalCitations'] = []
  const cite = ({ code, title, articleRef, plainMeaning, sourceUrl }: ContractXRayResponse['legalCitations'][number]) => {
    legalCitations.push({ code, title, articleRef, plainMeaning, sourceUrl })
  }
  if (regulated) {
    cite(legal.credit)
    cite(legal.overdueInterest)
    cite(legal.interestDayCount)
    const overdue = terms.overduePenaltyRatePct
    const inTerm = terms.inTermAnnualRatePct?.value
    if (overdue && (overdue.basis === 'IN_TERM_RATE_MULTIPLIER' ? exceedsOverdueInterestCap('100', overdue.value)
      : inTerm !== undefined && exceedsOverdueInterestCap(inTerm, overdue.value))) {
      findings.push({ kind: 'OVERDUE_RATE', title: 'Lãi trên gốc quá hạn cần đối chiếu',
        detail: 'Đối chiếu với giới hạn 150% lãi trong hạn tại thời điểm chuyển nợ quá hạn theo điểm c khoản 4 Điều 13.',
        evidenceQuote: overdue.evidenceQuote })
    }
    if (terms.interestBasis?.value === 'MONTHLY_12') findings.push({
      kind: 'DAY_COUNT', title: 'Kiểm tra số ngày tính lãi', detail: legal.interestDayCount.plainMeaning,
      evidenceQuote: terms.interestBasis.evidenceQuote,
    })
    if (lenderType === 'FINANCE_COMPANY') {
      cite(legal.consumerCredit)
      if (!terms.earlySettlementFeePct && !terms.earlySettlementFeeTiers) findings.push({
        kind: 'FEE_DISCLOSURE', title: 'Cần tìm biểu phí trả nợ trước hạn',
        detail: 'Điều 10 yêu cầu hợp đồng cho vay tiêu dùng nêu điều kiện và phí trả nợ trước hạn. Hãy kiểm tra cả phụ lục.',
      })
    }
    if (terms.mandatoryInsuranceQuote) {
      const clause = normalizeContractText(terms.mandatoryInsuranceQuote)
      if (compulsoryFireInsurance.test(clause)) cite(legal.compulsoryFireInsurance)
      if (hasTiedPersonalInsurance(clause)) findings.push({
        kind: 'INSURANCE_BUNDLING', title: 'Điều kiện mua bảo hiểm cần làm rõ',
        detail: 'Khoản 5 Điều 15 cấm gắn việc bán bảo hiểm không bắt buộc với sản phẩm, dịch vụ ngân hàng. Hỏi bằng văn bản về khả năng vay khi từ chối bảo hiểm.',
        evidenceQuote: terms.mandatoryInsuranceQuote,
      })
    }
  } else if (civil) {
    cite({ ...legal.civil, articleRef: 'Khoản 1 Điều 468' })
    cite({ ...legal.civilGuidance, articleRef: 'Điều 9', sourceUrl: 'https://congbao.chinhphu.vn/van-ban/nghi-quyet-so-01-2019-nq-hdtp-28517.htm' })
    const inTerm = terms.inTermAnnualRatePct
    if (inTerm && new Decimal(inTerm.value).gt(20)) findings.push({
      kind: 'CIVIL_RATE', title: 'Lãi trong hạn vượt mốc 20%/năm của vay dân sự',
      detail: 'Khoản 1 Điều 468 có ngoại lệ khi luật khác quy định. Kiểm tra tư cách bên cho vay và luật áp dụng.',
      evidenceQuote: inTerm.evidenceQuote,
    })
  }
  if (terms.uncappedFloatingQuote) findings.push({
    kind: 'UNCAPPED_FLOATING', title: 'Điều khoản thả nổi ghi không có trần',
    detail: 'Yêu cầu nêu lãi tham chiếu, biên độ, ngày điều chỉnh và số tiền phải trả khi lãi tăng.',
    evidenceQuote: terms.uncappedFloatingQuote,
  })
  return {
    auditId, lenderType, terms, missingFields, findings, legalCitations,
    preSignChecklist: [
      'Đối chiếu tên pháp lý của bên cho vay, số tiền thực nhận và tổng số tiền phải trả.',
      'Yêu cầu lịch trả nợ, ngày giải ngân, kỳ trả đầu và cách tính lãi khi ân hạn.',
      'Xin văn bản ghi lãi sau ưu đãi, ngày điều chỉnh, lãi quá hạn và biểu phí trả trước hạn.',
      'Hỏi rõ bảo hiểm nào do pháp luật yêu cầu và khoản nào có thể từ chối.',
    ],
  }
}
