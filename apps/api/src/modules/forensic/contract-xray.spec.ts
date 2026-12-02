import { ContractXRayResponseSchema, ManualFromAuditResponseSchema } from '@fincopilot/shared-types'
import { describe, expect, it } from 'vitest'
import { extractContractTermsFromText, findContractLenderParty } from './contract-terms'
import { buildContractXRay, classifyContractLender, manualContractHandoff } from './contract-xray.engine'
import { findInstitution } from './data/trusted-institutions'
import { selectPdfRasterPages } from './pdf-extractor'

const id = '6a7a9fe4-6aae-4be8-98cf-b38aaad19eef'
function build(lender: ReturnType<typeof classifyContractLender>, text: string) {
  return ContractXRayResponseSchema.parse(buildContractXRay(id, {
    claimedEntityName: null, quotedRatePct: null,
    extractedClaimsJson: { mathBreakdown: null, contractLenderType: lender, extractedContractTerms: extractContractTermsFromText(text) },
  }))
}

describe('Contract X-Ray with evidence', () => {
  it('reads dates, grace period, day basis and explicit fixed percentages with their literal sources', () => {
    const text = [
      'Ngày giải ngân: 31/01/2024', 'Ngày trả nợ kỳ đầu tiên: 29/02/2024',
      'Thời gian ân hạn gốc: 2 tháng', 'Tính lãi theo số ngày thực tế trên cơ sở năm 365 ngày',
      'Phí trả nợ trước hạn: 2,5% dư nợ gốc', 'Thời gian ưu đãi: 1 năm',
      'Lãi suất sau ưu đãi: 1%/tháng', 'Lãi suất trong hạn: 10%/năm',
      'Lãi suất quá hạn: 150% mức lãi suất trong hạn',
      'Lãi suất thả nổi không áp dụng trần',
    ].join('\n')
    const terms = extractContractTermsFromText(text)
    expect(terms).toMatchObject({
      disbursementDate: { value: '2024-01-31' }, firstPaymentDate: { value: '2024-02-29' }, gracePeriodMonths: { value: 2 },
      interestBasis: { value: 'ACTUAL_365' }, earlySettlementFeePct: { value: '2.5' }, promoMonths: { value: 12 },
      floatingRatePct: { value: '12' }, inTermAnnualRatePct: { value: '10' },
      overduePenaltyRatePct: { value: '150', basis: 'IN_TERM_RATE_MULTIPLIER' },
      uncappedFloatingQuote: 'Lãi suất thả nổi không áp dụng trần',
    })
    for (const term of Object.values(terms)) if (term) expect(text).toContain(typeof term === 'string' ? term : term.evidenceQuote)
  })

  it('extracts a contiguous fee table as elapsed-month tiers without supplying a single fee', () => {
    const text = 'Phí tất toán trước hạn:\nNăm thứ 1 đến hết năm thứ 3: 2%\nNăm thứ 4–5: 1%\nTừ năm 6 trở đi: miễn phí'
    const terms = extractContractTermsFromText(text)
    expect(terms.earlySettlementFeePct).toBeUndefined()
    expect(terms.earlySettlementFeeTiers).toEqual({
      evidenceQuote: text,
      value: [{ throughMonths: 36, ratePct: '2' }, { throughMonths: 60, ratePct: '1' }, { throughMonths: 600, ratePct: '0' }],
    })
  })

  it('does not choose contradictory values or infer an omitted rate unit, date or fee', () => {
    const terms = extractContractTermsFromText('Ngày giải ngân: 31/02/2024\nNgày trả kỳ đầu: theo thông báo\nLãi suất thả nổi: 12%\nPhí trả nợ trước hạn: 2%\nPhí tất toán: 3%')
    expect(Object.values(terms).filter(Boolean)).toHaveLength(0)
  })

  it('keeps a verified zero fee and flags a missing or noncontiguous fee table independently', () => {
    expect(extractContractTermsFromText('Phí trả nợ trước hạn: miễn phí').earlySettlementFeePct?.value).toBe('0')
    expect(extractContractTermsFromText('Phí trả nợ trước hạn:\nNăm thứ 1: 3%\nNăm thứ 3: 2%').earlySettlementFeeTiers).toBeUndefined()
  })

  it.each(['\n', ' '])('does not model prepayment tiers on original principal with a %j heading separator', separator => {
    const terms = extractContractTermsFromText('Phí trả nợ trước hạn:' + separator +
      'Năm 1: 3% trên số tiền vay ban đầu, Năm 2 trở đi: 2% trên số tiền vay ban đầu')
    expect(terms.earlySettlementFeeTiers).toBeUndefined()
  })

  it.each([' trên số tiền giải ngân', '/năm'])('does not apply a settlement fee with unsupported basis %s', basis => {
    const heading = 'Phí trả nợ trước hạn:'
    expect(extractContractTermsFromText(heading + ' 2%' + basis).earlySettlementFeePct).toBeUndefined()
    expect(extractContractTermsFromText(heading + '\nNăm 1: 3%' + basis + '\nNăm 2 trở đi: 2%' + basis).earlySettlementFeeTiers).toBeUndefined()
  })

  it('reads inline fees and the words identifying a required personal policy', () => {
    const text = 'Phí trả nợ trước hạn: Năm 1: 3%, Năm 2: 2%, Năm 3 trở đi: 0%'
    expect(extractContractTermsFromText(text).earlySettlementFeeTiers).toEqual({
      evidenceQuote: text,
      value: [{ throughMonths: 12, ratePct: '3' }, { throughMonths: 24, ratePct: '2' }, { throughMonths: 600, ratePct: '0' }],
    })
    for (const clause of ['phải mua gói bảo hiểm nhân thọ', 'bắt buộc mua thêm bảo hiểm khoản vay']) {
      expect(build('BANK', clause).findings).toMatchObject([{ kind: 'INSURANCE_BUNDLING' }])
    }
  })

  it.each(['không bắt buộc phải mua', 'không cần phải mua', 'không có nghĩa vụ phải mua', 'không cần thiết phải mua'])
    ('does not flag insurance when the contract says %s', wording => {
    const text = `Bên vay ${wording} bảo hiểm nhân thọ.`
    expect(extractContractTermsFromText(text).mandatoryInsuranceQuote).toBeUndefined()
    expect(build('BANK', text).findings).toEqual([])
    })

  it('recognizes a named individual and an identified corporate or app lender outside the registry', () => {
    expect(classifyContractLender(null, 'Ông Nguyễn Văn A')).toBe('CIVIL_LENDER')
    expect(classifyContractLender(null, 'Công ty TNHH Cho vay Mẫu')).toBe('UNLICENSED')
    expect(classifyContractLender(null, 'App Vay Mẫu')).toBe('UNLICENSED')
  })

  it('keeps neighboring promotional rate tables and estimates out of the fee result', () => {
    const subject = 'Lãi suất ưu đãi:\nNăm thứ 1: 8%\nTừ năm 2 trở đi: 12%'
    expect(extractContractTermsFromText('Phí tất toán: 2%.\n' + subject)).toMatchObject({
      earlySettlementFeePct: { value: '2' }, earlySettlementFeeTiers: undefined,
    })
    expect(extractContractTermsFromText('Phí tất toán:\n' + subject).earlySettlementFeeTiers).toBeUndefined()
    expect(extractContractTermsFromText('Phí tất toán: tối đa 2% trên dư nợ gốc').earlySettlementFeePct).toBeUndefined()
    expect(extractContractTermsFromText('Phí tất toán: 2% trên số tiền vay ban đầu').earlySettlementFeePct).toBeUndefined()
  })

  it('applies credit-institution references to a bank even with a high annual rate', () => {
    const lender = classifyContractLender(findInstitution('BIDV', []), '')
    const report = build(lender, 'Lãi suất trong hạn 36%/năm\nLãi suất trên dư nợ gốc quá hạn: 151% lãi suất trong hạn')
    expect(report.legalCitations.map(item => item.code)).toEqual(['32/2024/QH15', '39/2016/TT-NHNN', '14/2017/TT-NHNN'])
    expect(report.findings.map(item => item.kind)).toEqual(['OVERDUE_RATE'])
  })

  it('adds consumer-finance fee disclosure without treating consumer rates as civil loans', () => {
    const lender = classifyContractLender(findInstitution('Home Credit', []), '')
    const report = build(lender, 'Lãi suất trong hạn: 40%/năm\nLãi suất quá hạn: 60%/năm')
    expect(report.legalCitations.map(item => item.code)).toContain('43/2016/TT-NHNN')
    expect(report.findings.map(item => item.kind)).toEqual(['FEE_DISCLOSURE'])
    expect(build(lender, 'Phí tất toán: 1%').findings).toEqual([])
  })

  it.each(['CIVIL_LENDER', 'UNLICENSED'] as const)('gates Article 468 and Article 9 to %s', lender => {
    const report = build(lender, 'Lãi suất: 2%/tháng')
    expect(report.legalCitations.map(item => item.code)).toEqual(['91/2015/QH13', '01/2019/NQ-HĐTP'])
    expect(report.findings.map(item => item.kind)).toEqual(['CIVIL_RATE'])
  })

  it('does not treat an unknown entity as an unlicensed or civil lender', () => {
    expect(classifyContractLender(null, findContractLenderParty('Cá nhân là bên vay.')[0])).toBe('UNKNOWN')
    const [lender] = findContractLenderParty('Bên cho vay: cá nhân')
    expect(classifyContractLender(null, lender)).toBe('CIVIL_LENDER')
    expect(classifyContractLender(findInstitution('BIDV', []), lender)).toBe('CIVIL_LENDER')
    expect(build('UNKNOWN', 'Lãi suất trong hạn: 50%/năm').legalCitations).toEqual([])
  })

  it('distinguishes interest charged on overdue principal from interest on interest', () => {
    const report = build('BANK', 'Lãi suất trong hạn: 5%/năm\nLãi quá hạn: 10%/năm trên số tiền lãi chậm trả')
    expect(report.terms.overduePenaltyRatePct).toBeUndefined()
    expect(report.findings).toEqual([])
  })

  it('exempts compulsory fire insurance and flags only tied personal insurance', () => {
    const fire = build('BANK', 'Bên vay mua bảo hiểm cháy, nổ bắt buộc cho tài sản thế chấp.')
    expect(fire.legalCitations.map(item => item.code)).toContain('67/2023/NĐ-CP')
    expect(fire.findings).toEqual([])
    const mixed = build('BANK', 'Bảo hiểm cháy, nổ bắt buộc; bên vay phải mua bảo hiểm nhân thọ để được giải ngân.')
    expect(mixed.findings).toMatchObject([{ kind: 'INSURANCE_BUNDLING', evidenceQuote: 'bên vay phải mua bảo hiểm nhân thọ để được giải ngân.' }])
    expect(build('BANK', 'Bảo hiểm khoản vay không bắt buộc.').findings).toEqual([])
    expect(build('BANK', 'Bên vay phải mua bảo hiểm tài sản và có thể chọn bảo hiểm nhân thọ.').findings).toEqual([])
    expect(build('BANK', 'Bên vay không phải mua bảo hiểm khoản vay.').findings).toEqual([])
  })

  it('prefills evidence-backed fields and leaves missing current balances unspecified', () => {
    const values = manualContractHandoff(id, {
      claimedEntityName: null, quotedRatePct: null, extractedClaimsJson: { mathBreakdown: null,
        extractedContractTerms: extractContractTermsFromText('Ngày giải ngân: 2024/03/31\nLãi suất trong hạn 12%/năm\nPhí tất toán: 2%') },
    })
    expect(ManualFromAuditResponseSchema.parse(values).values).toMatchObject({ disbursementDate: '2024-03-31', annualRatePct: '12', earlySettlementFeePct: '2' })
    expect(values.missingFields).toEqual(expect.arrayContaining(['remainingPrincipalVnd', 'remainingTermMonths', 'firstPaymentDate']))
    expect(values.missingFields).not.toContain('earlySettlementFeePct')
  })

  it('picks a rate and penalty page 25 before blank pages within the raster budget', () => {
    const pages = Array.from({ length: 25 }, (_, index) => index === 24 ? 'Lãi suất 12%. Phí trả nợ trước hạn 3%.' : '')
    expect(selectPdfRasterPages(pages, 3, false)).toEqual([25, 1, 2])
    expect(selectPdfRasterPages(pages, 0, false)).toEqual([])
    expect(selectPdfRasterPages(['Dư nợ '.repeat(150), 'Phí quản lý: 3%', 'Phạt trả chậm'], 2, false)).toEqual([2, 3])
  })
})
