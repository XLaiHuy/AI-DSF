import { randomBytes } from 'node:crypto'
import { Injectable, NotFoundException, Optional, ServiceUnavailableException } from '@nestjs/common'
import { CopilotActionCardSchema, loanUseCaseCategory, type CopilotActionCard, type SessionContext } from '@fincopilot/shared-types'
import type { Prisma } from '@prisma/client'
import { catalogInstitutions } from '../../common/catalog-institutions'
import { lockLoans, PortfolioService } from '../profile-auth/portfolio.service'
import { ProfileAuthService } from '../profile-auth/profile-auth.service'
import { copilotAmounts, copilotBankCodes, copilotGoalAmounts, copilotLoanGoal, copilotLoanUseCase,
  copilotProfileAmounts, copilotRefinanceRates, copilotTerm } from './copilot-input'
import { normalizeVietnamese } from './data/trusted-institutions'
import { inspectForensicInput } from './forensic-prompt-guard'
import { modalityGate, splitModalityClauses } from './vn-colloquial-money'

export function proposeCopilotAction(raw: string): CopilotActionCard | undefined {
  const inspection = inspectForensicInput(raw)
  const gate = modalityGate(raw)
  if (!gate.canWrite || inspection.refuseDirect || inspection.hasIndirectInjection || inspection.strippedControlSpans) return
  const actionText = splitModalityClauses(raw).filter(clause => !modalityGate(clause).isNegated).join(', ')
  const plain = normalizeVietnamese(actionText)
  const token = () => ({ confirmationToken: randomBytes(32).toString('base64url') })
  if (/\b(?:luu|ghi lai|them|ghi vao)\b.{0,60}\b(?:so vay|khoan vay|khoan no)\b/.test(plain)) {
    if (!gate.canRecordExistingDebt) return
    const { amount, term } = copilotAmounts(actionText.replace(/(?:^|(?<=\s))đang\s+nợ(?=\s)/giu, 'dư nợ còn lại'), 'REFINANCE', {})
    const { rate, exitFee } = copilotRefinanceRates(actionText)
    const purpose = copilotLoanUseCase(actionText)
    const { includeBanks } = copilotBankCodes(actionText)
    const bank = includeBanks.length === 1 ? catalogInstitutions.find(item => item.code === includeBanks[0]) : undefined
    return CopilotActionCardSchema.safeParse({
      kind: 'ADD_LOAN_ACCOUNT', ...token(), values: {
        label: copilotLoanGoal(actionText) ?? 'Khoản vay đang trả', institutionName: bank?.name,
        loanCategory: purpose ? loanUseCaseCategory[purpose] : /\bthe chap\b/.test(plain) ? 'SECURED_LOAN' : 'UNSECURED_LOAN',
        remainingPrincipalVnd: amount, remainingTermMonths: term, annualRatePct: rate, rateType: 'FIXED',
        calcMethod: /\blai phang\b/.test(plain) ? 'FLAT_RATE' : /\bgoc (?:tra )?deu\b/.test(plain) ? 'DECLINING_PRINCIPAL' : 'REDUCING_BALANCE',
        interestBasis: 'MONTHLY_12', earlySettlementFeePct: exitFee,
      },
    }).data
  }
  if (/\b(?:luu|ghi lai|them|ghi vao)\b.{0,60}\b(?:muc tieu|so muc tieu)\b/.test(plain)) {
    const { target, initial, ambiguous } = copilotGoalAmounts(actionText)
    if (!target || ambiguous) return
    const purpose = copilotLoanUseCase(actionText)
    const goalType = purpose === 'HOME_MORTGAGE' ? 'HOME' : purpose === 'AUTO_LOAN' ? 'AUTO'
      : purpose === 'HOME_RENOVATION' ? 'HOME_RENOVATION' : purpose === 'BUSINESS_WORKING_CAPITAL' ? 'BUSINESS'
        : purpose === 'EDUCATION_STUDY' ? 'EDUCATION' : /\bquy du phong\b/.test(plain) ? 'EMERGENCY' : 'CUSTOM'
    const goalTitles = { HOME: 'Mua nhà', AUTO: 'Mua xe', HOME_RENOVATION: 'Sửa nhà', BUSINESS: 'Vốn kinh doanh',
      EDUCATION: 'Chi phí học tập', EMERGENCY: 'Quỹ dự phòng', CUSTOM: 'Mục tiêu tích lũy' }
    return CopilotActionCardSchema.safeParse({ kind: 'ADD_FINANCIAL_GOAL', ...token(), values: {
      title: goalTitles[goalType], goalType, targetAmountVnd: target, currentSavedVnd: initial, targetMonths: copilotTerm(actionText),
    } }).data
  }
  if (gate.isProspective || !/\b(?:luu|cap nhat|ghi lai)\b.{0,60}\bho so\b/.test(plain)) return
  const profile = copilotProfileAmounts(actionText)
  const values = Object.fromEntries(Object.entries(profile).filter(([, value]) => value != null))
  if (!Object.keys(values).length) return
  return CopilotActionCardSchema.parse({ kind: 'UPDATE_PROFILE', values, ...token() })
}

@Injectable()
export class CopilotActions {
  constructor(private readonly profiles: ProfileAuthService, @Optional() private readonly portfolio?: PortfolioService) {}

  async propose(tx: Prisma.TransactionClient, session: SessionContext, raw: string) {
    const action = proposeCopilotAction(raw)
    return action?.kind === 'UPDATE_PROFILE' ? { ...action, values: await this.profileValues(tx, session, action.values) } : action
  }

  private async profileValues(tx: Prisma.TransactionClient, session: SessionContext,
    { existingDebtPaymentVnd, otherMonthlyDebtVnd, ...values }: Extract<CopilotActionCard, { kind: 'UPDATE_PROFILE' }>['values'],
    confirming = false) {
    const debt = otherMonthlyDebtVnd !== undefined ? otherMonthlyDebtVnd : existingDebtPaymentVnd
    if (debt === undefined) return values
    if (session.kind === 'user') {
      if (confirming) await lockLoans(tx, session.userId)
      if (await tx.userLoanAccount.count({ where: { userId: session.userId } })) return { ...values, otherMonthlyDebtVnd: debt }
    }
    return { ...values, existingDebtPaymentVnd: debt }
  }

  async execute(tx: Prisma.TransactionClient, session: SessionContext, threadId: string, confirmationToken: string) {
    const message = await tx.copilotMessage.findFirst({ where: { threadId, role: 'assistant',
      actionCardJson: { path: ['confirmationToken'], equals: confirmationToken } }, select: { id: true, actionCardJson: true } })
    const action = CopilotActionCardSchema.safeParse(message?.actionCardJson)
    if (!message || !action.success) throw new NotFoundException()
    if (action.data.executedAt) return { executedAt: action.data.executedAt }
    if (action.data.kind === 'UPDATE_PROFILE') {
      await this.profiles.updateProfile(session, await this.profileValues(tx, session, action.data.values, true), tx)
    }
    else {
      if (!this.portfolio) throw new ServiceUnavailableException()
      if (action.data.kind === 'ADD_LOAN_ACCOUNT') await this.portfolio.createLoan(session, action.data.values, tx)
      else await this.portfolio.createGoal(session, action.data.values, tx)
    }
    const executedAt = new Date().toISOString()
    await tx.copilotMessage.update({ where: { id: message.id }, data: { actionCardJson: { ...action.data, executedAt } } })
    return { executedAt }
  }
}
