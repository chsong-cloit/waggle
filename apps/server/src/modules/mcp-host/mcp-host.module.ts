import { Module } from '@nestjs/common'
import { AuthModule } from '../auth/auth.module.js'
import { KnowledgeModule } from '../knowledge/knowledge.module.js'
import { McpHostController } from './mcp-host.controller.js'
import { DocsMcpService } from './docs-mcp.service.js'

/**
 * Waggle 이 **MCP 서버로** 서는 자리 — 바깥 도구가 개인 접근 토큰으로 팀 문서를 읽고 쓴다.
 *
 * `mcp` 모듈과 방향이 반대다: 그쪽은 Waggle 의 AI 가 바깥 도구를 **부르는** 클라이언트이고,
 * 여기는 바깥 도구가 Waggle 을 부르는 서버다. 이름을 갈라 둔 이유가 그것이다.
 */
@Module({
  imports: [AuthModule, KnowledgeModule],
  controllers: [McpHostController],
  providers: [DocsMcpService],
})
export class McpHostModule {}
