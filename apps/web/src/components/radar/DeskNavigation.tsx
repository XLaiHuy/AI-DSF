'use client'

import { ROUTES } from '@fincopilot/shared-types'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Calculator, CircleUserRound, Clock3, ListFilter, Menu, Moon, Newspaper,
  PanelLeft, PanelLeftClose, Plus, Settings, Settings2, Sparkles, Sun, UserRound, Wallet, X,
} from 'lucide-react'
import Image from 'next/image'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { FinCopilotSignatureMark } from '@/components/brand/FinCopilotSignatureMark'
import { DeskThreadHistory } from '@/components/layout/DeskThreadHistory'
import { useRadarDesk } from '@/components/layout/RadarDeskContext'
import { useThemeMotion } from '@/components/layout/ThemeMotionProvider'
import { useWorkspaceSession } from '@/components/layout/WorkspaceSessionContext'
import { marketOverviewQuery, profileQuery, sessionQuery, surveyHistoryQuery } from '@/lib/workspace-data'

const mobileQuery = '(max-width: 900px)'
const matchesMobile = () => matchMedia(mobileQuery).matches
const subscribeMobile = (listener: () => void) => {
  const query = matchMedia(mobileQuery)
  query.addEventListener('change', listener)
  return () => query.removeEventListener('change', listener)
}
const subscribeConnection = (listener: () => void) => {
  window.addEventListener('online', listener)
  window.addEventListener('offline', listener)
  return () => {
    window.removeEventListener('online', listener)
    window.removeEventListener('offline', listener)
  }
}

const destinations = [
  { label: 'Trợ lý & Giám định', mobileLabel: 'Trợ lý', href: ROUTES.forensic, icon: Sparkles },
  { label: 'Bảng tin & Thị trường', mobileLabel: 'Bảng tin', href: ROUTES.home, icon: Newspaper },
  { label: 'Khảo sát & Tính toán', mobileLabel: 'Khảo sát', href: ROUTES.survey, icon: Calculator },
  { label: 'Hồ sơ tài chính', mobileLabel: 'Hồ sơ', href: ROUTES.profile, icon: Wallet },
  { label: 'Lịch sử đọc tin', mobileLabel: null, href: '/?feed=history', icon: Clock3 },
  { label: 'Vận hành', mobileLabel: null, href: ROUTES.admin, icon: Settings2 },
] as const

export function DeskMark() {
  return <span aria-hidden="true" className="desk-logo"><FinCopilotSignatureMark variant="compact" className="size-[22px]" /></span>
}

export function DeskOnline({ className = '' }: { className?: string }) {
  const online = useSyncExternalStore(subscribeConnection, () => navigator.onLine, () => true)
  const session = useQuery(sessionQuery)
  const live = online && session.isSuccess
  return <span className={`desk-online ${className}`} data-online={live}>
    <span>{live ? 'Đang trực tuyến' : !online ? 'Ngoại tuyến' : session.isError ? 'Mất kết nối' : 'Đang kết nối'}</span>
  </span>
}

export function DeskNavigation({ collapsed, setCollapsed }: { collapsed: boolean; setCollapsed: (value: boolean) => void }) {
  const mobile = useSyncExternalStore(subscribeMobile, matchesMobile, () => false)
  const [menuOpen, setMenuOpen] = useState(false)
  const menuButton = useRef<HTMLButtonElement>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  const session = useQuery(sessionQuery)
  const queryClient = useQueryClient()
  const router = useRouter()
  const pathname = usePathname()
  const { controls } = useRadarDesk()
  const { theme, toggleTheme } = useThemeMotion()
  const { viewerKey, startFreshForensic } = useWorkspaceSession()
  const user = session.data?.kind === 'user' ? session.data.user : undefined
  const market = pathname === ROUTES.home || pathname === ROUTES.radar || pathname.startsWith(ROUTES.radar + '/')
  const activePath = market ? ROUTES.home : pathname
  const destination = destinations.find(({ href }) => activePath === href || activePath.startsWith(href + '/'))
  const profile = pathname === ROUTES.profile ? ROUTES.profile : ROUTES.profile + '?returnTo=' + encodeURIComponent(pathname)
  const themeLabel = theme === 'dark' ? 'Chuyển sang giao diện sáng' : 'Chuyển sang giao diện tối'
  const ThemeIcon = theme === 'dark' ? Sun : Moon
  const close = () => dialog.current?.close()

  useEffect(() => { dialog.current?.close() }, [pathname])

  function prefetchProfile() {
    void queryClient.prefetchQuery(profileQuery)
    void queryClient.prefetchQuery(surveyHistoryQuery)
  }

  function prefetchMarket() {
    void queryClient.prefetchQuery(marketOverviewQuery)
  }

  function newConversation() {
    startFreshForensic()
    close()
    router.push(ROUTES.forensic + '?chat=1')
  }

  const sidebar = <>
    <div className="desk-nav-top">
      <Link href={ROUTES.home} className="desk-brand" aria-label="FinCopilot" onNavigate={close}><DeskMark /><span>FinCopilot</span></Link>
      {process.env.NEXT_PUBLIC_UI_FIXTURE_MODE === 'true' && <span className="ui-fixture-label" aria-label="Chế độ dữ liệu minh họa, không phải dữ liệu thật">BẢN MẪU</span>}
      {mobile && <button type="button" className="desk-icon-button desk-mobile-close" aria-label="Đóng menu điều hướng" onClick={close}><X size={20} /></button>}
    </div>
    <Link href={profile} className="desk-profile" aria-label={user?.displayName || (user ? 'Tài khoản cá nhân' : 'Tài khoản khách')}
      onNavigate={close} onPointerEnter={prefetchProfile} onFocus={prefetchProfile} title="Tài khoản của bạn">
      <span className="desk-avatar">{user?.avatarUrl
        ? <Image unoptimized width={34} height={34} className="h-full w-full object-cover" src={user.avatarUrl} alt="" />
        : <CircleUserRound size={20} aria-hidden="true" />}</span>
      <span className="desk-profile-copy"><strong>{user?.displayName || (user ? 'Tài khoản cá nhân' : 'Tài khoản khách')}</strong><DeskOnline /></span>
      <Settings aria-hidden="true" size={16} className="desk-profile-gear" />
    </Link>
    <button type="button" className="desk-new-chat" onClick={newConversation} aria-label="Cuộc trò chuyện mới" title="Cuộc trò chuyện mới">
      <span>Cuộc trò chuyện mới</span><Plus size={18} aria-hidden="true" />
    </button>
    <div className="desk-nav-group">
      <p className="desk-nav-label">Không gian làm việc</p>
      {destinations.filter(item => item.href !== ROUTES.admin || user?.role === 'ADMIN').map(({ label, href, icon: Icon }) =>
        <Link className="desk-nav-item" key={href} href={href} title={label} aria-current={destination?.href === href ? 'page' : undefined}
          onNavigate={close}
          onPointerEnter={href === ROUTES.home ? prefetchMarket : href === ROUTES.profile ? prefetchProfile : undefined}>
          <Icon aria-hidden="true" /><span>{label}</span>
        </Link>)}
      {market && controls && <button className="desk-nav-item" aria-label="Chủ đề & thời gian" title="Chủ đề & thời gian"
        type="button" onClick={event => {
          close()
          controls.openPanel('topics', mobile ? menuButton.current ?? event.currentTarget : event.currentTarget)
        }}><ListFilter aria-hidden="true" /><span>Chủ đề &amp; thời gian</span></button>}
    </div>
    {collapsed && !mobile ? <button type="button" className="desk-nav-item desk-rail-history" title="Lịch sử trò chuyện"
      aria-label="Lịch sử trò chuyện" onClick={() => setCollapsed(false)}><Clock3 aria-hidden="true" /></button>
      : <DeskThreadHistory key={viewerKey} onNavigate={close} />}
    <div className="desk-nav-settings">
      <button type="button" className="desk-nav-item" onClick={toggleTheme} title={themeLabel} aria-label="Giao diện sáng / tối" aria-pressed={theme === 'dark'}>
        <ThemeIcon aria-hidden="true" /><span>Giao diện sáng / tối</span>
      </button>
    </div>
  </>

  return <>
  <nav className="desk-nav" aria-label="Điều hướng chính">
    <div className="desk-topbar">
      <div className="desk-topbar-crumb">
        <button type="button" className="desk-icon-button desk-menu" ref={menuButton} aria-label="Menu điều hướng"
          aria-haspopup="dialog" aria-controls="desk-destinations" aria-expanded={menuOpen} onClick={() => {
            dialog.current?.showModal()
            setMenuOpen(true)
          }}><Menu size={20} aria-hidden="true" /></button>
        <button type="button" className="desk-icon-button desk-collapse" aria-label={collapsed ? 'Mở rộng thanh bên' : 'Thu gọn thanh bên'}
          aria-controls="desk-destinations" aria-expanded={!collapsed} onClick={() => setCollapsed(!collapsed)}>
          {collapsed ? <PanelLeft size={19} aria-hidden="true" /> : <PanelLeftClose size={19} aria-hidden="true" />}
        </button>
        <span className="desk-crumb-divider" aria-hidden="true">/</span>
        <span className="desk-crumb-name">{destination?.label || 'FinCopilot'}</span>
      </div>
      <div className="desk-topbar-actions">
        <DeskOnline className="desk-top-online" />
        <button type="button" className="desk-icon-button" aria-label={themeLabel} title={themeLabel} onClick={toggleTheme}>
          <ThemeIcon size={18} aria-hidden="true" />
        </button>
        <Link className="desk-icon-button" href={profile} aria-label="Mở hồ sơ tài chính" title="Hồ sơ tài chính">
          <UserRound size={18} aria-hidden="true" />
        </Link>
      </div>
    </div>
    {mobile ? <dialog ref={dialog} id="desk-destinations" className="desk-nav-dialog" aria-label="Menu điều hướng"
      onClose={() => {
        setMenuOpen(false)
        menuButton.current?.focus({ preventScroll: true })
      }}
      onClick={event => { if (event.target === event.currentTarget) close() }}>
      <div className="desk-sidebar">{sidebar}</div>
    </dialog> : <div id="desk-destinations" className="desk-sidebar">{sidebar}</div>}
  </nav>
  {mobile && <nav className="desk-bottom-nav print-hidden" aria-label="Điều hướng nhanh di động">
    {destinations.map(({ mobileLabel, href, icon: Icon }) => {
      if (!mobileLabel) return null
      const prefetch = href === ROUTES.home ? prefetchMarket : href === ROUTES.profile ? prefetchProfile : undefined
      return <Link key={href} href={href} aria-current={destination?.href === href ? 'page' : undefined}
        onPointerEnter={prefetch} onFocus={prefetch}>
        <Icon size={18} aria-hidden="true" /><span>{mobileLabel}</span>
      </Link>
    })}
  </nav>}
  </>
}
