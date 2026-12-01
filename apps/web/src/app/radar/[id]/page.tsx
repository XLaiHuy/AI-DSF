'use client'

import { handoffRoutes, UserLoanAccountsSchema } from '@fincopilot/shared-types'
import { useQuery } from '@tanstack/react-query'
import { ArrowLeft, ArrowUpRight, Bookmark, ExternalLink, MessageCircle, ShieldAlert, Sparkles } from 'lucide-react'
import Link from 'next/link'
import { useParams, useSearchParams } from 'next/navigation'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useCopilotTrigger } from '@/components/layout/AppShell'
import { Button } from '@/components/ui'
import { CategoryArtwork } from '@/components/radar/CategoryArtwork'
import { EditorialImage } from '@/components/radar/EditorialImage'
import { getSavedArticles, readingStoreEvent, recordArticleRead, toggleSavedArticle } from '@/components/radar/ReadingStore'
import { ApiError, apiClient } from '@/lib/api-client'
import { profileQuery, radarArticleQuery, sessionQuery } from '@/lib/workspace-data'

type AlertDetail = { id: string; threatCategory: string; tacticSummary: string; preventionGuidance: string; verificationStatus: string; issuedAt: string | null; publishedAt?: string | null; verifiedAt?: string | null; indicators: { indicatorType: string; indicatorText: string }[]; evidence: { articleId: string; title: string; sourceName: string; url: string; publishedAt: string | null }[] }
type Analysis = { mode: string; facts: string[]; assessment: string | null; actionItems?: string[]; suggestedRateDelta: string | null; unavailable?: boolean }

function subscribeReading(listener: () => void) {
  window.addEventListener(readingStoreEvent, listener)
  window.addEventListener('storage', listener)
  return () => {
    window.removeEventListener(readingStoreEvent, listener)
    window.removeEventListener('storage', listener)
  }
}
const unsaved = () => false

const dateTimeFormat = new Intl.DateTimeFormat('vi-VN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Ho_Chi_Minh' })
const categoryLabels: Record<string, string> = { INTEREST_RATE: 'Lãi suất', BANKING: 'Ngân hàng', MARKET: 'Thị trường', POLICY: 'Chính sách', INFLATION: 'Lạm phát', FINANCIAL_FRAUD: 'Lừa đảo tài chính' }
const categoryLabel = (value: string) => categoryLabels[value] ?? value.replaceAll('_', ' ')
const threatCategoryLabels: Record<string, string> = {
  PHISHING: 'Lừa đảo qua đường dẫn hoặc tin nhắn', IMPERSONATION: 'Mạo danh', FAKE_LOAN: 'Vay giả mạo',
  INVESTMENT_SCAM: 'Đầu tư giả mạo', LOAN_SHARK: 'Tín dụng đen', MALWARE: 'Phần mềm độc hại',
  CRYPTO_SCAM: 'Lừa đảo tiền mã hóa', RECOVERY_SCAM: 'Lừa đảo thu hồi tiền',
}
const threatCategoryLabel = (value: string) => threatCategoryLabels[value] ?? value.replaceAll('_', ' ').toLocaleLowerCase('vi-VN')
const indicatorLabels: Record<string, string> = { KEYWORD: 'Cụm từ', DOMAIN: 'Tên miền', PHONE: 'Số điện thoại', BANK_ACCOUNT: 'Tài khoản nhận tiền', QR_PATTERN: 'Mẫu QR' }
const isHashedIndicator = (value: string) => /^sha256:[a-f0-9]{64}$/i.test(value)
const concealedIndicator = (type: string, value: string) => isHashedIndicator(value) || type === 'PHONE' || type === 'BANK_ACCOUNT' || type === 'QR_PATTERN'
function formatDateTime(value: string | null | undefined) {
  if (!value) return null
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? null : dateTimeFormat.format(date)
}

export default function RadarArticlePage() {
  const { id } = useParams<{ id: string }>()
  const search = useSearchParams()
  const isAlert = search.get('kind') === 'alert'
  const [analysisState, setAnalysisState] = useState<{
    key: string
    activeMode: 'GENERAL' | 'PERSONALIZED' | null
    results: Partial<Record<'GENERAL' | 'PERSONALIZED', Analysis>>
    unavailableMode: 'GENERAL' | 'PERSONALIZED' | null
    error: string
  }>({ key: '', activeMode: null, results: {}, unavailableMode: null, error: '' })
  const [analyzingMode, setAnalyzingMode] = useState<'GENERAL' | 'PERSONALIZED' | null>(null)
  const activeAnalysis = useRef(false)
  const analyzing = analyzingMode !== null
  const article = useQuery({ ...radarArticleQuery(id), enabled: !isAlert })
  const alert = useQuery({ queryKey: ['radar-alert', id], queryFn: () => apiClient.get<AlertDetail>(`/radar/alerts/${encodeURIComponent(id)}`), enabled: isAlert })
  const session = useQuery(sessionQuery)
  const userId = session.data?.kind === 'user' ? session.data.user.id : undefined
  const profile = useQuery({ ...profileQuery, enabled: Boolean(userId && !isAlert) })
  const loans = useQuery({
    queryKey: ['portfolio', userId, 'loans'], enabled: Boolean(userId && !isAlert && profile.isSuccess && !profile.data.profile),
    queryFn: ({ signal }) => apiClient.get('/profile/loans', { schema: UserLoanAccountsSchema, signal, cache: 'no-store' }),
  })
  const modeLoading = Boolean(userId && (profile.isPending || (loans.fetchStatus === 'fetching' && loans.isPending)))
  const canPersonalize = Boolean(userId && (profile.data?.profile?.primaryGoal || loans.data?.loans.length))
  const primaryMode = canPersonalize ? 'PERSONALIZED' : 'GENERAL'
  const key = `${id}:${userId ?? 'guest'}`
  const scopedState = analysisState.key === key ? analysisState : null
  const analysis = scopedState?.activeMode ? scopedState.results[scopedState.activeMode] ?? null : null
  const analysisError = scopedState?.error ?? ''
  const unavailableMode = scopedState?.unavailableMode ?? null
  const saved = useSyncExternalStore(subscribeReading, () => getSavedArticles().some(item => item.id === id), unsaved)
  const openCopilot = useCopilotTrigger()
  useEffect(() => {
    if (!article.data || isAlert) return
    recordArticleRead({ id: article.data.id, title: article.data.title, publishedAt: article.data.publishedAt, sourceName: article.data.sources[0]?.sourceName ?? null })
  }, [article.data, isAlert])

  async function analyze(mode: 'GENERAL' | 'PERSONALIZED') {
    if (activeAnalysis.current) return
    activeAnalysis.current = true
    setAnalyzingMode(mode)
    setAnalysisState((prev) => ({
      ...(prev.key === key ? prev : { key, activeMode: null, results: {}, unavailableMode: null }),
      key,
      error: '',
    }))
    try {
      const response = await apiClient.post<Analysis>(`/radar/articles/${encodeURIComponent(id)}/analyze`, { mode })
      setAnalysisState((prev) => {
        const base = prev.key === key ? prev : { key, activeMode: null, results: {}, unavailableMode: null, error: '' }
        if (response.unavailable) {
          return { ...base, unavailableMode: mode, error: '' }
        }
        return {
          key,
          activeMode: mode,
          results: { ...base.results, [mode]: response },
          unavailableMode: base.unavailableMode === mode ? null : base.unavailableMode,
          error: '',
        }
      })
    } catch (error) {
      const message = error instanceof ApiError ? error.message : 'Phân tích chưa khả dụng.'
      setAnalysisState((prev) => ({
        ...(prev.key === key ? prev : { key, activeMode: null, results: {}, unavailableMode: null }),
        key,
        error: message,
      }))
    } finally {
      activeAnalysis.current = false
      setAnalyzingMode(null)
    }
  }

  if ((isAlert && alert.isPending) || (!isAlert && article.isPending)) return <div className="radar-detail-state" role="status">Đang tải nội dung…</div>
  if ((isAlert && alert.isError) || (!isAlert && article.isError)) return <div className="radar-detail-state"><p role="alert">{isAlert ? 'Không tải được cảnh báo.' : 'Không tải được bài viết.'}</p><div className="detail-error-actions"><Button variant="outline" onClick={() => void (isAlert ? alert.refetch() : article.refetch())}>Thử lại</Button><Link href="/radar" className="detail-back"><ArrowLeft size={15} aria-hidden="true"/> Quay lại Bảng tin &amp; Thị trường</Link></div></div>

  if (isAlert && alert.data) {
    const verified = alert.data.verificationStatus === 'VERIFIED'
    const visibleIndicator = alert.data.indicators.find((item) => item.indicatorType === 'KEYWORD' && !isHashedIndicator(item.indicatorText))
    const evidenceSources = [...new Set(alert.data.evidence.map((item) => item.sourceName).filter(Boolean))]
    return <div className="radar-detail radar-threat-detail">
      <Link href="/radar" className="detail-back"><ArrowLeft size={15} aria-hidden="true"/> Tất cả tin và cảnh báo</Link>
      <header className="detail-header threat-detail-hero">
        <p className="page-kicker">CẢNH BÁO ĐÃ CÔNG BỐ</p>
        <div className="detail-meta"><span className={`verification-label ${verified ? 'is-verified' : 'is-pending'}`}>{verified ? 'Đã xác minh' : 'Chưa xác minh'}</span><span>{threatCategoryLabel(alert.data.threatCategory)}</span></div>
        <h1>{alert.data.tacticSummary}</h1>
        <p className="threat-detail-dek">Đọc dấu hiệu và nguồn dẫn chứng dưới đây. Nội dung này không thay thế việc kiểm tra trường hợp bạn đang gặp.</p>
        <div className="threat-detail-dates"><span>{alert.data.publishedAt ? <>Công bố <time dateTime={alert.data.publishedAt}>{formatDateTime(alert.data.publishedAt)}</time></> : 'Chưa rõ ngày công bố'}</span>{alert.data.verifiedAt && <span>Xác minh <time dateTime={alert.data.verifiedAt}>{formatDateTime(alert.data.verifiedAt)}</time></span>}{alert.data.issuedAt && <span>Nguồn phát hành <time dateTime={alert.data.issuedAt}>{formatDateTime(alert.data.issuedAt)}</time></span>}</div>
        <p className="threat-detail-source-summary">{evidenceSources.length ? <>Dẫn chứng: {evidenceSources.join(', ')} · <a href="#evidence-heading">Xem nguồn</a></> : 'Chưa có nguồn dẫn chứng được cung cấp.'}</p>
      </header>
      <section className="detail-section threat-detail-section" aria-labelledby="indicators-heading">
        <div className="detail-section-heading threat-step-heading"><span className="threat-section-number" aria-hidden="true">01</span><div><p>NHẬN DIỆN</p><h2 id="indicators-heading">Dấu hiệu cần chú ý</h2></div></div>
        <p className="detail-intro">Chỉ dấu để đối chiếu, không phải kết luận tự động về mọi trường hợp tương tự.</p>
        {alert.data.indicators.length > 0 ? <ul className="indicator-list">{alert.data.indicators.map((item, i) => <li key={`${item.indicatorType}-${i}`}><span>{indicatorLabels[item.indicatorType] ?? item.indicatorType}</span><code>{concealedIndicator(item.indicatorType, item.indicatorText) ? 'Chỉ dấu được che; đối chiếu trong Giám định' : item.indicatorText}</code></li>)}</ul> : <p className="detail-muted">Chưa có dấu hiệu cụ thể được cung cấp.</p>}
      </section>
      <section className="detail-section threat-detail-section threat-evidence-section" aria-labelledby="evidence-heading">
        <div className="detail-section-heading threat-step-heading"><span className="threat-section-number" aria-hidden="true">02</span><div><p>KIỂM CHỨNG</p><h2 id="evidence-heading">Bằng chứng &amp; nguồn</h2></div></div>
        <p className="detail-intro">Các liên kết bên dưới đến từ dữ liệu nguồn của cảnh báo.</p>
        {alert.data.evidence.length > 0 ? <ul className="evidence-list">{alert.data.evidence.map((item) => <li key={`${item.articleId}-${item.url}`}><span className="threat-evidence-source">{item.sourceName}</span><span className="threat-evidence-title">{item.title}</span>{item.url ? <a href={item.url} target="_blank" rel="noreferrer">Mở nguồn gốc <ExternalLink size={13} aria-hidden="true"/><span className="sr-only"> trong tab mới</span></a> : <span className="detail-muted">Chưa có liên kết nguồn</span>}<p>{item.publishedAt ? <>Nguồn công bố <time dateTime={item.publishedAt}>{formatDateTime(item.publishedAt) ?? 'chưa rõ thời gian'}</time></> : 'Chưa rõ ngày nguồn công bố'}</p></li>)}</ul> : <p className="detail-muted">Chưa có nguồn dẫn chứng được cung cấp.</p>}
      </section>
      <section className="detail-section threat-detail-section threat-precautions" aria-labelledby="prevention-heading">
        <div className="detail-section-heading"><span className="threat-section-number">03</span><ShieldAlert size={17} aria-hidden="true"/><h2 id="prevention-heading">Cách phòng tránh</h2></div>
        {alert.data.preventionGuidance?.trim() ? <p>{alert.data.preventionGuidance}</p> : <p className="detail-muted">Nguồn hiện chưa cung cấp hướng dẫn phòng tránh cụ thể.</p>}
      </section>
      <section className="threat-detail-handoff" aria-labelledby="threat-handoff-heading"><h2 id="threat-handoff-heading">Bạn gặp tình huống tương tự?</h2><p>Đọc cảnh báo không phải là đã giám định trường hợp của bạn.</p><Link className="detail-inline-link" href={`/forensic?from=radar&alertId=${encodeURIComponent(alert.data.id)}${visibleIndicator ? `&indicator=${encodeURIComponent(visibleIndicator.indicatorText)}` : ''}`}>Đối chiếu trong Giám định <ArrowUpRight size={14} aria-hidden="true"/></Link></section>
    </div>
  }

  const data = article.data!
  const assessmentText = analysis ? analysis.assessment : data.analysis?.assessment?.text
  const cachedFacts = data.analysis?.facts
  const facts: string[] = analysis?.facts ?? (Array.isArray(cachedFacts) ? cachedFacts.filter((fact): fact is string => typeof fact === 'string') : [])
  const providedActions = analysis ? analysis.actionItems : data.analysis?.assessment?.actionItems
  const actionItems = providedActions?.length ? providedActions : !assessmentText ? undefined : [
    data.categories.includes('FINANCIAL_FRAUD') ? 'Đối chiếu dấu hiệu nghi ngờ và xác minh qua kênh chính thức.'
      : 'Đối chiếu các thay đổi được công bố với điều khoản đang áp dụng cho bạn.',
  ]
  const suggestedRateDelta = analysis ? analysis.suggestedRateDelta : data.analysis?.suggestedRateDelta ?? null
  const displayedMode = analysis
    ? (analysis.mode === 'PERSONALIZED' ? 'PERSONALIZED' : 'GENERAL')
    : (assessmentText || facts.length ? (data.analysis?.mode === 'PERSONALIZED' ? 'PERSONALIZED' : 'GENERAL') : null)
  return <div className="radar-detail editorial-detail">
    <Link href="/radar" className="detail-back"><ArrowLeft size={15} aria-hidden="true"/> Tất cả tin và cảnh báo</Link>
    <header className="detail-header">
      <div className="detail-meta">{data.categories.map((category) => <span key={category}>{categoryLabel(category)}</span>)}</div>
      <p className="page-kicker">BÀI VIẾT THỊ TRƯỜNG</p>
      <h1>{data.title}</h1>
      <p className="detail-time">{data.publishedAt ? <>Công bố <time dateTime={data.publishedAt}>{formatDateTime(data.publishedAt) ?? 'chưa rõ thời gian'}</time></> : 'Chưa rõ thời gian công bố'}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button variant="outline" type="button" aria-pressed={saved} onClick={() => toggleSavedArticle({
          id, title: data.title, publishedAt: data.publishedAt, sourceName: data.sources[0]?.sourceName ?? null,
        })}><Bookmark size={16} fill={saved ? 'currentColor' : 'none'} aria-hidden="true" /> {saved ? 'Đã lưu' : 'Lưu tin'}</Button>
        <Button variant="ghost" type="button" onClick={() => openCopilot({ route: '/radar', articleId: id })}>
          <MessageCircle size={16} aria-hidden="true" /> Hỏi trợ lý về tin này
        </Button>
      </div>
      {data.summaryText && <p className="mt-3 max-w-prose text-base leading-relaxed text-foreground [overflow-wrap:anywhere]">{data.summaryText}</p>}
    </header>
      {data.image && <figure className="detail-source-image"><EditorialImage imageUrl={data.image.url} proxyUrl={data.image.proxyUrl} alt={data.image.alt} credit={data.image.credit} sourceUrl={data.image.sourceUrl} categories={data.categories} /></figure>}
      {!data.image && <figure className="detail-source-image detail-image-fallback"><CategoryArtwork categories={data.categories} /><figcaption>Chưa có ảnh bài viết; đây là minh họa chủ đề, không mô tả sự kiện cụ thể.</figcaption></figure>}

    <section className="detail-section provenance-section" aria-labelledby="provenance-heading">
      <div className="detail-section-heading"><h2 id="provenance-heading">Nguồn gốc</h2></div>
      {data.sources.length > 0 ? <ul className="provenance-list">{data.sources.map((source) => <li key={`${source.sourceId}-${source.url}`}><a href={source.url} target="_blank" rel="noreferrer">{source.sourceName}<ExternalLink size={13} aria-hidden="true"/><span className="sr-only"> mở trong tab mới</span></a><p><span>Thu thập lần đầu</span> <time dateTime={source.firstSeenAt}>{formatDateTime(source.firstSeenAt) ?? 'chưa rõ'}</time><span className="provenance-separator">·</span><span>Gặp gần nhất</span> <time dateTime={source.lastSeenAt}>{formatDateTime(source.lastSeenAt) ?? 'chưa rõ'}</time></p></li>)}</ul> : <p className="detail-muted">Chưa có nguồn gốc được cung cấp.</p>}
    </section>

    {data.categories.includes('FINANCIAL_FRAUD') && <Link className="detail-inline-link" href={handoffRoutes.radarArticleToForensic({ articleId: id })}>
      Đối chiếu dấu hiệu trong Giám định <ArrowUpRight size={14} aria-hidden="true" />
    </Link>}

    <section className="analysis-section" aria-labelledby="analysis-heading">
      <div className="analysis-heading">
        <span className="analysis-mark"><Sparkles size={16} aria-hidden="true"/></span>
        <h2 id="analysis-heading">Góc nhìn FinCopilot AI</h2>
      </div>
      <p className="detail-intro">Tóm tắt nhanh tác động từ bài báo. Mở nguồn gốc bên trên để xem toàn văn.</p>
      <div className="analysis-actions">
        <Button
          variant={displayedMode === 'GENERAL' && canPersonalize ? 'outline' : undefined}
          aria-pressed={displayedMode === primaryMode}
          onClick={() => void analyze(primaryMode)}
          disabled={analyzing || modeLoading || session.isPending}
        >
          <Sparkles size={15} aria-hidden="true"/> {analyzingMode === primaryMode ? 'Đang phân tích…'
            : canPersonalize ? 'Phân tích tác động với tôi' : 'Phân tích tác động tổng quát'}
        </Button>
        {canPersonalize && <Button
          variant={displayedMode === 'GENERAL' ? 'secondary' : 'ghost'}
          aria-pressed={displayedMode === 'GENERAL'}
          onClick={() => void analyze('GENERAL')}
          disabled={analyzing}
        >{analyzingMode === 'GENERAL' ? 'Đang phân tích bản tổng quát…' : 'Xem bản tổng quát'}</Button>}
      </div>
      {!canPersonalize && !modeLoading && <p className="detail-muted"><Link className="underline" href="/profile">Thêm khoản vay hoặc mục tiêu trong hồ sơ để xem tác động riêng</Link>.</p>}
      {displayedMode && <p className="detail-muted text-xs font-medium">{displayedMode === 'PERSONALIZED' ? 'Đang xem: Bản cá nhân hóa theo hồ sơ' : 'Đang xem: Bản tổng quát'}</p>}
      {analysisError && <p role="alert" className="detail-error">{analysisError}</p>}
      {unavailableMode && <p role="status" className="detail-muted">{unavailableMode === 'GENERAL' ? 'AI hiện chưa khả dụng cho bản tổng quát; không tạo nhận định thay thế.' : 'AI hiện chưa khả dụng; không tạo nhận định thay thế.'}</p>}
      {facts.length > 0 && <section className="analysis-copy"><h3>Chuyện gì đang xảy ra?</h3><ul>{facts.map((fact, i) => <li key={i}>{fact}</li>)}</ul></section>}
      {assessmentText && <section className="analysis-copy assessment-copy"><h3>Ảnh hưởng gì tới bạn?</h3><p>{assessmentText}</p></section>}
      {Boolean(actionItems?.length) && <section className="analysis-copy"><h3>Việc nên làm ngay</h3><ul>{actionItems?.map((item, i) => <li key={i}>{item}</li>)}</ul></section>}
      {suggestedRateDelta !== null && <Link className="detail-inline-link" href={`/survey?shockDelta=${encodeURIComponent(suggestedRateDelta)}&articleId=${encodeURIComponent(data.id)}`}>Mô phỏng cú sốc lãi suất {suggestedRateDelta} điểm phần trăm trong Khảo sát <ArrowUpRight size={14} aria-hidden="true" /></Link>}
    </section>

  </div>
}
