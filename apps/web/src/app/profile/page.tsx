import { ROUTES } from '@fincopilot/shared-types'
import { TrendingUp } from 'lucide-react'
import type { Metadata } from 'next'
import Link from 'next/link'
import { Suspense } from 'react'
import { ProfileRouteCenter } from '@/components/profile/ProfileRouteCenter'
import { buttonVariants } from '@/components/ui'

export const metadata: Metadata = { title: 'Hồ sơ tài chính' }

export default function ProfilePage() {
  return (
    <div className="profile-v6 mx-auto max-w-[1320px] space-y-5">
      <header className="profile-editorial-header">
        <div className="space-y-1.5">
          <p className="profile-editorial-kicker">FINCOPILOT / HỒ SƠ</p>
          <h1>Hồ sơ tài chính</h1>
          <p className="text-sm leading-relaxed text-muted-foreground">
            Theo dõi thu nhập, nghĩa vụ trả nợ và hoạt động giám định.
          </p>
        </div>
        <Link href={ROUTES.survey} className={buttonVariants({ variant: 'outline' })}>
          <TrendingUp size={16} aria-hidden="true" /> Lập kế hoạch mới
        </Link>
      </header>
      <Suspense fallback={<p className="text-sm text-muted-foreground" role="status">Đang mở hồ sơ…</p>}>
        <ProfileRouteCenter />
      </Suspense>
    </div>
  )
}
