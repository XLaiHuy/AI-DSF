'use client'

import { CopilotPageContextSchema, ROUTES, type CopilotPageContext } from '@fincopilot/shared-types'
import { usePathname } from 'next/navigation'
import { createContext, useContext, useEffect, useState, type CSSProperties, type ReactNode } from 'react'
import { CopilotDrawer } from '@/components/forensic/CopilotDrawer'
import { DeskNavigation } from '@/components/radar/DeskNavigation'
import { AmbientBackdrop } from './AmbientBackdrop'
import { WorkspaceSessionProvider, useWorkspaceSession } from './WorkspaceSessionContext'
import { RadarDeskProvider, useRadarDesk } from './RadarDeskContext'

const CopilotTriggerContext = createContext<(context: CopilotPageContext) => void>(() => undefined)
export const useCopilotTrigger = () => useContext(CopilotTriggerContext)

export function AppShell({ children }: { children: ReactNode }) {
  return <WorkspaceSessionProvider><RadarDeskProvider><DeskFrame>{children}</DeskFrame></RadarDeskProvider></WorkspaceSessionProvider>
}

function DeskFrame({ children }: { children: ReactNode }) {
  const pathname = usePathname()
  const { viewerKey } = useWorkspaceSession()
  const [collapsed, setCollapsed] = useState(false)
  const [keyboardViewportHeight, setKeyboardViewportHeight] = useState<number>()
  const [quickChat, setQuickChat] = useState<{ context: CopilotPageContext; path: string; viewer?: string }>()
  const [thread, setThread] = useState<{ id: string; viewer?: string }>()
  const activeChat = quickChat?.path === pathname && quickChat.viewer === viewerKey ? quickChat.context : undefined
  useEffect(() => {
    setQuickChat(current => current?.path === pathname && current.viewer === viewerKey ? current : undefined)
  }, [pathname, viewerKey])
  useEffect(() => {
    const viewport = window.visualViewport
    if (!viewport) return
    const mobile = window.matchMedia('(max-width: 900px)')
    const syncKeyboard = () => {
      setKeyboardViewportHeight(mobile.matches && viewport.height < window.innerHeight * 0.78 ? viewport.height : undefined)
    }
    syncKeyboard()
    viewport.addEventListener('resize', syncKeyboard)
    mobile.addEventListener('change', syncKeyboard)
    window.addEventListener('resize', syncKeyboard)
    return () => {
      viewport.removeEventListener('resize', syncKeyboard)
      mobile.removeEventListener('change', syncKeyboard)
      window.removeEventListener('resize', syncKeyboard)
    }
  }, [])
  const openCopilot = (context: CopilotPageContext) => {
    const valid = CopilotPageContextSchema.safeParse(context)
    if (valid.success) setQuickChat({ context: valid.data, path: pathname, viewer: viewerKey })
  }
  const { controls } = useRadarDesk()
  const radar = pathname === ROUTES.home || pathname === ROUTES.radar
  const Content = radar || pathname === ROUTES.survey ? 'div' : 'main'
  const className = radar ? controls?.isAlertsTab ? 'desk-shell desk-shell--alerts' : 'desk-shell' : 'desk-shell desk-shell--workspace'
  return <div className={className} data-collapsed={collapsed} data-keyboard-open={keyboardViewportHeight !== undefined || undefined}
    style={keyboardViewportHeight === undefined ? undefined : { '--desk-keyboard-viewport-height': `${keyboardViewportHeight}px` } as CSSProperties}>
    <AmbientBackdrop />
    <a className="skip-link" href="#main-content">Chuyển đến nội dung chính</a>
    <DeskNavigation collapsed={collapsed} setCollapsed={setCollapsed} />
    <Content id="main-content" tabIndex={-1} className={radar ? 'desk-route-content' : 'desk-workspace-content'}>
      <CopilotTriggerContext value={openCopilot}>{children}</CopilotTriggerContext>
    </Content>
    {activeChat && <CopilotDrawer pageContext={activeChat} threadId={thread?.viewer === viewerKey ? thread?.id : undefined}
      onThread={id => setThread({ id, viewer: viewerKey })} onClose={() => setQuickChat(undefined)} />}
  </div>
}
