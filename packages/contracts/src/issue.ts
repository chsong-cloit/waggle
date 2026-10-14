import { z } from 'zod'
import { IsoDate, IsoDateTime, Ulid, Versioned } from './common.js'

/**
 * 이슈 — 화면 `issue` · `issues` · `board`.
 *
 * **레벨은 3단 고정이고 타입만 는다**(GLOSSARY §1-1).
 * 타입을 추가할 때 고치는 곳은 `IssueType` 과 `TYPE_LEVEL` **두 군데뿐**이고,
 * 계층 검증은 `canBeChildOf` 하나를 경유한다 — 타입별 분기를 새로 만들지 않는다.
 */

export const IssueLevel = z.enum(['epic', 'standard', 'subtask'])
export type IssueLevel = z.infer<typeof IssueLevel>

/** 등록 시 고르는 것은 `standard` 3종뿐. `subtask` 는 하위 등록에서 **자동으로** 잡힌다. */
export const IssueType = z.enum(['story', 'task', 'bug', 'subtask'])
export type IssueType = z.infer<typeof IssueType>

export const TYPE_LEVEL: Readonly<Record<IssueType, IssueLevel>> = Object.freeze({
  story: 'standard',
  task: 'standard',
  bug: 'standard',
  subtask: 'subtask',
})

/** 등록 화면의 타입 선택지. **하위 이슈는 여기 없다.** */
export const CREATABLE_TYPES = Object.freeze(['story', 'task', 'bug'] as const)

/**
 * 계층 검증의 **단일 경유지**. 새 타입이 생겨도 여기를 고치지 않는다.
 * - 에픽 아래에는 `standard`
 * - `standard` 아래에는 `subtask`
 * - `subtask` 아래에는 아무것도 (레벨 2가 바닥)
 */
export function canBeChildOf(child: IssueType, parentLevel: IssueLevel | null): boolean {
  const level = TYPE_LEVEL[child]
  if (parentLevel === null) return level === 'standard' // 에픽 미배정 이슈는 허용
  if (parentLevel === 'epic') return level === 'standard'
  if (parentLevel === 'standard') return level === 'subtask'
  return false
}

/**
 * 계획 포커 눈금 — «크기»가 가질 수 있는 값 전부.
 *
 * 화면의 선택지와 AI 가 고를 수 있는 값이 **같은 목록**이어야 한다. 갈라 놓으면
 * AI 가 4를 내고 화면은 그 값을 못 그린다.
 */
export const SIZES = [1, 2, 3, 5, 8, 13, 21] as const

export const Priority = z.enum(['highest', 'high', 'normal', 'low', 'lowest'])
export type Priority = z.infer<typeof Priority>

/**
 * 프로젝트 키 — 이슈 키(`WGL-142`)의 **앞부분**이다.
 *
 * 두 규칙을 한 줄에서 만든다. 프로젝트를 만들 때 받은 키가 이슈 키 규칙에 안 맞으면
 * 그 프로젝트에서 나온 이슈가 전부 `Issue` 파싱에 실패한다 — 만들 때는 통과하고
 * 쓸 때마다 깨지는 키가 생긴다.
 */
const PROJECT_KEY_BODY = '[A-Z][A-Z0-9]{1,9}'
export const PROJECT_KEY_RE = new RegExp(`^${PROJECT_KEY_BODY}$`)
export const ISSUE_KEY_RE = new RegExp(`^${PROJECT_KEY_BODY}-\\d+$`)

export const Issue = z
  .object({
    id: Ulid,
    /** 대화·커밋에서 이슈를 지목하는 짧은 이름. **재사용하지 않는다.** */
    key: z.string().regex(ISSUE_KEY_RE),
    type: IssueType,
    level: IssueLevel,
    title: z.string().min(1).max(200),
    description: z.string().default(''),
    /** 완료 조건. 전이 검증 `dod_checked` 의 대상이다. */
    dod: z.array(z.object({ id: Ulid, text: z.string().min(1), checked: z.boolean() }).strict()).default([]),
    statusId: Ulid,
    assigneeId: Ulid.nullable(),
    reporterId: Ulid,
    /** parent 체인에서 유도한 역정규화 값. **세션의 컨텍스트 경계가 이 축이다**(A-9). */
    epicId: Ulid.nullable(),
    parentId: Ulid.nullable(),
    sprintId: Ulid.nullable(),
    priority: Priority.default('normal'),
    size: z.number().int().min(0).nullable(),
    labels: z.array(z.string().min(1)).default([]),
    componentIds: z.array(Ulid).default([]),
    fixVersionIds: z.array(Ulid).default([]),
    /** 기간. 둘 다 있으면 캘린더에 **기간 막대**, 종료만 있으면 **마감 점**(R-101). */
    startsOn: IsoDate.nullable(),
    dueOn: IsoDate.nullable(),
    customFields: z.record(z.string(), z.unknown()).default({}),
    archived: z.boolean().default(false),
    createdAt: IsoDateTime,
    updatedAt: IsoDateTime,
  })
  .merge(Versioned)
  .strict()
  .refine((i) => !i.startsOn || !i.dueOn || i.startsOn <= i.dueOn, {
    message: '종료 예정일이 시작 예정일보다 앞설 수 없습니다.',
    path: ['dueOn'],
  })
export type Issue = z.infer<typeof Issue>

export const CreateIssue = z
  .object({
    type: z.enum(CREATABLE_TYPES),
    title: z.string().min(1).max(200),
    epicId: Ulid.nullable().optional(),
    sprintId: Ulid.nullable().optional(),
    statusId: Ulid.optional(),
    /** 「홈」의 일정 항목에서 만들 때 — **근거에 원본 링크가 붙는다**(R-4). */
    source: z.object({ kind: z.literal('calendar'), eventId: Ulid }).strict().optional(),
  })
  .strict()
export type CreateIssue = z.infer<typeof CreateIssue>

/** 하위 등록은 타입을 받지 않는다 — 서버가 `subtask` 로 강제한다(R-38). */
export const CreateSubtask = z.object({ parentId: Ulid, title: z.string().min(1).max(200) }).strict()

/** 전이 실패 상세. 화면은 이 목록을 그대로 «무엇이 왜 안 됐는지»로 그린다. */
export const TransitionFailure = z
  .object({
    validator: z.string(),
    message: z.string(),
    /** 눌러서 이동할 곳. 없으면 이동 링크를 그리지 않는다. */
    goTo: z.object({ kind: z.enum(['field', 'issue']), ref: z.string() }).strict().optional(),
  })
  .strict()

export const TransitionRequest = z
  .object({
    to: Ulid,
    version: z.number().int().nonnegative(),
    /** 예외 처리는 **사유 필수**다. 빈 값은 거부한다(R-15). */
    override: z.object({ reason: z.string().min(1) }).strict().optional(),
  })
  .strict()
export type TransitionRequest = z.infer<typeof TransitionRequest>
