import { z } from 'zod'
import { IsoDateTime, Ulid } from './common.js'
import { WorkItemStatus } from './work-item.js'

/* ══════════════════════════════════════════════════════════════════════
 * FR-9: DoD 검증 (Epic 10)
 *
 * 완료 선언 시 수용 기준을 체크리스트로 바꿔 근거를 대조한다. 결과는 **참고 정보**이며
 * 상태 전이를 강제로 막지 않는다(기본값 비강제).
 * ══════════════════════════════════════════════════════════════════════ */

/** 기준별 판정 — 통과 / 근거 부족 / 실패. */
export const DodVerdict = z.enum(['pass', 'insufficient', 'fail'])
export type DodVerdict = z.infer<typeof DodVerdict>

export const DOD_VERDICT_LABEL: Record<DodVerdict, string> = {
  pass: '통과',
  insufficient: '근거 부족',
  fail: '실패',
}

export const DodCriterion = z.object({
  criterion: z.string(),
  verdict: DodVerdict,
  /** 판정 근거 — 왜 통과/부족/실패인지. */
  reason: z.string(),
})
export type DodCriterion = z.infer<typeof DodCriterion>

export const DodCheck = z.object({
  id: Ulid,
  workItemId: Ulid,
  projectId: Ulid,
  results: z.array(DodCriterion),
  /** 종합 요약 — "3/4 통과" 등. */
  summary: z.string(),
  createdAt: IsoDateTime,
})
export type DodCheck = z.infer<typeof DodCheck>

/* ══════════════════════════════════════════════════════════════════════
 * FR-10: 신호 기반 상태 전이 제안 (Epic 10)
 *
 * git/CI 신호(커밋·PR·파이프라인)를 근거로 전이를 **제안**한다. 자동 확정하지 않고
 * 담당자 원클릭 확인 후 적용한다. 근거(커밋/PR 링크)를 함께 남긴다.
 * ══════════════════════════════════════════════════════════════════════ */

export const TransitionSignal = z.enum(['commit', 'pr_merged', 'pipeline_passed', 'pipeline_failed'])
export type TransitionSignal = z.infer<typeof TransitionSignal>

export const TRANSITION_SIGNAL_LABEL: Record<TransitionSignal, string> = {
  commit: '커밋',
  pr_merged: 'PR 머지',
  pipeline_passed: '파이프라인 통과',
  pipeline_failed: '파이프라인 실패',
}

/**
 * 신호 기록 — 외부 git/CI 연동(NFR-6)이 신호를 넣는다. 어느 상태로 옮기자는 제안인지(`toStatus`)는
 * 연동이 정한다(신호→상태 매핑은 연동의 몫). Waggle 은 제안을 보관·노출하고 확인을 받는다.
 */
export const RecordSignal = z.object({
  signalType: TransitionSignal,
  toStatus: WorkItemStatus,
  /** 근거 — 커밋 해시·PR URL 등. */
  evidence: z.string().min(1).max(500),
}).strict()
export type RecordSignal = z.infer<typeof RecordSignal>

export const TransitionSuggestion = z.object({
  id: Ulid,
  workItemId: Ulid,
  projectId: Ulid,
  toStatus: WorkItemStatus,
  signalType: TransitionSignal,
  evidence: z.string(),
  /** 담당자가 확인해 적용했는가. */
  applied: z.boolean(),
  createdAt: IsoDateTime,
})
export type TransitionSuggestion = z.infer<typeof TransitionSuggestion>
