import { Module } from '@nestjs/common'
import { CodeSessionService } from './code-session.service.js'
import { CodeIndexService } from './code-index.service.js'
import { CodeSessionController } from './code-session.controller.js'
import { LlmModule } from '../llm/llm.module.js'
import { WorkModule } from '../work/work.module.js'
import { AgentService } from './agent.service.js'
import { McpClient } from './mcp.client.js'

/**
 * 코딩 세션 모듈 — `code-session` 화면(R-43~R-58).
 *
 * T-61~T-6F: 세션 수명·컨텍스트·에이전트 루프·승인·인덱스·체크포인트·장기 프로세스.
 * LlmModule에서 RunService를 import.
 */
@Module({
  // WorkModule — 이슈 상태·코멘트의 **쓰기 경로는 거기 하나뿐이다.** 세션이 따로
  // 만들면 전이 검증과 활동 기록을 두 번 짜게 되고, 언젠가 한쪽만 고쳐진다.
  imports: [LlmModule, WorkModule],
  controllers: [CodeSessionController],
  providers: [CodeSessionService, CodeIndexService, AgentService, McpClient],
  exports: [CodeSessionService, CodeIndexService],
})
export class CodeSessionModule {}
