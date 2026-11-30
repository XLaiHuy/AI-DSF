'use client'

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ROUTES } from '@fincopilot/shared-types'
import { ArrowRight } from 'lucide-react'
import Link from 'next/link'
import { useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { AuditHistory } from '@/components/forensic/AuditHistory'
import { Alert, Button, Card } from '@/components/ui'
import { apiClient } from '@/lib/api-client'
import { profileQuery, profileResponseSchema, requestError, sessionQuery } from '@/lib/workspace-data'
import { AccountPanel, AccountStatus } from './AccountPanel'
import { FinancialProfileForm } from './FinancialProfileForm'
import { GoalsPortfolioPanel } from './GoalsPortfolioPanel'
import { LoanPortfolioPanel } from './LoanPortfolioPanel'
import { MemoryManagerPanel } from './MemoryManagerPanel'
import { SurveyHistory } from './SurveyHistory'

const tabs = [
  ['income', 'Hồ sơ thu chi'], ['loans', 'Sổ vay & Trả nợ'], ['goals', 'Mục tiêu'], ['privacy', 'Trí nhớ & Riêng tư'],
] as const

function PrivacySettings({ userId }: { userId: string }) {
  const cache = useQueryClient()
  const profile = useQuery(profileQuery)
  const enabled = profile.data?.profile?.proactiveAlertsEnabled !== false
  const save = useMutation({
    mutationFn: (proactiveAlertsEnabled: boolean) =>
      apiClient.put('/profile', { proactiveAlertsEnabled }, { schema: profileResponseSchema }),
    onSuccess: next => {
      cache.setQueryData(profileQuery.queryKey, next)
      void cache.invalidateQueries({ queryKey: ['portfolio', userId, 'alerts'] })
    },
  })
  return <div className="space-y-4">
    <Card className="space-y-2 p-4">
      <h2 className="text-base font-semibold">Cảnh báo liên quan đến khoản vay</h2>
      <p className="text-sm text-muted-foreground">Đối chiếu Sổ vay và trí nhớ đã bật với biến động lãi suất và cảnh báo đã xác minh.</p>
      <label className="flex min-h-11 items-center gap-2 text-sm font-medium">
        <input type="checkbox" checked={enabled} disabled={save.isPending || !profile.data}
          onChange={event => save.mutate(event.target.checked)} />
        Hiện cảnh báo trong Tóm tắt tài chính
      </label>
      {save.isError && <p role="alert" className="text-sm text-destructive">{requestError(save.error, 'Chưa lưu được tùy chọn.')}</p>}
    </Card>
    <MemoryManagerPanel userId={userId} />
  </div>
}

function ProfileTabs({ userId, initialTab, loanAuditId, income }: { userId: string; initialTab?: string; loanAuditId?: string; income: ReactNode }) {
  const [active, setActive] = useState(() => Math.max(0, tabs.findIndex(([key]) => key === initialTab)))
  const buttons = useRef<(HTMLButtonElement | null)[]>([])
  function move(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1
      : event.key === 'ArrowLeft' ? (index + tabs.length - 1) % tabs.length
        : event.key === 'ArrowRight' ? (index + 1) % tabs.length : index
    if (next === index && !['Home', 'End'].includes(event.key)) return
    event.preventDefault()
    setActive(next)
    buttons.current[next]?.focus()
  }
  const panels = [income, <LoanPortfolioPanel key="loans" userId={userId} auditId={loanAuditId} />, <GoalsPortfolioPanel key="goals" userId={userId} />,
    <PrivacySettings key="privacy" userId={userId} />]
  return <div className="space-y-4">
    <div className="grid grid-cols-2 gap-1 rounded-xl border border-border bg-muted p-1 sm:grid-cols-4" role="tablist" aria-label="Hồ sơ cá nhân">
      {tabs.map(([key, label], index) => <button key={key} ref={node => { buttons.current[index] = node }}
        id={'profile-tab-' + key} aria-controls={'profile-panel-' + key} type="button" role="tab" aria-selected={active === index}
        tabIndex={active === index ? 0 : -1} onClick={() => setActive(index)} onKeyDown={event => move(event, index)}
        className={`min-h-11 rounded-lg px-2 py-1.5 text-sm leading-tight focus-visible:outline-2 focus-visible:outline-ring ${active === index ? 'bg-card font-semibold text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'}`}>
        {label}
      </button>)}
    </div>
    {tabs.map(([key], index) => <div key={key} id={'profile-panel-' + key} role="tabpanel" aria-labelledby={'profile-tab-' + key}
      hidden={active !== index} tabIndex={0} className="min-w-0">{active === index && panels[index]}</div>)}
  </div>
}

export function ProfileCenter({ notice, noticeVariant, returnTo, initialTab, loanAuditId }: {
  notice: string; noticeVariant: 'safe' | 'danger'; returnTo: string; initialTab?: string; loanAuditId?: string
}) {
  const session = useQuery(sessionQuery)
  const profile = useQuery(profileQuery)
  const [saved, setSaved] = useState(false)
  const user = session.data?.kind === 'user' ? session.data.user : undefined
  const financial = <div className="min-w-0">
    {profile.isPending && <Card className="p-5 text-sm text-muted-foreground"><p role="status">Đang tải dữ liệu tài chính…</p></Card>}
    {profile.isError && <Alert variant="danger" className="items-start">
      <p>Chưa tải được hồ sơ tài chính.</p>
      <Button variant="outline" onClick={() => void profile.refetch()}>Thử lại</Button>
    </Alert>}
    {profile.data && <FinancialProfileForm key={(profile.data.profile?.id ?? 'new') + ':' + (profile.data.profile?.trackedLoanCount ?? 0)}
      initial={profile.data.profile} initialHealth={profile.data.health ?? null} saved={saved} setSaved={setSaved} />}
  </div>
  const history = <div className="min-w-0 space-y-5">
    <AuditHistory />
    <SurveyHistory />
    {user?.role === 'ADMIN' && <Link href={ROUTES.admin}
      className="flex min-h-11 w-fit items-center gap-2 rounded-md px-2 text-sm font-medium text-primary hover:underline focus-visible:outline-2 focus-visible:outline-ring">
      Cổng vận hành quản trị <ArrowRight size={16} aria-hidden="true" />
    </Link>}
  </div>

  return (
    <div className="space-y-5">
      {notice && <Alert variant={noticeVariant} role={noticeVariant === 'safe' ? 'status' : 'alert'} className="font-medium">{notice}</Alert>}
      {session.isPending && <Card className="p-5 text-sm text-muted-foreground"><p role="status">Đang tải phiên của bạn…</p></Card>}
      {session.isError && (
        <Alert variant="danger" className="items-start">
          <p>Chưa tải được phiên của bạn.</p>
          <Button variant="outline" onClick={() => void session.refetch()}>Thử lại</Button>
        </Alert>
      )}
      {session.data && <AccountStatus session={session.data} />}
      {user ? <ProfileTabs key={user.id + ':' + initialTab} userId={user.id} initialTab={initialTab} loanAuditId={loanAuditId}
        income={<div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">{financial}{history}</div>} />
        : <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
          {session.data?.kind === 'guest' && <div className="min-w-0 xl:col-start-2 xl:row-start-1"><AccountPanel session={session.data} returnTo={returnTo} /></div>}
          <div className="min-w-0 xl:col-start-1 xl:row-span-2 xl:row-start-1">{financial}</div>
          <div className="min-w-0 xl:col-start-2">{history}</div>
        </div>}
    </div>
  )
}
