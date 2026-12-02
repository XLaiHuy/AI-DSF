import { EventEmitter } from 'node:events'
import type { ForensicGuidance } from '@fincopilot/shared-types'
import { describe, expect, it, vi } from 'vitest'
import type { FastifyReply } from 'fastify'
import type { PrismaService } from '../../common/prisma.service'
import type { Prisma } from '@prisma/client'
import type { CopilotActions } from './copilot-actions'
import { streamCopilotThread } from './copilot-thread.controller'
import { CopilotThreadService } from './copilot-thread.service'
import { ForensicController } from './forensic.controller'
import type { ForensicService } from './forensic.service'
import type { UserMemoryService } from './user-memory.service'
import { attachAuditToConversation } from './forensic-history'

const session = { kind: 'guest', guestSessionId: 'bb10c2e5-6bf3-4543-9570-f496bf1754d1' } as const
const id = 'e4cf669f-cf14-40bd-a65d-6fea4d0e2de2'

function fixture() {
  const thread = { id, title: 'Cuộc trò chuyện mới', linkedAuditId: null, lastMessageAt: new Date(), rollingSummary: null,
    guestSessionId: session.guestSessionId, userId: null }
  let locked = false
  const prisma = {
    copilotThread: {
      findFirst: vi.fn().mockImplementation(async ({ where }) => where.messages ? null : thread),
      findMany: vi.fn().mockResolvedValue([]), findUnique: vi.fn().mockResolvedValue(thread), update: vi.fn(),
      delete: vi.fn(), upsert: vi.fn(),
    },
    forensicAudit: { findMany: vi.fn().mockResolvedValue([]), findFirst: vi.fn().mockResolvedValue(null), create: vi.fn() },
    copilotMessage: {
      findMany: vi.fn().mockResolvedValue([]), findFirst: vi.fn(), create: vi.fn(), createMany: vi.fn(), deleteMany: vi.fn(),
    },
    $queryRaw: vi.fn().mockResolvedValue([{ id }]),
    $executeRaw: vi.fn(),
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
  const forensic = { screenAudit, conversationClosed: vi.fn().mockResolvedValue(false), deleteConversation: vi.fn() }
  const service = new CopilotThreadService(prisma as unknown as PrismaService, forensic as unknown as ForensicService,
    memory as unknown as UserMemoryService, { propose: vi.fn().mockResolvedValue(undefined) } as unknown as CopilotActions)
  return { prisma, service, memory, screenAudit, forensic, thread }
}

describe('Copilot thread persistence and transport', () => {
  it('merges conversations, linked reports and older unlinked audits in activity order without exposing their prompts', async () => {
    const { prisma, service, thread } = fixture()
    const a = '0e995090-834e-4dd1-b668-72c0161a0ac3'
    const b = '0baa742c-a4cd-4e7b-bf4f-98bb357eecd8'
    const linked = '2f9a23e2-51ea-44d0-a356-933995292356'
    prisma.copilotThread.findMany.mockResolvedValueOnce([
      { ...thread, lastMessageAt: new Date(100), linkedAuditId: linked, linkedAudit: { verdictLevel: 'CAUTION', riskScore: 40 } },
      { ...thread, id: b, lastMessageAt: new Date(300) },
    ])
    prisma.forensicAudit.findMany.mockResolvedValueOnce([{
      id: a, createdAt: new Date(200), claimedEntityName: null, rawTextMasked: 'TK: 1234567',
      verdictLevel: 'SAFE', riskScore: 0,
    }])
    const { threads } = await service.list(session)
    expect(threads).toMatchObject([
      { id: b, linkedAuditId: null }, { id: a, linkedAuditId: a, verdictLevel: 'SAFE', riskScore: 0 },
      { id, linkedAuditId: linked, verdictLevel: 'CAUTION', riskScore: 40 },
    ])
    expect(threads[1]?.title).not.toContain('1234567')
    expect(prisma.forensicAudit.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ guestSessionId: session.guestSessionId, userId: null,
        OR: expect.arrayContaining([{ copilotThread: null }]),
        copilotMessages: { none: expect.objectContaining({ intent: 'AUDIT_RESULT' }) } }),
    }))
  })

  it('denies another session rename and masks the new title for its owner', async () => {
    const { prisma, service, thread } = fixture()
    const another = { kind: 'user', userId: 'cebfb858-ee46-4315-88b1-a89e03d944a9' } as const
    prisma.copilotThread.findFirst.mockResolvedValueOnce(null)
    await expect(service.rename(another, id, 'Tên khác')).rejects.toMatchObject({ status: 404 })
    expect(prisma.copilotThread.update).not.toHaveBeenCalled()

    prisma.copilotThread.update.mockImplementation(async ({ data }) => ({ ...thread, ...data }))
    const renamed = await service.rename(session, id, 'TK: 1234567')
    expect(renamed.title).not.toContain('1234567')
    expect(prisma.copilotThread.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id }, data: { title: renamed.title },
    }))
  })

  it('keeps the previous report in the same timeline when another audit completes', async () => {
    const { prisma, thread } = fixture()
    const previous = '29a3d589-44b7-45dd-a661-8856daf950a8'
    const next = '180c502a-dcfc-49ff-8c9b-f2c1bbe3dc81'
    const createdAt = new Date()
    prisma.copilotThread.findFirst.mockResolvedValueOnce({ ...thread, linkedAuditId: previous,
      linkedAudit: { createdAt: new Date(100) } })
    await attachAuditToConversation(prisma as unknown as Prisma.TransactionClient, session, id,
      { id: next } as Prisma.ForensicAuditUncheckedCreateInput, 'Giám định: Ngân hàng', createdAt)

    expect(prisma.forensicAudit.create).toHaveBeenCalledWith({ data: { id: next } })
    expect(prisma.copilotMessage.create.mock.calls.map(([input]) => input.data.auditId)).toEqual([previous, next])
    expect(prisma.copilotThread.update).toHaveBeenCalledWith({
      where: { id }, data: { linkedAuditId: next, lastMessageAt: expect.any(Date), title: 'Giám định: Ngân hàng' },
    })
  })

  it.each(['chat', 'chatStream'] as const)('limits durable Copilot turns through the audit %s route', handler => {
    const route = ForensicController.prototype[handler]
    expect(Reflect.getMetadataKeys(route).some(key => Reflect.getMetadata(key, route) === 'forensic')).toBe(true)
  })

  it('masks a short labeled account before persisting a Copilot message or title', async () => {
    const { prisma, service } = fixture()
    await service.chat(session, id, { question: 'TK: 1234567' })
    const persisted = JSON.stringify([prisma.copilotMessage.createMany.mock.calls, prisma.copilotThread.update.mock.calls])
    expect(persisted).not.toContain('1234567')
  })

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

  it('updates the audit row in the same transaction that first links a guest thread', async () => {
    const { prisma, service } = fixture()
    prisma.copilotThread.findUnique.mockResolvedValue(null)
    Object.assign(prisma.copilotThread, {
      create: vi.fn(async () => {
        expect(prisma.$executeRaw).toHaveBeenCalledWith(expect.arrayContaining([expect.stringContaining('UPDATE forensic_audits')]), id)
        return { id, userId: null, guestSessionId: session.guestSessionId }
      }),
    })
    await expect(service.linkAudit(session, id)).resolves.toMatchObject({ guestSessionId: session.guestSessionId })
  })

  it('uses the current audit owner when authorizing a previously linked thread', async () => {
    const { prisma, service } = fixture()
    await service.assertOwned(session, id)
    const owner = { guestSessionId: session.guestSessionId, userId: null }
    expect(prisma.copilotThread.findFirst).toHaveBeenCalledWith({ where: { id, ...owner, deletedAt: null,
      OR: [{ linkedAuditId: null }, { linkedAudit: owner }] } })
  })

  it('clears Redis context on removal and refuses a deferred screen reply for the same thread', async () => {
    const { prisma, service, forensic } = fixture()
    const deleted = vi.fn()
    forensic.deleteConversation.mockImplementation(async () => {
      forensic.conversationClosed.mockResolvedValue(true)
      deleted()
    })
    prisma.copilotThread.delete.mockImplementation(async () => expect(deleted).toHaveBeenCalledOnce())
    await service.remove(session, id)
    expect(forensic.deleteConversation).toHaveBeenCalledWith(session, id)
    await expect(service.recordScreen(session, id, 'Chào bạn', { type: 'guidance', message: 'Chào bạn.' } as ForensicGuidance))
      .rejects.toMatchObject({ status: 404 })
    expect(prisma.copilotMessage.createMany).not.toHaveBeenCalled()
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

  it('passes conversationId to screenAudit and preserves intent on loaded turns', async () => {
    const { prisma, service, screenAudit } = fixture()
    prisma.copilotMessage.findMany.mockResolvedValue([
      { id: 'm2', role: 'assistant', content: 'Thông số vay bạn đã nhập là 800 000 000 đ.', intent: 'NEEDS_DETAILS', createdAt: new Date() },
      { id: 'm1', role: 'user', content: 'Vay 800tr thì ở đâu', intent: null, createdAt: new Date() },
    ])
    await service.chat(session, id, { question: 'Tư vấn về nơi vay' })
    expect(screenAudit).toHaveBeenCalledWith(
      {
        conversationId: id,
        rawText: 'Tư vấn về nơi vay',
        preAuditHistory: [
          { role: 'user', content: 'Vay 800tr thì ở đâu' },
          { role: 'assistant', content: 'Thông số vay bạn đã nhập là 800 000 000 đ.', intent: 'NEEDS_DETAILS' },
        ],
      },
      [],
      session,
      expect.objectContaining({ rollingSummary: undefined, userMemory: [] }),
      undefined,
    )
  })
})
