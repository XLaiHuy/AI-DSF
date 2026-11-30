import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { createRequire } from 'node:module'
import { chromium } from '@playwright/test'
import { parseLoanRateEvidence } from './bank-parsers/index.mjs'

const require = createRequire(import.meta.url)
const { parse } = require(resolve('apps/api/node_modules/yaml'))
const root = process.cwd()
const args = process.argv.slice(2)
if (args.length && (args.length !== 2 || args[0] !== '--out' || !args[1])) {
  throw new Error('Usage: pnpm crawl:loan-rates [--out <path>]')
}
const config = parse(await readFile(resolve(root, 'config/loan-rate-sources.yaml'), 'utf8'))
const { products } = JSON.parse(await readFile(resolve(root, 'config/loan-rate-snapshot.json'), 'utf8'))
const crawledAt = new Date().toISOString()
const linkKeywords = /vay|vốn|tiêu dùng|tín dụng|mua nhà|nhà ở|bất động sản|mua xe|ô tô|kinh doanh|thế chấp|cầm cố/iu
const categoryKeywords = [
  ['HOME_LOAN', /mua nhà|nhà ở|bất động sản|xây dựng|sửa chữa nhà/iu],
  ['AUTO_LOAN', /mua ô tô|mua xe|ô tô/iu],
  ['BUSINESS_LOAN', /sản xuất kinh doanh|kinh doanh|hộ kinh doanh/iu],
  ['UNSECURED_LOAN', /tín chấp|không tài sản bảo đảm|tiêu dùng/iu],
  ['SECURED_LOAN', /thế chấp|tài sản bảo đảm|cầm cố/iu],
]

function categories(text) { return categoryKeywords.filter(([, pattern]) => pattern.test(text)).map(([category]) => category) }
const normalizeSourceHost = url => url.hostname.replace(/^www\./u, '')
function sourceAllowed(input, base) {
  const url = URL.parse(input)
  return url?.protocol === 'https:' && !url.username && !url.password && !url.port && normalizeSourceHost(url) === normalizeSourceHost(base)
}

function evidence(text, page, source) {
  const candidates = parseLoanRateEvidence(text, { ...source, sourceUrl: page.url }, page.tables)
  const url = new URL(page.url)
  const existing = products.find(product => product.institutionCode === source.institutionCode &&
    sourceAllowed(product.sourceUrl, url) && new URL(product.sourceUrl).pathname === url.pathname)
  return candidates.map(proposal => ({ ...proposal, observedAt: crawledAt, diffSummaryJson: [...proposal.diffSummaryJson, ...(existing ? [
    `Danh mục hiện có ${existing.nominalRateMin}–${existing.nominalRateMax}%/năm.`,
    `Bằng chứng mới ${proposal.rateRange.minPct}–${proposal.rateRange.maxPct}%${proposal.rateUnit === 'YEAR' ? '/năm' : proposal.rateUnit === 'MONTH' ? '/tháng' : ', chưa rõ kỳ tính'}.`,
  ] : ['Chưa ghép được trích dẫn với một gói trong danh mục.'])] }))
}
async function openPage(page, url) {
  let response
  try { response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 20_000 }) } catch (firstError) {
    if (!String(firstError).includes('HTTP2') && !String(firstError).includes('ERR_')) throw firstError
    response = await page.goto(url, { waitUntil: 'commit', timeout: 20_000 })
  }
  await page.waitForTimeout(1_000)
  const status = response?.status() ?? null
  if (!response || status >= 400) throw new Error(`HTTP ${status ?? 'NO_RESPONSE'}`)
  if (!sourceAllowed(page.url(), new URL(url))) throw new Error('Redirect outside the configured source')
  const tables = await page.locator('table:visible').evaluateAll(elements => elements.slice(0, 40).map(table =>
    Array.from(table.rows).slice(0, 70).map(row => Array.from(row.cells).slice(0, 16).map(cell =>
      cell.innerText.trim().normalize('NFC').slice(0, 800)))))
  return { url: page.url(), status, title: await page.title(), text: await page.locator('body').innerText({ timeout: 5_000 }), tables }
}
async function discoverLinks(page, baseUrl) {
  const base = new URL(baseUrl)
  const links = await page.locator('a[href]').evaluateAll((anchors) => anchors.map((anchor) => ({ href: anchor.href, text: anchor.textContent ?? '' })))
  return links.map((link) => ({ ...link, href: new URL(link.href, base).toString() }))
    .filter((link) => sourceAllowed(link.href, base) && linkKeywords.test(`${link.text} ${link.href}`))
    .filter((link, index, all) => all.findIndex((candidate) => candidate.href.split('#')[0] === link.href.split('#')[0]) === index)
    .filter((link) => link.href.split('#')[0] !== baseUrl.split('#')[0])
    .slice(0, 8)
}

const browser = await chromium.launch({ headless: true })
const context = await browser.newContext({ userAgent: 'FinCopilotLoanRateCrawler/1.0 (+project review; no anti-bot bypass)', locale: 'vi-VN' })
const results = []
try {
  for (const source of config.sources ?? []) {
    const startedAt = Date.now(); const page = await context.newPage()
    try {
      const landing = await openPage(page, source.endpointUrl)
      const links = await discoverLinks(page, source.endpointUrl)
      const pages = [landing]
      for (const link of links) {
        const detail = await context.newPage()
        try { pages.push(await openPage(detail, link.href)) } catch { /* keep the landing page result */ } finally { await detail.close() }
        await new Promise((delay) => setTimeout(delay, 700))
      }
      const candidates = pages.flatMap((item) => evidence(item.text, item, source))
      results.push({ sourceKey: source.sourceKey, institutionCode: source.institutionCode, institutionName: source.institutionName, sourceUrl: source.endpointUrl, crawledAt, status: 'PENDING_REVIEW', httpStatus: landing.status, title: landing.title, discoveredLinks: links.map((link) => ({ text: link.text.trim(), url: link.href })), categories: categories(pages.map((item) => item.text).join(' ')), candidates: candidates.slice(0, 50), pagesCrawled: pages.length, durationMs: Date.now() - startedAt })
    } catch (error) {
      results.push({ sourceKey: source.sourceKey, institutionCode: source.institutionCode, institutionName: source.institutionName, sourceUrl: source.endpointUrl, crawledAt, status: 'UNAVAILABLE', error: error instanceof Error ? error.message : String(error), candidates: [], pagesCrawled: 0, durationMs: Date.now() - startedAt })
    } finally { await page.close(); await new Promise((delay) => setTimeout(delay, 1_000)) }
  }
} finally { await context.close(); await browser.close() }

console.error(`Loan-rate detail crawl complete: ${results.length} sources`)
for (const result of results) console.error(`${result.institutionName}: ${result.status}${result.candidates?.length ? `, ${result.candidates.length} candidates` : ''}`)
const proposals = results.flatMap(result => result.candidates)
const output = JSON.stringify({ crawledAt, status: 'PENDING_REVIEW', results, proposals }, null, 2) + '\n'
if (args[1]) await writeFile(resolve(root, args[1]), output, 'utf8')
else process.stdout.write(output)
