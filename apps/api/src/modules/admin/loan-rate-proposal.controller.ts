import { Body, Controller, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common'
import { LoanRateProposalDecisionSchema, LoanRateProposalImportSchema, LoanRateProposalStatusSchema } from '@fincopilot/shared-types'
import { z } from 'zod'
import { AdminGuard } from '../../common/admin.guard'
import { ZodValidationPipe } from '../../common/zod-validation.pipe'
import { LoanRateProposalService } from './loan-rate-proposal.service'

@Controller('admin/loan-rate-proposals')
@UseGuards(AdminGuard)
export class LoanRateProposalController {
  constructor(private readonly proposals: LoanRateProposalService) {}

  @Get()
  list(@Query('status', new ZodValidationPipe(LoanRateProposalStatusSchema.default('PENDING_REVIEW'))) status: z.infer<typeof LoanRateProposalStatusSchema>) {
    return this.proposals.list(status)
  }

  @Post()
  submit(@Body(new ZodValidationPipe(LoanRateProposalImportSchema)) input: z.infer<typeof LoanRateProposalImportSchema>) {
    return this.proposals.submit(input.proposals)
  }

  @Patch(':id')
  review(@Param('id', new ZodValidationPipe(z.uuid())) id: string,
    @Body(new ZodValidationPipe(LoanRateProposalDecisionSchema)) input: z.infer<typeof LoanRateProposalDecisionSchema>) {
    return input.status === 'APPROVED' ? this.proposals.review(id, input.status, input.targetProductId, input.observedAt)
      : this.proposals.review(id, input.status)
  }
}
