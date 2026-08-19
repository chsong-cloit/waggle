import { z } from 'zod'
import { IsoDateTime, Ulid } from './common.js'
import { ApprovalRequest } from './approval.js'
import { Doc } from './doc.js'
import { Notification, NotificationCounts } from './notification.js'
import { RunState, TerminalReason } from './run.js'

/**
 * 서버→클라이언트 푸시는 **사용자당 단일 SSE 스트림 하나**다(AD-11).
 *
 * envelope payload 의 유일한 출처는 이 `SseEvent` union 이며 도메인 이벤트 스키마를
 * 재사용하지 않는다. 각 모듈은 도메인 이벤트만 발행하고, api 의 이벤트 프로젝터 단일
 * 컴포넌트가 구독 → 가시성 투영 → 사용자별 행으로 변환한다.
 *
 * 재접속은 **커서 리플레이**로 복구한다 — 기능별 임의 폴링은 금지다.
 * payload 스키마는 additive-only 이고 리플레이 파싱은 관용 모드다(미지 필드 통과).
 */
export const SSE_SCHEMA_VERSION = 1

export const SseEvent = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('notification.created'),
    v: z.literal(SSE_SCHEMA_VERSION),
    notification: Notification,
    counts: NotificationCounts,
  }),
  z.object({
    type: z.literal('notification.updated'),
    v: z.literal(SSE_SCHEMA_VERSION),
    notification: Notification,
    counts: NotificationCounts,
  }),
  z.object({
    type: z.literal('approval_request.created'),
    v: z.literal(SSE_SCHEMA_VERSION),
    request: ApprovalRequest,
  }),
  z.object({
    type: z.literal('approval_request.resolved'),
    v: z.literal(SSE_SCHEMA_VERSION),
    request: ApprovalRequest,
  }),
  z.object({
    type: z.literal('doc.changed'),
    v: z.literal(SSE_SCHEMA_VERSION),
    doc: Doc,
  }),
  /**
   * 런 상태 전이 (AD-11 · AD-18).
   *
   * 잡 센터가 폴링하지 않기 위해 필요하다 — 런은 워커에서 진행되므로 클라이언트가
   * 스스로 알 방법이 없다. 전체 런을 싣지 않고 **식별자 + 상태**만 보낸다: 수신자가
   * 상세를 볼 권한이 있는지는 조회 시점에 서버가 다시 판단해야 한다.
   */
  z.object({
    type: z.literal('run.changed'),
    v: z.literal(SSE_SCHEMA_VERSION),
    runId: Ulid,
    state: RunState,
    terminalReason: TerminalReason.nullable(),
  }),
  z.object({
    type: z.literal('heartbeat'),
    v: z.literal(SSE_SCHEMA_VERSION),
    at: IsoDateTime,
  }),
])
export type SseEvent = z.infer<typeof SseEvent>

/** SSE envelope — `id` 가 리플레이 커서다(사용자 스코프 단조 seq). */
export const SseEnvelope = z.object({
  id: z.string().min(1),
  type: z.string().min(1),
  payload: SseEvent,
})
export type SseEnvelope = z.infer<typeof SseEnvelope>

/* ── 도메인 이벤트 (모듈 간 통신) ─────────────────────────
   네이밍은 `<entity>.<past_tense>` 다. notify 로 들어가는 쓰기 화살표는 없다 —
   노티 생성은 notify 가 이 이벤트들을 구독해 단독 수행한다(AD-1). */

export const DomainEventName = z.enum([
  'doc.created',
  'doc.revised',
  'doc.promoted',
  'approval_request.created',
  'approval_request.resolved',
  // 워크 그래프 — FR-36 알림 스킴의 발생원. work-graph 가 커밋 이후에 발행하고
  // notify 가 스킴 규칙으로 수신자를 풀어 노티를 만든다(AD-1).
  'work_item.created',
  'work_item.updated',
  'work_item.status_changed',
  'work_item.assigned',
  'sprint.started',
  'sprint.closed',
  'release.created',
  // 자동화(FR-34) — send_notification 액션. 자동화는 노티를 직접 만들지 않고(AD-1)
  // 이 이벤트를 발행하며 notify 가 수신자를 풀어 노티를 만든다.
  'automation.notify',
  // DoD 검증 완료(FR-9) — 결과를 노티한다. notify 가 요청자에게 노티를 만든다.
  'dod.completed',
])
export type DomainEventName = z.infer<typeof DomainEventName>

export const DomainEvent = z.object({
  name: DomainEventName,
  at: IsoDateTime,
  projectId: Ulid.nullable(),
  /** 수신자 결정에 필요한 최소 정보만 싣는다 — 전체 엔티티를 흘리지 않는다. */
  payload: z.record(z.string(), z.unknown()),
})
export type DomainEvent = z.infer<typeof DomainEvent>
