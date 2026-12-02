import { BadRequestException } from '@nestjs/common'
import { normalizeVietnamese } from './data/trusted-institutions'

export function selectPdfRasterPages(pages: readonly string[], budget: number, forceRaster: boolean) {
  const priority = /\b(?:lai suat|muc lai|lai trong han|lai qua han|phat (?:tra )?cham(?: tra)?|tra no truoc han|tat toan|phi (?:quan ly|dich vu|bao hiem|phat)|thang uu dai|phuong phap tinh lai)\b/g
  const details = /\b(?:du no|thoi gian an han|lich tra no|tien goc|bao hiem)\b/u
  return pages.map((text, index) => {
    const normalized = normalizeVietnamese(text)
    const matches = new Set(Array.from(normalized.matchAll(priority), match => match[0])).size
    const hasRate = /\d\s*%/u.test(text)
    const short = text.replace(/\s/gu, '').length < 80
    return { number: index + 1, score: matches ? matches + Number(hasRate) * 3 + 3 : details.test(normalized) ? 2 : short || forceRaster ? 1 : 0 }
  }).filter(page => page.score > 0).sort((a, b) => b.score - a.score || a.number - b.number)
    .slice(0, Math.max(0, budget)).map(page => page.number)
}

function invalidPdf() {
  return new BadRequestException({
    errorCode: 'ERR_INVALID_FILE_MAGIC', message: 'Không thể đọc tệp PDF. Hãy kiểm tra định dạng và bỏ mật khẩu nếu có.',
  })
}

export async function extractPdf(input: Buffer | readonly Buffer[], maxPages: number, rasterBudget = maxPages, forceRaster = false, signal?: AbortSignal) {
  signal?.throwIfAborted()
  const buffers = Buffer.isBuffer(input) ? [input] : input
  if (!buffers.length) return { text: '', documentsText: [], images: [] }
  const { extractText, getDocumentProxy, renderPageAsImage } = await import('unpdf')
  const sources: Uint8Array[] = []
  const documents: Awaited<ReturnType<typeof getDocumentProxy>>[] = []
  const images: Buffer[] = []
  try {
    const text: string[] = []
    const pages: { text: string; documentIndex: number; pageNumber: number }[] = []
    for (const buffer of buffers) {
      signal?.throwIfAborted()
      const bytes = Uint8Array.from(buffer)
      sources.push(bytes)
      const doc = await getDocumentProxy(bytes, { stopAtErrors: true, maxImageSize: 25_000_000, enableXfa: false, verbosity: 0 })
      const documentIndex = documents.push(doc) - 1
      signal?.throwIfAborted()
      if (doc.numPages > maxPages) throw new BadRequestException({
        errorCode: 'ERR_PDF_PAGE_LIMIT', message: 'Mỗi tệp PDF phải có tối đa ' + maxPages + ' trang.',
      })
      const extracted = await extractText(doc)
      text.push(extracted.text.join('\n').trim())
      extracted.text.forEach((pageText, index) => pages.push({ text: pageText, documentIndex, pageNumber: index + 1 }))
    }
    for (const number of selectPdfRasterPages(pages.map(page => page.text), rasterBudget, forceRaster)) {
      signal?.throwIfAborted()
      const { documentIndex, pageNumber } = pages[number - 1]
      const doc = documents[documentIndex]
      const page = await doc.getPage(pageNumber)
      signal?.throwIfAborted()
      const { width, height } = page.getViewport({ scale: 1 })
      const scale = Math.min(2, 1800 / Math.max(width, height))
      const raster = await renderPageAsImage(doc, pageNumber, { scale, canvasImport: () => import('@napi-rs/canvas') })
      images.push(Buffer.from(raster.buffer, raster.byteOffset, raster.byteLength))
    }
    return { text: text.filter(Boolean).join('\n'), documentsText: text, images }
  } catch (error) {
    for (const image of images) image.fill(0)
    if (error instanceof BadRequestException) throw error
    throw invalidPdf()
  } finally {
    const cleanup = await Promise.allSettled(documents.map(doc => doc.loadingTask.destroy()))
    // PDF.js can transfer and detach its input view.
    for (const bytes of sources) if (bytes.byteLength > 0) bytes.fill(0)
    if (signal?.aborted || cleanup.some(result => result.status === 'rejected')) {
      for (const image of images) image.fill(0)
      signal?.throwIfAborted()
      throw invalidPdf()
    }
  }
}
