import { randomUUID } from 'node:crypto'
import { ConfigService } from '@nestjs/config'
import { expect, it } from 'vitest'
import { PrismaService } from '../../common/prisma.service'
import { homeMarketCacheKey } from '../../common/public-cache-keys'
import { RedisService } from '../../common/redis.service'
import { LoanRateProposalService } from './loan-rate-proposal.service'

// Run against a migrated, seeded development database and a dedicated Redis database.
it.runIf(process.env.RUN_LOAN_RATE_INTEGRATION === '1')('applies a proposal in PostgreSQL and invalidates the real Redis market entry', async () => {
  const redisUrl = process.env.LOAN_RATE_INTEGRATION_REDIS_URL
  if (!redisUrl) throw new Error('Set LOAN_RATE_INTEGRATION_REDIS_URL to a dedicated Redis database')
  const prisma = new PrismaService()
  const redis = new RedisService(new ConfigService({ REDIS_URL: redisUrl }))
  const service = new LoanRateProposalService(prisma, redis)
  const productId = randomUUID()
  const sourceUrl = `https://bidv.com.vn/integration-fixture/${productId}`
  let proposalId: string | undefined
  try {
    expect(await redis.ping()).toBe('PONG')
    const institution = await prisma.financialInstitution.findUniqueOrThrow({ where: { code: 'BIDV' } })
    await prisma.financialProduct.create({ data: {
      id: productId, institutionId: institution.id, productCategory: 'SECURED_LOAN', productName: 'Fixture',
      calcMethod: 'REDUCING_BALANCE', rateType: 'FIXED', nominalRateMin: '9', nominalRateMax: '9',
      minAmountVnd: '10000000', maxAmountVnd: '1000000000', minTermMonths: 12, maxTermMonths: 360,
      sourceUrl, effectiveDate: new Date('2020-01-01'),
    } })
    await service.submit([{
      institutionCode: 'BIDV', sourceUrl, evidenceQuote: 'Lãi suất 0,7%–0,8%/tháng',
      rateUnit: 'MONTH', rateRange: { minPct: '0.7', maxPct: '0.8' }, detectedCalcMethod: 'DECLINING_PRINCIPAL',
      detectedInterestBasis: 'ACTUAL_365', anomalyFlagsJson: [], feeMentionsJson: [], diffSummaryJson: [],
    }])
    const before = await prisma.loanRateCrawlProposal.findFirstOrThrow({ where: { sourceUrl } })
    proposalId = before.id
    await redis.setJson(homeMarketCacheKey, { prior: true }, 30)
    expect(await redis.getJson(homeMarketCacheKey)).toEqual({ prior: true })

    // A failed target update must roll back approval and leave the public cache alone.
    await expect(service.review(before.id, 'APPROVED', randomUUID())).rejects.toMatchObject({ status: 400 })
    expect(await prisma.loanRateCrawlProposal.findUnique({ where: { id: before.id } })).toMatchObject({
      status: 'PENDING_REVIEW', targetProductId: null, reviewedAt: null,
    })
    expect(await redis.getJson(homeMarketCacheKey)).toEqual({ prior: true })

    await service.review(before.id, 'APPROVED', productId)
    const [product, proposal] = await prisma.$transaction([
      prisma.financialProduct.findUniqueOrThrow({ where: { id: productId } }),
      prisma.loanRateCrawlProposal.findUniqueOrThrow({ where: { id: before.id } }),
    ])
    expect({ min: product.nominalRateMin.toFixed(), max: product.nominalRateMax.toFixed() }).toEqual({ min: '8.4', max: '9.6' })
    expect(product).toMatchObject({ sourceUrl, calcMethod: 'DECLINING_PRINCIPAL', interestBasis: 'ACTUAL_365',
      effectiveDate: new Date(before.createdAt.toISOString().slice(0, 10)),
    })
    expect(proposal).toMatchObject({ status: 'APPROVED', targetProductId: productId, reviewedAt: expect.any(Date) })
    expect(await redis.getJson(homeMarketCacheKey)).toBeNull()
  } finally {
    try {
      await prisma.loanRateCrawlProposal.deleteMany({ where: { sourceUrl, ...(proposalId && { id: proposalId }) } })
      await prisma.financialProduct.deleteMany({ where: { id: productId } })
      await redis.del(homeMarketCacheKey)
    } finally {
      await Promise.all([prisma.$disconnect(), redis.onModuleDestroy()])
    }
  }
})
