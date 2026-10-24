import { Module } from '@nestjs/common'
import { ProjectService } from './project.service.js'
import { StatusService } from './status.service.js'
import { EpicService } from './epic.service.js'
import { EpicAiService } from './epic-ai.service.js'
import { IssueService } from './issue.service.js'
import { IssueAiService } from './issue-ai.service.js'
import { TransitionService } from './transition.service.js'
import { CommentService } from './comment.service.js'
import { AttachmentService } from './attachment.service.js'
import { IssueExtensionService } from './issue-extension.service.js'
import { QueryService } from './query.service.js'
import { SavedFilterService } from './saved-filter.service.js'
import { SprintService } from './sprint.service.js'
import { SprintAiService } from './sprint-ai.service.js'
import { WorkflowService } from './workflow.service.js'
import { BoardAdvancedService } from './board-advanced.service.js'
import { ProjectController } from './project.controller.js'
import { EpicController } from './epic.controller.js'
import { EpicAiController } from './epic-ai.controller.js'
import { SprintAiController } from './sprint-ai.controller.js'
import { IssueController } from './issue.controller.js'
import { IssueAiController } from './issue-ai.controller.js'
import { BoardAdvancedController } from './board-advanced.controller.js'
import { LlmModule } from '../llm/llm.module.js'
import { InboxModule } from '../inbox/inbox.module.js'
// 이슈가 생기거나 상태가 바뀔 때 자동화 규칙을 물린다(R-24).
import { AutomationModule } from '../automation/automation.module.js'
import { StorageModule } from '../storage/storage.module.js'
// 첨부를 붙일 때 한 번 읽어 요약을 적어 둔다 — 읽는 규칙은 거기 한 곳에 있다.
import { AttachmentModule } from '../attachment/attachment.module.js'
// 이슈·코멘트·스프린트 쓰기는 권한 스킴을 지난다 — `/me` 와 같은 함수(`AuthService.can`, A-13.1).
import { AuthModule } from '../auth/auth.module.js'

/**
 * v2 work 모듈 — 프로젝트·이슈·스프린트·에픽.
 *
 * A-13: 상태·전이는 프로젝트가 소유한다.
 * 1순위: 프로젝트 일반·상태.
 * 2순위: 에픽 CRUD·의존·진척·AI.
 * 3순위: 이슈 CRUD·전이·코멘트·첨부·링크·질의·저장조건·스프린트.
 */
@Module({
  imports: [LlmModule, InboxModule, StorageModule, AttachmentModule, AutomationModule, AuthModule],
  controllers: [
    ProjectController, EpicController, EpicAiController,
    SprintAiController, IssueController, IssueAiController, BoardAdvancedController,
  ],
  providers: [
    ProjectService, StatusService,
    EpicService, EpicAiService,
    IssueService, IssueAiService, TransitionService,
    CommentService, AttachmentService,
    IssueExtensionService, QueryService,
    SavedFilterService, SprintService, SprintAiService,
    WorkflowService, BoardAdvancedService,
  ],
  exports: [
    ProjectService, StatusService,
    EpicService, EpicAiService,
    IssueService, TransitionService,
    // 코딩 세션이 «AI 가 제안한 코멘트»를 사람 손으로 붙일 때 쓴다 — 쓰기 경로는 여기 하나뿐이다
    CommentService,
    SprintService, WorkflowService,
  ],
})
export class WorkModule {}
