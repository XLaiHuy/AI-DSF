import { Body, Controller, Get, HttpCode, Post, Req, UseGuards } from '@nestjs/common'
import { DismissProactiveAlertSchema } from '@fincopilot/shared-types'
import type { FastifyRequest } from 'fastify'
import { GuestSessionGuard } from '../../common/guest-session.guard'
import { ZodValidationPipe } from '../../common/zod-validation.pipe'
import { ProactiveAlertsService } from './proactive-alerts.service'

@Controller('profile/proactive-alerts')
@UseGuards(GuestSessionGuard)
export class ProactiveAlertsController {
  constructor(private readonly alerts: ProactiveAlertsService) {}

  @Get()
  list(@Req() request: FastifyRequest) { return this.alerts.list(request.session) }

  @Post('dismiss')
  @HttpCode(204)
  dismiss(@Req() request: FastifyRequest, @Body(new ZodValidationPipe(DismissProactiveAlertSchema)) body: { key: string }) {
    return this.alerts.dismiss(request.session, body.key)
  }
}
