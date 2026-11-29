import { BullModule } from '@nestjs/bullmq'
import { Module } from '@nestjs/common'
import { RadarController, RadarMediaController } from './radar.controller'
import { RadarService } from './radar.service'
import { ForensicModule } from '../forensic/forensic.module'
import { ProactiveAlertsController } from './proactive-alerts.controller'
import { ProactiveAlertsService } from './proactive-alerts.service'

@Module({
  imports: [ForensicModule, BullModule.registerQueue({ name: 'radar-ingestion' })],
  controllers: [RadarMediaController, RadarController, ProactiveAlertsController],
  providers: [RadarService, ProactiveAlertsService],
  exports: [RadarService],
})
export class RadarModule {}
