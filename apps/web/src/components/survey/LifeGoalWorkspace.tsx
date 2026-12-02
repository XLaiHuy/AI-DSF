'use client'

import { lifeGoalDefaults } from '@fincopilot/financial-math'
import {
  LifeGoalPlanRequestSchema, LifeGoalPlanResponseSchema, UserFinancialGoalSchema, type LifeGoalPlanRequest,
} from '@fincopilot/shared-types'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import Link from 'next/link'
import { useState, type FormEvent } from 'react'
import { Button, Card, CardContent, CardHeader, CardTitle } from '@/components/ui'
import { formMoney, formMonths, formText, PortfolioMoneyField, portfolioFieldStyle, portfolioLabelStyle } from '@/components/profile/PortfolioFields'
import { apiClient } from '@/lib/api-client'
import { formatVnd, profileQuery, requestError, sessionQuery } from '@/lib/workspace-data'
import { decimal } from './SurveyFields'

const names = { HOME: 'Mua nhà', AUTO: 'Mua xe', HOME_RENOVATION: 'Sửa nhà', BUSINESS: 'Vốn kinh doanh', CUSTOM: 'Mục tiêu riêng' }
type GoalType = LifeGoalPlanRequest['goalType']
const calculations = [
  ['closing', 'Chi phí lúc mua (% giá sau trượt giá)', 'closingCostPct'],
  ['inflation', 'Trượt giá (%/năm)', 'annualInflationPct'],
] as const

export function LifeGoalWorkspace() {
  const [kind, setKind] = useState<GoalType>('HOME')
  const [borrowing, setBorrowing] = useState(false)
  const [error, setError] = useState('')
  const defaults = lifeGoalDefaults[kind]
  const cache = useQueryClient()
  const session = useQuery(sessionQuery).data
  const profile = useQuery(profileQuery).data?.profile
  const calculate = useMutation({
    mutationFn: async ({ title, input }: { title: string; input: LifeGoalPlanRequest }) => ({
      title, input, plan: await apiClient.post('/survey/goal-plan', input, { schema: LifeGoalPlanResponseSchema }),
    }),
  })
  const save = useMutation({
    mutationFn: ({ title, input }: NonNullable<typeof calculate.data>) => apiClient.post('/profile/goals', {
      title, goalType: input.goalType, targetAmountVnd: input.targetAmountVnd, currentSavedVnd: input.currentSavedVnd,
      targetMonths: input.saveMonths, monthlyContributionVnd: input.monthlyContributionVnd,
      expectedReturnPct: input.expectedReturnPct, maxLoanSharePct: input.borrow?.maxLtvPct ?? '0',
    }, { schema: UserFinancialGoalSchema }),
    onSuccess: () => { if (session?.kind === 'user') void cache.invalidateQueries({ queryKey: ['portfolio', session.user.id, 'goals'] }) },
  })
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const number = (name: string) => decimal(formText(form, name))
    const checked = LifeGoalPlanRequestSchema.safeParse({
      goalType: kind, targetAmountVnd: formMoney(form, 'target'), currentSavedVnd: formMoney(form, 'saved') || '0',
      monthlyContributionVnd: formMoney(form, 'contribution') || '0', saveMonths: formMonths(form, 'months'),
      expectedReturnPct: number('return') || '0', closingCostPct: number('closing'), annualInflationPct: number('inflation'),
      borrow: borrowing ? {
        annualRatePct: number('rate'), termMonths: formMonths(form, 'loanTerm'), maxLtvPct: number('ltv'),
        monthlyIncomeVnd: formMoney(form, 'income') || undefined, monthlyExpenseVnd: formMoney(form, 'expenses') || undefined,
        otherMonthlyDebtVnd: formMoney(form, 'otherDebt') || undefined,
      } : undefined,
    })
    if (!checked.success) { setError('Kiểm tra số tiền, thời hạn và các tỷ lệ phần trăm.'); return }
    setError('')
    save.reset()
    calculate.mutate({ input: checked.data, title: formText(form, 'title') || names[kind] })
  }
  const result = calculate.data
  const plan = result?.plan
  return <section className="survey-two-column" aria-label="Lập kế hoạch mục tiêu">
    <Card>
      <CardHeader><CardTitle className="font-sans text-base">Lập kế hoạch mục tiêu</CardTitle></CardHeader>
      <CardContent>
        <form onSubmit={submit}>
          <fieldset disabled={calculate.isPending || save.isPending} className="grid gap-4 sm:grid-cols-2">
            <label className={portfolioLabelStyle}>Loại mục tiêu
              <select className={portfolioFieldStyle} value={kind} onChange={event => setKind(event.target.value as GoalType)}>
                {Object.entries(names).map(([key, value]) => <option key={key} value={key}>{value}</option>)}
              </select>
            </label>
            {kind === 'CUSTOM' && <label className={portfolioLabelStyle}>Tên mục tiêu
              <input name="title" className={portfolioFieldStyle} maxLength={120} required />
            </label>}
            <PortfolioMoneyField name="target" label="Giá mục tiêu hôm nay (VNĐ)" required />
            <PortfolioMoneyField name="saved" label="Đã tích lũy (VNĐ)" />
            <PortfolioMoneyField name="contribution" label="Góp mỗi tháng (VNĐ)" />
            <label className={portfolioLabelStyle}>Thời gian tích lũy (tháng)
              <input name="months" type="number" min={1} max={600} defaultValue={24} className={portfolioFieldStyle} required />
            </label>
            <label className={portfolioLabelStyle}>Lợi suất tích lũy (%/năm)
              <input name="return" inputMode="decimal" defaultValue="0" maxLength={8} className={portfolioFieldStyle} />
            </label>
            {calculations.map(([name, label, key]) => <label key={kind + name} className={portfolioLabelStyle}>{label}
              <input name={name} inputMode="decimal" defaultValue={defaults[key]} maxLength={8} className={portfolioFieldStyle} required />
            </label>)}
            <label className="flex min-h-11 items-center gap-2 text-sm font-medium sm:col-span-2">
              <input type="checkbox" checked={borrowing} onChange={event => setBorrowing(event.target.checked)} /> Vay phần còn thiếu sau khi tích lũy
            </label>
            {borrowing && <>
              <label className={portfolioLabelStyle}>Lãi suất vay (%/năm)
                <input name="rate" inputMode="decimal" defaultValue="10" maxLength={8} className={portfolioFieldStyle} required />
              </label>
              <label className={portfolioLabelStyle}>Kỳ hạn vay (tháng)
                <input name="loanTerm" type="number" min={1} max={600} defaultValue={120} className={portfolioFieldStyle} required />
              </label>
              <label key={kind} className={portfolioLabelStyle}>Tỷ lệ vay tối đa (% giá tài sản)
                <input name="ltv" inputMode="decimal" defaultValue={defaults.maxLtvPct} maxLength={8} className={portfolioFieldStyle} required />
              </label>
              <p className="text-sm text-muted-foreground self-center">Tính cả những khoản trong Sổ vay còn phải trả khi bắt đầu vay mới.</p>
              <PortfolioMoneyField key={'income' + profile?.monthlyIncomeVnd} name="income" label="Thu nhập hằng tháng (VNĐ)" value={profile?.monthlyIncomeVnd ?? ''} />
              <PortfolioMoneyField key={'expense' + profile?.monthlyExpenseVnd} name="expenses" label="Chi phí sinh hoạt hằng tháng (VNĐ)" value={profile?.monthlyExpenseVnd ?? ''} />
              <PortfolioMoneyField name="otherDebt" label="Khoản trả nợ khác mỗi tháng (VNĐ)" />
              {profile && <p className="text-sm text-muted-foreground self-center">Ô để trống dùng số đã lưu trong Hồ sơ cá nhân.</p>}
            </>}
            <Button type="submit" className="sm:col-span-2">{calculate.isPending ? 'Đang tính…' : 'Tính kế hoạch'}</Button>
          </fieldset>
        </form>
      </CardContent>
    </Card>
    <div className="survey-results-column">
    {(error || calculate.isError) && <p role="alert" className="text-sm text-destructive">{error || requestError(calculate.error, 'Chưa tính được kế hoạch.')}</p>}
    {result && plan && <Card className="space-y-4 p-4">
      <h3 className="text-lg font-semibold">{result.title} · {plan.feasible ? 'Đạt điều kiện theo giả định' : 'Cần điều chỉnh kế hoạch'}</h3>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="min-w-0 space-y-1 text-sm">
          <h4 className="font-semibold">Giai đoạn 1 · Tích lũy</h4>
          <p>Sau {result.input.saveMonths} tháng có <strong>{formatVnd(plan.projectedSavingsVnd)}</strong></p>
          <p>Giá sau trượt giá {formatVnd(plan.assetPriceVnd)}</p>
          <p>Chi phí lúc mua {formatVnd(plan.closingCostVnd)}</p>
          <p>Tổng cần có {formatVnd(plan.targetWithCostsVnd)}</p>
        </div>
        <div className="min-w-0 space-y-1 text-sm">
          <h4 className="font-semibold">{result.input.borrow ? 'Giai đoạn 2 · Vay' : 'Phần còn thiếu'}</h4>
          <p><strong>{formatVnd(plan.loanPrincipalVnd)}</strong></p>
          {result.input.borrow && plan.loanPrincipalVnd !== '0' && <>
            <p>Tỷ lệ vay {plan.loanToValuePct}% · {plan.withinLtv ? 'Trong giới hạn' : 'Vượt giới hạn'}</p>
            <p>Trả khoản vay mới khi lãi tăng lên {plan.stressedAnnualRatePct}%/năm {formatVnd(plan.stressedPeakLoanPaymentVnd)}/tháng</p>
            <p>{plan.stressedPeakDtiPct == null ? 'Nhập thu nhập và chi phí để đánh giá sức trả.' :
              `Tổng tỷ lệ trả nợ cao nhất ${plan.stressedPeakDtiPct}% · ${plan.withinDti ? 'Trong khả năng trả' : 'Chưa đạt điều kiện dòng tiền'}`}</p>
          </>}
        </div>
      </div>
      <dl className="grid gap-3 border-t pt-3 text-sm sm:grid-cols-3">
        <div><dt>Góp thêm mỗi tháng</dt><dd className="font-semibold">{formatVnd(plan.extraMonthlySavingNeededVnd)}</dd></div>
        <div><dt>Dời thời điểm mua</dt><dd className="font-semibold">{plan.delayMonthsNeeded == null ? 'Chưa đạt trong 600 tháng' : plan.delayMonthsNeeded + ' tháng'}</dd></div>
        <div><dt>Giá mục tiêu tối đa hôm nay</dt><dd className="font-semibold">{formatVnd(plan.maxSafeTargetVnd)}</dd></div>
      </dl>
      {session?.kind === 'user' ? <Button disabled={save.isPending || save.isSuccess} onClick={() => save.mutate(result)}>Lưu vào Sổ Mục tiêu</Button>
        : <Link className="text-sm font-medium text-primary underline" href={'/profile?tab=privacy&returnTo=' + encodeURIComponent('/survey?mode=goal')}>Đăng nhập để lưu vào Sổ Mục tiêu</Link>}
      {save.isSuccess && <p role="status" className="text-sm text-verdict-safe">Đã lưu vào Sổ Mục tiêu.</p>}
      {save.isError && <p role="alert" className="text-sm text-destructive">{requestError(save.error, 'Chưa lưu được mục tiêu.')}</p>}
    </Card>}
    {!result && !error && !calculate.isError && <Card className="p-4 text-sm text-muted-foreground">
      {calculate.isPending ? 'Đang tính kế hoạch…' : 'Nhập mục tiêu và mức góp để xem số tiền dự kiến và phần còn thiếu.'}
    </Card>}
    </div>
  </section>
}
