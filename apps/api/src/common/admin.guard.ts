import { timingSafeEqual } from 'node:crypto'
import { CanActivate, ExecutionContext, ForbiddenException, Injectable, Optional } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { JwtService } from '@nestjs/jwt'
import type { FastifyRequest } from 'fastify'
import { authCookie, verifySessionClaims } from './guest-session.guard'
import { PrismaService } from './prisma.service'
import { PresenceService } from './presence.service'

@Injectable()
export class AdminGuard implements CanActivate {
  constructor(
    private readonly config: ConfigService,
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
    @Optional() private readonly presence?: PresenceService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<FastifyRequest>()
    const signed = request.cookies[authCookie]
    const cookie = signed ? request.unsignCookie(signed) : undefined
    const bearer = /^Bearer ([^\s]+)$/i.exec(request.headers.authorization ?? '')?.[1]
    for (const token of new Set([cookie?.valid ? cookie.value : undefined, bearer])) {
      if (!token) continue
      const claims = await verifySessionClaims(this.jwt, token)
      if (!claims) continue
      const user = await this.prisma.user.findUnique({
        where: { id: claims.sub }, select: { role: true, sessionVersion: true, presenceIndex: true },
      })
      if (user?.role === 'ADMIN' && user.sessionVersion === claims.sv) {
        void this.presence?.touchUser(user.presenceIndex)
        return true
      }
    }

    const configuredKey = this.config.get<string>('ADMIN_API_KEY')?.trim()
    const headerValue = request.headers['x-admin-key']
    if (configuredKey && typeof headerValue === 'string') {
      const provided = Buffer.from(headerValue, 'utf8')
      const expected = Buffer.from(configuredKey, 'utf8')
      if (provided.length === expected.length && timingSafeEqual(provided, expected)) return true
    }

    throw new ForbiddenException({
      errorCode: 'ERR_FORBIDDEN',
      message: 'Yêu cầu tài khoản quản trị hợp lệ.',
    })
  }
}
