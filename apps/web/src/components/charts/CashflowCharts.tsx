'use client'

import Decimal from 'decimal.js'
import { useState } from 'react'
import { formatVnd } from '@/lib/workspace-data'
import { ChartCard } from './ChartCard'

export type CashflowSegment = { label: string; amount: string; color: string }

function split(segments: readonly CashflowSegment[]) {
  const values = segments.map(segment => Decimal.max(0, segment.amount))
  const total = values.reduce((sum, value) => sum.plus(value), new Decimal(0))
  return segments.map((segment, index) => ({ ...segment, ratio: total.isZero() ? new Decimal(0) : values[index].div(total) }))
}

const circumference = 2 * Math.PI * 52
const percentFormat = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 1, style: 'percent' })

export function SegmentedDonut({ segments, income }: { segments: readonly CashflowSegment[]; income: string }) {
  const [active, setActive] = useState<string>()
  const angles = split(segments)
  const visible = angles.filter(item => item.ratio.gt(0))
  const gap = visible.length > 1 ? 2 : 0
  let offset = 0
  return <ChartCard title="Phân bổ thu nhập">
    <div className="cashflow-donut">
      <svg viewBox="0 0 132 132" width={132} height={132} aria-hidden="true">
        <circle cx={66} cy={66} r={52} strokeWidth={11} fill="none" stroke="var(--muted)" />
        <g transform="rotate(-90 66 66)">
          {visible.map(({ label, color, ratio }) => {
            const length = ratio.times(circumference).toNumber()
            const dash = Math.max(0, length - gap)
            const start = offset + Math.min(gap, length) / 2
            offset += length
            return <circle key={label} cx={66} cy={66} r={52} strokeWidth={11} fill="none" stroke={color}
              strokeDasharray={`${dash} ${circumference - dash}`} strokeDashoffset={-start}
              opacity={!active || active === label ? 1 : .45}
              onPointerEnter={() => setActive(label)} onPointerLeave={() => setActive(undefined)} />
          })}
        </g>
      </svg>
      <div className="cashflow-donut-center" aria-hidden="true">
        <span>Thu nhập</span><strong className="tabular-nums">{formatVnd(income)}</strong>
      </div>
    </div>
    <p className="sr-only">Thu nhập {formatVnd(income)}</p>
    <ul className="cashflow-legend">
      {angles.map(({ label, color, amount, ratio }) => <li key={label}>
        <button type="button" aria-pressed={active === label} onClick={() => setActive(active === label ? undefined : label)}
          onFocus={() => setActive(label)} onBlur={() => setActive(undefined)}
          onPointerEnter={() => setActive(label)} onPointerLeave={() => setActive(undefined)}>
          <span className="cashflow-dot" aria-hidden="true" style={{ backgroundColor: color }} />{label}
          <strong className="tabular-nums">{formatVnd(amount)}</strong>
          <span className="tabular-nums">{percentFormat.format(ratio.toNumber())}</span>
        </button>
      </li>)}
    </ul>
  </ChartCard>
}

export function CashflowStrip({ segments }: { segments: readonly CashflowSegment[] }) {
  const allocations = split(segments)
  return <ChartCard title="Phân bổ dòng tiền tháng">
    <div className="cashflow-strip" aria-hidden="true">
      {allocations.filter(({ ratio }) => ratio.gt(0)).map(({ label, ratio, color }) =>
        <span key={label} style={{ flexGrow: ratio.toNumber(), backgroundColor: color }} />)}
    </div>
    <dl className="cashflow-strip-legend">
      {segments.map(({ label, amount, color }) => <div key={label}>
        <dt><span className="cashflow-dot" aria-hidden="true" style={{ backgroundColor: color }} />{label}</dt>
        <dd className="tabular-nums">{formatVnd(amount)}</dd>
      </div>)}
    </dl>
  </ChartCard>
}
