import { Module, forwardRef } from '@nestjs/common'
import { DocService } from './doc.service.js'
import { DocController } from './doc.controller.js'
import { InboxModule } from '../inbox/inbox.module.js'
import { StorageModule } from '../storage/storage.module.js'
// 문서 첨부도 붙을 때 한 번 읽힌다 — 읽는 규칙은 첨부 모듈 한 곳에 있다.
import { AttachmentModule } from '../attachment/attachment.module.js'
// 승인할 때 한 번 읽어 요약·핵심어를 적는다 — 모델 호출은 `RunService` 하나로 나간다(A-3).
import { LlmModule } from '../llm/llm.module.js'
import { DocDigestService } from './doc-digest.service.js'
import { DocStaleService } from './doc-stale.service.js'
// 승인 때 읽기는 잡 큐로 간다 — api 는 넣고 worker 가 읽는다(A-2).
import { JobsModule } from '../jobs/jobs.module.js'

/**
 * 팀 문서 모듈 — `knowledge` 화면(R-29~R-33).
 *
 * T-51: CRUD · T-52: 승격·승인·스냅샷 · T-53: 문단 앵커 · T-54: diff · T-55: 첨부(링크)
 *
 * 핵심: AI는 스냅샷만 읽는다. body는 편집 중이므로 AI 컨텍스트에서 제외.
 */
@Module({
  // 승인 요청·결과를 상대의 «나를 기다리는 것» 에 넣기 위해.
  // 수신함 쪽도 이 모듈을 쓴다(인라인 승인) — **양쪽 다** forwardRef 여야 한다.
  // 한쪽만 감싸면 남은 쪽이 먼저 평가되며 «before initialization» 로 죽는다.
  imports: [forwardRef(() => InboxModule), StorageModule, AttachmentModule, LlmModule, JobsModule],
  controllers: [DocController],
  providers: [DocService, DocDigestService, DocStaleService],
  // DocStaleService — 코드 저장소 모듈이 «기본 브랜치에 이 파일들이 바뀌었다» 를 여기 알린다(문서 낡음 감지)
  exports: [DocService, DocDigestService, DocStaleService],
})
export class KnowledgeModule {}
