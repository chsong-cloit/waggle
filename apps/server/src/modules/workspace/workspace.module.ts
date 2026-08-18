import { Body, Controller, Delete, Get, Module, Param, Post, Query, Req, UseGuards } from '@nestjs/common'
import {
  AttachChatDoc,
  CreateChatSession,
  PostChatMessage,
  RequestCodeExecution,
} from '@waggle/contracts'
import { z } from 'zod'
import { AuthGuard, type AuthedRequest } from '../identity/auth.guard.js'
import { ZodPipe } from '../../zod.pipe.js'
import { WorkGraphModule } from '../work-graph/work-graph.module.js'
import { ChatService } from './chat.service.js'
import { CodeInterpreterService } from './code-interpreter.service.js'

const AmendCode = z.object({ code: z.string().min(1).max(20_000) })
type AmendCode = z.infer<typeof AmendCode>

/** 워크스페이스 채팅 (FR-18). 모든 경로가 소유자 스코프다 — 타인 세션은 404/403 이다. */
@Controller('api/chat-sessions')
@UseGuards(AuthGuard)
class ChatController {
  constructor(
    private readonly chat: ChatService,
    private readonly code: CodeInterpreterService,
  ) {}

  /**
   * 세션 목록.
   *
   * `projectId` 가 있으면 그 프로젝트의 팀 대화, 없으면 **내 개인 대화**다 —
   * 개인 대화는 프로젝트에 속하지 않으므로 파라미터가 비는 것이 정상 경로다.
   */
  @Get()
  list(
    @Req() req: AuthedRequest,
    @Query('projectId') projectId?: string,
    @Query('q') q?: string,
    @Query('epicId') epicId?: string,
  ) {
    return this.chat.list(projectId || undefined, req.principal!, q, epicId || undefined)
  }

  @Post()
  create(@Req() req: AuthedRequest, @Body(new ZodPipe(CreateChatSession)) body: CreateChatSession) {
    return this.chat.create(body, req.principal!)
  }

  @Get(':id')
  get(@Req() req: AuthedRequest, @Param('id') id: string) {
    return this.chat.get(id, req.principal!)
  }

  @Post(':id/messages')
  send(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Body(new ZodPipe(PostChatMessage)) body: PostChatMessage,
  ) {
    return this.chat.send(id, body.content, req.principal!)
  }

  @Post(':id/docs')
  attach(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Body(new ZodPipe(AttachChatDoc)) body: AttachChatDoc,
  ) {
    return this.chat.attachDoc(id, body, req.principal!)
  }

  @Delete(':id/docs/:docId')
  detach(@Req() req: AuthedRequest, @Param('id') id: string, @Param('docId') docId: string) {
    return this.chat.detachDoc(id, docId, req.principal!)
  }

  @Post(':id/archive')
  archive(@Req() req: AuthedRequest, @Param('id') id: string) {
    return this.chat.archive(id, req.principal!)
  }

  /**
   * 코드 실행 **계획** 요청 (FR-19).
   *
   * 이 엔드포인트는 코드를 실행하지 않는다 — 계획 + 승인 요청을 만들 뿐이다.
   * 실행 경로는 승인 처리(`POST /api/approvals/:id`) 하나뿐이며, `code.execute` 는
   * 우회 불가 액션이라 어떤 정책으로도 자동 허용되지 않는다(AD-13 · AD-6).
   */
  @Post(':id/code-executions')
  plan(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Body(new ZodPipe(RequestCodeExecution)) body: RequestCodeExecution,
  ) {
    return this.code.plan(id, body.request, req.principal!)
  }

  @Get(':id/code-executions')
  executions(@Req() req: AuthedRequest, @Param('id') id: string) {
    return this.code.list(id, req.principal!)
  }
}

@Controller('api/code-executions')
@UseGuards(AuthGuard)
class CodeExecutionController {
  constructor(private readonly code: CodeInterpreterService) {}

  /** 샌드박스 정책 — 승인 화면이 "무엇이 제한되는지"를 그대로 보여준다. */
  @Get('policy')
  policy() {
    return this.code.policy()
  }

  /** 승인 전 코드 수정. 승인 후에는 불가 — 승인한 것과 실행되는 것이 달라진다. */
  @Post(':id/code')
  amend(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Body(new ZodPipe(AmendCode)) body: AmendCode,
  ) {
    return this.code.amend(id, body.code, req.principal!)
  }
}

@Module({
  imports: [WorkGraphModule],
  controllers: [ChatController, CodeExecutionController],
  providers: [ChatService, CodeInterpreterService],
  exports: [ChatService, CodeInterpreterService],
})
export class WorkspaceModule {}
