'use client'

import { RadarSpotlightResponseSchema, handoffRoutes, type RadarDailyBriefResponse } from '@fincopilot/shared-types'
import { useQuery } from '@tanstack/react-query'
import { ArrowUpRight, MessageCircle, RefreshCw } from 'lucide-react'
import Link from 'next/link'
import { useState, useSyncExternalStore } from 'react'
import { FinCopilotSignatureMark } from '@/components/brand/FinCopilotSignatureMark'
import { RadarDailyBriefDetails } from '@/components/radar/RadarDailyBrief'
import { emptyRadarInterests, radarInterestsSnapshot, spotlightConsentQuery, subscribeToRadarInterests } from '@/components/radar/spotlight-consent'
import { apiClient } from '@/lib/api-client'
import { formatVietnamTime } from '@/lib/workspace-data'

type DailyItem = RadarDailyBriefResponse['items'][number]
type BriefStory = { id: string; href: string; title: string; safety: boolean; synthesis?: string; detail?: DailyItem }

export function FinCopilotSpotlight({ ready, userId, daily, isDailyPending, isDailyFetching, onRefresh }: {
  ready: boolean; userId?: string; daily?: RadarDailyBriefResponse; isDailyPending: boolean;
  isDailyFetching: boolean; onRefresh: () => Promise<unknown>
}) {
  const [expanded, setExpanded] = useState(false)
  const rawConsent = useSyncExternalStore(subscribeToRadarInterests, radarInterestsSnapshot, emptyRadarInterests)
  const consent = spotlightConsentQuery(rawConsent, userId)
  const spotlight = useQuery({
    queryKey: ['radar-spotlight', userId ?? 'guest', consent],
    enabled: ready,
    staleTime: userId ? 60_000 : 5 * 60_000,
    refetchOnWindowFocus: false,
    retry: false,
    queryFn: async ({ signal }) => {
      const result = await apiClient.get('/radar/spotlight' + consent, { schema: RadarSpotlightResponseSchema, signal, cache: 'no-store' })
      if (!consent && result.mode !== 'HOT_TREND') throw new Error('Không tải được phần tổng hợp công khai.')
      return result
    },
  })
  const data = spotlight.data
  const details = new Map(daily?.items.map(item => [item.id, item]))
  const stories: BriefStory[] = (data?.items ?? []).map((item, index) => ({
    id: item.id, title: item.title, href: item.href, safety: item.category === 'SCAM',
    synthesis: data?.synthesis[index], detail: details.get(item.id),
  }))
  const spotlightIds = new Set(stories.map(story => story.id))
  for (const detail of details.values()) {
    if (spotlightIds.has(detail.id)) continue
    stories.push({ id: detail.id, title: detail.citations[0]?.sourceTitle || detail.summary,
      href: '/radar/' + detail.id + (detail.kind === 'ALERT' ? '?kind=alert' : ''),
      safety: detail.kind === 'ALERT' || detail.category === 'FINANCIAL_FRAUD', detail })
  }
  const [first] = stories
  const second = first && (stories.find(story => story.safety !== first.safety) ?? stories[1])
  const preview = !first ? [] : second ? [first, second] : [first]
  const remaining = stories.length - preview.length
  const busy = spotlight.isFetching || isDailyFetching
  const waiting = !ready || spotlight.isPending || isDailyPending
  const refresh = () => void Promise.all([spotlight.refetch(), onRefresh()])

  return <aside className="fincopilot-spotlight" role="complementary" aria-label="FinCopilot tổng hợp hôm nay"
    data-busy={busy} data-expanded={expanded}>
    <div className="fincopilot-spotlight-copy">
      <h2 className="fincopilot-spotlight-title"><FinCopilotSignatureMark variant="crest" thinking={busy} className="size-5 shrink-0" /> FinCopilot tổng hợp hôm nay</h2>
      {data && <p className="fincopilot-spotlight-lead">{data.lead}</p>}
      {!stories.length && <p className="fincopilot-spotlight-state" role="status">
        {waiting ? 'Đang cập nhật bản tin…' : daily?.status === 'EMPTY' ? 'Hôm nay chưa có tin phù hợp để tổng hợp.' : 'Chưa tải được bản tin tổng hợp.'}
      </p>}
      <ul className="fincopilot-spotlight-stories" id="fincopilot-spotlight-list">
        {(expanded ? stories : preview).map(story => <li key={story.id}>
          <Link href={story.href} prefetch={false}>
            <span className="fincopilot-spotlight-category" data-category={story.safety ? 'SCAM' : undefined}>
              {story.safety ? 'An toàn' : 'Tài chính'}
            </span>
            <span className="fincopilot-spotlight-story-title">{story.title}</span>
            <ArrowUpRight size={14} aria-hidden="true" />
          </Link>
          {expanded && story.synthesis && story.synthesis !== story.title && <p>{story.synthesis}</p>}
          {expanded && story.detail && <RadarDailyBriefDetails item={story.detail} />}
        </li>)}
      </ul>
      {expanded && daily && <p className="fincopilot-spotlight-provenance">
        {daily.status === 'SOURCE_FALLBACK' && 'Tổng hợp từ các nguồn đã công bố. '}
        {daily.isStale && 'Tin mới nhất đã đăng hơn 24 giờ trước. '}
        Cập nhật <time dateTime={daily.updatedAt}>{formatVietnamTime(daily.updatedAt)}</time>
      </p>}
      {data?.mode === 'PERSONALIZED' && data.personalSummary && <p className="fincopilot-spotlight-personal">
        <Link href="/profile">Tài chính của tôi</Link><span>{data.personalSummary}</span>
      </p>}
    </div>
    <div className="fincopilot-spotlight-actions">
      <button type="button" className="fincopilot-spotlight-refresh" data-busy={busy || undefined} disabled={!ready || busy} onClick={refresh}>
        <RefreshCw size={15} aria-hidden="true" /> Làm mới tóm tắt
      </button>
      <Link className="fincopilot-spotlight-ask" href={handoffRoutes.spotlightToForensic()}>
        <MessageCircle size={16} aria-hidden="true" /> Hỏi FinCopilot về tin hôm nay
      </Link>
      {(remaining > 0 || details.size > 0) && <button type="button" className="fincopilot-spotlight-toggle" aria-expanded={expanded}
        aria-controls="fincopilot-spotlight-list" onClick={() => setExpanded(value => !value)}>
        {expanded ? 'Thu gọn' : remaining > 0 ? `Xem thêm ${remaining} tin` : 'Xem nguồn tóm tắt'}
      </button>}
    </div>
  </aside>
}
