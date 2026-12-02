import { Body, Controller, Get, HttpCode, Param, Post, Req, UseGuards } from '@nestjs/common'
import {
  LifeGoalPlanRequestSchema, ManualCompareRequestSchema, SurveyInvestRequestSchema, SurveyLoanRequestSchema, type LifeGoalPlanRequest,
  SurveyRefinanceRequestSchema, type ManualCompareRequest, type SurveyInvestRequest, type SurveyLoanRequest, type SurveyRefinanceRequest,
} from '@fincopilot/shared-types'
import type { FastifyRequest } from 'fastify'
import { GuestSessionGuard } from '../../common/guest-session.guard'
import { ZodValidationPipe } from '../../common/zod-validation.pipe'
import { SurveyCalcService } from './survey-calc.service'

@Controller()
@UseGuards(GuestSessionGuard)
export class SurveyCalcController {
  constructor(private readonly service: SurveyCalcService) {}

  @Post('survey/loan')
  surveyLoan(@Body(new ZodValidationPipe(SurveyLoanRequestSchema)) body: SurveyLoanRequest, @Req() request: FastifyRequest) {
    return this.service.loan(body, request.session)
  }

  @Post('survey/investment')
  surveyInvestment(@Body(new ZodValidationPipe(SurveyInvestRequestSchema)) body: SurveyInvestRequest, @Req() request: FastifyRequest) {
    return this.service.investment(body, request.session)
  }

  @Post('survey/goal-plan')
  @HttpCode(200)
  goalPlan(@Body(new ZodValidationPipe(LifeGoalPlanRequestSchema)) body: LifeGoalPlanRequest, @Req() request: FastifyRequest) {
    return this.service.goalPlan(body, request.session)
  }

  @Post('calculator/manual-compare')
  compareManual(@Body(new ZodValidationPipe(ManualCompareRequestSchema)) body: ManualCompareRequest, @Req() request: FastifyRequest) {
    return this.service.manualCompare(body, request.session)
  }

  @Get('calculator/manual-from-audit/:auditId')
  manualFromAudit(@Req() request: FastifyRequest, @Param('auditId') auditId: string) {
    return this.service.manualFromAudit(auditId, request.session)
  }

  @Get('survey/refinance/from-audit/:auditId')
  refinanceFromAudit(@Req() request: FastifyRequest, @Param('auditId') auditId: string) {
    return this.service.refinanceFromAudit(auditId, request.session)
  }

  @Post('survey/refinance')
  refinance(@Body(new ZodValidationPipe(SurveyRefinanceRequestSchema)) body: SurveyRefinanceRequest, @Req() request: FastifyRequest) {
    return this.service.refinance(body, request.session)
  }

  @Get('survey/history')
  history(@Req() request: FastifyRequest) { return this.service.history(request.session) }

  @Get('survey/sessions/:id')
  sessionDetail(@Req() request: FastifyRequest, @Param('id') id: string) {
    return this.service.sessionDetail(request.session, id)
  }
}
