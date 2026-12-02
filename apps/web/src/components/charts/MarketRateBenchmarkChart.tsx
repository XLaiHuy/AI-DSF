'use client'

import { useQuery } from '@tanstack/react-query'
import { ROUTES } from '@fincopilot/shared-types'
import Link from 'next/link'
import { marketOverviewQuery } from '@/lib/workspace-data'
import { ChartCard } from './ChartCard'
import { chartColors } from './FinancialChartFrame'

const fmt = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 4 })

function rateAxis(min: number, max: number) {
  const roughStep = (max - min || 1) / 3
  const magnitude = 10 ** Math.floor(Math.log10(roughStep))
  const step = ([1, 1.5, 2, 2.5, 3, 5, 7.5, 10].find(value => value * magnitude >= roughStep) ?? 10) * magnitude
  const first = Math.floor(min / step)
  const last = Math.ceil(max / step) || (first === 0 ? 3 : 0)
  return {
    ticks: Array.from({ length: last - first + 1 }, (_, index) => (first + index) * step),
    percent: (rate: number) => (rate / step - first) / (last - first) * 100,
  }
}

export function MarketRateBenchmarkChart({ className }: { className?: string }) {
  const { data, isPending } = useQuery(marketOverviewQuery)
  const rates = data?.marketRates ?? []

  if (isPending) {
    return (
      <ChartCard
        title="Mặt bằng lãi suất & lợi suất thị trường"
        unit="% / năm"
        className={className}
      >
        <div className="h-52 rounded bg-muted/40" aria-busy="true" />
      </ChartCard>
    )
  }

  if (!rates.length) return null

  const latest = rates.map(row => row.latestEffectiveDate).sort().at(-1)
  return <ChartCard title="Mặt bằng lãi suất & lợi suất đang niêm yết" className={className} unit="% / năm"
    legend={[{ label: 'Biên độ vay', color: chartColors.red }, { label: 'Biên độ đầu tư', color: chartColors.green }, { label: 'Trung vị', color: chartColors.ink }]}>
    {(['LOAN', 'INVESTMENT'] as const).map(group => {
      const rows = rates.filter(row => row.group === group)
      if (!rows.length) return null
      const { ticks, percent } = rateAxis(Math.min(0, ...rows.map(row => row.minRatePct)), Math.max(0, ...rows.map(row => row.maxRatePct)))
      const color = group === 'LOAN' ? chartColors.red : chartColors.green
      return <section key={group} className="mb-5" data-testid={`benchmark-group-${group}`}>
        <h3 className="font-semibold text-foreground">{group === 'LOAN' ? 'Lãi suất vay niêm yết' : 'Tiết kiệm và lợi suất quỹ mở'}</h3>
        <p className="text-sm text-muted-foreground">{group === 'LOAN' ? 'Lãi thấp hơn có lợi khi các điều kiện và phí tương đương.' : 'Lợi suất quỹ mở chỉ để tham khảo và có thể thay đổi.'}</p>
        {rows.map(row => {
          const isSingleRate = row.maxRatePct === row.minRatePct
          const start = percent(row.minRatePct)
          const end = percent(row.maxRatePct)
          const median = percent(row.medianRatePct)
          const sample = `${row.sampleCount} gói`
          const institutions = row.institutions.join(', ')
          const details = [sample + ' niêm yết', institutions].filter(Boolean).join(' · ')
          return <div key={row.category} className="mt-3" title={details}>
            <div className="flex flex-wrap justify-between gap-x-3 gap-y-1 text-sm">
              <strong className="font-medium text-foreground">{row.label}</strong>
              {isSingleRate
                ? <span className="tabular-nums text-foreground">{fmt.format(row.medianRatePct)}% · {sample} niêm yết</span>
                : <span className="text-muted-foreground"><span className="tabular-nums text-foreground">{fmt.format(row.minRatePct)}% – {fmt.format(row.maxRatePct)}%</span>
                  {' · Trung vị '}<span className="tabular-nums">{fmt.format(row.medianRatePct)}%</span>{' · ' + sample}</span>}
            </div>
            {institutions && <span className="sr-only">{institutions}</span>}
            <div aria-hidden="true" className="benchmark-dumbbell">
              {ticks.map(tick => <span key={tick} className="benchmark-guide" style={{ left: `${percent(tick)}%` }} />)}
              {isSingleRate ? <span data-testid="benchmark-rate-dot"
                className="benchmark-endpoint" style={{ left: `${median}%`, backgroundColor: color }} />
                : <>
                  <span data-testid="benchmark-rate-range" className="benchmark-range"
                    style={{ left: `${start}%`, width: `${end - start}%`, backgroundColor: color }} />
                  <span className="benchmark-endpoint" style={{ left: `${start}%`, backgroundColor: color }} />
                  <span className="benchmark-endpoint" style={{ left: `${end}%`, backgroundColor: color }} />
                  <span data-testid="benchmark-rate-median" className="benchmark-median" style={{ left: `${median}%` }} />
                </>}
            </div>
          </div>
        })}
        <div className="relative mx-2 h-7 border-t border-border text-[11px] tabular-nums text-muted-foreground" aria-label="Thang tỷ lệ theo năm" data-testid="benchmark-rate-axis">
          {ticks.map((tick, index) => {
            const align = index === 0 ? 'items-start' : index === ticks.length - 1 ? '-translate-x-full items-end' : '-translate-x-1/2 items-center'
            return <span className={`absolute flex flex-col ${align}`} key={tick} style={{ left: `${percent(tick)}%` }}>
              <span className="mb-1 h-1.5 w-px bg-current" aria-hidden="true" />{fmt.format(tick)}%
            </span>
          })}
        </div>
      </section>
    })}
    <footer className="space-y-1 border-t border-border pt-3 text-sm text-foreground"><strong>Nguồn số liệu</strong>
      <p className="text-muted-foreground">Trung vị là mức ở giữa các gói niêm yết, ít bị kéo lệch bởi vài gói có tỷ lệ quá cao hoặc quá thấp.</p>
      <p className="text-muted-foreground">Đối chiếu {rates.reduce((sum, row) => sum + row.sampleCount, 0)} gói vay, tiết kiệm &amp; quỹ mở chính thống · Hiệu lực mới nhất {latest?.split('-').reverse().join('/')}</p>
      <p className="text-muted-foreground">{[...new Set(rates.flatMap(row => row.institutions))].join(', ')}</p>
      <Link className="font-semibold text-primary underline" href={ROUTES.survey}>Tính thử khoản vay &amp; tích lũy</Link>
    </footer>
  </ChartCard>
}
