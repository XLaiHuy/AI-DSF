'use client'

import { LoanRateProposalImportResultSchema, LoanRateProposalInputSchema, LoanRateProposalListSchema,
  LoanRateProposalSchema, type LoanRateProposal } from '@fincopilot/shared-types'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { z } from 'zod'
import { Badge, Button } from '@/components/ui'
import { requestError } from '@/lib/workspace-data'
import { adminClient, adminField, type AdminCredentials } from './admin-client'

const statuses = { PENDING_REVIEW: 'Chờ duyệt', APPROVED: 'Đã duyệt', REJECTED: 'Đã loại' }
const units = { YEAR: '/năm', MONTH: '/tháng', UNKNOWN: ' (chưa rõ kỳ tính)' }
const methods = { REDUCING_BALANCE: 'Trả góp đều', DECLINING_PRINCIPAL: 'Gốc trả đều', FLAT_RATE: 'Lãi trên dư nợ ban đầu' }
const extractedFile = z.object({ crawledAt: z.iso.datetime().optional(), proposals: z.array(LoanRateProposalInputSchema).min(1).max(1000) })
const endpoint = '/loan-rate-proposals'
type ReviewDecision = { id: string; decision: 'REJECTED' } | {
  id: string; decision: 'APPROVED'; targetProductId: string; observedAt?: string
}

export function LoanRateProposalQueue({ credentials }: { credentials: AdminCredentials }) {
  const client = adminClient(credentials)
  const cache = useQueryClient()
  const [status, setStatus] = useState<LoanRateProposal['status']>('PENDING_REVIEW')
  const stem = ['admin', credentials.revision, 'loan-rate-proposals']
  const refresh = () => cache.invalidateQueries({ queryKey: stem })
  const query = useQuery({ queryKey: [...stem, status], retry: false,
    queryFn: () => client.get(`${endpoint}?status=${status}`, LoanRateProposalListSchema) })
  const review = useMutation({ mutationFn: (review: ReviewDecision) =>
    client.patch(`${endpoint}/${review.id}`, {
      status: review.decision, ...(review.decision === 'APPROVED' && { targetProductId: review.targetProductId, observedAt: review.observedAt }),
    }, LoanRateProposalSchema), onSuccess: refresh })
  const upload = useMutation({ mutationFn: async (file: File) => {
    if (file.size > 2_000_000) throw new Error('Tệp vượt quá 2 MB.')
    const parsed = extractedFile.parse(JSON.parse(await file.text()))
    let accepted = 0
    let duplicates = 0
    for (let index = 0; index < parsed.proposals.length; index += 100) {
      const proposals = parsed.proposals.slice(index, index + 100).map(item => ({ ...item, observedAt: item.observedAt ?? parsed.crawledAt }))
      const result = await client.post(endpoint, { proposals }, LoanRateProposalImportResultSchema)
      accepted += result.accepted
      duplicates += result.duplicates
    }
    return { accepted, duplicates }
  }, onSettled: refresh })

  return <section aria-labelledby="loan-rate-review" className="space-y-3">
    <h2 id="loan-rate-review" className="text-lg font-semibold">Duyệt đề xuất lãi suất</h2>
    <div className="flex flex-wrap items-end gap-3">
      <label className="grid gap-1 text-sm">Trạng thái xét duyệt
        <select className={adminField} value={status} onChange={event => setStatus(event.target.value as LoanRateProposal['status'])}>
          {Object.entries(statuses).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
      <label className="grid min-w-0 gap-1 text-sm">Nhập tệp kết quả thu thập
        <input type="file" accept="application/json,.json" className={adminField} disabled={upload.isPending} onChange={event => {
          const file = event.currentTarget.files?.[0]
          if (file) upload.mutate(file)
          event.currentTarget.value = ''
        }} />
      </label>
    </div>
    {upload.isPending && <p role="status" className="text-sm text-muted-foreground">Đang nhập đề xuất…</p>}
    {upload.data && <p role="status" className="text-sm text-muted-foreground">{upload.data.accepted} đề xuất đã nhập · {upload.data.duplicates} mục trùng.</p>}
    {upload.isError && <p role="alert" className="text-sm text-destructive">{requestError(upload.error, 'Chưa nhập được. Kiểm tra tệp JSON từ lần thu thập và thử lại.')}</p>}
    {review.isError && <p role="alert" className="text-sm text-destructive">{requestError(review.error, 'Chưa lưu được quyết định xét duyệt.')}</p>}
    {query.isPending && <p role="status" className="text-sm text-muted-foreground">Đang tải đề xuất…</p>}
    {query.isError && <Button type="button" variant="outline" size="sm" onClick={() => void query.refetch()}>Tải lại đề xuất</Button>}
    {query.data?.proposals.length === 0 && <p className="text-sm text-muted-foreground">Chưa có đề xuất ở trạng thái này.</p>}
    {query.data?.proposals.map(item => <article key={item.id} className="min-w-0 space-y-2 rounded-xl border border-border bg-card p-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <strong>{item.institutionCode} · {item.rateRange.minPct.replace('.', ',')}
          {item.rateRange.maxPct !== item.rateRange.minPct && `–${item.rateRange.maxPct.replace('.', ',')}`}%{units[item.rateUnit]}</strong>
        <Badge variant={item.anomalyFlagsJson.length ? 'warning' : 'outline'}>{item.anomalyFlagsJson.length ? 'Cần xác minh lãi suất' : statuses[item.status]}</Badge>
      </div>
      <blockquote className="whitespace-pre-wrap break-words text-muted-foreground">{item.evidenceQuote}</blockquote>
      <a href={item.sourceUrl} target="_blank" rel="noreferrer" className="text-primary underline">Xem công bố của bên cho vay</a>
      <details className="space-y-1">
        <summary className="cursor-pointer font-medium">Nội dung đối chiếu</summary>
        {item.detectedCalcMethod && <p>{methods[item.detectedCalcMethod]}</p>}
        {item.detectedInterestBasis && <p>{item.detectedInterestBasis === 'ACTUAL_365' ? 'Tính lãi theo ngày thực tế/365' : 'Tính lãi theo tháng/12'}</p>}
        {[...item.diffSummaryJson, ...item.feeMentionsJson].map((note, index) => <p key={index} className="break-words text-muted-foreground">{note}</p>)}
      </details>
      {item.status !== 'REJECTED' && !item.targetProductId && <form className="min-w-0 space-y-2" onSubmit={event => {
        event.preventDefault()
        const values = new FormData(event.currentTarget)
        const targetProductId = values.get('target')
        const observedDate = values.get('observedDate')
        if (typeof targetProductId === 'string' && targetProductId) {
          const observedAt = typeof observedDate === 'string' && observedDate ? new Date(observedDate).toISOString() : undefined
          review.mutate({ id: item.id, decision: 'APPROVED', targetProductId, observedAt })
        }
      }}>
        {!item.anomalyFlagsJson.length && (item.targetProducts?.length ? <label className="grid min-w-0 gap-1">
          Gói vay áp dụng
          <select name="target" className={`${adminField} w-full min-w-0 max-w-full`} required disabled={review.isPending}
            defaultValue={item.suggestedTargetProductId ?? ''}>
            <option value="" disabled>Chọn gói vay</option>
            {item.targetProducts.map(product => <option key={product.id} value={product.id}>{product.productName}</option>)}
          </select>
        </label> : <p className="text-muted-foreground">Chưa có gói đang hoạt động phù hợp với bằng chứng này.</p>)}
        {!item.observedAt && !item.anomalyFlagsJson.length && Boolean(item.targetProducts?.length) && <label className="grid min-w-0 gap-1">
          Ngày thu thập lãi suất
          <input type="date" name="observedDate" className={adminField} required disabled={review.isPending} />
        </label>}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" size="sm" disabled={review.isPending || Boolean(item.anomalyFlagsJson.length) || !item.targetProducts?.length}>Duyệt và cập nhật gói vay</Button>
          {item.status === 'PENDING_REVIEW' && <Button type="button" size="sm" variant="outline" disabled={review.isPending}
            onClick={() => review.mutate({ id: item.id, decision: 'REJECTED' })}>Loại đề xuất</Button>}
        </div>
      </form>}
    </article>)}
  </section>
}
