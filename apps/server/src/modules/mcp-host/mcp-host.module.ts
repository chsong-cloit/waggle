import { Module } from '@nestjs/common'
import { AuthModule } from '../auth/auth.module.js'
import { KnowledgeModule } from '../knowledge/knowledge.module.js'
import { WorkModule } from '../work/work.module.js'
import { CodeSessionModule } from '../code-session/code-session.module.js'
import { McpHostController } from './mcp-host.controller.js'
import { DocsMcpService } from './docs-mcp.service.js'
import { WorkMcpService } from './work-mcp.service.js'

/**
 * Waggle 이 **MCP 서버로** 서는 자리 — 바깥 도구가 개인 접근 토큰으로 팀 문서를 읽고 쓰고,
 * 코딩하는 동안 이슈·스프린트를 저절로 맞춘다.
 *
 * `mcp` 모듈과 방향이 반대다: 그쪽은 Waggle 의 AI 가 바깥 도구를 **부르는** 클라이언트이고,
 * 여기는 바깥 도구가 Waggle 을 부르는 서버다. 이름을 갈라 둔 이유가 그것이다.
 *
 * WorkModule — 이슈의 쓰기 경로는 거기 하나뿐이다(전이 검증 · 활동 기록).
 * CodeSessionModule — 자리 정하기·시작하기(`WorkAutoService`)를 코딩 세션과 **같은 것**으로 쓴다.
 */
@Module({
  imports: [AuthModule, KnowledgeModule, WorkModule, CodeSessionModule],
  controllers: [McpHostController],
  providers: [DocsMcpService, WorkMcpService],
})
export class McpHostModule {}
