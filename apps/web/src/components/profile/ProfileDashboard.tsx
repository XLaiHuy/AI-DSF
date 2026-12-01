'use client'

import { compoundDca, financialProfileDraftTotals, schedulePortfolioLoan } from '@fincopilot/financial-math'
import { ROUTES, type FinancialHealth, type FinancialProfileDto, type UserFinancialGoal, type UserLoanAccount } from '@fincopilot/shared-types'
import { useQuery } from '@tanstack/react-query'
import Decimal from 'decimal.js'
import { Activity, TrendingUp, Wallet } from 'lucide-react'
import Link from 'next/link'
import { useId, useMemo, useState } from 'react'
import { ChartCard } from '@/components/charts/ChartCard'
import { SegmentedDonut } from '@/components/charts/CashflowCharts'
import { InteractiveFinancialPlot } from '@/components/charts/InteractiveFinancialPlot'
import { chartAxis, chartColors, chartCrosshair, chartGridDash, millionsTick } from '@/components/charts/FinancialChartFrame'
import { Button } from '@/components/ui'
import { formatVnd, profileGoalsQuery, profileLoansQuery } from '@/lib/workspace-data'

const horizons = [{ months: 6, label: '6T' }, { months: 12, label: '1N' }, { months: 24, label: '2N' }] as const
type Horizon = typeof horizons[number]['months']

function monthsAhead(
  profile: FinancialProfileDto | null, loans: UserLoanAccount[], goals: UserFinancialGoal[], otherDebt: string,
) {
  const income = profile?.monthlyIncomeVnd
  const expenses = profile?.monthlyExpenseVnd
  const validGoals = goals.filter(goal =>
    goal.currentSavedVnd != null && goal.monthlyContributionVnd != null && goal.expectedReturnPct != null,
  )
  const hasLoans = loans.length > 0
  const hasGoals = validGoals.length > 0
  if (income == null || expenses == null || (!hasLoans && !hasGoals)) return null
  const schedules = loans.map(loan => schedulePortfolioLoan(loan).schedule)
  const savings = validGoals.map(goal => new Decimal(goal.currentSavedVnd ?? 0))
  const available = new Decimal(income).minus(expenses).minus(otherDebt)
  const points = Array.from({ length: horizons[horizons.length - 1].months + 1 }, (_, month) => {
    const debt = loans.reduce((sum, loan, index) => sum.plus(month ? schedules[index][month - 1]?.remainingBalanceVnd ?? 0 : loan.remainingPrincipalVnd), new Decimal(0))
    if (month && hasGoals) {
      const budget = Decimal.max(0, schedules.reduce((cash, rows) => cash.minus(rows[month - 1]?.paymentVnd ?? 0), available))
      const contributions = validGoals.map(goal => new Decimal(month <= goal.targetMonths ? goal.monthlyContributionVnd ?? 0 : 0))
      const planned = contributions.reduce((sum, amount) => sum.plus(amount), new Decimal(0))
      const ratio = planned.gt(budget) && planned.gt(0) ? budget.div(planned) : new Decimal(1)
      for (const [index, goal] of validGoals.entries()) {
        if (month <= goal.targetMonths) {
          const result = compoundDca(savings[index], contributions[index].times(ratio), 1, goal.expectedReturnPct ?? 0, 0, 0)
          savings[index] = new Decimal(result.netValueVnd)
        }
      }
    }
    return { month, debt: debt.toFixed(), savings: savings.reduce((sum, amount) => sum.plus(amount), new Decimal(0)).toFixed() }
  })
  return { points, hasLoans, hasGoals }
}

const projectionLegend = [
  { key: 'debt' as const, label: 'Dư nợ trong Sổ vay', color: chartColors.navy },
  { key: 'savings' as const, label: 'Tích lũy cho mục tiêu', color: chartColors.green },
]

function ProfileProjection({ projection, pending, error, openEditor }: {
  projection: ReturnType<typeof monthsAhead>; pending: boolean; error: boolean; openEditor: () => void
}) {
  const [horizon, setHorizon] = useState<Horizon>(12)
  const areaId = useId()
  const label = `Dự phóng Dư nợ & Tích lũy ${horizon} tháng tới`
  const switcher = <div role="group" aria-label="Kỳ dự phóng" className="profile-horizons">
    {horizons.map(({ months, label: shortLabel }) => <button key={months} type="button"
      title={`${months} tháng`} aria-pressed={horizon === months} onClick={() => setHorizon(months)}>
      {shortLabel}
    </button>)}
  </div>
  if (!projection) return <ChartCard title={label} subtitle="Dự phóng từ hồ sơ hiện tại" headerAction={switcher}>
    <div className="profile-projection-empty">
      <p role="status">{pending ? 'Đang đọc Sổ vay và mục tiêu…' : error ? 'Chưa tải được Sổ vay hoặc mục tiêu.' :
        'Nhập thu nhập, chi phí và thêm một khoản vay hoặc mục tiêu để xem dự phóng.'}</p>
      {!pending && !error && <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Button type="button" variant="outline" onClick={openEditor}>Nhập thông số hồ sơ</Button>
        <Link href={ROUTES.survey} className="inline-flex min-h-10 items-center font-semibold text-primary hover:underline">Thử tính trên khảo sát</Link>
      </div>}
    </div>
  </ChartCard>
  const { hasLoans, hasGoals } = projection
  const points = projection.points.slice(0, horizon + 1)
  const activeSeries = projectionLegend.filter(({ key }) => key === 'debt' ? hasLoans : hasGoals)
  const primarySeries = hasGoals ? 'savings' : 'debt'
  const endValue = points[horizon][primarySeries]
  const delta = new Decimal(endValue).minus(points[0][primarySeries])
  const max = Decimal.max(1, ...points.flatMap(point => activeSeries.map(({ key }) => point[key])))
  const top = 16
  const bottom = 196
  const y = (value: string) => bottom - new Decimal(value).div(max).times(bottom - top).toNumber()
  const monthsToLabel = [0, horizon / 2, horizon]
  return <ChartCard title={label} subtitle="Dự phóng từ hồ sơ hiện tại · triệu ₫" headerAction={switcher} legend={activeSeries}>
    <div className="mb-3 space-y-1">
      <p className="text-xs font-medium text-muted-foreground">{hasGoals ? 'Tích lũy' : 'Dư nợ'} cuối kỳ · Tháng {horizon}</p>
      <p className="text-2xl font-semibold tracking-tight tabular-nums wrap-anywhere sm:text-3xl">{formatVnd(endValue)}</p>
      <p className="text-xs text-muted-foreground">{delta.isZero() ? 'Không đổi so với hiện tại'
        : `${delta.gt(0) ? 'Tăng' : 'Giảm'} ${formatVnd(delta.abs().toFixed())} so với hiện tại`}</p>
    </div>
    <InteractiveFinancialPlot key={horizon} count={points.length} height={224} label={label} tooltip={index => <div>
      <strong>{index ? `Tháng ${index}` : 'Hiện tại'}</strong>
      {hasLoans && <p>Dư nợ {formatVnd(points[index].debt)}</p>}
      {hasGoals && <p>Tích lũy {formatVnd(points[index].savings)}</p>}
    </div>}>
      {({ left, right, x, active }) => <>
        <defs>
          <linearGradient id={areaId} x1="0" x2="0" y1="0" y2="1">
            <stop stopColor={activeSeries.find(({ key }) => key === primarySeries)?.color} stopOpacity=".23" />
            <stop offset="1" stopColor={activeSeries.find(({ key }) => key === primarySeries)?.color} stopOpacity="0" />
          </linearGradient>
        </defs>
        {[0, .25, .5, .75, 1].map(fraction => {
          const lineY = bottom - (bottom - top) * fraction
          return <g key={fraction}>
            <line x1={left} x2={right} y1={lineY} y2={lineY} stroke={chartColors.grid} strokeDasharray={chartGridDash} />
            <text {...chartAxis} textAnchor="end" x={left - 6} y={lineY + 4}>{millionsTick(max.times(fraction).toNumber())}</text>
          </g>
        })}
        {activeSeries.map(({ key, color }) => {
          const line = points.slice(1).reduce((path, point, previousIndex) => {
            const previous = points[previousIndex]
            const middle = (x(previous.month) + x(point.month)) / 2
            return `${path} C${middle},${y(previous[key])} ${middle},${y(point[key])} ${x(point.month)},${y(point[key])}`
          }, `M${left},${y(points[0][key])}`)
          return <g key={key}>
            {key === primarySeries && <path d={`${line} L${right},${bottom} H${left} Z`} fill={`url(#${areaId})`} />}
            <path d={line} fill="none" stroke={color} strokeWidth={2.5} strokeLinejoin="round" />
            {active !== null && <circle cx={x(active)} cy={y(points[active][key])} r={4} fill={color} />}
          </g>
        })}
        {active !== null && <line x1={x(active)} x2={x(active)} y1={top} y2={bottom} {...chartCrosshair} />}
        {monthsToLabel.map(month => <text key={month} {...chartAxis} x={x(month)} y={bottom + 19}
          textAnchor={month === horizon ? 'end' : month ? 'middle' : 'start'}>{month ? 'T' + month : 'Hiện tại'}</text>)}
      </>}
    </InteractiveFinancialPlot>
    <p className="mt-2 text-xs text-muted-foreground">Giữ thu nhập, chi phí và nợ ngoài Sổ vay theo hồ sơ. Tiền góp mục tiêu được giới hạn theo dòng tiền còn lại.</p>
  </ChartCard>
}

export function ProfileDashboard({ profile, health, userId, openEditor }: {
  profile: FinancialProfileDto | null; health: FinancialHealth | null; userId?: string; openEditor: () => void
}) {
  const loans = useQuery(profileLoansQuery(userId))
  const goals = useQuery(profileGoalsQuery(userId))
  const totals = financialProfileDraftTotals({
    incomeVnd: profile?.monthlyIncomeVnd ?? '', expenseVnd: profile?.monthlyExpenseVnd ?? '', debtVnd: profile?.existingDebtPaymentVnd ?? '',
  })
  const projection = useMemo(() => loans.data && goals.data ? monthsAhead(profile, loans.data.loans, goals.data.goals, loans.data.otherMonthlyDebtVnd) : null,
    [profile, loans.data, goals.data])
  const income = profile?.monthlyIncomeVnd
  const expense = profile?.monthlyExpenseVnd
  const debt = profile?.existingDebtPaymentVnd
  const remaining = totals.disposableVnd
  const reserve = profile?.liquidSavingsVnd
  const dti = health?.dtiPct ?? totals.dtiPct
  const expenseShare = expense != null && income != null && new Decimal(income).gt(0)
    ? new Decimal(expense).div(income).times(100).toFixed(1).replace('.', ',') : null
  const cash = remaining === null ? null : new Decimal(remaining)
  const cashTone = cash?.gt(0) ? 'positive' : cash?.lt(0) ? 'negative' : undefined
  const editLink = <button type="button" className="profile-metric-action" onClick={openEditor}>Thêm thông số hồ sơ</button>
  const metrics = [
    { label: 'Thu nhập hằng tháng', value: income, Icon: Wallet, detail: reserve != null ? `Tiết kiệm dự phòng: ${formatVnd(reserve)}` : editLink },
    { label: 'Chi phí sinh hoạt', value: expense, Icon: Activity, detail: expenseShare == null ? undefined : `${expenseShare}% thu nhập` },
    { label: 'Dòng tiền còn lại', value: remaining, Icon: TrendingUp, tone: cashTone,
      detail: remaining == null ? undefined : `Sau chi phí và trả nợ${dti == null ? '' : ` · DTI ${dti.replace('.', ',')}%`}` },
  ]
  return <div className="profile-dashboard">
    <dl className="profile-kpis">
      {metrics.map(({ label, value, Icon, detail, tone }) => <div key={label} data-cash={tone}>
        <dt>{label}<Icon size={17} aria-hidden="true" /></dt>
        <dd className="profile-kpi-value tabular-nums">{formatVnd(value)}</dd>
        {detail && <dd className="profile-kpi-detail">{detail}</dd>}
      </div>)}
    </dl>
    <div className="profile-chart-grid">
      <ProfileProjection projection={projection} pending={Boolean(userId && (loans.isPending || goals.isPending))}
        error={loans.isError || goals.isError} openEditor={openEditor} />
      {income == null || expense == null || debt == null || remaining == null ? <ChartCard title="Phân bổ thu nhập"
        headerAction={<span className="profile-chart-badge">Hồ sơ hiện tại</span>}>
        <div className="profile-projection-empty">
          <p>Thêm thu nhập, chi phí và số tiền trả nợ để xem phân bổ.</p>
          <Button type="button" variant="outline" onClick={openEditor}>Nhập thông số hồ sơ</Button>
        </div>
      </ChartCard> : <SegmentedDonut income={income} badge="Hồ sơ hiện tại" segments={[
        { label: 'Sinh hoạt', amount: expense, color: chartColors.navy },
        { label: 'Nợ hiện tại', amount: debt, color: chartColors.amber },
        { label: remaining.startsWith('-') ? 'Thiếu hụt' : 'Còn lại', amount: remaining, color: remaining.startsWith('-') ? chartColors.red : chartColors.green },
      ]} />}
    </div>
  </div>
}
