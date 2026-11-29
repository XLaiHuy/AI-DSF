'use client'

import { useQuery } from '@tanstack/react-query'
import { ROUTES } from '@fincopilot/shared-types'
import { ArrowRight } from 'lucide-react'
import Link from 'next/link'
import { useState } from 'react'
import { AuditHistory } from '@/components/forensic/AuditHistory'
import { Alert, Button, Card } from '@/components/ui'
import { profileQuery, sessionQuery } from '@/lib/workspace-data'
import { AccountPanel, AccountStatus } from './AccountPanel'
import { FinancialProfileForm } from './FinancialProfileForm'
import { MemoryManagerPanel } from './MemoryManagerPanel'
import { SurveyHistory } from './SurveyHistory'

export function ProfileCenter({ notice, noticeVariant, returnTo }: { notice: string; noticeVariant: 'safe' | 'danger'; returnTo: string }) {
  const session = useQuery(sessionQuery)
  const profile = useQuery(profileQuery)
  const [saved, setSaved] = useState(false)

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
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <div className="order-2 min-w-0 xl:order-none">
        {profile.isPending && (
          <Card className="p-5 text-sm text-muted-foreground"><p role="status">Đang tải dữ liệu tài chính…</p></Card>
        )}
        {profile.isError && (
          <Alert variant="danger" className="items-start">
            <p>Chưa tải được hồ sơ tài chính.</p>
            <Button variant="outline" onClick={() => void profile.refetch()}>Thử lại</Button>
          </Alert>
        )}
        {profile.data && (
          <FinancialProfileForm key={profile.data.profile?.id ?? 'new'} initial={profile.data.profile}
            initialHealth={profile.data.health ?? null} saved={saved} setSaved={setSaved} />
        )}
        </div>
        <aside className="contents xl:block xl:min-w-0 xl:space-y-5">
          {session.data?.kind === 'guest' && <div className="order-1 min-w-0 xl:order-none"><AccountPanel session={session.data} returnTo={returnTo} /></div>}
          <div className="order-3 min-w-0 space-y-5 xl:order-none">
          {session.data?.kind === 'user' && <MemoryManagerPanel userId={session.data.user.id} />}
          <AuditHistory />
          <SurveyHistory />
          {session.data?.kind === 'user' && session.data.user.role === 'ADMIN' && <Link href={ROUTES.admin}
            className="flex min-h-11 w-fit items-center gap-2 rounded-md px-2 text-sm font-medium text-primary hover:underline focus-visible:outline-2 focus-visible:outline-ring">
            Cổng vận hành quản trị <ArrowRight size={16} aria-hidden="true" />
          </Link>}
          </div>
        </aside>
      </div>
    </div>
  )
}
