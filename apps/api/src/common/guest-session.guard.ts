import { randomUUID } from 'node:crypto'
import { CanActivate, ExecutionContext, Injectable, Optional, UnauthorizedException } from '@nestjs/common'
import { JwtService } from '@nestjs/jwt'
import type { SessionContext } from '@fincopilot/shared-types'
import type { FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { PresenceService } from './presence.service'

declare module 'fastify' {
  interface FastifyRequest {
    session: SessionContext
    guestSessionId?: string
  }
}

export const guestCookie = 'guest_session_id'
export const authCookie = 'auth_token'
export const sessionCookieOptions = {
  path: '/',
  httpOnly: true,
  sameSite: 'lax',
  secure: process.env.NODE_ENV === 'production',
  signed: true,
} as const
const uuid = z.uuid()

const sessionClaims = z.object({ sub: uuid, sv: z.number().int().nonnegative().max(2_147_483_647).default(0) })

export async function verifySessionClaims(jwt: JwtService, token: string) {
  try {
    return sessionClaims.parse(await jwt.verifyAsync(token, { algorithms: ['HS256'] }))
  } catch {
    return null
  }
}

@Injectable()
export class GuestSessionGuard implements CanActivate {
  constructor(private readonly jwt: JwtService, @Optional() private readonly presence?: PresenceService) {}

  private async signedInUser(token: string) {
    const claims = await verifySessionClaims(this.jwt, token)
    if (!claims) return null
    if (!this.presence) return claims.sub
    const identity = await this.presence.verifyUser(claims.sub, claims.sv)
    if (!identity) return null
    void this.presence.touchUser(identity.presenceIndex)
    return claims.sub
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<FastifyRequest>()
    const reply = context.switchToHttp().getResponse<FastifyReply>()
    reply.header('Cache-Control', 'no-store')

    const cookie = request.cookies[guestCookie]
    const unsigned = cookie ? request.unsignCookie(cookie) : undefined
    const parsed = uuid.safeParse(unsigned?.valid ? unsigned.value : undefined)
    request.guestSessionId = parsed.success ? parsed.data : undefined

    const signedAuth = request.cookies[authCookie]
    if (signedAuth) {
      const auth = request.unsignCookie(signedAuth)
      const userId = auth.valid ? await this.signedInUser(auth.value) : null
      if (userId) {
        request.session = { kind: 'user', userId }
        return true
      }
      reply.clearCookie(authCookie, sessionCookieOptions)
    }

    if (request.headers.authorization !== undefined) {
      const token = /^Bearer ([^\s]+)$/i.exec(request.headers.authorization)?.[1]
      const userId = token ? await this.signedInUser(token) : null
      if (!userId) throw new UnauthorizedException()
      request.session = { kind: 'user', userId }
      return true
    }

    const guestSessionId = request.guestSessionId ?? randomUUID()
    request.guestSessionId = guestSessionId
    request.session = { kind: 'guest', guestSessionId }
    if (parsed.success) void this.presence?.touchGuest(parsed.data)

    // Parallel reads can use an ephemeral guest ID. Only writes establish a new guest cookie.
    if ((!parsed.success && request.method !== 'GET' && request.method !== 'HEAD') || unsigned?.renew) {
      reply.setCookie(guestCookie, guestSessionId, {
        ...sessionCookieOptions,
        maxAge: 60 * 60 * 24 * 30,
      })
    }

    return true
  }

}
