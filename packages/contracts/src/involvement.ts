import { z } from 'zod'
import { IsoDateTime, Ulid } from './common.js'

/* ══════════════════════════════════════════════════════════════════════
 * FR-37: 이슈별 AI 관여 매트릭스 (Epic 16)
 *
 * "이 이슈에 AI가 무엇을 해주는가"를 1급 계약으로 노출한다. **새 실행 경로를 만들지 않는다** —
 * 전 항목이 기존 레일(FR-7·8·4·24·9·10·38·33)의 재노출이다. 매트릭스는 명세·노출 계약이다.
 * ══════════════════════════════════════════════════════════════════════ */

/** 수명주기 5단계 — 이슈의 여정. 상태 범주(todo/in_progress/done)와 다른 축이다. */
export const InvolvementStage = z.enum(['create', 'backlog', 'progress', 'review', 'done'])
export type InvolvementStage = z.infer<typeof InvolvementStage>

export const INVOLVEMENT_STAGE_LABEL: Record<InvolvementStage, string> = {
  create: '생성',
  backlog: '백로그',
  progress: '진행',
  review: '리뷰',
  done: '완료',
}
export const INVOLVEMENT_STAGE_ORDER = InvolvementStage.options

/** 관여 수준 — 끄기 / 제안만 / 자동. */
export const InvolvementLevel = z.enum(['off', 'suggest', 'auto'])
export type InvolvementLevel = z.infer<typeof InvolvementLevel>

export const INVOLVEMENT_LEVEL_LABEL: Record<InvolvementLevel, string> = {
  off: '끄기',
  suggest: '제안만',
  auto: '자동',
}

/** 이 이슈에서 해당 역량의 현재 상태 (4상태). */
export const InvolvementState = z.enum(['available', 'running', 'pending', 'done'])
export type InvolvementState = z.infer<typeof InvolvementState>

export const INVOLVEMENT_STATE_LABEL: Record<InvolvementState, string> = {
  available: '가능',
  running: '실행 중',
  pending: '확정 대기',
  done: '했음',
}

/**
 * AI 관여 역량 카탈로그 — **폐쇄 열거**. 각 항목은 기존 레일의 재노출이다.
 *
 * `gated: true` 는 우회 불가 액션(FR-22)이라 **어떤 수준에서도 auto 가 될 수 없음**을 뜻한다 —
 * 관여 수준 조정이 권한 게이트를 우회·완화할 수 없다는 불변식의 코드 표현이다. 현재 카탈로그는
 * 전부 "초안 제안" 계열이라 gated 가 없지만, 규칙은 서버가 강제한다.
 */
export const InvolvementCapability = z.object({
  id: z.string(),
  stage: InvolvementStage,
  label: z.string(),
  /** 근거 FR — "무엇이 이걸 하는가". */
  fr: z.string(),
  gated: z.boolean(),
  defaultLevel: InvolvementLevel,
})
export type InvolvementCapability = z.infer<typeof InvolvementCapability>

export const INVOLVEMENT_CATALOG: InvolvementCapability[] = [
  { id: 'decompose', stage: 'create', label: '분해 초안', fr: 'FR-7', gated: false, defaultLevel: 'suggest' },
  { id: 'link_docs', stage: 'create', label: '관련 문서 연결', fr: 'FR-24', gated: false, defaultLevel: 'suggest' },
  { id: 'dedup', stage: 'create', label: '중복 탐지', fr: 'FR-24', gated: false, defaultLevel: 'suggest' },
  { id: 'estimate', stage: 'backlog', label: '추정 보조', fr: 'FR-8', gated: false, defaultLevel: 'suggest' },
  { id: 'similar', stage: 'backlog', label: '유사 스토리', fr: 'FR-8', gated: false, defaultLevel: 'suggest' },
  { id: 'bundle', stage: 'progress', label: '컨텍스트 번들', fr: 'FR-4', gated: false, defaultLevel: 'suggest' },
  { id: 'session_map', stage: 'progress', label: '세션 매핑', fr: 'FR-38', gated: false, defaultLevel: 'suggest' },
  { id: 'dod', stage: 'review', label: 'DoD 검증', fr: 'FR-9', gated: false, defaultLevel: 'suggest' },
  { id: 'transition', stage: 'review', label: '신호 기반 전이 제안', fr: 'FR-10', gated: false, defaultLevel: 'suggest' },
  { id: 'retro_data', stage: 'done', label: '회고 데이터 축적', fr: 'FR-33·15', gated: false, defaultLevel: 'suggest' },
]

/** 프로젝트별 관여 정책 — 역량별 수준 오버라이드. 없는 역량은 카탈로그 기본값. */
export const InvolvementPolicy = z.object({
  projectId: Ulid,
  /** capabilityId → level. 부분 맵이며, 빠진 역량은 기본값을 쓴다. */
  levels: z.record(z.string(), InvolvementLevel),
  updatedAt: IsoDateTime,
})
export type InvolvementPolicy = z.infer<typeof InvolvementPolicy>

export const UpdateInvolvementPolicy = z.object({
  levels: z.record(z.string(), InvolvementLevel),
}).strict()
export type UpdateInvolvementPolicy = z.infer<typeof UpdateInvolvementPolicy>

/** 해석된 매트릭스 행 — 카탈로그 + 적용된 수준. */
export const InvolvementRow = z.object({
  id: z.string(),
  stage: InvolvementStage,
  label: z.string(),
  fr: z.string(),
  gated: z.boolean(),
  level: InvolvementLevel,
})
export type InvolvementRow = z.infer<typeof InvolvementRow>

export const InvolvementMatrix = z.object({
  projectId: Ulid,
  rows: z.array(InvolvementRow),
  updatedAt: IsoDateTime,
})
export type InvolvementMatrix = z.infer<typeof InvolvementMatrix>

/** 이 이슈의 관여 뷰 — 현재 단계 + 역량별 수준·상태. ai-involvement-panel 이 읽는다. */
export const ItemInvolvementRow = z.object({
  id: z.string(),
  stage: InvolvementStage,
  label: z.string(),
  fr: z.string(),
  level: InvolvementLevel,
  state: InvolvementState,
})
export type ItemInvolvementRow = z.infer<typeof ItemInvolvementRow>

export const ItemInvolvement = z.object({
  workItemId: Ulid,
  currentStage: InvolvementStage,
  rows: z.array(ItemInvolvementRow),
}).strict()
export type ItemInvolvement = z.infer<typeof ItemInvolvement>
