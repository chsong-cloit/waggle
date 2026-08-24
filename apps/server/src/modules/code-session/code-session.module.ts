import { Module } from '@nestjs/common'
import { CodeSessionService } from './code-session.service.js'
import { CodeIndexService } from './code-index.service.js'
import { CodeSessionController } from './code-session.controller.js'
import { LlmModule } from '../llm/llm.module.js'
import { AgentService } from './agent.service.js'
import { BrokerClient } from './broker.client.js'
import { McpClient } from './mcp.client.js'

/**
 * 코딩 세션 모듈 — `code-session` 화면(R-43~R-58).
 *
 * T-61~T-6F: 세션 수명·컨텍스트·에이전트 루프·승인·인덱스·체크포인트·장기 프로세스.
 * LlmModule에서 RunService를 import.
 */
@Module({
  imports: [LlmModule],
  controllers: [CodeSessionController],
  providers: [CodeSessionService, CodeIndexService, AgentService, BrokerClient, McpClient],
  exports: [CodeSessionService, CodeIndexService, BrokerClient],
})
export class CodeSessionModule {}
