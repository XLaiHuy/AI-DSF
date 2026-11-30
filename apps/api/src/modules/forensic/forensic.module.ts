import { BullModule } from '@nestjs/bullmq'
import { CommunityProposalProcessor, communityProposalQueue } from './community-proposal.processor'
import { Module } from '@nestjs/common'
import { SurveyCalcModule } from '../survey-calc/survey-calc.module'
import { RadarSpotlightModule } from '../radar/radar-spotlight.module'
import { CopilotToolsService } from './copilot-tools.service'
import { CopilotActions } from './copilot-actions'
import { CopilotThreadController, UserMemoryController } from './copilot-thread.controller'
import { CopilotThreadService } from './copilot-thread.service'
import { ConversationSessionStore } from './conversation-session.store'
import { ForensicController } from './forensic.controller'
import { ForensicService } from './forensic.service'
import { ThreatMemoryService } from './threat-memory.service'
import { UserMemoryService } from './user-memory.service'

@Module({
  imports: [SurveyCalcModule, RadarSpotlightModule, BullModule.registerQueue({ name: communityProposalQueue })],
  controllers: [ForensicController, CopilotThreadController, UserMemoryController],
  providers: [ConversationSessionStore, CopilotToolsService, ForensicService, ThreatMemoryService, CommunityProposalProcessor,
    CopilotActions, CopilotThreadService, UserMemoryService],
  exports: [ThreatMemoryService],
})
export class ForensicModule {}
