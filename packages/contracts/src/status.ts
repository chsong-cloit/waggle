import { z } from 'zod'
import { Ulid, Versioned } from './common.js'

/**
 * 상태와 워크플로 — 화면 `project-settings` (R-12 ~ R-17).
 *
 * **상태는 폐쇄 enum 이 아니다.** 프로젝트가 소유하고, 보드의 열·이슈 상세 드롭다운·
 * 리포트 축이 전부 이 정의에서 온다. 코드에 상태 리터럴을 새로 박지 않는다(A-13).
 */

/** 완료 판정은 상태 **이름**이 아니라 범주로 한다. */
export const StatusCategory = z.enum(['todo', 'doing', 'done'])
export type StatusCategory = z.infer<typeof StatusCategory>

export const Status = z
  .object({ id: Ulid, name: z.string().min(1).max(40), category: StatusCategory, order: z.number().int() })
  .strict()
export type Status = z.infer<typeof Status>

/** 전이 조건 — **누가** 옮길 수 있나. 미충족이면 선택지가 «보이지 않는다». */
export const TransitionCondition = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('role'), role: z.enum(['admin', 'lead', 'member']) }).strict(),
  z.object({ kind: z.literal('assignee_self') }).strict(),
  z.object({ kind: z.literal('reporter_self') }).strict(),
])

/** 전이 검증 — **무엇이 채워져야** 옮겨지나. 미충족이면 «차단 + 사유 목록». */
export const TransitionValidator = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('field_required'), field: z.string().min(1) }).strict(),
  z.object({ kind: z.literal('subtasks_done') }).strict(),
  z.object({ kind: z.literal('dod_checked') }).strict(),
])

/** 전이 후처리 — 옮기면 무엇이 따라 일어나나. **실패하면 전이 자체가 롤백된다.** */
export const TransitionPostFunction = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('assign'), to: z.enum(['actor', 'none']) }).strict(),
  z.object({ kind: z.literal('set_field'), field: z.string().min(1), value: z.unknown() }).strict(),
  z.object({ kind: z.literal('notify') }).strict(),
  z.object({ kind: z.literal('stamp_done_at') }).strict(),
])

export const Transition = z
  .object({
    id: Ulid,
    from: Ulid,
    to: Ulid,
    name: z.string().min(1).max(40),
    conditions: z.array(TransitionCondition).default([]),
    validators: z.array(TransitionValidator).default([]),
    postFunctions: z.array(TransitionPostFunction).default([]),
  })
  .strict()
export type Transition = z.infer<typeof Transition>

export const Workflow = z
  .object({
    statuses: z.array(Status).min(1),
    transitions: z.array(Transition),
    /** 기본값. 전이를 하나라도 정의하면 화이트리스트로 전환된다(R-13). */
    allowAnyTransition: z.boolean().default(true),
  })
  .merge(Versioned)
  .strict()
  .refine((w) => w.statuses.some((s) => s.category === 'done'), {
    message: '완료 범주인 상태가 최소 하나 있어야 합니다.',
  })
export type Workflow = z.infer<typeof Workflow>

/**
 * 저장 전 **영향 요약**. 명시적 저장 화면은 이걸 먼저 보여준다(R-12 · R-17).
 * «저장됐다»로 끝내지 않고 무엇이 바뀌는지 말한다.
 */
export const WorkflowImpact = z
  .object({
    columnsBefore: z.number().int(),
    columnsAfter: z.number().int(),
    /** 상태가 사라져 옮겨야 하는 이슈. 이동 대상을 먼저 고르게 한다. */
    strandedIssues: z.array(z.object({ id: Ulid, key: z.string(), statusId: Ulid }).strict()),
    /** 어느 상태로도 갈 수 없게 되는 상태. 저장 전에 경고한다. */
    isolatedStatuses: z.array(Ulid),
  })
  .strict()
export type WorkflowImpact = z.infer<typeof WorkflowImpact>
