'use client'

import { ROUTES } from '@fincopilot/shared-types'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { AudioLines, Calculator, ChevronDown, CircleUserRound, Bookmark, History, House, ListFilter, Menu, ScanLine, Settings2 } from 'lucide-react'
import Image from 'next/image'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { useEffect, useRef, useState, useTransition, type ReactNode } from 'react'
import { auditListQuery, marketOverviewQuery, profileQuery, sessionQuery, surveyHistoryQuery } from '@/lib/workspace-data'
import { useRadarDesk } from '@/components/layout/RadarDeskContext'

export function DeskMark() {
  return <span aria-hidden="true" className="desk-logo"><AudioLines size={19} /></span>
}

export function DeskNavigation({ quickCopilot }: { quickCopilot?: ReactNode } = {}) {
  const session = useQuery(sessionQuery)
  const queryClient = useQueryClient()
  const pathname = usePathname()
  const router = useRouter()
  const [pendingPath, setPendingPath] = useState<string>()
  const [navigating, startNavigation] = useTransition()
  const activePath = navigating ? pendingPath ?? pathname : pathname
  const navigate = (event: { preventDefault: () => void }, path: string, href = path) => {
    event.preventDefault()
    setPendingPath(path)
    startNavigation(() => router.push(href))
  }
  const radar = pathname === ROUTES.home || pathname === ROUTES.radar
  const { controls } = useRadarDesk()
  const { openPanel, selectView } = (radar ? controls : undefined) ?? {}
  const prefetchMarket = () => void queryClient.prefetchQuery(marketOverviewQuery)
  const prefetchProfile = () => {
    void queryClient.prefetchQuery(profileQuery)
    void queryClient.prefetchQuery(auditListQuery)
    void queryClient.prefetchQuery(surveyHistoryQuery)
  }
  const user = session.data?.kind === 'user' ? session.data.user : undefined
  const [expanded, setExpanded] = useState(false)
  const menuButton = useRef<HTMLButtonElement>(null)
  useEffect(() => { setExpanded(false) }, [pathname])
  const profile = pathname === ROUTES.profile ? ROUTES.profile : ROUTES.profile + '?returnTo=' + encodeURIComponent(pathname)
  return <nav className="desk-nav" aria-label="Điều hướng chính">
    <div className="desk-nav-top"><Link href="/" className="desk-brand" onNavigate={event => navigate(event, ROUTES.home)} onPointerEnter={prefetchMarket} onFocus={prefetchMarket}><DeskMark />FinCopilot</Link>
      {process.env.NEXT_PUBLIC_UI_FIXTURE_MODE === 'true' && <span className="ui-fixture-label" aria-label="Chế độ dữ liệu minh họa, không phải dữ liệu thật">BẢN MẪU</span>}
      {quickCopilot}
      <button type="button" ref={menuButton} onKeyDown={event => { if (event.key === 'Escape') setExpanded(false) }} className="desk-menu" aria-label="Menu điều hướng" aria-expanded={expanded} aria-controls="desk-destinations" onClick={()=>setExpanded(!expanded)}><Menu /></button></div>
    <div id="desk-destinations" className="desk-destinations" data-open={expanded} onClick={()=>setExpanded(false)} onKeyDown={(event) => { if (event.key === 'Escape') { setExpanded(false); menuButton.current?.focus() } }}>
      <Link className="desk-profile" aria-current={activePath === ROUTES.profile ? 'page' : undefined} href={profile} onNavigate={event => navigate(event, ROUTES.profile, profile)} onPointerEnter={prefetchProfile} onFocus={prefetchProfile}><span className="desk-avatar">{user?.avatarUrl ? <Image unoptimized width={32} height={32} className="h-full w-full rounded-full object-cover" src={user.avatarUrl} alt="" /> : <CircleUserRound size={22}/>}</span><span>{user?.displayName || 'Hồ sơ tài chính'}<small>{user ? 'Tài khoản cá nhân' : session.data?.kind === 'guest' ? 'Phiên khách' : 'Mở hồ sơ'}</small></span><ChevronDown size={15}/></Link>
      <div className="desk-nav-group"><Link className="desk-nav-item desk-nav-priority" aria-current={activePath === ROUTES.forensic ? 'page' : undefined} href={ROUTES.forensic} onNavigate={event => navigate(event, ROUTES.forensic)}><ScanLine/>Giám định lừa đảo & QR</Link>
        {selectView ? <button type="button" className="desk-nav-item" aria-current={activePath === ROUTES.home || activePath === ROUTES.radar ? 'page' : undefined} onPointerEnter={prefetchMarket} onFocus={prefetchMarket} onClick={()=>selectView('articles')}><House/>Bảng tin & Thị trường</button> : <Link className="desk-nav-item" href="/" aria-current={activePath === '/' || activePath.startsWith('/radar') ? 'page' : undefined} onNavigate={event => navigate(event, ROUTES.home)} onPointerEnter={prefetchMarket} onFocus={prefetchMarket}><House/>Bảng tin & Thị trường</Link>}
        <Link className="desk-nav-item" aria-current={activePath === ROUTES.survey ? 'page' : undefined} href={ROUTES.survey} onNavigate={event => navigate(event, ROUTES.survey)}><Calculator/>Khảo sát & Tính toán</Link></div>
      {openPanel && <div className="desk-nav-group desk-nav-group--filters"><button type="button" className="desk-nav-item desk-nav-filter" onClick={()=>openPanel('topics')}><ListFilter/>Chủ đề & thời gian</button></div>}
      <div className="desk-nav-group">{!selectView && <Link className="desk-nav-item" href="/?feed=saved"><Bookmark/>Tin đã lưu</Link>}<Link className="desk-nav-item" href="/?feed=history"><History/>Lịch sử đọc tin</Link>
        {openPanel && <button type="button" className="desk-nav-item" onClick={()=>openPanel('history')}><History/>Hoạt động Giám định & Khảo sát</button>}</div>
      <div className="desk-nav-group">{openPanel && <button type="button" className="desk-nav-item" onClick={()=>openPanel('quick')}><Calculator/>Khảo sát nhanh</button>}
        {(user?.role === 'ADMIN' || pathname === ROUTES.admin) && <Link className="desk-nav-item" aria-current={activePath === ROUTES.admin ? 'page' : undefined} href={ROUTES.admin} onNavigate={event => navigate(event, ROUTES.admin)}><Settings2/>Vận hành</Link>}</div>
    </div>
  </nav>
}
