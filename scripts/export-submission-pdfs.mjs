import { writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { chromium } from '@playwright/test'

const requireFromApi = createRequire(new URL('../apps/api/package.json', import.meta.url))
const { getDocumentProxy } = await import(pathToFileURL(requireFromApi.resolve('unpdf')).href)
const submission = new URL('../docs/submission/', import.meta.url)
const documents = [
  { basename: 'HuongDanSuDung_FinCopilotAI_A4', pages: 1, settings: { format: 'A4' } },
  { basename: 'Slide_FinCopilotAI_MoMoTechContest2026', pages: 10, settings: { preferCSSPageSize: true } },
]

function liveUrlFromArgs(args) {
  if (!args.length) return null
  if (args.length !== 1 || !args[0].startsWith('--url=')) {
    throw new Error('Usage: node scripts/export-submission-pdfs.mjs [--url=https://your-domain]')
  }
  const value = args[0].slice('--url='.length)
  const url = URL.parse(value)
  if (!url || url.protocol !== 'https:' || url.username || url.password) {
    throw new Error('The live URL must use HTTPS and contain no embedded credentials.')
  }
  return url.href
}

const liveUrl = liveUrlFromArgs(process.argv.slice(2))
const browser = await chromium.launch()
try {
  const page = await browser.newPage()
  const exports = []
  for (const { basename, pages, settings } of documents) {
    await page.goto(new URL(basename + '.html', submission).href, { waitUntil: 'load' })
    if (liveUrl) {
      await page.locator('[data-live-url]').evaluate((anchor, url) => {
        anchor.setAttribute('href', url)
        const label = anchor.querySelector('code') ?? anchor
        label.textContent = url
        anchor.parentElement?.querySelector('[data-url-placeholder]')?.remove()
      }, liveUrl)
    }
    await page.evaluate(() => document.fonts.ready)
    const pdf = await page.pdf({ ...settings, printBackground: true })
    const document = await getDocumentProxy(new Uint8Array(pdf))
    const actualPages = document.numPages
    await document.loadingTask.destroy()
    if (actualPages !== pages) {
      throw new Error(basename + '.pdf has ' + actualPages + ' pages. Expected ' + pages + '.')
    }
    exports.push({ basename, pdf, pages })
  }
  for (const { basename, pdf, pages } of exports) {
    await writeFile(new URL(basename + '.pdf', submission), pdf)
    console.log(basename + '.pdf: ' + pages + (pages === 1 ? ' page' : ' pages'))
  }
} finally {
  await browser.close()
}
