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

  /** `GET /api/stream` — SSE 단일 스트림 */
  @Get('stream')
  async stream(
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Headers('last-event-id') lastEventId?: string,
  ) {
    const userId = (req as any).userId as string
    await this.sseSvc.subscribe(userId, reply, lastEventId)
  }
}
