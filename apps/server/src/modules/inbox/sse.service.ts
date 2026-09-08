import { Injectable, Logger } from '@nestjs/common'
import type { FastifyReply } from 'fastify'
import { PrismaService } from '../../prisma.service.js'

/**
 * SSE 단일 스트림 — 사용자당 1개(A-16).
 *
 * 재연결 시 커서(`last-event-id`)로 리플레이한다.
 * 변이는 REST만 쓰고 이벤트 payload는 additive-only이며 버전 필드를 갖는다.
 */
@Injectable()
export class SseService {
  private readonly logger = new Logger(SseService.name)

  constructor(private readonly prisma: PrismaService) {}

  /**
   * 사용자 스트림 구독 — `GET /api/stream`.
   *
   * 1. `last-event-id` 커서로 놓친 이벤트 리플레이
   * 2. 이후 폴링으로 새 이벤트 전송
   */
  async subscribe(userId: string, reply: FastifyReply, lastEventId?: string): Promise<void> {
    reply.raw.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    })
    // **헤더를 지금 내보낸다.** `writeHead` 는 헤더를 «정할» 뿐이고, Node 는 첫 본문
    // 바이트가 나갈 때까지 들고 있는다. 여기서 첫 쓰기는 15초 뒤 하트비트라,
    // 붙는 쪽은 그때까지 연결이 열린 줄 모른다 — 4초쯤에서 포기하는 클라이언트에게는
    // 그냥 «안 붙는 스트림» 이다. 여는 주석 한 줄을 같이 보내 프록시의 버퍼도 민다.
    reply.raw.flushHeaders()
    reply.raw.write(': open\n\n')

    // 하트비트 — 15초마다 빈 줄 전송 (프록시 타임아웃 방지)
    const heartbeat = setInterval(() => {
      try {
        reply.raw.write(': heartbeat\n\n')
      } catch {
        clearInterval(heartbeat)
      }
    }, 15_000)

    // 1. 커서 기반 리플레이
    let cursor: bigint | null = null
    if (lastEventId) {
      try {
        cursor = BigInt(lastEventId)
      } catch {
        // 잘못된 커서는 무시
      }
    }

    // 2. 폴링 루프 — 2초마다 새 이벤트 조회
    const poll = setInterval(async () => {
      try {
        const where: Record<string, unknown> = { userId }
        if (cursor !== null) {
          where.id = { gt: cursor }
        }
        const events = await this.prisma.sseOutbox.findMany({
          where,
          orderBy: { id: 'asc' },
          take: 50,
        })

        for (const e of events) {
          reply.raw.write(`id: ${e.id}\n`)
          reply.raw.write(`event: ${e.type}\n`)
          reply.raw.write(`data: ${JSON.stringify(e.payload)}\n\n`)
          cursor = e.id
        }
      } catch (err) {
        this.logger.warn(`SSE 폴링 실패: ${String(err)}`)
      }
    }, 2_000)

    // 연결 종료 시 정리
    reply.raw.on('close', () => {
      clearInterval(heartbeat)
      clearInterval(poll)
    })
  }

  /** 이벤트 적재 — 다른 모듈이 호출 */
  async emit(userId: string, type: string, payload: Record<string, unknown>): Promise<void> {
    await this.prisma.sseOutbox.create({
      data: { userId, type, payload: payload as unknown as Record<string, never> },
    })
  }

  /**
   * **팀이 함께 보는 것이 바뀌었을 때** 전원에게 알린다 — 보드·이슈·스프린트.
   *
   * 왜 필요한가: 판은 팀의 화면인데 남이 카드를 옮겨도 내 화면은 그대로였다.
   * 스탠드업에서 두 사람이 서로 다른 보드를 보면서 둘 다 자기가 맞다고 생각하게 된다.
   *
   * 왜 사람 수만큼 줄을 쓰나: 스트림이 사용자당 하나이고(A-16) 커서도 사용자별이라,
   * 「놓친 것을 이어 받는다」가 성립하려면 각자의 줄에 남아 있어야 한다. 팀 하나짜리
   * 서버라 사람 수가 두 자리를 넘지 않는다 — 이 값에서 한 줄씩 쓰는 편이 단순하다.
   *
   * 실패해도 **부르는 쪽을 실패시키지 않는다.** 알림이 안 갔다고 이슈 이동을 되돌리면
   * 사람은 「왜 안 옮겨지지」만 겪고 원인은 알림이다.
   */
  async broadcast(type: string, payload: Record<string, unknown>, exceptUserId?: string): Promise<void> {
    try {
      const users = await this.prisma.user.findMany({
        where: { active: true, ...(exceptUserId ? { id: { not: exceptUserId } } : {}) },
        select: { id: true },
      })
      if (users.length === 0) return
      await this.prisma.sseOutbox.createMany({
        data: users.map((u) => ({ userId: u.id, type, payload: payload as unknown as Record<string, never> })),
      })
    } catch (err) {
      this.logger.warn(`SSE 브로드캐스트 실패: ${String(err)}`)
    }
  }
}
