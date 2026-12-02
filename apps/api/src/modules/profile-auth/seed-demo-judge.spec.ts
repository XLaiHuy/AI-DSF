import type { PrismaClient } from '@prisma/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { seedDemoJudge } from '../../../prisma/seed-demo-judge'

describe('demo judge seed consent', () => {
  afterEach(() => vi.unstubAllEnvs())

  it.each([
    ['production', undefined, false],
    ['production', 'false', false],
    ['production', 'true', true],
    ['production', 'TRUE', false],
    ['development', undefined, true],
    ['test', 'false', false],
  ])('with NODE_ENV=%s and SEED_DEMO_JUDGE=%s starts a seed transaction: %s', async (nodeEnv, optIn, shouldSeed) => {
    vi.stubEnv('NODE_ENV', nodeEnv)
    vi.stubEnv('SEED_DEMO_JUDGE', optIn)
    vi.stubEnv('DEMO_JUDGE_EMAIL', undefined)
    vi.stubEnv('DEMO_JUDGE_PASSWORD', 'SpecificDemoSetup@2026')
    const transaction = vi.fn()
    await seedDemoJudge({ $transaction: transaction } as unknown as PrismaClient)
    expect(transaction).toHaveBeenCalledTimes(shouldSeed ? 1 : 0)
  })

  it.each([undefined, 'Demo@FinCopilot2026!'])('refuses production opt-in with a missing or default password', async password => {
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('SEED_DEMO_JUDGE', 'true')
    vi.stubEnv('DEMO_JUDGE_PASSWORD', password)
    const transaction = vi.fn()
    await expect(seedDemoJudge({ $transaction: transaction } as unknown as PrismaClient)).rejects.toThrow('custom DEMO_JUDGE_PASSWORD')
    expect(transaction).not.toHaveBeenCalled()
  })
})
