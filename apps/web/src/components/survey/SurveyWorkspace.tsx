'use client'

import { formatCatalogDate, freshnessLabels } from '@/lib/catalog-provenance'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  handoffRoutes, loanUseCaseCategory, LoanUseCase, ManualCompareRequestSchema, ManualCompareResponseSchema, ManualFromAuditResponseSchema, SurveyInvestResponseSchema, SurveyLoanResponseSchema,
  SurveySessionDetailResponseSchema, SurveyTermMonthsSchema, type SurveyLoanRequest, type parseSurveyHandoff,
} from '@fincopilot/shared-types'
import Decimal from 'decimal.js'
import { AlertTriangle, Calculator, Download, Loader2 } from 'lucide-react'
import dynamic from 'next/dynamic'
import Link from 'next/link'
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle, TermInfo } from '@/components/ui'
import { stripSpacedAmount } from '@/components/ui/money-input'
import { validChartAmount } from '@/components/charts/chart-math'
import { CashflowStrip } from '@/components/charts/CashflowCharts'
import { chartColors } from '@/components/charts/FinancialChartFrame'
import { apiClient, ApiError } from '@/lib/api-client'
import { formatInvestmentReturn, formatRate } from '@/lib/financial-format'
import { auditHref, formatVnd, profileQuery, surveyHistoryQuery } from '@/lib/workspace-data'
import { decimal, Field, fieldStyle, manualDraft, manualInput, ManualOfferFields, methodLabels, MoneyField, SurveyRange } from './SurveyFields'

import { useWorkspaceField, useWorkspaceSession } from '@/components/layout/WorkspaceSessionContext'
import { useCopilotTrigger } from '@/components/layout/AppShell'
import { investmentLabels, refinanceDraft, type InvestmentFilter, type InvestmentNeed, type SurveyResult as Result, type SurveyTab as Tab } from './survey-session'
import { RefinanceWorkspace } from './RefinanceWorkspace'
import { ContractFeeTiers, ContractMissingFields } from './ContractMissingFields'
import { LifeGoalWorkspace } from './LifeGoalWorkspace'
import { useSurveyResultScroll } from './useSurveyResultScroll'

const InvestmentGrowthChart = dynamic(() => import('@/components/charts/InvestmentGrowthChart').then(module => module.InvestmentGrowthChart), { ssr: false })
const LoanAmortizationChart = dynamic(() => import('@/components/charts/LoanAmortizationChart').then(module => module.LoanAmortizationChart), { ssr: false })
const LoanAprDtiChart = dynamic(() => import('@/components/charts/LoanAprDtiChart').then(module => module.LoanAprDtiChart), { ssr: false })

type Handoff = ReturnType<typeof parseSurveyHandoff>
const surveyGroups = [
  { id: 'borrowing', label: 'Vay & Đảo nợ', modes: [
    ['loan', 'Khảo sát vay'], ['refinance', 'Đổi khoản vay / Đảo nợ'], ['manual', 'Tự nhập so sánh'],
  ] },
  { id: 'wealth', label: 'Tích lũy & Mục tiêu', modes: [
    ['invest', 'Đầu tư / tích lũy'], ['goal', 'Lập kế hoạch mục tiêu'],
  ] },
] as const
type SurveyGroup = typeof surveyGroups[number]['id']
const manualPresets = [
  {
    label: 'So sánh Dư nợ giảm dần 14,5% vs Lãi phẳng 12% + phí 1 tr',
    offers: [manualDraft(0), { ...manualDraft(1), annualRatePct: '12', calcMethod: 'FLAT_RATE' as const, upfrontFeeVnd: '1000000' }],
  },
  {
    label: 'Cố định 9% vs Ưu đãi 6,5% rồi thả nổi 11%',
    offers: [
      { ...manualDraft(0), principalVnd: '500000000', termMonths: '120', annualRatePct: '9' },
      { ...manualDraft(1), principalVnd: '500000000', termMonths: '120', annualRatePct: '6.5', promoMonths: '12', floatingRatePct: '11' },
    ],
  },
]
const priorities: Record<SurveyLoanRequest['priority'], string> = {
  LOWEST_APR: 'Chi phí vay mỗi năm thấp nhất (APR)',
  LOWEST_MONTHLY_PAYMENT: 'Trả tháng thấp nhất',
  LOWEST_TOTAL_COST: 'Tổng chi phí thấp nhất',
}
const investmentFilters = [['ALL', 'Tất cả'], ['SAVING', 'Tiết kiệm'], ['ACCUMULATION', 'Tích lũy'], ['OPEN_FUND', 'Quỹ mở']] as const
const investmentNeeds = {
  reserve: { label: 'Quỹ dự phòng linh hoạt', filter: 'ACCUMULATION', months: '6' },
  fixed: { label: 'Gửi tiền nhàn rỗi cố định', filter: 'SAVING', months: '12', contribution: '0' },
  monthly: { label: 'Góp đều hàng tháng', filter: 'ACCUMULATION', months: '24' },
  'long-term': { label: 'Tích sản dài hạn trên 3 năm', filter: 'OPEN_FUND', months: '48' },
  custom: { label: 'Tự đặt mục tiêu riêng', filter: 'ALL' },
} satisfies Record<InvestmentNeed, { label: string; filter: InvestmentFilter; months?: string; contribution?: string }>
const loanDefaults = {
  UNSECURED_SALARY: { label: 'Vay tín chấp theo lương', amount: '50000000', term: '24' },
  CONSUMER_FLAT_INSTALLMENT: { label: 'Vay trả góp tiêu dùng', amount: '20000000', term: '12' },
  EDUCATION_STUDY: { label: 'Đóng học phí hoặc du học', amount: '50000000', term: '24' },
  MEDICAL_FAMILY: { label: 'Chi phí y tế gia đình', amount: '30000000', term: '12' },
  PERSONAL_EVENT: { label: 'Cưới hỏi hoặc sự kiện cá nhân', amount: '50000000', term: '24' },
  HOME_MORTGAGE: { label: 'Vay mua nhà', amount: '1000000000', term: '240' },
  HOME_RENOVATION: { label: 'Sửa chữa hoặc cải tạo nhà', amount: '300000000', term: '60' },
  LAND_PURCHASE: { label: 'Mua đất ở', amount: '800000000', term: '120' },
  AUTO_LOAN: { label: 'Vay mua ô tô', amount: '400000000', term: '60' },
  BUSINESS_WORKING_CAPITAL: { label: 'Vay bổ sung vốn kinh doanh', amount: '200000000', term: '12' },
} satisfies Record<LoanUseCase, { label: string; amount: string; term: string }>
const rateLabels = { FIXED: 'Cố định', FLOATING: 'Thả nổi', PROMO_THEN_FLOATING: 'Ưu đãi rồi thả nổi', VARIABLE_NAV: 'Biến động theo NAV' }
const percent = (value: string) => value.includes('.') ? value.replace(/0+$/, '').replace(/\.$/, '') : value
const normalizeEntityLabel = (value: string) =>
  value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replaceAll('đ', 'd').replace(/\s+/g, ' ').trim()

const hasHighApr = (value: string) => {
  if (!validChartAmount(value)) return false
  const [whole, fraction = ''] = value.split('.')
  const integer = BigInt(whole)
  return integer > 20n || (integer === 20n && /[1-9]/.test(fraction))
}

export default function SurveyWorkspace({ handoff }: { handoff: Handoff }) {
  const { update } = useWorkspaceSession()
  const [tab, setTab] = useWorkspaceField('survey', 'tab')
  const activeGroup = tab === 'invest' || tab === 'goal' ? surveyGroups[1] : surveyGroups[0]
  const inactiveGroup = activeGroup.id === 'wealth' ? surveyGroups[0] : surveyGroups[1]
  const [lastModes, setLastModes] = useWorkspaceField('survey', 'lastModes')
  const groupButtons = useRef<Partial<Record<SurveyGroup, HTMLButtonElement | null>>>({})
  const [form, setForm] = useWorkspaceField('survey', 'form')
  const [category, setCategory] = useWorkspaceField('survey', 'category')
  const [loanUseCase, setLoanUseCase] = useWorkspaceField('survey', 'loanUseCase')
  const [source, setSource] = useWorkspaceField('survey', 'source')
  const [touched, setTouched] = useWorkspaceField('survey', 'touched')
  const [priority, setPriority] = useWorkspaceField('survey', 'priority')
  const [investmentFilter, setInvestmentFilter] = useWorkspaceField('survey', 'investmentFilter')
  const [investmentNeed, setInvestmentNeed] = useWorkspaceField('survey', 'investmentNeed')
  const [manualOffers, setManualOffers] = useWorkspaceField('survey', 'manualOffers')
  const [manualSource, setManualSource] = useWorkspaceField('survey', 'manualSource')
  const [dtiEdits, setDtiEdits] = useWorkspaceField('survey', 'dtiEdits')
  const [resultsByTab, setResultsByTab] = useWorkspaceField('survey', 'resultsByTab')
  const [refinanceSourceAuditId, setRefinanceSourceAuditId] = useWorkspaceField('survey', 'refinanceSourceAuditId')
  const [, setRefinanceForm] = useWorkspaceField('survey', 'refinanceForm')
  const [loading, setLoading] = useState(false)
  const [restoring, setRestoring] = useState(Boolean(handoff.sessionId))
  const [error, setError] = useState('')
  const request = useRef<AbortController | null>(null)
  const queryClient = useQueryClient()
  const profile = useQuery(profileQuery).data?.profile
  const result = tab === 'refinance' || tab === 'goal' ? undefined : resultsByTab[tab]
  const { resultsRef, submittedResult } = useSurveyResultScroll(result)
  const [ignoredManualAuditId, setIgnoredManualAuditId] = useState<string>()
  const manualAuditId = handoff.mode === 'manual' && !handoff.sessionId && handoff.auditId !== ignoredManualAuditId ? handoff.auditId : undefined
  const [manualLoadError, setManualLoadError] = useState<string>()
  const importingManual = Boolean(manualAuditId && manualSource?.auditId !== manualAuditId && manualLoadError !== manualAuditId)
  const setResult = useCallback((next: Result) => setResultsByTab(old => ({ ...old, [next.tab]: next })), [setResultsByTab])
  const income = dtiEdits.income ?? profile?.monthlyIncomeVnd ?? ''
  const expense = dtiEdits.expense ?? profile?.monthlyExpenseVnd ?? ''
  const debt = dtiEdits.debt ?? profile?.existingDebtPaymentVnd ?? ''
  const fromProfile = Boolean(profile && (
    dtiEdits.income === undefined && profile.monthlyIncomeVnd != null ||
    dtiEdits.expense === undefined && profile.monthlyExpenseVnd != null ||
    dtiEdits.debt === undefined && profile.existingDebtPaymentVnd != null
  ))
  const set = (key: keyof typeof form, value: string) => setForm((old) => ({ ...old, [key]: value }))

  useEffect(() => () => request.current?.abort(), [])

  useEffect(() => {
    if (!restoring && lastModes[activeGroup.id] !== tab) setLastModes({ ...lastModes, [activeGroup.id]: tab })
  }, [activeGroup.id, lastModes, restoring, setLastModes, tab])

  useEffect(() => {
    const { mode, sessionId, auditId, articleId, amount, contribution, term, shockDelta } = handoff
    if (sessionId || (!mode && !auditId && !articleId && !amount && term == null && shockDelta == null)) return
    update('survey', previous => {
      const tab = mode ?? 'loan'
      if (tab === 'refinance' && auditId && auditId !== previous.refinanceSourceAuditId) {
        return { ...previous, tab, refinanceSourceAuditId: auditId, refinanceForm: refinanceDraft(),
          resultsByTab: { ...previous.resultsByTab, refinance: undefined } }
      }
      if (tab === 'invest' && (amount || contribution || term != null)) {
        return { ...previous, tab,
          form: { ...previous.form, initial: amount ?? previous.form.initial, contribution: contribution ?? previous.form.contribution,
            invest: term == null ? previous.form.invest : String(term) },
          resultsByTab: { ...previous.resultsByTab, invest: undefined } }
      }
      if (tab === 'loan' && (amount || term != null || auditId || articleId || shockDelta != null)) {
        return { ...previous, tab, loanUseCase: amount || auditId ? '' : previous.loanUseCase,
          source: { sourceArticleId: articleId, sourceAuditId: auditId },
          touched: { amount: Boolean(amount) || previous.touched.amount, term: term != null || previous.touched.term },
          form: { ...previous.form, principal: amount ?? previous.form.principal,
            loan: term == null ? previous.form.loan : String(term), shock: shockDelta ?? '0' },
          resultsByTab: { ...previous.resultsByTab, loan: undefined } }
      }
      return { ...previous, tab }
    })
  }, [handoff, update])

  useEffect(() => {
    if (!manualAuditId || manualSource?.auditId === manualAuditId) return
    const controller = new AbortController()
    apiClient.get('/calculator/manual-from-audit/' + manualAuditId, {
      schema: ManualFromAuditResponseSchema, signal: controller.signal,
    }).then(source => {
      if (controller.signal.aborted) return
      const { values } = source
      const initial = manualDraft(0, { ...values, label: values.label || 'Hợp đồng giám định',
        termMonths: values.termMonths ?? 0, principalVnd: values.principalVnd ?? '', annualRatePct: values.annualRatePct ?? '' })
      update('survey', previous => ({ ...previous, manualSource: source,
        manualOffers: [{ ...initial, termMonths: values.termMonths?.toString() ?? '', disbursementDate: values.disbursementDate ?? '' }, manualDraft(1)],
        resultsByTab: { ...previous.resultsByTab, manual: undefined } }))
    }).catch(() => { if (!controller.signal.aborted) setManualLoadError(manualAuditId) })
    return () => controller.abort()
  }, [manualAuditId, manualSource?.auditId, update])

  useEffect(() => {
    if (!handoff.sessionId) return
    const controller = new AbortController()
    apiClient.get('/survey/sessions/' + encodeURIComponent(handoff.sessionId), {
      schema: SurveySessionDetailResponseSchema, signal: controller.signal,
    }).then((saved) => {
      if (controller.signal.aborted) return
      if (saved.sessionMode === 'LOAN_SURVEY') {
        const input = saved.inputParams
        setTab('loan')
        setLoanUseCase(input.loanUseCase ?? '')
        setCategory(input.productCategory)
        setPriority(input.priority)
        setSource({ sourceArticleId: input.sourceArticleId, sourceAuditId: input.sourceAuditId })
        setTouched({ amount: true, term: true })
        setForm((old) => ({ ...old, principal: input.principalVnd, loan: String(input.termMonths),
          shock: input.rateShockDeltaPct ?? '0', entity: input.checkEntityName ?? '', customPurposeNote: input.customPurposeNote ?? '',
          disbursementDate: input.disbursementDate ?? old.disbursementDate,
          firstPaymentDate: input.firstPaymentDate ?? '', gracePeriodMonths: input.gracePeriodMonths == null ? '' : String(input.gracePeriodMonths) }))
        setDtiEdits({ income: input.dtiOverride?.monthlyIncomeVnd ?? '', expense: input.dtiOverride?.monthlyExpenseVnd ?? '',
          debt: input.dtiOverride?.existingDebtPaymentVnd ?? '' })
        setResult({ tab: 'loan', data: saved.result, term: input.termMonths, amount: input.principalVnd, cashflow: input.dtiOverride })
      } else if (saved.sessionMode === 'INVESTMENT_SURVEY') {
        const input = saved.inputParams
        setTab('invest')
        setInvestmentFilter(input.productCategory ?? 'ALL')
        setForm((old) => ({ ...old, initial: input.initialVnd, contribution: input.monthlyContributionVnd, invest: String(input.termMonths) }))
        setResult({ tab: 'invest', queriedFilter: input.productCategory ?? 'ALL', data: saved.result, initial: input.initialVnd, term: input.termMonths })
      } else if (saved.sessionMode === 'REFINANCE_COMPARE') {
        setTab('refinance')
        setResultsByTab(old => ({ ...old, refinance: saved.result }))
        setRefinanceForm(refinanceDraft(saved.result.currentContract))
        setRefinanceSourceAuditId(saved.result.currentContract.sourceAuditId ?? undefined)
      } else {
        const inputs = saved.inputParams.offers
        setTab('manual')
        setManualOffers(inputs.map((offer, index) => manualDraft(index, offer)))
        setResult({ tab: 'manual', data: saved.result, inputs })
      }
    }).catch((failure: unknown) => {
      if (!controller.signal.aborted) setError(failure instanceof ApiError && failure.status === 404
        ? 'Không tìm thấy phiên khảo sát trong lịch sử của bạn.' : 'Không thể mở lại phiên khảo sát.')
    }).finally(() => {
      if (!controller.signal.aborted) setRestoring(false)
    })
    return () => controller.abort()
  }, [handoff.sessionId, setCategory, setDtiEdits, setForm, setInvestmentFilter, setLoanUseCase, setManualOffers,
    setPriority, setRefinanceForm, setRefinanceSourceAuditId, setResult, setResultsByTab, setSource, setTab, setTouched])

  function changeLoanUseCase(value: string) {
    if (value === '') { setLoanUseCase(''); return }
    const next = LoanUseCase.safeParse(value)
    if (!next.success) return
    const defaults = loanDefaults[next.data]
    setLoanUseCase(next.data)
    setCategory(loanUseCaseCategory[next.data])
    setForm((old) => ({ ...old,
      principal: touched.amount ? old.principal : defaults.amount,
      loan: touched.term ? old.loan : defaults.term,
    }))
  }

  function changeInvestmentNeed(need: InvestmentNeed) {
    const preset: { label: string; filter: InvestmentFilter; months?: string; contribution?: string } = investmentNeeds[need]
    setInvestmentNeed(need)
    setInvestmentFilter(preset.filter)
    setForm(old => ({ ...old, invest: preset.months ?? old.invest, contribution: preset.contribution ?? old.contribution }))
  }

  function changeTab(next: Tab) {
    if (next === tab) return
    submittedResult.current = null
    request.current?.abort()
    request.current = null
    setTab(next)
    setLoading(false)
    setError('')
  }

  async function executeLoanQuery(overrides?: { productCategory?: SurveyLoanRequest['productCategory']; loanUseCase?: LoanUseCase | '' }) {
    if (request.current || restoring) return
    const term = Number(form.loan)
    if (!SurveyTermMonthsSchema.safeParse(term).success) {
      setError('Nhập kỳ hạn nguyên từ 1 đến 600 tháng.')
      return
    }
    if ([income, expense, debt].some(Boolean) && ![income, expense, debt].every(Boolean)) {
      setError('Nhập đủ thu nhập, chi phí và khoản trả nợ để tính tỷ lệ trả nợ trên thu nhập (DTI). Nhập 0 nếu không phát sinh.')
      return
    }
    const gracePeriodMonths = form.gracePeriodMonths.trim() ? Number(form.gracePeriodMonths) : undefined
    if (gracePeriodMonths != null && (!Number.isInteger(gracePeriodMonths) || gracePeriodMonths < 0 || gracePeriodMonths >= term)) {
      setError('Thời gian ân hạn gốc phải là số nguyên từ 0 và nhỏ hơn kỳ hạn vay.')
      return
    }
    if (form.firstPaymentDate && form.disbursementDate && form.firstPaymentDate <= form.disbursementDate) {
      setError('Ngày trả kỳ đầu phải sau ngày giải ngân.')
      return
    }
    const nextCategory = overrides?.productCategory ?? category
    const nextUseCase = overrides?.loanUseCase !== undefined ? overrides.loanUseCase : loanUseCase
    const controller = new AbortController()
    request.current = controller
    setLoading(true)
    setError('')
    const { signal } = controller
    try {
      const amount = stripSpacedAmount(form.principal)
      const cashflow = income && expense && debt ? {
        monthlyIncomeVnd: stripSpacedAmount(income), monthlyExpenseVnd: stripSpacedAmount(expense),
        existingDebtPaymentVnd: stripSpacedAmount(debt),
      } : undefined
      const data = await apiClient.post('/survey/loan', {
        principalVnd: amount, termMonths: term, productCategory: nextCategory, loanUseCase: nextUseCase || undefined, priority,
        customPurposeNote: nextUseCase === '' ? form.customPurposeNote.trim() || undefined : undefined,
        checkEntityName: form.entity.trim() || undefined, rateShockDeltaPct: decimal(form.shock) || undefined,
        disbursementDate: form.disbursementDate || undefined,
        firstPaymentDate: form.firstPaymentDate || undefined,
        gracePeriodMonths,
        ...source,
        dtiOverride: cashflow,
      }, { schema: SurveyLoanResponseSchema, signal })
      if (request.current !== controller || signal.aborted) return
      const next: Result = { tab: 'loan', data, amount, term, cashflow }
      if (!overrides) submittedResult.current = next
      setResult(next)
      if (next.data.meta?.savedToHistory) void queryClient.invalidateQueries({ queryKey: surveyHistoryQuery.queryKey })
    } catch (failure) {
      if (request.current !== controller || signal.aborted) return
      if (failure instanceof ApiError && failure.errorCode === 'ERR_TRUST_FILTER_BLOCKED' && form.entity.trim()) {
        window.location.assign(handoffRoutes.trustFilterToForensic({ claimedEntity: form.entity.trim() }))
      }
      setError(failure instanceof ApiError ? failure.message : 'Không thể tải kết quả tính toán.')
    } finally {
      if (request.current === controller) {
        request.current = null
        setLoading(false)
      }
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (request.current || restoring || tab === 'refinance' || tab === 'goal' || (tab === 'manual' && importingManual)) return
    if (tab === 'loan') {
      await executeLoanQuery()
      return
    }
    const term = Number(form.invest)
    if (tab === 'invest' && !SurveyTermMonthsSchema.safeParse(term).success) {
      setError('Nhập kỳ hạn nguyên từ 1 đến 600 tháng.')
      return
    }
    const controller = new AbortController()
    request.current = controller
    setLoading(true)
    setError('')
    const { signal } = controller
    try {
      let next: Result
      if (tab === 'invest') {
        const initial = stripSpacedAmount(form.initial)
        const data = await apiClient.post('/survey/investment', {
          productCategory: investmentFilter === 'ALL' ? undefined : investmentFilter,
          initialVnd: initial, monthlyContributionVnd: stripSpacedAmount(form.contribution), termMonths: term,
        }, { schema: SurveyInvestResponseSchema, signal })
        next = { tab, data, initial, term, queriedFilter: investmentFilter }
      } else {
        const input = ManualCompareRequestSchema.safeParse({ offers: manualOffers.map(offer => manualInput(offer, offer.id === 0 ? manualSource : undefined)) })
        if (!input.success) {
          setError(input.error.issues[0]?.message || 'Nhập số tiền, lãi suất và kỳ hạn hợp lệ cho 2–4 gói.')
          return
        }
        const data = await apiClient.post('/calculator/manual-compare', input.data, { schema: ManualCompareResponseSchema, signal })
        next = { tab, data, inputs: input.data.offers }
      }
      if (request.current !== controller || signal.aborted) return
      submittedResult.current = next
      setResult(next)
      if (next.data.meta?.savedToHistory) void queryClient.invalidateQueries({ queryKey: surveyHistoryQuery.queryKey })
    } catch (failure) {
      if (request.current !== controller || signal.aborted) return
      setError(failure instanceof ApiError ? failure.message : 'Không thể tải kết quả tính toán.')
    } finally {
      if (request.current === controller) {
        request.current = null
        setLoading(false)
      }
    }
  }

  const changePrincipal = (value: string) => { setTouched(old => ({ ...old, amount: true })); set('principal', value) }
  const changeTerm = (value: string) => { setTouched(old => ({ ...old, term: true })); set('loan', value) }
  const amount = stripSpacedAmount(form.principal)
  const rangeMax = Decimal.max(loanUseCase && loanUseCaseCategory[loanUseCase] === 'SECURED_LOAN' ? '5000000000' : '500000000',
    validChartAmount(amount) ? amount : 0).toFixed()
  const advancedDefaultOpen = Boolean((form.shock && decimal(form.shock) !== '0') || form.firstPaymentDate || form.gracePeriodMonths)
  return <main className="survey-v6 mx-auto max-w-6xl space-y-5">
    <header className="space-y-1"><h1 className="text-3xl font-bold tracking-tight sm:text-4xl">Mình cùng tìm phương án phù hợp nhé</h1>
      <p className="text-sm text-muted-foreground">So sánh chi phí, sức trả nợ và dòng tiền trước khi chọn phương án.</p></header>
    <div className="grid min-w-0 gap-5">
      <div className="min-w-0 space-y-4">
        <div role="tablist" aria-label="Nhóm công cụ tính toán" className="grid grid-cols-2 gap-1 rounded-xl border border-border bg-muted p-1">
          {surveyGroups.map(({ id, label }) => <button type="button" key={id} role="tab" id={`survey-tab-${id}`}
            aria-selected={activeGroup.id === id} aria-controls={`survey-panel-${id}`} tabIndex={activeGroup.id === id ? 0 : -1}
            ref={button => { groupButtons.current[id] = button }} disabled={restoring} onClick={() => changeTab(lastModes[id])}
            onKeyDown={event => {
              if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
              event.preventDefault()
              const next = id === 'borrowing' ? 'wealth' : 'borrowing'
              changeTab(lastModes[next])
              groupButtons.current[next]?.focus()
            }}
            className={`min-h-11 rounded-lg px-2 py-2 text-sm font-semibold ${activeGroup.id === id ? 'bg-card text-primary' : 'text-muted-foreground hover:text-foreground'}`}>{label}</button>)}
        </div>
        <div role="tabpanel" id={`survey-panel-${inactiveGroup.id}`} aria-labelledby={`survey-tab-${inactiveGroup.id}`} hidden />
        <div role="tabpanel" id={`survey-panel-${activeGroup.id}`} aria-labelledby={`survey-tab-${activeGroup.id}`} className="min-w-0 space-y-4">
        <div role="group" aria-label="Chế độ khảo sát" className="flex gap-1 rounded-xl border border-border bg-card p-1 sm:gap-2">
          {activeGroup.modes.map(([id, label]) => <button type="button" key={id} aria-pressed={tab === id}
            disabled={restoring} onClick={() => changeTab(id)}
            className={`min-h-11 min-w-0 flex-1 rounded-lg px-1 py-1.5 text-xs font-semibold sm:px-2 sm:text-sm sm:whitespace-nowrap ${tab === id ? 'bg-primary/10 text-primary' : 'text-muted-foreground hover:bg-muted'}`}>{label}</button>)}
        </div>
        <div className={tab === 'goal' || tab === 'refinance' ? 'space-y-4' : 'survey-two-column'}>
        {restoring ? <p role="status" className="min-h-48 text-sm text-muted-foreground">Đang mở lại phiên khảo sát…</p>
          : tab === 'refinance' ? <RefinanceWorkspace
            sourceAuditId={refinanceSourceAuditId} restored={resultsByTab.refinance} review={handoff.review === '1'} />
          : tab === 'goal' ? <LifeGoalWorkspace />
          : <form className={tab === 'loan' ? 'survey-loan-form' : 'min-w-0'} onSubmit={submit}>
          <fieldset className="min-w-0 space-y-4">
          <legend className="sr-only">{activeGroup.modes.find(([id]) => id === tab)?.[1]}</legend>
          {tab === 'loan' && <>
            {(form.shock !== '0' || source.sourceArticleId) && <p role="status" className="rounded-xl border border-border bg-accent/50 p-4 text-sm">
              {source.sourceArticleId ? 'Giả định lãi suất từ tin thị trường' : 'Giả định thay đổi lãi suất'}{form.shock !== '0' && <> · <strong className="tabular-nums">{form.shock} điểm phần trăm</strong></>}
              {source.sourceArticleId && <> · <Link className="underline" href={'/radar/' + source.sourceArticleId}>Xem bài viết nguồn</Link></>}
            </p>}
            {source.sourceAuditId && <p role="status" className="rounded-xl border border-border bg-accent/50 p-4 text-sm">
              Đã nạp số tiền và kỳ hạn từ Giám định · <Link className="underline" href={'/forensic/' + source.sourceAuditId}>Xem báo cáo nguồn</Link>
            </p>}
            <div className="survey-purpose-grid">
              <label className="min-w-0 space-y-1.5 text-sm font-medium">Mục đích vay
                <select aria-describedby={loanUseCase ? "catalog-term-hint" : undefined} className={fieldStyle} value={loanUseCase} onChange={({ currentTarget }) => changeLoanUseCase(currentTarget.value)}>
                  {(['UNSECURED_LOAN', 'SECURED_LOAN'] as const).map(group => <optgroup key={group} label={group === 'UNSECURED_LOAN' ? 'Không có tài sản bảo đảm' : 'Có tài sản bảo đảm'}>
                    {LoanUseCase.options.filter(value => loanUseCaseCategory[value] === group).map(value => <option key={value} value={value}>{loanDefaults[value].label}</option>)}
                  </optgroup>)}
                  <option value="">Mục đích khác (xem tất cả gói phù hợp)</option>
                </select>
              </label>
              <label className="space-y-1.5 text-sm font-medium">Ưu tiên xếp hạng
                <select className={fieldStyle} value={priority} onChange={({ target }) => setPriority(target.value as SurveyLoanRequest['priority'])}>
                  {Object.entries(priorities).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                </select>
              </label>
              {loanUseCase && <p id="catalog-term-hint" className="text-xs text-muted-foreground">
                Bạn có thể tính thử với {formatVnd(loanDefaults[loanUseCase].amount)} trong {loanDefaults[loanUseCase].term} tháng.
              </p>}
              {loanUseCase === '' && <>
                <label className="min-w-0 space-y-1.5 text-sm font-medium">Loại khoản vay
                  <select className={fieldStyle} value={category} onChange={event => setCategory(event.target.value === 'SECURED_LOAN' ? 'SECURED_LOAN' : 'UNSECURED_LOAN')}>
                    <option value="UNSECURED_LOAN">Vay tín chấp</option><option value="SECURED_LOAN">Vay có tài sản bảo đảm</option>
                  </select>
                </label>
                <label className="min-w-0 space-y-1.5 text-sm font-medium">Ghi chú mục đích (tùy chọn)
                  <input className={fieldStyle} value={form.customPurposeNote} onChange={event => set('customPurposeNote', event.target.value)} maxLength={160} />
                </label>
              </>}
            </div>
          </>}
          {tab === 'invest' && <fieldset className="min-w-0 rounded-xl border border-border bg-card px-4 pb-3">
            <legend className="px-1 text-sm font-semibold">Nhu cầu đầu tư / tích lũy</legend>
            <div className="flex flex-wrap gap-2 pt-1">
              {(Object.keys(investmentNeeds) as InvestmentNeed[]).map(need => <Button key={need} type="button" size="sm"
                className="h-auto min-h-10 whitespace-normal text-left" variant={investmentNeed === need ? 'default' : 'outline'}
                aria-pressed={investmentNeed === need} onClick={() => changeInvestmentNeed(need)}>{investmentNeeds[need].label}</Button>)}
            </div>
            <p className="mt-2 text-xs text-muted-foreground">Gửi tiền cố định dùng một khoản tiền gửi ban đầu. Góp đều hàng tháng bổ sung tiền qua nhiều kỳ.</p>
          </fieldset>}
          <Card>
            <CardHeader><CardTitle>{tab === 'loan' ? 'Số tiền và dòng tiền' : tab === 'invest' ? 'Mục tiêu tích lũy của bạn' : 'Nhập 2–4 phương án muốn so sánh'}</CardTitle></CardHeader>
            <CardContent className="grid gap-4 sm:grid-cols-2">
              {tab === 'loan' && <>
                <div className="space-y-1.5 sm:col-span-2"><MoneyField id="survey-principal" label="Số tiền cần vay (VNĐ)" value={form.principal} onChange={changePrincipal} />
                  <SurveyRange label="Điều chỉnh số tiền cần vay" value={amount} min="1" max={rangeMax} step="1" onChange={changePrincipal} /></div>
                <div className="space-y-1.5 sm:col-span-2"><Field id="survey-loan-term" label="Kỳ hạn (tháng)" value={form.loan} onChange={changeTerm} term />
                  <SurveyRange label="Điều chỉnh kỳ hạn vay" value={form.loan} min="1" max="600" step="1" onChange={changeTerm} /></div>
                {fromProfile && <p className="sm:col-span-2 text-sm text-muted-foreground" role="status">Đã nạp từ Hồ sơ cá nhân</p>}
                <MoneyField id="survey-income" label="Thu nhập hằng tháng (VNĐ)" value={income} onChange={(v) => setDtiEdits((old) => ({ ...old, income: v }))} />
                <MoneyField id="survey-expense" label="Chi phí sinh hoạt hằng tháng (VNĐ)" value={expense} onChange={(v) => setDtiEdits((old) => ({ ...old, expense: v }))} />
                <MoneyField id="survey-debt" label="Trả nợ hằng tháng hiện tại (VNĐ)" value={debt} onChange={(v) => setDtiEdits((old) => ({ ...old, debt: v }))} />
                <label className="survey-stress sm:col-span-2">
                  <input type="checkbox" checked={decimal(form.shock) === '2'} onChange={event => set('shock', event.target.checked ? '2' : '0')} />
                  Thử lãi suất tăng 2 điểm %
                </label>
                <details open={advancedDefaultOpen || undefined} className="survey-advanced sm:col-span-2">
                  <summary>Ngày giải ngân, ân hạn và tùy chỉnh nâng cao</summary>
                  <div className="space-y-3 pt-3">
                    <Field id="survey-shock" label="Giả định lãi suất tăng thêm (%)" value={form.shock} onChange={(v) => set('shock', v)} />
                    <Field id="survey-disbursement-date" label="Ngày giải ngân dự kiến (tính theo ngày thực tế)" value={form.disbursementDate} onChange={(v) => set('disbursementDate', v)} date />
                    <Field id="survey-first-payment-date" label="Ngày trả kỳ đầu (tùy chọn, cho ngày thực tế)" value={form.firstPaymentDate} onChange={(v) => set('firstPaymentDate', v)} date optional />
                    <Field id="survey-grace-months" label="Ân hạn gốc (tháng, nếu có)" value={form.gracePeriodMonths} onChange={(v) => set('gracePeriodMonths', v)} term min={0} optional termInfo="Ân hạn gốc" />
                    <Field id="survey-entity" label="Tên ngân hàng / tổ chức cần kiểm tra" value={form.entity} onChange={(v) => set('entity', v)}
                      hint="Dùng để đối chiếu giấy phép NHNN trước khi tính." freeText />
                  </div>
                </details>
              </>}
              {tab === 'invest' && <>
                <MoneyField id="survey-initial" label="Vốn ban đầu (VNĐ)" value={form.initial} onChange={(v) => set('initial', v)} />
                <MoneyField id="survey-contribution" label="Góp thêm mỗi tháng (VNĐ)" value={form.contribution} onChange={(v) => set('contribution', v)} />
                <Field id="survey-invest-term" label="Thời gian (tháng)" value={form.invest} onChange={(v) => set('invest', v)} term />
              </>}
              {tab === 'manual' && <>
                {importingManual && <p className="sm:col-span-2 text-sm" role="status">Đang nạp điều khoản từ Giám định…</p>}
                {manualAuditId && manualLoadError === manualAuditId && <p className="sm:col-span-2 text-sm text-destructive" role="alert">Chưa nạp được báo cáo giám định.</p>}
                {manualSource && !importingManual && <div className="rounded-lg border bg-accent/60 p-3 sm:col-span-2">
                  <Link className="text-sm font-medium underline" href={auditHref(manualSource.auditId)}>Điều khoản từ Giám định</Link>
                  {manualSource.values.earlySettlementFeeTiers && <ContractFeeTiers tiers={manualSource.values.earlySettlementFeeTiers} />}
                  <ContractMissingFields fields={manualSource.missingFields.filter(field => !field.startsWith('remaining'))} />
                </div>}
                <div className="flex flex-wrap gap-2 sm:col-span-2" role="group" aria-label="Mẫu so sánh khoản vay">
                  {manualPresets.map(preset => <Button key={preset.label} type="button" variant="outline" size="sm"
                    className="h-auto min-h-9 max-w-full justify-start whitespace-normal text-left"
                    onClick={() => { setIgnoredManualAuditId(handoff.auditId); setManualSource(undefined); setManualOffers(preset.offers) }}>{preset.label}</Button>)}
                </div>
                {manualOffers.map((item) => <ManualOfferFields key={item.id} item={item}
                  onChange={(updated) => setManualOffers((old) => old.map((offer) => offer.id === updated.id ? updated : offer))}
                  onRemove={manualOffers.length > 2 ? () => setManualOffers((old) => old.filter(({ id }) => id !== item.id)) : undefined} />)}
                <Button type="button" variant="outline" className="sm:col-span-2" disabled={manualOffers.length >= 4} onClick={() => {
                  const id = Math.max(...manualOffers.map(offer => offer.id)) + 1
                  const slot = ['Gói A', 'Gói B', 'Gói C', 'Gói D'].find((label) => !manualOffers.some((offer) => offer.label === label))
                  setManualOffers((old) => [...old, { ...manualDraft(id), label: slot ?? 'Gói ' + (id + 1) }])
                }}>Thêm phương án</Button>
              </>}
              <Button type="submit" className="sm:col-span-2" size="lg" disabled={loading || (tab === 'manual' && importingManual)}>
                {loading ? <Loader2 className="animate-spin" size={17} aria-hidden="true" /> : <Calculator size={17} aria-hidden="true" />}
                {loading ? 'Đang tính…' : 'Tính và xem phương án'}
              </Button>
            </CardContent>
          </Card>
          </fieldset>
        </form>}
        <div ref={resultsRef} className="survey-results-column">
        {tab === 'invest' && <div role="group" aria-label="Nhóm đầu tư" className="flex flex-wrap gap-2">
          {investmentFilters.map(([value, label]) => <Button key={value} type="button" size="sm" className="rounded-full"
            variant={investmentFilter === value ? 'default' : 'outline'} aria-pressed={investmentFilter === value}
            onClick={() => setInvestmentFilter(value)}>{label}</Button>)}
        </div>}
        {error && <p role="alert" className="rounded-xl border border-verdict-danger-border bg-verdict-danger-bg p-4 text-sm text-verdict-danger">{error}</p>}
        {result?.data.meta?.savedToHistory === false && <p role="status" className="text-sm text-muted-foreground">Kết quả chưa lưu được vào lịch sử.</p>}
        {result?.tab === 'loan' && result.data.meta?.catalogMatchNote && <p className="text-sm text-muted-foreground">{result.data.meta.catalogMatchNote}</p>}
        {result && <Results key={result.data.sessionId} result={result} investmentFilter={investmentFilter} loading={loading}
          onSwitchCategory={(nextCategory) => {
            setLoanUseCase('')
            setCategory(nextCategory)
            void executeLoanQuery({ productCategory: nextCategory, loanUseCase: '' })
          }} />}
        {!result && !restoring && tab !== 'goal' && tab !== 'refinance' && !error && <Card className="p-4 text-sm text-muted-foreground">
          {loading ? 'Đang tính phương án…' : 'Nhập thông số và bấm “Tính và xem phương án” để xem kết quả.'}
        </Card>}
        </div>
        </div>
        </div>
      </div>
      <aside className="min-w-0" aria-label="Hướng dẫn đọc phương án">
        <section className="survey-reading-guide">
          <h2>Cách đọc nhanh</h2>
          <p className="survey-guide-intro">{tab === 'goal' ? 'Đọc lần lượt phần tích lũy và phần vay.' : tab === 'invest' ? 'Ba điều cần đọc trước khi chọn cách tích lũy.' : 'Ba điều cần đối chiếu trước khi chọn một phương án vay.'}</p>
          <ol className="survey-guide-steps">
            {tab === 'goal' ? <>
              <li><span aria-hidden="true">01</span><div><h3>Giá mục tiêu</h3><p>Kết quả dự tính giá sau trượt giá và cộng chi phí lúc mua.</p></div></li>
              <li><span aria-hidden="true">02</span><div><h3>Sức trả nợ</h3><p>Phép tính dùng khoản trả đều khi lãi tăng 2 điểm phần trăm. Kỳ cuối có thể trả ít hơn. Tổng tiền trả nợ phải vừa dòng tiền và không quá 35% thu nhập.</p></div></li>
              <li><span aria-hidden="true">03</span><div><h3>Điều chỉnh kế hoạch</h3><p>Chọn tăng mức góp, dời thời điểm mua hoặc giảm giá mục tiêu.</p></div></li>
            </> : tab === 'invest' ? <>
              <li><span aria-hidden="true">01</span><div><h3>Lợi suất tham khảo</h3><p>Lợi suất quỹ mở có thể thay đổi. Kết quả mô phỏng không bảo đảm khoản nhận được.</p></div></li>
              <li><span aria-hidden="true">02</span><div><h3>Dòng tiền & kỳ hạn</h3><p>Đối chiếu số tiền góp đều, thời gian tích lũy và các kịch bản kết quả.</p></div></li>
              <li><span aria-hidden="true">03</span><div><h3>Nguồn & điều kiện</h3><p>Mở nguồn sản phẩm để kiểm tra mức công bố, điều kiện và phí trước khi quyết định.</p></div></li>
            </> : <>
              <li><span aria-hidden="true">01</span><div><h3>Chi phí thực</h3><p><strong>APR</strong> tính theo số tiền thực nhận và toàn bộ lịch trả, gồm cả các khoản phí được đưa vào phép tính.</p></div></li>
              <li><span aria-hidden="true">02</span><div><h3>Sức trả hằng tháng</h3><p><strong>DTI</strong> là phần thu nhập dùng trả nợ. Hãy xem cả khoản trả sau giai đoạn ưu đãi.</p></div></li>
              <li><span aria-hidden="true">03</span><div><h3>Độ tin cậy của nguồn</h3><p>Liên kết nguồn giúp bạn đối chiếu lãi và phí. Nguồn đáng tin chưa xác minh một lời mời vay cụ thể.</p></div></li>
            </>}
          </ol>
          <div className="survey-guide-footer"><p>Có hợp đồng hoặc lời mời vay cần kiểm tra?</p><Link href="/forensic">Mở Giám định <span aria-hidden="true">↗</span></Link></div>
        </section>
      </aside>
    </div>
  </main>
}

function Results({ result, investmentFilter, loading, onSwitchCategory }: {
  result: Result
  investmentFilter: InvestmentFilter
  loading?: boolean
  onSwitchCategory?: (category: SurveyLoanRequest['productCategory']) => void
}) {
  if (result.tab === 'invest' && result.queriedFilter !== 'ALL' && result.queriedFilter !== investmentFilter) {
    return <p role="status" className="text-sm text-muted-foreground">Bấm “Tính và xem phương án” để tra danh mục cho nhóm vừa chọn.</p>
  }
  if (!result.data.offers.length) {
    const status = result.tab === 'manual' ? undefined : result.data.meta?.catalogStatus
    const alt = result.tab === 'loan' ? result.data.meta?.alternativeCategory : undefined
    const noMatchReason = result.tab === 'loan' ? result.data.meta?.noMatchReason : undefined
    const checkedInstitution = result.tab === 'loan' ? result.data.meta?.checkedInstitution : undefined
    const message = status === 'CATALOG_UNAVAILABLE' ? 'Kho sản phẩm tạm thời không kết nối được.'
      : status === 'EMPTY_CATALOG' ? 'Danh mục hiện chưa có sản phẩm đang dùng trong nhóm này.'
        : noMatchReason ?? (status === 'NO_MATCH' ? 'Chưa có gói phù hợp. Hãy điều chỉnh số tiền, kỳ hạn hoặc chọn nhóm sản phẩm khác rồi tính lại.'
          : 'Chưa có gói phù hợp với số tiền và kỳ hạn đã nhập.')
    return <div role="status" className="space-y-3 rounded-xl border border-border bg-card p-5 text-sm">
      {checkedInstitution && <p className="text-xs font-medium text-muted-foreground">Đã xác minh giấy phép NHNN: {checkedInstitution.name}.</p>}
      <p>{message}</p>
      {alt && onSwitchCategory && <Button type="button" size="sm" disabled={loading} onClick={() => onSwitchCategory(alt.productCategory)}>
        Chuyển sang {alt.productCategory === 'SECURED_LOAN' ? 'Vay có tài sản bảo đảm' : 'Vay tín chấp'} (có {alt.matchingCount} gói phù hợp)
      </Button>}
    </div>
  }
  if (result.tab === 'invest') return <InvestmentResults result={result} filter={investmentFilter} />
  if (result.tab === 'manual') return <ManualResults result={result} />
  return <LoanResults result={result} />
}

function HighAprLink({ apr, amount, term, label }: { apr: string; amount: string; term: number; label: string }) {
  if (!hasHighApr(apr)) return null
  return <p className="flex flex-wrap items-center gap-2 pt-2 text-sm">
    <AlertTriangle aria-hidden="true" size={16} className="text-verdict-warning" />
    <Link className="font-semibold text-primary underline" href={handoffRoutes.surveyHighAprToForensic({
      amount, term, annualRatePct: apr, label: label.slice(0, 200),
    })}>Kiểm tra phương án APR trên 20% trong Giám định</Link>
  </p>
}

const dtiColors = { SAFE: chartColors.green, MODERATE: chartColors.amber, HIGH_PRESSURE: chartColors.red, CRITICAL_OVERLOAD: chartColors.red, UNAVAILABLE: chartColors.slate }

function LoanResults({ result }: { result: Extract<Result, { tab: 'loan' }> }) {
  const [open, setOpen] = useState(0)
  const askCopilot = useCopilotTrigger()
  const { data, amount, term, cashflow } = result
  const offer = data.offers[open]
  const dti = offer.dtiAssessment
  const checkedInstitution = data.meta?.checkedInstitution
  const matchesChecked = (institutionName: string) => {
    if (!checkedInstitution) return false
    const left = normalizeEntityLabel(institutionName)
    return left === normalizeEntityLabel(checkedInstitution.name) || left === normalizeEntityLabel(checkedInstitution.code)
  }
  return <div className="space-y-4">
    <dl className="survey-result-kpis">
      <div>
        <dt>Trả góp hàng tháng</dt><dd className="tabular-nums">{formatVnd(offer.monthlyPaymentFirstVnd)}</dd>
        <p>Lãi và phí <strong className="tabular-nums">{formatVnd(offer.totalInterestAndFeesVnd)}</strong></p>
      </div>
      <div>
        <dt>Dòng tiền còn lại</dt><dd className="tabular-nums" data-cash={dti?.disposableCashflowVnd.startsWith('-') ? 'negative' : 'positive'}>{formatVnd(dti?.disposableCashflowVnd)}</dd>
        {dti?.bestOfferDtiPct != null ? <>
          <p>DTI <strong className="tabular-nums">{formatRate(dti.bestOfferDtiPct)}</strong></p>
          <progress aria-label="Tỷ lệ thu nhập dùng trả nợ" className="dti-progress mt-2 block w-full" max="100"
            value={dti.bestOfferDtiPct} style={{ color: dtiColors[dti.riskBand] }} />
          <p>{dti.disclaimer}</p>
        </> : <p>Điền dòng tiền để tính tỷ lệ trả nợ.</p>}
      </div>
    </dl>
    <LoanAmortizationChart schedule={offer.schedule} stressSchedule={offer.stressSchedule} />
    {cashflow && dti && <CashflowStrip segments={[
      { label: 'Sinh hoạt', amount: cashflow.monthlyExpenseVnd, color: chartColors.amber },
      { label: 'Nợ hiện tại', amount: cashflow.existingDebtPaymentVnd, color: chartColors.red },
      { label: 'Nợ mới', amount: offer.monthlyPaymentFirstVnd, color: chartColors.navy },
      { label: 'Còn lại', amount: dti.disposableCashflowVnd, color: chartColors.green },
    ]} />}
    <LoanAprDtiChart offers={data.offers.map((item) => ({ label: item.productName, ...item }))}
      dtiPct={offer.dtiPct} selectedOffer={offer.productName} />
    <Card><CardHeader><CardTitle>Phương án từ danh mục</CardTitle>
      <CardDescription>Ưu tiên độ tin cậy của nguồn, sau đó xếp theo tiêu chí chi phí bạn chọn.</CardDescription>
      {checkedInstitution && <p className="text-xs font-medium text-primary">Đã xác minh giấy phép NHNN: {checkedInstitution.name}.</p>}
    </CardHeader>
      <CardContent className="space-y-3">{data.offers.map((item, index) => <div key={item.productId}
        className={`relative rounded-xl border p-4 [&_a]:relative [&_button:not([aria-pressed])]:relative ${open === index ? 'border-primary bg-accent/50' : 'border-border'}`}>
        <button type="button" aria-pressed={open === index} onClick={() => setOpen(index)} className="flex w-full flex-wrap justify-between gap-2 rounded text-left after:absolute after:inset-0 after:rounded-xl">
          <span><strong>{item.institutionName}</strong><span className="block text-sm text-muted-foreground">{item.productName}</span></span>
          <strong className="text-xl text-primary"><span className="tabular-nums">{formatVnd(item.monthlyPaymentFirstVnd)}</span> <span className="text-xs font-normal">/tháng</span></strong>
        </button>
        <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
          {matchesChecked(item.institutionName) && <Badge variant="secondary">Khớp tổ chức bạn kiểm tra</Badge>}
          <Badge variant={item.trustScore >= 90 ? 'safe' : 'warning'}>Uy tín {item.trustScore}/100</Badge>
          {item.fitScore != null && <Badge variant="outline">Phù hợp hồ sơ {item.fitScore}/100</Badge>}
          <span>Chi phí vay mỗi năm (APR) <TermInfo term="APR" /> <strong>{percent(item.effectiveAprPct)}%</strong></span>
          <span>Tổng trả {formatVnd(item.totalPayableVnd)}</span><span>Tổng chi phí {formatVnd(item.totalInterestAndFeesVnd)}</span>
          <Badge variant="outline">{rateLabels[item.rateType]}</Badge>
          <Badge variant="outline">{item.interestBasis === 'ACTUAL_365' ? 'Theo ngày thực tế/365' : 'Theo tháng/12'}</Badge>
          <Badge variant={item.formulaVerificationStatus === 'VERIFIED_FROM_BANK_EXAMPLE' ? 'safe' : 'outline'}>
            {item.formulaVerificationStatus === 'VERIFIED_FROM_BANK_EXAMPLE' ? 'Công thức đối chiếu từ ví dụ bên cho vay' : 'Công thức mô phỏng chuẩn'}
          </Badge>
          {item.rateValidUntil && <span className="text-xs text-muted-foreground">Hiệu lực đến {item.rateValidUntil}</span>}
          <a href={item.sourceUrl} target="_blank" rel="noreferrer" className="text-primary underline">{item.sourceLabel} · {formatCatalogDate(item.effectiveDate)}</a>
          {item.freshnessTier && <Badge variant="outline">{freshnessLabels[item.freshnessTier]}</Badge>}
        </div>
        {item.rateAssumption && <p className="mt-2 text-xs text-muted-foreground">{item.rateAssumption}</p>}
        {item.feeSummary && <p className="mt-1 text-xs text-muted-foreground">Phí trả trước gồm phí theo tỷ lệ {formatVnd(item.feeSummary.rateBasedVnd)} và phí cố định {formatVnd(item.feeSummary.fixedVnd)}.</p>}
        <HighAprLink apr={item.effectiveAprPct} amount={amount} term={term} label={item.productName} />
      </div>)}</CardContent>
    </Card>
    {offer.verificationReceipt && <p className="text-sm text-muted-foreground">{offer.verificationReceipt.dayCountNote}</p>}
    <Card><CardHeader><CardTitle>Lịch trả nợ của phương án đang chọn</CardTitle><CardDescription>{offer.productName}</CardDescription></CardHeader>
      <CardContent>
        <details className="mb-4 rounded-lg border border-border p-3">
          <summary className="cursor-pointer text-sm font-semibold">Điều khoản của gói đang xem</summary>
          <div className="space-y-2 pt-2 text-sm">
            {offer.earlySettlementFeeTiers?.length ? <ul className="space-y-1">
              {offer.earlySettlementFeeTiers.map((tier, index, tiers) => {
                const fromMonth = index ? tiers[index - 1].throughMonths + 1 : 1
                return fromMonth <= term && <li key={tier.throughMonths}>
                  Tháng {fromMonth}–{Math.min(tier.throughMonths, term)} · {percent(tier.ratePct)}% trên số tiền trả trước
                </li>
              })}
            </ul> : <p className="text-muted-foreground">Xem điều khoản hoặc hỏi bên cho vay về phí trả trước hạn.</p>}
            <Button type="button" variant="outline" size="sm" onClick={() => askCopilot({ route: '/survey', productId: offer.productId, surveySessionId: data.sessionId })}>
              Hỏi trợ lý về gói này
            </Button>
          </div>
        </details>
        <dl className="mb-4 grid gap-3 sm:grid-cols-3">
          <Metric label="Tiền thực nhận" value={formatVnd(offer.principalNetVnd)} />
          <Metric label="Phí trả trước" value={formatVnd(offer.upfrontFeeVnd)} />
          <Metric label="Tổng trả theo lịch" value={formatVnd(offer.totalPayableVnd)} />
        </dl>
        {offer.stressPaymentFirstVnd != null && <dl className="mb-4">
          <Metric label="Khoản trả tham chiếu sau ưu đãi hoặc khi lãi tăng 2 điểm %" value={formatVnd(offer.stressPaymentFirstVnd)} />
        </dl>}
        <dl className="mb-4 grid gap-3 sm:grid-cols-3">
          <Metric label="Tháng đầu" value={formatVnd(offer.monthlyPaymentFirstVnd)} />
          <Metric label="Tổng tiền lãi" value={formatVnd(offer.schedule.reduce((sum, row) => sum.add(row.interestVnd), new Decimal(0)).toFixed())} />
          <Metric label="APR" value={percent(offer.effectiveAprPct) + '%'} />
        </dl>
        <AmortizationTable key={offer.productId} offer={offer} />
      </CardContent>
    </Card>
    {data.aiExplanation && <Card><CardHeader><CardTitle>{data.meta?.degradedMode ? 'Nhận xét từ kết quả tính' : 'Nhận xét và đánh đổi từ AI'}</CardTitle></CardHeader>
      <CardContent className="space-y-2 text-sm"><p>{data.aiExplanation.summary}</p>
        <ul className="list-disc space-y-1 ps-5">{[...data.aiExplanation.tradeoffs, ...(data.aiExplanation.warnings ?? [])].map((item, i) => <li key={i}>{item}</li>)}</ul>
      </CardContent>
    </Card>}
  </div>
}

function AmortizationTable({ offer }: { offer: Extract<Result, { tab: 'loan' }>['data']['offers'][number] }) {
  const [showAll, setShowAll] = useState(false)
  const calendar = offer.interestBasis === 'ACTUAL_365'
  const headers = [...(calendar ? ['Ngày trả', 'Số ngày'] : []), 'Tháng', 'Khoản trả', 'Gốc', 'Lãi', 'Phí', 'Dư nợ còn lại']
  const amounts = (row: typeof offer.schedule[number]) => [row.paymentVnd, row.principalVnd, row.interestVnd, row.feeVnd ?? '0', row.remainingBalanceVnd]

  function downloadSchedule() {
    const rows = offer.schedule.map(row => [...(calendar ? [row.paymentDate ?? '', row.interestDays ?? ''] : []), row.month, ...amounts(row)])
    const csv = [headers, ...rows].map(row => row.join(',')).join('\r\n')
    const url = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }))
    const link = document.createElement('a')
    link.href = url
    link.download = 'lich-tra-no.csv'
    link.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  return <div className="space-y-2">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-semibold">Lịch trả nợ</h3>
      <Button type="button" variant="outline" size="sm" onClick={downloadSchedule} aria-label="Tải lịch trả nợ CSV">
        <Download size={15} aria-hidden="true" /> CSV
      </Button>
    </div>
    <div className="survey-amortization-table" role="region" aria-label="Lịch trả nợ theo tháng" tabIndex={0}>
      <table>
        <caption className="sr-only">Lịch trả nợ theo tháng của {offer.productName}</caption>
        <thead><tr>{headers.map(label => <th key={label} scope="col">{label}</th>)}</tr></thead>
        <tbody>{(showAll ? offer.schedule : offer.schedule.slice(0, 4)).map(row => <tr key={row.month}>
          {calendar && <><td className="tabular-nums">{row.paymentDate}</td><td className="tabular-nums">{row.interestDays}</td></>}
          <th scope="row" className="tabular-nums">{row.month}</th>
          {amounts(row).map((value, index) => <td className="tabular-nums" key={index}>{formatVnd(value)}</td>)}
        </tr>)}</tbody>
      </table>
    </div>
    {offer.schedule.length > 4 && <Button type="button" variant="ghost" size="sm" aria-expanded={showAll} onClick={() => setShowAll(!showAll)}>
      {showAll ? 'Thu gọn' : 'Xem toàn bộ lịch'}
    </Button>}
  </div>
}

function Metric({ label, value }: { label: string; value: string }) {
  return <div className="min-w-0 rounded-xl bg-muted/60 p-3"><dt className="text-xs text-muted-foreground">{label}</dt><dd className="mt-1 font-semibold tabular-nums [overflow-wrap:anywhere]">{value}</dd></div>
}

const scenarioLabels = [['conservative', 'Thận trọng'], ['base', 'Cơ sở'], ['optimistic', 'Tích cực']] as const

function InvestmentResults({ result, filter }: { result: Extract<Result, { tab: 'invest' }>; filter: InvestmentFilter }) {
  const { data, initial, term } = result
  const offers = data.offers.filter(({ productCategory }) => filter === 'ALL' || productCategory === filter)
  if (!offers.length) return <p role="status" className="rounded-xl border border-border bg-card p-5 text-sm">Chưa có phương án trong nhóm đầu tư đã chọn.</p>
  return <div className="min-w-0 space-y-4">
    <p className="text-sm text-muted-foreground">Lãi tiền gửi cá nhân được miễn thuế. Khi bán chứng chỉ quỹ mở, thuế thường là 0,1% giá bán. Phần nắm giữ đủ hai năm được miễn nếu đáp ứng điều kiện.</p>
    <InvestmentGrowthChart offers={offers} initial={initial} term={term} />
    <Card><CardHeader><CardTitle>So sánh đầu tư và tích lũy</CardTitle></CardHeader>
      <CardContent className="min-w-0 space-y-3">
        <div className="max-w-full overflow-x-auto rounded-lg border border-border focus-visible:outline-primary"
          role="region" aria-labelledby="investment-table-caption" tabIndex={0}>
          <table className="w-full min-w-[42rem] border-collapse text-left text-xs tabular-nums">
            <caption id="investment-table-caption" className="bg-muted px-3 py-2 text-left font-semibold">So sánh nhanh các kênh</caption>
            <thead className="border-b border-border bg-muted/60 text-muted-foreground"><tr>
              {['Kênh & Tổ chức', 'Lãi kỳ vọng', 'Vốn tự đóng', 'Phí & Thuế', 'Lãi ròng (+%)', 'Giá trị cuối kỳ'].map(label =>
                <th key={label} scope="col" className="px-3 py-2 font-semibold">{label}</th>)}
            </tr></thead>
            <tbody className="divide-y divide-border">
              {offers.map(({ productId, institutionName, productCategory, scenario }) => <tr key={productId}>
                <th scope="row" className="px-3 py-2 font-medium">{investmentLabels[productCategory]}<span className="block text-muted-foreground">{institutionName}</span></th>
                <td className="whitespace-nowrap px-3 py-2">{formatRate(scenario.annualReturnPct)}/năm</td>
                <td className="whitespace-nowrap px-3 py-2">{formatVnd(scenario.totalContributedVnd)}</td>
                <td className="whitespace-nowrap px-3 py-2">{formatVnd(new Decimal(scenario.sellFeeVnd).plus(scenario.taxVnd).toFixed())}</td>
                <td className="whitespace-nowrap px-3 py-2">{formatVnd(scenario.netProfitVnd)}
                  <span className="block text-muted-foreground">{formatInvestmentReturn(scenario.netProfitVnd, scenario.totalContributedVnd)}</span></td>
                <td className="whitespace-nowrap px-3 py-2 font-semibold">{formatVnd(scenario.netValueVnd)}</td>
              </tr>)}
            </tbody>
          </table>
        </div>
        {offers.map(({ productId, productName, productCategory, sourceLabel, sourceUrl, effectiveDate, freshnessTier, rateNote, scenario, scenarios }) =>
        <article key={productId} className="space-y-3 rounded-xl border p-4">
          <Badge variant="outline">{investmentLabels[productCategory]}</Badge>
          <h3 className="font-semibold">{productName} · {percent(scenario.annualReturnPct)}%/năm</h3>
          <dl className="grid gap-2 sm:grid-cols-3">
            <Metric label="Tiền mình góp" value={formatVnd(scenario.totalContributedVnd)} />
            <Metric label={'Lãi ròng (' + formatInvestmentReturn(scenario.netProfitVnd, scenario.totalContributedVnd) + ')'}
              value={formatVnd(scenario.netProfitVnd)} />
            <Metric label="Giá trị ròng cuối kỳ" value={formatVnd(scenario.netValueVnd)} />
          </dl>
          <p className="text-xs text-muted-foreground">{new Decimal(scenario.sellFeeVnd).plus(scenario.taxVnd).isZero()
            ? 'Phí & thuế: 0 đ' : <>Phí bán {formatVnd(scenario.sellFeeVnd)} · Thuế {formatVnd(scenario.taxVnd)}</>}</p>
          {scenarios && <dl className="grid grid-cols-3 gap-1.5 sm:gap-2" aria-label="Ba kịch bản quỹ mở">
            {scenarioLabels.map(([key, label]) => {
              const current = scenarios[key]
              return <div key={key} className="min-w-0 rounded-lg border p-1.5 text-xs sm:p-2">
                <dt className="font-medium">{label}</dt>
                <dd className="mt-1 font-semibold tabular-nums [overflow-wrap:anywhere]">{formatVnd(current.netValueVnd)}</dd>
                <dd className="mt-0.5 text-muted-foreground">{formatInvestmentReturn(current.netProfitVnd, current.totalContributedVnd)}</dd>
              </div>
            })}
          </dl>}
          <p className="text-sm text-muted-foreground">{sourceLabel} {formatCatalogDate(effectiveDate)}{freshnessTier && ' · ' + freshnessLabels[freshnessTier]} <a href={sourceUrl} target="_blank" rel="noreferrer" className="text-primary underline">Xem nguồn</a></p>
          {rateNote && <p className="text-xs text-muted-foreground">{rateNote}</p>}
        </article>)}</CardContent>
    </Card>
  </div>
}

function ManualResults({ result }: { result: Extract<Result, { tab: 'manual' }> }) {
  const [selectedIndex, setSelectedIndex] = useState(0)
  const offers = result.data.offers
  return <div className="min-w-0 space-y-4">
    <Card><CardHeader><CardTitle>So sánh số liệu bạn nhập</CardTitle>
      <CardDescription>Phí trả trước được khấu trừ khi giải ngân. Chọn một gói để xem lịch trả nợ.</CardDescription></CardHeader>
      <CardContent className="grid gap-3 sm:grid-cols-2">{offers.map((offer, i) => <article className="min-w-0 space-y-3 rounded-xl border p-3" key={i}>
        <h3><button type="button" aria-pressed={selectedIndex === i} onClick={() => setSelectedIndex(i)}
          className={`w-full break-words rounded px-2 py-1.5 text-left font-semibold ${selectedIndex === i ? 'bg-accent text-accent-foreground' : 'hover:bg-muted'}`}>
          {offer.label}
        </button></h3>
        <Badge variant="outline">{methodLabels[offer.calcMethod]}</Badge>
        <dl className="grid gap-2">
          <Metric label="Tiền thực nhận" value={formatVnd(offer.principalNetVnd)} />
          <Metric label="Phí trả trước" value={formatVnd(offer.upfrontFeeVnd)} />
          <Metric label="Khoản trả tháng đầu" value={formatVnd(offer.monthlyPaymentVnd)} />
          <Metric label="Phí quản lý mỗi tháng" value={formatVnd(offer.monthlyFeeVnd)} />
          <Metric label="Tổng trả theo lịch" value={formatVnd(offer.totalPayableVnd)} />
          <Metric label="APR" value={percent(offer.effectiveAprPct) + '%'} />
        </dl>
        {offer.earlySettlement && <section className="space-y-2 border-t pt-3">
          <h4 className="text-sm font-semibold">Tất toán vào tháng {offer.earlySettlement.month}</h4>
          <dl className="grid gap-2">
            <Metric label="Gốc còn lại sau kỳ trả" value={formatVnd(offer.earlySettlement.remainingPrincipalVnd)} />
            <Metric label="Phí tất toán" value={formatVnd(offer.earlySettlement.penaltyFeeVnd)} />
            <Metric label="Tổng đã trả đến khi tất toán" value={formatVnd(offer.earlySettlement.totalPaidUntilExitVnd)} />
            <Metric label="APR khi tất toán" value={percent(offer.earlySettlement.effectiveAprAtExitPct) + '%'} />
          </dl>
        </section>}
        {result.inputs[i] && <HighAprLink apr={offer.effectiveAprPct} amount={result.inputs[i].principalVnd} term={result.inputs[i].termMonths} label={offer.label} />}
      </article>)}</CardContent>
    </Card>
    <LoanAprDtiChart offers={offers.map((offer, index) => ({
      ...offer,
      nominalRatePct: result.inputs[index]?.annualRatePct,
      interestBasis: result.inputs[index]?.interestBasis ?? offer.interestBasis,
    }))} manual />
    <LoanAmortizationChart schedule={offers[selectedIndex].schedule} />
  </div>
}
