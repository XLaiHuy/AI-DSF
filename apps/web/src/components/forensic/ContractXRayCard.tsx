'use client'

import { ContractXRayResponseSchema, handoffRoutes, type ExtractedContractTerms } from '@fincopilot/shared-types'
import { useQuery } from '@tanstack/react-query'
import Link from 'next/link'
import { useState } from 'react'
import { Button } from '@/components/ui'
import { apiClient } from '@/lib/api-client'
import { sessionQuery } from '@/lib/workspace-data'
import { contractFieldLabels, ContractMissingFields } from '../survey/ContractMissingFields'

export function ContractXRayCard({ auditId }: { auditId: string }) {
  const [open, setOpen] = useState(false)
  const [mode, setMode] = useState<'pre-sign' | 'current'>('pre-sign')
  const [clipboard, setClipboard] = useState('')
  const session = useQuery(sessionQuery).data
  const query = useQuery({
    enabled: open, queryKey: ['contract-xray', auditId], retry: false,
    queryFn: ({ signal }) => apiClient.get('/forensic/audits/' + auditId + '/contract-xray', { schema: ContractXRayResponseSchema, signal }),
  })
  const report = query.data
  const profilePath = '/profile?tab=loans&auditId=' + auditId
  async function copyChecklist() {
    if (!report) return
    try {
      await navigator.clipboard.writeText(report.preSignChecklist.map(item => '- ' + item).join('\n'))
      setClipboard('Đã sao chép danh sách kiểm tra.')
    } catch {
      setClipboard('Chưa sao chép được. Bạn có thể chọn văn bản trong danh sách.')
    }
  }
  return <details className="rounded-xl border border-border bg-card px-4 py-3 sm:px-5 print-hidden" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary className="cursor-pointer py-1 text-lg font-semibold">Soi kỹ điều khoản hợp đồng</summary>
    {open && query.isPending && <p className="mt-3 text-sm" role="status">Đang tải điều khoản hợp đồng…</p>}
    {query.isError && <div className="mt-3 space-y-2">
      <p role="alert" className="text-sm text-destructive">Chưa tải được điều khoản hợp đồng.</p>
      <Button variant="outline" size="sm" onClick={() => void query.refetch()}>Thử lại</Button>
    </div>}
    {report && <div className="mt-4 space-y-4">
      <div className="grid grid-cols-1 gap-1 rounded-lg bg-muted p-1 sm:grid-cols-2" role="group" aria-label="Tình trạng hợp đồng">
        <Button size="sm" variant={mode === 'pre-sign' ? 'default' : 'ghost'} aria-pressed={mode === 'pre-sign'}
          onClick={() => { setMode('pre-sign'); setClipboard('') }}>Đang xem trước khi ký</Button>
        <Button size="sm" variant={mode === 'current' ? 'default' : 'ghost'} aria-pressed={mode === 'current'}
          onClick={() => setMode('current')}>Hợp đồng đang vay</Button>
      </div>
      {report.findings.length > 0 && <ul className="space-y-2 text-sm">
        {report.findings.map(item => <li className="space-y-1 rounded-lg border border-verdict-warning-border bg-verdict-warning-bg p-3" key={item.kind}>
          <p className="font-semibold">{item.title}</p><p>{item.detail}</p>
          {item.evidenceQuote && <blockquote className="border-s-2 ps-2 [overflow-wrap:anywhere]">“{item.evidenceQuote}”</blockquote>}
        </li>)}
      </ul>}
      <dl className="grid gap-3 text-sm sm:grid-cols-2">
        {(Object.entries(report.terms) as [keyof ExtractedContractTerms, NonNullable<ExtractedContractTerms[keyof ExtractedContractTerms]>][]).map(([key, term]) =>
          <div className="min-w-0" key={key}>
            <dt className="font-medium">{key === 'inTermAnnualRatePct' ? contractFieldLabels.annualRatePct : contractFieldLabels[key]}</dt>
            <dd className="whitespace-pre-line text-muted-foreground [overflow-wrap:anywhere]">“{typeof term === 'string' ? term : term.evidenceQuote}”</dd>
          </div>)}
      </dl>
      <ContractMissingFields fields={report.missingFields.filter(field => mode === 'current' || !field.startsWith('remaining'))} />
      {report.legalCitations.length > 0 && <details className="rounded-lg border px-3 py-2 text-sm">
        <summary className="cursor-pointer font-medium">Căn cứ pháp lý theo loại bên cho vay</summary>
        <ul className="mt-3 space-y-3">
          {report.legalCitations.map(item => <li key={item.code} className="space-y-1">
            <p>{item.articleRef} · {item.title}. {item.plainMeaning}</p>
            <a className="font-medium text-primary underline" href={item.sourceUrl} target="_blank" rel="noreferrer">{item.code}</a>
          </li>)}
        </ul>
      </details>}
      {mode === 'pre-sign' ? <div className="space-y-3 border-t pt-4 text-sm">
        <h3 className="font-semibold">Câu hỏi cần làm rõ trước khi ký</h3>
        <ul className="list-disc space-y-1 ps-5">{report.preSignChecklist.map(item => <li key={item}>{item}</li>)}</ul>
        <div className="flex flex-wrap items-center gap-3">
          <Button size="sm" variant="outline" onClick={() => void copyChecklist()}>Sao chép danh sách</Button>
          <Link className="font-medium text-primary underline" href={handoffRoutes.forensicToManual({ auditId })}>Tự nhập so sánh điều khoản</Link>
        </div>
        {clipboard && <p role="status">{clipboard}</p>}
      </div> : <div className="space-y-3 border-t pt-4 text-sm">
        <p>Dùng dư nợ và lãi suất hiện tại từ sao kê mới nhất khi so sánh hoặc lưu vào Sổ vay.</p>
        <div className="flex flex-wrap gap-3">
          <Link className="font-medium text-primary underline"
            href={handoffRoutes.forensicToRefinance({ auditId, review: '1' })}>Kiểm tra phương án đổi khoản vay</Link>
          <Link className="font-medium text-primary underline" href={session?.kind === 'user'
            ? profilePath : '/profile?tab=privacy&returnTo=' + encodeURIComponent(profilePath)}>
            {session?.kind === 'user' ? 'Thêm vào Sổ vay' : 'Đăng nhập để thêm vào Sổ vay'}
          </Link>
        </div>
      </div>}
    </div>}
  </details>
}
