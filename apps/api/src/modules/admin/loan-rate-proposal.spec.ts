import { describe, expect, it, vi } from 'vitest'
import type { PrismaService } from '../../common/prisma.service'
import type { RedisService } from '../../common/redis.service'
import { homeMarketCacheKey } from '../../common/public-cache-keys'
import { LoanRateProposalService } from './loan-rate-proposal.service'

const id = 'b758f885-9207-411f-8294-4905efac43a3'
const productId = '1d98eab2-04ba-4c85-ac03-f5357e35ff60'
const current = {
  id, status: 'PENDING_REVIEW', institutionCode: 'BIDV', evidenceQuote: 'Lãi suất 0,7%–0,8%/tháng',
  sourceUrl: 'https://bidv.com.vn/test', rateUnit: 'MONTH', rateRange: { minPct: '0.7', maxPct: '0.8' },
  anomalyFlagsJson: [], feeMentionsJson: [], diffSummaryJson: [], detectedCalcMethod: 'DECLINING_PRINCIPAL',
  detectedInterestBasis: 'ACTUAL_365', reviewedAt: null, targetProductId: null, createdAt: new Date('2026-11-28T17:00:00Z'),
  observedAt: new Date('2026-11-27T11:00:00Z'),
}

function fixture() {
  const events: string[] = []
  const proposal = {
    createMany: vi.fn().mockResolvedValue({ count: 1 }),
    findUnique: vi.fn().mockResolvedValue(current),
    update: vi.fn().mockResolvedValue({ ...current, status: 'APPROVED', targetProductId: productId, reviewedAt: new Date() }),
  }
  const financialProduct = { updateMany: vi.fn(async () => { events.push('update'); return { count: 1 } }) }
  const prisma = {
    loanRateCrawlProposal: proposal, financialProduct,
    $transaction: vi.fn(async (work: (tx: unknown) => unknown) => {
      const result = await work({ loanRateCrawlProposal: proposal, financialProduct, $queryRaw: vi.fn() })
      events.push('commit')
      return result
    }),
  }
  const redis = { invalidateVersionedJson: vi.fn(async () => { events.push('invalidate') }) }
  const service = new LoanRateProposalService(prisma as unknown as PrismaService, redis as unknown as RedisService)
  return { service, financialProduct, proposal, prisma, redis, events }
}

describe('Loan rate proposal approval', () => {
  it('applies annualized rates and known terms to the selected active loan in one commit, then invalidates the market cache', async () => {
    const { service, financialProduct, prisma, redis, events } = fixture()
    await expect(service.review(id, 'APPROVED', productId)).resolves.toMatchObject({ status: 'APPROVED', targetProductId: productId })
    expect(prisma.$transaction).toHaveBeenCalledOnce()
    expect(financialProduct.updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({ id: productId, isActive: true, institution: expect.objectContaining({ code: 'BIDV' }),
        OR: [{ rateValidUntil: null }, { rateValidUntil: { gte: new Date('2026-11-27') } }] }),
      data: expect.objectContaining({ nominalRateMin: '8.4', nominalRateMax: '9.6', sourceUrl: current.sourceUrl,
        effectiveDate: new Date('2026-11-27'), calcMethod: 'DECLINING_PRINCIPAL', interestBasis: 'ACTUAL_365' }),
    })
    expect(redis.invalidateVersionedJson).toHaveBeenCalledWith(homeMarketCacheKey)
    expect(events).toEqual(['update', 'commit', 'invalidate'])
  })

  it('rejects an inactive or foreign lender target and never invalidates on rollback', async () => {
    const { service, financialProduct, redis, events } = fixture()
    financialProduct.updateMany.mockResolvedValue({ count: 0 })
    await expect(service.review(id, 'APPROVED', productId)).rejects.toMatchObject({ status: 400 })
    expect(redis.invalidateVersionedJson).not.toHaveBeenCalled()
    expect(events).not.toContain('commit')
  })

  it('flags an unknown rate unit and the breached bank cap server-side, then rejects approval', async () => {
    const { service, proposal, financialProduct } = fixture()
    await service.submit([{
      institutionCode: current.institutionCode, sourceUrl: current.sourceUrl, evidenceQuote: 'Lãi suất 46%',
      rateUnit: 'UNKNOWN', rateRange: { minPct: '46', maxPct: '46' },
      anomalyFlagsJson: [], feeMentionsJson: [], diffSummaryJson: [], detectedCalcMethod: null, detectedInterestBasis: null,
    }])
    const [saved] = proposal.createMany.mock.calls[0][0].data
    expect(saved.anomalyFlagsJson).toEqual(['RATE_UNIT_UNCLEAR', 'ANOMALY_REVIEW_REQUIRED'])
    proposal.findUnique.mockResolvedValue({ ...current, ...saved })
    await expect(service.review(id, 'APPROVED', productId)).rejects.toMatchObject({ status: 400 })
    expect(financialProduct.updateMany).not.toHaveBeenCalled()
  })

  it.each(['Lãi suất tiền gửi tiết kiệm 5%/năm', 'Lãi suất ưu đãi 5%/năm trong 3 tháng đầu', 'Lãi suất tham chiếu cho vay 5%/năm',
    'Lãi suất 6%/năm trong 2 năm đầu', 'Lãi suất 6%/năm trong hai năm đầu',
    'Lãi suất 6%/năm, từ tháng 13 điều chỉnh theo quy định'])
    ('blocks a partial or non-loan interest rate even when submitted without flags: %s', async evidenceQuote => {
      const { service, proposal, financialProduct } = fixture()
      proposal.findUnique.mockResolvedValue({ ...current, evidenceQuote })
      await expect(service.review(id, 'APPROVED', productId)).rejects.toMatchObject({ status: 400 })
      expect(financialProduct.updateMany).not.toHaveBeenCalled()
    })

  it('keeps a new observation of previously seen evidence distinct from a repeated import', async () => {
    const { service, proposal } = fixture()
    const evidence = { institutionCode: current.institutionCode, sourceUrl: current.sourceUrl, evidenceQuote: 'Lãi suất 8%/năm',
      rateUnit: 'YEAR' as const, rateRange: { minPct: '8', maxPct: '8' }, feeMentionsJson: [], diffSummaryJson: [], anomalyFlagsJson: [] }
    const first = { ...evidence, observedAt: '2026-11-27T00:00:00Z' }
    await service.submit([first, { ...evidence, observedAt: '2026-11-29T00:00:00Z' }, first])
    const [earlier, later, duplicate] = proposal.createMany.mock.calls[0][0].data
    expect(later.fingerprint).not.toBe(earlier.fingerprint)
    expect(duplicate.fingerprint).toBe(earlier.fingerprint)
  })
})
