import { Body, Controller, HttpCode, Post, Query, Req } from '@nestjs/common'
import type { FastifyRequest } from 'fastify'
import { BrokerHello, BrokerResults } from '@waggle/contracts'
import { ZodPipe } from '../../zod.pipe.js'
import { BrokerHub, POLL_CAP_MS } from './broker.hub.js'

/**
 * 데스크탑 앱이 **자기 컴퓨터를 서버에 붙이는** 창구.
 *
 * 전부 `@Post` 다 — 롱폴도 포함이다. GET 으로 두면 중간의 프록시·브라우저가
 * 캐시할 여지가 생기는데, 이 응답은 매번 다르고 캐시되면 앱이 명령을 영영 못 받는다.
 *
 * 인증은 전역 가드가 한다 — **로그인한 사람의 세션 토큰이 곧 «누구의 컴퓨터인가»** 다.
 * 그래서 브로커 전용 열쇠가 없다. 예전에는 모두가 같은 열쇠를 앱 안에 들고 다녔다.
 */
@Controller('api/broker')
export class BrokerController {
  constructor(private readonly hub: BrokerHub) {}

  /**
   * 붙었다 — **지금 열어 둔 폴더 전부**를 알린다.
   *
   * 목록이 통째로 온다. 빠진 폴더에서 돌던 명령만 끊긴다 — 예전에는 폴더 하나만
   * 왔고, 그게 달라지면 진행 중이던 것을 **전부** 버렸다.
   */
  @Post('hello')
  @HttpCode(200)
  hello(@Req() req: FastifyRequest, @Body(new ZodPipe(BrokerHello)) body: { workdir: string; workdirs?: string[] }) {
    this.hub.hello(userId(req), body.workdirs?.length ? body.workdirs : [body.workdir])
    return { ok: true }
  }

  /**
   * 시킬 일을 받아 간다. 없으면 잠깐 기다렸다가 빈 배열.
   *
   * 대기 상한을 서버가 정한다(`POLL_CAP_MS`) — 앱이 큰 값을 보내 연결을 오래 잡으면
   * 프록시가 끊는 쪽이 먼저 오고, 그때 증상은 «앱이 명령을 못 받는다» 로 나온다.
   */
  @Post('commands')
  @HttpCode(200)
  async commands(@Req() req: FastifyRequest, @Query('wait') wait?: string) {
    const waitMs = Math.min(Math.max(Number(wait) || POLL_CAP_MS, 1_000), POLL_CAP_MS)
    const commands = await this.hub.poll(userId(req), waitMs)
    // 서버가 재시작해 표가 비었으면 «다시 인사해라» 를 명시적으로 말한다.
    if (commands === null) return { commands: [], reconnect: true }
    return { commands }
  }

  /** 실행 결과. 실패도 결과다 — 안 오는 것과 구분되어야 한다. */
  @Post('results')
  @HttpCode(204)
  results(@Req() req: FastifyRequest, @Body(new ZodPipe(BrokerResults)) body: { results: Array<{ callId: string; ok: boolean; data?: unknown; error?: string }> }) {
    this.hub.settle(userId(req), body.results)
  }

  /** 앱을 닫는다 — 기다리던 명령을 타임아웃까지 끌지 않고 즉시 끊는다. */
  @Post('bye')
  @HttpCode(204)
  bye(@Req() req: FastifyRequest) {
    this.hub.bye(userId(req))
  }
}

function userId(req: FastifyRequest): string {
  return (req as unknown as { userId: string }).userId
}
