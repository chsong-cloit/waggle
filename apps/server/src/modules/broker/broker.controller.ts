import { BadRequestException, Body, Controller, HttpCode, Post, Query, Req } from '@nestjs/common'
import type { FastifyRequest } from 'fastify'
import { BROKER_INSTANCE_HEADER, BrokerHello, BrokerResults } from '@waggle/contracts'
import { ZodPipe } from '../../zod.pipe.js'
import { BrokerHub, POLL_CAP_MS } from './broker.hub.js'
import { connectionIdOf } from './relay-rules.js'

/**
 * 데스크탑 앱이 **자기 컴퓨터를 서버에 붙이는** 창구.
 *
 * 전부 `@Post` 다 — 롱폴도 포함이다. GET 으로 두면 중간의 프록시·브라우저가
 * 캐시할 여지가 생기는데, 이 응답은 매번 다르고 캐시되면 앱이 명령을 영영 못 받는다.
 *
 * 인증은 전역 가드가 한다 — **로그인한 사람의 세션 토큰이 곧 «누구의 컴퓨터인가»** 다.
 * 그래서 브로커 전용 열쇠가 없다. 예전에는 모두가 같은 열쇠를 앱 안에 들고 다녔다.
 *
 * **«그 사람의 어느 앱인가»** 는 헤더(`x-waggle-broker-instance`)가 정한다. 네 요청 모두에
 * 붙어 온다 — 없으면 옛 앱이고, 그때는 사람 하나에 줄 하나다(예전 그대로).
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
  async hello(@Req() req: FastifyRequest, @Body(new ZodPipe(BrokerHello)) body: { workdir: string; workdirs?: string[] }) {
    const { userId, connectionId } = who(req)
    await this.hub.hello(userId, connectionId, body.workdirs?.length ? body.workdirs : [body.workdir])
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
    const { userId, connectionId } = who(req)
    const waitMs = Math.min(Math.max(Number(wait) || POLL_CAP_MS, 1_000), POLL_CAP_MS)
    const commands = await this.hub.poll(userId, connectionId, waitMs)
    // 서버가 이 앱을 잊었으면(작별·죽음 판정) «다시 인사해라» 를 명시적으로 말한다.
    if (commands === null) return { commands: [], reconnect: true }
    return { commands }
  }

  /** 실행 결과. 실패도 결과다 — 안 오는 것과 구분되어야 한다. */
  @Post('results')
  @HttpCode(204)
  async results(@Req() req: FastifyRequest, @Body(new ZodPipe(BrokerResults)) body: { results: Array<{ callId: string; ok: boolean; data?: unknown; error?: string }> }) {
    const { userId, connectionId } = who(req)
    await this.hub.settle(userId, connectionId, body.results)
  }

  /** 앱을 닫는다 — 그 앱의 줄에서 기다리던 명령을 타임아웃까지 끌지 않고 즉시 끊는다. */
  @Post('bye')
  @HttpCode(204)
  async bye(@Req() req: FastifyRequest) {
    const { userId, connectionId } = who(req)
    await this.hub.bye(userId, connectionId)
  }
}

/** 누구의, 어느 앱인가. 모양이 틀린 앱 id 는 옛 앱으로 치지 않고 거절한다 — 남의 줄에 섞이지 않게. */
function who(req: FastifyRequest): { userId: string; connectionId: string } {
  const userId = (req as unknown as { userId: string }).userId
  const connectionId = connectionIdOf(userId, req.headers[BROKER_INSTANCE_HEADER])
  if (connectionId === null) {
    throw new BadRequestException(`${BROKER_INSTANCE_HEADER} 헤더가 올바르지 않습니다. 영숫자, -, _ 8~64자여야 합니다`)
  }
  return { userId, connectionId }
}
