import { createHash } from 'node:crypto'
import { loanRateRequiresAnomalyReview } from '@fincopilot/financial-math'
import { LoanRateProposalSchema, type LoanRateProposalInput } from '@fincopilot/shared-types'
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common'
import { Prisma, type LoanRateCrawlProposal, type LoanRateProposalStatus } from '@prisma/client'
import { catalogInstitutions, isCatalogSource } from '../../common/catalog-institutions'
import { maskPii } from '../../common/pii-masker'
import { PrismaService } from '../../common/prisma.service'

function serialize(proposal: LoanRateCrawlProposal) {
  return LoanRateProposalSchema.parse({
    id: proposal.id, status: proposal.status, institutionCode: proposal.institutionCode,
    sourceUrl: proposal.sourceUrl, evidenceQuote: proposal.evidenceQuote, rateRange: proposal.rateRange, rateUnit: proposal.rateUnit,
    detectedCalcMethod: proposal.detectedCalcMethod, detectedInterestBasis: proposal.detectedInterestBasis,
    feeMentionsJson: proposal.feeMentionsJson, diffSummaryJson: proposal.diffSummaryJson, anomalyFlagsJson: proposal.anomalyFlagsJson,
    createdAt: proposal.createdAt.toISOString(), reviewedAt: proposal.reviewedAt?.toISOString() ?? null,
  })
}

function invalid(message: string) {
  return new BadRequestException({ errorCode: 'ERR_VALIDATION_FAILED', message })
}

@Injectable()
export class LoanRateProposalService {
  constructor(private readonly prisma: PrismaService) {}

  async list(status: LoanRateProposalStatus) {
    const proposals = await this.prisma.loanRateCrawlProposal.findMany({ where: { status },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], take: 100 })
    return { proposals: proposals.map(serialize) }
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
    if (proposal.rateUnit === 'UNKNOWN') flags.add('RATE_UNIT_UNCLEAR')
    if (loanRateRequiresAnomalyReview(institution.institutionType, rateRange.maxPct, proposal.rateUnit === 'MONTH' ? 'MONTH' : 'YEAR')) {
      flags.add('ANOMALY_REVIEW_REQUIRED')
    }
    const evidenceQuote = maskPii(proposal.evidenceQuote, true)
    const fingerprint = createHash('sha256').update(JSON.stringify([institution.code, source.href, evidenceQuote, rateRange, proposal.rateUnit])).digest('hex')
    return { ...proposal, fingerprint, sourceUrl: source.href, evidenceQuote, rateRange, anomalyFlagsJson: [...flags],
      feeMentionsJson: proposal.feeMentionsJson.map(note => maskPii(note, true)),
      diffSummaryJson: proposal.diffSummaryJson.map(note => maskPii(note, true)) }
  }

  async review(id: string, decision: 'APPROVED' | 'REJECTED') {
    const prior = await this.prisma.loanRateCrawlProposal.findUnique({ where: { id } })
    if (!prior) throw new NotFoundException()
    if (prior.status === decision) return serialize(prior)
    if (prior.status !== 'PENDING_REVIEW') throw new ConflictException('Đề xuất này đã được xử lý.')
    if (decision === 'APPROVED' && serialize(prior).anomalyFlagsJson.length) {
      throw invalid('Cần xác minh lại đơn vị hoặc mức lãi trước khi duyệt. Hãy nhập đề xuất có bằng chứng đã sửa.')
    }
    const updated = await this.prisma.loanRateCrawlProposal.updateMany({ where: { id, status: 'PENDING_REVIEW' },
      data: { status: decision, reviewedAt: new Date() } })
    const current = await this.prisma.loanRateCrawlProposal.findUniqueOrThrow({ where: { id } })
    if (!updated.count && current.status !== decision) throw new ConflictException('Đề xuất này đã được xử lý.')
    return serialize(current)
  }
}
