'use client'

import { parseForensicHandoff, type RouteSearchParams } from '@fincopilot/shared-types'
import { useSearchParams } from 'next/navigation'
import { z } from 'zod'
import { useWorkspaceSession } from '@/components/layout/WorkspaceSessionContext'
import { ForensicWorkbench } from './ForensicWorkbench'

export function ForensicRouteWorkbench(props: { uploadMaxMb: number; pdfMaxPages: number }) {
  const params = useSearchParams()
  const { viewerKey } = useWorkspaceSession()
  const fields: RouteSearchParams = {}
  for (const key of new Set(params.keys())) {
    const values = params.getAll(key)
    fields[key] = values.length === 1 ? values[0] : values
  }
  const handoff = parseForensicHandoff(fields)
  const threadId = z.uuid().safeParse(params.get('threadId')).data
  const after = z.iso.datetime().safeParse(params.get('after')).data
  const selectedAuditId = z.uuid().safeParse(params.get('auditId')).data
  return <ForensicWorkbench key={`${viewerKey}:${selectedAuditId ?? ''}`} threadId={threadId} after={after} selectedAuditId={selectedAuditId}
    newChat={params.get('chat') === '1'} handoff={{
    ...handoff, from: handoff.from ?? (handoff.claimedEntity ? 'trust-filter' : undefined),
  }} {...props} />
}
