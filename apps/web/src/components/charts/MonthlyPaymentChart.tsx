'use client'

import Decimal from 'decimal.js'
import { formatVnd } from '@/lib/workspace-data'
import { ChartCard } from './ChartCard'
import { chartAxis, chartColors, chartCrosshair, chartGridDash, millionsTick } from './FinancialChartFrame'
import { InteractiveFinancialPlot } from './InteractiveFinancialPlot'
import { validChartAmount, type ScheduleRow } from './chart-math'

const legend = [{ label: 'Tiền gốc', color: chartColors.navy }, { label: 'Tiền lãi', color: chartColors.amber }]
const maximumBars = 24
const plotTop = 10
const plotBottom = 124

export function MonthlyPaymentChart({ schedule }: { schedule: readonly ScheduleRow[] }) {
  if (!schedule.length || schedule.some(row => !validChartAmount(row.principalVnd) || !validChartAmount(row.interestVnd))) return null
  const count = Math.min(maximumBars, schedule.length)
  const points = Array.from({ length: count }, (_, index) => {
    const row = schedule[Math.round(index * (schedule.length - 1) / Math.max(1, count - 1))]
    return { row, principal: new Decimal(row.principalVnd), interest: new Decimal(row.interestVnd) }
  })
  const max = Decimal.max(1, ...points.map(point => point.principal.plus(point.interest)))
  const pixels = (amount: Decimal) => amount.div(max).times(plotBottom - plotTop).toNumber()

  return <ChartCard title="Cơ cấu khoản trả theo tháng" unit="triệu ₫" legend={legend}
    subtitle={schedule.length > count ? `Hiển thị ${count} kỳ đại diện trong ${schedule.length} kỳ. Chưa tính phí.` : 'Gốc và lãi từng kỳ theo lịch trả nợ. Chưa tính phí.'}>
    <InteractiveFinancialPlot count={count} height={148} label="Cơ cấu gốc và lãi từng tháng" centered
      tooltip={index => {
        const { row } = points[index]
        return <><strong>Tháng {row.month}</strong><div>Gốc {formatVnd(row.principalVnd)}</div><div>Lãi {formatVnd(row.interestVnd)}</div></>
      }}>
      {({ left, right, x, active }) => {
        const columnWidth = Math.min(24, (right - left) / count * .66)
        const tickStep = Math.max(1, Math.ceil(count / 5))
        return <>
          {[0, .5, 1].map(fraction => {
            const y = plotBottom - (plotBottom - plotTop) * fraction
            return <g key={fraction}>
              <line x1={left} x2={right} y1={y} y2={y} stroke={chartColors.grid} strokeDasharray={chartGridDash} />
              <text {...chartAxis} x={left - 6} y={y + 4} textAnchor="end">{millionsTick(max.times(fraction).toNumber())}</text>
            </g>
          })}
          {active !== null && <line x1={x(active)} x2={x(active)} y1={plotTop} y2={plotBottom} {...chartCrosshair} />}
          {points.map(({ row, principal, interest }, index) => {
            const base = pixels(principal)
            const tip = pixels(interest)
            const start = x(index) - columnWidth / 2
            const showTick = index === count - 1 || (index % tickStep === 0 && count - 1 - index >= tickStep / 2)
            return <g key={row.month}>
              <g opacity={active === null || active === index ? 1 : .45}>
                {base > 0 && <rect x={start} y={plotBottom - base} width={columnWidth} height={base} rx={2} fill={chartColors.navy} />}
                {tip > 0 && <rect x={start} y={plotBottom - base - tip} width={columnWidth} height={tip} rx={2} fill={chartColors.amber} />}
              </g>
              {showTick && <text {...chartAxis} x={x(index)} y={plotBottom + 17} textAnchor="middle">T{row.month}</text>}
            </g>
          })}
        </>
      }}
    </InteractiveFinancialPlot>
  </ChartCard>
}
