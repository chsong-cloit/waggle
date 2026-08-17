import { Module } from '@nestjs/common'
import { AgentRuntimeModule } from './modules/agent-runtime/agent-runtime.module.js'
import { JobsModule } from './modules/jobs/jobs.module.js'
import { LlmGatewayModule } from './modules/llm-gateway/llm-gateway.module.js'
import { OrchestrationModule } from './modules/orchestration/orchestration.module.js'
import { SkillsModule } from './modules/skills/skills.module.js'
import { CalendarModule } from './modules/calendar/calendar.module.js'
import { ContextHubModule } from './modules/context-hub/context-hub.module.js'
import { IdentityModule } from './modules/identity/identity.module.js'
import { McpServerModule } from './modules/mcp-server/mcp-server.module.js'
import { NotifyModule } from './modules/notify/notify.module.js'
import { SafetyModule } from './modules/safety/safety.module.js'
import { SandboxModule } from './modules/sandbox/sandbox.module.js'
import { WorkspaceModule } from './modules/workspace/workspace.module.js'
import { CodingAgentModule } from './modules/coding-agent/coding-agent.module.js'
import { WorkGraphModule } from './modules/work-graph/work-graph.module.js'

/**
 * 모듈러 모놀리스의 루트.
 *
 * AD-1: 쓰기(소유권) 의존은 비순환이고 교차 모듈 읽기는 query port 로만 한다.
 * `safety` 는 `@Global` 이라 모든 모듈이 게이트·감사에 닿지만, 반대로 safety 는 어떤
 * 도메인 모듈도 import 하지 않는다 — 확정 액션은 핸들러 역전으로 호출된다.
 *
 * Epic 1~6 범위: identity · safety · work-graph · context-hub(문서+번들) · notify · mcp-server · calendar.
 * Epic 8 에서 workspace·sandbox 가 붙어 모듈 구성이 완성된다.
 */
@Module({
  imports: [IdentityModule, SafetyModule, WorkGraphModule, ContextHubModule, 
    NotifyModule,
    McpServerModule,
    CalendarModule,
    // 에이전트 커널 — AD-3(단일 포트) · AD-4(단일 루프) · AD-17(스킬) · AD-18/19(런) · AD-5(잡)
    LlmGatewayModule,
    AgentRuntimeModule,
    SkillsModule,
    JobsModule,
    OrchestrationModule,
    // 비개발자 워크스페이스 — AD-13(샌드박스 격리) · AD-4(단일 루프)
    SandboxModule,
    WorkspaceModule,
    // FR-26: 사내 vLLM 위의 코딩 에이전트. 외부 LLM API 를 못 쓰는 환경에서
    // 개발자에게 AI 를 전달하는 실제 경로다(MCP 만으로는 붙일 클라이언트가 없다).
    CodingAgentModule,
  ],
})
export class AppModule {}
