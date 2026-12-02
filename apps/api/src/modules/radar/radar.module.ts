import { BullModule } from '@nestjs/bullmq'
import { Module } from '@nestjs/common'
import { RadarController, RadarMediaController } from './radar.controller'
import { RadarService } from './radar.service'
import { ForensicModule } from '../forensic/forensic.module'
import { ProactiveAlertsController } from './proactive-alerts.controller'
import { RadarSpotlightModule } from './radar-spotlight.module'

@Module({
  imports: [ForensicModule, RadarSpotlightModule, BullModule.registerQueue({ name: 'radar-ingestion' })],
  controllers: [RadarMediaController, RadarController, ProactiveAlertsController],
  providers: [RadarService],
  exports: [RadarService],
})
export class RadarModule {}
