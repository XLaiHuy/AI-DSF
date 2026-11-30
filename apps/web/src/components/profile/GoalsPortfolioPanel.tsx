'use client'

import { UserFinancialGoalInputSchema, UserFinancialGoalSchema, UserFinancialGoalsSchema, type UserFinancialGoal, type UserFinancialGoalInput } from '@fincopilot/shared-types'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { Button, Card } from '@/components/ui'
import { apiClient } from '@/lib/api-client'
import { formatVnd, requestError } from '@/lib/workspace-data'
import { formMoney, formMonths, formText, portfolioFieldStyle, portfolioLabelStyle, PortfolioItemActions, PortfolioMoneyField } from './PortfolioFields'

const goalTypes = { HOME: 'Mua nhà', AUTO: 'Mua xe', HOME_RENOVATION: 'Sửa nhà', BUSINESS: 'Vốn kinh doanh',
  EDUCATION: 'Học tập', EMERGENCY: 'Quỹ dự phòng', CUSTOM: 'Mục tiêu riêng' }

export function GoalsPortfolioPanel({ userId }: { userId: string }) {
  const cache = useQueryClient()
  const [selected, setSelected] = useState<UserFinancialGoal>()
  const [revision, setRevision] = useState(0)
  const [error, setError] = useState('')
  const queryKey = ['portfolio', userId, 'goals']
  const query = useQuery({ queryKey, queryFn: () => apiClient.get('/profile/goals', { schema: UserFinancialGoalsSchema }) })
  const refresh = () => {
    void cache.invalidateQueries({ queryKey: ['radar-spotlight', userId] })
    return cache.invalidateQueries({ queryKey })
  }
  const save = useMutation({
    mutationFn: ({ edit, data }: { edit?: string; data: UserFinancialGoalInput }) => edit
      ? apiClient.patch('/profile/goals/' + edit, data, { schema: UserFinancialGoalSchema })
      : apiClient.post('/profile/goals', data, { schema: UserFinancialGoalSchema }),
    onSuccess: async () => { setSelected(undefined); setRevision(value => value + 1); await refresh() },
  })
  const remove = useMutation({ mutationFn: (id: string) => apiClient.delete('/profile/goals/' + id),
    onSuccess: async (_, id) => { if (selected?.id === id) setSelected(undefined); await refresh() } })
  const busy = save.isPending || remove.isPending
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const checked = UserFinancialGoalInputSchema.safeParse({
      title: formText(data, 'title'), goalType: formText(data, 'kind'), targetAmountVnd: formMoney(data, 'target'),
      currentSavedVnd: formMoney(data, 'saved') || '0', monthlyContributionVnd: formMoney(data, 'monthly') || '0',
      targetMonths: formMonths(data, 'months'), expectedReturnPct: formText(data, 'return').replace(',', '.') || '0',
      maxLoanSharePct: formText(data, 'share').replace(',', '.') || null,
    })
    if (!checked.success) { setError('Kiểm tra số tiền, thời hạn và mức phần trăm.'); return }
    setError('')
    save.mutate({ edit: selected?.id, data: checked.data })
  }
  return <div className="space-y-4">
    <h3 className="text-lg font-semibold">Mục tiêu của tôi</h3>
    <Card className="p-4">
      <h4 className="mb-3 text-base font-semibold">{selected ? 'Sửa mục tiêu' : 'Thêm mục tiêu'}</h4>
      <form key={selected?.id ?? revision} onSubmit={submit}>
        <fieldset className="space-y-3" disabled={busy}>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className={portfolioLabelStyle}>Tên mục tiêu
              <input name="title" className={portfolioFieldStyle} defaultValue={selected?.title} maxLength={120} required />
            </label>
            <label className={portfolioLabelStyle}>Loại mục tiêu
              <select name="kind" className={portfolioFieldStyle} defaultValue={selected?.goalType ?? 'CUSTOM'}>
                {Object.entries(goalTypes).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
            <PortfolioMoneyField name="target" label="Số tiền cần có (VNĐ)" value={selected?.targetAmountVnd} required />
            <label className={portfolioLabelStyle}>Thời hạn (tháng)
              <input name="months" type="number" min={1} max={600} className={portfolioFieldStyle} defaultValue={selected?.targetMonths} required />
            </label>
            <PortfolioMoneyField name="saved" label="Đã tích lũy (VNĐ)" value={selected?.currentSavedVnd} />
            <PortfolioMoneyField name="monthly" label="Góp đều hàng tháng (VNĐ)" value={selected?.monthlyContributionVnd} />
          </div>
          <details className="rounded-lg border border-border px-3 py-2">
            <summary className="cursor-pointer text-sm font-medium">Lợi suất và phần có thể vay</summary>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <label className={portfolioLabelStyle}>Lợi suất kỳ vọng (%/năm)
                <input name="return" inputMode="decimal" className={portfolioFieldStyle} defaultValue={selected?.expectedReturnPct} maxLength={8} />
              </label>
              <label className={portfolioLabelStyle}>Phần có thể vay tối đa (%)
                <input name="share" inputMode="decimal" className={portfolioFieldStyle} defaultValue={selected?.maxLoanSharePct ?? ''} maxLength={8} />
              </label>
            </div>
          </details>
          <div className="flex flex-wrap gap-2"><Button type="submit">{save.isPending ? 'Đang lưu…' : 'Lưu mục tiêu'}</Button>
            {selected && <Button type="button" variant="outline" onClick={() => setSelected(undefined)}>Hủy sửa</Button>}</div>
        </fieldset>
      </form>
    </Card>
    {(error || save.isError || remove.isError) && <p role="alert" className="text-sm text-destructive">{error || requestError(save.error ?? remove.error, 'Chưa cập nhật được mục tiêu.')}</p>}
    {save.isSuccess && <p role="status" className="text-sm text-verdict-safe">Đã lưu mục tiêu.</p>}
    {query.isPending && <p role="status" className="text-sm">Đang tải mục tiêu…</p>}
    {query.isError && <Button type="button" variant="outline" onClick={() => void query.refetch()}>Tải lại mục tiêu</Button>}
    {query.data && !query.data.goals.length && <p className="text-sm text-muted-foreground">Chưa có mục tiêu.</p>}
    {query.data?.goals.map(goal => <Card key={goal.id} className="flex flex-wrap items-center justify-between gap-3 p-3">
      <div className="min-w-0 break-words">
        <h4 className="font-semibold">{goal.title}</h4>
        <p className="text-sm text-muted-foreground">Đã có {formatVnd(goal.currentSavedVnd)} / {formatVnd(goal.targetAmountVnd)} · {goal.targetMonths} tháng</p>
      </div>
      <PortfolioItemActions label={goal.title} busy={busy} edit={() => { setError(''); setSelected(goal) }} remove={() => remove.mutate(goal.id)} />
    </Card>)}
  </div>
}
