import { ConfigService } from '@nestjs/config'
import { Prisma } from '@prisma/client'
import { describe, expect, it, vi } from 'vitest'
import { homeMarketCacheKey } from '../../common/public-cache-keys'
import type { PrismaService } from '../../common/prisma.service'
import { RedisService } from '../../common/redis.service'
import { HomeController } from './home.controller'

describe('HomeController market benchmark', () => {
  it('keeps the refreshed market cache when an older query completes after invalidation', async () => {
    const row = (rate: string) => ({
      productCategory: 'SECURED_LOAN', effectiveDate: new Date('2026-01-01'), institution: { name: 'BIDV' },
      nominalRateMin: new Prisma.Decimal(rate), nominalRateMax: new Prisma.Decimal(rate),
    })
    let markStarted!: () => void
    const started = new Promise<void>(resolve => { markStarted = resolve })
    let finishOldRows!: (rows: ReturnType<typeof row>[]) => void
    const oldRows = new Promise<ReturnType<typeof row>[]>(resolve => { finishOldRows = resolve })
    const prisma = {
      threatAlert: { findMany: vi.fn().mockResolvedValue([]) },
      marketArticle: { findMany: vi.fn().mockResolvedValue([]) },
      financialProduct: { findMany: vi.fn().mockResolvedValue([row('12')]).mockImplementationOnce(() => {
        markStarted()
        return oldRows
      }) },
    }
    const redis = new RedisService(new ConfigService())
    const controller = new HomeController(prisma as unknown as PrismaService, redis)
    const inFlight = controller.market()
    await started
    await redis.invalidateVersionedJson(homeMarketCacheKey)
    await expect(controller.market()).resolves.toMatchObject({ marketRates: [{ minRatePct: 12 }] })
    finishOldRows([row('5')])
    await inFlight
    await expect(controller.market()).resolves.toMatchObject({ marketRates: [{ minRatePct: 12 }] })
    redis.onModuleDestroy()
  })

  it('computes rate bounds from nominalRateMin/nominalRateMax and filters active effective products', async () => {
    const findManyProducts = vi.fn().mockResolvedValue([
      {
        productCategory: 'SECURED_LOAN',
        effectiveDate: new Date('2026-01-01'), institution: { name: 'A' },
        nominalRateMin: new Prisma.Decimal('5'),
        nominalRateMax: new Prisma.Decimal('9'),
      },
      {
        productCategory: 'SECURED_LOAN',
        effectiveDate: new Date('2026-01-01'), institution: { name: 'B' },
        nominalRateMin: new Prisma.Decimal('7'),
        nominalRateMax: new Prisma.Decimal('10'),
      },
    ])
    const prisma = {
      threatAlert: { findMany: vi.fn().mockResolvedValue([]) },
      marketArticle: { findMany: vi.fn().mockResolvedValue([]) },
      financialProduct: { findMany: findManyProducts },
    }
    const controller = new HomeController(prisma as unknown as PrismaService)
    const response = await controller.market()

    expect(findManyProducts).toHaveBeenCalledWith(expect.objectContaining({
      where: { isActive: true, effectiveDate: { lte: expect.any(Date) },
        OR: [{ rateValidUntil: null }, { rateValidUntil: { gte: expect.any(Date) } }] },
    }))
    expect(response.marketRates).toEqual([
      expect.objectContaining({
        category: 'SECURED_LOAN',
        minRatePct: 5,
        medianRatePct: 6,
        maxRatePct: 10,
        group: 'LOAN', latestEffectiveDate: '2026-01-01', institutions: ['A', 'B'], sampleCount: 2,
      }),
    ])
  })
})
