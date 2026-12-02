import { Injectable, NotFoundException } from '@nestjs/common'
import {
  CopilotActionCardSchema, CopilotThreadDetailSchema, CopilotThreadSummarySchema, ForensicFollowUpResponseSchema,
  ForensicGuidanceSchema,
  type CopilotPageContext, type CopilotThreadChat, type ForensicFollowUpResponse, type ForensicGuidance, type SessionContext,
} from '@fincopilot/shared-types'
import { type CopilotMessage, type CopilotThread, type Prisma } from '@prisma/client'
import { PrismaService } from '../../common/prisma.service'
import { activeCatalogRates } from '../survey-calc/product-catalog'
import { compressConversationContext, type PreAuditTurn } from './context-compressor'
import { CopilotActions } from './copilot-actions'
import type { ForensicChatEvent } from './forensic-chat-stream'
import { guidanceEligible, type ConversationThreadContext } from './forensic-conversation'
import { ForensicService } from './forensic.service'
import { UserMemoryService } from './user-memory.service'
import { copilotIntent } from './copilot-input'
import { auditResultIntent, auditThreadTitle, defaultThreadTitle, maskThreadText } from './forensic-history'
import { z } from 'zod'

const contextWindow = 12
const linkedAudit = { select: { verdictLevel: true, riskScore: true } } as const
const orderBy = [{ createdAt: 'desc' }, { id: 'desc' }] satisfies Prisma.CopilotMessageOrderByWithRelationInput[]
const role = (message: CopilotMessage): PreAuditTurn['role'] => message.role === 'assistant' ? 'assistant' : 'user'
const masked = maskThreadText
type Emit = (event: ForensicChatEvent) => void

function owner(session: SessionContext) {
  return session.kind === 'user' ? { userId: session.userId } : { guestSessionId: session.guestSessionId, userId: null }
}

function threadOwner(session: SessionContext): Prisma.CopilotThreadWhereInput {
  const owned = owner(session)
  return { ...owned, deletedAt: null, OR: [{ linkedAuditId: null }, { linkedAudit: owned }] }
}

function legacyAuditOwner(session: SessionContext): Prisma.ForensicAuditWhereInput {
  const owned = owner(session)
  return {
    ...owned,
    OR: [{ copilotThread: null }, { copilotThread: { isNot: owned } }],
    copilotMessages: { none: { intent: auditResultIntent, thread: owned } },
  }
}

function auditMarker(session: SessionContext, auditId: string): Prisma.CopilotMessageWhereInput {
  return { auditId, intent: auditResultIntent, audit: owner(session) }
}

type ThreadSummaryRow = Pick<CopilotThread, 'id' | 'title' | 'linkedAuditId' | 'lastMessageAt'> & {
  linkedAudit?: { verdictLevel: string; riskScore: number } | null
}

function summary(thread: ThreadSummaryRow) {
  return CopilotThreadSummarySchema.parse({ id: thread.id, title: thread.title, linkedAuditId: thread.linkedAuditId,
    lastMessageAt: thread.lastMessageAt.toISOString(),
    ...(thread.linkedAudit && { verdictLevel: thread.linkedAudit.verdictLevel, riskScore: thread.linkedAudit.riskScore }),
  })
}

@Injectable()
export class CopilotThreadService {
  constructor(private readonly prisma: PrismaService, private readonly forensic: ForensicService,
    private readonly memory: UserMemoryService, private readonly actions: CopilotActions) {}

  async list(session: SessionContext, linkedAuditId?: string) {
    const [threads, audits] = await this.prisma.$transaction(tx => Promise.all([
      tx.copilotThread.findMany({
        where: { ...threadOwner(session), ...(linkedAuditId && {
          AND: [{ OR: [{ linkedAuditId }, { messages: { some: auditMarker(session, linkedAuditId) } }] }],
        }) },
        select: { id: true, title: true, linkedAuditId: true, lastMessageAt: true, linkedAudit },
      }),
      tx.forensicAudit.findMany({
        where: { ...legacyAuditOwner(session), id: linkedAuditId },
        select: { id: true, claimedEntityName: true, rawTextMasked: true, createdAt: true, verdictLevel: true, riskScore: true },
      }),
    ]), { isolationLevel: 'RepeatableRead' })
    const items: ThreadSummaryRow[] = [...threads, ...audits.map(audit => ({
      id: audit.id, linkedAuditId: audit.id, linkedAudit: audit,
      title: auditThreadTitle(audit.claimedEntityName, audit.rawTextMasked), lastMessageAt: audit.createdAt,
    }))]
    items.sort((a, b) => b.lastMessageAt.getTime() - a.lastMessageAt.getTime() || b.id.localeCompare(a.id))
    return { threads: items.map(summary) }
  }

  async create(session: SessionContext, input: { title?: string; linkedAuditId?: string }) {
    if (input.linkedAuditId) return summary(await this.linkAudit(session, input.linkedAuditId))
    const thread = await this.prisma.copilotThread.create({ data: { ...owner(session), title: masked(input.title ?? '').slice(0, 120) || defaultThreadTitle } })
    return summary(thread)
  }

  async linkAudit(session: SessionContext, auditId: string) {
    if (!z.guid().safeParse(auditId).success) throw new NotFoundException()
    const userId = session.kind === 'user' ? session.userId : null
    const guestSessionId = session.kind === 'guest' ? session.guestSessionId : null
    return this.prisma.$transaction(async tx => {
      const [audit] = await tx.$queryRaw<{ claimedEntityName: string | null; rawTextMasked: string | null; createdAt: Date }[]>`
        SELECT claimed_entity_name AS "claimedEntityName", raw_text_masked AS "rawTextMasked", created_at AS "createdAt"
        FROM forensic_audits WHERE id = ${auditId}::uuid
        AND (user_id = ${userId}::uuid OR (user_id IS NULL AND guest_session_id = ${guestSessionId}::uuid)) FOR NO KEY UPDATE`
      if (!audit) throw new NotFoundException()
      const thread = await tx.copilotThread.findUnique({ where: { linkedAuditId: auditId }, include: { linkedAudit } })
        ?? await tx.copilotThread.findFirst({
          where: { ...threadOwner(session), deletedAt: undefined, messages: { some: auditMarker(session, auditId) } },
          include: { linkedAudit },
        })
      const ownership = { userId, guestSessionId }
      if (!thread) {
        // A waiting serializable sign-in must retry with a snapshot that includes the new thread.
        if (guestSessionId) await tx.$executeRaw`UPDATE forensic_audits SET guest_session_id = guest_session_id WHERE id = ${auditId}::uuid`
        return tx.copilotThread.create({
          data: { ...ownership, title: auditThreadTitle(audit.claimedEntityName, audit.rawTextMasked),
            linkedAuditId: auditId, lastMessageAt: audit.createdAt },
          include: { linkedAudit },
        })
      }
      if (!thread.deletedAt && thread.userId === userId && thread.guestSessionId === guestSessionId) return thread
      // A link written during an older sign-in race follows the verified audit owner.
      return tx.copilotThread.update({
        where: { id: thread.id },
        data: { ...ownership, ...(thread.deletedAt && {
          deletedAt: null, lastMessageAt: new Date(), title: auditThreadTitle(audit.claimedEntityName, audit.rawTextMasked),
        }) },
        include: { linkedAudit },
      })
    }, { timeout: 5_000, maxWait: 3_000 })
  }

  async assertOwned(session: SessionContext, id: string, db: Prisma.TransactionClient = this.prisma) {
    const thread = await db.copilotThread.findFirst({ where: { id, ...threadOwner(session) } })
    if (!thread) throw new NotFoundException()
    return thread
  }

  async detail(session: SessionContext, id: string) {
    const thread = await this.resolveVisibleThread(session, id)
    const messages = await this.prisma.copilotMessage.findMany({ where: { threadId: thread.id, thread: threadOwner(session) }, orderBy, take: 200 })
    return CopilotThreadDetailSchema.parse({ ...summary(thread), messages: messages.reverse().map(message => ({
      id: message.id, role: role(message), content: message.content, intent: message.intent, auditId: message.auditId,
      createdAt: message.createdAt.toISOString(), richCards: message.richCardsJson ?? undefined,
      toolTrace: message.toolTraceJson ?? undefined, actionCard: CopilotActionCardSchema.safeParse(message.actionCardJson).data,
    })) })
  }

  async remove(session: SessionContext, id: string) {
    const thread = await this.resolveVisibleThread(session, id)
    await this.forensic.deleteConversation(session, thread.id)
    await this.withThread(session, thread.id, async (tx, current) => {
      if (!current.linkedAuditId) {
        await tx.copilotThread.delete({ where: { id: current.id } })
        return
      }
      // Keep audit links for direct report URLs while removing private conversation content.
      await tx.copilotMessage.deleteMany({ where: { threadId: current.id, OR: [{ intent: null }, { intent: { not: auditResultIntent } }] } })
      await tx.copilotThread.update({ where: { id: current.id }, data: {
        deletedAt: new Date(), title: 'Kết quả giám định', rollingSummary: null, compactedCount: 0,
      } })
    })
  }

  async rename(session: SessionContext, id: string, title: string) {
    const thread = await this.resolveVisibleThread(session, id)
    return this.withThread(session, thread.id, async tx => summary(await tx.copilotThread.update({
      where: { id: thread.id },
      data: { title: masked(title).slice(0, 120) || (thread.linkedAuditId ? 'Kết quả giám định' : defaultThreadTitle) },
      include: { linkedAudit },
    })))
  }

  private async resolveVisibleThread(session: SessionContext, id: string) {
    const thread = await this.prisma.copilotThread.findFirst({ where: { id, ...threadOwner(session) }, include: { linkedAudit } })
    if (thread) return thread
    const legacy = await this.prisma.forensicAudit.findFirst({ where: { id, ...legacyAuditOwner(session) }, select: { id: true } })
    if (!legacy) throw new NotFoundException()
    return this.linkAudit(session, legacy.id)
  }

  executeAction(session: SessionContext, id: string, token: string) {
    return this.withThread(session, id, tx => this.actions.execute(tx, session, id, token))
  }

  private withThread<T>(session: SessionContext, id: string,
    perform: (tx: Prisma.TransactionClient, thread: CopilotThread) => Promise<T>, createIfMissing = false) {
    const userId = session.kind === 'user' ? session.userId : null
    const guestId = session.kind === 'guest' ? session.guestSessionId : null
    return this.prisma.$transaction(async tx => {
      if (createIfMissing) await tx.copilotThread.upsert({
        where: { id }, create: { id, ...owner(session), title: defaultThreadTitle }, update: {},
      })
      // The lock follows the thread across replicas and across guest-to-user transfer.
      const rows = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM copilot_threads WHERE id = ${id}::uuid
        AND (user_id = ${userId}::uuid OR (user_id IS NULL AND guest_session_id = ${guestId}::uuid)) FOR UPDATE`
      if (!rows.length) throw new NotFoundException()
      const thread = await this.assertOwned(session, id, tx)
      return perform(tx, thread)
    }, { timeout: 5_000, maxWait: 3_000 })
  }

  private async resolvePageContext(db: Prisma.TransactionClient, session: SessionContext, input?: CopilotPageContext) {
    if (!input) return
    const now = new Date()
    const [article, product, survey] = await Promise.all([
      input.articleId ? db.marketArticle.findFirst({ where: { id: input.articleId, feedStatus: 'ACTIVE', publishedAt: { lte: now } },
        select: { title: true } }) : null,
      input.productId ? db.financialProduct.findFirst({ where: { id: input.productId, ...activeCatalogRates(now),
        institution: { trustStatus: 'LICENSED' } },
        select: { productName: true, productCategory: true, nominalRateMin: true, nominalRateMax: true, rateType: true, promoMonths: true } }) : null,
      input.surveySessionId ? db.calculationSession.findFirst({ where: { id: input.surveySessionId, ...owner(session) },
        select: { sessionMode: true, dtiRatioPct: true } }) : null,
    ])
    return { route: input.route,
      ...(article && { article: { title: masked(article.title).slice(0, 200) } }),
      ...(product && { product: { ...product, productName: masked(product.productName),
        nominalRateMinPct: product.nominalRateMin.toFixed(), nominalRateMaxPct: product.nominalRateMax.toFixed(),
        nominalRateMin: undefined, nominalRateMax: undefined } }),
      ...(survey && { survey: { sessionMode: survey.sessionMode, dtiRatioPct: survey.dtiRatioPct?.toFixed() } }),
    }
  }

  async chat(session: SessionContext, id: string, input: CopilotThreadChat, emit?: Emit, signal?: AbortSignal, auditId?: string) {
    signal?.throwIfAborted()
    const thread = await this.assertOwned(session, id)
    const safeQuestion = masked(input.question) || 'Nội dung đã được che.'
    const memoryEligible = guidanceEligible(input.question, undefined, copilotIntent(input.question))
    signal?.throwIfAborted()
    const [turns, pageContext, userMemory] = await Promise.all([
      this.recentTurns(this.prisma, id, session),
      this.resolvePageContext(this.prisma, session, input.pageContext),
      memoryEligible ? this.memory.retrieve(session, input.question, signal).catch(() => []) : [],
    ])
    signal?.throwIfAborted()
    const context = { rollingSummary: thread.rollingSummary ?? undefined, userMemory, pageContext }
    const history = turns.length ? turns.slice(-6) : input.history
    const linkedAuditId = auditId ?? thread.linkedAuditId
    const answer = linkedAuditId
      ? await this.auditReply(session, linkedAuditId, { question: input.question, history }, context, emit, signal)
      : await this.generalReply(session, id, input.question, turns, context, signal)
    signal?.throwIfAborted()
    const reply = await this.withThread(session, id, async (tx, current) => {
      // Replies can finish out of order. Compact the latest persisted history under the lock.
      const latest = await this.recentTurns(tx, id)
      const actionCard = memoryEligible ? await this.actions.propose(tx, session, input.question) : undefined
      const reply = ForensicFollowUpResponseSchema.parse({ ...answer, actionCard, threadId: id })
      signal?.throwIfAborted()
      await this.saveTurn(tx, current, latest, safeQuestion, reply, reply.meta.intent, linkedAuditId)
      return reply
    })
    const { answer: text, ...details } = reply
    if (emit && !linkedAuditId) emit({ delta: text })
    if (memoryEligible) await this.memory.remember(session, id, input.question, signal).catch(() => undefined)
    if (emit && !signal?.aborted) emit({ done: true, ...details })
    return reply
  }

  async recordScreen(session: SessionContext, id: string, raw: string, guidance: ForensicGuidance, signal?: AbortSignal) {
    signal?.throwIfAborted()
    const eligible = guidanceEligible(raw, undefined, copilotIntent(raw))
    const safeQuestion = masked(raw).slice(0, 4000) || 'Nội dung đã được che.'
    const response = await this.withThread(session, id, async (tx, thread) => {
      signal?.throwIfAborted()
      if (await this.forensic.conversationClosed(session, id)) throw new NotFoundException()
      const actionCard = eligible ? await this.actions.propose(tx, session, raw) : undefined
      const response = { ...guidance, actionCard, threadId: id }
      const turns = await this.recentTurns(tx, id)
      signal?.throwIfAborted()
      await this.saveTurn(tx, thread, turns, safeQuestion, { ...response, answer: response.message }, response.intent)
      return response
    }, true)
    if (eligible) await this.memory.remember(session, id, raw, signal).catch(() => undefined)
    return response
  }

  async contextForScreen(session: SessionContext, id: string, raw: string, signal?: AbortSignal): Promise<ConversationThreadContext | undefined> {
    signal?.throwIfAborted()
    const thread = await this.assertScreenOwner(session, id)
    if (!guidanceEligible(raw, undefined, copilotIntent(raw))) return
    const userMemory = await this.memory.retrieve(session, raw, signal).catch(() => [])
    signal?.throwIfAborted()
    return { rollingSummary: thread?.rollingSummary ?? undefined, userMemory }
  }

  async assertScreenOwner(session: SessionContext, id: string) {
    const thread = await this.prisma.copilotThread.findUnique({ where: { id },
      select: { userId: true, guestSessionId: true, rollingSummary: true, deletedAt: true,
        linkedAudit: { select: { userId: true, guestSessionId: true } } } })
    const owns = (row: { userId: string | null; guestSessionId: string | null }) => session.kind === 'user' ? row.userId === session.userId
      : row.userId === null && row.guestSessionId === session.guestSessionId
    if (thread && (thread.deletedAt || !owns(thread) || (thread.linkedAudit && !owns(thread.linkedAudit)))) throw new NotFoundException()
    if (!thread?.linkedAudit && await this.forensic.conversationClosed(session, id)) throw new NotFoundException()
    return thread
  }

  private async recentTurns(tx: Prisma.TransactionClient, id: string, session?: SessionContext): Promise<PreAuditTurn[]> {
    const messages = await tx.copilotMessage.findMany({
      where: { threadId: id, OR: [{ intent: null }, { intent: { not: auditResultIntent } }],
        ...(session && { thread: threadOwner(session) }) }, orderBy, take: contextWindow,
    })
    return messages.reverse().map(message => {
      const parsedIntent = ForensicGuidanceSchema.shape.intent.safeParse(message.intent)
      return {
        role: role(message),
        content: message.content,
        ...(parsedIntent.success ? { intent: parsedIntent.data } : {}),
      }
    })
  }

  private async saveTurn(tx: Prisma.TransactionClient, thread: CopilotThread, turns: PreAuditTurn[], question: string,
    reply: Pick<ForensicFollowUpResponse, 'answer' | 'richCard' | 'richCards' | 'toolTrace' | 'actionCard'>, intent?: string,
    auditId = thread.linkedAuditId) {
    const threadId = thread.id
    const content = (masked(reply.answer) || 'Bạn có thể diễn đạt lại câu hỏi.').slice(0, 4000)
    const requestedAt = new Date(Math.max(Date.now(), thread.lastMessageAt.getTime() + 1))
    const lastMessageAt = new Date(requestedAt.getTime() + 1)
    await tx.copilotMessage.createMany({ data: [
      { threadId, role: 'user', content: question, auditId, createdAt: requestedAt },
      { threadId, role: 'assistant', content, intent, auditId, createdAt: lastMessageAt,
        richCardsJson: reply.richCards ?? (reply.richCard ? [reply.richCard] : undefined),
        toolTraceJson: reply.toolTrace, actionCardJson: reply.actionCard },
    ] })
    const all = [...turns, { role: 'user' as const, content: question }, { role: 'assistant' as const, content }]
    const { summary: rollingSummary } = compressConversationContext(all, thread.rollingSummary ?? '', 1200, contextWindow)
    await tx.copilotThread.update({ where: { id: threadId }, data: {
      lastMessageAt, rollingSummary, compactedCount: { increment: Math.max(0, all.length - contextWindow) },
      ...(thread.title === defaultThreadTitle && { title: question.replace(/\s+/gu, ' ').slice(0, 120) }),
    } })
  }

  private async auditReply(session: SessionContext, id: string, input: CopilotThreadChat, context: ConversationThreadContext, emit?: Emit, signal?: AbortSignal) {
    if (!emit) return this.forensic.followUp(session, id, input, context)
    const events = await this.forensic.streamFollowUp(session, id, input, signal ?? new AbortController().signal, context)
    let answer = ''
    for await (const event of events) {
      if ('done' in event) {
        const { done: completed, ...details } = event
        if (completed) return ForensicFollowUpResponseSchema.parse({ answer, ...details })
      } else {
        answer += event.delta
        emit(event)
      }
    }
    throw new Error('Copilot reply did not complete')
  }

  private async generalReply(session: SessionContext, threadId: string, question: string, turns: readonly PreAuditTurn[], context: ConversationThreadContext, signal?: AbortSignal) {
    const guide = await this.forensic.screenAudit({ conversationId: threadId, rawText: question, preAuditHistory: turns.slice(-6) }, [], session, context, signal)
    if (guide?.type === 'guidance') return ForensicFollowUpResponseSchema.parse({
      answer: guide.message, richCard: guide.richCard, richCards: guide.richCards, toolTrace: guide.toolTrace, cta: guide.cta,
      meta: { llmProvider: null, degradedMode: false,
        intent: guide.intent === 'PROFILE_HEALTH_NAV' ? 'FINANCIAL_EDUCATION' : guide.intent === 'ACK_SMALLTALK' ? 'ACK'
          : guide.intent === 'SCAM_CHECK_INCOMPLETE' ? 'NEEDS_DETAILS' : guide.intent },
    })
    return ForensicFollowUpResponseSchema.parse(guide?.type === 'refusal'
      ? { answer: guide.message, meta: { llmProvider: null, degradedMode: false, intent: 'OFF_TOPIC' } }
      : { answer: 'Bạn có thể mở trang Giám định để kiểm tra nội dung này và đính kèm hợp đồng hoặc ảnh nếu có.',
        cta: { label: 'Mở trang Giám định', href: '/forensic' }, meta: { llmProvider: null, degradedMode: false, intent: 'NEEDS_DETAILS' } })
  }
}
