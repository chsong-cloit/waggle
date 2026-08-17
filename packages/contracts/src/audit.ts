import { z } from 'zod'
import { IsoDateTime, Ulid } from './common.js'
import { ActionType, GateDecision } from './policy.js'

/**
 * 감사 로그 (AD-7).
 *
 * **append-only** 다 — 앱 DB 롤에 UPDATE/DELETE 권한을 부여하지 않는다.
 * 기록은 행위가 일어나는 **트랜잭션 안에서 동기 호출**로 남긴다(도메인 이벤트 경유 적재 금지 —
 * 유실 가능 경로). 각 항목은 주체·시각·근거를 포함해 사후 재구성이 가능해야 한다(NFR-5).
 *
 * 감사 로그 열람은 **전 팀원** 가능하고, 개인별 성과 지표 화면은 만들지 않는다(§8 프라이버시).
 */
export const ActorKind = z.enum(['human', 'agent', 'system'])
export type ActorKind = z.infer<typeof ActorKind>

export const AuditEvent = z.object({
  id: Ulid,
  projectId: Ulid.nullable(),
  at: IsoDateTime,

  actorKind: ActorKind,
  /** 에이전트 액션도 **런의 개시 사용자**에게 귀속된다(AD-12). */
  actorUserId: z.string().nullable(),
  actorLabel: z.string().min(1),

  /** 사람이 읽는 액션 서술. */
  action: z.string().min(1),
  /** 정책 축은 mutating 항목에만 있다 — 조회형 감사에는 actionType 이 없다. */
  actionType: ActionType.nullable(),
  decision: GateDecision.nullable(),

  subjectType: z
    .enum(['doc', 'work_item', 'project', 'approval_request', 'code_execution', 'coding_turn'])
    .nullable(),
  subjectId: Ulid.nullable(),

  /** 근거 — 정책 ID·문서 스냅샷 해시·런/스텝 ID 등. 재구성의 재료다. */
  evidence: z.record(z.string(), z.unknown()).default({}),
})
export type AuditEvent = z.infer<typeof AuditEvent>

/** 감사 조회 축은 주체·기간·런·도구다. 개인별 집계 축은 제공하지 않는다. */
export const AuditQuery = z.object({
  projectId: Ulid.optional(),
  actorKind: ActorKind.optional(),
  actorUserId: z.string().optional(),
  from: IsoDateTime.optional(),
  to: IsoDateTime.optional(),
  actionType: ActionType.optional(),
})
export type AuditQuery = z.infer<typeof AuditQuery>
