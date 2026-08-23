import { Module } from '@nestjs/common'
import { GeneralSessionService } from './general-session.service.js'
import { GeneralSessionController } from './general-session.controller.js'
import { LlmModule } from '../llm/llm.module.js'

@Module({
  imports: [LlmModule],
  controllers: [GeneralSessionController],
  providers: [GeneralSessionService],
  exports: [GeneralSessionService],
})
export class SessionModule {}
