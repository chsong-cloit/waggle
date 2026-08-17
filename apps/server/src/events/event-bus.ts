import { Injectable, Logger } from '@nestjs/common'
import type { DomainEventName } from '@waggle/contracts'

export interface DomainEventEnvelope {
  name: DomainEventName
  at: Date
  projectId: string | null
  payload: Record<string, unknown>
}

type Handler = (event: DomainEventEnvelope) => void | Promise<void>

/**
 * 프로세스 내 도메인 이벤트 버스.
 *
 * AD-1: 모듈 간 통신은 도메인 이벤트로 한다. **notify 로 들어가는 쓰기 화살표는 없다** —
 * 노티 생성은 notify 가 이 버스를 구독해 단독 수행한다.
 *
 * ⚠ 감사 기록은 이 경로를 쓰지 않는다(AD-7) — 유실 가능 경로이므로 감사는 변이와 같은
 *    트랜잭션 안에서 동기 호출로 남긴다.
 *
 * 발행은 **커밋 이후**에 해야 한다. 트랜잭션 안에서 발행하면 구독자가 아직 보이지 않는
 * 데이터를 읽는다.
 */
@Injectable()
export class EventBus {
  private readonly logger = new Logger(EventBus.name)
  private readonly handlers = new Map<DomainEventName, Handler[]>()

  on(name: DomainEventName, handler: Handler): void {
    const list = this.handlers.get(name) ?? []
    list.push(handler)
    this.handlers.set(name, list)
  }

  /** 구독자 실패가 발행자에게 전파되지 않는다 — 이미 커밋된 변이를 되돌릴 수 없기 때문이다. */
  async emit(event: DomainEventEnvelope): Promise<void> {
    for (const handler of this.handlers.get(event.name) ?? []) {
      try {
        await handler(event)
      } catch (error) {
        this.logger.error({ err: error, event: event.name }, '도메인 이벤트 구독자 실패')
      }
    }
  }
}
