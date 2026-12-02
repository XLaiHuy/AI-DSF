import { createHash } from 'node:crypto'
import { annualizeLoanRatePct, loanRateRequiresAnomalyReview } from '@fincopilot/financial-math'
import { LoanCategory, LoanRateProposalSchema, type LoanRateProposal, type LoanRateProposalInput } from '@fincopilot/shared-types'
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common'
import { Prisma, type LoanRateCrawlProposal, type LoanRateProposalStatus } from '@prisma/client'
import { catalogInstitutions, isCatalogSource } from '../../common/catalog-institutions'
import { maskPii } from '../../common/pii-masker'
import { PrismaService } from '../../common/prisma.service'
import { RedisService } from '../../common/redis.service'
import { homeMarketCacheKey } from '../../common/public-cache-keys'
import { normalizeVietnamese } from '../forensic/data/trusted-institutions'
import { catalogRateDate } from '../survey-calc/product-catalog'

type Target = { id: string; productName: string; sourceUrl: string }
const activeLoans = { isActive: true, productCategory: { in: [...LoanCategory.options] },
  rateType: { not: 'PROMO_THEN_FLOATING' } } satisfies Prisma.FinancialProductWhereInput
const targetProjection = { id: true, productName: true, sourceUrl: true } as const
const partialRateEvidence = /\b(?:tien gui|tiet kiem|qua han|lai phat|lai suat (?:co so|tham chieu|uu dai)|sau (?:thoi gian )?uu dai|lai(?: suat)? tha noi|bien do|(?:thang|nam) dau|co dinh (?:den |trong )?\d+ (?:thang|nam)|tu (?:thang|nam) \d+ (?:dieu chinh|ap dung))\b/u

function needsRateContext(proposal: Pick<LoanRateProposalInput, 'evidenceQuote' | 'diffSummaryJson'>) {
  return partialRateEvidence.test(normalizeVietnamese(proposal.evidenceQuote))
    || proposal.diffSummaryJson.some(note => /^bang chung ve lai suat (?:uu dai|tha noi)\b/u.test(normalizeVietnamese(note)))
}

function observedDate(value: string) {
  const date = new Date(value)
  if (!Number.isFinite(date.getTime()) || date.getTime() > Date.now()) throw invalid('Thời điểm thu thập lãi suất không được ở tương lai.')
  return date
}

function suggestedTarget(proposal: LoanRateCrawlProposal, products: readonly Target[]) {
  const matches = products.filter(product => product.sourceUrl === proposal.sourceUrl)
  if (matches.length === 1) return matches[0].id
  return products.length === 1 ? products[0].id : undefined
}

function serialize(proposal: LoanRateCrawlProposal, products?: Target[]): LoanRateProposal {
  const parsed = LoanRateProposalSchema.parse({
    id: proposal.id, status: proposal.status, institutionCode: proposal.institutionCode,
    sourceUrl: proposal.sourceUrl, evidenceQuote: proposal.evidenceQuote, rateRange: proposal.rateRange, rateUnit: proposal.rateUnit,
    detectedCalcMethod: proposal.detectedCalcMethod, detectedInterestBasis: proposal.detectedInterestBasis,
    feeMentionsJson: proposal.feeMentionsJson, diffSummaryJson: proposal.diffSummaryJson, anomalyFlagsJson: proposal.anomalyFlagsJson,
    createdAt: proposal.createdAt.toISOString(), reviewedAt: proposal.reviewedAt?.toISOString() ?? null,
    ...(proposal.observedAt && { observedAt: proposal.observedAt.toISOString() }),
    targetProductId: proposal.targetProductId,
    ...(products && { suggestedTargetProductId: suggestedTarget(proposal, products),
      targetProducts: products.map(({ id, productName }) => ({ id, productName })) }),
  })
  if (needsRateContext(parsed) && !parsed.anomalyFlagsJson.includes('RATE_CONTEXT_REVIEW_REQUIRED')) {
    parsed.anomalyFlagsJson.push('RATE_CONTEXT_REVIEW_REQUIRED')
  }
  return parsed
}

function invalid(message: string) {
  return new BadRequestException({ errorCode: 'ERR_VALIDATION_FAILED', message })
}

@Injectable()
export class LoanRateProposalService {
  constructor(private readonly prisma: PrismaService, private readonly redis: RedisService) {}

  async list(status: LoanRateProposalStatus) {
    const proposals = await this.prisma.loanRateCrawlProposal.findMany({ where: { status },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], take: 100 })
    const pending = proposals.filter(proposal => proposal.status !== 'REJECTED' && !proposal.targetProductId)
    const institutions = pending.length ? await this.prisma.financialInstitution.findMany({
      where: { code: { in: [...new Set(pending.map(item => item.institutionCode))] }, licenseIssuer: 'NHNN', trustStatus: 'LICENSED' },
      select: { code: true, products: { where: activeLoans, orderBy: [{ productName: 'asc' }, { id: 'asc' }], take: 50, select: targetProjection } },
    }) : []
    const targets = new Map(institutions.map(institution => [institution.code, institution.products]))
    return { proposals: proposals.map(item => serialize(item, targets.get(item.institutionCode) ?? [])) }
  }

  async submit(proposals: readonly LoanRateProposalInput[]) {
    const data = proposals.map(proposal => this.prepare(proposal))
    const { count } = await this.prisma.loanRateCrawlProposal.createMany({ data, skipDuplicates: true })
    return { accepted: count, duplicates: proposals.length - count }
  }

  private prepare(proposal: LoanRateProposalInput) {
    const institution = catalogInstitutions.find(item => item.code === proposal.institutionCode)
    const source = new URL(proposal.sourceUrl)
    if (!institution || !['BANK', 'FINANCE_COMPANY'].includes(institution.institutionType) || source.username || source.password ||
      source.port || !isCatalogSource(institution, source)) throw invalid('Nguồn phải là trang công bố chính thức của bên cho vay.')
    source.hash = ''
    const rateRange = { minPct: new Prisma.Decimal(proposal.rateRange.minPct).toFixed(), maxPct: new Prisma.Decimal(proposal.rateRange.maxPct).toFixed() }
    if (new Prisma.Decimal(rateRange.minPct).gt(rateRange.maxPct)) throw invalid('Khoảng lãi suất không hợp lệ.')
    const flags = new Set(proposal.anomalyFlagsJson)
    if (needsRateContext(proposal)) flags.add('RATE_CONTEXT_REVIEW_REQUIRED')
    if (proposal.rateUnit === 'UNKNOWN') flags.add('RATE_UNIT_UNCLEAR')
    if (loanRateRequiresAnomalyReview(institution.institutionType, rateRange.maxPct, proposal.rateUnit === 'MONTH' ? 'MONTH' : 'YEAR')) {
      flags.add('ANOMALY_REVIEW_REQUIRED')
    }
    const evidenceQuote = maskPii(proposal.evidenceQuote, true)
    const observedAt = proposal.observedAt ? observedDate(proposal.observedAt) : null
    const fingerprint = createHash('sha256').update(JSON.stringify([institution.code, source.href, evidenceQuote, rateRange, proposal.rateUnit,
      ...(observedAt ? [observedAt.toISOString()] : []),
    ])).digest('hex')
    return { ...proposal, observedAt,
      fingerprint, sourceUrl: source.href, evidenceQuote, rateRange, anomalyFlagsJson: [...flags],
      feeMentionsJson: proposal.feeMentionsJson.map(note => maskPii(note, true)),
      diffSummaryJson: proposal.diffSummaryJson.map(note => maskPii(note, true)) }
  }

  async review(id: string, decision: 'APPROVED' | 'REJECTED', targetProductId?: string, legacyObservedAt?: string) {
    const alreadyReviewed = () => new ConflictException('Đề xuất này đã được xử lý.')
    const result = await this.prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM loan_rate_crawl_proposals WHERE id = ${id}::uuid FOR UPDATE`
      const prior = await tx.loanRateCrawlProposal.findUnique({ where: { id } })
      if (!prior) throw new NotFoundException()
      const historicalApproval = decision === 'APPROVED' && prior.status === 'APPROVED' && !prior.targetProductId
      if (!historicalApproval && prior.status !== 'PENDING_REVIEW') {
        if (prior.status === decision && (!targetProductId || targetProductId === prior.targetProductId)) return serialize(prior)
        throw alreadyReviewed()
      }

      const proposal = serialize(prior)
      const targetWhere = { ...activeLoans, institution: { code: prior.institutionCode, licenseIssuer: 'NHNN', trustStatus: 'LICENSED' } }
      let targetId: string | undefined
      let observedAt: Date | undefined
      if (decision === 'APPROVED') {
        this.checkAnnualRange(proposal)
        observedAt = prior.observedAt ?? (legacyObservedAt ? observedDate(legacyObservedAt) : undefined)
        if (!observedAt) throw invalid('Cần thời điểm thu thập để kiểm tra độ mới của mức lãi.')
        const selects = targetProductId ? [] : await tx.financialProduct.findMany({ where: targetWhere, take: 51, select: targetProjection })
        targetId = targetProductId ?? (selects.length <= 50 ? suggestedTarget(prior, selects) : undefined)
        if (!targetId) throw invalid('Chọn gói vay sẽ áp dụng mức lãi của đề xuất.')
      }

      if (targetId && observedAt) {
        await tx.$queryRaw`SELECT id FROM financial_products WHERE id = ${targetId}::uuid FOR UPDATE`
        const unit = proposal.rateUnit === 'MONTH' ? 'MONTH' : 'YEAR'
        const observed = new Date(catalogRateDate(observedAt))
        const applied = await tx.financialProduct.updateMany({ where: {
          ...targetWhere, id: targetId, effectiveDate: { lte: observed },
          OR: [{ rateValidUntil: null }, { rateValidUntil: { gte: observed } }],
          rateProposals: { none: { status: 'APPROVED', OR: [
            { observedAt: { gt: observedAt } }, { observedAt, id: { gt: prior.id } },
            { observedAt: null, createdAt: { gte: observedAt } },
          ] } },
        },
          data: {
            nominalRateMin: annualizeLoanRatePct(proposal.rateRange.minPct, unit),
            nominalRateMax: annualizeLoanRatePct(proposal.rateRange.maxPct, unit), sourceUrl: proposal.sourceUrl, effectiveDate: observed,
            calcMethod: proposal.detectedCalcMethod ?? undefined, interestBasis: proposal.detectedInterestBasis ?? undefined, updatedAt: new Date(),
            ...(proposal.detectedCalcMethod || proposal.detectedInterestBasis ? { formulaVerificationStatus: 'ASSUMED_STANDARD' } : {}),
          } })
        if (!applied.count) throw invalid('Chọn gói đang áp dụng một mức lãi, đúng bên cho vay và chưa có công bố mới hơn.')
      }
      const updated = await tx.loanRateCrawlProposal.update({ where: { id },
        data: { status: decision, reviewedAt: new Date(), targetProductId: targetId, observedAt } })
      return serialize(updated)
    })
    if (result.status === 'APPROVED') await this.redis.invalidateVersionedJson(homeMarketCacheKey)
    return result
  }

  private checkAnnualRange(proposal: LoanRateProposal) {
    const institution = catalogInstitutions.find(item => item.code === proposal.institutionCode)
    if (needsRateContext(proposal)) {
      throw invalid('Bằng chứng chỉ nêu một phần lãi vay hoặc lãi khác. Hãy đối chiếu toàn bộ điều khoản trước khi cập nhật gói vay.')
    }
    if (!institution || proposal.rateUnit === 'UNKNOWN' || proposal.anomalyFlagsJson.length
      || loanRateRequiresAnomalyReview(institution.institutionType, proposal.rateRange.maxPct, proposal.rateUnit)) {
      throw invalid('Cần xác minh lại đơn vị hoặc mức lãi trước khi duyệt. Hãy nhập đề xuất có bằng chứng đã sửa.')
    }
  }
}
