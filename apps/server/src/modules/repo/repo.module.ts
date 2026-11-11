import { Module } from '@nestjs/common'
import { AuthModule } from '../auth/auth.module.js'
import { InboxModule } from '../inbox/inbox.module.js'
import { JobsModule } from '../jobs/jobs.module.js'
import { WorkModule } from '../work/work.module.js'
import { KnowledgeModule } from '../knowledge/knowledge.module.js'
import { LlmModule } from '../llm/llm.module.js'
import { RepoController } from './repo.controller.js'
import { RepoHookController } from './repo-hook.controller.js'
import { RepoService } from './repo.service.js'
import { RepoSyncService } from './repo-sync.service.js'
import { RepoReviewService } from './repo-review.service.js'
import { RepoCodeService } from './repo-code.service.js'

/**
 * 코드 저장소 (F-16 · T-9) — 저장소의 브랜치·커밋·PR 이 이슈로 돌아온다. **읽기 전용 어댑터**다(A-17).
 *
 * 호스트는 포트 하나(`host.ts`) 뒤에 둘이 있다 — `github.ts` · `gitlab.ts`. 그 위는 호스트를 모른다.
 *
 * WorkModule — 이슈를 옮기는 길은 거기 하나뿐이다(전이 검증 · 활동 기록 · 자동화 규칙). 여기서 상태 칸을 직접 쓰지 않는다.
 * JobsModule — 끌어오기는 worker 가 한다(A-2). api 는 줄에 세우기만 한다.
 * InboxModule — 붙은 것이 바뀌면 열어 둔 이슈 화면이 따라온다(SSE).
 */
@Module({
  // KnowledgeModule — 기본 브랜치에 들어온 변경을 팀 문서와 견준다(문서 낡음 감지). 어느 문서가 그 파일을 말하는지는 그쪽이 안다.
  // LlmModule — «팀 문서에 비춰 보기» 의 모델 호출은 `RunService` 하나로 나간다(A-3).
  imports: [AuthModule, WorkModule, JobsModule, InboxModule, KnowledgeModule, LlmModule],
  controllers: [RepoController, RepoHookController],
  providers: [RepoService, RepoSyncService, RepoReviewService, RepoCodeService],
  // RepoCodeService — 문서 세션이 «코드 저장소도 읽기» 를 켠 턴에서 물음과 맞는 코드를 받아 간다(코드에 묻기)
  exports: [RepoService, RepoCodeService],
})
export class RepoModule {}
