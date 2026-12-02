import { ProductScheduler, productQueue } from './product-scheduler'
import { MaintenanceScheduler, maintenanceQueue } from './maintenance-scheduler'
import { Module } from '@nestjs/common'
import { BullModule } from '@nestjs/bullmq'
import { AdminGuard } from '../../common/admin.guard'
import { RadarModule } from '../radar/radar.module'
import { AdminController } from './admin.controller'
import { AdminService } from './admin.service'
import { ForensicModule } from '../forensic/forensic.module'
import { threatIntakeQueue, ThreatIntakeService } from './threat-intake.service'
import { ThreatReviewService } from './threat-review.service'
import { SurveyCalcModule } from '../survey-calc/survey-calc.module'
import { LoanRateProposalController } from './loan-rate-proposal.controller'
import { LoanRateProposalService } from './loan-rate-proposal.service'

@Module({
  imports: [RadarModule, ForensicModule, SurveyCalcModule,
    BullModule.registerQueue({ name: threatIntakeQueue }, { name: productQueue }, { name: maintenanceQueue })],
  controllers: [AdminController, LoanRateProposalController],
  providers: [ProductScheduler, MaintenanceScheduler, AdminService, AdminGuard, ThreatIntakeService, ThreatReviewService, LoanRateProposalService],
})
export class AdminModule {}
