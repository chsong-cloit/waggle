import { Module } from '@nestjs/common'
import { PrismaModule } from './prisma.module.js'
import { AuthModule } from './modules/auth/auth.module.js'
import { WorkModule } from './modules/work/work.module.js'
import { KnowledgeModule } from './modules/knowledge/knowledge.module.js'
import { SkillModule } from './modules/skill/skill.module.js'
import { SessionModule } from './modules/session/session.module.js'
import { RunModule } from './modules/run/run.module.js'
import { SafetyModule } from './modules/safety/safety.module.js'
import { InboxModule } from './modules/inbox/inbox.module.js'
import { CalendarModule } from './modules/calendar/calendar.module.js'
import { SearchModule } from './modules/search/search.module.js'
import { InsightModule } from './modules/insight/insight.module.js'
import { AgentModule } from './modules/agent/agent.module.js'
import { LlmModule } from './modules/llm/llm.module.js'
import { SandboxModule } from './modules/sandbox/sandbox.module.js'
import { JobsModule } from './modules/jobs/jobs.module.js'
import { CodeIndexModule } from './modules/code-index/code-index.module.js'
import { CodeSessionModule } from './modules/code-session/code-session.module.js'
import { GrantModule } from './modules/grant/grant.module.js'
import { VerifyModule } from './modules/verify/verify.module.js'
import { ConventionModule } from './modules/convention/convention.module.js'
import { MessengerModule } from './modules/messenger/messenger.module.js'
import { ErrorSourceModule } from './modules/error-source/error-source.module.js'
import { DelegationModule } from './modules/delegation/delegation.module.js'
import { AutomationModule } from './modules/automation/automation.module.js'
import { HealthModule } from './modules/health/health.module.js'
import { BrokerModule } from './modules/broker/broker.module.js'
import { WorkspaceModule } from './modules/workspace/workspace.module.js'
import { McpModule } from './modules/mcp/mcp.module.js'
// 반대 방향 — 바깥 도구가 MCP 로 Waggle 팀 문서를 읽고 쓴다(`/api/mcp`).
import { McpHostModule } from './modules/mcp-host/mcp-host.module.js'
import { RepoModule } from './modules/repo/repo.module.js'
import { AttachmentModule } from './modules/attachment/attachment.module.js'

/**
 * v2 모듈러 모놀리스 루트.
 *
 * A-1: 쓰기 의존은 비순환이고 교차 모듈 읽기는 query port로만 한다.
 * `safety`는 `@Global`이라 모든 모듈이 게이트·감사에 닿는다.
 *
 * 모듈 목록(ARCHITECTURE.md §2):
 *  auth · work · knowledge · skill · session · run · safety · inbox ·
 *  calendar · insight · agent · llm · sandbox · jobs · code-index ·
 *  grant · verify · convention · automation · repo
 */
@Module({
  imports: [
    PrismaModule,
    AuthModule,
    // 로컬 실행 평면 — 데스크탑 앱이 «자기 컴퓨터» 를 붙이는 곳. 전역이다.
    BrokerModule,
    WorkspaceModule,
    // 도메인
    WorkModule,
    KnowledgeModule,
    CodeSessionModule,
    SkillModule,
    // MCP — 프로젝트·개인이 등록한 서버
    McpModule,
    McpHostModule,
    // 코드 저장소 — 브랜치·커밋·PR 이 이슈에 붙는다(읽기 전용 · A-17)
    RepoModule,
    // 첨부 요약 — 붙는 자리는 셋(이슈·문서·세션)이고 읽는 규칙은 하나다.
    AttachmentModule,
    SessionModule,
    // 실행 커널
    RunModule,
    SafetyModule,
    AgentModule,
    LlmModule,
    // 잡 큐 — api 는 넣고 worker 가 받아 돌린다(A-2). 무엇이 큐에 서는지는 `jobs/queues.ts`.
    JobsModule,
    SandboxModule,
    // 보조
    InboxModule,
    CalendarModule,
    SearchModule,
    InsightModule,
    CodeIndexModule,
    GrantModule,
    VerifyModule,
    ConventionModule,
    AutomationModule,
    // 채팅방(Slack · Teams)으로 나가는 알림 — 나가기만 한다
    MessengerModule,
    // 오류 추적 도구가 알린 오류 → 버그 이슈 — 받기만 한다
    ErrorSourceModule,
    DelegationModule,
    // 운영 표면 — 도메인이 아니다.
    HealthModule,
  ],
})
export class AppModule {}
