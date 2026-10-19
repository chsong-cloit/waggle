import { Module } from '@nestjs/common'
import { AttachmentDigestService } from './attachment-digest.service.js'
import { AttachmentController } from './attachment.controller.js'
import { StorageModule } from '../storage/storage.module.js'
import { LlmModule } from '../llm/llm.module.js'
// pdf·xlsx·docx·pptx 에서 글을 뽑는 일은 **망이 끊긴 곳**에서 한다(A-15).
import { SandboxModule } from '../sandbox/sandbox.module.js'
// 붙일 때 읽기는 잡 큐로 간다 — api 는 넣고 worker 가 읽는다(A-2).
import { JobsModule } from '../jobs/jobs.module.js'

/**
 * 첨부 요약 모듈 — 「붙일 때 한 번 읽고, 쓸 때 펼친다」.
 *
 * 첨부가 붙는 자리는 셋(이슈·팀 문서·문서 세션)이고 **읽는 규칙은 하나**다.
 * 그래서 붙이는 쪽은 각 도메인 모듈에 두고, 읽는 쪽만 여기 모은다 —
 * 세 곳이 각자 요약을 만들면 「문서에서는 그림을 읽는데 이슈에서는 안 읽는」 차이가
 * 생기고, 그 차이는 화면에서 설명되지 않는다.
 */
@Module({
  imports: [StorageModule, LlmModule, SandboxModule, JobsModule],
  controllers: [AttachmentController],
  providers: [AttachmentDigestService],
  exports: [AttachmentDigestService],
})
export class AttachmentModule {}
