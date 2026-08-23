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
}
