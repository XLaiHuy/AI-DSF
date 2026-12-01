'use client'

import { compoundDca, financialProfileDraftTotals, schedulePortfolioLoan } from '@fincopilot/financial-math'
import type { FinancialHealth, FinancialProfileDto, UserFinancialGoal, UserLoanAccount } from '@fincopilot/shared-types'
import { useQuery } from '@tanstack/react-query'
import Decimal from 'decimal.js'
import { useMemo } from 'react'
import { ChartCard } from '@/components/charts/ChartCard'
import { SegmentedDonut } from '@/components/charts/CashflowCharts'
import { InteractiveFinancialPlot } from '@/components/charts/InteractiveFinancialPlot'
import { chartAxis, chartColors, chartCrosshair, chartGridDash, millionsTick } from '@/components/charts/FinancialChartFrame'
import { formatVnd, profileGoalsQuery, profileLoansQuery } from '@/lib/workspace-data'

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
  const points = Array.from({ length: 13 }, (_, month) => {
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

function ProfileProjection({ projection, pending, error }: {
  projection: ReturnType<typeof monthsAhead>; pending: boolean; error: boolean
}) {
  const label = 'Dự phóng Dư nợ & Tích lũy 12 tháng tới'
  if (!projection) return <ChartCard title={label} subtitle="Dự phóng từ hồ sơ hiện tại">
    <div className="profile-projection-empty" role="status">
      {pending ? 'Đang đọc Sổ vay và mục tiêu…' : error ? 'Chưa tải được Sổ vay hoặc mục tiêu.' :
        'Nhập thu nhập, chi phí, ít nhất một khoản vay hoặc một mục tiêu để xem dự phóng.'}
    </div>
  </ChartCard>
  const { points, hasLoans, hasGoals } = projection
  const activeSeries = projectionLegend.filter(({ key }) => key === 'debt' ? hasLoans : hasGoals)
  const max = Decimal.max(1, ...points.flatMap(point => activeSeries.map(({ key }) => point[key])))
  const top = 12
  const bottom = 184
  const y = (value: string) => bottom - new Decimal(value).div(max).times(bottom - top).toNumber()
  return <ChartCard title={label} subtitle="Dự phóng từ hồ sơ hiện tại" unit="triệu ₫" legend={activeSeries}>
    <InteractiveFinancialPlot count={points.length} height={213} label={label} tooltip={index => <div>
      <strong>{index ? `Tháng ${index}` : 'Hiện tại'}</strong>
      {hasLoans && <p>Dư nợ {formatVnd(points[index].debt)}</p>}
      {hasGoals && <p>Tích lũy {formatVnd(points[index].savings)}</p>}
    </div>}>
      {({ left, right, x, active }) => <>
        {[0, .25, .5, .75, 1].map(fraction => {
          const lineY = bottom - (bottom - top) * fraction
          return <g key={fraction}>
            <line x1={left} x2={right} y1={lineY} y2={lineY} stroke={chartColors.grid} strokeDasharray={chartGridDash} />
            <text {...chartAxis} textAnchor="end" x={left - 6} y={lineY + 4}>{millionsTick(max.times(fraction).toNumber())}</text>
          </g>
        })}
        {activeSeries.map(({ key, color }) => {
          const line = points.map(point => `${x(point.month)},${y(point[key])}`).join(' ')
          return <g key={key}>
            {key === 'savings' && <polygon points={`${left},${bottom} ${line} ${right},${bottom}`} fill={color} opacity={.08} />}
            <polyline points={line} fill="none" stroke={color} strokeWidth={2.5} strokeLinejoin="round" />
            {active !== null && <circle cx={x(active)} cy={y(points[active][key])} r={4} fill={color} />}
          </g>
        })}
        {active !== null && <line x1={x(active)} x2={x(active)} y1={top} y2={bottom} {...chartCrosshair} />}
        {[0, 3, 6, 9, 12].map(month => <text key={month} {...chartAxis} x={x(month)} y={bottom + 19}
          textAnchor={month === 12 ? 'end' : month ? 'middle' : 'start'}>{month ? 'T' + month : 'Hiện tại'}</text>)}
      </>}
    </InteractiveFinancialPlot>
    <p className="text-xs text-muted-foreground">Giữ thu nhập, chi phí và nợ ngoài Sổ vay theo hồ sơ. Tiền góp mục tiêu được giới hạn theo dòng tiền còn lại.</p>
  </ChartCard>
}

export function ProfileDashboard({ profile, health, userId }: { profile: FinancialProfileDto | null; health: FinancialHealth | null; userId?: string }) {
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
  const metrics = [['Thu nhập tháng này', income], ['Chi phí sinh hoạt', expense], ['Dòng tiền còn lại', remaining]] as const
  return <div className="profile-dashboard">
    <dl className="profile-kpis">
      {metrics.map(([label, value]) => <div key={label}><dt>{label}</dt>
        <dd className="tabular-nums" data-cash={label === 'Dòng tiền còn lại' ? value?.startsWith('-') ? 'negative' : 'positive' : undefined}>{formatVnd(value)}</dd></div>)}
    </dl>
    <dl className="profile-quick-metrics">
      <div><dt>Tiết kiệm / dự phòng</dt><dd className="tabular-nums">{formatVnd(profile?.liquidSavingsVnd)}</dd></div>
      <div><dt>Trả nợ / thu nhập (DTI)</dt><dd className="tabular-nums">{(health?.dtiPct ?? totals.dtiPct)?.replace('.', ',') ?? '—'}{(health?.dtiPct ?? totals.dtiPct) != null && '%'}</dd></div>
    </dl>
    <div className="profile-chart-grid">
      <ProfileProjection projection={projection} pending={Boolean(userId && (loans.isPending || goals.isPending))} error={loans.isError || goals.isError} />
      {income == null || expense == null || debt == null || remaining == null ? <ChartCard title="Phân bổ thu nhập">
        <div className="profile-projection-empty">Thêm thu nhập, chi phí và số tiền trả nợ để xem phân bổ.</div>
      </ChartCard> : <SegmentedDonut income={income} segments={[
        { label: 'Sinh hoạt', amount: expense, color: chartColors.amber },
        { label: 'Trả nợ', amount: debt, color: chartColors.navy },
        { label: remaining.startsWith('-') ? 'Thiếu hụt' : 'Còn lại', amount: remaining, color: remaining.startsWith('-') ? chartColors.red : chartColors.green },
      ]} />}
    </div>
  </div>
}
