'use client'

import type { CSSProperties, ReactNode } from 'react'
import { ResponsiveContainer } from 'recharts'

export const chartColors = {
  green: 'var(--chart-positive)', navy: 'var(--chart-principal)', amber: 'var(--chart-interest)',
  red: 'var(--chart-risk)', ink: 'var(--foreground)', slate: 'var(--chart-neutral)', grid: 'var(--chart-grid)',
}
export const chartAxis = { fontFamily: 'var(--font-sans), Arial, sans-serif', fontSize: 12, fill: 'var(--muted-foreground)' }
export const chartTooltip: CSSProperties = {
  backgroundColor: 'var(--chart-tip-bg)', color: 'var(--chart-tip-ink)', border: 0, borderRadius: 8,
  fontFamily: 'var(--font-sans), Arial, sans-serif', fontSize: 12, fontVariantNumeric: 'tabular-nums', padding: '8px 10px',
}
export const chartCrosshair = { stroke: 'var(--foreground)', strokeWidth: 1, strokeDasharray: '3 3' }
export const chartGridDash = '3 4'
const compact = new Intl.NumberFormat('vi-VN', { notation: 'compact', maximumFractionDigits: 1 })
export const compactValue = (value: number | `${number}`) => compact.format(value)
export const percentTick = (value: number) => compact.format(value) + '%'
const decimal = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2 })
export const millionsTick = (value: number) => decimal.format(value / 1_000_000)

export function FinancialChartFrame({ height, children }: { height: number; children: ReactNode }) {
  return <div className="financial-chart-canvas min-w-0 overflow-hidden font-sans tabular-nums" style={{ height }}>
    <ResponsiveContainer width="100%" height={height} minWidth={0} initialDimension={{ width: 280, height }}>
      {children}
    </ResponsiveContainer>
  </div>
}
