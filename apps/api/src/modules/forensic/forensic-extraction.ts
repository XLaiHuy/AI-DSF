import { AI_TASK_SCHEMAS, ExtractedContractTermsSchema, type AiTaskOutput, type ForensicAuditFields } from '@fincopilot/shared-types'
import Decimal from 'decimal.js'
import sharp from 'sharp'
import type { AiGatewayService } from '../ai-gateway/ai-gateway.service'
import { validateFiles } from './file-guard'
import { findLoanQuoteAmount, findLoanTerms, type LoanTerms } from './hard-rules.engine'
import { registeredInstitutionName } from './data/trusted-institutions'
import { inspectConditionalLoan } from './conditional-loan.parser'
import { extractPdf } from './pdf-extractor'
import { extractContractTermsFromText, findContractLenderHeaders, findContractLenderParty, normalizeContractText } from './contract-terms'
import { inspectForensicInput, stripZeroWidthAndBidi } from './forensic-prompt-guard'
import { maskForensicText } from './qr-evidence'
import { canonicalizeForensicText } from './text-canonicalizer'
import { decodeAnyQrs, findCryptoWallets, parseAnyQr } from './vietqr-parser'

type Vision = AiTaskOutput<'FORENSIC_VISION_EXTRACT'>
export type Upload = { buffer: Buffer }
export type ForensicExtractionObservation = {
  vision: Vision | null
  visionProvider: string | null
  visionNeeded: boolean
  imageCount: number
  pdfRasterCount: number
  decodedQrCount: number
}
const maxRasterizedPages = 8

async function prepareVisionImages(buffers: readonly Buffer[], maxImages = 8) {
  const images = await Promise.all(buffers.slice(0, maxImages).map(async (buffer) => {
    try {
      return await sharp(buffer, { limitInputPixels: 25_000_000 })
        .rotate().resize({ width: 1400, height: 1400, fit: 'inside', withoutEnlargement: true })
        .flatten({ background: 'white' }).jpeg({ quality: 80, mozjpeg: true }).toBuffer()
    } catch {
      return null
    }
  }))
  return images.filter((image) => image !== null)
}

function namedBeneficiary(text: string): string | null {
  const candidate = /(?:tài khoản cá nhân|chủ tài khoản)\s*:?\s*([^\n,.!?;()]{3,150})/iu.exec(text)?.[1].trim()
  return candidate && /^(?:\p{Lu}\p{L}*\s+){1,7}\p{Lu}\p{L}*$/u.test(candidate) ? candidate : null
}

export async function extractAuditEvidence(
  ai: AiGatewayService,
  fields: ForensicAuditFields,
  files: readonly Upload[],
  uploadMaxMb: number,
  pdfMaxPages: number,
  observe?: (observation: ForensicExtractionObservation) => void,
  signal?: AbortSignal,
) {
  const derivedImages: Buffer[] = []
  let visionImages: Buffer[] = []
  try {
    signal?.throwIfAborted()
    const kinds = validateFiles(files, uploadMaxMb)
    const images = files.filter((_, index) => kinds[index] !== 'PDF').map(({ buffer }) => buffer)
    const pdfs = files.filter((_, index) => kinds[index] === 'PDF')
    const manualQr = fields.rawQrString ? parseAnyQr(fields.rawQrString) : null
    const pastedQr = fields.rawText && fields.rawText.length <= 4096 && !fields.rawText.includes('\n')
      ? parseAnyQr(fields.rawText) : null
    const [qrExtraction, pdfExtraction] = await Promise.allSettled([
      Promise.all(images.map((image) => decodeAnyQrs(image).catch(() => []))),
      (async () => {
        const result = await extractPdf(pdfs.map(file => file.buffer), pdfMaxPages, maxRasterizedPages - images.length, Boolean(observe), signal)
        derivedImages.push(...result.images)
        return result
      })(),
    ])
    signal?.throwIfAborted()
    if (qrExtraction.status === 'rejected') throw qrExtraction.reason
    if (pdfExtraction.status === 'rejected') throw pdfExtraction.reason
    const pdfText = pdfExtraction.value
    const pdfQrs = await Promise.all(derivedImages.map((image) => decodeAnyQrs(image).catch(() => [])))
    signal?.throwIfAborted()
    const decodedQrs = [...qrExtraction.value.flat(), ...pdfQrs.flat()]
    const pastedWallets = findCryptoWallets(fields.rawText ?? '')
    const qrs = [...new Map([manualQr, pastedQr?.qrScheme !== 'UNKNOWN' ? pastedQr : null, ...decodedQrs, ...pastedWallets]
      .filter((qr) => qr !== null).map((qr) => [qr.raw, qr])).values()]
    let hasPromptTampering = false
    const isolate = (value: string) => {
      const inspection = inspectForensicInput(value)
      if (inspection.strippedControlSpans > 0) hasPromptTampering = true
      return inspection.sanitizedText
    }
    const safeQrs = qrs.map((qr) => ({ ...qr, purpose: qr.purpose ? isolate(qr.purpose) : qr.purpose }))
    const qrPurposes = safeQrs.flatMap((qr) => qr.crcValid && qr.purpose ? [qr.purpose] : [])
    const pastedText = pastedQr && pastedQr.qrScheme !== 'UNKNOWN' ? undefined : fields.rawText
    const assembledText = [pastedText, pdfText.text]
      .filter(Boolean).join('\n')
    const rawText = isolate(assembledText.slice(0, 50_000))
    const aiText = maskForensicText(stripZeroWidthAndBidi(rawText))
    const allImages = [...images, ...derivedImages]
    const flatLoan = findLoanTerms(rawText)
    const textLoan = inspectConditionalLoan(rawText)
    visionImages = await prepareVisionImages(allImages)
    signal?.throwIfAborted()
    const visionNeeded = allImages.length > 0 || (rawText.length > 120 && !flatLoan && !textLoan.spec && qrs.length === 0)
    const visionTask = 'FORENSIC_VISION_EXTRACT'
    const baseIntentText = maskForensicText(stripZeroWidthAndBidi([rawText, ...qrPurposes].join('\n'))).slice(0, 12_000)
    const canonicalIntent = canonicalizeForensicText(baseIntentText)
    const intentText = canonicalIntent.hasEvasionObfuscation
      ? `${baseIntentText}\n[Chuẩn hóa ký tự]: ${canonicalIntent.normalized}`.slice(0, 12_000)
      : baseIntentText
    const [visionResult, intentResult] = await Promise.allSettled([
      visionNeeded && (visionImages.length > 0 || aiText.length > 0)
        ? ai.generateWithProvider(visionTask, AI_TASK_SCHEMAS[visionTask], {
          text: observe && visionImages.length ? 'Trích dữ kiện từ các ảnh được cung cấp.' : aiText || 'Trích dữ kiện từ các ảnh được cung cấp.',
          images: visionImages,
        }, signal)
        : null,
      !intentText.trim() ? null : ai.classifyForensicIntent(intentText, signal),
    ])
    signal?.throwIfAborted()
    if (intentResult.status === 'rejected') throw intentResult.reason
    const vision = visionResult.status === 'fulfilled' ? visionResult.value : null
    const documentTranscript = vision?.output.documentTranscript ?? ''
    const safeTranscript = isolate(documentTranscript)
    const transcriptIntent = maskForensicText(safeTranscript || (observe ? 'Hồ sơ chỉ có tệp đính kèm.' : '')).slice(0, 12_000)
    const intentSignals = !intentText.trim()
      ? (transcriptIntent.trim() ? await ai.classifyForensicIntent(transcriptIntent, signal) : null)
      : intentResult.value
    signal?.throwIfAborted()
    observe?.({
      vision: vision?.output ?? null, visionProvider: vision?.provider ?? null, visionNeeded,
      imageCount: visionImages.length, pdfRasterCount: derivedImages.length, decodedQrCount: decodedQrs.length,
    })
    const normalizeQuote = (quote: string) => quote.normalize('NFC').replace(/\s+/g, ' ').trim()
    const normalizedText = normalizeQuote(aiText)
    const transcript = visionImages.length && safeTranscript ? normalizeQuote(safeTranscript) : ''
    const supportsQuote = (quote: string) => {
      const normalized = normalizeQuote(quote)
      return Boolean(normalized && isolate(quote) === quote && (normalizedText.includes(normalized) || transcript.includes(normalized)))
    }
    const facts = vision?.output && { ...vision.output, ratePhases: vision.output.ratePhases?.slice(0, 30) ?? null }
    const beneficiary = facts?.visionBeneficiaryName
    const beneficiaryName = namedBeneficiary(rawText) ?? (beneficiary && supportsQuote(beneficiary.evidenceQuote) &&
      beneficiary.evidenceQuote.includes(beneficiary.value) ? beneficiary.value.trim() : null)
    const entity = facts?.claimedEntityName
    const organizationContext = /công ty|tổ chức|ngân hàng|công an|cơ quan|quỹ đầu tư|đại diện|nhân viên|bên cho vay|bên cho mượn/iu
    const payeeLabel = /tài khoản cá nhân|ngân hàng (?:của |bên )?(?:nhận|thụ hưởng)|tên ngân hàng|logo ví/iu
    const extractedEntity = entity && supportsQuote(entity.evidenceQuote) &&
      entity.evidenceQuote.includes(entity.value) && organizationContext.test(entity.evidenceQuote) &&
      !payeeLabel.test(entity.evidenceQuote) ? entity.value : null
    const quotes = facts
      ? facts.redFlagPhrases.map(({ evidenceQuote }) => evidenceQuote)
        .concat(facts.upfrontFees.map(({ evidenceQuote }) => evidenceQuote))
        .filter(supportsQuote)
      : []
    // Second-pass claims must match text, QR evidence, or a quote already transcribed from the image.
    const visionQuotes = [facts?.nominalAmountEvidenceQuote, facts?.termMonths?.evidenceQuote, facts?.quotedRatePct?.evidenceQuote]
      .filter((quote): quote is string => Boolean(quote && supportsQuote(quote)))
    const contractSources = [pastedText, ...pdfText.documentsText].flatMap(source =>
      source ? [inspectForensicInput(source).sanitizedText] : [])
    const sourceTerms = contractSources.map(extractContractTermsFromText)
    const modelTerms = facts?.contractTerms
    if (transcript && modelTerms) {
      const parsedTranscript = extractContractTermsFromText(safeTranscript)
      const verified = Object.entries(parsedTranscript).filter(([key, parsed]) => {
        const candidate = modelTerms[key as keyof typeof modelTerms]
        if (!parsed || !candidate) return false
        const quote = typeof candidate === 'string' ? candidate : candidate.evidenceQuote
        const fullClause = typeof parsed === 'string' ? parsed : parsed.evidenceQuote
        return supportsQuote(quote) && transcript.includes(normalizeQuote(quote)) && normalizeQuote(fullClause).includes(normalizeQuote(quote))
      })
      sourceTerms.push(ExtractedContractTermsSchema.parse(Object.fromEntries(verified)))
    }
    const extractedContractTerms = ExtractedContractTermsSchema.parse(Object.fromEntries(Object.keys(ExtractedContractTermsSchema.shape).flatMap(field => {
      const candidates = sourceTerms.flatMap(terms => {
        const term = terms[field as keyof typeof terms]
        if (term == null) return []
        const value = typeof term === 'string' ? normalizeQuote(term) : 'basis' in term ? [term.value, term.basis] : term.value
        return [[JSON.stringify(value), term] as const]
      })
      const first = candidates[0]
      return first && candidates.every(([value]) => value === first[0]) ? [[field, first[1]]] : []
    })))
    const contractParties = new Map([...contractSources.flatMap(findContractLenderParty), ...(transcript ? findContractLenderParty(safeTranscript) : [])]
      .map(name => [registeredInstitutionName(name) ?? normalizeContractText(name), name]))
    const [contractParty] = contractParties.size === 1 ? contractParties.values() : []
    const visualSchedule = facts && groundVisualSchedule(facts, supportsQuote)
    const conditionalLoan = textLoan.spec ? textLoan : {
      spec: visualSchedule ? visualSchedule.spec : null,
      conditionalQuote: textLoan.conditionalQuote ?? (visualSchedule ? visualSchedule.conditionalQuote : undefined),
      floatingQuote: textLoan.floatingQuote ?? (visualSchedule ? visualSchedule.floatingQuote : undefined),
      insuranceQuote: textLoan.insuranceQuote ?? (visualSchedule ? visualSchedule.insuranceQuote : undefined),
    }
    const transcriptForEvidence = visionImages.length && safeTranscript ? safeTranscript : (safeTranscript !== documentTranscript ? safeTranscript : '')
    return {
      claimedEntityName: (fields.claimedEntityName ? isolate(fields.claimedEntityName) : extractedEntity)?.slice(0, 200) ?? null,
      beneficiaryName,
      evidence: [rawText, ...quotes, ...qrPurposes, transcriptForEvidence].filter(Boolean),
      visionQuotes: [...visionQuotes, ...[
        conditionalLoan.conditionalQuote, conditionalLoan.floatingQuote, conditionalLoan.insuranceQuote,
        ...(conditionalLoan.spec?.ratePhases.map(({ evidenceQuote }) => evidenceQuote) ?? []),
      ].filter((quote): quote is string => Boolean(quote))],
      hasVisionRedFlags: facts?.redFlagPhrases.some(({ evidenceQuote }) => supportsQuote(evidenceQuote)) ?? false,
      hasPromptTampering,
      rawText,
      qrPayloads: safeQrs.map((qr, index) => ({
        ...qr,
        // An OCR name returned for multiple QR images cannot safely be assigned to a specific QR.
        visionBeneficiaryName: qrs.length === 1 && index === 0 ? beneficiaryName : null,
      })),
      channels: [...new Set([
        ...(fields.rawText || fields.rawQrString || fields.claimedEntityName ? ['TEXT'] : []),
        ...(pdfs.length ? ['PDF'] : []),
        ...(images.length ? ['CHAT_IMAGE'] : []),
        ...(decodedQrs.some((qr) => qr.qrScheme === 'VIETQR_NAPAS') ? ['VIETQR_IMAGE'] : []),
      ])],
      loan: flatLoan ?? (facts && (facts.ratePhases?.length ?? 0) <= 1 &&
        !facts.stressEvidenceQuote && !facts.hasUncappedFloatingClause ? visualLoanTerms(facts, supportsQuote) : null),
      conditionalLoan,
      extractedContractTerms,
      contractParty,
      contractPartyConflict: contractParties.size > 1,
      contractLenderHeaders: [...contractSources, ...(transcript ? [safeTranscript] : [])].flatMap(findContractLenderHeaders),
      intentSignals,
      visionProvider: vision?.provider ?? null,
      visionDegraded: visionNeeded && !vision,
    }
  } finally {
    for (const image of visionImages) image.fill(0)
    for (const { buffer } of files) buffer.fill(0)
    for (const image of derivedImages) image.fill(0)
  }
}

function groundVisualSchedule(facts: Vision, supportsQuote: (quote: string) => boolean) {
  const grounded = (quote: string | null | undefined): quote is string => Boolean(quote?.trim() && supportsQuote(quote))
  const nominal = facts.nominalAmountEvidenceQuote
  const term = facts.termMonths?.evidenceQuote
  const phases = (facts.ratePhases ?? []).filter((phase) => grounded(phase.evidenceQuote))
  const fee = facts.recurringFeeEvidenceQuote
  const stress = facts.stressEvidenceQuote
  const floating = facts.uncappedFloatingQuote
  const upfrontQuotes = facts.upfrontFees.map(({ evidenceQuote }) => evidenceQuote)
  const quotes = [...new Set([nominal, term, facts.quotedRatePct?.evidenceQuote, facts.repaymentMethodEvidenceQuote,
    ...upfrontQuotes, ...phases.map(({ evidenceQuote }) => evidenceQuote), fee, stress, floating].filter(grounded))]
  const parsed = inspectConditionalLoan(quotes.join('\n'))
  const spec = parsed.spec
  if (!spec) return parsed
  if (spec.termMonths !== facts.termMonths?.value ||
      facts.repaymentMethod && spec.repaymentMethod !== facts.repaymentMethod ||
      facts.recurringMonthlyFeeVnd != null && (!grounded(fee) || spec.recurringFeeVnd === undefined ||
        !new Decimal(spec.recurringFeeVnd).eq(facts.recurringMonthlyFeeVnd))) return { ...parsed, spec: null }
  if (facts.ratePhases?.length && (spec.ratePhases.length !== phases.length ||
      spec.ratePhases.some((phase, index) => {
        const claimed = phases[index]
        return !claimed || phase.fromMonth !== claimed.fromMonth || phase.toMonth !== claimed.toMonth ||
          !new Decimal(phase.monthlyRatePct).eq(claimed.monthlyRatePct)
      }))) return { ...parsed, spec: null }
  if (spec.stressScenario && (facts.stressMonthlyRatePct == null ||
      !new Decimal(spec.stressScenario.monthlyRatePct).eq(facts.stressMonthlyRatePct))) {
    return { ...parsed, spec: { ...spec, stressScenario: undefined } }
  }
  return parsed
}

function visualLoanTerms(facts: Vision, supportsQuote: (quote: string) => boolean): LoanTerms | null {
  const rate = facts.quotedRatePct
  const term = facts.termMonths
  const principalQuote = facts.nominalAmountEvidenceQuote
  if (facts.rateMethod !== 'FLAT_RATE' || !rate || !term || !principalQuote) return null
  const quotes = [principalQuote, term.evidenceQuote, rate.evidenceQuote]
  if (!quotes.every(supportsQuote)) return null
  const terms = findLoanTerms(quotes.join('\n'))
  if (!terms) return null

  let upfrontFeeVnd = new Decimal(0)
  for (const { evidenceQuote } of facts.upfrontFees) {
    if (!supportsQuote(evidenceQuote)) continue
    const fee = findLoanQuoteAmount(evidenceQuote, 'fee')
    if (!fee) return null
    upfrontFeeVnd = upfrontFeeVnd.plus(fee)
  }
  return { ...terms, upfrontFeeVnd: upfrontFeeVnd.toFixed() }
}
