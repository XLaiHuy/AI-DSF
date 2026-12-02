import { describe, expect, it, vi } from 'vitest'
import type { Prisma } from '@prisma/client'
import type { ProfileAuthService } from '../profile-auth/profile-auth.service'
import { CopilotActions } from './copilot-actions'

const session = { kind: 'user', userId: 'bc5c1054-a0c6-421d-bb2c-3c69f2bf4e5a' } as const
const token = 'a'.repeat(43)

describe('Copilot profile debt confirmation', () => {
  it('routes a legacy debt edit to other debt when some installments are already tracked', async () => {
    const updateProfile = vi.fn()
    const message = { id: 'message', actionCardJson: {
      kind: 'UPDATE_PROFILE', values: { existingDebtPaymentVnd: '3200000' }, confirmationToken: token,
    } }
    const tx = { $queryRaw: vi.fn(), copilotMessage: { findFirst: vi.fn().mockResolvedValue(message), update: vi.fn() },
      userLoanAccount: { count: vi.fn().mockResolvedValue(1) } }
    const actions = new CopilotActions({ updateProfile } as unknown as ProfileAuthService)
    await actions.execute(tx as unknown as Prisma.TransactionClient, session, 'thread', token)
    expect(updateProfile).toHaveBeenCalledWith(session, { otherMonthlyDebtVnd: '3200000' }, tx)
  })
})
