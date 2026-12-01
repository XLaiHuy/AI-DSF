import { EventEmitter } from 'node:events'
import { Prisma } from '@prisma/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { PrismaService } from '../../common/prisma.service'
import { PortfolioService } from './portfolio.service'
import { ProfileAuthService } from './profile-auth.service'

const workerState = vi.hoisted(() => ({ workers: [] as { terminate: ReturnType<typeof vi.fn> }[] }))
vi.mock('node:worker_threads', () => ({
  Worker: class extends EventEmitter {
    terminate = vi.fn().mockResolvedValue(1)
    constructor(_path: string, readonly options: { env?: unknown }) {
      super()
      workerState.workers.push(this)
    }
  },
}))

const session = { kind: 'user', userId: 'dbe9fe72-9ab1-4cdc-8245-bd4fb07632a1' } as const
const goal = { title: 'Quỹ dự phòng', goalType: 'EMERGENCY', targetAmountVnd: '1000000', targetMonths: 3 } as const

it('preserves declared debt when the first tracked loan only accounts for part of it', async () => {
  const profile = { id: '198f701d-75df-4353-ad71-97ff595716fe', userId: session.userId,
    existingDebtPaymentVnd: new Prisma.Decimal('7000000'), otherMonthlyDebtVnd: new Prisma.Decimal('0'),
    primaryGoal: 'BORROW_SAFE', riskAppetite: 'BALANCED', proactiveAlertsEnabled: true,
  }
  const db = { financialProfile: { findUnique: vi.fn().mockResolvedValue(profile),
    upsert: vi.fn(async ({ update }: { update: Record<string, unknown> }) => {
      for (const [key, value] of Object.entries(update)) {
        Object.assign(profile, { [key]: typeof value === 'string' && key.endsWith('Vnd') ? new Prisma.Decimal(value) : value })
      }
      return profile
    }) } } as unknown as PrismaService
  const service = new PortfolioService(db)
  const profiles = new ProfileAuthService(db, service)
  const loans = vi.spyOn(service, 'getLoans').mockResolvedValue([])
  await expect(service.listLoans(session)).resolves.toMatchObject({ totalMonthlyDebtVnd: '7000000' })

  loans.mockResolvedValue([{
    id: 'loan-1', remainingPrincipalVnd: '12000000', remainingTermMonths: 12, annualRatePct: '0',
    rateType: 'FIXED', calcMethod: 'DECLINING_PRINCIPAL', interestBasis: 'MONTHLY_12',
  }] as Awaited<ReturnType<PortfolioService['getLoans']>>)
  await expect(service.listLoans(session)).resolves.toMatchObject({
    loanMonthlyDebtVnd: '1000000', otherMonthlyDebtVnd: '6000000', totalMonthlyDebtVnd: '7000000',
  })
  await expect(profiles.updateProfile(session, { monthlyIncomeVnd: '15000000' }))
    .resolves.toMatchObject({ existingDebtPaymentVnd: '7000000', otherMonthlyDebtVnd: '6000000' })
  await expect(profiles.updateProfile(session, { otherMonthlyDebtVnd: '0' }))
    .resolves.toMatchObject({ existingDebtPaymentVnd: '1000000', otherMonthlyDebtVnd: '0' })
  loans.mockResolvedValue([])
  await expect(service.listLoans(session)).resolves.toMatchObject({ totalMonthlyDebtVnd: '0' })
})

describe('Portfolio resource bounds', () => {
  afterEach(() => { vi.useRealTimers(); workerState.workers = [] })

  it('lists at most 30 goals and rejects the 31st inside the same protected write', async () => {
    const userFinancialGoal = { findMany: vi.fn().mockResolvedValue([]), count: vi.fn().mockResolvedValue(30), create: vi.fn() }
    const tx = { userFinancialGoal, $queryRaw: vi.fn() }
    const db = { userFinancialGoal, $transaction: (operation: (client: unknown) => unknown) => operation(tx) }
    const service = new PortfolioService(db as unknown as PrismaService)
    await service.listGoals(session)
    expect(userFinancialGoal.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { userId: session.userId }, take: 30 }))
    await expect(service.createGoal(session, goal)).rejects.toMatchObject({ status: 409 })
    expect(tx.$queryRaw).toHaveBeenCalledOnce()
    expect(userFinancialGoal.create).not.toHaveBeenCalled()
  })

  it('starts at most four optimizer workers and terminates each by ten seconds', async () => {
    vi.useFakeTimers()
    const service = new PortfolioService({} as PrismaService)
    vi.spyOn(service, 'getLoans').mockResolvedValue([{ remainingTermMonths: 600 }] as never)
    const requests = Array.from({ length: 4 }, () => service.optimizeDebt(session, '100').catch(error => error))
    await expect(service.optimizeDebt(session, '100')).rejects.toMatchObject({ status: 503 })
    expect(workerState.workers).toHaveLength(4)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(await Promise.all(requests)).toEqual(Array.from({ length: 4 }, () => expect.objectContaining({ status: 503 })))
    for (const worker of workerState.workers) expect(worker.terminate).toHaveBeenCalledOnce()
  })
})
