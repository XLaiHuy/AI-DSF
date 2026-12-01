'use client'

import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

export function ChartCard({
  title,
  subtitle,
  kicker,
  unit,
  headerAction,
  legend,
  summaryText,
  className,
  children,
}: {
  title: string
  subtitle?: string
  kicker?: string
  unit?: string
  headerAction?: ReactNode
  legend?: Array<{ label: string; color: string }>
  summaryText?: string
  className?: string
  children: ReactNode
}) {
  return (
    <section
      className={cn(
        'financial-chart-panel min-w-0 rounded-xl border border-border bg-card p-3 font-sans sm:p-5',
        className,
      )}
    >
      <header className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1.5">
        <div className="min-w-0 space-y-0.5">
          {kicker && (
            <p className="font-mono text-[11px] font-medium uppercase tracking-[0.08em] text-muted-foreground">
              {kicker}
            </p>
          )}
          <h3 className="text-[15px] font-semibold leading-6 tracking-tight text-foreground">{title}</h3>
          {subtitle && <p className="text-sm leading-relaxed text-muted-foreground">{subtitle}</p>}
        </div>
        {unit && (
          <span className="ml-auto shrink-0 text-right font-mono text-xs text-muted-foreground">{unit}</span>
        )}
        {headerAction}
      </header>

      <div className="mt-3 w-full min-w-0">{children}</div>

      {legend && legend.length > 0 && (
        <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground" aria-label="Chú giải biểu đồ">
          {legend.map((item) => (
            <li key={item.label} className="inline-flex items-center gap-1.5">
              <span
                aria-hidden="true"
                className="inline-block size-2.5 shrink-0 rounded-[2px]"
                style={{ backgroundColor: item.color }}
              />
              <span>{item.label}</span>
            </li>
          ))}
        </ul>
      )}

      {summaryText && <p className="sr-only">{summaryText}</p>}
    </section>
  )
}
