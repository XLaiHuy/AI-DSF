import type {
  LoanUseCase, ManualCompareRequest, ManualCompareResponse, ManualFromAuditResponse, SurveyInvestResponse,
  SurveyLoanRequest, SurveyLoanResponse, SurveyRefinanceContract, SurveyRefinanceResponse,
} from '@fincopilot/shared-types'
import { manualDraft } from './SurveyFields'
import { vietnamCalendarDate } from '@fincopilot/financial-math'

export const investmentLabels = { SAVING: 'Tiết kiệm', ACCUMULATION: 'Tích lũy', OPEN_FUND: 'Quỹ mở' }
export type InvestmentFilter = keyof typeof investmentLabels | 'ALL'
export type InvestmentNeed = 'reserve' | 'fixed' | 'monthly' | 'long-term' | 'custom'
export type SurveyTab = 'loan' | 'invest' | 'manual' | 'refinance' | 'goal'
export type SurveyResult =
  | { tab: 'loan'; data: SurveyLoanResponse; amount: string; term: number; cashflow?: SurveyLoanRequest['dtiOverride'] }
  | { tab: 'invest'; data: SurveyInvestResponse; queriedFilter: InvestmentFilter; initial: string; term: number }
  | { tab: 'manual'; data: ManualCompareResponse; inputs: ManualCompareRequest['offers'] }

export function refinanceDraft(contract?: Partial<SurveyRefinanceContract>) {
  return {
    principal: contract?.remainingPrincipalVnd ?? '', months: contract?.remainingTermMonths?.toString() ?? '',
    rate: contract?.currentAnnualRatePct ?? '', method: contract?.currentCalcMethod ?? 'REDUCING_BALANCE' as const,
    flatBase: contract?.currentFlatInterestBaseVnd ?? '',
    monthlyFee: contract?.currentMonthlyFeeVnd ?? '0', exitFee: contract?.earlySettlementFeePct ?? '',
    minExitFee: contract?.minPrepaymentFeeVnd ?? '',
    promoMonths: contract?.currentLaterRate == null ? '' : String(contract.currentLaterRate.afterMonths),
    postPromoRate: contract?.currentLaterRate?.annualRatePct ?? '',
    basis: contract?.currentInterestBasis ?? 'MONTHLY_12' as const,
    comparisonDate: contract?.comparisonDate ?? '',
    category: contract?.productCategory ?? 'UNSECURED_LOAN' as const,
    newMonths: contract?.newTermMonths == null ? '' : String(contract.newTermMonths),
  }
}

export type SurveySession = {
  tab: SurveyTab
  lastModes: Record<'borrowing' | 'wealth', SurveyTab>
  form: Record<'principal' | 'initial' | 'contribution' | 'loan' | 'invest' | 'entity' | 'shock' | 'disbursementDate' | 'firstPaymentDate' | 'gracePeriodMonths' | 'customPurposeNote', string>
  source: { sourceArticleId?: string; sourceAuditId?: string }
  touched: { amount: boolean; term: boolean }
  loanUseCase: LoanUseCase | ''
  category: SurveyLoanRequest['productCategory']
  priority: SurveyLoanRequest['priority']
  investmentFilter: InvestmentFilter
  investmentNeed?: InvestmentNeed
  manualOffers: ReturnType<typeof manualDraft>[]
  manualSource?: ManualFromAuditResponse
  dtiEdits: Partial<Record<'income' | 'expense' | 'debt', string>>
  resultsByTab: { [K in SurveyResult['tab']]?: Extract<SurveyResult, { tab: K }> } & { refinance?: SurveyRefinanceResponse }
  refinanceForm: ReturnType<typeof refinanceDraft>
  refinanceSourceAuditId?: string
}

export function createSurveySession(): SurveySession {
  return {
    lastModes: { borrowing: 'loan', wealth: 'invest' },
    tab: 'loan', form: { principal: '50000000', initial: '20000000', contribution: '3000000', loan: '24', invest: '12', entity: '', shock: '0', disbursementDate: vietnamCalendarDate(), firstPaymentDate: '', gracePeriodMonths: '', customPurposeNote: '' },
    source: {}, touched: { amount: false, term: false }, loanUseCase: 'UNSECURED_SALARY', category: 'UNSECURED_LOAN',
    priority: 'LOWEST_APR', investmentFilter: 'ALL', manualOffers: [manualDraft(0), manualDraft(1)],
    dtiEdits: {}, resultsByTab: {}, refinanceForm: refinanceDraft(),
  }
}
