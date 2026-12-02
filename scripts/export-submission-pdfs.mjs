import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from '@playwright/test'

const requireFromApi = createRequire(new URL('../apps/api/package.json', import.meta.url))
const requireFromWeb = createRequire(new URL('../apps/web/package.json', import.meta.url))
const { getDocumentProxy, renderPageAsImage } = await import(pathToFileURL(requireFromApi.resolve('unpdf')).href)
const canvasModuleUrl = pathToFileURL(requireFromApi.resolve('@napi-rs/canvas')).href

const submission = new URL('../docs/submission/', import.meta.url)
const documents = [
  { basename: 'HuongDanSuDung_FinCopilotAI_A4', prefix: 'a4', pages: 1, settings: { format: 'A4' } },
  { basename: 'Slide_FinCopilotAI_MoMoTechContest2026', prefix: 'slide', pages: 10, settings: { preferCSSPageSize: true } },
]

function parseArgs(args) {
  let liveUrl = null
  let previewsDir = null
  for (const arg of args) {
    if (arg.startsWith('--url=')) {
      const value = arg.slice('--url='.length)
      const url = URL.parse(value)
      if (!url || url.protocol !== 'https:' || url.username || url.password) {
        throw new Error('The live URL must use HTTPS and contain no embedded credentials.')
      }
      liveUrl = url.href.replace(/\/$/, '')
    } else if (arg.startsWith('--previews-dir=')) {
      previewsDir = resolve(arg.slice('--previews-dir='.length))
    } else {
      throw new Error('Usage: node scripts/export-submission-pdfs.mjs [--url=https://your-domain] [--previews-dir=./dir]')
    }
  }
  return { liveUrl, previewsDir }
}

async function loadFontStyles() {
  const fontSpecs = [
    '@fontsource-variable/newsreader/index.css',
    '@fontsource/be-vietnam-pro/400.css',
    '@fontsource/be-vietnam-pro/500.css',
    '@fontsource/be-vietnam-pro/600.css',
    '@fontsource/be-vietnam-pro/700.css',
    '@fontsource/jetbrains-mono/400.css',
    '@fontsource/jetbrains-mono/500.css',
    '@fontsource/jetbrains-mono/600.css',
    '@fontsource/jetbrains-mono/700.css',
  ]
  const chunks = []
  for (const spec of fontSpecs) {
    const cssPath = requireFromWeb.resolve(spec)
    const dir = dirname(cssPath)
    let css = await readFile(cssPath, 'utf8')
    const matches = [...css.matchAll(/url\((['"]?)(\.\/files\/[^)'"]+\.woff2)\1\)/g)]
    for (const [full, , rel] of matches) {
      const data = (await readFile(resolve(dir, rel))).toString('base64')
      css = css.replace(full, `url("data:font/woff2;base64,${data}")`)
    }
    chunks.push(css)
  }
  return chunks.join('\n')
}

const { liveUrl, previewsDir } = parseArgs(process.argv.slice(2))
const offlineFontsCss = await loadFontStyles()
const browser = await chromium.launch({ args: ['--font-render-hinting=none'] })
try {
  const page = await browser.newPage()
  const exports = []
  for (const { basename, prefix, pages, settings } of documents) {
    await page.goto(new URL(basename + '.html', submission).href, { waitUntil: 'load' })
    await page.addStyleTag({ content: offlineFontsCss })
    if (liveUrl) {
      await page.locator('[data-live-url]').evaluateAll((anchors, url) => {
        for (const anchor of anchors) {
          anchor.setAttribute('href', url)
          const label = anchor.querySelector('code') ?? anchor
          label.textContent = url
          anchor.parentElement?.querySelector('[data-url-placeholder]')?.remove()
        }
      }, liveUrl)
    }
    await page.evaluate(async () => {
      await document.fonts.ready
      const imgs = Array.from(document.querySelectorAll('img'))
      await Promise.all(imgs.map(img => img.complete ? Promise.resolve() : new Promise((res, rej) => {
        img.addEventListener('load', res, { once: true })
        img.addEventListener('error', rej, { once: true })
      })))
      const broken = imgs.filter(img => !img.complete || img.naturalWidth === 0).map(img => img.getAttribute('src'))
      if (broken.length) throw new Error('Broken images: ' + broken.join(', '))
    })
    const pdf = await page.pdf({ ...settings, printBackground: true })
    const document = await getDocumentProxy(new Uint8Array(pdf))
    const actualPages = document.numPages
    if (actualPages !== pages) {
      await document.loadingTask.destroy()
      throw new Error(basename + '.pdf has ' + actualPages + ' pages. Expected ' + pages + '.')
    }
    if (previewsDir) {
      await mkdir(previewsDir, { recursive: true })
      for (let i = 1; i <= actualPages; i += 1) {
        const raster = await renderPageAsImage(document, i, {
          scale: 1.5,
          canvasImport: () => import(canvasModuleUrl),
        })
        await writeFile(resolve(previewsDir, `${prefix}-page-${i}.png`), Buffer.from(raster.buffer, raster.byteOffset, raster.byteLength))
      }
    }
    await document.loadingTask.destroy()
    exports.push({ basename, pdf, pages })
  }
  for (const { basename, pdf, pages } of exports) {
    await writeFile(new URL(basename + '.pdf', submission), pdf)
    console.log(basename + '.pdf: ' + pages + (pages === 1 ? ' page' : ' pages'))
  }
} finally {
  await browser.close()
}
