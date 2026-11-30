'use client'

import type { CopilotActionCard as Action } from '@fincopilot/shared-types'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import Link from 'next/link'
import { z } from 'zod'
import { Button } from '@/components/ui'
import { apiClient } from '@/lib/api-client'
import { formatVnd, profileQuery, requestError, sessionQuery } from '@/lib/workspace-data'

const labels: Record<keyof Extract<Action, { kind: 'UPDATE_PROFILE' }>['values'], string> = {
  monthlyIncomeVnd: 'Thu nhập thực nhận', monthlyExpenseVnd: 'Chi phí sinh hoạt',
  existingDebtPaymentVnd: 'Trả nợ mỗi tháng', liquidSavingsVnd: 'Quỹ dự phòng',
  otherMonthlyDebtVnd: 'Trả nợ khác ngoài Sổ vay',
}

function summary(action: Action): [string, string][] {
  if (action.kind === 'ADD_LOAN_ACCOUNT') {
    const loan = action.values
    return [
      ['Khoản vay', loan.label], ['Dư nợ còn lại', formatVnd(loan.remainingPrincipalVnd)],
      ['Lãi và thời hạn', `${loan.annualRatePct.replace('.', ',')}%/năm · ${loan.remainingTermMonths} tháng`],
    ]
  }
  if (action.kind === 'ADD_FINANCIAL_GOAL') {
    const goal = action.values
    return [['Mục tiêu', goal.title], ['Cần tích lũy', formatVnd(goal.targetAmountVnd)], ['Thời gian', `${goal.targetMonths} tháng`]]
  }
  return (Object.keys(action.values) as (keyof typeof labels)[]).map(key => [labels[key], formatVnd(action.values[key])])
}

const actionCopy = {
  UPDATE_PROFILE: { title: 'Cập nhật hồ sơ thu chi', button: 'Lưu vào hồ sơ', done: 'Đã cập nhật hồ sơ.' },
  ADD_LOAN_ACCOUNT: { title: 'Thêm khoản vay đang trả', button: 'Lưu vào Sổ vay', done: 'Đã lưu vào Sổ vay.' },
  ADD_FINANCIAL_GOAL: { title: 'Thêm mục tiêu tích lũy', button: 'Lưu vào Sổ Mục tiêu', done: 'Đã lưu mục tiêu.' },
}

export function CopilotActionCard({ action, threadId }: { action: Action; threadId: string }) {
  const cache = useQueryClient()
  const session = useQuery(sessionQuery)
  const copy = actionCopy[action.kind]
  const save = useMutation({
    mutationFn: () => apiClient.post('/forensic/actions/execute', { threadId, confirmationToken: action.confirmationToken }, {
      schema: z.strictObject({ executedAt: z.iso.datetime() }),
    }),
    onSuccess: () => {
      void cache.invalidateQueries({ queryKey: profileQuery.queryKey })
      void cache.invalidateQueries({ queryKey: ['portfolio'] })
      void cache.invalidateQueries({ queryKey: ['copilot', 'thread', threadId] })
    },
  })
  const done = action.executedAt || save.isSuccess
  return <section className="space-y-2 rounded-lg border border-border bg-background p-3 text-sm">
    <h3 className="font-semibold">{copy.title}</h3>
    <dl className="grid gap-1">
      {summary(action).map(([label, value]) => <div key={label} className="flex flex-wrap justify-between gap-x-3">
        <dt className="text-muted-foreground">{label}</dt><dd>{value}</dd>
      </div>)}
    </dl>
    {done ? <p role="status" className="font-medium text-verdict-safe">{copy.done}</p>
      : action.kind !== 'UPDATE_PROFILE' && session.data?.kind === 'guest'
        ? <Link href="/profile" className="font-medium text-primary underline">Đăng nhập để lưu</Link>
      : <Button type="button" size="sm" disabled={save.isPending} onClick={() => save.mutate()}>
        {save.isPending ? 'Đang lưu…' : copy.button}
      </Button>}
    {save.isError && <p role="alert" className="text-verdict-danger">{requestError(save.error, 'Chưa lưu được. Bạn có thể thử lại.')}</p>}
  </section>
}
