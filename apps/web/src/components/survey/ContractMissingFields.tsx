import type { ContractHandoffField, ManualFromAuditResponse } from '@fincopilot/shared-types'

export const contractFieldLabels: Record<ContractHandoffField, string> = {
  principalVnd: 'Số tiền vay ban đầu', termMonths: 'Kỳ hạn ban đầu', annualRatePct: 'Lãi suất trong hạn',
  calcMethod: 'Phương thức trả nợ', disbursementDate: 'Ngày giải ngân', firstPaymentDate: 'Ngày trả kỳ đầu',
  gracePeriodMonths: 'Thời gian ân hạn gốc', interestBasis: 'Cơ sở tính lãi', earlySettlementFeePct: 'Phí trả trước hạn',
  earlySettlementFeeTiers: 'Biểu phí theo thời gian', promoMonths: 'Thời gian ưu đãi', floatingRatePct: 'Lãi suất sau ưu đãi',
  mandatoryInsuranceQuote: 'Điều kiện mua bảo hiểm', overduePenaltyRatePct: 'Lãi trên gốc quá hạn',
  uncappedFloatingQuote: 'Điều khoản lãi thả nổi không có trần', remainingPrincipalVnd: 'Dư nợ hiện tại',
  remainingTermMonths: 'Thời hạn còn lại',
  upfrontFeeVnd: 'Phí trả trước khi giải ngân', monthlyFeeVnd: 'Phí hằng tháng',
}

export function ContractFeeTiers({ tiers }: { tiers: NonNullable<ManualFromAuditResponse['values']['earlySettlementFeeTiers']> }) {
  return <div className="mt-2 space-y-1 text-sm">
    <p className="font-medium">Biểu phí trả nợ trước hạn</p>
    <ul className="text-muted-foreground">
      {tiers.map((tier, index) => <li key={tier.throughMonths}>
        Tháng {(tiers[index - 1]?.throughMonths ?? 0) + 1}–{tier.throughMonths} · {tier.ratePct}%
      </li>)}
    </ul>
  </div>
}

export function ContractMissingFields({ fields }: { fields: readonly ContractHandoffField[] }) {
  if (!fields.length) return null
  return <div className="mt-2 space-y-1 text-sm">
    <p className="font-medium">Chưa thấy trong hợp đồng — vui lòng tự kiểm tra</p>
    <p className="text-muted-foreground">{fields.map(field => contractFieldLabels[field]).join(' · ')}</p>
  </div>
}
