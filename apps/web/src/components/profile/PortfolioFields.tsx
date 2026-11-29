'use client'

import { useState } from 'react'
import { Button } from '@/components/ui'
import { MoneyInput, stripSpacedAmount } from '@/components/ui/money-input'

export const portfolioFieldStyle = 'min-h-11 w-full min-w-0 rounded-lg border border-input bg-card px-3 text-base focus-visible:outline-2 focus-visible:outline-ring'
export const portfolioLabelStyle = 'grid min-w-0 content-start gap-1 text-sm font-medium'

export function PortfolioMoneyField({ label, name, value = '', required = false }: {
  label: string; name: string; value?: string; required?: boolean
}) {
  const [amount, setAmount] = useState(value)
  return <label className={portfolioLabelStyle}>{label}
    <MoneyInput name={name} value={amount} onAmountChange={setAmount} required={required} />
  </label>
}

export function formText(fields: FormData, name: string) {
  return String(fields.get(name) ?? '').trim()
}

export function formMoney(fields: FormData, name: string) {
  return stripSpacedAmount(formText(fields, name))
}

export function formMonths(fields: FormData, name: string) {
  const value = formText(fields, name)
  return value === '' ? undefined : Number(value)
}

export function PortfolioItemActions({ label, busy, edit, remove }: {
  label: string; busy: boolean; edit: () => void; remove: () => void
}) {
  const [confirm, setConfirm] = useState(false)
  return <div className="flex flex-wrap items-center gap-2">
    {confirm ? <>
      <span className="text-sm">Xóa mục này?</span>
      <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => setConfirm(false)}>Giữ lại</Button>
      <Button type="button" size="sm" variant="destructive" disabled={busy} onClick={remove}>Xác nhận xóa</Button>
    </> : <>
      <Button type="button" size="sm" variant="outline" aria-label={`Sửa ${label}`} disabled={busy} onClick={edit}>Sửa</Button>
      <Button type="button" size="sm" variant="ghost" aria-label={`Xóa ${label}`} disabled={busy} onClick={() => setConfirm(true)}>Xóa</Button>
    </>}
  </div>
}
