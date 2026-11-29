'use client'

import { CopilotPageContextSchema, CopilotThreadDetailSchema, CopilotThreadListSchema, CopilotThreadSummarySchema,
  type CopilotPageContext, type CopilotThreadSummary } from '@fincopilot/shared-types'
import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowUp, History, Maximize2, X } from 'lucide-react'
import Link from 'next/link'
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { useWorkspaceSession } from '@/components/layout/WorkspaceSessionContext'
import { Button } from '@/components/ui'
import { apiClient } from '@/lib/api-client'
import { requestError } from '@/lib/workspace-data'
import { cn } from '@/lib/utils'
import { CopilotActionCard } from './CopilotActionCard'
import { CopilotRichCard } from './CopilotRichCard'
import { streamReply } from './stream-reply'

export const threadListQuery = (viewer: string | undefined, auditId?: string) => queryOptions({
  queryKey: ['copilot', 'threads', viewer, auditId], retry: false,
  queryFn: ({ signal }) => apiClient.get('/forensic/threads' + (auditId ? `?auditId=${encodeURIComponent(auditId)}` : ''),
    { schema: CopilotThreadListSchema, signal, cache: 'no-store' }),
})

export const threadDetailQuery = (id: string, viewer?: string) => queryOptions({
  queryKey: ['copilot', 'thread', id, viewer], retry: false,
  queryFn: ({ signal }) => apiClient.get(`/forensic/threads/${encodeURIComponent(id)}`, { schema: CopilotThreadDetailSchema, signal, cache: 'no-store' }),
})

export function CopilotSideDialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  useEffect(() => {
    const dialog = ref.current
    if (dialog && !dialog.open) dialog.showModal()
  }, [])

  return <dialog ref={ref} aria-labelledby={titleId} onClose={onClose}
    className="fixed inset-y-0 right-0 left-auto m-0 h-dvh max-h-none w-full max-w-md overflow-y-auto overscroll-contain border-s border-border bg-background p-0 text-foreground shadow-xl backdrop:bg-black/45">
    <div className="flex min-h-full min-w-0 flex-col">
      <header className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-border bg-background px-4 py-2">
        <h2 id={titleId} className="min-w-0 font-semibold">{title}</h2>
        <Button autoFocus type="button" size="icon" variant="ghost" aria-label="Đóng" onClick={() => ref.current?.close()}><X aria-hidden="true" /></Button>
      </header>
      {children}
    </div>
  </dialog>
}

export function CopilotThreadConversation({ threadId, pageContext, after, onThread, onThreadReady, onFullScreen, drawer = false }: {
  threadId?: string; pageContext?: CopilotPageContext; after?: string; onThread?: (id: string) => void;
  onThreadReady?: (id: string) => void; onFullScreen?: () => void; drawer?: boolean
}) {
  const { viewerKey } = useWorkspaceSession()
  const cache = useQueryClient()
  const [id, setId] = useState(threadId)
  const [createdAt, setCreatedAt] = useState<string>()
  const [expiredAfter, setExpiredAfter] = useState<string>()
  const detail = useQuery({ ...threadDetailQuery(id ?? '', viewerKey), enabled: Boolean(id && viewerKey),
    refetchInterval: query => after && after !== expiredAfter && !query.state.error &&
      (!query.state.data || query.state.data.lastMessageAt <= after) ? 2000 : false,
  })
  const [draft, setDraft] = useState('')
  const [pending, setPending] = useState<{ question: string; answer: string }>()
  const [error, setError] = useState('')
  const active = useRef<AbortController>(null)
  const inputId = useId()
  const lastMessage = useRef<HTMLDivElement>(null)
  useEffect(() => () => active.current?.abort(), [])
  useEffect(() => {
    if (!after) return
    const timeout = window.setTimeout(() => setExpiredAfter(after), 75_000)
    return () => window.clearTimeout(timeout)
  }, [after])

  async function submit(event: FormEvent) {
    event.preventDefault()
    const question = draft.trim()
    if (!question || active.current || !viewerKey) return
    const controller = new AbortController()
    active.current = controller
    setPending({ question, answer: '' })
    setError('')
    let activeId = id
    try {
      if (!activeId) {
        const thread = await apiClient.post('/forensic/threads', {}, { schema: CopilotThreadSummarySchema, signal: controller.signal })
        activeId = thread.id
        setId(activeId)
        setCreatedAt(thread.lastMessageAt)
        onThread?.(activeId)
      }
      await streamReply(`/forensic/threads/${activeId}/chat`, { question, pageContext }, controller.signal,
        answer => setPending({ question, answer }))
      setDraft('')
      await cache.invalidateQueries({ queryKey: ['copilot', 'thread', activeId] })
      void cache.invalidateQueries({ queryKey: ['copilot', 'threads', viewerKey] })
      onThreadReady?.(activeId)
      requestAnimationFrame(() => lastMessage.current?.scrollIntoView({ block: 'nearest' }))
    } catch (cause) {
      if (controller.signal.aborted) return
      if (activeId) void cache.invalidateQueries({ queryKey: ['copilot', 'thread', activeId] })
      setError(requestError(cause, 'Chưa nhận được câu trả lời. Bạn có thể thử lại.'))
    } finally {
      if (active.current === controller) {
        active.current = null
        setPending(undefined)
      }
    }
  }

  const observed = detail.data?.lastMessageAt ?? createdAt ?? new Date(0).toISOString()
  const waiting = Boolean(after && after !== expiredAfter && observed <= after && !detail.isError)
  const fullScreenHref = id ? `/forensic?${new URLSearchParams({ threadId: id, ...(pending && { after: observed }) })}` : '/forensic'
  return <div className="flex min-w-0 flex-1 flex-col gap-4 p-4">
    {drawer && <Link href={fullScreenHref} onNavigate={onFullScreen} className="flex min-h-10 w-fit items-center gap-2 rounded text-sm font-medium text-primary hover:underline focus-visible:outline-2 focus-visible:outline-ring">
      <Maximize2 size={16} aria-hidden="true" /> Mở toàn màn hình
    </Link>}
    {id && detail.isError && <p role="alert" className="text-sm text-verdict-danger">Chưa mở được cuộc trò chuyện.</p>}
    {!!id && detail.isPending && <p role="status" className="text-sm text-muted-foreground">Đang tải cuộc trò chuyện…</p>}
    {!id && !pending && <p className="text-sm text-muted-foreground">Hỏi về khoản vay, tiết kiệm hoặc kế hoạch chi tiêu.</p>}
    <div className="min-w-0 flex-1 space-y-3">
      {detail.data?.messages.map(message => <article key={message.id} aria-label={message.role === 'user' ? 'Tin nhắn của bạn' : 'Câu trả lời của FinCopilot'}
        className={cn('min-w-0 space-y-2 break-words rounded-xl px-3 py-2.5 text-sm', message.role === 'user' ? 'ms-auto max-w-[92%] bg-accent text-accent-foreground' : 'border border-border bg-card')}>
        <p className="whitespace-pre-wrap">{message.content}</p>
        {(message.richCards || message.toolTrace?.length) && <CopilotRichCard cards={message.richCards} trace={message.toolTrace} />}
        {message.actionCard && id && <CopilotActionCard action={message.actionCard} threadId={id} />}
      </article>)}
      {pending && !waiting && <div className="space-y-2 text-sm">
        <p className="ms-auto w-fit max-w-[92%] break-words rounded-xl bg-accent px-3 py-2.5 text-accent-foreground">{pending.question}</p>
        {pending.answer && <p className="whitespace-pre-wrap break-words rounded-xl border border-border bg-card px-3 py-2.5">{pending.answer}</p>}
      </div>}
      {(waiting || (pending && !pending.answer)) && <p role="status" className="text-sm text-muted-foreground">FinCopilot đang trả lời…</p>}
      <div ref={lastMessage} />
    </div>
    <form onSubmit={event => void submit(event)} className="sticky bottom-0 grid gap-2 border-t border-border bg-background pt-3 pb-1">
      <label htmlFor={inputId} className="text-sm font-medium">Câu hỏi của bạn</label>
      <div className="flex items-end gap-2">
        <textarea id={inputId} rows={2} maxLength={2000} value={draft} onChange={event => setDraft(event.target.value)}
          className="min-w-0 flex-1 rounded-md border border-input bg-background p-2.5 text-sm focus-visible:outline-2 focus-visible:outline-ring" />
        <Button type="submit" size="icon" aria-label="Gửi câu hỏi" disabled={!draft.trim() || Boolean(pending) || waiting || !viewerKey || detail.isError}>
          <ArrowUp size={18} aria-hidden="true" />
        </Button>
      </div>
      {error && <p role="alert" className="text-sm text-verdict-danger">{error}</p>}
    </form>
  </div>
}

export function CopilotDrawer({ pageContext, threadId, onThread, onClose }: {
  pageContext: CopilotPageContext; threadId?: string; onThread: (id: string) => void; onClose: () => void
}) {
  return <CopilotSideDialog title="Hỏi nhanh FinCopilot" onClose={onClose}>
    <CopilotThreadConversation threadId={threadId} onThread={onThread} onFullScreen={onClose} pageContext={pageContext} drawer />
  </CopilotSideDialog>
}

export function CopilotThreadHistory({ selected, onSelect, onNew }: {
  selected?: string; onSelect: (thread: CopilotThreadSummary) => void; onNew: () => void
}) {
  const { viewerKey } = useWorkspaceSession()
  const [open, setOpen] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [confirmId, setConfirmId] = useState<string>()
  const cache = useQueryClient()
  const list = useQuery({ ...threadListQuery(viewerKey), enabled: Boolean(viewerKey && (open || loaded)) })
  const remove = useMutation({ mutationFn: (id: string) => apiClient.delete(`/forensic/threads/${id}`), onSuccess: (_, id) => {
    setConfirmId(undefined)
    cache.removeQueries({ queryKey: ['copilot', 'thread', id] })
    void cache.invalidateQueries({ queryKey: ['copilot', 'threads', viewerKey] })
    if (selected === id) onNew()
  } })
  const contents = <div className="space-y-2">
    <Button type="button" size="sm" variant="outline" onClick={() => { onNew(); setOpen(false) }}>Cuộc trò chuyện mới</Button>
    {list.isFetching && <p role="status" className="text-xs text-muted-foreground">Đang tải lịch sử…</p>}
    {list.isError && <Button type="button" size="sm" variant="ghost" onClick={() => void list.refetch()}>Tải lại lịch sử</Button>}
    {list.data?.threads.length === 0 && <p className="text-xs text-muted-foreground">Chưa có cuộc trò chuyện.</p>}
    <ul className="max-h-80 space-y-1 overflow-y-auto overscroll-contain">
      {list.data?.threads.map(thread => <li key={thread.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-1">
        <button type="button" aria-current={selected === thread.id ? 'true' : undefined}
          className="min-h-10 rounded-md px-2 text-left text-sm break-words aria-current:bg-accent aria-current:text-accent-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
          onClick={() => { onSelect(thread); setOpen(false) }}>{thread.title}</button>
        <Button type="button" variant="ghost" size="sm" onClick={() => setConfirmId(thread.id)}>Xóa</Button>
        {confirmId === thread.id && <div className="col-span-2 flex flex-wrap items-center gap-1 rounded border border-border p-1.5 text-xs">
          <span>Xóa cuộc trò chuyện này?</span>
          <Button type="button" variant="ghost" size="sm" onClick={() => setConfirmId(undefined)}>Giữ lại</Button>
          <Button type="button" variant="outline" size="sm" disabled={remove.isPending} onClick={() => remove.mutate(thread.id)}>Xác nhận xóa</Button>
          {remove.isError && <span role="alert">Chưa xóa được.</span>}
        </div>}
      </li>)}
    </ul>
  </div>
  return <>
    <Button type="button" variant="outline" size="sm" onClick={() => setOpen(true)} className="min-[901px]:hidden">
      <History size={16} aria-hidden="true" /> Lịch sử trò chuyện
    </Button>
    <details className="hidden min-w-0 rounded-lg border border-border px-3 py-2 min-[901px]:block" onToggle={event => { if (event.currentTarget.open) setLoaded(true) }}>
      <summary className="cursor-pointer py-1 text-sm font-medium">Lịch sử trò chuyện</summary>
      <div className="pt-2">{contents}</div>
    </details>
    {open && <CopilotSideDialog title="Lịch sử trò chuyện" onClose={() => setOpen(false)}><div className="p-4">{contents}</div></CopilotSideDialog>}
  </>
}

export function currentCopilotPage(route: string, search: string) {
  const params = new URLSearchParams(search)
  const articleRoute = route.startsWith('/radar/') ? '/radar' : undefined
  const parsed = CopilotPageContextSchema.safeParse({ route: articleRoute ?? route,
    articleId: params.get('articleId') ?? (articleRoute ? route.split('/')[2] : undefined),
    productId: params.get('productId') ?? undefined, surveySessionId: params.get('sessionId') ?? undefined })
  return parsed.success ? parsed.data : CopilotPageContextSchema.pick({ route: true }).safeParse({ route: articleRoute ?? route }).data
}
