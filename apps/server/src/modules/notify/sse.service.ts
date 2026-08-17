import { Injectable, Logger } from '@nestjs/common'
import { PrismaService } from '../../prisma.service.js'

type Listener = (envelope: { id: string; type: string; payload: unknown }) => void

/**
 * 단일 SSE 이벤트 스트림 (AD-11).
 *
 * 서버→클라이언트 푸시는 **사용자당 스트림 하나**다. 각 모듈은 도메인 이벤트만 발행하고,
 * 이 컴포넌트가 사용자 스코프 아웃박스로 투영한다 — 기능별 임의 폴링은 금지다.
 *
 * 재접속은 **커서 리플레이**로 복구한다: 클라이언트가 마지막으로 받은 seq 를 보내면
 * 그 이후 행을 다시 흘려보낸다. 그래서 아웃박스는 도메인 이벤트 버스와 **별개**여야 한다
 * (버스는 휘발성, 아웃박스는 영속).
 */
@Injectable()
export class SseService {
  private readonly logger = new Logger(SseService.name)
  private readonly listeners = new Map<string, Set<Listener>>()

  constructor(private readonly prisma: PrismaService) {}

  /** 아웃박스에 적재하고 접속 중인 스트림에 즉시 밀어 넣는다. */
  async publish(userId: string, type: string, payload: Record<string, unknown>): Promise<void> {
    const row = await this.prisma.sseOutbox.create({
      data: { userId, type, payload: payload as never },
    })
    const envelope = { id: row.seq.toString(), type, payload }
    for (const listener of this.listeners.get(userId) ?? []) {
      try {
        listener(envelope)
      } catch (error) {
        this.logger.warn({ err: error }, 'SSE 리스너 전달 실패')
      }
    }
  }

  subscribe(userId: string, listener: Listener): () => void {
    const set = this.listeners.get(userId) ?? new Set<Listener>()
    set.add(listener)
    this.listeners.set(userId, set)
    return () => {
      set.delete(listener)
      if (set.size === 0) this.listeners.delete(userId)
    }
  }

  /** 재접속 복구 — `Last-Event-ID` 이후의 아웃박스 행을 돌려준다. */
  async replay(userId: string, afterSeq: bigint | null, limit = 200) {
    const rows = await this.prisma.sseOutbox.findMany({
      where: { userId, ...(afterSeq !== null ? { seq: { gt: afterSeq } } : {}) },
      orderBy: { seq: 'asc' },
      take: limit,
    })
    return rows.map((r) => ({ id: r.seq.toString(), type: r.type, payload: r.payload }))
  }
}
