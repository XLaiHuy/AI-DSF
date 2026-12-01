import { Global, Module } from '@nestjs/common'
import { PresenceService } from './presence.service'
import { PrismaService } from './prisma.service'
import { RedisService } from './redis.service'

@Global()
@Module({
  providers: [PrismaService, RedisService, PresenceService],
  exports: [PrismaService, RedisService, PresenceService],
})
export class PrismaModule {}
