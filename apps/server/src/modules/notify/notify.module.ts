import { Controller, Get, Global, Module, Param, Post, Req, Res, UseGuards } from '@nestjs/common'
import type { FastifyReply } from 'fastify'
import { AuthGuard, type AuthedRequest } from '../identity/auth.guard.js'
import { NotifyService } from './notify.service.js'
import { SseService } from './sse.service.js'

@Controller('api/notifications')
@UseGuards(AuthGuard)
class NotificationController {
  constructor(private readonly notify: NotifyService) {}

  @Get()
  list(@Req() req: AuthedRequest) {
    return this.notify.list(req.principal!.id)
  }

  @Post(':id/read')
  read(@Req() req: AuthedRequest, @Param('id') id: string) {
    return this.notify.markRead(id, req.principal!.id)
  }

  /** 정보성 노티만 여기서 내려간다 — 처리 필요 항목은 원천 사건으로만 해소된다. */
  @Post(':id/resolve')
  resolve(@Req() req: AuthedRequest, @Param('id') id: string) {
    return this.notify.markResolved(id, req.principal!.id)
  }
}

/**
 * 사용자당 SSE 스트림 하나 (AD-11). 런·노티·보드 변경·MCP 연결 상태가 전부 이 하나로 온다.
 * 재접속은 `Last-Event-ID` 커서 리플레이로 복구한다 — 기능별 폴링을 만들지 않는다.
 */
@Controller('api/stream')
@UseGuards(AuthGuard)
class StreamController {
  constructor(private readonly sse: SseService) {}

  @Get()
  async stream(@Req() req: AuthedRequest, @Res() reply: FastifyReply): Promise<void> {
    const userId = req.principal!.id

    /**
     * `reply.raw` 로 직접 쓰면 Fastify 의 응답 파이프라인을 건너뛴다 — CORS 플러그인이
     * `reply` 에 얹어 둔 헤더도 같이 사라져서 브라우저가 스트림을 통째로 차단한다.
     * 그래서 이미 계산된 헤더를 여기서 명시적으로 합친다.
     */
    reply.raw.writeHead(200, {
      ...(reply.getHeaders() as Record<string, string>),
      'content-type': 'text/event-stream',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    })

    const lastEventId = req.headers['last-event-id']
    let cursor = typeof lastEventId === 'string' && lastEventId ? BigInt(lastEventId) : null

    /**
     * 아웃박스 seq 는 단조 증가한다 — **이미 보낸 것보다 큰 것만** 내보내면
     * 인메모리 푸시와 아웃박스 테일이 같은 행을 두 번 보내는 일이 없다.
     */
    const send = (e: { id: string; type: string; payload: unknown }): void => {
      const seq = BigInt(e.id)
      if (cursor !== null && seq <= cursor) return
      cursor = seq
      reply.raw.write(`id: ${e.id}\nevent: ${e.type}\ndata: ${JSON.stringify(e.payload)}\n\n`)
    }

    for (const missed of await this.sse.replay(userId, cursor)) send(missed)

    const unsubscribe = this.sse.subscribe(userId, send)

    /**
     * 아웃박스 테일.
     *
     * `subscribe` 의 인메모리 전달은 **같은 프로세스 안에서만** 동작한다. 런 진행은
     * worker 프로세스에서 일어나므로(AD-2), 그쪽에서 발행한 이벤트는 api 에 연결된
     * 브라우저에 영영 닿지 않는다 — 실제로 잡 센터가 갱신되지 않는 형태로 드러난다.
     *
     * 이것은 AD-11 이 금지하는 "기능별 폴링"이 아니다: 폴링은 **스트림 하나 뒤에** 있고
     * 화면은 여전히 SSE 만 안다. 기능이 늘어도 폴러는 늘지 않는다.
     */
    const tail = setInterval(() => {
      void this.sse
        .replay(userId, cursor)
        .then((rows) => {
          for (const row of rows) send(row)
        })
        .catch(() => undefined)
    }, 1500)

    // 프록시가 유휴 연결을 끊지 않도록 주기 신호를 보낸다.
    const heartbeat = setInterval(() => reply.raw.write(': keep-alive\n\n'), 25_000)

    req.raw.on('close', () => {
      clearInterval(heartbeat)
      clearInterval(tail)
      unsubscribe()
    })
  }
}

/**
 * `@Global` 인 이유: SSE 는 **사용자당 스트림 하나**라는 전역 계약이라(AD-11) 여러 모듈이
 * 같은 인스턴스에 발행해야 한다. 모듈마다 import 하게 하면 orchestration → notify 처럼
 * 도메인 방향 의존이 생기고, 빠뜨리면 기동이 아니라 런타임에 조용히 깨진다.
 */
@Global()
@Module({
  controllers: [NotificationController, StreamController],
  providers: [NotifyService, SseService],
  exports: [NotifyService, SseService],
})
export class NotifyModule {}
