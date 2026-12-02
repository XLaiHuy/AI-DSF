import type { CopilotRichCard as CardData, CopilotToolTraceItem } from '@fincopilot/shared-types'
import { ArrowUpRight } from 'lucide-react'
import Link from 'next/link'
import { useId, useState, type ReactNode } from 'react'
import { formatCatalogDate, freshnessLabels } from '@/lib/catalog-provenance'
import { formatRate } from '@/lib/financial-format'
import { formatVietnamTime, formatVnd } from '@/lib/workspace-data'

const statusLabels = { done: 'Đã đối chiếu', empty: 'Chưa có dữ liệu phù hợp', skipped: 'Chưa truy cập được' }
const riskLabels = {
  SAFE: 'An toàn', MODERATE: 'Trung bình', HIGH_PRESSURE: 'Áp lực cao', CRITICAL_OVERLOAD: 'Quá tải', UNAVAILABLE: 'Chưa đủ dữ liệu',
}
const recommendationLabels = {
  WORTH_REFINANCING: 'Có thể cân nhắc chuyển khoản vay',
  MARGINAL: 'Mức tiết kiệm thấp',
  KEEP_CURRENT: 'Giữ khoản vay hiện tại',
}
const optionalRate = (value: string | null) => value == null ? '—' : formatRate(value)
const amount = (value: string | null) => formatVnd(value)

function CardAction({ href, children }: { href: string; children: ReactNode }) {
  return <Link href={href} className="inline-flex min-h-9 max-w-full items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground [overflow-wrap:anywhere]">
    {children}<ArrowUpRight size={13} aria-hidden="true" className="shrink-0" />
  </Link>
}

function Metrics({ items }: { items: [string, ReactNode][] }) {
  return <dl className="grid min-w-0 grid-cols-2 gap-2 text-xs tabular-nums">
    {items.map(([label, value]) => <div key={label} className="min-w-0 rounded-md bg-muted/60 px-2.5 py-2 [overflow-wrap:anywhere]">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 font-semibold">{value}</dd>
    </div>)}
  </dl>
}

function ToolTrace({ trace }: { trace: readonly CopilotToolTraceItem[] }) {
  const checked = trace.filter(({ status }) => status !== 'skipped')
  const traceLabel: Record<CopilotToolTraceItem['tool'], string> = {
    PROFILE_HEALTH: 'Hồ sơ', LOAN_SURVEY: 'Bảng lãi ngân hàng', INVESTMENT_SURVEY: 'Danh mục tích lũy',
    REFINANCE_SIM: 'Phương án đổi khoản vay', RADAR_ALERTS: 'Cảnh báo mới', SAFE_LOAN_LIMIT: 'Khả năng vay', GOAL_PLANNER: 'Mục tiêu',
    RADAR_NEWS_TODAY: 'Tin tài chính và cảnh báo',
  }
  return <details className="group rounded-lg border border-border bg-muted/40 px-2.5 text-xs">
    <summary className="min-h-9 cursor-pointer py-2 font-medium [overflow-wrap:anywhere] focus-visible:outline-primary">
      {checked.length ? <>
        <span className="inline-block max-w-[calc(100%-1rem)] truncate align-bottom group-open:hidden">
          Đã đối chiếu: {[...new Set(checked.map(({ tool }) => traceLabel[tool]))].join(' · ')}
        </span>
        <span className="hidden max-w-[calc(100%-1rem)] truncate align-bottom group-open:inline-block">
          Đã đối chiếu {checked.length} công cụ xác thực · {checked.map(({ label }) => label).join(' · ')}
        </span>
      </> : 'Xem nguồn cần đối chiếu'}
    </summary>
    <ol className="divide-y divide-border border-t border-border">
      {trace.map(({ tool, label, summary, status }, index) => <li key={`${tool}-${index}`} className="py-2 [overflow-wrap:anywhere]">
        <p className="font-semibold">{label}</p>
        <p className="text-muted-foreground">{statusLabels[status]}</p>
        <p>{summary}</p>
      </li>)}
    </ol>
  </details>
}

const cardLabels: Record<CardData['kind'], string> = {
  PROFILE_SNAPSHOT: 'Hồ sơ thu chi', SAFE_LOAN_LIMIT: 'Khả năng vay', LOAN_PLAN: 'Gói phù hợp',
  REFINANCE_PLAN: 'Đổi khoản vay', GOAL_PLANNER: 'Mục tiêu', RADAR_BRIEF: 'Cảnh báo', RADAR_NEWS_TODAY: 'Tin hôm nay', INVESTMENT_PLAN: 'Tích lũy',
}

export function CopilotRichCard({ card, cards, trace, surveyActionLabel }: {
  card?: CardData; cards?: readonly CardData[]; trace?: readonly CopilotToolTraceItem[]; surveyActionLabel?: string
}) {
  const [selected, setSelected] = useState(0)
  const id = useId()
  const items = cards?.length ? cards : card ? [card] : []
  const active = Math.min(selected, Math.max(0, items.length - 1))
  return <div className="min-w-0 space-y-2 pt-2">
    {!!trace?.length && <ToolTrace trace={trace} />}
    {!!items.length && <section className="min-w-0 space-y-2.5 rounded-lg border border-border bg-background p-2.5 sm:p-3">
      {items.length > 1 && <div role="tablist" aria-label="Kết quả đối chiếu" className="flex flex-wrap gap-1 border-b border-border pb-2">
        {items.map((item, index) => <button type="button" role="tab" aria-selected={active === index}
          aria-controls={`${id}-panel-${index}`} id={`${id}-tab-${index}`} tabIndex={active === index ? 0 : -1} key={index}
          className="min-h-10 rounded-md px-2.5 text-sm aria-selected:bg-accent aria-selected:text-accent-foreground focus-visible:outline-2 focus-visible:outline-ring"
          onClick={() => setSelected(index)} onKeyDown={event => {
            if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
            event.preventDefault()
            const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
              : (index + (event.key === 'ArrowRight' ? 1 : -1) + items.length) % items.length
            setSelected(next)
            document.getElementById(`${id}-tab-${next}`)?.focus()
          }}>{index + 1} · {cardLabels[item.kind]}</button>)}
      </div>}
      {items.length === 1 ? <CardBody card={items[0]} surveyActionLabel={surveyActionLabel} />
        : items.map((item, index) => <div key={index} id={`${id}-panel-${index}`} role="tabpanel"
          aria-labelledby={`${id}-tab-${index}`} hidden={index !== active} tabIndex={0} className="space-y-2.5">
          {index === active && <CardBody card={item} surveyActionLabel={index === 0 ? surveyActionLabel : undefined} />}
        </div>)}
    </section>}
  </div>
}

function OfferProvenance({ offer }: { offer: Extract<CardData, { kind: 'LOAN_PLAN' | 'INVESTMENT_PLAN' }>['topOffers'][number] }) {
  if (!offer.sourceLabel) return null
  const date = formatCatalogDate(offer.effectiveDate)
  return <p className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5 text-muted-foreground">
    <span>{offer.sourceLabel}{date && ' · ' + date}</span>
    {offer.freshnessTier && <span className="rounded bg-muted px-1.5 py-0.5 font-medium">{freshnessLabels[offer.freshnessTier]}</span>}
  </p>
}

function CardBody({ card, surveyActionLabel }: { card: CardData; surveyActionLabel?: string }) {
  switch (card.kind) {
    case 'LOAN_PLAN':
      return <>
        <h3 className="font-semibold">Kế hoạch vay · {card.categoryLabel}</h3>
        <Metrics items={[
          ['Khoản vay', amount(card.principalVnd)], ['Kỳ hạn', card.termMonths + ' tháng'],
          [card.topOffers.length ? 'Tỷ lệ trả nợ trên thu nhập (DTI)' : 'Tỷ lệ trả nợ hiện tại trên thu nhập (DTI)', optionalRate(card.dtiPct)],
          [card.topOffers.length ? 'Dòng tiền còn lại' : 'Dòng tiền dư hiện tại', amount(card.disposableCashflowVnd)],
        ]} />
        <p className="text-xs text-muted-foreground">{riskLabels[card.dtiRiskBand]} · {card.profileUsed ? 'Có dùng dữ liệu tài chính' : 'Chưa có đủ dữ liệu tài chính'}</p>
        {!!card.topOffers.length && <ul className="divide-y divide-border text-xs [overflow-wrap:anywhere]">
          {card.topOffers.map((offer, index) => <li key={index} className="space-y-0.5 py-2">
            <p className="font-semibold">{offer.institutionName} · {offer.productName}</p>
            <p>Tháng đầu {amount(offer.monthlyPaymentFirstVnd)} · Chi phí vay mỗi năm (APR) {formatRate(offer.effectiveAprPct)}</p>
            <p className="text-muted-foreground">Lãi và phí {amount(offer.totalInterestAndFeesVnd)} · Uy tín {offer.trustScore}/100</p>
            <OfferProvenance offer={offer} />
          </li>)}
        </ul>}
        <CardAction href={card.openSurveyHref}>{surveyActionLabel ?? 'Mở bảng trả nợ trong Khảo sát'}</CardAction>
      </>
    case 'INVESTMENT_PLAN':
      return <>
        <h3 className="font-semibold">Dự phóng đầu tư và tích lũy</h3>
        <Metrics items={[['Vốn ban đầu', amount(card.initialVnd)], ['Góp mỗi tháng', amount(card.monthlyContributionVnd)]]} />
        <p className="text-xs text-muted-foreground">Kỳ hạn {card.termMonths} tháng · giá trị dự phóng sau phí và thuế</p>
        {!!card.topOffers.length && <ul className="divide-y divide-border text-xs [overflow-wrap:anywhere]">
          {card.topOffers.map((offer, index) => <li key={index} className="space-y-0.5 py-2">
            <p className="font-semibold">{offer.categoryLabel} · {offer.institutionName}</p>
            <p>{offer.productName} · {formatRate(offer.annualReturnPct)}/năm</p>
            <p>Cuối kỳ <strong>{amount(offer.netValueVnd)}</strong></p>
            <p className="text-muted-foreground">Vốn {amount(offer.totalContributedVnd)} · Lãi ròng {amount(offer.netProfitVnd)}</p>
            <OfferProvenance offer={offer} />
          </li>)}
        </ul>}
        <CardAction href={card.openSurveyHref}>{surveyActionLabel ?? 'Mở Khảo sát đầu tư và tích lũy'}</CardAction>
      </>
    case 'REFINANCE_PLAN':
      return <>
        <h3 className="font-semibold">Mô phỏng đổi khoản vay</h3>
        <p className="text-xs text-muted-foreground">{amount(card.remainingPrincipalVnd)} · {card.remainingTermMonths} tháng · {formatRate(card.currentAnnualRatePct)}/năm</p>
        {card.bestBankName && <p className="text-xs font-semibold [overflow-wrap:anywhere]">{card.bestBankName} · {card.recommendation && recommendationLabels[card.recommendation]}</p>}
        {card.recommendation && <Metrics items={[
          ['Chênh lệch tháng đầu', amount(card.monthlySavingsVnd)], ['Chi phí chuyển', amount(card.totalSwitchCostVnd)],
          ['Tháng hòa vốn', card.breakEvenMonth ?? '—'], ['Tiết kiệm ròng', amount(card.netSavingsVnd)],
        ]} />}
        <CardAction href={card.openSurveyHref}>{surveyActionLabel ?? 'Mở mô phỏng đổi khoản vay'}</CardAction>
      </>
    case 'RADAR_NEWS_TODAY':
      return <>
        <h3 className="font-semibold">Tin tài chính và cảnh báo gần đây</h3>
        <ul className="divide-y divide-border text-sm [overflow-wrap:anywhere]">
          {card.items.map(item => <li key={item.id} className="space-y-1 py-2">
            <p className="text-xs text-muted-foreground">
              {item.category === 'SCAM' ? 'An toàn' : 'Tài chính'} · {formatVietnamTime(item.publishedAt)}
              {item.sourceName && ' · ' + item.sourceName}
            </p>
            <Link href={item.href} className="font-semibold text-primary underline underline-offset-2">{item.title}</Link>
            {item.summary !== item.title && <p>{item.summary}</p>}
          </li>)}
        </ul>
      </>
    case 'RADAR_BRIEF':
      return <>
        <h3 className="font-semibold">Bảng tin &amp; Thị trường</h3>
        <p className="text-xs text-muted-foreground">{card.windowLabel} · {card.totalVerified} cảnh báo đã xác minh</p>
        {!!card.alerts.length && <ul className="divide-y divide-border text-xs [overflow-wrap:anywhere]">
          {card.alerts.map(alert => <li key={alert.id} className="space-y-1 py-2">
            <p className="font-semibold">{alert.title}</p>
            <p className="text-muted-foreground">{formatVietnamTime(alert.publishedAt)}{alert.vnAisLabel && ' · ' + alert.vnAisLabel}</p>
            <Link className="inline-block py-1 text-primary underline underline-offset-2" href={alert.handoffHref}>Đối chiếu trong Giám định</Link>
          </li>)}
        </ul>}
        {!!card.marketRates.length && <div className="space-y-1.5 border-t border-border pt-2 text-xs">
          <h4 className="font-semibold">Mặt bằng lãi niêm yết</h4>
          <ul className="space-y-1.5">
            {card.marketRates.map(rate => <li key={rate.label}>
              <span className="font-medium">{rate.label}</span> · {formatRate(rate.minRatePct)} – {formatRate(rate.maxRatePct)}/năm
              <span className="block text-muted-foreground">Trung vị {formatRate(rate.medianRatePct)} · {rate.sampleCount} sản phẩm</span>
            </li>)}
          </ul>
        </div>}
        <CardAction href={card.openRadarHref}>Mở Bảng tin &amp; Thị trường</CardAction>
      </>
    case 'SAFE_LOAN_LIMIT':
      return <>
        <h3 className="font-semibold">Số tiền vay tối đa theo ngân sách</h3>
        <p className="text-sm text-muted-foreground">Trần vay tối đa an toàn <span className="ml-1 text-lg font-semibold text-primary">{amount(card.maxSafePrincipalVnd)}</span></p>
        <Metrics items={[
          ['Thu nhập mỗi tháng', amount(card.monthlyIncomeVnd)], ['Chi phí sinh hoạt', amount(card.monthlyExpenseVnd)],
          ['Đang trả nợ mỗi tháng', amount(card.existingDebtPaymentVnd)], ['Mức trả góp thoải mái', amount(card.comfortableEmiVnd ?? null)],
          ['Trần trả góp thêm', amount(card.maxSafeEmiVnd)],
        ]} />
        <p className="text-xs text-muted-foreground">{card.termMonths} tháng · lãi cao nhất dùng để tính {formatRate(card.referenceRatePct)}/năm. Ước tính theo dư nợ giảm dần, chưa tính phí.</p>
        <CardAction href={card.openSurveyHref}>{surveyActionLabel ?? 'Mở Khảo sát khoản vay'}</CardAction>
      </>
    case 'GOAL_PLANNER':
      return <>
        <h3 className="font-semibold">Khoản góp để đạt mục tiêu</h3>
        <p className="text-lg font-semibold text-primary">{amount(card.requiredMonthlyContributionVnd)} <span className="text-xs font-medium">/tháng</span></p>
        <Metrics items={[
          ['Mục tiêu', amount(card.targetVnd)], ['Vốn ban đầu', amount(card.initialVnd)],
          ['Thời gian góp', card.termMonths + ' tháng'], ['Dự kiến cuối kỳ', amount(card.projectedNetValueVnd)],
        ]} />
        <p className="text-xs text-muted-foreground">{card.referenceCategoryLabel} · lợi suất giả định {formatRate(card.referenceAnnualReturnPct)}/năm.</p>
        <CardAction href={card.openSurveyHref}>{surveyActionLabel ?? 'Mở Khảo sát đầu tư và tích lũy'}</CardAction>
      </>
    case 'PROFILE_SNAPSHOT':
      return <>
        <h3 className="font-semibold">Sức khỏe tài chính</h3>
        <p className="text-xs text-muted-foreground">{card.summary}</p>
        <Metrics items={[
          ['Điểm sức khỏe', card.score == null ? '—' : card.score + '/100'], ['Tỷ lệ trả nợ trên thu nhập (DTI)', optionalRate(card.dtiPct)],
          ['Quỹ dự phòng', card.emergencyMonths == null ? '—' : card.emergencyMonths.replace('.', ',') + ' tháng'],
          ['Mức trả góp thoải mái', amount(card.maxSafeEmiVnd)], ['Trần trả góp thêm', amount(card.safeEmiVnd ?? null)],
          ['Dòng tiền dư mỗi tháng', amount(card.monthlySurplusVnd)],
        ]} />
        <CardAction href={card.openProfileHref}>Mở Hồ sơ tài chính</CardAction>
      </>
  }
}
