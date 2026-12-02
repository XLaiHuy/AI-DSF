import { Suspense } from 'react'
import { ForensicRouteWorkbench } from './ForensicRouteWorkbench'

export function ForensicReportView({ id }: { id?: string }) {
  return <div className="forensic-workspace-shell">
    <Suspense fallback={<p className="text-sm text-muted-foreground" role="status">Đang mở giám định…</p>}>
      <ForensicRouteWorkbench auditId={id} uploadMaxMb={configuredLimit(process.env.UPLOAD_MAX_MB, 20)}
        pdfMaxPages={configuredLimit(process.env.PDF_MAX_PAGES, 25)} />
    </Suspense>
  </div>
}

function configuredLimit(value: string | undefined, fallback: number) {
  const parsed = Number(value)
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback
}
