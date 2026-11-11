import { z } from 'zod'
import { IsoDate, Ulid } from './common.js'
import { Priority } from './issue.js'

/**
 * 자동화 규칙 — 화면 `project-settings` «자동화» 탭(R-24·R-25).
 *
 * 규칙은 **트리거 → 조건 → 액션** 세 칸이다. 셋 다 닫힌 DSL 이다 — 저장할 때 여기서
 * 걸러지지 않으면 실행기가 처음 보는 모양을 만나 「건너뜀」을 남기거나, 조건을 못 읽어
 * «늘 참»으로 돌아 버린다. 둘 다 사람은 규칙을 켜 두고 며칠 뒤에야 알게 된다.
 *
 * 실행기(`rule-runner`)와 시험 실행(dry-run)은 **같은 스키마·같은 판정**을 쓴다.
 * 시험 실행이 다른 기준으로 세면 «영향 7건»을 보고 켰는데 실제로는 0건이 돈다.
 */

/** 규칙이 반응하는 순간 — **지금 실제로 발화하는 것만.** 안 도는 트리거로는 규칙을 못 만든다. */
export const RULE_TRIGGER_KINDS = ['issue.created', 'issue.transitioned'] as const
export const RuleTriggerKind = z.enum(RULE_TRIGGER_KINDS, { error: '지금 돌지 않는 트리거입니다.' })
export type RuleTriggerKind = z.infer<typeof RuleTriggerKind>

export const RuleTrigger = z.object({ kind: RuleTriggerKind }).strict()
export type RuleTrigger = z.infer<typeof RuleTrigger>

/** 규칙이 바꿔도 되는 칸. 목록에 없는 것은 안 바꾼다 — `id`·`key`·`version` 을 여는 순간 끝난다. */
export const RULE_SET_FIELDS = ['assigneeId', 'priority', 'size', 'epicId', 'sprintId', 'dueOn'] as const
export const RuleSetField = z.enum(RULE_SET_FIELDS, { error: '규칙이 바꿀 수 없는 칸입니다.' })
export type RuleSetField = z.infer<typeof RuleSetField>

/**
 * 조건이 볼 수 있는 칸 — 값 하나로 «같다/다르다»가 갈리는 것만.
 *
 * 날짜·배열 칸은 같음 비교가 성립하지 않는다(객체끼리 `===` 는 늘 거짓). 열어 두면
 * 저장은 되는데 영원히 안 도는 규칙이 생긴다.
 */
export const RULE_CONDITION_FIELDS = [
  'typeKey', 'level', 'statusId', 'priority', 'size',
  'assigneeId', 'reporterId', 'epicId', 'sprintId', 'parentId',
] as const
export const RuleConditionField = z.enum(RULE_CONDITION_FIELDS, { error: '조건으로 볼 수 없는 칸입니다.' })

const Scalar = z.union([z.string(), z.number(), z.null()])

export const RuleCondition = z
  .object({
    field: RuleConditionField,
    op: z.enum(['eq', 'ne'], { error: '조건은 eq(같다), ne(다르다)만 씁니다.' }).optional(),
    value: Scalar,
  })
  .strict()
export type RuleCondition = z.infer<typeof RuleCondition>

/** 달력에 있는 날짜인가 — `2026-02-31` 은 형식은 맞지만 날짜가 아니다. */
function isCalendarDate(s: string): boolean {
  if (!IsoDate.safeParse(s).success) return false
  const d = new Date(`${s}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s
}

/**
 * `set_field` 값이 그 칸에 들어갈 수 있는 모양인가. 문제가 있으면 사람에게 보일 사유를,
 * 없으면 `null` 을 돌려준다.
 *
 * **모양만 본다.** 그 에픽이 정말 있는지·스프린트가 닫혔는지는 실행할 때의 DB 가
 * 정한다 — 저장한 날과 도는 날 사이에 에픽이 보관될 수 있다(실행기가 따로 본다).
 */
export function setFieldValueProblem(field: RuleSetField, value: unknown): string | null {
  switch (field) {
    case 'priority':
      // 우선순위 칸은 비울 수 없다(기본값이 있는 칸이다).
      return Priority.safeParse(value).success
        ? null
        : `우선순위는 ${Priority.options.join(', ')} 중 하나여야 합니다.`
    case 'size':
      return value === null || (typeof value === 'number' && Number.isInteger(value) && value >= 0)
        ? null
        : '크기는 0 이상의 정수이거나 비워야 합니다.'
    case 'dueOn':
      return value === null || (typeof value === 'string' && isCalendarDate(value))
        ? null
        : '마감은 YYYY-MM-DD 날짜이거나 비워야 합니다.'
    case 'assigneeId':
    case 'epicId':
    case 'sprintId':
      return value === null || Ulid.safeParse(value).success
        ? null
        : `${field} 에는 id(ULID)를 넣거나 비워야 합니다.`
  }
}

export const RuleSetFieldAction = z
  .object({
    kind: z.literal('set_field'),
    field: RuleSetField,
    value: Scalar,
  })
  .strict()
  .superRefine((a, ctx) => {
    const why = setFieldValueProblem(a.field, a.value)
    if (why) ctx.addIssue({ code: 'custom', path: ['value'], message: why })
  })

/**
 * 코멘트 액션. `authorId` 는 **서버가 채운다** — 그 문장을 적어 저장한 사람이다.
 * 입력으로는 받지 않는다(남의 이름으로 코멘트를 달 수 있게 된다).
 */
export const RuleCommentAction = z
  .object({
    kind: z.literal('comment'),
    body: z.string().trim().min(1, '코멘트 본문이 비었습니다.'),
  })
  .strict()

/** 지금 실제로 하는 액션 — 이 둘 밖은 저장에서 거절된다. */
export const RuleAction = z.discriminatedUnion('kind', [RuleSetFieldAction, RuleCommentAction], {
  error: '아직 못 하는 액션입니다. 필드 값 바꾸기(set_field), 코멘트 남기기(comment)만 됩니다.',
})
export type RuleAction = z.infer<typeof RuleAction>

/** 저장된 액션 — 코멘트에는 서버가 채운 작성자가 붙어 있다. */
export const StoredRuleAction = z.discriminatedUnion('kind', [
  RuleSetFieldAction,
  RuleCommentAction.extend({ authorId: Ulid.optional() }).strict(),
], { error: '아직 못 하는 액션입니다. 필드 값 바꾸기(set_field), 코멘트 남기기(comment)만 됩니다.' })
export type StoredRuleAction = z.infer<typeof StoredRuleAction>

export const RuleName = z.string().trim().min(1, '규칙 이름을 적으세요.').max(200)

/** `POST /api/projects/:id/rules` */
export const RuleInput = z
  .object({
    name: RuleName,
    trigger: RuleTrigger,
    condition: z.array(RuleCondition).max(20).default([]),
    /** 액션이 없는 규칙은 돌아도 아무 일도 안 한다 — 켜 두면 «정상»만 쌓인다. */
    actions: z.array(RuleAction).min(1, '액션을 하나 이상 고르세요.').max(20),
    enabled: z.boolean().optional(),
    draftRunId: Ulid.optional(),
  })
  .strict()
export type RuleInput = z.infer<typeof RuleInput>

/** `PATCH /api/projects/:id/rules/:ruleId` */
export const RulePatch = z
  .object({
    name: RuleName.optional(),
    enabled: z.boolean().optional(),
    trigger: RuleTrigger.optional(),
    condition: z.array(RuleCondition).max(20).optional(),
    actions: z.array(RuleAction).min(1, '액션을 하나 이상 고르세요.').max(20).optional(),
  })
  .strict()
export type RulePatch = z.infer<typeof RulePatch>

/**
 * **저장돼 있는** 규칙의 세 칸 — 실행기·시험 실행·켜기가 읽는 모양.
 *
 * 저장 검사가 생기기 전에 들어간 행이 있다. 이 모양으로 안 읽히는 규칙은 돌리지 않고
 * 「실패」로 남긴다 — 못 하는 액션을 «정상 · 건너뜀»으로 적으면 켜 둔 사람은 돈 줄 안다.
 */
export const StoredRule = z
  .object({
    trigger: RuleTrigger,
    condition: z.array(RuleCondition).max(20),
    actions: z.array(StoredRuleAction).min(1, '액션을 하나 이상 고르세요.').max(20),
  })
  .strict()
export type StoredRule = z.infer<typeof StoredRule>

/**
 * 조건 전부를 만족하는가. 조건이 없으면 늘 참이다 — 트리거만으로 거는 규칙이 있다.
 *
 * 실행기와 시험 실행이 **이 함수 하나**를 쓴다. 값이 없는 칸은 `null` 로 맞춰 비교한다.
 */
export function ruleConditionsHold(conds: readonly RuleCondition[], issue: Record<string, unknown>): boolean {
  return conds.every((c) => {
    const actual = issue[c.field] ?? null
    const want = c.value ?? null
    return (c.op ?? 'eq') === 'ne' ? actual !== want : actual === want
  })
}

/** zod 실패를 사람에게 보일 한 줄로. `actions.0.value: 우선순위는 …` */
export function describeRuleIssues(error: z.ZodError): string {
  return error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join(', ')
}
