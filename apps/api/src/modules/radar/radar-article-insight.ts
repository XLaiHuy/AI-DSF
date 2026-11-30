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

export function redactArticlePii(value: string) {
  return maskPii(stripSpoofedBoundaryTags(value.normalize('NFC')), true)
    .replace(labeledIdentity, '$1: [ĐÃ CHE]')
    .replace(vietnameseFullName, name => name === 'Hồ Chí Minh' ? name : '[ĐÃ CHE]')
}

export function cleanArticleSummary(value: string) {
  const text = stripHiddenHtml(decodeArticleEntities(decodeArticleEntities(value))).replace(/<[^>]*>/g, ' ')
  return redactArticlePii(text).replace(/\s+/gu, ' ').trim().slice(0, 1200) || null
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

const english = new Set('a an the is are was were be been has have had will would should can could its their this these that those there with without from into about involving and or for of to by on in at as scam scams fraud risk market bank banks rate rates interest lending borrowing announces announced hike customers victims money costs authorities avoid never do not verify report reports affected'.split(' '))
const vietnamese = new Set('va la cua cho tren voi theo trong tu hay co dang duoc da moi nay nhung nhieu mot thi truong ngan hang lai suat rui ro lua dao khoan vay anh huong kiem tra phan tich du kien khong nen chua tin da viec muc nguon'.split(' '))
const vietnameseLetters = /[ăâđêôơưạảấầẩẫậắằẳẵặẹẻẽếềểễệỉĩịọỏốồổỗộớờởỡợụủũứừửữựỳỵỷỹ]/iu

export function looksEnglishAnalysis(facts: readonly string[], text: string, actions: readonly string[] = []) {
  return [...facts, text, ...actions].some(line => {
    const words = line.toLowerCase().match(/\p{L}+/gu) ?? []
    const englishWords = words.filter(word => english.has(word)).length
    const vietnameseWords = words.filter(word => vietnamese.has(word.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd'))).length
    if (!words.length) return false
    if (englishWords >= 2 && englishWords > vietnameseWords && englishWords * 3 >= words.length) return true
    return !vietnameseLetters.test(line.normalize('NFC')) && vietnameseWords === 0
  })
}
