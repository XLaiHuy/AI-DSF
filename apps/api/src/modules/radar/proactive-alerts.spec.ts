import { Prisma } from '@prisma/client'
import { describe, expect, it, vi } from 'vitest'
import type { PrismaService } from '../../common/prisma.service'
import type { PortfolioService } from '../profile-auth/portfolio.service'
import { ProactiveAlertsService } from './proactive-alerts.service'

const userId = '11111111-1111-4111-8111-111111111111'
const loanId = '22222222-2222-4222-8222-222222222222'
const articleId = '33333333-3333-4333-8333-333333333333'
const threatAlertId = '44444444-4444-4444-8444-444444444444'
const user = { kind: 'user', userId } as const
const snapshotTime = '2026-11-30T10:00:00.000Z'

function fixture() {
  const prisma = {
    financialProfile: { findUnique: vi.fn().mockResolvedValue({ proactiveAlertsEnabled: true, memoryEnabled: true, dismissedAlertKeys: [] }) },
    userMemory: { findMany: vi.fn().mockResolvedValue([{ summaryText: 'Ưu tiên tránh giao dịch VPBank' }]) },
    articleImpactAnalysis: { findMany: vi.fn().mockResolvedValue([{
      articleId, suggestedRateDelta: new Prisma.Decimal('20'), article: { title: 'BIDV tăng lãi vay 20 điểm %' }, extractedFactsJson: [],
    }]) },
    threatAlert: { findMany: vi.fn().mockResolvedValue([{ id: threatAlertId, tacticSummary: 'Mạo danh VPBank', sourceExcerpt: null }]) },
  }
  const portfolio = { getLoans: vi.fn().mockResolvedValue([{
    id: loanId, label: 'Vay mua nhà', institutionName: 'BIDV', updatedAt: snapshotTime, remainingPrincipalVnd: '1200000',
    remainingTermMonths: 2, annualRatePct: '0', rateType: 'PROMO_THEN_FLOATING', promoRemainingMonths: 1,
    postPromoAnnualRatePct: '100', calcMethod: 'DECLINING_PRINCIPAL', interestBasis: 'MONTHLY_12',
  }]) }
  return { prisma, portfolio, service: new ProactiveAlertsService(prisma as unknown as PrismaService, portfolio as unknown as PortfolioService) }
}

describe('Proactive alerts', () => {
  it('returns an empty disabled guest result without loading a profile or loans', async () => {
    const { service, prisma, portfolio } = fixture()
    await expect(service.list({ kind: 'guest', guestSessionId: userId })).resolves.toEqual({ enabled: false, requiresLogin: true, items: [] })
    expect(prisma.financialProfile.findUnique).not.toHaveBeenCalled()
    expect(portfolio.getLoans).not.toHaveBeenCalled()
  })

  it('uses the first post-promotion payment for matched rates and reads only published verified threats', async () => {
    const { service, prisma } = fixture()
    await expect(service.list(user)).resolves.toMatchObject({ enabled: true, requiresLogin: false, items: [
      { kind: 'VERIFIED_THREAT', threatAlertId },
      { kind: 'PROMO_ENDING', monthlyDeltaVnd: '50000' },
      { kind: 'RATE_CHANGE', monthlyDeltaVnd: '10000', articleId },
    ] })
    expect(prisma.threatAlert.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ verificationStatus: 'VERIFIED' }),
    }))
    expect(prisma.articleImpactAnalysis.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ analysisMode: 'GENERAL', profileId: null }),
    }))
  })

  it('skips disabled memory and dismissed alerts', async () => {
    const { service, prisma } = fixture()
    prisma.financialProfile.findUnique.mockResolvedValue({ memoryEnabled: false, dismissedAlertKeys: [`rate:${loanId}:${articleId}`] })
    await expect(service.list(user)).resolves.toMatchObject({ items: [{ kind: 'PROMO_ENDING' }] })
    expect(prisma.userMemory.findMany).not.toHaveBeenCalled()
  })

  it.each(['ngân hàng', 'vay', 'tài chính'])('does not match a loan lender named %s to unrelated news', async institutionName => {
    const { service, prisma, portfolio } = fixture()
    const [loan] = await portfolio.getLoans()
    portfolio.getLoans.mockResolvedValue([{ ...loan, institutionName }])
    prisma.articleImpactAnalysis.findMany.mockResolvedValue([{
      articleId, suggestedRateDelta: new Prisma.Decimal('20'),
      article: { title: 'Tin ngân hàng và tài chính: lãi vay mới' }, extractedFactsJson: [],
    }])
    prisma.financialProfile.findUnique.mockResolvedValue({ memoryEnabled: false })
    await expect(service.list(user)).resolves.toMatchObject({ items: [{ kind: 'PROMO_ENDING' }] })
  })
})
