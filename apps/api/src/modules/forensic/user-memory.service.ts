import { randomUUID } from 'node:crypto'
import { maskForensicText } from './qr-evidence'
import { modalityGate, splitModalityClauses } from './vn-colloquial-money'
import { AiGatewayService } from '../ai-gateway/ai-gateway.service'
import { estimateVietnameseTokens } from './context-compressor'
import { normalizeVietnamese } from './data/trusted-institutions'
import { embeddingCosine, readThreatEmbedding } from './threat-memory.service'
import { PrismaService } from '../../common/prisma.service'
import { stripSpoofedBoundaryTags } from '../../common/untrusted-text'
import { Injectable, UnauthorizedException } from '@nestjs/common'
import type { SessionContext } from '@fincopilot/shared-types'
import { Prisma, type UserMemoryCategory } from '@prisma/client'

const maxMemories = 30
const liveProfileFact = /\b(?:luong|thu nhap|chi phi sinh hoat|chi tieu|so du|du no|dang no|dang vay|da vay|dang tra|tai khoan|tien dang co|tien de danh)\b/
const memoryTopics = [
  ['home', /\b(?:mua nha|mua can ho|nha o)\b/],
  ['car', /\b(?:mua xe|mua o to)\b/],
  ['renovation', /\b(?:sua nha|cai tao nha)\b/],
  ['education', /\b(?:hoc phi|du hoc|di hoc|giao duc)\b/],
  ['business', /\b(?:kinh doanh|mo cua hang)\b/],
  ['reserve', /\b(?:du phong|khan cap)\b/],
  ['retirement', /\b(?:nghi huu|huu tri)\b/],
  ['debt', /\b(?:tra het no|tat toan|tra no)\b/],
  ['term', /\b(?:ky han|thoi han|dai han|ngan han)\b/],
  ['liquidity', /\b(?:rut tien|de rut|linh hoat|thanh khoan)\b/],
  ['risk', /\b(?:rui ro|an toan|bien dong|lo von|bao toan von)\b/],
  ['rate', /\b(?:lai suat|lai co dinh|lai tha noi)\b/],
  ['cost', /\b(?:phi|chi phi|tong tien tra)\b/],
  ['bank', /\b(?:ngan hang|acb|mb|vpbank|vietcombank|techcombank|sacombank|bidv|agribank)\b/],
] as const
const memoryKinds: readonly [UserMemoryCategory, RegExp][] = [
  ['GOAL', /\b(?:muc tieu|du dinh|ke hoach|muon tich luy|muon tiet kiem)\b/],
  ['PREFERENCE', /\b(?:uu tien|ua thich|thich|muon uu tien)\b/],
  ['CONSTRAINT', /\b(?:gioi han|toi da|toi thieu|it nhat|nhieu nhat|chi duoc)\b/],
]

export function extractUserMemories(raw: string) {
  const { isHypothetical, isThirdParty } = modalityGate(raw)
  if (isHypothetical || isThirdParty || /[?？]/u.test(raw)) return []
  const safe = maskForensicText(stripSpoofedBoundaryTags(raw), true)
    // Long, unlabeled identifiers must not enter long-term memory either.
    .replace(/\p{Nd}(?:[ .-]?\p{Nd}){3,}/gu, '[ĐÃ CHE]')
  const facts = splitModalityClauses(safe).flatMap(clause => {
      const summaryText = clause.trim().replace(/\s+/gu, ' ')
      if (!summaryText || estimateVietnameseTokens(summaryText) > 120) return []
      const plain = normalizeVietnamese(summaryText)
      const topic = memoryTopics.find(([, match]) => match.test(plain))?.[0]
      if (liveProfileFact.test(plain) || !topic) return []
      const gate = modalityGate(summaryText)
      if (!gate.canWrite) return []
      const category = memoryKinds.find(([, match]) => match.test(plain))?.[0] ?? (gate.isNegativePreference && topic === 'bank' ? 'CONSTRAINT' : undefined)
      return category && topic ? [{ category, factKey: `${category}:${topic}`, summaryText }] : []
    })
  return Array.from(new Map(facts.map(fact => [fact.factKey, fact])).values()).slice(0, 5)
}

function features(value: string) {
  return new Set(normalizeVietnamese(value).split(' ').filter(word => word.length > 2 && !['minh', 'muon', 'nguoi', 'dung'].includes(word)))
}

type MemoryCandidate = { id: string; summaryText: string; embeddingJson: Prisma.JsonValue; embeddingModel: string | null }
type QueryEmbedding = Awaited<ReturnType<AiGatewayService['embedTextWithModel']>>

export function rankUserMemories(raw: string, rows: readonly MemoryCandidate[], query: QueryEmbedding | QueryEmbedding[]) {
  const terms = features(raw)
  const embeddings = new Map((Array.isArray(query) ? query : [query]).flatMap(item => item ? [[item.model, item.vector] as const] : []))
  let budget = 250
  return rows.map(row => {
    const tokens = features(row.summaryText)
    const lexical = terms.size && tokens.size ? [...tokens].filter(word => terms.has(word)).length / Math.sqrt(terms.size * tokens.size) : 0
    const queryVector = row.embeddingModel ? embeddings.get(row.embeddingModel) : undefined
    const vector = queryVector ? readThreatEmbedding(row.embeddingJson) : null
    const cosine = queryVector && vector ? embeddingCosine(vector, queryVector) : 0
    return { id: row.id, summaryText: row.summaryText, score: lexical + (cosine >= 0.45 ? cosine : 0) }
  }).filter(row => row.score > 0).sort((a, b) => b.score - a.score).filter(row => {
    const tokens = estimateVietnameseTokens(row.summaryText + '\n')
    if (tokens > budget) return false
    budget -= tokens
    return true
  }).slice(0, 5)
}

function userId(session: SessionContext) {
  if (session.kind !== 'user') throw new UnauthorizedException()
  return session.userId
}

@Injectable()
export class UserMemoryService {
  constructor(private readonly prisma: PrismaService, private readonly ai: AiGatewayService) {}

  private async enabled(id: string, db: Prisma.TransactionClient = this.prisma) {
    const profile = await db.financialProfile.findUnique({ where: { userId: id }, select: { memoryEnabled: true } })
    return profile?.memoryEnabled !== false
  }

  private withLock<T>(id: string, work: (tx: Prisma.TransactionClient) => Promise<T>) {
    return this.prisma.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'copilot-memory:' + id}, 0))`
      return work(tx)
    })
  }

  private async revision(id: string, db: Prisma.TransactionClient = this.prisma) {
    const user = await db.user.findUnique({ where: { id }, select: { copilotMemoryRevision: true } })
    return user?.copilotMemoryRevision
  }

  async list(session: SessionContext) {
    const id = userId(session)
    const [enabled, items] = await Promise.all([
      this.enabled(id),
      this.prisma.userMemory.findMany({ where: { userId: id }, orderBy: [{ lastUsedAt: 'desc' }, { id: 'asc' }],
        take: maxMemories, select: { id: true, category: true, summaryText: true, lastUsedAt: true } }),
    ])
    return { enabled, items }
  }

  async remove(session: SessionContext, memoryId?: string) {
    const id = userId(session)
    await this.withLock(id, async tx => {
      await tx.user.update({ where: { id }, data: { copilotMemoryRevision: { increment: 1 } } })
      await tx.userMemory.deleteMany({ where: { userId: id, ...(memoryId && { id: memoryId }) } })
    })
  }

  async setEnabled(session: SessionContext, memoryEnabled: boolean) {
    const id = userId(session)
    await this.withLock(id, async tx => {
      if (!memoryEnabled) await tx.user.update({ where: { id }, data: { copilotMemoryRevision: { increment: 1 } } })
      await tx.financialProfile.upsert({ where: { userId: id },
        create: { id: randomUUID(), userId: id, memoryEnabled }, update: { memoryEnabled, updatedAt: new Date() } })
    })
    return { enabled: memoryEnabled }
  }

  async remember(session: SessionContext, sourceThreadId: string, raw: string, signal?: AbortSignal) {
    if (session.kind !== 'user' || signal?.aborted) return
    const id = session.userId
    const facts = extractUserMemories(raw)
    if (!facts.length) return
    const [enabled, revision] = await Promise.all([this.enabled(id), this.revision(id)])
    if (!enabled || revision == null) return
    const embeddings = await Promise.all(facts.map(fact => this.ai.embedTextWithModel(fact.summaryText, undefined, signal).catch(() => null)))
    if (signal?.aborted) return
    await this.withLock(id, async tx => {
      if (await this.revision(id, tx) !== revision || !await this.enabled(id, tx) || signal?.aborted) return
      const lastUsedAt = new Date()
      for (const [index, fact] of facts.entries()) {
        const data = { ...fact, sourceThreadId, lastUsedAt, embeddingJson: embeddings[index]?.vector ?? Prisma.DbNull,
          embeddingModel: embeddings[index]?.model ?? null }
        await tx.userMemory.upsert({ where: { userId_factKey: { userId: id, factKey: fact.factKey } }, create: { userId: id, ...data }, update: data })
      }
      const overflow = await tx.userMemory.findMany({ where: { userId: id }, orderBy: [{ lastUsedAt: 'desc' }, { updatedAt: 'desc' }, { id: 'asc' }],
        skip: maxMemories, select: { id: true } })
      if (overflow.length) await tx.userMemory.deleteMany({ where: { userId: id, id: { in: overflow.map(row => row.id) } } })
    })
  }

  async retrieve(session: SessionContext, raw: string, signal?: AbortSignal) {
    signal?.throwIfAborted()
    if (session.kind !== 'user' || !await this.enabled(session.userId)) return []
    const id = session.userId
    const rows = await this.prisma.userMemory.findMany({ where: { userId: id }, take: maxMemories,
      orderBy: [{ lastUsedAt: 'desc' }, { id: 'asc' }] })
    if (!rows.length) return []
    const safe = maskForensicText(stripSpoofedBoundaryTags(raw), true)
    const models = new Set(rows.flatMap(row => row.embeddingModel ? [row.embeddingModel] : []))
    const queries = await Promise.all([...models].map(model => this.ai.embedTextWithModel(safe, model, signal).catch(() => null)))
    signal?.throwIfAborted()
    return this.withLock(id, async tx => {
      if (!await this.enabled(id, tx)) return []
      const hits = rankUserMemories(safe, rows, queries)
      if (!hits.length) return []
      const current = await tx.userMemory.findMany({ where: { userId: id, id: { in: hits.map(hit => hit.id) } },
        select: { id: true, summaryText: true } })
      const unchanged = hits.filter(hit => current.some(row => row.id === hit.id && row.summaryText === hit.summaryText))
      if (unchanged.length && modalityGate(raw).canWrite) {
        await tx.userMemory.updateMany({ where: { userId: id, id: { in: unchanged.map(hit => hit.id) } }, data: { lastUsedAt: new Date() } })
      }
      return unchanged.map(hit => hit.summaryText)
    })
  }
}
