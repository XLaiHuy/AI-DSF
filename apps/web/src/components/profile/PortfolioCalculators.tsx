'use client'

import { DebtOptimizationRequestSchema, DebtOptimizationResponseSchema, PortfolioStressRequestSchema, PortfolioStressResponseSchema } from '@fincopilot/shared-types'
import { useMutation } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { Button, Card } from '@/components/ui'
import { apiClient } from '@/lib/api-client'
import { formatVnd, requestError } from '@/lib/workspace-data'
import { formMoney, formText, portfolioFieldStyle, portfolioLabelStyle, PortfolioMoneyField } from './PortfolioFields'

const payoffTitles = {
  avalanche: 'Ưu tiên trả khoản lãi cao trước (đỡ tốn lãi nhất)',
  snowball: 'Ưu tiên tất toán khoản nhỏ trước (nhẹ gánh sớm)',
}

function Metric({ label, value }: { label: string; value: string }) {
  return <div className="min-w-0">
    <dt className="text-xs text-muted-foreground">{label}</dt>
    <dd className="break-words font-semibold">{value}</dd>
  </div>
}

export function DebtPayoffOptimizerCard() {
  const [error, setError] = useState('')
  const calculate = useMutation({ mutationFn: (extraMonthlyBudgetVnd: string) =>
    apiClient.post('/profile/portfolio/optimize-debt', { extraMonthlyBudgetVnd }, { schema: DebtOptimizationResponseSchema }) })
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const checked = DebtOptimizationRequestSchema.safeParse({ extraMonthlyBudgetVnd: formMoney(new FormData(event.currentTarget), 'extra') })
    if (!checked.success) { setError('Nhập số tiền có thể trả thêm mỗi tháng.'); return }
    setError('')
    calculate.mutate(checked.data.extraMonthlyBudgetVnd)
  }
  return <Card className="space-y-3 p-4">
    <h3 className="text-base font-semibold">Tính cách trả nợ sớm</h3>
    <form className="flex flex-wrap items-end gap-2" onSubmit={submit}>
      <PortfolioMoneyField name="extra" label="Có thể trả thêm mỗi tháng (VNĐ)" required />
      <Button type="submit" disabled={calculate.isPending}>{calculate.isPending ? 'Đang tính…' : 'So sánh cách trả'}</Button>
    </form>
    {(error || calculate.isError) && <p role="alert" className="text-sm text-destructive">{error || requestError(calculate.error, 'Chưa tính được phương án trả nợ.')}</p>}
    {calculate.data && <div className="space-y-3" aria-live="polite">
      <p className="text-sm text-muted-foreground">Theo lịch hiện tại · {calculate.data.baseline.months} tháng · {formatVnd(calculate.data.baseline.totalInterestVnd)} tiền lãi</p>
      <div className="grid gap-2 sm:grid-cols-2">
        {(['avalanche', 'snowball'] as const).map(strategy => {
          const result = calculate.data[strategy]
          return <section key={strategy} className="space-y-2 rounded-lg border border-border p-3">
            <h4 className="text-sm font-semibold">{payoffTitles[strategy]}</h4>
            <dl className="grid grid-cols-2 gap-2">
              <Metric label="Trả hết trong" value={result.months + ' tháng'} />
              <Metric label="Tổng lãi" value={formatVnd(result.totalInterestVnd)} />
              <Metric label="Tổng phí" value={formatVnd(result.totalFeesVnd)} />
              <Metric label="Tổng chi trả" value={formatVnd(result.totalPaidVnd)} />
            </dl>
          </section>
        })}
      </div>
      <p className="text-xs text-muted-foreground">Ước tính theo lịch trả gốc và lãi đã nhập, dùng khoản trả được giải phóng cho các khoản còn lại.</p>
      {calculate.data.flatRateLoanIds.length > 0 && <p className="text-sm text-muted-foreground">Với khoản lãi tính trên dư nợ ban đầu, mô phỏng chỉ tính trả thêm khi đủ tiền tất toán toàn bộ. Hỏi bên cho vay về lãi và phí phải trả khi tất toán.</p>}
    </div>}
  </Card>
}

export function PortfolioStressCard() {
  const [error, setError] = useState('')
  const calculate = useMutation({ mutationFn: (input: { rateShockPct: string; incomeDropPct: string }) =>
    apiClient.post('/profile/portfolio/stress-test', input, { schema: PortfolioStressResponseSchema }) })
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const checked = PortfolioStressRequestSchema.safeParse({
      rateShockPct: formText(data, 'rateShock').replace(',', '.'), incomeDropPct: formText(data, 'incomeDrop').replace(',', '.'),
    })
    if (!checked.success) { setError('Nhập mức biến động từ 0 đến 100.'); return }
    setError('')
    calculate.mutate(checked.data)
  }
  const result = calculate.data
  return <Card className="space-y-3 p-4">
    <h3 className="text-base font-semibold">Thử sức chịu đựng khi biến động</h3>
    <form className="grid items-end gap-2 sm:grid-cols-[1fr_1fr_auto]" onSubmit={submit}>
      <label className={portfolioLabelStyle}>Lãi tăng (điểm phần trăm)
        <input name="rateShock" className={portfolioFieldStyle} inputMode="decimal" defaultValue="2" maxLength={8} required />
      </label>
      <label className={portfolioLabelStyle}>Thu nhập giảm (%)
        <input name="incomeDrop" className={portfolioFieldStyle} inputMode="decimal" defaultValue="20" maxLength={8} required />
      </label>
      <Button type="submit" disabled={calculate.isPending}>{calculate.isPending ? 'Đang tính…' : 'Tính mức chịu đựng'}</Button>
    </form>
    {(error || calculate.isError) && <p role="alert" className="text-sm text-destructive">{error || requestError(calculate.error, 'Chưa tính được mức chịu đựng.')}</p>}
    {result && <dl className="grid grid-cols-2 gap-3 rounded-lg bg-muted p-3 sm:grid-cols-3" aria-live="polite">
      <Metric label="Khoản trả tháng này" value={formatVnd(result.currentMonthlyDebtVnd)} />
      <Metric label="Khoản trả tháng này khi lãi tăng" value={formatVnd(result.stressedCurrentMonthlyDebtVnd)} />
      <Metric label="Khoản trả cao nhất khi lãi tăng" value={formatVnd(result.stressedPeakDebtVnd)} />
      <Metric label="Thừa / thiếu tháng này khi biến động" value={formatVnd(result.stressedMonthlyDisposableVnd)} />
      <Metric label="Quỹ dự phòng trụ được bao lâu" value={result.jobLossRunwayMonths == null ? 'Chưa đủ dữ liệu' : result.jobLossRunwayMonths.replace('.', ',') + ' tháng'} />
    </dl>}
  </Card>
}
