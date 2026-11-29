'use client'

import { CopilotPageContextSchema, ROUTES, type CopilotPageContext } from '@fincopilot/shared-types'
import { MessageCircle } from 'lucide-react'
import { usePathname } from 'next/navigation'
import { createContext, useContext, useState, type ReactNode } from 'react'
import { CopilotDrawer, currentCopilotPage } from '@/components/forensic/CopilotDrawer'
import { DeskNavigation } from '@/components/radar/DeskNavigation'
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
  const [quickChat, setQuickChat] = useState<{ context: CopilotPageContext; path: string; viewer?: string }>()
  const [thread, setThread] = useState<{ id: string; viewer?: string }>()
  const chatAvailable = currentCopilotPage(pathname, '')
  const activeChat = quickChat?.path === pathname && quickChat.viewer === viewerKey ? quickChat.context : undefined
  const openCopilot = (context: CopilotPageContext) => {
    const valid = CopilotPageContextSchema.safeParse(context)
    if (valid.success) setQuickChat({ context: valid.data, path: pathname, viewer: viewerKey })
  }
  const { controls } = useRadarDesk()
  const radar = pathname === ROUTES.home || pathname === ROUTES.radar
  const className = radar ? controls?.isAlertsTab ? 'desk-shell desk-shell--alerts' : 'desk-shell' : 'desk-shell desk-shell--workspace'
  return <div className={className}>
    <a className="skip-link" href="#main-content">Chuyển đến nội dung chính</a>
    <DeskNavigation quickCopilot={chatAvailable && <button type="button" aria-haspopup="dialog" aria-expanded={Boolean(activeChat)}
      className="inline-flex min-h-10 min-w-0 items-center gap-1 rounded-md px-1.5 text-left text-xs font-semibold text-primary hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
      onClick={() => openCopilot(currentCopilotPage(pathname, window.location.search) ?? chatAvailable)}>
      <MessageCircle size={16} className="shrink-0" aria-hidden="true" /> Hỏi nhanh FinCopilot
    </button>} />
    <div id="main-content" tabIndex={-1} className={radar ? 'desk-route-content' : 'desk-workspace-content'}>
      <CopilotTriggerContext value={openCopilot}>{children}</CopilotTriggerContext>
    </div>
    {activeChat && <CopilotDrawer pageContext={activeChat} threadId={thread?.viewer === viewerKey ? thread?.id : undefined}
      onThread={id => setThread({ id, viewer: viewerKey })} onClose={() => setQuickChat(undefined)} />}
  </div>
}
