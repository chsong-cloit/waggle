import { Controller, Get, Post, Body, Param, Req, Res, Headers } from '@nestjs/common'
import type { FastifyRequest, FastifyReply } from 'fastify'
import { HomeService } from './home.service.js'
import { InboxService } from './inbox.service.js'
import { SseService } from './sse.service.js'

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
  ) {}

  /** `GET /api/home` — 홈 4섹션 */
  @Get('home')
  async home(@Req() req: FastifyRequest) {
    const userId = (req as any).userId as string
    return this.homeSvc.getHome(userId)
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
    return this.inboxSvc.approve(userId, id)
  }

  /** `POST /api/inbox/:id/reject` — 인라인 반려 (사유 필수) */
  @Post('inbox/:id/reject')
  async reject(@Req() req: FastifyRequest, @Param('id') id: string, @Body() body: { reason: string }) {
    const userId = (req as any).userId as string
    return this.inboxSvc.reject(userId, id, body.reason)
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
   */
  @Get('stream')
  async stream(
    @Req() req: FastifyRequest,
    @Res() reply: FastifyReply,
    @Headers('last-event-id') lastEventId?: string,
  ) {
    const userId = (req as any).userId as string
    await this.sseSvc.subscribe(userId, reply, lastEventId)
  }
}
