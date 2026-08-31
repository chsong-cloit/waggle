import { Module } from '@nestjs/common'
import { DocSessionService } from './doc-session.service.js'
import { DocSessionController } from './doc-session.controller.js'
import { LlmModule } from '../llm/llm.module.js'
import { InboxModule } from '../inbox/inbox.module.js'

@Module({
  imports: [LlmModule, InboxModule],
  controllers: [DocSessionController],
  providers: [DocSessionService],
  exports: [DocSessionService],
})
export class SessionModule {}
