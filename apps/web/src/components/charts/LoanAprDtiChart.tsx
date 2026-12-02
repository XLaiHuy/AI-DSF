'use client'

import { effectiveLoanEarFromApr, type InterestBasis } from '@fincopilot/financial-math'
import Decimal from 'decimal.js'
import { Badge } from '@/components/ui'
import { formatRate } from '@/lib/financial-format'
import { Bar, BarChart, CartesianGrid, LabelList, ReferenceLine, Tooltip, XAxis, YAxis } from 'recharts'
import { ChartCard } from './ChartCard'
import { chartAxis, chartColors, chartGridDash, chartTooltip, FinancialChartFrame } from './FinancialChartFrame'

const rates = [
  { key: 'nominal', label: 'Lãi công bố', color: chartColors.navy },
  { key: 'earNum', label: 'Chi phí thực tế (EAR)', color: chartColors.amber },
] as const
const thresholds = [
  { value: 35, label: '35% · An toàn', color: chartColors.green },
  { value: 50, label: '50% · Ngưỡng quá tải', color: chartColors.red },
]
const rateTooltip = (value: unknown, name: unknown): [string, string] => [formatRate(String(value)), String(name)]
const barRateLabel = (value: unknown) => value == null || value === '' ? '' : formatRate(String(value))

export function LoanAprDtiChart({ offers, dtiPct, selectedOffer, manual = false }: {
  offers: readonly { label: string; effectiveAprPct: string; nominalRatePct?: string; interestBasis?: InterestBasis }[]
  dtiPct?: string | null
  selectedOffer?: string
  manual?: boolean
}) {
  const series = manual ? [{ ...rates[0], label: 'Lãi suất nhập' }, rates[1]] : rates
  const points = offers.map((offer, index) => {
    const label = 'Gói ' + String.fromCharCode(65 + index)
    const isActual365 = offer.interestBasis === 'ACTUAL_365'
    const ear = isActual365 ? offer.effectiveAprPct : effectiveLoanEarFromApr(offer.effectiveAprPct)
    return {
      label, name: offer.label.trim(), isActual365,
      earNum: Number(ear),
      nominal: offer.nominalRatePct == null ? undefined : Number(offer.nominalRatePct),
      originalApr: offer.effectiveAprPct, originalNominal: offer.nominalRatePct,
      ear,
      difference: offer.nominalRatePct == null ? null : new Decimal(offer.effectiveAprPct).minus(offer.nominalRatePct),
    }
  })
  const equalRates = points.length > 0 && points.every(({ isActual365, difference }) => !isActual365 && difference?.abs().lt('0.05'))
  const dti = dtiPct == null ? undefined : Number(dtiPct)
  const height = Math.max(132, 38 * points.length + 35)
  return <div className="grid min-w-0 gap-3 xl:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)]">
    <ChartCard title={manual ? 'Lãi suất nhập và chi phí thực tế (EAR)' : 'Lãi công bố và chi phí thực tế (EAR)'} unit="% / năm" className="min-w-0"
      legend={[...series]}>
      <FinancialChartFrame height={height}>
        <BarChart data={points} layout="vertical" accessibilityLayer margin={{ top: 4, right: 54, left: 0, bottom: 2 }}>
          <CartesianGrid horizontal={false} stroke={chartColors.grid} strokeDasharray={chartGridDash} />
          <XAxis type="number" tick={chartAxis} tickLine={false} axisLine={false} tickFormatter={formatRate} />
          <YAxis type="category" dataKey="label" width={42} tick={chartAxis} tickLine={false} axisLine={false} />
          <Tooltip cursor={{ fill: 'var(--muted)', opacity: .6 }} content={({ active, label }) => {
            const point = points.find(item => item.label === label)
            if (!active || !point) return null
            return <div className="max-w-52 [overflow-wrap:anywhere] rounded-md border p-2" style={chartTooltip}>
              <p className="mb-1 font-semibold">{point.name || point.label}</p>
              {point.originalNominal != null && <p>{series[0].label} · {formatRate(point.originalNominal)}</p>}
              {point.isActual365 ? <p>Lãi quy đổi Actual/365 · {formatRate(point.ear)}</p> : <>
                <p>Chi phí vay mỗi năm (APR) · {formatRate(point.originalApr)}</p>
                <p>Lãi năm khi ghép lãi từng tháng (EAR) · {formatRate(point.ear)}</p>
              </>}
            </div>
          }} />
          {series.map(({ key, label, color }) => <Bar key={key} name={label} dataKey={key} fill={color}
            maxBarSize={11} radius={[0, 2, 2, 0]} isAnimationActive={false}>
            <LabelList dataKey={key} position="right" formatter={barRateLabel}
              style={{ fill: 'var(--muted-foreground)', fontSize: 11, fontFamily: 'var(--font-mono), ui-monospace, monospace' }} />
          </Bar>)}
        </BarChart>
      </FinancialChartFrame>
      <ul className="grid gap-1 border-t border-border pt-2 text-sm leading-6 text-muted-foreground">
        {points.map(({ label, name, originalNominal, originalApr, ear, difference, isActual365 }) => <li key={label} className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
          <span className="min-w-0 [overflow-wrap:anywhere]"><strong className="text-foreground">{label}</strong>{name && name !== label && <> · {name}</>}</span>
          <span className="tabular-nums">
            {isActual365 ? <>Lãi quy đổi Actual/365 {formatRate(ear)}</> : <>
              {originalNominal != null && <>{manual ? 'Lãi nhập' : 'Lãi công bố'} {formatRate(originalNominal)} · </>}
              APR {formatRate(originalApr)} · EAR hiệu dụng {formatRate(ear)}
            </>}
          </span>
          {difference?.gte('0.05') && <Badge variant="warning" className="whitespace-normal">
            +{difference.toFixed(1, Decimal.ROUND_HALF_UP).replace('.', ',')}% do phí/cách tính lãi
          </Badge>}
        </li>)}
      </ul>
      {equalRates && <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
        Các gói này tính theo dư nợ giảm dần và không phát sinh phí ẩn nên APR danh nghĩa bằng lãi công bố;
        thanh màu vàng thể hiện lãi hiệu dụng ghép tháng (EAR). Hãy thử thêm phí trả trước, phí tháng
        hoặc đổi sang Lãi phẳng để thấy chênh lệch phí.
      </p>}
    </ChartCard>
    <ChartCard title="Tỷ lệ trả nợ (DTI)" className="min-w-0 [overflow-wrap:anywhere]" unit="% thu nhập" subtitle={selectedOffer} legend={thresholds}>
      <FinancialChartFrame height={95}>
        <BarChart data={[{ label: 'DTI', value: dti }]} layout="vertical" accessibilityLayer
          margin={{ top: 10, right: 24, left: 8, bottom: 1 }}>
          <CartesianGrid horizontal={false} stroke={chartColors.grid} strokeDasharray={chartGridDash} />
          <XAxis type="number" domain={[0, Math.max(60, dti ?? 0)]} tick={chartAxis} tickLine={false} axisLine={false} tickFormatter={formatRate} />
          <YAxis type="category" dataKey="label" hide />
          {thresholds.map(({ value, color }) => <ReferenceLine key={value} x={value} stroke={color} strokeDasharray="3 2" />)}
          <Bar dataKey="value" name="DTI" fill={chartColors.navy} barSize={15} radius={[0, 2, 2, 0]} isAnimationActive={false} />
          <Tooltip contentStyle={chartTooltip} formatter={rateTooltip} />
        </BarChart>
      </FinancialChartFrame>
      <p className="text-sm text-muted-foreground">{dti == null ? 'Cần thu nhập và khoản trả nợ để tính DTI.' : <strong className="tabular-nums">{formatRate(dtiPct ?? '0')} thu nhập</strong>}</p>
    </ChartCard>
  </div>
}
