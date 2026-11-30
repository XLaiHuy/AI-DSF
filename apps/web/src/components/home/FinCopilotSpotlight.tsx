'use client'

import { RadarSpotlightResponseSchema, handoffRoutes } from '@fincopilot/shared-types'
import { useQuery } from '@tanstack/react-query'
import { ArrowUpRight, MessageCircle } from 'lucide-react'
import Link from 'next/link'
import { apiClient } from '@/lib/api-client'
import { FinCopilotMascot } from './FinCopilotMascot'

export function FinCopilotSpotlight({ ready, userId }: { ready: boolean; userId?: string }) {
  const spotlight = useQuery({
    queryKey: ['radar-spotlight', userId ?? 'guest'],
    enabled: ready,
    staleTime: userId ? 60_000 : 5 * 60_000,
    retry: false,
    queryFn: async ({ signal }) => {
      const result = await apiClient.get('/radar/spotlight', { schema: RadarSpotlightResponseSchema, signal, cache: 'no-store' })
      if (!userId && result.mode !== 'HOT_TREND') throw new Error('Không tải được phần tổng hợp công khai.')
      return result
    },
  })
  const data = spotlight.data

  return <aside className="fincopilot-spotlight" data-ready={Boolean(data)} aria-labelledby="fincopilot-spotlight-title">
    <div className="fincopilot-spotlight-mark">
      <FinCopilotMascot />
      {data && <span className="fincopilot-spotlight-mode">
        {data.mode === 'PERSONALIZED' ? 'Dành riêng cho bạn' : 'Hot Trend hôm nay'}
      </span>}
    </div>
    <div className="fincopilot-spotlight-copy">
      <h2 id="fincopilot-spotlight-title" className="fincopilot-spotlight-title">FinCopilot tổng hợp hôm nay</h2>
      {spotlight.isPending && <p className="fincopilot-spotlight-state" role="status">Đang cập nhật bản tin…</p>}
      {spotlight.isError && <div className="fincopilot-spotlight-state">
        <p role="status">Chưa tải được bản tin tổng hợp.</p>
        <button type="button" onClick={() => void spotlight.refetch()}>Thử lại</button>
      </div>}
      {data && <div className="fincopilot-spotlight-digest">
        <p className="fincopilot-spotlight-lead">{data.lead}</p>
        {data.items.length > 0 && <ul className="fincopilot-spotlight-stories">
          {data.items.map((item, index) => <li key={item.id}>
            <Link href={item.href} prefetch={false}>
              <span className="fincopilot-spotlight-category" data-category={item.category}>
                {item.category === 'SCAM' ? 'An toàn' : 'Tài chính'}
              </span>
              <span>{item.title}</span>
              <ArrowUpRight size={14} aria-hidden="true" />
            </Link>
            {data.synthesis[index] && data.synthesis[index] !== item.title && <p>{data.synthesis[index]}</p>}
          </li>)}
        </ul>}
        {data.mode === 'PERSONALIZED' && data.personalSummary && <p className="fincopilot-spotlight-personal">
          <Link href="/profile">Tài chính của tôi</Link><span>{data.personalSummary}</span>
        </p>}
      </div>}
      <Link className="fincopilot-spotlight-ask" href={handoffRoutes.spotlightToForensic()}>
        <MessageCircle size={16} aria-hidden="true" /> Hỏi FinCopilot về tin hôm nay
      </Link>
    </div>
  </aside>
}
