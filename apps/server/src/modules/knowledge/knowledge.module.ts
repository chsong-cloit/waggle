import { Module, forwardRef } from '@nestjs/common'
import { DocService } from './doc.service.js'
import { DocController } from './doc.controller.js'
import { InboxModule } from '../inbox/inbox.module.js'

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
  imports: [forwardRef(() => InboxModule)],
  controllers: [DocController],
  providers: [DocService],
  exports: [DocService],
})
export class KnowledgeModule {}
