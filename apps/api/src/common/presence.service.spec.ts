import { ConfigService } from '@nestjs/config'
import Redis from 'ioredis'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PresenceService } from './presence.service'
import type { PrismaService } from './prisma.service'
import { RedisService } from './redis.service'

const fixture = (redis = new RedisService(new ConfigService())) =>
  new PresenceService({} as PrismaService, redis)

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('presence', () => {
  it('writes bitmap and HyperLogLog buckets with TTL, throttles writes and unions the last five keys', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(6_000_000)
    const batch = {
      setbit: vi.fn().mockReturnThis(), pfadd: vi.fn().mockReturnThis(), expire: vi.fn().mockReturnThis(),
      bitop: vi.fn().mockReturnThis(), bitcount: vi.fn().mockReturnThis(),
      pfcount: vi.fn().mockReturnThis(), del: vi.fn().mockReturnThis(), exec: vi.fn().mockResolvedValue([[null, 1], [null, 1]]),
    }
    vi.spyOn(Redis.prototype, 'multi').mockReturnValue(batch as unknown as ReturnType<Redis['multi']>)
    const redis = new RedisService(new ConfigService({ REDIS_URL: 'redis://127.0.0.1:1' }))
    const presence = fixture(redis)
    try {
      await presence.touchUser(3)
      await presence.touchUser(3)
      await presence.touchGuest('guest-a')
      await presence.touchGuest('guest-a')
      vi.setSystemTime(6_060_000)
      await presence.touchUser(3)
      await presence.touchGuest('guest-a')
      expect(batch.setbit.mock.calls).toEqual([['fincopilot:online:u:100', 3, 1], ['fincopilot:online:u:101', 3, 1]])
      expect(batch.pfadd.mock.calls).toEqual([['fincopilot:online:g:100', 'guest-a'], ['fincopilot:online:g:101', 'guest-a']])
      expect(batch.expire).toHaveBeenCalledWith('fincopilot:online:u:100', 360)
      expect(batch.expire).toHaveBeenCalledWith('fincopilot:online:g:100', 360)
      batch.exec.mockResolvedValueOnce([[null, 1], [null, 1], [null, 1], [null, 1], [null, 1]])
      await expect(presence.getSummary()).resolves.toEqual({
        activeUsers5m: 1, activeGuests5m: 1, activeTotal5m: 2, windowMinutes: 5, storageMode: 'REDIS_BITMAP',
      })
      const minutes = [101, 100, 99, 98, 97]
      expect(batch.bitop).toHaveBeenCalledWith('OR', 'fincopilot:online:users', ...minutes.map(n => 'fincopilot:online:u:' + n))
      expect(batch.bitcount).toHaveBeenCalledWith('fincopilot:online:users')
      expect(batch.pfcount).toHaveBeenCalledWith(...minutes.map(n => 'fincopilot:online:g:' + n))
      expect(batch.del).toHaveBeenCalledWith('fincopilot:online:users')
    } finally {
      redis.onModuleDestroy()
    }
  })

  it('uses deduplicated memory buckets when Redis is disabled or throws, and expires old buckets', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(6_000_000)
    const redis = new RedisService(new ConfigService())
    const memory = fixture(redis)
    await memory.touchUser(1)
    await memory.touchGuest('guest-a')
    vi.setSystemTime(6_240_000)
    vi.spyOn(redis, 'recordPresence').mockRejectedValue(new Error('Redis unavailable'))
    vi.spyOn(redis, 'countPresence').mockRejectedValue(new Error('Redis unavailable'))
    await memory.touchGuest('guest-a')
    await memory.touchGuest('guest-b')
    await expect(memory.getSummary()).resolves.toMatchObject({
      activeUsers5m: 1, activeGuests5m: 2, activeTotal5m: 3, storageMode: 'MEMORY_FALLBACK',
    })
    vi.setSystemTime(6_300_000)
    await expect(memory.getSummary()).resolves.toMatchObject({ activeUsers5m: 0, activeGuests5m: 2 })
  })

  it('rechecks a pending cache lookup when logout invalidates it', async () => {
    let finish!: (value: { presenceIndex: number; sessionVersion: number }) => void
    const lookup = new Promise<{ presenceIndex: number; sessionVersion: number }>(resolve => { finish = resolve })
    const findUnique = vi.fn().mockReturnValueOnce(lookup).mockResolvedValue({ presenceIndex: 1, sessionVersion: 1 })
    const presence = new PresenceService({ user: { findUnique } } as unknown as PrismaService, new RedisService(new ConfigService()))
    const verifying = presence.verifyUser('user-a', 0)
    presence.invalidateUser('user-a')
    finish({ presenceIndex: 1, sessionVersion: 0 })
    await expect(verifying).resolves.toBeNull()
    expect(findUnique).toHaveBeenCalledTimes(2)
    await expect(presence.verifyUser('user-a', 1)).resolves.toEqual({ presenceIndex: 1, sessionVersion: 1 })
    expect(findUnique).toHaveBeenLastCalledWith({ where: { id: 'user-a' }, select: { sessionVersion: true } })
  })

  it('rejects old tokens on another process with a warm cache during Redis downtime', async () => {
    let sessionVersion = 0
    const findUnique = vi.fn(async () => ({ presenceIndex: 11, sessionVersion }))
    const prisma = { user: { findUnique } } as unknown as PrismaService
    const redis = new RedisService(new ConfigService())
    const first = new PresenceService(prisma, redis)
    const second = new PresenceService(prisma, redis)
    await expect(first.verifyUser('user-a', 0)).resolves.toMatchObject({ sessionVersion: 0 })
    await expect(second.verifyUser('user-a', 0)).resolves.toMatchObject({ sessionVersion: 0 })
    sessionVersion++
    first.invalidateUser('user-a')
    await expect(second.verifyUser('user-a', 0)).resolves.toBeNull()
    await expect(second.verifyUser('user-a', 1)).resolves.toMatchObject({ sessionVersion: 1 })
  })
})
