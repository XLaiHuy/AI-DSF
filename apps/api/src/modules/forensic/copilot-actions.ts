import { randomBytes } from 'node:crypto'
import { Injectable, NotFoundException } from '@nestjs/common'
import { CopilotActionCardSchema, type CopilotActionCard, type SessionContext } from '@fincopilot/shared-types'
import type { Prisma } from '@prisma/client'
import { ProfileAuthService } from '../profile-auth/profile-auth.service'
import { copilotProfileAmounts } from './copilot-input'
import { normalizeVietnamese } from './data/trusted-institutions'
import { inspectForensicInput } from './forensic-prompt-guard'
import { modalityGate } from './vn-colloquial-money'

export function proposeCopilotAction(raw: string): CopilotActionCard | undefined {
  const inspection = inspectForensicInput(raw)
  const gate = modalityGate(raw)
  if (!gate.canWrite || gate.isProspective || inspection.refuseDirect || inspection.hasIndirectInjection || inspection.strippedControlSpans) return
  if (!/\b(?:luu|cap nhat|ghi lai)\b.{0,60}\bho so\b/.test(normalizeVietnamese(raw))) return
  const profile = copilotProfileAmounts(raw)
  const values = Object.fromEntries(Object.entries(profile).filter(([, value]) => value != null))
  if (!Object.keys(values).length) return
  return CopilotActionCardSchema.parse({ kind: 'UPDATE_PROFILE', values, confirmationToken: randomBytes(32).toString('base64url') })
}

@Injectable()
export class CopilotActions {
  constructor(private readonly profiles: ProfileAuthService) {}

  async execute(tx: Prisma.TransactionClient, session: SessionContext, threadId: string, confirmationToken: string) {
    const message = await tx.copilotMessage.findFirst({ where: { threadId, role: 'assistant',
      actionCardJson: { path: ['confirmationToken'], equals: confirmationToken } }, select: { id: true, actionCardJson: true } })
    const action = CopilotActionCardSchema.safeParse(message?.actionCardJson)
    if (!message || !action.success) throw new NotFoundException()
    if (action.data.executedAt) return { executedAt: action.data.executedAt }
    await this.profiles.updateProfile(session, action.data.values, tx)
    const executedAt = new Date().toISOString()
    await tx.copilotMessage.update({ where: { id: message.id }, data: { actionCardJson: { ...action.data, executedAt } } })
    return { executedAt }
  }
}
