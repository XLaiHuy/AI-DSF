'use client'

import { financialProfileDraftTotals } from '@fincopilot/financial-math'
import {
  FinancialHealthRequestSchema, ProfileCoachResponseSchema, ProfileNaturalRequestSchema, ProfileNaturalResponseSchema,
  type FinancialHealth, type FinancialProfileDto, type ProfileCoachResponse,
} from '@fincopilot/shared-types'
import { useQueryClient } from '@tanstack/react-query'
import { Save } from 'lucide-react'
import { useState, type FormEvent, type ReactNode } from 'react'
import { FinCopilotSignatureMark } from '@/components/brand/FinCopilotSignatureMark'
import { Button, Card, Label, TermInfo } from '@/components/ui'
import { apiClient } from '@/lib/api-client'
import { formatVnd, profileQuery, profileResponseSchema, requestError } from '@/lib/workspace-data'
import { FinancialHealthPanel } from './FinancialHealthPanel'
import { MoneyInput } from '@/components/ui/money-input'

const fields = [
  ['monthlyIncomeVnd', 'Thu nhập hằng tháng (thực nhận)'],
  ['monthlyExpenseVnd', 'Chi phí sinh hoạt hằng tháng'],
  ['existingDebtPaymentVnd', 'Trả nợ hằng tháng'],
  ['liquidSavingsVnd', 'Khoản tiết kiệm / dự phòng hiện có'],
] as const
const riskOptions = {
  CONSERVATIVE: 'Ưu tiên giữ tiền an toàn',
  BALANCED: 'Cân bằng an toàn & sinh lời',
  GROWTH: 'Chấp nhận biến động để tăng trưởng',
}
const goals = { BORROW_SAFE: 'Vay an toàn', OPTIMIZE_DEBT: 'Tối ưu nợ', SAVE_INVEST: 'Tích lũy và đầu tư' }

function initialAmounts(profile: FinancialProfileDto | null) {
  return {
    monthlyIncomeVnd: profile?.monthlyIncomeVnd ?? '',
    monthlyExpenseVnd: profile?.monthlyExpenseVnd ?? '',
    existingDebtPaymentVnd: profile?.trackedLoanCount ? profile.otherMonthlyDebtVnd ?? '0' : profile?.existingDebtPaymentVnd ?? '',
    liquidSavingsVnd: profile?.liquidSavingsVnd ?? '',
  }
}

const selectStyle = 'h-11 w-full rounded-lg border border-input bg-card px-3 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring'

export function FinancialProfileForm({
  initial, initialHealth, saved, setSaved, editOpen, openEditor, children,
}: {
  initial: FinancialProfileDto | null
  initialHealth: FinancialHealth | null
  saved: boolean
  setSaved: (saved: boolean) => void
  editOpen: boolean
  openEditor: () => void
  children: ReactNode
}) {
  const queryClient = useQueryClient()
  const [amounts, setAmounts] = useState(() => initialAmounts(initial))
  const [risk, setRisk] = useState(initial?.riskAppetite ?? 'BALANCED')
  const [goal, setGoal] = useState(initial?.primaryGoal ?? 'BORROW_SAFE')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [naturalText, setNaturalText] = useState('')
  const [naturalStatus, setNaturalStatus] = useState('')
  const [naturalError, setNaturalError] = useState('')
  const [parsing, setParsing] = useState(false)
  const [coaching, setCoaching] = useState(false)
  const [coachError, setCoachError] = useState('')
  const [health, setHealth] = useState(initialHealth)
  const [coach, setCoach] = useState<ProfileCoachResponse | null>(null)
  const [coachRevision, setCoachRevision] = useState(0)
  const busy = saving || parsing || coaching

  const tracksLoans = Boolean(initial?.trackedLoanCount)
  const { debtVnd: debt, disposableVnd: disposable, dtiPct } = financialProfileDraftTotals({
    incomeVnd: amounts.monthlyIncomeVnd, expenseVnd: amounts.monthlyExpenseVnd, debtVnd: amounts.existingDebtPaymentVnd,
    trackedDebtVnd: tracksLoans ? initial?.trackedLoanPaymentVnd ?? '0' : undefined,
  })
  const draftDti = dtiPct == null ? '—' : dtiPct.replace('.', ',') + '%'
  function parseDraftAmounts(forCoach = false) {
    return FinancialHealthRequestSchema.safeParse({
      monthlyIncomeVnd: amounts.monthlyIncomeVnd.replace(',', '.') || null,
      monthlyExpenseVnd: amounts.monthlyExpenseVnd.replace(',', '.') || null,
      existingDebtPaymentVnd: forCoach && tracksLoans && debt !== null ? debt : amounts.existingDebtPaymentVnd.replace(',', '.') || null,
      liquidSavingsVnd: amounts.liquidSavingsVnd.replace(',', '.') || null,
    })
  }

  function changeAmounts(next: typeof amounts) {
    setAmounts(next)
    setHealth(null)
    setCoach(null)
    setSaved(false)
  }

  async function autoFill(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    setNaturalError('')
    setNaturalStatus('')
    const input = ProfileNaturalRequestSchema.safeParse({ text: naturalText })
    if (!input.success) {
      setNaturalError('Nhập mô tả có số tiền, tối đa 1.000 ký tự.')
      return
    }
    setParsing(true)
    try {
      const { values } = await apiClient.post('/profile/parse-natural', input.data, { schema: ProfileNaturalResponseSchema })
      const next = { ...amounts }
      for (const [key] of fields) {
        if (values[key] !== null && !(tracksLoans && key === 'existingDebtPaymentVnd')) next[key] = values[key]
      }
      if (fields.every(([key]) => values[key] === null || (tracksLoans && key === 'existingDebtPaymentVnd'))) {
        setNaturalError('Chưa nhận ra số tiền. Thử ghi rõ từng khoản hoặc chọn Chỉnh sửa thông số.')
        return
      }
      changeAmounts(next)
      openEditor()
      setNaturalStatus('Đã điền vào các ô. Kiểm tra lại số tiền trước khi lưu.')
    } catch (cause) {
      setNaturalError(requestError(cause, 'Chưa điền tự động được. Bạn có thể thử lại hoặc nhập thủ công.'))
    } finally {
      setParsing(false)
    }
  }

  async function requestCoach() {
    if (busy) return
    setCoachError('')
    const parsed = parseDraftAmounts(true)
    if (!parsed.success) {
      setCoachError('Kiểm tra số tiền trong các ô trước khi xem gợi ý.')
      return
    }
    setCoach(null)
    setCoaching(true)
    try {
      const result = await apiClient.post('/profile/coach', { ...parsed.data, riskAppetite: risk, primaryGoal: goal }, { schema: ProfileCoachResponseSchema })
      setHealth(result.health)
      setCoach(result)
      setCoachRevision((revision) => revision + 1)
    } catch (cause) {
      setCoachError(requestError(cause, 'Chưa tải được gợi ý. Vui lòng thử lại.'))
    } finally {
      setCoaching(false)
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    setSaved(false)
    setError('')
    const parsed = parseDraftAmounts()
    if (!parsed.success) {
      setError('Nhập số tiền từ 0 trở lên, tối đa 16 chữ số nguyên và 2 chữ số thập phân.')
      return
    }

    setSaving(true)
    try {
      await queryClient.cancelQueries({ queryKey: profileQuery.queryKey })
      const { existingDebtPaymentVnd, ...values } = parsed.data
      const debtChanged = amounts.existingDebtPaymentVnd !== initialAmounts(initial).existingDebtPaymentVnd
      const debts = !debtChanged ? {} : tracksLoans ? { otherMonthlyDebtVnd: existingDebtPaymentVnd } : { existingDebtPaymentVnd }
      const result = await apiClient.put('/profile', { ...values, ...debts, riskAppetite: risk, primaryGoal: goal }, { schema: profileResponseSchema })
      setAmounts(initialAmounts(result.profile))
      setHealth(result.health ?? null)
      queryClient.setQueryData(profileQuery.queryKey, result)
      if (initial?.userId) void queryClient.invalidateQueries({ queryKey: ['portfolio', initial.userId] })
      if (result.profile?.userId) void queryClient.invalidateQueries({ queryKey: ['radar-spotlight', result.profile.userId] })
      setSaved(true)
    } catch (cause) {
      setError(requestError(cause, 'Chưa lưu được hồ sơ. Vui lòng thử lại.'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-4">
    <div id="profile-number-editor" hidden={!editOpen} tabIndex={-1} aria-labelledby={editOpen ? 'financial-details-heading' : undefined}>
    {editOpen && <Card className="space-y-4 rounded-[14px] p-4 sm:p-5">
      <section aria-labelledby="financial-details-heading" className="space-y-5">
        <div className="space-y-1">
          <h2 id="financial-details-heading" className="text-lg font-semibold tracking-tight">Thu nhập và chi phí</h2>
          <p className="text-sm leading-relaxed text-muted-foreground">Thông tin này giúp ước tính sức trả nợ và cá nhân hóa Bảng tin &amp; Thị trường.</p>
        </div>
        <form onSubmit={save} aria-labelledby="financial-details-heading" className="space-y-5">
          <fieldset disabled={busy} className="grid gap-4 sm:grid-cols-2">
            {fields.map(([key, title]) => (
              <div key={key} className="grid min-w-0 gap-2">
                <Label htmlFor={key}>{tracksLoans && key === 'existingDebtPaymentVnd' ? 'Trả nợ ngoài Sổ vay mỗi tháng' : title} (VNĐ)</Label>
                <MoneyInput id={key} name={key} className="font-numeric h-11" value={amounts[key]}
                  onAmountChange={(value) => changeAmounts({ ...amounts, [key]: value })} />
              </div>
            ))}
            {tracksLoans && <p className="text-xs text-muted-foreground sm:col-span-2">Sổ vay tự cộng {formatVnd(initial?.trackedLoanPaymentVnd)} vào nghĩa vụ mỗi tháng.</p>}
            <div className="grid gap-2">
              <Label htmlFor="risk-appetite">Mức ưu tiên an toàn tài chính</Label>
              <select id="risk-appetite" value={risk} className={selectStyle} onChange={(event) => {
                setRisk(event.target.value as typeof risk)
                setCoach(null)
                setSaved(false)
              }}>
                {Object.entries(riskOptions).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="primary-goal">Mục tiêu chính</Label>
              <select id="primary-goal" value={goal} className={selectStyle} onChange={(event) => {
                setGoal(event.target.value as typeof goal)
                setCoach(null)
                setSaved(false)
              }}>
                {Object.entries(goals).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </div>
          </fieldset>

          <div className="rounded-lg bg-muted p-4">
            <dl className="grid gap-3 sm:grid-cols-2">
              <div>
                <dt className="text-sm text-muted-foreground">Dòng tiền còn lại hằng tháng</dt>
                <dd className="font-numeric mt-0.5 text-lg font-semibold break-words">{formatVnd(disposable)}</dd>
              </div>
              {!health && (
                <div>
                  <dt className="text-sm text-muted-foreground">Trả nợ / thu nhập thực nhận (DTI) <TermInfo term="DTI" /></dt>
                  <dd className="font-numeric mt-0.5 text-lg font-semibold break-words">{draftDti}</dd>
                </div>
              )}
            </dl>
            {disposable === null && (
              <p className="mt-2 text-xs leading-relaxed text-muted-foreground">Nhập đủ thu nhập, chi phí và khoản trả nợ. Nhập 0 khi không có chi phí hoặc khoản nợ.</p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" className="min-h-11" disabled={busy}>
              <Save size={16} aria-hidden="true" /> {saving ? 'Đang lưu…' : 'Lưu hồ sơ tài chính'}
            </Button>
          </div>
          <p role="alert" className={error ? 'text-sm text-destructive' : 'sr-only'}>{error}</p>
        </form>
      </section>
      <FinancialHealthPanel health={health} coach={coach} coachRevision={coachRevision} goalLabel={goals[goal]} riskLabel={riskOptions[risk]}
        busy={busy} coaching={coaching} onCoach={() => void requestCoach()} />
      <p role="alert" className={coachError ? 'text-sm text-destructive' : 'sr-only'}>{coachError}</p>
    </Card>}
    </div>
    {saved && <p role="status" className="text-sm text-primary">Đã lưu hồ sơ tài chính.</p>}
    {children}
    <Card className="rounded-[14px] p-4 sm:p-5">
      <form onSubmit={autoFill} aria-labelledby="profile-autofill-heading" className="grid gap-3">
        <div className="flex items-center gap-2.5">
          <FinCopilotSignatureMark variant="crest" thinking={parsing} className="size-7" />
          <div className="min-w-0 space-y-1">
            <h2 id="profile-autofill-heading" className="text-lg font-semibold tracking-tight">Cập nhật hồ sơ bằng một câu</h2>
            <p id="profile-natural-help" className="text-xs leading-relaxed text-muted-foreground">
              Mô tả thu nhập và chi phí. Bạn có thể kiểm tra và điều chỉnh các số tiền trước khi lưu.
            </p>
          </div>
        </div>
        <textarea id="profile-natural" value={naturalText} onChange={(event) => setNaturalText(event.target.value)}
          aria-labelledby="profile-autofill-heading" aria-describedby="profile-natural-help" required disabled={busy} rows={2} maxLength={1000}
          placeholder="Ví dụ «Lương 18 triệu, sinh hoạt 8 triệu, trả góp 2 triệu…»"
          className="min-h-20 w-full rounded-[10px] border border-input bg-muted px-3 py-2.5 text-base placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring" />
        <Button type="submit" className="min-h-11 justify-self-start" disabled={busy}>
          {parsing ? 'Đang đọc…' : 'Tự điền vào hồ sơ'}
        </Button>
        <p role="status" className={naturalStatus ? 'text-sm text-primary' : 'sr-only'}>{naturalStatus}</p>
        <p role="alert" className={naturalError ? 'text-sm text-destructive' : 'sr-only'}>{naturalError}</p>
      </form>
    </Card>
    </div>
  )
}
