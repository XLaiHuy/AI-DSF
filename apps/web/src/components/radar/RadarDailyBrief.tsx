import { ArrowUpRight } from 'lucide-react'
import type { RadarDailyBriefResponse } from '@fincopilot/shared-types'
import { formatVietnamTime } from '@/lib/workspace-data'

export function RadarDailyBriefDetails({ item }: { item: RadarDailyBriefResponse['items'][number] }) {
  return <div className="radar-daily-brief-details">
    <p className="radar-daily-brief-summary">{item.summary}</p>
    {item.generatedByAi && <p className="text-xs text-muted-foreground">Tóm lược AI</p>}
    {item.verificationStatus && <p className={item.verificationStatus === 'VERIFIED' ? 'text-verdict-safe' : 'text-verdict-warning'}>
      {item.verificationStatus === 'VERIFIED' ? 'Đã xác minh' : 'Chưa xác minh'}
    </p>}
    {item.interpretation && <p className="radar-daily-brief-interpretation"><strong>Góc nhìn AI</strong> {item.interpretation}</p>}
    {item.relevance && <p className="radar-daily-brief-relevance">{item.relevance}</p>}
    <div className="radar-daily-brief-citations">
      {item.citations.map(citation => <a key={citation.url} href={citation.url} target="_blank" rel="noreferrer">
        <span>{citation.sourceName}{citation.sourceTitle ? ' · ' + citation.sourceTitle : ''}</span>
        {citation.publishedAt && <time dateTime={citation.publishedAt}>{formatVietnamTime(citation.publishedAt)}</time>}
        <span className="sr-only"> mở trong tab mới</span><ArrowUpRight size={12} aria-hidden="true" />
      </a>)}
      {item.publishedAt && <time dateTime={item.publishedAt}>Công bố {formatVietnamTime(item.publishedAt)}</time>}
    </div>
  </div>
}
