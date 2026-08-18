import { z } from 'zod'
import { IsoDateTime, Ulid } from './common.js'
import { ActionType } from './policy.js'

/**
 * 승인 요청 — **safety 단독 소유**다(AD-6).
 *
 * 문서 승격의 계약 승인(FR-2)도 별도 엔티티가 아니라 `kind=promotion` 인 게이트 ask 의
 * 특수형으로 통합한다: **한 액션에 승인 요청은 정확히 1건.**
 *
 * `void` 는 런이 취소·실패로 종결해 미해소 요청이 무효화된 상태다 — 노티는 처리됨으로
 * 내려가고 승인·반려 액션이 렌더되지 않는다. 사유 필수는 **사람의 반려**에만 적용된다.
 */
export const ApprovalKind = z.enum(['promotion', 'gate_action', 'transition', 'question'])
export type ApprovalKind = z.infer<typeof ApprovalKind>

export const ApprovalState = z.enum(['pending', 'approved', 'rejected', 'void'])
export type ApprovalState = z.infer<typeof ApprovalState>

export const ApprovalRequest = z.object({
  id: Ulid,
  projectId: Ulid,
  kind: ApprovalKind,
  actionType: ActionType,
  /** 대상 식별자 — 모듈 경계를 넘으므로 soft reference 다. */
  subjectType: z.enum(['doc', 'work_item', 'code_execution', 'coding_turn', 'run_step']),
  subjectId: Ulid,
  subjectLabel: z.string().min(1),
  /** 승격 대상 리비전 등 액션별 부가 정보. */
  subjectRevision: z.number().int().positive().nullable(),

  requesterId: z.string().min(1),
  requesterName: z.string().min(1),
  /** 사람이 개시했는지 에이전트가 개시했는지. 에이전트는 런의 개시 사용자에게 귀속된다. */
  requesterKind: z.enum(['human', 'agent']),
  reviewerId: z.string().nullable(),

  state: ApprovalState,
  /** 반려 사유. 사람의 반려에는 필수다(FR-2 — 사유가 감사 로그에 기록). */
  reason: z.string().nullable(),
  /** `void` 사유. 현재는 `run_terminated` 하나다. */
  voidReason: z.enum(['run_terminated']).nullable(),

  /** 정책 설정으로도 자동 허용으로 바꿀 수 없는 액션인가(우회 불가 3종). */
  immune: z.boolean(),

  createdAt: IsoDateTime,
  resolvedAt: IsoDateTime.nullable(),
})
export type ApprovalRequest = z.infer<typeof ApprovalRequest>

export const ResolveApproval = z.discriminatedUnion('decision', [
  z.object({ decision: z.literal('approve') }),
  z.object({
    decision: z.literal('reject'),
    /** 반려는 사유 입력이 필수다 — 빈 문자열을 허용하지 않는다. */
    reason: z.string().min(1, '반려 사유가 필요합니다').max(1000),
  }),
  z.object({
    decision: z.literal('respond'),
    /** input 스텝 질문에 대한 응답 데이터(AD-23). */
    response: z.record(z.string(), z.unknown()),
  }),
])
export type ResolveApproval = z.infer<typeof ResolveApproval>
