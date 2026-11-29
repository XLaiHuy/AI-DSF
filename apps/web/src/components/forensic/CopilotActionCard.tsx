'use client'

import type { CopilotActionCard as Action } from '@fincopilot/shared-types'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { z } from 'zod'
import { Button } from '@/components/ui'
import { apiClient } from '@/lib/api-client'
import { formatVnd, profileQuery } from '@/lib/workspace-data'

const labels: Record<keyof Action['values'], string> = {
  monthlyIncomeVnd: 'Thu nhập thực nhận', monthlyExpenseVnd: 'Chi phí sinh hoạt',
  existingDebtPaymentVnd: 'Trả nợ mỗi tháng', liquidSavingsVnd: 'Quỹ dự phòng',
}

export function CopilotActionCard({ action, threadId }: { action: Action; threadId: string }) {
  const cache = useQueryClient()
  const save = useMutation({
    mutationFn: () => apiClient.post('/forensic/actions/execute', { threadId, confirmationToken: action.confirmationToken }, {
      schema: z.strictObject({ executedAt: z.iso.datetime() }),
    }),
    onSuccess: () => {
      void cache.invalidateQueries({ queryKey: profileQuery.queryKey })
      void cache.invalidateQueries({ queryKey: ['copilot', 'thread', threadId] })
    },
  })
  const done = action.executedAt || save.isSuccess
  return <section className="space-y-2 rounded-lg border border-border bg-background p-3 text-sm">
    <h3 className="font-semibold">Cập nhật hồ sơ thu chi</h3>
    <dl className="grid gap-1">
      {Object.entries(action.values).map(([key, value]) => <div key={key} className="flex flex-wrap justify-between gap-x-3">
        <dt className="text-muted-foreground">{labels[key as keyof Action['values']]}</dt><dd>{formatVnd(value)}</dd>
      </div>)}
    </dl>
    {done ? <p role="status" className="font-medium text-verdict-safe">Đã cập nhật hồ sơ.</p>
      : <Button type="button" size="sm" disabled={save.isPending} onClick={() => save.mutate()}>
        {save.isPending ? 'Đang lưu…' : 'Lưu vào hồ sơ'}
      </Button>}
    {save.isError && <p role="alert" className="text-verdict-danger">Chưa lưu được. Bạn có thể thử lại.</p>}
  </section>
}
