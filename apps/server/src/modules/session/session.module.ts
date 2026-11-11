import { Module } from '@nestjs/common'
import { DocSessionService } from './doc-session.service.js'
import { DocSessionController } from './doc-session.controller.js'
import { LlmModule } from '../llm/llm.module.js'
import { InboxModule } from '../inbox/inbox.module.js'
import { StorageModule } from '../storage/storage.module.js'
// 올린 데이터 파일도 붙을 때 한 번 읽힌다 — 읽는 규칙은 첨부 모듈 한 곳에 있다.
import { AttachmentModule } from '../attachment/attachment.module.js'
// 턴은 잡 큐로 간다 — api 는 넣고 worker 가 돌린다(A-2).
import { JobsModule } from '../jobs/jobs.module.js'
import { RepoModule } from '../repo/repo.module.js'

@Module({
  // RepoModule — «코드 저장소도 읽기» 를 켠 세션은 물음과 맞는 저장소의 코드를 근거로 받는다(코드에 묻기)
  imports: [LlmModule, InboxModule, StorageModule, AttachmentModule, JobsModule, RepoModule],
  controllers: [DocSessionController],
  providers: [DocSessionService],
  exports: [DocSessionService],
})
export class SessionModule {}
