import { NotFoundException } from '@nestjs/common'
import type { SessionContext } from '@fincopilot/shared-types'
import type { Prisma } from '@prisma/client'
import { stripSpoofedBoundaryTags } from '../../common/untrusted-text'
import { maskForensicText } from './qr-evidence'

export const defaultThreadTitle = 'Cuộc trò chuyện mới'
export const auditResultIntent = 'AUDIT_RESULT'
export const maskThreadText = (value: string) => maskForensicText(stripSpoofedBoundaryTags(value)).trim()

export function historyOwner(session: SessionContext) {
  return session.kind === 'user'
    ? { userId: session.userId, guestSessionId: null }
    : { userId: null, guestSessionId: session.guestSessionId }
}

export function auditThreadTitle(claimedEntityName?: string | null, maskedPrompt?: string | null) {
  const entity = maskThreadText(claimedEntityName ?? '')
  const prompt = maskThreadText(maskedPrompt ?? '')
  return (entity ? 'Giám định: ' + entity : prompt || 'Kết quả giám định').replace(/\s+/gu, ' ').slice(0, 120)
}

export function auditTimelineEntry(auditId: string, createdAt: Date) {
  return { auditId, createdAt, intent: auditResultIntent, role: 'assistant', content: 'Kết quả giám định' }
}

export async function attachAuditToConversation(
  tx: Prisma.TransactionClient,
  session: SessionContext,
  conversationId: string,
  data: Prisma.ForensicAuditUncheckedCreateInput,
  title: string,
  createdAt: Date,
  signal?: AbortSignal,
) {
  signal?.throwIfAborted()
  const ownership = historyOwner(session)
  await tx.copilotThread.upsert({
    where: { id: conversationId },
    create: { id: conversationId, ...ownership, title },
    update: {},
  })
  const rows = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM copilot_threads
    WHERE id = ${conversationId}::uuid AND deleted_at IS NULL
    AND (user_id = ${ownership.userId}::uuid OR (user_id IS NULL AND guest_session_id = ${ownership.guestSessionId}::uuid))
    FOR NO KEY UPDATE`
  if (!rows.length) throw new NotFoundException()
  const thread = await tx.copilotThread.findFirst({
    where: { id: conversationId, OR: [{ linkedAuditId: null }, { linkedAudit: ownership }] },
    include: { linkedAudit: { select: { createdAt: true } } },
  })
  if (!thread) throw new NotFoundException()
  signal?.throwIfAborted()
  await tx.forensicAudit.create({ data })
  if (thread.linkedAuditId && thread.linkedAudit && !await tx.copilotMessage.findFirst({
    where: { threadId: thread.id, auditId: thread.linkedAuditId, intent: auditResultIntent }, select: { id: true },
  })) {
    await tx.copilotMessage.create({
      data: { threadId: thread.id, ...auditTimelineEntry(thread.linkedAuditId, thread.linkedAudit.createdAt) },
    })
  }
  const lastMessageAt = new Date(Math.max(createdAt.getTime(), thread.lastMessageAt.getTime() + 1))
  await tx.copilotMessage.create({ data: { threadId: thread.id, ...auditTimelineEntry(data.id, lastMessageAt) } })
  await tx.copilotThread.update({
    where: { id: thread.id },
    data: { linkedAuditId: data.id, lastMessageAt, ...(thread.title === defaultThreadTitle && { title }) },
  })
}
