import { Injectable } from '@nestjs/common'
import { PrismaService } from './prisma.service'
import { RedisService } from './redis.service'

const minuteMs = 60_000
const windowMinutes = 5
const ttlSeconds = 360
const userCacheMs = 30_000
const identityFields = { presenceIndex: true, sessionVersion: true } as const
type Identity = { presenceIndex: number; sessionVersion: number }
type CacheEntry = { expiresAt: number; identity: Promise<Identity | null> }
type Bucket = { users: Set<number>; guests: Set<string> }

function keys(bucket: number) {
  return { users: `fincopilot:online:u:${bucket}`, guests: `fincopilot:online:g:${bucket}` }
}

@Injectable()
export class PresenceService {
  private readonly identities = new Map<string, CacheEntry>()
  private readonly buckets = new Map<number, Bucket>()
  private readonly lastUserWrite = new Map<number, number>()
  private lastSweep = -1
  private lastWriteFailure = -Infinity

  constructor(private readonly prisma: PrismaService, private readonly redis: RedisService) {}

  async verifyUser(userId: string, sessionVersion: number) {
    while (true) {
      const now = Date.now()
      this.sweep(now)
      const previous = this.identities.get(userId)
      const cached = previous && previous.expiresAt > now ? previous : undefined
      const entry = cached ?? {
        expiresAt: now + userCacheMs,
        identity: this.prisma.user.findUnique({ where: { id: userId }, select: identityFields }),
      }
      if (!cached) this.identities.set(userId, entry)
      const identity = await entry.identity.catch(error => {
        if (this.identities.get(userId) === entry) this.invalidateUser(userId)
        throw error
      })
      // A lookup that started before logout must never restore or authorize the old version.
      if (this.identities.get(userId) !== entry) continue
      if (!identity || sessionVersion < identity.sessionVersion) return null
      if (!cached) return identity.sessionVersion === sessionVersion ? identity : null

      // A cached identity can reject old versions. Accepting one requires the current version
      // so logout takes effect across processes even when Redis is offline.
      const current = await this.prisma.user.findUnique({ where: { id: userId }, select: { sessionVersion: true } })
      if (this.identities.get(userId) !== entry) continue
      if (!current) {
        this.invalidateUser(userId)
        return null
      }
      identity.sessionVersion = Math.max(identity.sessionVersion, current.sessionVersion)
      return identity.sessionVersion === sessionVersion ? identity : null
    }
  }

  invalidateUser(userId: string) {
    this.identities.delete(userId)
  }

  async touchUser(presenceIndex: number) {
    const now = Date.now()
    const bucket = this.memoryBucket(now)
    bucket.users.add(presenceIndex)
    const last = this.lastUserWrite.get(presenceIndex)
    if (last !== undefined && now - last < minuteMs) return
    this.lastUserWrite.set(presenceIndex, now)
    await this.record(keys(Math.floor(now / minuteMs)).users, presenceIndex, now)
  }

  async touchGuest(guestSessionId: string) {
    const now = Date.now()
    const bucket = this.memoryBucket(now)
    if (bucket.guests.has(guestSessionId)) return
    bucket.guests.add(guestSessionId)
    await this.record(keys(Math.floor(now / minuteMs)).guests, guestSessionId, now)
  }

  async getSummary() {
    const now = Date.now()
    this.sweep(now)
    const current = Math.floor(now / minuteMs)
    const oldest = current - windowMinutes + 1
    const recent = Array.from({ length: windowMinutes }, (_, index) => keys(current - index))
    const counts = await this.redis.countPresence(recent.map(key => key.users), recent.map(key => key.guests))
      .catch(() => null)
    if (counts && this.lastWriteFailure < oldest) return this.summary(counts.users, counts.guests, 'REDIS_BITMAP')

    const users = new Set<number>()
    const guests = new Set<string>()
    for (const [bucket, values] of this.buckets) {
      if (bucket < oldest) continue
      for (const user of values.users) users.add(user)
      for (const guest of values.guests) guests.add(guest)
    }
    return this.summary(users.size, guests.size, 'MEMORY_FALLBACK')
  }

  private async record(key: string, member: number | string, now: number) {
    try {
      await this.redis.recordPresence(key, member, ttlSeconds)
    } catch {
      this.lastWriteFailure = Math.max(this.lastWriteFailure, Math.floor(now / minuteMs))
    }
  }

  private summary(activeUsers5m: number, activeGuests5m: number, storageMode: 'REDIS_BITMAP' | 'MEMORY_FALLBACK') {
    return { activeUsers5m, activeGuests5m, activeTotal5m: activeUsers5m + activeGuests5m, windowMinutes, storageMode }
  }

  private memoryBucket(now: number) {
    this.sweep(now)
    const minute = Math.floor(now / minuteMs)
    let bucket = this.buckets.get(minute)
    if (!bucket) {
      bucket = { users: new Set(), guests: new Set() }
      this.buckets.set(minute, bucket)
    }
    return bucket
  }

  private sweep(now: number) {
    const minute = Math.floor(now / minuteMs)
    if (minute === this.lastSweep) return
    this.lastSweep = minute
    for (const [id, entry] of this.identities) if (entry.expiresAt <= now) this.identities.delete(id)
    for (const [id, time] of this.lastUserWrite) if (time + minuteMs <= now) this.lastUserWrite.delete(id)
    for (const bucket of this.buckets.keys()) if (bucket <= minute - windowMinutes) this.buckets.delete(bucket)
  }
}
