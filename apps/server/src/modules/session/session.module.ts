import { Module } from '@nestjs/common'
import { DocSessionService } from './doc-session.service.js'
import { DocSessionController } from './doc-session.controller.js'
import { LlmModule } from '../llm/llm.module.js'
import { InboxModule } from '../inbox/inbox.module.js'
import { StorageModule } from '../storage/storage.module.js'
// 올린 데이터 파일도 붙을 때 한 번 읽힌다 — 읽는 규칙은 첨부 모듈 한 곳에 있다.
import { AttachmentModule } from '../attachment/attachment.module.js'

@Module({
  imports: [LlmModule, InboxModule, StorageModule, AttachmentModule],
  controllers: [DocSessionController],
  providers: [DocSessionService],
  exports: [DocSessionService],
})
export class SessionModule {}
