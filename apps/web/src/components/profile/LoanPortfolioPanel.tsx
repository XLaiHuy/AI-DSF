'use client'

import { ContractXRayResponseSchema, ManualFromAuditResponseSchema, UserLoanAccountInputSchema, UserLoanAccountSchema,
  UserLoanAccountsSchema, type ManualFromAuditResponse, type UserLoanAccount, type UserLoanAccountInput } from '@fincopilot/shared-types'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { Button, Card } from '@/components/ui'
import { apiClient } from '@/lib/api-client'
import { formatVnd, profileQuery, requestError } from '@/lib/workspace-data'
import { DebtPayoffOptimizerCard, PortfolioStressCard } from './PortfolioCalculators'
import { formMoney, formMonths, formText, portfolioFieldStyle, portfolioLabelStyle, PortfolioItemActions, PortfolioMoneyField } from './PortfolioFields'

const rateTypes = { FIXED: 'Cố định', FLOATING: 'Thả nổi', PROMO_THEN_FLOATING: 'Ưu đãi rồi thả nổi' }
const methods = { REDUCING_BALANCE: 'Trả góp đều', DECLINING_PRINCIPAL: 'Gốc trả đều', FLAT_RATE: 'Lãi trên dư nợ ban đầu' }
const categories = { UNSECURED_LOAN: 'Vay tín chấp', SECURED_LOAN: 'Vay có tài sản bảo đảm' }

function LoanForm({ loan, source, sourceTiers, busy, onSave, cancel }: {
  loan?: UserLoanAccount; source?: ManualFromAuditResponse; sourceTiers?: UserLoanAccount['earlySettlementFeeTiers']
  busy: boolean; onSave: (values: UserLoanAccountInput) => void; cancel?: () => void
}) {
  const [rateType, setRateType] = useState(loan?.rateType ?? 'FIXED')
  const [method, setMethod] = useState(loan?.calcMethod ?? source?.values.calcMethod ?? 'REDUCING_BALANCE')
  const [tiers, setTiers] = useState(() => (loan?.earlySettlementFeeTiers ?? sourceTiers ?? []).map(tier => ({ ...tier, throughMonths: String(tier.throughMonths) })))
  const [error, setError] = useState('')
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const percent = (key: string) => formText(form, key).replace(',', '.')
    const checked = UserLoanAccountInputSchema.safeParse({
      sourceAuditId: source?.auditId ?? loan?.sourceAuditId,
      label: formText(form, 'label'), institutionName: formText(form, 'institutionName') || null,
      remainingPrincipalVnd: formMoney(form, 'principal'), remainingTermMonths: formMonths(form, 'remainingTerm'),
      annualRatePct: percent('annualRate'), rateType,
      loanCategory: formText(form, 'category'), calcMethod: method, interestBasis: formText(form, 'basis'),
      flatInterestBaseVnd: formMoney(form, 'flatBase') || null,
      elapsedMonths: formMonths(form, 'elapsed') ?? 0, disbursementDate: formText(form, 'disbursement') || null,
      promoRemainingMonths: rateType === 'PROMO_THEN_FLOATING' ? formMonths(form, 'promo') : null,
      postPromoAnnualRatePct: rateType === 'PROMO_THEN_FLOATING' ? percent('postPromo') : null,
      monthlyFeeVnd: formMoney(form, 'monthlyFee') || '0', earlySettlementFeePct: percent('exitFee') || '0',
      minPrepaymentFeeVnd: formMoney(form, 'minFee') || '0', nextPaymentDay: formMonths(form, 'paymentDay') ?? null,
      earlySettlementFeeTiers: tiers.length ? tiers.map(tier => ({
        throughMonths: Number(tier.throughMonths), ratePct: tier.ratePct.replace(',', '.'),
      })) : null,
    })
    if (!checked.success) { setError('Kiểm tra số tiền, lãi suất, số tháng và thứ tự các bậc phí.'); return }
    setError('')
    onSave(checked.data)
  }
  return <Card className="p-4">
    <h3 className="mb-3 text-base font-semibold">{loan ? 'Sửa khoản vay' : 'Thêm khoản vay'}</h3>
    {source && <p className="mb-3 text-sm text-muted-foreground">Đã nạp điều khoản từ Giám định. Nhập dư nợ, lãi suất hiện tại và số tháng còn lại theo sao kê.</p>}
    <form onSubmit={submit} noValidate>
      <fieldset disabled={busy} className="space-y-3">
        <label className={portfolioLabelStyle}>Tên khoản vay / ngân hàng
          <input name="label" defaultValue={loan?.label ?? source?.values.label} required maxLength={120} className={portfolioFieldStyle} />
        </label>
        <PortfolioMoneyField name="principal" label="Dư nợ còn lại (VNĐ)" value={loan?.remainingPrincipalVnd} required />
        <fieldset className="grid gap-2 sm:grid-cols-2">
          <legend className="mb-1 text-sm font-medium">Lãi suất và thời hạn còn lại</legend>
          <label className={portfolioLabelStyle}>Lãi suất (%/năm)
            <input name="annualRate" defaultValue={loan?.annualRatePct} inputMode="decimal" required maxLength={8} className={portfolioFieldStyle} />
          </label>
          <label className={portfolioLabelStyle}>Số tháng còn lại
            <input name="remainingTerm" type="number" min={1} max={600} defaultValue={loan?.remainingTermMonths} required className={portfolioFieldStyle} />
          </label>
        </fieldset>
        <details className="rounded-lg border border-border px-3 py-2">
          <summary className="cursor-pointer text-sm font-medium">Điều khoản và phí</summary>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <label className={portfolioLabelStyle}>Bên cho vay
              <input name="institutionName" defaultValue={loan?.institutionName ?? source?.values.label ?? ''} maxLength={160} className={portfolioFieldStyle} />
            </label>
            <label className={portfolioLabelStyle}>Loại khoản vay
              <select name="category" defaultValue={loan?.loanCategory ?? 'UNSECURED_LOAN'} className={portfolioFieldStyle}>
                {Object.entries(categories).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
            <label className={portfolioLabelStyle}>Loại lãi suất
              <select value={rateType} onChange={event => setRateType(event.target.value as typeof rateType)} className={portfolioFieldStyle}>
                {Object.entries(rateTypes).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
            <label className={portfolioLabelStyle}>Cách trả gốc và lãi
              <select value={method} onChange={event => setMethod(event.target.value as typeof method)} className={portfolioFieldStyle}>
                {Object.entries(methods).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
            {method === 'FLAT_RATE' && <PortfolioMoneyField name="flatBase" label="Số tiền vay ban đầu (VNĐ)" value={loan?.flatInterestBaseVnd ?? source?.values.principalVnd ?? ''} />}
            {rateType === 'PROMO_THEN_FLOATING' && <>
              <label className={portfolioLabelStyle}>Số tháng ưu đãi còn lại
                <input name="promo" type="number" min={0} max={600} defaultValue={loan?.promoRemainingMonths ?? ''} required className={portfolioFieldStyle} />
              </label>
              <label className={portfolioLabelStyle}>Lãi sau ưu đãi (%/năm)
                <input name="postPromo" inputMode="decimal" defaultValue={loan?.postPromoAnnualRatePct ?? source?.values.floatingRatePct ?? ''} required maxLength={8} className={portfolioFieldStyle} />
              </label>
            </>}
            <label className={portfolioLabelStyle}>Cơ sở tính lãi
              <select name="basis" defaultValue={loan?.interestBasis ?? source?.values.interestBasis ?? 'MONTHLY_12'} className={portfolioFieldStyle}>
                <option value="MONTHLY_12">Theo tháng</option><option value="ACTUAL_365">Ngày thực tế / 365</option>
              </select>
            </label>
            <label className={portfolioLabelStyle}>Ngày giải ngân
              <input name="disbursement" type="date" defaultValue={loan?.disbursementDate ?? source?.values.disbursementDate ?? ''} className={portfolioFieldStyle} />
            </label>
            <label className={portfolioLabelStyle}>Đã trả (tháng)
              <input name="elapsed" type="number" min={0} max={599} defaultValue={loan?.elapsedMonths} className={portfolioFieldStyle} />
            </label>
            <label className={portfolioLabelStyle}>Ngày trả trong tháng
              <input name="paymentDay" type="number" min={1} max={31} defaultValue={loan?.nextPaymentDay ?? ''} className={portfolioFieldStyle} />
            </label>
            <PortfolioMoneyField name="monthlyFee" label="Phí mỗi tháng (VNĐ)" value={loan?.monthlyFeeVnd} />
            <label className={portfolioLabelStyle}>Phí trả trước hạn (%)
              <input name="exitFee" inputMode="decimal" defaultValue={loan?.earlySettlementFeePct ?? source?.values.earlySettlementFeePct} maxLength={8} className={portfolioFieldStyle} />
            </label>
            <PortfolioMoneyField name="minFee" label="Phí trả trước tối thiểu (VNĐ)" value={loan?.minPrepaymentFeeVnd} />
          </div>
          <fieldset className="mt-3 space-y-2">
            <legend className="text-sm font-medium">Bậc phí theo tháng kể từ giải ngân</legend>
            {tiers.map((tier, index) => <div key={index} className="grid items-end gap-2 sm:grid-cols-[1fr_1fr_auto]">
              <label className={portfolioLabelStyle}>Đến tháng
                <input className={portfolioFieldStyle} type="number" min={1} max={600} required value={tier.throughMonths}
                  onChange={event => setTiers(current => current.map((item, i) => i === index ? { ...item, throughMonths: event.target.value } : item))} />
              </label>
              <label className={portfolioLabelStyle}>Phí (%)
                <input className={portfolioFieldStyle} inputMode="decimal" required value={tier.ratePct}
                  onChange={event => setTiers(current => current.map((item, i) => i === index ? { ...item, ratePct: event.target.value } : item))} />
              </label>
              <Button type="button" variant="ghost" size="sm" onClick={() => setTiers(current => current.filter((_, i) => i !== index))}>Bỏ bậc</Button>
            </div>)}
            <Button type="button" variant="outline" size="sm" disabled={tiers.length >= 12}
              onClick={() => setTiers(current => [...current, { throughMonths: '', ratePct: '' }])}>Thêm bậc phí</Button>
          </fieldset>
        </details>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <div className="flex flex-wrap gap-2"><Button type="submit">{busy ? 'Đang lưu…' : 'Lưu khoản vay'}</Button>
          {cancel && <Button type="button" variant="outline" onClick={cancel}>Hủy sửa</Button>}</div>
      </fieldset>
    </form>
  </Card>
}

export function LoanPortfolioPanel({ userId, auditId }: { userId: string; auditId?: string }) {
  const cache = useQueryClient()
  const [editing, setEditing] = useState<UserLoanAccount>()
  const [revision, setRevision] = useState(0)
  const [importedAudit, setImportedAudit] = useState<string>()
  const source = useQuery({ queryKey: ['portfolio', userId, 'loan-audit', auditId], enabled: Boolean(auditId && auditId !== importedAudit),
    queryFn: async ({ signal }) => {
      const [manual, report] = await Promise.all([
        apiClient.get('/calculator/manual-from-audit/' + auditId, { schema: ManualFromAuditResponseSchema, signal }),
        apiClient.get('/forensic/audits/' + auditId + '/contract-xray', { schema: ContractXRayResponseSchema, signal }),
      ])
      return { manual, tiers: report.terms.earlySettlementFeeTiers?.value }
    }, retry: false })
  const queryKey = ['portfolio', userId, 'loans']
  const query = useQuery({ queryKey, queryFn: () => apiClient.get('/profile/loans', { schema: UserLoanAccountsSchema }) })
  const refresh = () => {
    void cache.invalidateQueries({ queryKey, exact: true })
    void cache.invalidateQueries({ queryKey: ['portfolio', userId, 'alerts'] })
    void cache.invalidateQueries({ queryKey: ['radar-spotlight', userId] })
    void cache.invalidateQueries({ queryKey: profileQuery.queryKey })
  }
  const save = useMutation({
    mutationFn: ({ edit, data }: { edit?: string; data: UserLoanAccountInput }) => edit
      ? apiClient.patch('/profile/loans/' + edit, data, { schema: UserLoanAccountSchema })
      : apiClient.post('/profile/loans', data, { schema: UserLoanAccountSchema }),
    onSuccess: (_, { data }) => { setImportedAudit(data.sourceAuditId ?? importedAudit); setEditing(undefined); setRevision(value => value + 1); refresh() },
  })
  const remove = useMutation({ mutationFn: (id: string) => apiClient.delete('/profile/loans/' + id),
    onSuccess: (_, id) => { if (editing?.id === id) setEditing(undefined); refresh() } })
  const busy = save.isPending || remove.isPending
  const loans = query.data?.loans ?? []
  const resultsKey = loans.map(loan => loan.id + loan.updatedAt).join(',')

  return <div className="space-y-4">
    <div className="space-y-1">
      <h3 className="text-lg font-semibold">Sổ vay</h3>
      {query.data && <p className="text-sm text-muted-foreground">{loans.length}/15 khoản vay · Nghĩa vụ tháng này {formatVnd(query.data.totalMonthlyDebtVnd)}</p>}
    </div>
    {query.isPending && <p role="status" className="text-sm">Đang tải Sổ vay…</p>}
    {query.isError && <Button type="button" variant="outline" onClick={() => void query.refetch()}>Tải lại Sổ vay</Button>}
    {(save.isError || remove.isError) && <p role="alert" className="text-sm text-destructive">{requestError(save.error ?? remove.error, 'Chưa cập nhật được Sổ vay.')}</p>}
    {save.isSuccess && <p role="status" className="text-sm text-verdict-safe">Đã lưu khoản vay.</p>}
    {auditId && source.isLoading && <p role="status" className="text-sm">Đang nạp điều khoản từ Giám định…</p>}
    {source.isError && <p role="alert" className="text-sm text-destructive">Chưa nạp được báo cáo giám định.</p>}
    {query.data && !source.isLoading && (editing || loans.length < 15) &&
      <LoanForm key={editing?.id ?? (auditId && auditId !== importedAudit ? auditId : revision)} loan={editing} busy={busy}
      source={!editing && auditId !== importedAudit ? source.data?.manual : undefined}
      sourceTiers={!editing && auditId !== importedAudit ? source.data?.tiers : undefined}
      onSave={data => save.mutate({ edit: editing?.id, data })} cancel={editing ? () => setEditing(undefined) : undefined} />}
    {query.data && !loans.length && <p className="text-sm text-muted-foreground">Chưa có khoản vay đang theo dõi.</p>}
    {loans.map(loan => <Card key={loan.id} className="flex flex-wrap items-center justify-between gap-3 p-3">
      <div className="min-w-0 break-words">
        <h4 className="font-semibold">{loan.label}</h4>
        <p className="text-sm text-muted-foreground">{formatVnd(loan.remainingPrincipalVnd)} · {loan.annualRatePct.replace('.', ',')}%/năm · {loan.remainingTermMonths} tháng</p>
      </div>
      <PortfolioItemActions label={loan.label} busy={busy} edit={() => setEditing(loan)} remove={() => remove.mutate(loan.id)} />
    </Card>)}
    {query.data && <details className="rounded-xl border border-border bg-card p-3">
      <summary className="cursor-pointer rounded-md px-1 py-2 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-ring">
        {loans.length ? 'Tính phương án trả nợ và thử sức chịu đựng' : 'Thử sức chịu đựng khi biến động'}
      </summary>
      <div className="mt-3 space-y-3">
        {loans.length > 0 && <DebtPayoffOptimizerCard key={'payoff:' + resultsKey} />}
        <PortfolioStressCard key={'stress:' + resultsKey} />
      </div>
    </details>}
  </div>
}
