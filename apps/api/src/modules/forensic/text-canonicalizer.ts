import { stripZeroWidthAndBidi } from '../../common/untrusted-text'
import { normalizeVietnamese } from './data/trusted-institutions'
import { expandTeencode, type TeencodeAlias } from './forensic-prompt-guard'

export interface CanonicalizedText {
  raw: string
  defanged: string
  deobfuscated: string
  normalized: string
  obfuscatedSpanCount: number
  hasEvasionObfuscation: boolean
  expandedGlossary: string
}

const compoundWords: readonly [RegExp, string][] = [
  [/\bdongbang\b/g, 'dong bang'],
  [/\bmokhoa\b/g, 'mo khoa'],
  [/\bchplay\b/g, 'ch play'],
  [/\bdanhba\b/g, 'danh ba'],
  [/\bbaolanh\b/g, 'bao lanh'],
  [/\bbaono\b/g, 'bao no'],
  [/\bnoxau\b/g, 'no xau'],
  [/\bxoano\b/g, 'xoa no'],
  [/\bchuyenkhoan\b/g, 'chuyen khoan'],
  [/\bkhongthamdinh\b/g, 'khong tham dinh'],
]

const domainPairs = new Set(['ly', 'co', 'io', 'ai', 'me', 'tv', 'vn', 'to', 'us', 'uk', 'cc', 'gg'])
const benignPairs = new Set(['eg', 'ie', 'vs', 'mr', 'ms', 'dr', 'tp', 'hn'])

function restoreDefangedLinks(text: string) {
  return text
    .replace(/\bhxxps:\/\//giu, 'https://')
    .replace(/\bhxxp:\/\//giu, 'http://')
    .replace(/\[:\]/g, ':')
    .replace(/(?:^|(?<=[\w/-]))(?:\[\.\]|\(\.\)|\[dot\]|\(dot\))(?=[a-z\d])/giu, '.')
    .replace(/\bO(?=\d{2,}[a-z\d]*\b)/g, '0')
    .replace(/(\d)O(?=(?:tr|k|m|d|đ|\d)\b)/giu, '$10')
}

function deinterleaveAndClean(text: string) {
  let spans = 0
  // Strip emojis/pictographs inserted inside a word (`V⚡A⚡Y⚡`), then drop decorative emojis.
  let out = text.replace(/(?<=\p{L})[\p{Extended_Pictographic}\p{So}\uFE0F]+(?=\p{L})/gu, () => {
    spans += 1
    return ''
  }).replace(/[\p{Extended_Pictographic}\uFE0F]/gu, ' ')

  // Collapse 3+ single letters interleaved with '.', '/', '-', '_', '*', '•', '·' (e.g. H.ỗ, t.r.ợ, X/o/a, C-I-C, a.p.k).
  out = out.replace(/(?:^|(?<=[\s,;:()\[\]!?."']))(\p{L}(?:[./\-_*•·]\p{L}){2,})(?=$|[\s,;:()\[\]!?.])/gu, (match) => {
    spans += 1
    return match.replace(/[./\-_*•·]/g, '')
  })

  // Collapse 2-letter separated tokens like `c.k`, `g.n`, `n.x`, `I.b`, `Z-L`, `b.a`, `n.o`, `n.ợ`.
  out = out.replace(/(?:^|(?<=[\s,;:()\[\]!?]))(\p{L})([./\-_*•·])(\p{L})(?=$|[\s,;:()\[\]!?.])/gu, (full, a: string, sep: string, b: string) => {
    const pair = normalizeVietnamese(a + b).replace(/\s+/g, '')
    if (sep === '.' && (domainPairs.has(b.toLowerCase()) || benignPairs.has(pair))) return full
    if (sep === '/' && a.length === 1 && b.length === 1 && !['n', 'x', 'g', 'c'].includes(a.toLowerCase())) return full
    spans += 1
    return a + b
  })

  // Collapse space-separated single-letter runs of >= 3 letters (`d o n g b a n g`, `S T K`, `c h u y e n`, `m o k h o a`).
  out = out.replace(/(?:^|(?<=\s))(\p{L}(?:[ \t]+\p{L}){2,})(?=$|[\s,.;:!?])/gu, (match) => {
    spans += 1
    return match.replace(/[ \t]+/g, '')
  })

  return { text: out, spans }
}

function decodeLeetspeakTokens(text: string) {
  let spans = 0
  // Never rewrite inside URLs or standard amounts/codes (`50tr`, `10p`, `24h`, `HD99281`, `0xabc`).
  const out = text.replace(/https?:\/\/\S+|(?<![\w./-])([a-zA-Z0-9]+)(?![\w./-])/gu, (full, word?: string) => {
    if (!word) return full
    if (!/[a-zA-Z]/.test(word) || !/[0134]/.test(word)) return full
    if (/^\d+(?:[a-z]{1,4}|x+)$/i.test(word)) return full
    if (/^\d+tr\d+$/i.test(word)) return full
    if (/^0x[0-9a-f]+$/i.test(word)) return full
    if (/^(?:hd|hs|v|f|q|p|t|m|b|l|g|nhom|loi|ma)\d+$/i.test(word)) return full
    if (/^(?:vneid|utf8|iso9001|web3|oauth2|tls13|ipv4|ipv6|sha256|cic)$/i.test(word)) return full
    spans += 1
    return word.replace(/0/g, 'o').replace(/1/g, 'i').replace(/3/g, 'e').replace(/4/g, 'a')
  })
  return { text: out, spans }
}

function normalizeSlangAndTypos(plain: string) {
  let out = plain
  for (const [pattern, replacement] of compoundWords) {
    out = out.replace(pattern, replacement)
  }
  return out
    .replace(/\b(\d+(?:[.,]\d+)?)\s*cu\b/g, '$1 trieu')
    .replace(/\bgn\b/g, 'giai ngan')
    .replace(/\bnx\b/g, 'no xau')
    .replace(/\bzl\b/g, 'zalo')
    .replace(/\b(?:ib|dm)\b/g, 'inbox')
    .replace(/\bcuk mung\b/g, 'chuc mung')
    .replace(/\bkhoan vai\b/g, 'khoan vay')
    .replace(/\blai xuaat\b/g, 'lai suat')
    .replace(/\bapp(?: |\s)+c[aả]i(?: |\s)+apk\b/g, 'app apk')
    .replace(/\s+/g, ' ')
    .trim()
}

export function canonicalizeForensicText(raw: string, aliases: readonly TeencodeAlias[] = []): CanonicalizedText {
  const nfkc = stripZeroWidthAndBidi(raw).normalize('NFKC')
  const defanged = restoreDefangedLinks(nfkc)
  const deinterleaved = deinterleaveAndClean(defanged)
  const leetspeak = decodeLeetspeakTokens(deinterleaved.text)
  const { normalized: teencodeNormalized, glossary } = expandTeencode(leetspeak.text, aliases)
  const normalized = normalizeSlangAndTypos(normalizeVietnamese(teencodeNormalized))
  const obfuscatedSpanCount = deinterleaved.spans + leetspeak.spans
  return {
    raw,
    defanged,
    deobfuscated: leetspeak.text,
    normalized,
    obfuscatedSpanCount,
    hasEvasionObfuscation: obfuscatedSpanCount >= 2,
    expandedGlossary: glossary,
  }
}
