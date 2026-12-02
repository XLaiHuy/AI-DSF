import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Req, UseGuards } from '@nestjs/common'
import {
  DebtOptimizationRequestSchema, PortfolioStressRequestSchema,
  UserFinancialGoalInputSchema, UserFinancialGoalPatchSchema, UserLoanAccountInputSchema, UserLoanAccountPatchSchema,
  type UserFinancialGoalInput, type UserLoanAccountInput,
} from '@fincopilot/shared-types'
import type { FastifyRequest } from 'fastify'
import { z } from 'zod'
import { GuestSessionGuard } from '../../common/guest-session.guard'
import { ZodValidationPipe } from '../../common/zod-validation.pipe'
import { PortfolioService } from './portfolio.service'

const idPipe = new ZodValidationPipe(z.uuid())

@Controller('profile')
@UseGuards(GuestSessionGuard)
export class PortfolioController {
  constructor(private readonly portfolio: PortfolioService) {}

  @Get('loans')
  loans(@Req() request: FastifyRequest) { return this.portfolio.listLoans(request.session) }

  @Get('loans/:id')
  loan(@Req() request: FastifyRequest, @Param('id', idPipe) id: string) { return this.portfolio.getLoan(request.session, id) }

  @Post('loans')
  addLoan(@Req() request: FastifyRequest, @Body(new ZodValidationPipe(UserLoanAccountInputSchema)) body: UserLoanAccountInput) {
    return this.portfolio.createLoan(request.session, body)
  }

  @Patch('loans/:id')
  editLoan(@Req() request: FastifyRequest, @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(UserLoanAccountPatchSchema)) body: Partial<UserLoanAccountInput>) {
    return this.portfolio.updateLoan(request.session, id, body)
  }

  @Delete('loans/:id')
  @HttpCode(204)
  removeLoan(@Req() request: FastifyRequest, @Param('id', idPipe) id: string) { return this.portfolio.deleteLoan(request.session, id) }

  @Get('goals')
  goals(@Req() request: FastifyRequest) { return this.portfolio.listGoals(request.session) }

  @Get('goals/:id')
  goal(@Req() request: FastifyRequest, @Param('id', idPipe) id: string) { return this.portfolio.getGoal(request.session, id) }

  @Post('goals')
  addGoal(@Req() request: FastifyRequest, @Body(new ZodValidationPipe(UserFinancialGoalInputSchema)) body: UserFinancialGoalInput) {
    return this.portfolio.createGoal(request.session, body)
  }

  @Patch('goals/:id')
  editGoal(@Req() request: FastifyRequest, @Param('id', idPipe) id: string,
    @Body(new ZodValidationPipe(UserFinancialGoalPatchSchema)) body: Partial<UserFinancialGoalInput>) {
    return this.portfolio.updateGoal(request.session, id, body)
  }

  @Delete('goals/:id')
  @HttpCode(204)
  removeGoal(@Req() request: FastifyRequest, @Param('id', idPipe) id: string) { return this.portfolio.deleteGoal(request.session, id) }

  @Post('portfolio/optimize-debt')
  @HttpCode(200)
  optimize(@Req() request: FastifyRequest, @Body(new ZodValidationPipe(DebtOptimizationRequestSchema)) body: z.infer<typeof DebtOptimizationRequestSchema>) {
    return this.portfolio.optimizeDebt(request.session, body.extraMonthlyBudgetVnd)
  }

  @Post('portfolio/stress-test')
  @HttpCode(200)
  stress(@Req() request: FastifyRequest, @Body(new ZodValidationPipe(PortfolioStressRequestSchema)) body: z.infer<typeof PortfolioStressRequestSchema>) {
    return this.portfolio.stress(request.session, body)
  }
}
