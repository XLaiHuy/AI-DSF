'use client'

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ROUTES } from '@fincopilot/shared-types'
import { ArrowRight, Pencil, Settings2, UserRound } from 'lucide-react'
import Image from 'next/image'
import Link from 'next/link'
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { RecentActivity } from '@/components/home/OverviewWidgets'
import { DeskOnline } from '@/components/radar/DeskNavigation'
import { Alert, Badge, Button, Card } from '@/components/ui'
import { apiClient } from '@/lib/api-client'
import { profileQuery, profileResponseSchema, requestError, sessionQuery } from '@/lib/workspace-data'
import { AccountPanel, AccountStatus } from './AccountPanel'
import { FinancialProfileForm } from './FinancialProfileForm'
import { GoalsPortfolioPanel } from './GoalsPortfolioPanel'
import { LoanPortfolioPanel } from './LoanPortfolioPanel'
import { MemoryManagerPanel } from './MemoryManagerPanel'
import { ProfileDashboard } from './ProfileDashboard'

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

function ProfileTabs({ label, tabs, active, setActive }: {
  label: string; tabs: readonly { key: string; label: string; content: ReactNode; preserve?: boolean }[]
  active: number; setActive: (index: number) => void
}) {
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
  const [active, setActive] = useState(initialTab === 'privacy' ? 1 : 0)
  const [editChoice, setEditChoice] = useState<boolean>()
  const user = session.data?.kind === 'user' ? session.data.user : undefined
  const guest = session.data?.kind === 'guest' ? session.data : undefined
  const profileData = profile.data?.profile
  const editOpen = editChoice ?? (profileData?.monthlyIncomeVnd == null || profileData.monthlyExpenseVnd == null)
  const portfolioTarget = initialTab === 'goals' ? 'profile-goals' : initialTab === 'loans' || loanAuditId ? 'profile-loans' : undefined
  useEffect(() => {
    if (user && active === 0 && portfolioTarget) document.getElementById(portfolioTarget)?.scrollIntoView({ block: 'start' })
  }, [active, user, portfolioTarget])

  const finance = <div className="space-y-4">
    {profile.isPending && <Card className="p-4 text-sm text-muted-foreground"><p role="status">Đang tải dữ liệu tài chính…</p></Card>}
    {profile.isError && <Alert variant="danger" className="items-start">
      <p>Chưa tải được hồ sơ tài chính.</p>
      <Button variant="outline" onClick={() => void profile.refetch()}>Thử lại</Button>
    </Alert>}
    {profile.data && <>
      <ProfileDashboard profile={profile.data.profile} health={profile.data.health ?? null} userId={user?.id} />
      <FinancialProfileForm key={(profileData?.id ?? 'new') + ':' + (profileData?.trackedLoanCount ?? 0)}
        initial={profile.data.profile} initialHealth={profile.data.health ?? null} saved={saved} setSaved={setSaved}
        editOpen={editOpen} openEditor={() => setEditChoice(true)} />
    </>}
    <div className="profile-portfolio-grid">
      {user && <section aria-labelledby="profile-portfolio-title" className="min-w-0 space-y-4 rounded-xl border bg-card p-4">
        <h2 id="profile-portfolio-title" className="text-lg font-semibold">Sổ vay &amp; Mục tiêu</h2>
        <section id="profile-loans" className="scroll-mt-20"><LoanPortfolioPanel userId={user.id} auditId={loanAuditId} /></section>
        <section id="profile-goals" className="scroll-mt-20 border-t border-border pt-4"><GoalsPortfolioPanel userId={user.id} /></section>
      </section>}
      <aside aria-label="Hoạt động gần đây" className="min-w-0">
        <RecentActivity inProfile />
        {user?.role === 'ADMIN' && <Link href={ROUTES.admin} className="mt-2 inline-flex min-h-11 items-center gap-2 px-2 text-sm font-medium text-primary hover:underline">
          Cổng vận hành quản trị <ArrowRight size={16} aria-hidden="true" />
        </Link>}
      </aside>
    </div>
  </div>

  const privacy = <div className="space-y-4">
    {session.data && <AccountStatus session={session.data} />}
    {user && <PrivacySettings userId={user.id} />}
    {guest && <AccountPanel session={guest} returnTo={returnTo} />}
  </div>

  return <div className="space-y-4">
    {notice && <Alert variant={noticeVariant} role={noticeVariant === 'safe' ? 'status' : 'alert'} className="font-medium">{notice}</Alert>}
    {session.isError && <Alert variant="danger" className="items-start">
      <p>Chưa tải được phiên của bạn.</p>
      <Button variant="outline" onClick={() => void session.refetch()}>Thử lại</Button>
    </Alert>}
    <div className="profile-account-bar">
      <span className="profile-account-avatar">{user?.avatarUrl
        ? <Image unoptimized src={user.avatarUrl} alt="" width={40} height={40} />
        : <UserRound size={20} aria-hidden="true" />}</span>
      <div className="profile-account-name">
        <strong>{user?.displayName || (user ? 'Tài khoản cá nhân' : 'Tài khoản khách')}</strong>
        <div><DeskOnline />{user?.authProvider === 'GOOGLE' && <Badge variant="outline">Google</Badge>}</div>
      </div>
      <div className="profile-account-actions">
        <Button variant="outline" type="button" aria-pressed={active === 1} onClick={() => setActive(active === 1 ? 0 : 1)}>
          <Settings2 size={16} aria-hidden="true" /> Cài đặt tài khoản
        </Button>
        <Button variant="outline" type="button" aria-expanded={active === 0 && editOpen}
          aria-controls="profile-number-editor" disabled={!profile.data} onClick={() => {
            setEditChoice(active === 0 ? !editOpen : true)
            setActive(0)
          }}><Pencil size={16} aria-hidden="true" /> Chỉnh sửa thông số</Button>
      </div>
    </div>
    <ProfileTabs label="Hồ sơ cá nhân" active={active} setActive={setActive} tabs={[
      { key: 'finance', label: 'Tài chính của tôi', content: finance, preserve: true },
      { key: 'privacy', label: 'Trí nhớ & Riêng tư', content: privacy },
    ]} />
  </div>
}
