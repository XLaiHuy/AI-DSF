import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import type { FastifyReply } from 'fastify'
import type { PrismaService } from '../../common/prisma.service'
import type { CopilotActions } from './copilot-actions'
import { streamCopilotThread } from './copilot-thread.controller'
import { CopilotThreadService } from './copilot-thread.service'
import type { ForensicService } from './forensic.service'
import type { UserMemoryService } from './user-memory.service'

const session = { kind: 'guest', guestSessionId: 'bb10c2e5-6bf3-4543-9570-f496bf1754d1' } as const
const id = 'e4cf669f-cf14-40bd-a65d-6fea4d0e2de2'

function fixture() {
  const thread = { id, title: 'Cuộc trò chuyện mới', linkedAuditId: null, lastMessageAt: new Date(), rollingSummary: null,
    guestSessionId: session.guestSessionId, userId: null }
  let locked = false
  const prisma = {
    copilotThread: { findFirst: vi.fn().mockResolvedValue(thread), findUnique: vi.fn().mockResolvedValue(thread), update: vi.fn() },
    copilotMessage: { findMany: vi.fn().mockResolvedValue([]), createMany: vi.fn() },
    $queryRaw: vi.fn().mockResolvedValue([{ id }]),
    $transaction: vi.fn(async (run: (client: unknown) => unknown) => {
      locked = true
      try { return await run(prisma) } finally { locked = false }
    }),
  }
  const screenAudit = vi.fn(async () => {
    expect(locked).toBe(false)
    return { type: 'guidance', intent: 'ACK_SMALLTALK', message: 'Chào bạn.' }
  })
  const memory = { retrieve: vi.fn().mockResolvedValue([]), remember: vi.fn().mockResolvedValue(undefined) }
  const service = new CopilotThreadService(prisma as unknown as PrismaService, { screenAudit } as unknown as ForensicService,
    memory as unknown as UserMemoryService, { propose: vi.fn().mockResolvedValue(undefined) } as unknown as CopilotActions)
  return { prisma, service, memory, screenAudit }
}

describe('Copilot thread persistence and transport', () => {
  it('runs the reply outside the transaction and persists a pair in one transaction', async () => {
    const { prisma, service } = fixture()
    await expect(service.chat(session, id, { question: 'Chào bạn' })).resolves.toMatchObject({ answer: 'Chào bạn.' })
    expect(prisma.$transaction).toHaveBeenCalledOnce()
    expect(prisma.copilotMessage.createMany).toHaveBeenCalledWith({ data: [
      expect.objectContaining({ role: 'user' }), expect.objectContaining({ role: 'assistant' }),
    ] })
  })

  it('rejects a conversation owned by another session before retrieving memory or screening', async () => {
    const { prisma, service, memory, screenAudit } = fixture()
    prisma.copilotThread.findUnique.mockResolvedValue({ userId: 'different-owner', guestSessionId: null })
    await expect(service.contextForScreen(session, id, 'Tôi muốn vay mua nhà')).rejects.toMatchObject({ status: 404 })
    expect(memory.retrieve).not.toHaveBeenCalled()
    expect(screenAudit).not.toHaveBeenCalled()
  })

  it('does not strand an audit thread when a guest signs in between the owner read and thread write', async () => {
    const { prisma, service } = fixture()
    const newOwner = { kind: 'user', userId: 'cebfb858-ee46-4315-88b1-a89e03d944a9' } as const
    let owner: string | null = null
    let linked: { id: string; userId: string | null; guestSessionId: string | null } | null = null
    const auditStore = { findFirst: vi.fn(async ({ where: { userId } }) => {
      if (userId !== owner) return null
      // The first guest ownership lookup happened just before sign-in committed.
      if (owner === null) owner = newOwner.userId
      return { id }
    }) }
    Object.assign(prisma, { forensicAudit: auditStore })
    Object.assign(prisma.copilotThread, {
      upsert: vi.fn(async ({ create }) => linked ??= { id, userId: create.userId ?? null, guestSessionId: create.guestSessionId ?? null }),
      create: vi.fn(async ({ data }) => linked = { id, userId: data.userId ?? null, guestSessionId: data.guestSessionId ?? null }),
    })
    prisma.$queryRaw.mockImplementation(async (_query, _auditId, userId) => {
      owner = newOwner.userId
      return owner === userId ? [{ id }] : []
    })
    prisma.copilotThread.findUnique.mockImplementation(async () => linked)
    prisma.copilotThread.findFirst.mockImplementation(async ({ where: { userId } }) => linked?.userId === userId ? linked : null)

    await service.linkAudit(session, id).catch(() => null)
    await expect(service.linkAudit(newOwner, id)).resolves.toMatchObject({ userId: newOwner.userId })
  })

  it('aborts model work when the SSE response closes', async () => {
    const raw = new EventEmitter()
    const reply = { raw, header: vi.fn().mockReturnThis(), send: vi.fn() }
    let signal: AbortSignal | undefined
    const chat = vi.fn(async (_session, _id, _input, _emit, provided?: AbortSignal) => { signal = provided })
    streamCopilotThread({ chat } as unknown as CopilotThreadService, session, id, { question: 'Chào bạn' }, reply as unknown as FastifyReply)
    raw.emit('close')
    expect(signal?.aborted).toBe(true)
  })

  it('saves memory before sending the terminal event that closes a normal reader', async () => {
    const { service, memory } = fixture()
    const controller = new AbortController()
    let resumeMemory!: () => void
    const pending = new Promise<void>(resolve => { resumeMemory = resolve })
    let remembered = false
    memory.remember.mockImplementation(async () => {
      await pending
      remembered = !controller.signal.aborted
    })
    const turn = service.chat({ kind: 'user', userId: id }, id, { question: 'Tôi ưu tiên lãi cố định khi vay mua nhà' },
      event => { if ('done' in event) controller.abort() }, controller.signal)
    await vi.waitFor(() => expect(memory.remember).toHaveBeenCalledOnce())
    resumeMemory()
    await turn
    expect(remembered).toBe(true)
  })
})
