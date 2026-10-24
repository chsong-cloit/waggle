import { Controller, Get, Post, Body, Param, Query, Req, Res, Headers } from '@nestjs/common'
import type { FastifyRequest, FastifyReply } from 'fastify'
import { HomeService } from './home.service.js'
import { InboxService, type InboxRow, type Settle } from './inbox.service.js'
import { DocService } from '../knowledge/doc.service.js'
import { SseService } from './sse.service.js'
import { AuthService } from '../auth/auth.service.js'
import { extractToken } from '../auth/auth.guard.js'

/**
 * 홈·수신함·SSE 컨트롤러.
 *
 * `GET /api/home` — 4섹션 부분 실패 허용
 * `GET /api/inbox` — 대기 항목 목록
 * `POST /api/inbox/:id/approve` · `POST /api/inbox/:id/reject` — 인라인 처리
 * `GET /api/stream` — SSE 단일 스트림
 */
@Controller('api')
export class InboxController {
  constructor(
    private readonly homeSvc: HomeService,
    private readonly inboxSvc: InboxService,
    private readonly sseSvc: SseService,
    /*
      인라인 승인이 **실제 문서 승인**을 부른다.

      서비스가 아니라 여기서 잇는 이유: `DocService` 는 승인 요청을 넣으려고
      `InboxService` 를 쓴다. 두 서비스가 서로를 import 하면 ESM 이 초기화 전에
      닿아 부팅이 죽는다(«Cannot access 'InboxService' before initialization»).
      컨트롤러는 아무도 import 하지 않으므로 여기서 잇는 것은 고리를 만들지 않는다.
    */
    private readonly docs: DocService,
    /** 스트림이 열려 있는 동안 세션을 다시 본다 — 가드와 **같은 판정**을 쓴다. */
    private readonly auth: AuthService,
  ) {}

  /**
   * 수신함 한 줄이 가리키는 것을 실제로 처리한다.
   *
   * 지금 그 자리에서 처리할 수 있는 것은 팀 문서 승인 요청뿐이다 —
   * 그래서 홈도 그 종류에만 단추를 단다(`home.service` 의 `inlineApprovable`).
   */
  private settle(userId: string, reason?: string): Settle {
    return async (item: InboxRow) => {
      if (item.kind !== 'promotion' || item.refKind !== 'doc' || !item.refId) return
      // 남이 먼저 처리했거나 문서가 지워졌다 — 승인을 다시 부르면 실패하고 줄이 영영 남는다.
      if ((await this.docs.stateOf(item.refId)) !== 'review') return 'stale'
      const role = (await this.docs.getUserRole(userId))?.role ?? 'member'
      if (reason === undefined) await this.docs.approve(item.refId, userId, role)
      else await this.docs.reject(item.refId, userId, role, reason)
    }
  }

  /** `GET /api/home?tz=Asia/Seoul` — 홈 섹션. `tz` 는 보는 사람의 시간대(«오늘»을 그 사람의 하루로 자른다). */
  @Get('home')
  async home(@Req() req: FastifyRequest, @Query('tz') tz?: string) {
    const userId = (req as any).userId as string
    return this.homeSvc.getHome(userId, tz)
  }

  /** `GET /api/inbox` — 대기 항목 */
  @Get('inbox')
  async inbox(@Req() req: FastifyRequest) {
    const userId = (req as any).userId as string
    return this.inboxSvc.list(userId)
  }

  /** `POST /api/inbox/:id/approve` — 인라인 승인 */
  @Post('inbox/:id/approve')
  async approve(@Req() req: FastifyRequest, @Param('id') id: string) {
    const userId = (req as any).userId as string
    return this.inboxSvc.approve(userId, id, this.settle(userId))
  }

  /** `POST /api/inbox/:id/reject` — 인라인 반려 (사유 필수) */
  @Post('inbox/:id/reject')
  async reject(@Req() req: FastifyRequest, @Param('id') id: string, @Body() body: { reason: string }) {
    const userId = (req as any).userId as string
    return this.inboxSvc.reject(userId, id, body.reason, this.settle(userId, body.reason))
  }

  /**
   * `GET /api/stream` — SSE 단일 스트림.
   *
   * **`passthrough` 를 쓰면 안 된다.** 그걸 켜면 핸들러가 끝난 뒤 Nest 가 반환값을
   * 한 번 더 보내는데, `subscribe` 는 이미 `reply.raw.writeHead(200)` 으로 헤더를
   * 내보내고 스트림을 열어 둔 채 즉시 반환한다. 그래서 Nest 의 전송이
   * `ERR_HTTP_HEADERS_SENT` 로 터지고, 예외 필터가 그걸 또 응답으로 보내려다 다시
   * 터진다. 결과는 500 하나가 아니라 **소켓이 끊기는 것**이었다 —
   * 붙는 쪽에는 「other side closed」로만 보여서 원인을 짚기 어려웠다.
   *
   * `@Res()` 만 쓰면 응답의 주인이 핸들러가 되고, Nest 는 손대지 않는다.
   *
   * 가드는 **붙는 순간에만** 세션을 본다. 연결은 몇 시간씩 열려 있으므로, 그 사이
   * 로그아웃·비밀번호 변경·비활성화·만료가 일어나도 계속 받게 두지 않는다 —
   * 같은 토큰을 주기적으로 다시 검증하고, 안 되면 닫는다(`SubscribeOptions.stillValid`).
   */
  @Get('stream')
  async stream(
    @Req() req: FastifyRequest,
    @Res() reply: FastifyReply,
    @Headers('last-event-id') lastEventId?: string,
  ) {
    const userId = (req as any).userId as string
    const token = extractToken(req)
    await this.sseSvc.subscribe(userId, reply, lastEventId, {
      stillValid: async () => {
        if (!token) return false
        const session = await this.auth.verifySession(token)
        return session?.userId === userId
      },
    })
  }
}
