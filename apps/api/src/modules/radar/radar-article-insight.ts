import { maskPii } from '../../common/pii-masker'
import { stripSpoofedBoundaryTags } from '../../common/untrusted-text'

const namedEntities: Record<string, string> = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ' }

export function decodeArticleEntities(value: string) {
  return value.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (entity, code: string) => {
      const folded = code.toLowerCase()
      if (!folded.startsWith('#')) return namedEntities[folded] ?? entity
      const point = folded.startsWith('#x') ? Number.parseInt(folded.slice(2), 16) : Number(folded.slice(1))
      return point > 0 && point <= 0x10ffff && (point < 0xd800 || point > 0xdfff) ? String.fromCodePoint(point) : ' '
    })
}

function stripHiddenHtml(value: string) {
  return value.replace(/<!--[\s\S]*?-->|<(script|style|template|noscript)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ')
}

const labeledIdentity = /(?<!\p{L})(họ(?:\s+và)?\s+tên|tên\s+người\s+vay|địa\s+chỉ(?:\s+(?:cư\s+trú|nhà\s+riêng|thường\s+trú|tạm\s+trú))?)\s*[:=]\s*[^.!?;\r\n]+/giu
const vietnameseFullName = /(?<!\p{L})(?:Nguyễn|Trần|Lê|Phạm|Hoàng|Huỳnh|Phan|Vũ|Võ|Đặng|Bùi|Đỗ|Hồ|Ngô|Dương|Lý|Đào|Đinh|Lưu|Mai|Trương|Tạ)(?:[ \t]+\p{Lu}\p{Ll}{1,}){2,4}(?!\p{L})/gu

type ArticlePiiOptions = { maskNames?: boolean }

export function redactArticlePii(value: string, options?: ArticlePiiOptions) {
  const masked = maskPii(stripSpoofedBoundaryTags(value.normalize('NFC')), true)
    .replace(labeledIdentity, '$1: [ĐÃ CHE]')
  return options?.maskNames === false ? masked
    : masked.replace(vietnameseFullName, name => name === 'Hồ Chí Minh' ? name : '[ĐÃ CHE]')
}

export function cleanArticleSummary(value: string, { maskNames = false }: ArticlePiiOptions = {}) {
  const text = stripHiddenHtml(decodeArticleEntities(decodeArticleEntities(value))).replace(/<[^>]*>/g, ' ')
  return redactArticlePii(text, { maskNames }).replace(/\s+/gu, ' ').trim().slice(0, 1200) || null
}

function stripNoiseBlocks(value: string) {
  return value.replace(
    /<!--[\s\S]*?-->|<(script|style|template|noscript|header|nav|footer|aside|form|figcaption)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,
    ' ',
  )
}

function extractParagraphs(scope: string): string {
  const paragraphs: string[] = []
  for (const [, inner] of scope.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p\s*>/gi)) {
    const text = decodeArticleEntities(decodeArticleEntities(inner))
      .replace(/<[^>]*>/g, ' ')
      .replace(/\s+/gu, ' ')
      .trim()
    if (text.length >= 25 && paragraphs[paragraphs.length - 1] !== text) {
      paragraphs.push(text)
    }
  }
  return paragraphs.join('\n')
}

export function extractArticleExcerpt(html: string, maxChars = 5_000): string | null {
  const cleaned = stripNoiseBlocks(html)
  const articleScope = /<article\b[^>]*>([\s\S]*?)<\/article\s*>/i.exec(cleaned)?.[1]
  const mainScope = /<main\b[^>]*>([\s\S]*?)<\/main\s*>/i.exec(cleaned)?.[1]
  const articleText = articleScope ? extractParagraphs(articleScope) : ''
  const mainText = mainScope ? extractParagraphs(mainScope) : ''
  const cleanedText = extractParagraphs(cleaned)
  const raw = articleText.length >= 350
    ? articleText
    : mainText.length >= 200
      ? mainText
      : cleanedText.length >= 200
        ? cleanedText
        : (articleText || mainText || cleanedText || decodeArticleEntities(decodeArticleEntities(articleScope ?? mainScope ?? cleaned))
            .replace(/<[^>]*>/g, ' ')
            .replace(/\s+/gu, ' ')
            .trim())
  if (!raw) return null
  const redacted = redactArticlePii(raw, { maskNames: false })
    .replace(/[ \t]+\n|\n[ \t]+/gu, '\n')
    .replace(/\n{2,}/gu, '\n')
    .replace(/[ \t]{2,}/gu, ' ')
    .trim()
  if (!redacted) return null
  if (redacted.length <= maxChars) return redacted
  const truncated = redacted.slice(0, maxChars)
  const boundary = Math.max(truncated.lastIndexOf('\n'), truncated.lastIndexOf(' '))
  return (boundary > maxChars - 120 ? truncated.slice(0, boundary) : truncated).trimEnd()
}

export function extractArticleMetaSummary(html: string) {
  const head = /<head\b[^>]*>([\s\S]*?)<\/head\s*>/i.exec(html)?.[1] ?? html
  let openGraph: string | null = null
  for (const [tag] of stripHiddenHtml(head).matchAll(/<meta\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi)) {
    const attrs = new Map(Array.from(tag.matchAll(/\s([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gu),
      ([, name, double, single, bare]) => [name.toLowerCase(), double ?? single ?? bare]))
    const key = (attrs.get('name') ?? attrs.get('property'))?.toLowerCase()
    if (key !== 'description' && key !== 'og:description') continue
    const summary = cleanArticleSummary(attrs.get('content') ?? '')
    if (summary && key === 'description') return summary
    openGraph ??= summary
  }
  return openGraph
}

const english = new Set('the is are was were been has have had will would should could its their this that these those there with without from into about involving and for of by as scam scams fraud risk market bank banks rate rates interest lending borrowing announces announced hike customers victims money costs authorities avoid never verify report reports affected yields lenders across during adjusted commercial'.split(' '))
const vietnamese = new Set('va la cua cho tren voi theo trong tu hay co dang duoc da moi nay nhung nhieu mot thi truong ngan hang lai suat rui ro lua dao khoan vay anh huong kiem tra phan tich du kien khong nen chua tin da viec muc nguon tai chinh chinh sach quy thu phi bao cao an ninh cong an'.split(' '))
const vietnameseLetters = /[àáãạảăằắẳẵặâầấẩẫậèéẹẻẽêềếểễệìíĩỉịòóõọỏôồốổỗộơờớởỡợùúũụủưừứửữựỳýỵỷỹđ]/iu
const properPlaces = /\b(?:Việt\s+Nam|Hồ\s+Chí\s+Minh|Hà\s+Nội|Đà\s+Nẵng)\b/giu

export function looksEnglishAnalysis(facts: readonly string[], text: string, actions: readonly string[] = []) {
  return [...facts, text, ...actions].some(line => {
    const words = line.toLowerCase().match(/\p{L}+/gu) ?? []
    const englishWords = words.filter(word => english.has(word)).length
    const vietnameseWords = words.filter(word => vietnamese.has(word.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd'))).length
    if (!words.length) return false
    if (englishWords >= 2 && englishWords > vietnameseWords && englishWords * 3 >= words.length) return true
    const strippedLine = vietnameseWords === 0 ? line.normalize('NFC').replace(properPlaces, '') : line.normalize('NFC')
    return !vietnameseLetters.test(strippedLine) && vietnameseWords === 0
  })
}
