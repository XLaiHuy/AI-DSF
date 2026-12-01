'use client'

import {
  CopilotThreadSummarySchema, ForensicAuditFieldsSchema, ForensicFollowUpRequestSchema, ForensicFollowUpResponseSchema, ROUTES,
  type ForensicAuditFields, type ForensicAuditStage, type ForensicGuidance, type ForensicHandoff,
} from '@fincopilot/shared-types'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowUp, Bot, Camera, ChartNoAxesCombined, Check, FileText, LoaderCircle, Newspaper, Plus, QrCode, RotateCcw, ShieldAlert, ShieldCheck, Wallet, X } from 'lucide-react'
import { FinCopilotSignatureMark } from '@/components/brand/FinCopilotSignatureMark'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ClipboardEvent, type FormEvent, type ReactNode } from 'react'
import { useWorkspaceField, useWorkspaceSession, type ForensicReply as Reply } from '@/components/layout/WorkspaceSessionContext'
import { Alert, Button, Label } from '@/components/ui'
import { ApiError, apiClient } from '@/lib/api-client'
import { auditHref, auditListQuery, auditQuery, formatVnd, radarArticleQuery, requestError, sessionQuery } from '@/lib/workspace-data'
import { EditorialImage } from '@/components/radar/EditorialImage'
import { cn } from '@/lib/utils'
import { addAttachments, AttachmentStrip } from './AttachmentStrip'
import { CopilotRichCard } from './CopilotRichCard'
import { CopilotActionCard } from './CopilotActionCard'
import { threadDetailQuery, threadListQuery } from './CopilotDrawer'
import { clearConversationCache, conversationCacheExpiry, readConversationCache, writeConversationCache } from './conversation-cache'
import { ForensicReport } from './ForensicReport'
import { SafetyChecklist } from './SafetyChecklist'
import { plainAuditText } from './report-copy'
import { streamAudit } from './stream-audit'
import { streamReply } from './stream-reply'
import { LiveReplyText } from './StreamingContentReveal'

const copilotPrompts = [
  'Lương 18 triệu, chi 8 triệu, muốn vay 100 triệu trong 36 tháng có ổn không?',
  'Đầu tư 20 triệu, góp thêm 3 triệu/tháng trong 24 tháng được bao nhiêu?',
  'Gần đây có thủ đoạn lừa đảo và lãi suất ngân hàng nào đáng chú ý?',
]

const examples = [
  {
    slug: 'loi-102',
    label: 'Bẫy lỗi 102',
    description: 'Yêu cầu chuyển phí giải ngân qua VietQR',
    icon: ShieldAlert,
    tone: 'bg-verdict-danger-bg text-verdict-danger',
    entity: 'Công ty Tài chính ABC',
    text: 'Bên cho vay báo lỗi 102 và bảo mình chuyển phí giải ngân để mở khóa khoản vay. Bạn kiểm tra giúp ảnh này nhé.',
    image: 'demo-loi-102-vietqr.png',
  },
  {
    slug: 'lai-phang',
    label: 'Lãi phẳng và phí giữ lại',
    description: 'Hợp đồng 12 tháng có phí trừ khi nhận tiền',
    icon: FileText,
    tone: 'bg-verdict-warning-bg text-verdict-warning',
    entity: 'Công ty Tài chính ABC',
    text: 'Bạn kiểm tra lãi suất thực của hợp đồng này nhé.\n\nThông tin trên ảnh mẫu\nKhoản vay 50 000 000 đồng\nKỳ hạn 12 tháng\nLãi phẳng 0,9%/tháng\nPhí thu trước 5 000 000 đồng',
    image: 'demo-lai-phang-hopdong.png',
  },
  {
    slug: 'momo-canhan',
    label: 'Chuyển khoản cá nhân',
    description: 'Kiểm tra mã nhận tiền qua MoMo',
    icon: QrCode,
    tone: 'bg-accent text-primary',
    entity: '',
    text: 'Mình trả tiền ăn cho bạn này qua MoMo, xem giúp mã QR này có ổn không?',
    image: 'demo-momo-canhan.png',
  },
  {
    slug: 'lai-bacthang',
    label: 'Lãi ưu đãi gài điều kiện',
    description: 'So sánh đóng đúng hạn và mất ưu đãi',
    icon: ChartNoAxesCombined,
    tone: 'bg-verdict-warning-bg text-verdict-warning',
    entity: '',
    text: [
      'Bạn so sánh giúp khoản vay này khi đóng đúng hạn và khi mất ưu đãi.',
      'Khoản vay 50 000 000 đồng. Kỳ hạn 12 tháng. Lãi phẳng trên dư nợ ban đầu.',
      '3 tháng đầu 0,8%/tháng, 9 tháng sau 2,2%/tháng.',
      'Phí quản lý 200 000 đồng/tháng.',
      'Nếu trễ hạn dù 1 ngày sẽ mất ưu đãi, áp dụng 2,2%/tháng cho cả 12 tháng.',
    ].join('\n'),
    image: 'demo-lai-bacthang-dieukien.png',
  },
  {
    slug: 'usdt-trc20',
    label: 'Ví tiền mã hóa · USDT TRC-20',
    description: 'Kiểm tra ví nhận tiền để mở khóa rút lãi',
    icon: Wallet,
    tone: 'bg-verdict-warning-bg text-verdict-warning',
    entity: '',
    text: 'Bên sàn đầu tư gửi mã ví USDT TRC-20 này bảo mình nạp 1 500 USDT để mở khóa rút lãi, kiểm tra giúp mình ví này nhé.',
    image: 'demo-crypto-usdt-trc20.png',
  },
] as const

type ForensicSampleSlug = typeof examples[number]['slug']

export function isForensicSampleSlug(value: string | null): value is ForensicSampleSlug {
  return examples.some(example => example.slug === value)
}

type Submission = { text: string; files: File[]; context: string; fields?: ForensicAuditFields }
type Pending = { kind: 'audit'; submission: Submission; stages: ForensicAuditStage[] }
  | { kind: 'chat'; question: string; text?: string }

function UserBubble({ submission }: { submission: Submission }) {
  return (
    <article aria-label="Tin nhắn của bạn" className="ms-auto w-fit max-w-full space-y-2.5 rounded-xl bg-accent px-4 py-3 text-sm leading-relaxed text-accent-foreground sm:max-w-[85%]">
      {submission.context && <p className="text-xs font-semibold [overflow-wrap:anywhere]">{submission.context}</p>}
      {submission.text && <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{submission.text}</p>}
      <AttachmentStrip files={submission.files} />
    </article>
  )
}

function AgentBubble({ answer, streamed, complete = true, degraded, status, stages, reaudit, busy, children,
  label = 'Câu trả lời của FinCopilot' }: {
  answer?: string; streamed?: boolean; complete?: boolean; degraded?: boolean; status?: string; stages?: ForensicAuditStage[]
  label?: string; reaudit?: () => void; busy?: boolean; children?: ReactNode
}) {
  const latest = stages?.at(-1)
  return (
    <article aria-label={label} className={cn("forensic-agent grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-start gap-2.5 sm:gap-3",
      children && "max-[359px]:grid-cols-[minmax(0,1fr)]")}>
      <span className={cn("grid size-9 place-items-center rounded-xl bg-accent text-primary sm:size-10", children && "max-[359px]:hidden")}>
        <Bot size={21} strokeWidth={1.7} aria-hidden="true" />
      </span>
      <div className={cn('max-w-full space-y-1.5 rounded-xl border border-border bg-card px-3.5 py-2.5 text-sm leading-relaxed shadow-xs sm:px-4 sm:py-3',
        stages ? 'w-full sm:max-w-[34rem]' : children ? 'w-full sm:max-w-[44rem]' : 'w-fit sm:max-w-[90%]')}>
        <p className="text-xs font-semibold text-primary">FinCopilot{degraded ? ' · Dựa trên báo cáo' : ''}</p>
        {status && <div role="status" className="flex items-start gap-2 text-muted-foreground">
          <span aria-hidden="true" className="forensic-thinking-dots mt-2 flex shrink-0 items-center gap-1 text-primary"><i /><i /><i /></span>
          <span>{status}</span>
        </div>}
        {stages && stages.length > 0 && (
          <div className="space-y-2">
            <p className="font-semibold">Tiến độ giám định</p>
            <span className="sr-only" role="status">
              {latest && (latest.status === 'running' ? 'Đang ' + latest.label.toLowerCase() : latest.label + ' đã hoàn tất. ' + (latest.detail ?? ''))}
            </span>
            <ol className="audit-timeline grid gap-3" aria-label="Các bước giám định" role="list">
              {stages.map((stage) => (
                <li key={stage.step} data-audit-step={stage.step} data-audit-status={stage.status} className="relative flex items-start gap-3">
                  <span className="relative z-[1] grid size-7 shrink-0 place-items-center rounded-full bg-accent text-primary">
                    {stage.status === 'done'
                      ? <Check size={15} className="text-verdict-safe" aria-hidden="true" />
                      : <LoaderCircle size={15} className="audit-stage-spinner" aria-hidden="true" />}
                  </span>
                  <div className="min-w-0">
                    <p className="font-medium"><span className="sr-only">{stage.status === 'done' ? 'Đã hoàn tất: ' : 'Đang thực hiện: '}</span>{stage.label}</p>
                    {stage.detail && <p className="text-xs text-muted-foreground">{stage.detail}</p>}
                  </div>
                </li>
              ))}
            </ol>
          </div>
        )}
        {streamed && answer ? <LiveReplyText text={plainAuditText(answer) || answer} complete={complete} />
          : answer && <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{plainAuditText(answer)}</p>}
        {children}
        {reaudit && (
          <Button variant="outline" className="mt-2 min-h-11 whitespace-normal text-start" disabled={busy} onClick={reaudit}>
            <RotateCcw size={16} aria-hidden="true" /> Giám định lại kèm thông tin vừa bổ sung
          </Button>
        )}
      </div>
    </article>
  )
}

export function ForensicWorkbench({ handoff, uploadMaxMb, pdfMaxPages, threadId, selectedAuditId, newChat, after, sample }: {
  handoff: ForensicHandoff
  uploadMaxMb: number
  pdfMaxPages: number
  threadId?: string
  selectedAuditId?: string
  newChat?: boolean
  after?: string
  sample?: ForensicSampleSlug
}) {
  const [entity, setEntity] = useWorkspaceField('forensic', 'entity')
  const [sourceAlertId, setSourceAlertId] = useWorkspaceField('forensic', 'sourceAlertId')
  const [draft, setDraft] = useWorkspaceField('forensic', 'draft')
  const [preAuditTurns, setPreAuditTurns] = useWorkspaceField('forensic', 'preAuditTurns')
  const [demo, setDemo] = useState<typeof examples[number]>()
  const [loadingDemo, setLoadingDemo] = useState(false)
  const [files, setFiles] = useState<File[]>([])
  const [workspaceConversation, setConversation] = useWorkspaceField('forensic', 'conversation')
  const routeScoped = Boolean(threadId || selectedAuditId || newChat)
  const [routeReady, setRouteReady] = useState(!routeScoped)
  const [auditOverride, setAuditOverride] = useState<string>()
  const [expiredAfter, setExpiredAfter] = useState<string>()
  const conversation = routeReady ? workspaceConversation : undefined
  const submittedFiles = useRef<{ auditId: string; files: File[] }>(null)
  const reportFiles = submittedFiles.current?.auditId === conversation?.audit.auditId ? submittedFiles.current?.files ?? [] : []
  const [pending, setPending] = useState<Pending>()
  const [error, setError] = useState('')
  const [resetting, setResetting] = useState(false)
  const [conversationSession, setConversationSession] = useWorkspaceField('forensic', 'conversationSession')
  const [dragging, setDragging] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const cameraInput = useRef<HTMLInputElement>(null)
  const attach = useRef<HTMLButtonElement>(null)
  const textarea = useRef<HTMLTextAreaElement>(null)
  const [scrollRoot, setScrollRoot] = useState<HTMLDivElement | null>(null)
  const transcript = useRef<HTMLDivElement>(null)
  const followScroll = useRef(false)
  const lastScrollTop = useRef(0)
  const activeRequest = useRef<AbortController>(null)
  const demoRequest = useRef<AbortController>(null)
  const runningSample = useRef<AbortController>(null)
  const triggeredSample = useRef<ForensicSampleSlug>(null)
  const queryClient = useQueryClient()
  const router = useRouter()
  const session = useQuery(sessionQuery)
  const { viewerKey: viewer, clearForensicSession, update, sessions } = useWorkspaceSession()
  const savedScrollTop = sessions.forensic.scrollTop
  const scrollerRestored = useRef<HTMLDivElement | null>(null)
  const [restore, setRestore] = useState<ReturnType<typeof readConversationCache>>()
  const currentAuditId = conversation?.audit.auditId
  const lookupAuditId = selectedAuditId ?? currentAuditId
  const linked = useQuery({ ...threadListQuery(viewer, lookupAuditId), enabled: Boolean(viewer && lookupAuditId && !threadId) })
  const linkedThreadId = threadId ?? (lookupAuditId ? linked.data?.threads[0]?.id : undefined)
  const storedReplies = useQuery({ ...threadDetailQuery(linkedThreadId ?? '', viewer), enabled: Boolean(viewer && linkedThreadId),
    refetchInterval: query => after && after !== expiredAfter && !query.state.error &&
      (!query.state.data || query.state.data.lastMessageAt <= after) ? 2000 : false,
  })
  const activeThreadId = storedReplies.data?.id ?? threadId
  const durableReplies = useMemo((): Reply[] => {
    const thread = storedReplies.data
    if (!thread) return []
    return thread.messages.flatMap((message, index, messages) => {
      const previous = messages[index - 1]
      return message.role === 'assistant' && message.intent !== 'AUDIT_RESULT' && previous?.role === 'user' ? [{
        question: previous.content, answer: message.content, streamed: false, threadId: thread.id,
        richCard: message.richCards?.[0], richCards: message.richCards, toolTrace: message.toolTrace, actionCard: message.actionCard,
        meta: { degradedMode: false, llmProvider: null },
      }] : []
    })
  }, [storedReplies.data])
  const requestedAuditId = auditOverride ?? selectedAuditId ?? (threadId ? storedReplies.data?.linkedAuditId : undefined)
  const restoreId = requestedAuditId && currentAuditId !== requestedAuditId ? requestedAuditId
    : !routeScoped && restore?.owner === viewer && !conversation ? restore?.activeAuditId : undefined
  const report = useQuery({ ...auditQuery(restoreId ?? ''), enabled: Boolean(routeReady && restoreId), retry: false })
  const restoringReport = !routeReady || Boolean((restoreId && report.isPending) || (threadId && storedReplies.isPending))
  const handoffKey = JSON.stringify(handoff)
  const articleId = handoff.from === 'radar-article' ? handoff.articleId : undefined
  const articleContext = useQuery({ ...radarArticleQuery(articleId ?? ''), enabled: Boolean(articleId), retry: false })
  const article = articleContext.data
  const [previousHandoff, setPreviousHandoff] = useWorkspaceField('forensic', 'handoffKey')
  const appliedHandoff = useRef<string>(null)
  const followingUp = Boolean(conversation && !files.length && !entity && !demo)
  const promptLabel = followingUp ? 'Câu hỏi tiếp theo' : 'Nội dung cần giám định'
  const submitLabel = followingUp ? 'Gửi câu hỏi' : 'Gửi giám định'
  const attachmentLabel = 'Đính kèm ảnh/PDF · kéo thả hoặc dán Ctrl+V · tối đa 6 tệp, ' + uploadMaxMb + ' MB/tệp, PDF ' + pdfMaxPages + ' trang'
  const contextName = entity ? 'Đơn vị từ Bộ lọc Tin cậy: ' + entity : demo ? 'Mẫu: ' + demo.label : ''

  useEffect(() => {
    if (!viewer || !routeScoped || routeReady) return
    clearConversationCache()
    update('forensic', () => ({
      draft: '', entity: '', preAuditTurns: [],
      conversationSession: { owner: viewer, id: threadId ?? crypto.randomUUID(), expiresAt: conversationCacheExpiry() },
    }))
    setRouteReady(true)
  }, [viewer, routeScoped, routeReady, threadId, update])

  useEffect(() => {
    if (!after) return
    const timeout = window.setTimeout(() => setExpiredAfter(after), 75_000)
    return () => window.clearTimeout(timeout)
  }, [after])

  useEffect(() => {
    if (!viewer) return
    if (routeScoped) return
    const cached = conversationSession ? undefined : readConversationCache(viewer)
    if (!conversationSession) {
      setConversationSession({ owner: viewer, id: cached?.id ?? crypto.randomUUID(), expiresAt: cached?.expiresAt ?? conversationCacheExpiry() })
    }
    if (appliedHandoff.current === handoffKey) return
    appliedHandoff.current = handoffKey
    const next = JSON.parse(handoffKey) as ForensicHandoff
    if (!next.from && !next.prefillText && !next.claimedEntity) {
      if (cached && !sample) {
        setRestore(cached)
        setPreAuditTurns(cached.turns)
      }
      return
    }
    if (previousHandoff === handoffKey && next.from !== 'radar-article') return
    setPreviousHandoff(handoffKey)
    const navigation = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined
    if (cached?.activeAuditId && navigation?.type === 'reload' && navigation.name === window.location.href.split('#')[0]) {
      setRestore(cached)
      return
    }
    activeRequest.current?.abort()
    demoRequest.current?.abort()
    submittedFiles.current = null
    clearConversationCache()
    setConversationSession({ owner: viewer, id: crypto.randomUUID(), expiresAt: conversationCacheExpiry() })
    setRestore(undefined)
    setConversation(undefined)
    update('forensic', previous => ({ ...previous, scrollTop: 0 }))
    setPreAuditTurns([])
    setEntity(next.claimedEntity ?? '')
    setSourceAlertId(next.from === 'radar' ? next.alertId : undefined)
    setFiles([])
    setDemo(undefined)
    setPending(undefined)
    setLoadingDemo(false)
    setError('')
    if (next.from === 'radar') setDraft([next.summary, next.indicator].filter(Boolean).join('\n'))
    else if (next.from === 'survey-apr' && next.amount && next.term && next.annualRatePct) {
      setDraft(`${next.label ? next.label + '\n' : ''}Kiểm tra khoản vay ${formatVnd(next.amount)}, kỳ hạn ${next.term} tháng, APR ${next.annualRatePct}%/năm.`)
    } else setDraft((next.from === 'spotlight' ? next.prompt : next.prefillText) ?? '')
  }, [viewer, routeScoped, conversationSession, handoffKey, previousHandoff, sample, setConversationSession,
    setConversation, setDraft, setEntity, setPreAuditTurns, setPreviousHandoff, setSourceAlertId, update])

  useEffect(() => {
    if (!restoreId || !routeReady) return
    if (report.isSuccess) {
      setConversation({
        audit: report.data, reportRevealed: true,
        submission: { text: report.data.privacyProof.rawTextMasked ?? '', context: '' },
        replies: (restore?.followUpTurns ?? []).map(turn => ({ ...turn, streamed: false })),
      })
      setRestore(undefined)
    } else if (report.isError) {
      if (report.error instanceof ApiError && [403, 404].includes(report.error.status)) setRestore(undefined)
      else setError('Chưa mở lại được báo cáo. Tải lại trang để thử lại.')
    }
  }, [restoreId, restore, routeReady, report.data, report.error, report.isSuccess, report.isError, setConversation])

  useEffect(() => {
    if (!currentAuditId || !durableReplies.length) return
    setConversation(current => current?.audit.auditId === currentAuditId && durableReplies.length >= current.replies.length
      ? { ...current, replies: durableReplies.map((reply, index) => current.replies[index]?.meta && current.replies[index].answer === reply.answer
        ? { ...current.replies[index], ...reply, meta: current.replies[index].meta } : reply) } : current)
  }, [durableReplies, currentAuditId, setConversation])

  useEffect(() => {
    if (!conversationSession || conversationSession.owner !== viewer || restoreId) return
    if (!conversation && !preAuditTurns.length) return
    writeConversationCache({
      ...conversationSession,
      turns: preAuditTurns.slice(-3).map(({ question, answer }) => ({ question, answer })),
      activeAuditId: conversation?.audit.auditId,
      followUpTurns: conversation?.replies.slice(-6).map(({ question, answer }) => ({ question, answer })),
    })
  }, [conversationSession, conversation, preAuditTurns, viewer, restoreId])

  useLayoutEffect(() => {
    if (!scrollRoot || scrollerRestored.current === scrollRoot) return
    scrollerRestored.current = scrollRoot
    scrollRoot.scrollTop = savedScrollTop ?? 0
    lastScrollTop.current = scrollRoot.scrollTop
    followScroll.current = false
  }, [scrollRoot, savedScrollTop])

  useLayoutEffect(() => {
    const sampleRequest = runningSample.current
    if (!sampleRequest || (!threadId && !newChat)) return
    sampleRequest.abort()
    if (demoRequest.current === sampleRequest) setLoadingDemo(false)
    if (activeRequest.current === sampleRequest) setPending(undefined)
  }, [newChat, threadId])

  useEffect(() => () => {
    activeRequest.current?.abort()
    demoRequest.current?.abort()
    update('forensic', previous => {
      const current = previous.conversation
      return {
        ...previous, scrollTop: lastScrollTop.current,
        conversation: current && { ...current, reportRevealed: true,
          replies: current.replies.map(reply => reply.meta && reply.streamed ? { ...reply, streamed: false } : reply) },
      }
    })
  }, [update])

  useEffect(() => {
    if (!scrollRoot || !transcript.current) return
    const content = transcript.current
    let frame = 0
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        if (followScroll.current) scrollRoot.scrollTop = scrollRoot.scrollHeight
      })
    })
    observer.observe(content)
    return () => {
      observer.disconnect()
      cancelAnimationFrame(frame)
    }
  }, [scrollRoot])

  async function selectDemo(example: typeof examples[number], controller = new AbortController()) {
    demoRequest.current?.abort()
    demoRequest.current = controller
    setLoadingDemo(true)
    setError('')
    try {
      const response = await fetch('/demo-qr/' + example.image, { signal: controller.signal })
      if (!response.ok) throw new Error('Sample image unavailable')
      const image = await response.blob()
      if (controller.signal.aborted) return
      const result = addAttachments([], [new File([image], example.image, { type: 'image/png' })], uploadMaxMb)
      if (result.error) {
        setError(result.error)
        return
      }
      if (controller !== runningSample.current) {
        setDemo(example)
        setDraft(example.text)
        setFiles(result.files)
        setEntity('')
      }
      return result.files
    } catch {
      if (!controller.signal.aborted) setError('Chưa tải được ảnh mẫu. Hãy bấm lại để thử tiếp.')
    } finally {
      if (demoRequest.current === controller) {
        demoRequest.current = null
        if (!controller.signal.aborted) setLoadingDemo(false)
      }
    }
  }

  function addFiles(incoming: Iterable<File>) {
    if (activeRequest.current || demoRequest.current) return
    const result = addAttachments(files, incoming, uploadMaxMb)
    if (result.files.length > files.length) {
      setFiles(result.files)
      setDemo(undefined)
    }
    setError(result.error)
  }

  function handlePaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    const clipboard = event.clipboardData
    const pasted = clipboard.files.length ? Array.from(clipboard.files) : Array.from(clipboard.items)
      .map((item) => item.kind === 'file' ? item.getAsFile() : null).filter((file): file is File => file !== null)
    if (!pasted.length) return
    event.preventDefault()
    addFiles(pasted)
  }

  async function resetConversation() {
    if (!conversationSession || resetting || activeRequest.current) return
    setResetting(true)
    setError('')
    try {
      await apiClient.delete('/forensic/conversations/' + conversationSession.id)
    } catch (cause) {
      setError(requestError(cause, 'Chưa bắt đầu được phiên mới. Vui lòng thử lại.'))
      return
    } finally {
      setResetting(false)
    }
    clearForensicSession()
    clearConversationCache()
    setRestore(undefined)
    submittedFiles.current = null
    followScroll.current = false
    if (scrollRoot) scrollRoot.scrollTop = 0
    lastScrollTop.current = 0
    setEntity('')
    setSourceAlertId(undefined)
    setDemo(undefined)
    setFiles([])
    setError('')
    if (articleId || routeScoped) router.replace(ROUTES.forensic)
    textarea.current?.focus()
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    void send()
  }

  function reaudit(append: string) {
    if (!conversation) return
    const { submission, audit } = conversation
    const original = submission.text || audit.privacyProof.rawTextMasked || ''
    const rawQrString = submission.fields?.rawQrString ??
      (/^(?:000201\S+6304[0-9a-f]{4}|(?:(?:https?|bitcoin|ethereum|tron|usdt|momo|zalopay):)\S+|2\|99\|\S+|(?:0x[a-f0-9]{40}|T[1-9A-HJ-NP-Za-km-z]{33}|[13][1-9A-HJ-NP-Za-km-z]{25,34}|bc1[ac-hj-np-z02-9]{11,71}))$/i.test(original) ? original : undefined)
    const qrSummary = !rawQrString && !reportFiles.length ? audit.qrPayloads.map((qr) =>
      [qr.providerLabel ?? qr.bankName, qr.accountNumberMasked, qr.qrAmountVnd ? qr.qrAmountVnd + ' đ' : null, qr.purposeText]
        .filter(Boolean).join(' · ')).filter(Boolean).join('\n') : ''
    const base = [rawQrString === original ? '' : original, qrSummary].filter(Boolean).join('\n\n')
    const addition = 'Thông tin bổ sung\n' + append
    const text = [base.slice(0, 50_000 - addition.length - 2).trim(), addition].filter(Boolean).join('\n\n')
    void send({ ...submission, text, files: reportFiles, fields: {
      rawText: text, rawQrString, claimedEntityName: submission.fields?.claimedEntityName ?? audit.claimedEntityName ?? undefined,
      sourceAlertId: submission.fields?.sourceAlertId,
      sourceArticleId: submission.fields?.sourceArticleId,
    } })
  }

  async function send(resubmission?: Submission, quickQuestion?: string, {
    clearDraft = !resubmission, controller = new AbortController(),
  } = {}) {
    if (restoringReport || activeRequest.current || demoRequest.current || !conversationSession || conversationSession.owner !== viewer || resetting) return
    const text = (quickQuestion ?? draft).trim()
    const options = { signal: controller.signal }
    const isChat = !resubmission && followingUp && conversation
    setError('')

    try {
      if (isChat) {
        const conversation = isChat
        const history = conversation.replies.flatMap(({ question, answer }) => [
          { role: 'user' as const, content: question },
          { role: 'assistant' as const, content: answer.slice(0, 4000) },
        ]).slice(-6)
        const followUp = ForensicFollowUpRequestSchema.safeParse({ question: text, history })
        if (!followUp.success) {
          setError('Nhập câu hỏi tối đa 2.000 ký tự.')
          return
        }

        activeRequest.current = controller
        followScroll.current = true
        setPending({ kind: 'chat', question: text })
        const chatPath = '/forensic/audits/' + encodeURIComponent(conversation.audit.auditId) + '/chat'
        const reply = await streamReply(chatPath, followUp.data, controller.signal,
          (answer) => setPending({ kind: 'chat', question: text, text: answer })).catch((cause: unknown) => {
          if (controller.signal.aborted) throw cause
          setPending({ kind: 'chat', question: text })
          return apiClient.post(chatPath, followUp.data, { ...options, schema: ForensicFollowUpResponseSchema })
        })
        setConversationSession({ ...conversationSession, expiresAt: conversationCacheExpiry() })
        setConversation(current => current?.audit.auditId === conversation.audit.auditId ? {
          ...current, reportRevealed: true, replies: [
            ...current.replies.map(turn => turn.meta && turn.streamed ? { ...turn, streamed: false } : turn),
            { question: text, ...reply, streamed: false },
          ],
        } : current)
        void queryClient.invalidateQueries({ queryKey: threadListQuery(viewer, conversation.audit.auditId).queryKey })
        if (reply.threadId) void queryClient.invalidateQueries({ queryKey: threadDetailQuery(reply.threadId, viewer).queryKey })
      } else {
        const sameSession = conversationSession.expiresAt > Date.now()
        let id = activeThreadId ?? (sameSession ? conversationSession.id : crypto.randomUUID())
        if (conversation && !activeThreadId) {
          activeRequest.current = controller
          const linked = await apiClient.post('/forensic/threads', { linkedAuditId: conversation.audit.auditId },
            { ...options, schema: CopilotThreadSummarySchema })
          id = linked.id
        }
        if (!sameSession) setPreAuditTurns([])
        const history = sameSession ? preAuditTurns.slice(-3).flatMap(({ question, answer, guidance }) => [
          { role: 'user' as const, content: question.trim() },
          { role: 'assistant' as const, content: answer.trim(), intent: guidance?.intent },
        ]).filter(turn => turn.content.length > 0 && turn.content.length <= 800) : []
        const parsed = ForensicAuditFieldsSchema.safeParse({
          ...(resubmission?.fields ?? {
            preAuditHistory: history.length ? history : undefined,
            rawText: text || undefined,
            claimedEntityName: entity || demo?.entity || undefined,
            sourceAlertId: demo ? undefined : sourceAlertId,
            sourceArticleId: demo ? undefined : article?.id,
          }),
          conversationId: id,
        })
        const attachments = resubmission?.files ?? files
        if (!parsed.success || (!attachments.length && !parsed.data.rawText && !parsed.data.claimedEntityName && !parsed.data.rawQrString)) {
          setError('Nhập nội dung hoặc đính kèm tệp để bắt đầu.')
          return
        }

        const payload = new FormData()
        for (const [name, value] of Object.entries(parsed.data)) if (value) payload.append(name, typeof value === 'string' ? value : JSON.stringify(value))
        for (const file of attachments) payload.append('files', file)
        const submission = resubmission ?? { text, files, context: contextName, fields: parsed.data }
        activeRequest.current = controller
        followScroll.current = true
        setPending({ kind: 'audit', submission, stages: [] })
        const audit = await streamAudit(payload, controller.signal, (stage) => {
          setPending((current) => {
            if (current?.kind !== 'audit') return current
            const otherStages = current.stages.filter((item) => item.step !== stage.step)
            return { ...current, stages: [...otherStages, stage] }
          })
        }, () => setPending({ kind: 'audit', submission, stages: [] }))
        if (controller.signal.aborted) return
        if ('type' in audit) {
          if (audit.type === 'guidance' || !sameSession) setConversationSession({
            owner: conversationSession.owner, id, expiresAt: conversationCacheExpiry(),
          })
          setPreAuditTurns((previous) => [...previous, { question: submission.text, answer: audit.message, guidance: audit.type === 'guidance' ? audit : undefined }])
          if (audit.type === 'guidance' && audit.threadId) {
            void queryClient.invalidateQueries({ queryKey: ['copilot', 'threads', viewer] })
            void queryClient.invalidateQueries({ queryKey: threadDetailQuery(audit.threadId, viewer).queryKey })
          }
          if (clearDraft) setDraft('')
          return
        }
        followScroll.current = false
        if (scrollRoot) scrollRoot.scrollTop = 0
        lastScrollTop.current = 0
        update('forensic', previous => ({ ...previous, scrollTop: 0 }))
        setPreAuditTurns([])
        setConversationSession({ owner: conversationSession.owner, id, expiresAt: conversationCacheExpiry() })
        submittedFiles.current = { auditId: audit.auditId, files: attachments }
        setConversation({ audit, submission: { text: submission.text, context: submission.context, fields: submission.fields }, replies: [] })
        if (routeScoped) setAuditOverride(audit.auditId)
        setFiles([])
        setEntity('')
        setSourceAlertId(undefined)
        setDemo(undefined)
        queryClient.setQueryData(auditQuery(audit.auditId).queryKey, audit)
        void queryClient.invalidateQueries({ queryKey: auditListQuery.queryKey })
        void queryClient.invalidateQueries({ queryKey: ['copilot', 'threads', viewer] })
        if (linkedThreadId) void queryClient.invalidateQueries({ queryKey: threadDetailQuery(linkedThreadId, viewer).queryKey })
      }
      if (clearDraft) setDraft('')
    } catch (cause) {
      if (controller.signal.aborted) return
      const fileErrors = {
        ERR_INVALID_FILE_MAGIC: 'Tệp bị lỗi hoặc sai định dạng. Hãy thử lại với JPEG, PNG, WebP hoặc PDF.',
        ERR_PDF_PAGE_LIMIT: 'PDF vượt giới hạn ' + pdfMaxPages + ' trang. Hãy chọn các trang cần kiểm tra.',
        ERR_FILE_TOO_LARGE: 'Tệp vượt giới hạn ' + uploadMaxMb + ' MB. Hãy chọn tệp nhỏ hơn.',
      }
      const fileError = cause instanceof ApiError && cause.errorCode in fileErrors
        ? fileErrors[cause.errorCode as keyof typeof fileErrors] : null
      setError(fileError ?? requestError(cause, isChat ? 'Chưa trả lời được. Bạn có thể gửi lại câu hỏi.'
        : resubmission && clearDraft ? 'Chưa chạy được mẫu. Bạn có thể chọn lại mẫu để thử tiếp.'
          : resubmission ? 'Chưa giám định lại được. Bạn có thể bấm thử lại trong câu trả lời.'
          : 'Chưa thể giám định. Dữ liệu vẫn ở ô nhập để bạn gửi lại.'))
    } finally {
      if (activeRequest.current === controller) {
        activeRequest.current = null
        if (!controller.signal.aborted) setPending(undefined)
      }
    }
  }

  async function runExample(slug: ForensicSampleSlug) {
    if (triggeredSample.current === slug || activeRequest.current || demoRequest.current) return
    const example = examples.find(item => item.slug === slug)
    const url = new URL(window.location.href)
    if (!example || url.searchParams.get('sample') !== slug) return

    triggeredSample.current = slug
    url.searchParams.delete('sample')
    window.history.replaceState(null, '', url)
    const controller = new AbortController()
    runningSample.current = controller
    try {
      const attachments = await selectDemo(example, controller)
      if (attachments && !controller.signal.aborted) await send({
        text: example.text, files: attachments, context: 'Mẫu: ' + example.label,
        fields: { rawText: example.text, claimedEntityName: example.entity || undefined },
      }, undefined, { clearDraft: true, controller })
    } finally {
      if (runningSample.current === controller) runningSample.current = null
    }
  }

  useEffect(() => {
    if (!sample) {
      triggeredSample.current = null
      return
    }
    if (threadId || newChat || !session.isSuccess || !viewer || conversationSession?.owner !== viewer ||
      restoringReport || resetting || pending || loadingDemo) return
    // Schedule from the latest committed session and cancel Strict Mode's initial setup.
    const frame = requestAnimationFrame(() => { void runExample(sample) })
    return () => cancelAnimationFrame(frame)
  })

  const persistedReplies = conversation?.replies ?? (routeReady ? durableReplies : [])
  const localReplies = routeReady ? preAuditTurns.map(({ question, answer, guidance }) => ({
    question, answer, guidance, streamed: false, threadId: guidance?.threadId,
    richCard: guidance?.richCard, richCards: guidance?.richCards, toolTrace: guidance?.toolTrace,
    actionCard: guidance?.actionCard, cta: guidance?.cta,
  })) : []
  const sameTurn = (left: Reply, right: Reply) => left.question === right.question && left.answer === right.answer
  const replies: (Reply & { guidance?: ForensicGuidance })[] = [
    ...persistedReplies.map(reply => localReplies.find(local => sameTurn(local, reply)) ?? reply),
    ...localReplies.filter(reply => !persistedReplies.some(saved => sameTurn(saved, reply))),
  ]
  const visibleReplies: typeof replies = pending?.kind === 'chat'
    ? [...replies, { ...pending, answer: pending.text ?? '', streamed: true, meta: undefined }]
    : replies

  const welcome = !restoringReport && !conversation && !pending && !preAuditTurns.length && !replies.length &&
    !threadId && !selectedAuditId && !handoff.from
  const safetySteps = conversation?.audit.immediateActions.map(plainAuditText).filter(Boolean) ?? []
  const otherReports = [...new Set(storedReplies.data?.messages.flatMap(message =>
    message.intent === 'AUDIT_RESULT' && message.auditId && message.auditId !== currentAuditId ? [message.auditId] : []) ?? [])]
  return (
    <section className="forensic-workspace min-w-0" data-welcome={welcome} aria-label="Hội thoại giám định">
      {!welcome && <header className="forensic-workspace-heading print-hidden flex shrink-0 flex-wrap items-center justify-between gap-1">
        {pending && <FinCopilotSignatureMark variant="crest" thinking className="mr-1 size-7" />}
        <h1 className="min-w-0 flex-1 truncate text-lg font-semibold tracking-tight sm:text-xl" title={storedReplies.data?.title}>
          {storedReplies.data?.title ?? 'Giám định tài chính'}
        </h1>
        <div className="flex min-w-0 flex-wrap items-center gap-1.5 pe-2">
          <Button variant="ghost" type="button" className="min-h-11 gap-1 px-2 text-xs sm:text-sm" disabled={Boolean(pending) || loadingDemo || resetting || !conversationSession} onClick={() => void resetConversation()}>
            <RotateCcw size={16} aria-hidden="true" className="hidden sm:inline-block" /> Phiên mới
          </Button>
        </div>
      </header>}
      {article && <aside aria-label="Tin từ Bảng tin dùng để đối chiếu" className="my-2 flex min-w-0 shrink-0 items-start gap-3 rounded-lg border bg-card p-3">
        {article.image && <div className="h-16 w-20 shrink-0 overflow-hidden rounded-md sm:h-20 sm:w-28">
          <EditorialImage imageUrl={article.image.url} proxyUrl={article.image.proxyUrl} alt={article.image.alt} categories={article.categories} />
        </div>}
        <div className="min-w-0 text-sm [overflow-wrap:anywhere]">
          <p><span className="sr-only">Tiêu đề: </span><Link className="font-semibold text-primary hover:underline" href={ROUTES.radarArticle(article.id)}>{article.title}</Link></p>
          {article.summaryText && <p className="mt-1 line-clamp-3"><span className="sr-only">Tóm tắt: </span><span>{article.summaryText}</span></p>}
          {article.sources[0] && <p className="mt-1 text-xs text-muted-foreground">Nguồn: {/^https:\/\//i.test(article.sources[0].url)
            ? <a href={article.sources[0].url} className="underline underline-offset-2" target="_blank" rel="noreferrer">{article.sources[0].sourceName}</a>
            : article.sources[0].sourceName}</p>}
        </div>
      </aside>}
      {articleId && articleContext.isPending && <p role="status" className="my-2 text-sm text-muted-foreground">Đang tải tin để đối chiếu…</p>}
      {articleId && articleContext.isError && <p role="status" className="my-2 text-sm text-muted-foreground">Chưa tải được bài viết từ Bảng tin. Bạn vẫn có thể gửi nội dung cần kiểm tra.</p>}
      {handoff.from && !['radar-article', 'spotlight', 'home-quick-check'].includes(handoff.from) && <aside className="mb-2 flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-lg border bg-card px-3 py-2 text-sm">
        <span>{handoff.from === 'radar' ? 'Cảnh báo từ Bảng tin' : handoff.from === 'trust-filter' ? 'Đơn vị từ Bộ lọc Tin cậy' : 'Khoản vay APR cao từ Khảo sát'}
          {handoff.from === 'trust-filter' && handoff.claimedEntity ? ` · ${handoff.claimedEntity}` : ''}</span>
        <Link className="font-medium text-primary underline underline-offset-4" href={handoff.from === 'radar'
          ? handoff.alertId ? ROUTES.radarArticle(handoff.alertId) + '?kind=alert' : ROUTES.radar : ROUTES.survey}>
          {handoff.from === 'radar' ? 'Về cảnh báo' : 'Về Khảo sát'}
        </Link>
      </aside>}
      <div className="forensic-workspace-grid" data-checklist={safetySteps.length > 0}>
      <div ref={setScrollRoot} tabIndex={welcome ? undefined : 0} role="region" aria-label="Nội dung hội thoại"
        className="forensic-transcript min-h-0 flex-1 overflow-y-auto overscroll-contain [scrollbar-gutter:stable] px-0.5 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        onWheel={(event) => { if (event.deltaY < 0) followScroll.current = false }}
        onScroll={(event) => {
          const { scrollHeight, scrollTop, clientHeight } = event.currentTarget
          if (scrollTop === lastScrollTop.current) return
          const movingUp = scrollTop < lastScrollTop.current - 1
          followScroll.current = !movingUp && scrollHeight - scrollTop - clientHeight < 120
          lastScrollTop.current = scrollTop
          update('forensic', previous => ({ ...previous, scrollTop }))
        }}>
        <div ref={transcript} className="grid min-w-0 gap-4 py-3 sm:py-4">
      {restoringReport && <p role="status" className="text-sm text-muted-foreground">Đang mở lại báo cáo…</p>}
      {report.isError && restoreId && <p role="alert" className="rounded-lg border bg-card p-3 text-sm text-verdict-danger">
        {report.error instanceof ApiError && [403, 404].includes(report.error.status)
          ? 'Không tìm thấy báo cáo trong phiên của bạn.' : 'Chưa tải được báo cáo.'}
        <button className="ms-2 text-primary underline" type="button" onClick={() => void report.refetch()}>Thử lại</button>
      </p>}
      {threadId && storedReplies.isError && <p role="alert" className="rounded-lg border bg-card p-3 text-sm text-verdict-danger">
        Chưa mở được cuộc trò chuyện. <button className="text-primary underline" type="button" onClick={() => void storedReplies.refetch()}>Thử lại</button>
      </p>}
      {welcome && <header className="forensic-welcome-title">
        <FinCopilotSignatureMark variant="crest" thinking={Boolean(pending) || loadingDemo} className="size-[52px]" />
        <h1>Hôm nay, bạn muốn hiểu rõ điều gì?</h1>
        <p>Kiểm tra một giao dịch, đọc hợp đồng hoặc tính thử một phương án tài chính.</p>
      </header>}

      {conversation && (
        <div className="grid min-w-0 gap-4">
          <UserBubble submission={{ ...conversation.submission, files: reportFiles }} />
          <ForensicReport key={conversation.audit.auditId} audit={conversation.audit} inline animate={!conversation.reportRevealed}
            onRevealComplete={() => setConversation(current => current?.audit.auditId === conversation.audit.auditId && !current.reportRevealed
              ? { ...current, reportRevealed: true } : current)}
            opening={<AgentBubble label="Kết quả từ FinCopilot" answer="Mình đã xem nội dung bạn gửi. Đây là kết quả và những việc bạn có thể làm tiếp." />} />
        </div>
      )}
      {otherReports.length > 0 && <nav aria-label="Các báo cáo khác trong cuộc trò chuyện" className="flex flex-wrap items-center gap-2 text-xs">
        <span className="text-muted-foreground">Kết quả khác trong cuộc trò chuyện</span>
        {otherReports.map((id, index) => <Link key={id} href={auditHref(id)}
          className="rounded-md border bg-card px-2 py-1 text-primary hover:underline">Báo cáo {index + 1}</Link>)}
      </nav>}
      {visibleReplies.map((reply, index) => {
            const additions = visibleReplies.slice(0, index + 1)
              .flatMap((item) => item.meta?.suggestReaudit && item.meta.reAuditAppendText ? [item.meta.reAuditAppendText] : [])
            return <div key={index} className="grid min-w-0 gap-3">
              <UserBubble submission={{ text: reply.question, files: [], context: '' }} />
              <AgentBubble answer={reply.answer} streamed={reply.streamed} complete={Boolean(reply.meta) || !reply.streamed} degraded={reply.meta?.degradedMode}
                status={reply.meta || reply.answer ? undefined : 'FinCopilot đang trả lời…'} busy={Boolean(pending) || loadingDemo}
                reaudit={reply.meta?.suggestReaudit && additions.length ? () => reaudit([...new Set(additions)].join('\n')) : undefined}>
                {(reply.richCard || Boolean(reply.toolTrace?.length)) && <CopilotRichCard card={reply.richCard} cards={reply.richCards} trace={reply.toolTrace}
                  surveyActionLabel={reply.richCard && 'openSurveyHref' in reply.richCard && reply.cta?.href === reply.richCard.openSurveyHref
                    ? reply.cta.label : undefined} />}
                {reply.cta && (!reply.richCard || (reply.guidance && 'openSurveyHref' in reply.richCard && reply.cta.href !== reply.richCard.openSurveyHref)) && <Link className="inline-block rounded-lg border px-3 py-2 text-sm font-semibold text-primary"
                  href={reply.cta.href}>{reply.cta.label}</Link>}
                {reply.threadId && reply.actionCard && <CopilotActionCard threadId={reply.threadId} action={reply.actionCard} />}
              </AgentBubble>
              {!!reply.guidance?.checklist?.length && <ol aria-label="Các bước ứng cứu" className="list-decimal space-y-2 rounded-lg border border-verdict-warning-border bg-verdict-warning-bg py-3 pe-3 ps-9 text-sm leading-relaxed text-verdict-warning">
                {reply.guidance.checklist.map(step => <li key={step}>{step}</li>)}
              </ol>}
              {!!reply.guidance?.suggestedPrompts?.length && <div className="flex flex-wrap gap-2">
                {reply.guidance.suggestedPrompts.map(prompt => <button type="button" key={prompt} className="rounded-full border px-3 py-2 text-sm"
                  onClick={() => { setDraft(prompt); textarea.current?.focus() }}>{prompt}</button>)}
              </div>}
            </div>
      })}

      {pending?.kind === 'audit' && (
        <div className="grid min-w-0 gap-3">
          <UserBubble submission={pending.submission} />
          <AgentBubble stages={pending.stages} status={pending.stages.length ? undefined : 'FinCopilot đang chuẩn bị giám định…'} />
        </div>
      )}
        </div>
      </div>

      {conversation && safetySteps.length > 0 && <SafetyChecklist key={conversation.audit.auditId} steps={safetySteps} />}
      <form onSubmit={submit} data-thinking={Boolean(pending) || loadingDemo || undefined} className={cn(
        'forensic-composer print-hidden grid min-w-0 shrink-0 gap-1.5 rounded-xl border border-border bg-card p-2',
        dragging && 'border-primary ring-2 ring-primary/25',
      )}
        onDragOver={(event) => {
          if (!event.dataTransfer.types.includes('Files')) return
          event.preventDefault()
          if (!pending) setDragging(true)
        }}
        onDragLeave={(event) => {
          if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDragging(false)
        }}
        onDrop={(event) => {
          if (!event.dataTransfer.types.includes('Files')) return
          event.preventDefault()
          setDragging(false)
          addFiles(event.dataTransfer.files)
        }}>
        {contextName && (
          <div className="flex w-fit max-w-full items-center gap-2 rounded-lg bg-accent ps-3 text-sm text-accent-foreground">
            <span className="min-w-0 [overflow-wrap:anywhere]">{contextName}</span>
            <Button variant="ghost" size="icon" className="size-11 shrink-0" aria-label="Bỏ ngữ cảnh" disabled={Boolean(pending)}
              onClick={() => {
                setEntity('')
                setDemo(undefined)
                textarea.current?.focus()
              }}>
              <X size={17} aria-hidden="true" />
            </Button>
          </div>
        )}

        {!pending && <AttachmentStrip files={files} disabled={loadingDemo} onRemove={(file) => {
          setFiles(files.filter((item) => item !== file))
          if (file.name === demo?.image) setDemo(undefined)
          setError('')
          attach.current?.focus()
        }} />}

        <div className="min-w-0">
          <input ref={input} aria-label="Chọn tệp giám định" type="file" multiple hidden
            accept=".jpg,.jpeg,.png,.webp,.pdf,image/jpeg,image/png,image/webp,application/pdf" disabled={Boolean(pending)}
            onChange={(event) => {
              if (event.currentTarget.files) addFiles(event.currentTarget.files)
              event.currentTarget.value = ''
            }} />
          <input ref={cameraInput} aria-label="Chụp ảnh tài liệu hoặc mã QR" type="file" accept="image/*" capture="environment"
            hidden disabled={Boolean(pending)}
            onChange={(event) => {
              if (event.currentTarget.files) addFiles(event.currentTarget.files)
              event.currentTarget.value = ''
            }} />
          <Label htmlFor="forensic-text" className="sr-only">{promptLabel}</Label>
          <div className="forensic-input-mirror min-w-0 flex-1 self-center text-base leading-6" data-value={pending ? '' : draft}>
            <textarea id="forensic-text" ref={textarea} value={pending ? '' : draft} rows={1}
              aria-label={promptLabel}
              maxLength={followingUp ? 2000 : 50000} disabled={Boolean(pending) || loadingDemo || restoringReport || !conversationSession || !session.isSuccess}
              placeholder={followingUp ? 'Hỏi tiếp về báo cáo này…' : article ? 'Thêm nội dung hoặc ảnh của bạn để đối chiếu…' : 'Hỏi FinCopilot, dán nội dung hoặc đính kèm tài liệu…'}
              className="block h-auto min-h-9 max-h-36 w-full resize-none rounded-xl px-2 py-1.5 caret-primary outline-none [field-sizing:content] placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
              onPaste={handlePaste}
              onChange={(event) => setDraft(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing || event.keyCode === 229) return
                event.preventDefault()
                event.currentTarget.form?.requestSubmit()
              }}
            />
          </div>
        </div>
        <div className="forensic-composer-tools">
          <div className="forensic-composer-shortcuts">
            <Button ref={attach} variant="ghost" className="forensic-composer-tool"
              disabled={Boolean(pending) || loadingDemo || !conversationSession} aria-label={attachmentLabel} title={attachmentLabel} onClick={() => input.current?.click()} type="button">
              <Plus size={16} aria-hidden="true" /> <span>Đính kèm</span>
            </Button>
            <Button variant="ghost" className="forensic-composer-tool forensic-camera-tool" type="button"
              disabled={Boolean(pending) || loadingDemo || !conversationSession} onClick={() => cameraInput.current?.click()}>
              <Camera size={16} aria-hidden="true" /> <span>Chụp ảnh</span>
            </Button>
            <Button variant="ghost" className="forensic-composer-tool" type="button" disabled={Boolean(pending) || loadingDemo || !conversationSession}
              aria-label={examples[0].label} onClick={() => void selectDemo(examples[0])}><QrCode size={16} aria-hidden="true" /> <span>QR mẫu</span></Button>
            <Button variant="ghost" className="forensic-composer-tool" type="button" disabled={Boolean(pending) || loadingDemo || !conversationSession}
              aria-label={examples[1].label} onClick={() => void selectDemo(examples[1])}><FileText size={16} aria-hidden="true" /> <span>Hợp đồng mẫu</span></Button>
          </div>
          <Button type="submit" className="forensic-send-button size-10 shrink-0 rounded-full p-0" aria-label={submitLabel}
            disabled={Boolean(pending) || loadingDemo || restoringReport || !conversationSession || !session.isSuccess || !(draft.trim() || files.length || entity)}>
            <ArrowUp size={18} aria-hidden="true" />
          </Button>
        </div>

        <div role="alert" className={cn(!error && 'sr-only')}>
          {error && <p className="rounded-xl bg-verdict-danger-bg px-2 py-1.5 text-sm text-verdict-danger">{error}</p>}
        </div>
        {!followingUp && !welcome && (
          <p className="px-2 text-xs text-muted-foreground">
            Ảnh/PDF được thu nhỏ để phân tích và xóa khỏi bộ nhớ sau xử lý; bạn nên che CCCD, SĐT trước khi tải lên.
          </p>
        )}
        {session.isError && (
          <Alert variant="danger" className="flex flex-wrap items-center gap-2">
            <p>Chưa kết nối được phiên giám định.</p>
            <Button variant="outline" onClick={() => void session.refetch()}>Thử lại</Button>
          </Alert>
        )}
      </form>
      {welcome && <>
        <div className="forensic-welcome-pills" role="group" aria-label="Gợi ý cho cuộc trò chuyện">
          <button type="button" disabled={!conversationSession || loadingDemo} onClick={() => void selectDemo(examples[0])}><ShieldCheck size={15} aria-hidden="true" />Kiểm tra lừa đảo</button>
          <button type="button" disabled={!conversationSession || loadingDemo} onClick={() => void selectDemo(examples[1])}><FileText size={15} aria-hidden="true" />Đọc hiểu hợp đồng</button>
          <button type="button" disabled={!conversationSession || Boolean(files.length) || loadingDemo} onClick={() => { setDraft(copilotPrompts[0]); void send(undefined, copilotPrompts[0]) }}><ChartNoAxesCombined size={15} aria-hidden="true" />Tính khoản vay</button>
          <button type="button" disabled={!conversationSession || Boolean(files.length) || loadingDemo} onClick={() => { setDraft(copilotPrompts[2]); void send(undefined, copilotPrompts[2]) }}><Newspaper size={15} aria-hidden="true" />Tin đáng chú ý</button>
        </div>
        <details className="forensic-welcome-examples">
          <summary>Tình huống mẫu và câu hỏi khác</summary>
          <div className="flex flex-wrap justify-center gap-1.5 pt-2">
            {examples.slice(2).map(example => <Button key={example.slug} type="button" variant="outline" size="sm"
              disabled={!conversationSession || loadingDemo} onClick={() => void selectDemo(example)}>{example.label}</Button>)}
            {copilotPrompts.map(prompt => <Button key={prompt} type="button" variant="outline" size="sm"
              className="h-auto max-w-full whitespace-normal text-start" disabled={!conversationSession || Boolean(files.length) || loadingDemo}
              onClick={() => { setDraft(prompt); void send(undefined, prompt) }}>{prompt}</Button>)}
          </div>
        </details>
      </>}
      </div>
      {welcome && <footer className="forensic-welcome-footer">
        <span><ShieldCheck size={15} aria-hidden="true" /> Che thông tin định danh trước khi tải tài liệu.</span>
      </footer>}
      <span className="sr-only" role="status">{loadingDemo ? 'Đang tải ảnh mẫu…' : demo ? 'Đã đính kèm ảnh mẫu.' : !pending ? plainAuditText(replies.at(-1)?.answer ?? '') : ''}</span>
    </section>
  )
}
