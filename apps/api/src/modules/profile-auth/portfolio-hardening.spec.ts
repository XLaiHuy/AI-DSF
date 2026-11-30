import { EventEmitter } from 'node:events'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { PrismaService } from '../../common/prisma.service'
import { PortfolioService } from './portfolio.service'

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
