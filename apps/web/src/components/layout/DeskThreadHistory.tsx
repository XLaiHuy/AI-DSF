'use client'

import { CopilotThreadSummarySchema, type CopilotThreadSummary } from '@fincopilot/shared-types'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, MessageSquare, Pencil, Trash2, X } from 'lucide-react'
import Link from 'next/link'
import { useState, type FormEvent } from 'react'
import { threadListQuery } from '@/components/forensic/CopilotDrawer'
import { apiClient } from '@/lib/api-client'
import { auditHref } from '@/lib/workspace-data'
import { useWorkspaceSession } from './WorkspaceSessionContext'

const verdictLabels = {
  SAFE: 'Rủi ro thấp', CAUTION: 'Cần thận trọng', HIGH_RISK: 'Nguy cơ cao',
}

const threadPath = (id: string) => '/forensic/threads/' + encodeURIComponent(id)

export function DeskThreadHistory({ onNavigate }: { onNavigate: () => void }) {
  const { viewerKey } = useWorkspaceSession()
  const cache = useQueryClient()
  const list = useQuery({ ...threadListQuery(viewerKey), enabled: Boolean(viewerKey), staleTime: 15_000 })
  const [editing, setEditing] = useState<{ id: string; title: string }>()
  const [confirm, setConfirm] = useState<string>()
  const refresh = () => cache.invalidateQueries({ queryKey: ['copilot', 'threads', viewerKey] })
  const rename = useMutation({
    mutationFn: ({ id, title }: { id: string; title: string }) =>
      apiClient.patch(threadPath(id), { title }, { schema: CopilotThreadSummarySchema }),
    onSuccess: async (thread) => {
      setEditing(undefined)
      await Promise.all([refresh(), cache.invalidateQueries({ queryKey: ['copilot', 'thread', thread.id] })])
    },
  })
  const remove = useMutation({
    mutationFn: (id: string) => apiClient.delete(threadPath(id)),
    onSuccess: async (_, id) => {
      setConfirm(undefined)
      cache.removeQueries({ queryKey: ['copilot', 'thread', id] })
      await refresh()
    },
  })

  function openEditor(thread: CopilotThreadSummary) {
    rename.reset()
    setConfirm(undefined)
    setEditing({ id: thread.id, title: thread.title })
  }

  function submitTitle(event: FormEvent) {
    event.preventDefault()
    if (editing?.title.trim()) rename.mutate({ id: editing.id, title: editing.title.trim() })
  }

  return <section className="desk-thread-history" aria-labelledby="desk-history-title">
    <h2 className="desk-nav-label" id="desk-history-title">Lịch sử trò chuyện</h2>
    <div className="desk-thread-scroll">
      {list.isLoading && <p className="desk-history-note" role="status">Đang tải lịch sử…</p>}
      {list.isError && <button className="desk-history-note desk-history-retry" type="button" onClick={() => void list.refetch()}>Tải lại lịch sử</button>}
      {list.data?.threads.length === 0 && <p className="desk-history-note">Chưa có cuộc trò chuyện.</p>}
      <ul>
        {list.data?.threads.map(thread => {
          const href = thread.linkedAuditId ? auditHref(thread.linkedAuditId) : '/forensic?threadId=' + encodeURIComponent(thread.id)
          const verdict = thread.linkedAuditId && thread.verdictLevel
          return <li key={thread.id} className="desk-history-item">
            {editing?.id === thread.id ? <form className="desk-history-editor" aria-label="Đổi tên cuộc trò chuyện" onSubmit={submitTitle}>
              <input value={editing.title} onChange={event => setEditing({ id: thread.id, title: event.target.value })}
                maxLength={120} required autoFocus aria-label="Tên cuộc trò chuyện" onKeyDown={event => {
                  if (event.key === 'Escape') { event.preventDefault(); setEditing(undefined) }
                }} />
              <button className="desk-icon-button" aria-label="Lưu tên" type="submit" disabled={rename.isPending || !editing.title.trim()}><Check size={15} /></button>
              <button className="desk-icon-button" aria-label="Hủy đổi tên" type="button" onClick={() => setEditing(undefined)}><X size={15} /></button>
              {rename.isError && <p role="alert">Chưa lưu được tên. Thử lại.</p>}
            </form> : <>
              <div className="desk-history-row">
                <Link href={href} onNavigate={onNavigate} title={thread.title}>
                  {thread.linkedAuditId ? <span className="desk-verdict-dot" data-verdict={verdict || undefined} aria-hidden="true" />
                    : <MessageSquare aria-hidden="true" size={14} />}
                  <span className="desk-history-title">{thread.title}</span>
                  {verdict && <span className="sr-only"> · {verdictLabels[verdict]}</span>}
                </Link>
                <div className="desk-history-actions">
                  <button className="desk-icon-button" type="button" aria-label={`Đổi tên: ${thread.title}`} onClick={() => openEditor(thread)}><Pencil size={14} /></button>
                  <button className="desk-icon-button" type="button" aria-label={`Xóa: ${thread.title}`} onClick={() => { remove.reset(); setConfirm(thread.id) }}><Trash2 size={14} /></button>
                </div>
              </div>
              {confirm === thread.id && <div className="desk-history-confirm">
                <p>Xóa cuộc trò chuyện này?</p>
                <button type="button" onClick={() => setConfirm(undefined)}>Giữ lại</button>
                <button type="button" disabled={remove.isPending} onClick={() => remove.mutate(thread.id)}>Xác nhận xóa</button>
                {remove.isError && <p role="alert">Chưa xóa được. Thử lại.</p>}
              </div>}
            </>}
          </li>
        })}
      </ul>
    </div>
  </section>
}
