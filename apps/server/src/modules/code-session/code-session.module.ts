import { Module } from '@nestjs/common'
import { CodeSessionService } from './code-session.service.js'
import { CodeIndexService } from './code-index.service.js'
import { CodeSessionController } from './code-session.controller.js'
import { LlmModule } from '../llm/llm.module.js'
import { WorkModule } from '../work/work.module.js'
import { AgentService } from './agent.service.js'
import { WorkAutoService } from './work-auto.service.js'
import { CursorEngine } from './cursor-engine.service.js'
import { McpModule } from '../mcp/mcp.module.js'
import { JobsModule } from '../jobs/jobs.module.js'

/**
 * 코딩 세션 모듈 — `code-session` 화면(R-43~R-58).
 *
 * T-61~T-6F: 세션 수명·컨텍스트·에이전트 루프·승인·인덱스·체크포인트·장기 프로세스.
 * LlmModule에서 RunService를 import.
 */
// 세션이 팀 문서를 올린다(`publish_doc`) — 쓰기는 문서 서비스가 한다
import { KnowledgeModule } from '../knowledge/knowledge.module.js'
// 팀 컨벤션 — 턴마다 맥락에 싣고, 되풀이한 정정을 관찰한다
import { ConventionModule } from '../convention/convention.module.js'

@Module({
  // WorkModule — 이슈 상태·코멘트의 **쓰기 경로는 거기 하나뿐이다.** 세션이 따로
  // 만들면 전이 검증과 활동 기록을 두 번 짜게 되고, 언젠가 한쪽만 고쳐진다.
  // McpModule — MCP 서버는 이제 **화면에서 등록**한다. 클라이언트를 여기서 들고 있지
  // 않고 그 모듈에서 받아 쓴다(A-1: 남의 모듈 속살을 직접 주입하지 않는다).
  // JobsModule — 턴은 잡 큐로 간다. api 는 넣고, 에이전트 루프는 worker 에서 돈다(A-2).
  imports: [LlmModule, WorkModule, McpModule, JobsModule, KnowledgeModule, ConventionModule],
  controllers: [CodeSessionController],
  // CursorEngine — 코딩 세션의 모델 호출을 Cursor SDK 로 돌리는 자리(`CODE_ENGINE=cursor`). 꺼져 있으면 아무것도 하지 않는다
  providers: [CodeSessionService, CodeIndexService, AgentService, WorkAutoService, CursorEngine],
  // WorkAutoService — 자리 정하기·시작하기는 바깥 도구(MCP `start_work`)도 같은 길로 간다
  exports: [CodeSessionService, CodeIndexService, WorkAutoService],
})
export class CodeSessionModule {}
