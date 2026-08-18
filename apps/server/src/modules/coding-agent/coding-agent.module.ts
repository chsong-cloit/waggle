import { Body, Controller, Get, Module, Param, Patch, Post, Query, Req, UseGuards } from '@nestjs/common'
import { SendCodingMessage, StartCodingSession, UpdateCodingSession } from '@waggle/contracts'
import { AuthGuard, type AuthedRequest } from '../identity/auth.guard.js'
import { ZodPipe } from '../../zod.pipe.js'
import { ContextHubModule } from '../context-hub/context-hub.module.js'
import { WorkGraphModule } from '../work-graph/work-graph.module.js'
import { CodingAgentService } from './coding-agent.service.js'
import { LocalBrokerClient } from './local-broker-client.js'
import { McpClient } from './mcp-client.js'

/**
 * 코딩 에이전트 세션 (FR-26).
 *
 * 세션은 개인 스코프다 — 목록·상세 모두 소유자만 접근한다. 파일 편집·명령 실행은
 * 승인 요청을 열 뿐이고, 실행 경로는 승인 처리(`POST /api/approvals/:id`) 하나뿐이다.
 * 세션 단위 자동 승인(autoApproved)을 켜면 게이트 도구도 자율 실행된다(AD-21).
 * 로컬 브로커(brokerUrl)가 연결되면 샌드박스 대신 로컬 프로젝트에서 직접 코딩한다.
 */
@Controller('api/coding-sessions')
@UseGuards(AuthGuard)
class CodingSessionController {
  constructor(private readonly coding: CodingAgentService) {}

  @Get()
  list(@Req() req: AuthedRequest, @Query('projectId') projectId: string) {
    return this.coding.list(projectId, req.principal!)
  }

  @Post()
  start(@Req() req: AuthedRequest, @Body(new ZodPipe(StartCodingSession)) body: StartCodingSession) {
    return this.coding.start(body, req.principal!)
  }

  @Get(':id')
  get(@Req() req: AuthedRequest, @Param('id') id: string) {
    return this.coding.get(id, req.principal!)
  }

  @Post(':id/messages')
  send(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Body(new ZodPipe(SendCodingMessage)) body: SendCodingMessage,
  ) {
    return this.coding.send(id, body.content, req.principal!)
  }

  @Post(':id/close')
  close(@Req() req: AuthedRequest, @Param('id') id: string) {
    return this.coding.close(id, req.principal!)
  }

  /** 세션 런타임 업데이트 — 플랜 모드를 중간에 켜고 끈다. */
  @Patch(':id')
  update(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Body(new ZodPipe(UpdateCodingSession)) body: UpdateCodingSession,
  ) {
    return this.coding.update(id, body, req.principal!)
  }

  /** 세션 파일 읽기 — UI 파일 뷰어가 트리에서 파일을 클릭했을 때 쓴다. */
  @Get(':id/files/:path')
  async readFile(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Param('path') path: string,
  ) {
    return this.coding.readFile(id, decodeURIComponent(path), req.principal!)
  }

  /** progress.md 조회 — 이어가기 배너용. */
  @Get(':id/progress')
  getProgress(@Req() req: AuthedRequest, @Param('id') id: string) {
    return this.coding.getProgress(id, req.principal!)
  }
}

@Module({
  imports: [WorkGraphModule, ContextHubModule],
  controllers: [CodingSessionController],
  providers: [CodingAgentService, LocalBrokerClient, McpClient],
  exports: [CodingAgentService],
})
export class CodingAgentModule {}
