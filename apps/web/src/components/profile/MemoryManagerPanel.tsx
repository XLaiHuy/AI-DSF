'use client'

import { UserMemoryListSchema, UserMemorySettingsSchema } from '@fincopilot/shared-types'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Button, Card } from '@/components/ui'
import { apiClient } from '@/lib/api-client'

const categories = { GOAL: 'Mục tiêu', CONSTRAINT: 'Giới hạn', PREFERENCE: 'Ưu tiên' }

export function MemoryManagerPanel({ userId, expanded = false }: { userId: string; expanded?: boolean }) {
  const [open, setOpen] = useState(expanded)
  const [confirmClear, setConfirmClear] = useState(false)
  const cache = useQueryClient()
  const queryKey = ['profile', 'memories', userId]
  const data = useQuery({ queryKey, enabled: open, retry: false,
    queryFn: ({ signal }) => apiClient.get('/profile/memories', { schema: UserMemoryListSchema, signal, cache: 'no-store' }) })
  const toggle = useMutation({ mutationFn: (enabled: boolean) => apiClient.put('/profile/memories/settings', { enabled }, { schema: UserMemorySettingsSchema }),
    onSuccess: ({ enabled }) => {
      cache.setQueryData(queryKey, (current: typeof data.data) => current ? { ...current, enabled } : current)
      void cache.invalidateQueries({ queryKey: ['portfolio', userId, 'alerts'] })
      cache.removeQueries({ queryKey: ['radar-spotlight', userId], exact: true })
    } })
  const remove = useMutation({ mutationFn: (id: string | null) => apiClient.delete(`/profile/memories${id ? `/${id}` : ''}`), onSuccess: () => {
    setConfirmClear(false)
    void cache.invalidateQueries({ queryKey: ['portfolio', userId, 'alerts'] })
    cache.removeQueries({ queryKey: ['radar-spotlight', userId], exact: true })
    return cache.invalidateQueries({ queryKey })
  } })
  const contents = <div className="space-y-3 pt-3 text-sm">
    {data.isFetching && <p role="status" className="text-muted-foreground">Đang tải trí nhớ…</p>}
    {data.isError && <Button type="button" variant="outline" size="sm" onClick={() => void data.refetch()}>Tải lại trí nhớ</Button>}
    {data.data && <>
      <label className="flex min-h-11 items-start gap-2">
        <input type="checkbox" className="mt-1 size-4 accent-primary" checked={data.data.enabled} disabled={toggle.isPending}
          onChange={event => toggle.mutate(event.target.checked)} />
        <span><span className="block font-semibold">Cho phép FinCopilot ghi nhớ</span><span className="text-muted-foreground">Lưu mục tiêu, giới hạn và ưu tiên đã nói trong cuộc trò chuyện.</span></span>
      </label>
      {data.data.items.length ? <ul className="divide-y divide-border rounded-lg border border-border">
        {data.data.items.map(item => <li key={item.id} className="flex items-start justify-between gap-2 p-3">
          <div className="min-w-0 break-words"><p className="text-xs font-semibold text-muted-foreground">{categories[item.category]}</p><p>{item.summaryText}</p></div>
          <Button type="button" variant="ghost" size="sm" aria-label={`Xóa nội dung ghi nhớ ${item.summaryText}`} disabled={remove.isPending}
            onClick={() => remove.mutate(item.id)}>Xóa</Button>
        </li>)}
      </ul> : <p className="text-muted-foreground">Chưa có nội dung được ghi nhớ.</p>}
      {!!data.data.items.length && (confirmClear ? <div className="flex flex-wrap items-center gap-2">
        <span>Xóa tất cả nội dung đã ghi nhớ?</span>
        <Button type="button" variant="ghost" size="sm" onClick={() => setConfirmClear(false)}>Giữ lại</Button>
        <Button type="button" variant="outline" size="sm" disabled={remove.isPending} onClick={() => remove.mutate(null)}>Xác nhận xóa</Button>
      </div> : <Button type="button" variant="outline" size="sm" onClick={() => setConfirmClear(true)}>Xóa tất cả trí nhớ</Button>)}
    </>}
    {(toggle.isError || remove.isError) && <p role="alert" className="text-verdict-danger">Chưa cập nhật được. Bạn có thể thử lại.</p>}
  </div>
  return <Card className="p-4">
    {expanded ? <><h2 className="font-semibold">Trí nhớ & Riêng tư</h2>{contents}</> : <details onToggle={event => setOpen(event.currentTarget.open)}>
      <summary className="cursor-pointer font-semibold">Trí nhớ & Riêng tư</summary>{contents}
    </details>}
  </Card>
}
