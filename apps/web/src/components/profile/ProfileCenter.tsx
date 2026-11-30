'use client'

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ROUTES } from '@fincopilot/shared-types'
import { ArrowRight } from 'lucide-react'
import Link from 'next/link'
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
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
      void cache.invalidateQueries({ queryKey: ['radar-spotlight', userId] })
    },
  })
  return <div className="space-y-4">
    <Card className="space-y-2 p-4">
      <h2 className="text-base font-semibold">Cảnh báo liên quan đến khoản vay</h2>
      <p className="text-sm text-muted-foreground">Đối chiếu Sổ vay và trí nhớ đã bật với biến động lãi suất và cảnh báo đã xác minh.</p>
      <label className="flex min-h-11 items-center gap-2 text-sm font-medium">
        <input type="checkbox" checked={enabled} disabled={save.isPending || !profile.data}
          onChange={event => save.mutate(event.target.checked)} />
        Hiện cảnh báo trong phần tổng hợp hôm nay
      </label>
      {save.isError && <p role="alert" className="text-sm text-destructive">{requestError(save.error, 'Chưa lưu được tùy chọn.')}</p>}
    </Card>
    <MemoryManagerPanel userId={userId} />
  </div>
}

function ProfileTabs({ label, tabs, initial = 0 }: {
  label: string; tabs: readonly { key: string; label: string; content: ReactNode; preserve?: boolean }[]; initial?: number
}) {
  const [active, setActive] = useState(initial)
  const id = useId()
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
  return <div className="space-y-4">
    <div className="grid grid-cols-2 gap-1 rounded-xl border border-border bg-muted p-1" role="tablist" aria-label={label}>
      {tabs.map(({ key, label: tabLabel }, index) => <button key={key} ref={node => { buttons.current[index] = node }}
        id={id + '-' + key} type="button" role="tab" aria-selected={active === index} aria-controls={id + '-' + key + '-panel'}
        tabIndex={active === index ? 0 : -1} onClick={() => setActive(index)} onKeyDown={event => move(event, index)}
        className="relative min-h-11 rounded-lg px-1.5 py-1.5 text-sm font-medium leading-tight text-muted-foreground
          hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring
          aria-selected:bg-card aria-selected:text-foreground aria-selected:after:absolute aria-selected:after:inset-x-3
          aria-selected:after:bottom-0 aria-selected:after:border-b-2 aria-selected:after:border-primary">
        {tabLabel}
      </button>)}
    </div>
    {tabs.map(({ key, content, preserve }, index) => <div key={key} id={id + '-' + key + '-panel'} role="tabpanel" aria-labelledby={id + '-' + key}
      hidden={active !== index} tabIndex={active === index ? 0 : undefined} className="min-w-0">
      {(active === index || preserve) && content}
    </div>)}
  </div>
}

export function ProfileCenter({ notice, noticeVariant, returnTo, initialTab, loanAuditId }: {
  notice: string; noticeVariant: 'safe' | 'danger'; returnTo: string; initialTab?: string; loanAuditId?: string
}) {
  const session = useQuery(sessionQuery)
  const profile = useQuery(profileQuery)
  const [saved, setSaved] = useState(false)
  const user = session.data?.kind === 'user' ? session.data.user : undefined
  const guest = session.data?.kind === 'guest' ? session.data : undefined
  const portfolioTarget = initialTab === 'goals' ? 'profile-goals' : initialTab === 'loans' || loanAuditId ? 'profile-loans' : undefined
  const showPortfolio = Boolean(user) && initialTab !== 'privacy'
  useEffect(() => {
    if (showPortfolio && portfolioTarget) document.getElementById(portfolioTarget)?.scrollIntoView({ block: 'start' })
  }, [showPortfolio, portfolioTarget])
  const financial = <div className="min-w-0">
    {profile.isPending && <Card className="p-5 text-sm text-muted-foreground"><p role="status">Đang tải dữ liệu tài chính…</p></Card>}
    {profile.isError && <Alert variant="danger" className="items-start">
      <p>Chưa tải được hồ sơ tài chính.</p>
      <Button variant="outline" onClick={() => void profile.refetch()}>Thử lại</Button>
    </Alert>}
    {profile.data && <FinancialProfileForm key={(profile.data.profile?.id ?? 'new') + ':' + (profile.data.profile?.trackedLoanCount ?? 0)}
      initial={profile.data.profile} initialHealth={profile.data.health ?? null} saved={saved} setSaved={setSaved} />}
  </div>
  const history = <aside aria-label="Hoạt động gần đây" className={`min-w-0 space-y-3 xl:col-start-2 ${guest ? 'xl:row-start-2' : 'xl:row-start-1'}`}>
    <Card className="gap-3 p-4 sm:p-5">
      <h2 className="text-base font-semibold">Hoạt động gần đây</h2>
      <ProfileTabs label="Lịch sử hoạt động" tabs={[
        { key: 'audit', label: 'Lịch sử giám định', content: <AuditHistory embedded /> },
        { key: 'survey', label: 'Lịch sử khảo sát', content: <SurveyHistory /> },
      ]} />
    </Card>
    {user?.role === 'ADMIN' && <Link href={ROUTES.admin}
      className="flex min-h-11 w-fit items-center gap-2 rounded-md px-2 text-sm font-medium text-primary hover:underline focus-visible:outline-2 focus-visible:outline-ring">
      Cổng vận hành quản trị <ArrowRight size={16} aria-hidden="true" />
    </Link>}
  </aside>
  const financeSection = <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
    {guest && <div className="min-w-0 space-y-4 xl:col-start-2 xl:row-start-1">
      <AccountStatus session={guest} /><AccountPanel session={guest} returnTo={returnTo} />
    </div>}
    <div className={`min-w-0 space-y-5 xl:col-start-1 xl:row-start-1 ${guest ? 'xl:row-span-2' : ''}`}>
      {financial}
      {user && <section aria-labelledby="profile-portfolio-title" className="space-y-5 border-t border-border pt-5">
        <h2 id="profile-portfolio-title" className="text-xl font-semibold">Sổ vay &amp; Mục tiêu</h2>
        <section id="profile-loans" className="scroll-mt-20"><LoanPortfolioPanel userId={user.id} auditId={loanAuditId} /></section>
        <section id="profile-goals" className="scroll-mt-20 border-t border-border pt-5"><GoalsPortfolioPanel userId={user.id} /></section>
      </section>}
    </div>
    {history}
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
      {session.data?.kind === 'user' && <AccountStatus session={session.data} />}
      <ProfileTabs key={(user?.id ?? 'guest') + ':' + initialTab} label="Hồ sơ cá nhân" initial={initialTab === 'privacy' ? 1 : 0} tabs={[
        { key: 'finance', label: 'Tài chính của tôi', content: financeSection, preserve: true },
        { key: 'privacy', label: 'Trí nhớ & Riêng tư', content: user
          ? <PrivacySettings userId={user.id} />
          : <Card className="p-4 text-sm text-muted-foreground">Đăng nhập để quản lý trí nhớ và cảnh báo về các khoản vay của bạn.</Card> },
      ]} />
    </div>
  )
}
