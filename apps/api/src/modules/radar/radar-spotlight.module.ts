import { Module } from '@nestjs/common'
import { ProactiveAlertsService } from './proactive-alerts.service'
import { RadarSpotlightService } from './radar-spotlight.service'

@Module({
  providers: [RadarSpotlightService, ProactiveAlertsService],
  exports: [RadarSpotlightService, ProactiveAlertsService],
})
export class RadarSpotlightModule {}
