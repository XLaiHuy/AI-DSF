'use client'

import { parseForensicHandoff, type RouteSearchParams } from '@fincopilot/shared-types'
import { useSearchParams } from 'next/navigation'
import { z } from 'zod'
import { useWorkspaceSession } from '@/components/layout/WorkspaceSessionContext'
import { ForensicWorkbench, isForensicSampleSlug } from './ForensicWorkbench'

export function ForensicRouteWorkbench({ auditId, ...props }: { auditId?: string; uploadMaxMb: number; pdfMaxPages: number }) {
  const params = useSearchParams()
  const { viewerKey, forensicRevision } = useWorkspaceSession()
  const fields: RouteSearchParams = {}
  for (const key of new Set(params.keys())) {
    const values = params.getAll(key)
    fields[key] = values.length === 1 ? values[0] : values
  }
  const handoff = parseForensicHandoff(fields)
  const threadId = z.uuid().safeParse(params.get('threadId')).data
  const after = z.iso.datetime().safeParse(params.get('after')).data
  const selectedAuditId = auditId ?? z.uuid().safeParse(params.get('auditId')).data
  const newChat = params.get('chat') === '1'
  const rawSample = params.get('sample')
  const sample = !threadId && !selectedAuditId && !newChat && isForensicSampleSlug(rawSample) ? rawSample : undefined
  return <ForensicWorkbench key={`${viewerKey}:${selectedAuditId ?? threadId ?? (newChat ? 'new' : '')}:${forensicRevision}`} threadId={threadId} after={after} selectedAuditId={selectedAuditId}
    sample={sample} newChat={newChat} handoff={{
    ...handoff, from: handoff.from ?? (handoff.claimedEntity ? 'trust-filter' : undefined),
  }} {...props} />
}
