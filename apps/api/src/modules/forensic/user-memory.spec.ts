import { expect, it, vi } from 'vitest'
import type { PrismaService } from '../../common/prisma.service'
import type { AiGatewayService } from '../ai-gateway/ai-gateway.service'
import { UserMemoryService } from './user-memory.service'

it.each(['all memories', 'a selected memory'])('does not recreate a preference after the user deletes %s during embedding', async which => {
  const userId = '70eb7b37-ada7-4edf-87f0-2a70f06153b5'
  const session = { kind: 'user', userId } as const
  let revision = 0
  let startEmbedding!: () => void
  let finishEmbedding!: () => void
  const started = new Promise<void>(resolve => { startEmbedding = resolve })
  const waiting = new Promise<void>(resolve => { finishEmbedding = resolve })
  const preference = { id: 'e4a90c7b-c048-4e9b-9df3-03c2a3fc8e19', summaryText: 'Ưu tiên lãi cố định' }
  const userMemory = {
    deleteMany: vi.fn().mockResolvedValue({ count: 1 }), findMany: vi.fn().mockResolvedValue([]), upsert: vi.fn(),
  }
  const db = {
    $transaction: async (work: (tx: unknown) => unknown) => work(db),
    $executeRaw: vi.fn(),
    user: { findUnique: async () => ({ copilotMemoryRevision: revision }), update: async () => { revision += 1 } },
    userMemory, financialProfile: { findUnique: vi.fn().mockResolvedValue({ memoryEnabled: true }) },
  }
  const ai = { embedTextWithModel: async () => {
    startEmbedding()
    await waiting
    return null
  } }
  const service = new UserMemoryService(db as unknown as PrismaService, ai as unknown as AiGatewayService)
  const beforeDeletion = service.remember(session, userId, preference.summaryText)
  await started
  await service.remove(session, which === 'a selected memory' ? preference.id : undefined)
  finishEmbedding()
  await beforeDeletion
  expect(userMemory.upsert).not.toHaveBeenCalled()
})
