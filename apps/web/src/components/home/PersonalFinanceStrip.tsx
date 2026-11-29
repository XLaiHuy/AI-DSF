'use client'

import { ProactiveAlertResponseSchema } from '@fincopilot/shared-types'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Wallet, X } from 'lucide-react'
import Link from 'next/link'
import { apiClient } from '@/lib/api-client'
import { formatVnd, profileQuery, requestError } from '@/lib/workspace-data'

export function PersonalFinanceStrip({ userId }: { userId: string }) {
  const cache = useQueryClient()
  const profile = useQuery(profileQuery)
  const queryKey = ['portfolio', userId, 'alerts']
  const alerts = useQuery({
    queryKey, retry: false,
    queryFn: ({ signal }) => apiClient.get('/profile/proactive-alerts', { schema: ProactiveAlertResponseSchema, signal }),
  })
  const dismiss = useMutation({
    mutationFn: (key: string) => apiClient.post('/profile/proactive-alerts/dismiss', { key }),
    onSuccess: () => cache.invalidateQueries({ queryKey }),
  })
  const alert = alerts.data?.enabled ? alerts.data.items[0] : undefined
  const debt = profile.data?.profile?.userId === userId ? profile.data.profile.existingDebtPaymentVnd : null
  const alertHref = alert?.articleId ? '/radar/' + alert.articleId
    : alert?.kind === 'VERIFIED_THREAT' ? '/?tab=alerts' : '/profile?tab=loans'
  return <aside aria-label="Tóm tắt tài chính của bạn" className="mt-3 flex min-w-0 items-center gap-2 rounded-xl border border-border bg-card px-3 py-2 text-sm">
    <Wallet size={18} aria-hidden="true" className="shrink-0 text-primary" />
    <div className="min-w-0 flex-1">
      <Link href="/profile" className="block text-sm font-semibold leading-tight text-primary hover:underline">Tóm tắt tài chính của bạn</Link>
      {alert ? <Link href={alertHref} title={alert.summary} className="block truncate text-xs text-muted-foreground hover:underline">
        {alert.monthlyDeltaVnd != null && alert.monthlyDeltaVnd !== '0' && <strong>{alert.monthlyDeltaVnd.startsWith('-') ? '' : '+'}{formatVnd(alert.monthlyDeltaVnd)}/tháng · </strong>}
        {alert.summary}
      </Link> : <p className="truncate text-xs text-muted-foreground">{debt == null ? 'Mở Sổ vay và mục tiêu' : 'Trả nợ mỗi tháng ' + formatVnd(debt)}</p>}
      {dismiss.isError && <p role="alert" className="text-xs text-destructive">{requestError(dismiss.error, 'Chưa ẩn được cảnh báo.')}</p>}
    </div>
    {alert && <button type="button" aria-label="Ẩn cảnh báo này" disabled={dismiss.isPending} onClick={() => dismiss.mutate(alert.key)}
      className="grid size-11 shrink-0 place-items-center rounded-lg text-muted-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring">
      <X size={16} aria-hidden="true" />
    </button>}
  </aside>
}
