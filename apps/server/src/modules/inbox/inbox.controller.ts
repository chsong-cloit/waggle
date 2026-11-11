import { Controller, Get, Post, Body, Param, Query, Req, Res, Headers } from '@nestjs/common'
import type { FastifyRequest, FastifyReply } from 'fastify'
import { StandupPost } from '@waggle/contracts'
import { ZodPipe } from '../../zod.pipe.js'
import { HomeService } from './home.service.js'
import { StandupService } from './standup.service.js'
import { InboxService, type InboxRow, type Settle } from './inbox.service.js'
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
 * `GET /api/me/standup` · `POST /api/me/standup/post` — 스탠드업 초안과 채팅방에 보내기(R-147)
 */
@Controller('api')
export class InboxController {
  constructor(
    private readonly homeSvc: HomeService,
    private readonly inboxSvc: InboxService,
    private readonly sseSvc: SseService,
    /** 스트림이 열려 있는 동안 세션을 다시 본다 — 가드와 **같은 판정**을 쓴다. */
    private readonly auth: AuthService,
    private readonly standupSvc: StandupService,
  ) {}

  /**
   * 수신함 한 줄이 가리키는 것을 실제로 처리한다.
   *
   * 그 자리에서 처리하던 것은 팀 문서 승인 요청 하나였다. **문서 승인은 없어졌다** — 문서는 올릴 때
   * 개인 문서 / 팀 문서를 고른다. 남아 있는 옛 요청 줄은 처리할 것이 없으므로 «이미 끝난 줄» 로 닫는다.
   */
  private settle(): Settle {
    return async (item: InboxRow) => {
      if (item.kind === 'promotion' && item.refKind === 'doc') return 'stale'
    }
  }

  /** `GET /api/home?tz=Asia/Seoul` — 홈 섹션. `tz` 는 보는 사람의 시간대(«오늘»을 그 사람의 하루로 자른다). */
  @Get('home')
  async home(@Req() req: FastifyRequest, @Query('tz') tz?: string) {
    const userId = (req as any).userId as string
    return this.homeSvc.getHome(userId, tz)
  }

  /** `GET /api/me/standup?tz=` — 스탠드업 초안(R-147). 내 것만 — 남의 것을 보는 길은 없다. */
  @Get('me/standup')
  async standup(@Req() req: FastifyRequest, @Query('tz') tz?: string) {
    return this.standupSvc.get((req as any).userId as string, tz)
  }

  /** `POST /api/me/standup/post` `{ channelId, text }` — 고친 글을 채팅방에 보낸다. */
  @Post('me/standup/post')
  async postStandup(@Req() req: FastifyRequest, @Body(new ZodPipe(StandupPost)) body: StandupPost, @Query('tz') tz?: string) {
    return this.standupSvc.post((req as any).userId as string, body.channelId, body.text, tz)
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
    return this.inboxSvc.approve(userId, id, this.settle())
  }

  /** `POST /api/inbox/:id/reject` — 인라인 반려 (사유 필수) */
  @Post('inbox/:id/reject')
  async reject(@Req() req: FastifyRequest, @Param('id') id: string, @Body() body: { reason: string }) {
    const userId = (req as any).userId as string
    return this.inboxSvc.reject(userId, id, body.reason, this.settle())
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
