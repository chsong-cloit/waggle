import { z } from 'zod'
import { IsoDateTime, Ulid } from './common.js'

/**
 * 런 모델 (AD-18) — AI 작업의 단일 실행 단위.
 *
 * 기능 모듈은 `orchestration` 에 런을 시작시킬 뿐이고 그 밖의 AI 실행 경로는 없다.
 */
export const RunState = z.enum(['queued', 'running', 'awaiting_approval', 'done', 'failed', 'cancelled'])
export type RunState = z.infer<typeof RunState>

/**
 * 종결 사유. **재시도 버튼은 `failed` 에만 렌더된다** —
 * 반려·검증 소진을 재시도로 우회하는 경로를 막는다.
 */
export const TerminalReason = z.enum([
  'completed',
  'failed',
  'verify_exhausted',
  'cancelled_by_user',
  'cancelled_by_parent',
  'rejected',
])
export type TerminalReason = z.infer<typeof TerminalReason>

/** 스킬 가림·초안 시험 실행의 유일한 판정 키. 하위 런도 승계하며 런 도중 불변이다. */
export const RunKind = z.enum(['personal', 'team'])
export type RunKind = z.infer<typeof RunKind>

/** 대화형 > 의식 > 배치. frontmatter 로 **낮출 수만** 있다(AD-3). */
export const PriorityClass = z.enum(['interactive', 'ceremony', 'batch'])
export type PriorityClass = z.infer<typeof PriorityClass>

/** AD-19 오케스트레이션 프리미티브 — 정확히 5종(2026-08-17 개정, input 추가). 그 외 제어 구조는 선언 불가다. */
export const StepKind = z.enum(['step', 'fanout', 'verify', 'approval', 'input'])
export type StepKind = z.infer<typeof StepKind>

export const StepMode = z.enum(['interactive', 'background'])
export type StepMode = z.infer<typeof StepMode>

export const StepState = z.enum(['pending', 'running', 'awaiting_approval', 'done', 'failed', 'skipped'])
export type StepState = z.infer<typeof StepState>

export const RunStep = z.object({
  id: Ulid,
  runId: Ulid,
  ordinal: z.number().int(),
  stepKey: z.string(),
  kind: StepKind,
  mode: StepMode,
  persona: z.string().nullable(),
  allowedTools: z.array(z.string()),
  state: StepState,
  attempt: z.number().int().positive(),
  output: z.unknown().nullable(),
  error: z.string().nullable(),
  approvalRequestId: Ulid.nullable(),
  startedAt: IsoDateTime.nullable(),
  finishedAt: IsoDateTime.nullable(),
})
export type RunStep = z.infer<typeof RunStep>

export const Run = z.object({
  id: Ulid,
  projectId: Ulid,
  kind: RunKind,
  originKind: z.string(),
  originId: Ulid.nullable(),
  skillName: z.string(),
  pinnedSkillHash: z.string(),
  state: RunState,
  terminalReason: TerminalReason.nullable(),
  initiatorId: z.string(),
  initiatorName: z.string(),
  priorityClass: PriorityClass,
  cancelRequested: z.boolean(),
  parentRunId: Ulid.nullable(),
  params: z.record(z.string(), z.unknown()),
  output: z.unknown().nullable(),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
  steps: z.array(RunStep).optional(),
})
export type Run = z.infer<typeof Run>

export const StartRun = z.object({
  projectId: Ulid,
  skillName: z.string().min(1),
  params: z.record(z.string(), z.unknown()).default({}),
  originKind: z.enum(['work_item', 'chat_session', 'ceremony', 'manual']).default('manual'),
  originId: Ulid.optional(),
})
export type StartRun = z.infer<typeof StartRun>

/**
 * `verify` 규칙 어휘는 **폐쇄 union** 이다(AD-19) —
 * 미등록 규칙 이름은 스킬 승격 반려 사유이며, 평가는 결정적이어야 한다
 * (LLM 판정이 필요하면 그것은 `kind: step` 이지 verify 가 아니다).
 */
export const VerifyRule = z.enum([
  'every_draft_has_provenance',
  'no_duplicate_titles',
  'output_not_empty',
])
export type VerifyRule = z.infer<typeof VerifyRule>

/** 잡 센터가 보는 목록 — 비대화형 스텝을 1개 이상 가진 **루트 런만** 나열한다(AD-18). */
export const RunSummary = Run.omit({ steps: true }).extend({
  stepCount: z.number().int(),
  doneSteps: z.number().int(),
})
export type RunSummary = z.infer<typeof RunSummary>
