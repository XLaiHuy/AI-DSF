'use client'

import {
  LoanCategory, SurveyRefinanceHandoffSchema, SurveyRefinanceResponseSchema, SurveyRefinanceTermsSchema,
  type SurveyRefinanceContract, type SurveyRefinanceHandoff, type SurveyRefinanceRequest, type SurveyRefinanceResponse,
} from '@fincopilot/shared-types'
import { useQueryClient } from '@tanstack/react-query'
import dynamic from 'next/dynamic'
import Link from 'next/link'
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { useWorkspaceField } from '@/components/layout/WorkspaceSessionContext'
import { Button, Card, CardContent, CardHeader, CardTitle } from '@/components/ui'
import { stripSpacedAmount } from '@/components/ui/money-input'
import { apiClient } from '@/lib/api-client'
import { auditHref, formatVnd, requestError, surveyHistoryQuery } from '@/lib/workspace-data'
import { decimal, Field, fieldStyle, methodLabels, MoneyField } from './SurveyFields'

import { refinanceDraft } from './survey-session'
import { ContractFeeTiers, ContractMissingFields } from './ContractMissingFields'
import { useSurveyResultScroll } from './useSurveyResultScroll'

const RefinanceBreakEvenChart = dynamic(() => import('@/components/charts/RefinanceBreakEvenChart').then((module) => module.RefinanceBreakEvenChart), { ssr: false })
const categories = { UNSECURED_LOAN: 'Vay tín chấp', SECURED_LOAN: 'Vay có tài sản bảo đảm' } as const
const percent = (value: string) => value.replace(/(\.\d*?[1-9])0+$/u, '$1').replace(/\.0+$/u, '').replace('.', ',') + '%/năm'
const feeRequired = 'Hợp đồng chưa nêu phí tất toán trước hạn. Vui lòng nhập mức phí (ví dụ 0 nếu miễn phí, hoặc 2–3%) trước khi tính phương án đổi khoản vay.'
const hasUnknownExitFee = (contract: SurveyRefinanceHandoff) =>
  contract.earlySettlementFeePct == null || contract.missingFields?.includes('earlySettlementFeePct')

export function RefinanceWorkspace({ sourceAuditId, restored, review }: {
  sourceAuditId?: string; restored?: SurveyRefinanceResponse; review?: boolean
}) {
  const [form, setForm] = useWorkspaceField('survey', 'refinanceForm')
  const [, setResults] = useWorkspaceField('survey', 'resultsByTab')
  const [loading, setLoading] = useState(Boolean(sourceAuditId && !restored))
  const [error, setError] = useState('')
  const [exitFeeError, setExitFeeError] = useState(false)
  const [selected, setSelected] = useState('')
  const [loaded, setLoaded] = useState<SurveyRefinanceHandoff>()
  const { resultsRef, submittedResult } = useSurveyResultScroll(restored)
  const request = useRef<AbortController | null>(null)
  const queryClient = useQueryClient()
  const source = restored?.currentContract ?? (loaded?.sourceAuditId === sourceAuditId ? loaded : undefined)
  const reviewRequired = review || Boolean(loaded && (loaded.earlySettlementFeeTiers || loaded.requiresCurrentTerms || hasUnknownExitFee(loaded)))
  const offer = restored?.offers.find((item) => item.productId === selected) ?? restored?.offers[0]
  const edit = <K extends keyof typeof form>(key: K) => (value: typeof form[K]) => setForm((previous) => ({ ...previous, [key]: value }))

  const calculate = useCallback(async (input: SurveyRefinanceRequest, controller: AbortController, submitted = false) => {
    request.current = controller
    setLoading(true)
    setError('')
    try {
      const result = await apiClient.post('/survey/refinance', input, { schema: SurveyRefinanceResponseSchema, signal: controller.signal })
      if (controller.signal.aborted) return
      if (submitted) submittedResult.current = result
      setResults(old => ({ ...old, refinance: result }))
      setForm(refinanceDraft(result.currentContract))
      setSelected('')
      if (result.meta.savedToHistory) void queryClient.invalidateQueries({ queryKey: surveyHistoryQuery.queryKey })
    } catch (failure) {
      if (!controller.signal.aborted) setError(requestError(failure, 'Chưa tính được phương án đổi khoản vay. Bạn có thể thử lại.'))
    } finally {
      if (request.current === controller && !controller.signal.aborted) {
        request.current = null
        setLoading(false)
      }
    }
  }, [queryClient, setForm, setResults, submittedResult])

  const loadedSource = restored?.currentContract.sourceAuditId
  useEffect(() => {
    const controller = new AbortController()
    if (sourceAuditId && sourceAuditId !== loadedSource) {
      queueMicrotask(() => {
        if (controller.signal.aborted) return
        setLoading(true)
        setError('')
        apiClient.get('/survey/refinance/from-audit/' + sourceAuditId, {
          schema: SurveyRefinanceHandoffSchema, signal: controller.signal,
        }).then(contract => {
          if (controller.signal.aborted) return
          if (!review && !contract.earlySettlementFeeTiers && !contract.requiresCurrentTerms && !hasUnknownExitFee(contract)) return calculate({ sourceAuditId }, controller)
          setLoaded(contract)
          const missing = new Set(contract.missingFields)
          setForm({ ...refinanceDraft(contract),
            principal: contract.requiresCurrentTerms || missing.has('remainingPrincipalVnd') ? '' : contract.remainingPrincipalVnd ?? '',
            months: contract.requiresCurrentTerms || missing.has('remainingTermMonths') ? '' : contract.remainingTermMonths?.toString() ?? '',
            rate: contract.requiresCurrentTerms || missing.has('annualRatePct') ? '' : contract.currentAnnualRatePct ?? '',
            exitFee: contract.requiresCurrentTerms || hasUnknownExitFee(contract) ? '' : contract.earlySettlementFeePct ?? '',
            ...(contract.requiresCurrentTerms && { promoMonths: '', postPromoRate: '' }),
          })
        }).catch(failure => {
          if (!controller.signal.aborted) setError(requestError(failure, 'Chưa nạp được hợp đồng từ Giám định.'))
        }).finally(() => { if (!controller.signal.aborted) setLoading(false) })
      })
    }
    return () => {
      controller.abort()
      request.current?.abort()
      request.current = null
    }
  }, [calculate, sourceAuditId, loadedSource, review, setForm])

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (request.current) return
    const exitFee = decimal(form.exitFee)
    if (!exitFee) {
      setExitFeeError(true)
      return
    }
    const checked = SurveyRefinanceTermsSchema.safeParse({
      remainingPrincipalVnd: stripSpacedAmount(form.principal), remainingTermMonths: Number(form.months),
      currentAnnualRatePct: decimal(form.rate), currentCalcMethod: form.method,
      currentFlatInterestBaseVnd: form.method === 'FLAT_RATE' ? stripSpacedAmount(form.flatBase) || undefined : undefined,
      currentMonthlyFeeVnd: stripSpacedAmount(form.monthlyFee) || '0', earlySettlementFeePct: exitFee,
      minPrepaymentFeeVnd: stripSpacedAmount(form.minExitFee) || undefined,
      currentLaterRate: form.promoMonths || form.postPromoRate
        ? { afterMonths: Number(form.promoMonths), annualRatePct: decimal(form.postPromoRate) } : undefined,
      currentInterestBasis: form.basis === 'ACTUAL_365' ? form.basis : undefined,
      comparisonDate: form.comparisonDate || undefined,
      productCategory: form.category, newTermMonths: form.newMonths ? Number(form.newMonths) : undefined,
    })
    if (!checked.success) {
      setError('Nhập số tiền còn nợ, lãi suất và kỳ hạn hợp lệ trước khi tính.')
      return
    }
    const sourceAuditId = source?.sourceAuditId
    void calculate(sourceAuditId ? { ...checked.data, sourceAuditId } : checked.data, new AbortController(), true)
  }

  return <section className="survey-two-column" aria-label="Đổi khoản vay / Đảo nợ">
    <div className="min-w-0 space-y-4">
    {source?.sourceAuditId && <div className="rounded-xl border bg-accent/60 p-4 text-sm">
      <p className="font-semibold">Đã nạp hợp đồng từ Giám định</p>
      <p className="mt-1 [overflow-wrap:anywhere]">{source.claimedEntityName && <>{source.claimedEntityName} · </>}
        <Link className="underline" href={auditHref(source.sourceAuditId)}>Xem báo cáo nguồn</Link>
        {source.referenceAprPct && <> · Chi phí vay quy đổi {percent(source.referenceAprPct)}</>}
      </p>
      <p className="mt-2">{reviewRequired ? 'Nhập thông tin hiện tại theo sao kê hoặc xác nhận của bên cho vay.' :
        'Số tiền và kỳ hạn lấy từ hợp đồng. Kiểm tra dư nợ, số tháng còn lại và phí tất toán trước khi dùng kết quả.'}</p>
      {loaded?.currentLaterRate && <p className="mt-2">
        Hợp đồng ghi ưu đãi {loaded.currentLaterRate.afterMonths} tháng, sau đó {percent(loaded.currentLaterRate.annualRatePct)}.
        Nhập mốc đổi lãi nếu ưu đãi còn hiệu lực.
      </p>}
      {loaded?.earlySettlementFeeTiers && <ContractFeeTiers tiers={loaded.earlySettlementFeeTiers} />}
      <ContractMissingFields fields={(source.missingFields ?? []).filter(field =>
        ['remainingPrincipalVnd', 'remainingTermMonths', 'annualRatePct', 'earlySettlementFeePct', 'interestBasis', 'calcMethod'].includes(field))} />
      {source.rateIsEstimate && <p className="mt-2 font-medium">Lãi suất hoặc cách tính lãi đang được ước tính từ báo cáo. Hãy đối chiếu các mục này với hợp đồng.</p>}
    </div>}
    <Card>
      <CardHeader><CardTitle>Khoản vay hiện tại</CardTitle></CardHeader>
      <CardContent>
        <form onSubmit={submit}>
          <fieldset disabled={loading} className="grid min-w-0 gap-4 sm:grid-cols-2">
            <legend className="sr-only">Thông tin hợp đồng để so sánh</legend>
            <MoneyField id="refinance-principal" label="Số tiền gốc còn nợ (VNĐ)" value={form.principal} onChange={edit('principal')} />
            <Field id="refinance-term" label="Kỳ hạn còn lại (tháng)" value={form.months} onChange={edit('months')} term />
            <Field id="refinance-rate" label="Lãi suất hiện tại (%/năm)" value={form.rate} onChange={edit('rate')} />
            <label className="min-w-0 space-y-1.5 text-sm font-medium">Cách tính lãi
              <select className={fieldStyle} value={form.method} onChange={({ target }) => edit('method')(target.value as typeof form.method)}>
                {Object.entries(methodLabels).map(([method, label]) => <option key={method} value={method}>{label}</option>)}
              </select>
            </label>
            {form.method === 'FLAT_RATE' && <div className="space-y-1.5">
              <MoneyField id="refinance-flat-base" label="Số tiền vay ban đầu (VNĐ)" value={form.flatBase} onChange={edit('flatBase')} />
              <p className="text-xs text-muted-foreground">Lãi phẳng tính trên khoản vay ban đầu. Nếu bỏ trống, phép tính dùng phần gốc còn nợ.</p>
            </div>}
            <MoneyField id="refinance-monthly-fee" label="Phí mỗi tháng (VNĐ)" value={form.monthlyFee} onChange={edit('monthlyFee')} />
            <div>
              <Field id="refinance-exit" label="Phí tất toán (% dư nợ)" value={form.exitFee}
                onChange={(value) => { edit('exitFee')(value); setExitFeeError(false) }}
                hint={!form.exitFee && loaded && hasUnknownExitFee(loaded) ? feeRequired : undefined} />
              {exitFeeError && <p role="alert" className="mt-1 text-sm text-verdict-danger">
                Nhập phí tất toán trước hạn. Nhập 0 nếu bạn đã xác nhận được miễn phí.
              </p>}
            </div>
            <label className="min-w-0 space-y-1.5 text-sm font-medium">Loại khoản vay mới
              <select className={fieldStyle} value={form.category} onChange={({ target }) => edit('category')(LoanCategory.parse(target.value))}>
                {Object.entries(categories).map(([category, label]) => <option key={category} value={category}>{label}</option>)}
              </select>
            </label>
            <Field id="refinance-new-term" label="Kỳ hạn mới (tháng, tùy chọn)" value={form.newMonths} onChange={edit('newMonths')} term optional />
            <details className="rounded-lg border border-border p-3 sm:col-span-2">
              <summary className="cursor-pointer text-sm font-medium">Hết ưu đãi, phí tối thiểu và ngày tính</summary>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <Field id="refinance-promo-term" label="Số tháng ưu đãi còn lại" value={form.promoMonths} onChange={edit('promoMonths')} term optional />
                <Field id="refinance-later-rate" label="Lãi sau ưu đãi (%/năm)" value={form.postPromoRate} onChange={edit('postPromoRate')} optional />
                <MoneyField id="refinance-minimum-fee" label="Phí tất toán tối thiểu (VNĐ)" value={form.minExitFee} onChange={edit('minExitFee')} />
                <label className="min-w-0 space-y-1.5 text-sm font-medium">Cơ sở tính lãi hiện tại
                  <select className={fieldStyle} value={form.basis} onChange={event => edit('basis')(event.target.value as typeof form.basis)}>
                    <option value="MONTHLY_12">Theo tháng</option><option value="ACTUAL_365">Ngày thực tế / 365</option>
                  </select>
                </label>
                <Field id="refinance-date" label="Ngày dự kiến đổi khoản vay" value={form.comparisonDate} onChange={edit('comparisonDate')} date optional />
              </div>
            </details>
            <Button type="submit" className="sm:col-span-2">{loading ? 'Đang đối chiếu…' : 'So sánh khoản vay'}</Button>
          </fieldset>
        </form>
      </CardContent>
    </Card>
    </div>
    <div ref={resultsRef} className="survey-results-column">
    {loading && <p role="status" className="text-sm text-muted-foreground">Đang tính chi phí giữ và đổi khoản vay.</p>}
    {error && <p role="alert" className="rounded-xl border border-verdict-danger-border bg-verdict-danger-bg p-4 text-sm text-verdict-danger">{error}</p>}
    {restored && <Card>
      <CardHeader><CardTitle>Đối chiếu với ngân hàng có giấy phép</CardTitle></CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm" aria-live="polite">{restored.bestOptionSummary}</p>
        {restored.offers.length > 0 && <p className="text-sm text-muted-foreground">Kết quả dựa trên lãi và phí trong danh mục. Hỏi ngân hàng về điều kiện dùng khoản vay mới để trả nợ cũ và mức lãi áp dụng cho bạn.</p>}
        {restored.meta.catalogStatus === 'CATALOG_UNAVAILABLE' && <p className="text-sm">Chưa kết nối được danh mục. Bạn có thể tính lại.</p>}
        {restored.meta.savedToHistory === false && <p role="status" className="text-sm">Kết quả chưa lưu được vào lịch sử.</p>}
        {!!restored.offers.length && <div role="group" aria-label="Gói vay ngân hàng" className="grid gap-2 sm:grid-cols-3">
          {restored.offers.map((item) => <Button type="button" key={item.productId} data-testid="refinance-bank"
            className="h-auto min-h-11 w-full whitespace-normal text-left [overflow-wrap:anywhere]"
            variant={offer?.productId === item.productId ? 'default' : 'outline'} aria-pressed={offer?.productId === item.productId}
            onClick={() => setSelected(item.productId)}>{item.institutionName}</Button>)}
        </div>}
        {offer && <RefinanceOffer key={offer.productId} offer={offer} contract={restored.currentContract} />}
      </CardContent>
    </Card>}
    {!restored && !loading && !error && <Card className="p-4 text-sm text-muted-foreground">
      Nhập thông tin khoản vay hiện tại để đối chiếu chi phí và thời điểm hòa vốn.
    </Card>}
    </div>
  </section>
}

function RefinanceOffer({ offer, contract }: {
  offer: SurveyRefinanceResponse['offers'][number]; contract: SurveyRefinanceContract
}) {
  const value = offer.result
  const rows = [
    ['Cách tính lãi', methodLabels[contract.currentCalcMethod], methodLabels[offer.calcMethod]],
    ['Lãi suất tính thử', percent(contract.currentAnnualRatePct), percent(offer.newAnnualRatePct)],
    ['Thời gian trả', contract.remainingTermMonths + ' tháng', offer.newTermMonths + ' tháng'],
    ['Kỳ trả đầu tiên', formatVnd(value.currentMonthlyPaymentVnd), formatVnd(value.newMonthlyPaymentVnd)],
    ['Tổng tiền trả theo lịch', formatVnd(value.currentTotalRemainingPayableVnd), formatVnd(value.newTotalPayableVnd)],
  ]
  const metrics = [
    ['Phí tất toán', formatVnd(value.earlySettlementPenaltyVnd)],
    ['Phí trả trước khoản mới', formatVnd(value.newUpfrontFeeVnd)],
    ['Chi phí chuyển đổi', formatVnd(value.totalSwitchCostVnd)],
    ['Tiết kiệm kỳ đầu tiên', formatVnd(value.monthlySavingsVnd)],
    ['Tổng tiền tiết kiệm ròng', formatVnd(value.netSavingsVnd)],
    ['Điểm hòa vốn', value.breakEvenMonth === null ? 'Không hòa vốn' : 'Hòa vốn sau ' + value.breakEvenMonth + ' tháng'],
  ]
  return <div className="space-y-4">
    <div className="text-sm [overflow-wrap:anywhere]">
      <h3 className="text-lg font-semibold">{offer.productName}</h3>
      <p className="mt-1 text-muted-foreground">{offer.sourceLabel} · Dữ liệu lưu ngày <time dateTime={offer.effectiveDate}>{offer.effectiveDate.split('-').reverse().join('/')}</time></p>
      <a href={offer.sourceUrl} target="_blank" rel="noreferrer" className="font-medium underline">Xem nguồn niêm yết</a>
      {offer.newLaterRate && <p className="mt-1">Sau {offer.newLaterRate.afterMonths} tháng, mô phỏng dùng mức {percent(offer.newLaterRate.annualRatePct)}.</p>}
      {offer.rateType === 'FLOATING' && <p className="mt-1">Mô phỏng dùng mức thả nổi cao nhất trong khoảng lãi suất niêm yết.</p>}
      {value.settlementNote && <p className="mt-1 text-muted-foreground">{value.settlementNote}</p>}
    </div>
    <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3">
      {metrics.map(([label, amount]) => <div key={label} className="min-w-0 rounded-lg bg-muted/60 p-2.5">
        <dt className="text-xs text-muted-foreground">{label}</dt><dd className="mt-1 font-semibold tabular-nums [overflow-wrap:anywhere]">{amount}</dd>
      </div>)}
    </dl>
    {value.breakEvenMonth === null && <p className="text-sm">Chưa nên đổi khoản vay theo số liệu đã nhập. Sau khi tính phí chuyển đổi, phương án này không tiết kiệm được.</p>}
    <table className="w-full table-fixed border-collapse text-left text-xs [overflow-wrap:anywhere] sm:text-sm">
      <caption className="pb-2 text-left font-semibold">So sánh hai lịch trả</caption>
      <thead><tr className="border-b"><th scope="col" className="py-2 pe-1">Khoản mục</th><th scope="col" className="py-2 pe-1">Giữ hợp đồng</th><th scope="col" className="py-2">Đổi khoản vay</th></tr></thead>
      <tbody>{rows.map(([label, before, after]) => <tr key={label} className="border-b align-top">
        <th scope="row" className="py-2 pe-1 font-medium">{label}</th><td className="py-2 pe-1">{before}</td><td className="py-2">{after}</td>
      </tr>)}</tbody>
    </table>
    <RefinanceBreakEvenChart points={value.comparisonPoints} month={value.breakEvenMonth} />
  </div>
}
