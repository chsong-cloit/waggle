import { z } from 'zod'
import { IsoDateTime, Ulid } from './common.js'

/**
 * 노티 (FR-17, AD-11).
 *
 * `NOTIFICATION` 생성은 **notify 단독 소유**이며 유입은 열거된 도메인 이벤트 구독뿐이다.
 * 상태는 **읽음/처리됨 2단계**다 — 읽음은 열람, 처리됨은 요구 행동의 완료.
 * 처리 필요 항목은 처리 전까지 수신함 상단 고정이며 **읽어도 내려가지 않는다.**
 * 처리됨 전이는 원천 도메인 사건으로만 일어나고, 정보성 노티만 수동 전환을 허용한다.
 */
export const NotificationKind = z.enum([
  'approval_request', // 처리 필요
  'promotion_proposal', // 처리 필요
  'run_question', // 처리 필요 — 스킬 input 스텝 질문 (AD-23)
  'approval_resolved', // 정보
  'doc_promoted', // 정보
  'job_completed', // 정보
  'job_failed', // 정보
  'meeting_soon', // 정보 — 연결된 회의 시작 전 (FR-11·12)
  'meeting_changed', // 정보 — 참석 회의의 일시·연결 변경
  // FR-36 알림 스킴이 발화시키는 워크 그래프 노티. 전부 정보성이다 —
  // 이슈가 바뀌었다는 사실은 사람이 수신함에서 "처리"할 대상이 아니다.
  'item_assigned', // 정보 — 담당자 배정
  'item_changed', // 정보 — 생성·수정·상태 전이
  'sprint_changed', // 정보 — 스프린트 시작·종료
  'release_created', // 정보 — 릴리스 생성
  'dod_completed', // 정보 — DoD 검증 결과 (FR-9)
])
export type NotificationKind = z.infer<typeof NotificationKind>

/** 처리 필요 종류 — 이 목록이 상단 고정과 수동 전환 금지의 기준이다. */
export const ACTION_REQUIRED_KINDS = [
  'approval_request',
  'promotion_proposal',
  'run_question',
] as const satisfies readonly NotificationKind[]

export const isActionRequired = (kind: NotificationKind): boolean =>
  (ACTION_REQUIRED_KINDS as readonly string[]).includes(kind)

export const Notification = z.object({
  id: Ulid,
  userId: z.string().min(1),
  projectId: Ulid.nullable(),
  kind: NotificationKind,
  title: z.string().min(1),
  body: z.string().default(''),
  /** 처리 화면 딥링크 — 수신함은 목록이지 처리 장소가 아니다. */
  deepLink: z.string().min(1),
  actionRequired: z.boolean(),
  readAt: IsoDateTime.nullable(),
  resolvedAt: IsoDateTime.nullable(),
  createdAt: IsoDateTime,
})
export type Notification = z.infer<typeof Notification>

export const NotificationCounts = z.object({
  unread: z.number().int().min(0),
  actionRequired: z.number().int().min(0),
})
export type NotificationCounts = z.infer<typeof NotificationCounts>
