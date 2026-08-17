import { Body, Controller, Get, Module, Param, Post, Query, Req, UseGuards } from '@nestjs/common'
import { SendCodingMessage, StartCodingSession } from '@waggle/contracts'
import { AuthGuard, type AuthedRequest } from '../identity/auth.guard.js'
import { ZodPipe } from '../../zod.pipe.js'
import { ContextHubModule } from '../context-hub/context-hub.module.js'
import { WorkGraphModule } from '../work-graph/work-graph.module.js'
import { CodingAgentService } from './coding-agent.service.js'

/**
 * 코딩 에이전트 세션 (FR-26).
 *
 * 세션은 개인 스코프다 — 목록·상세 모두 소유자만 접근한다. 파일 편집·명령 실행은
 * 승인 요청을 열 뿐이고, 실행 경로는 승인 처리(`POST /api/approvals/:id`) 하나뿐이다.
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
}

@Module({
  imports: [WorkGraphModule, ContextHubModule],
  controllers: [CodingSessionController],
  providers: [CodingAgentService],
  exports: [CodingAgentService],
})
export class CodingAgentModule {}
