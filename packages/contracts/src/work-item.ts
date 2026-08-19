import { z } from 'zod'
import { IsoDateTime, Provenance, Ulid } from './common.js'
import { ProjectRole } from './project.js'

/**
 * 워크 그래프 레벨 3단 (FR-31).
 *
 * `epic` ⊃ `standard` ⊃ `subtask`. **레벨은 3단으로 고정이고 이슈 타입만 늘어난다** —
 * 번들(AD-14)·분해(FR-7)·리포트가 3계층을 전제하므로 타입 추가가 계층을 바꾸면 안 된다.
 */
export const IssueLevel = z.enum(['epic', 'standard', 'subtask'])
export type IssueLevel = z.infer<typeof IssueLevel>

/**
 * 이슈 타입.
 *
 * 표준 레벨(`story`·`task`·`bug`)만 백로그·스프린트에 직접 등록된다. 하위 태스크는
 * 표준 이슈의 자식으로만 존재하고, 에픽은 표준 이슈를 묶는 최상위다.
 * **타입 추가는 이 enum 과 아래 `KIND_LEVEL` 두 곳만 고치면 된다** — 레벨 규칙·검증·
 * 화면은 전부 `KIND_LEVEL` 을 경유하므로 분기를 새로 만들 필요가 없다.
 */
export const WorkItemKind = z.enum(['epic', 'story', 'task', 'bug', 'subtask'])
export type WorkItemKind = z.infer<typeof WorkItemKind>

/** 타입 → 레벨. 계층 규칙의 단일 출처다. */
export const KIND_LEVEL: Record<WorkItemKind, IssueLevel> = {
  epic: 'epic',
  story: 'standard',
  task: 'standard',
  bug: 'standard',
  subtask: 'subtask',
}

export const levelOf = (kind: WorkItemKind): IssueLevel => KIND_LEVEL[kind]

/** 백로그·스프린트에 직접 담기는 타입 — 표준 레벨 전체. */
export const STANDARD_KINDS = WorkItemKind.options.filter((k) => KIND_LEVEL[k] === 'standard')

/**
 * 부모-자식 허용 규칙. 레벨이 정확히 한 단 내려가야 한다.
 *
 * 에픽 → 표준, 표준 → 하위 태스크만 성립한다. 에픽 → 하위 태스크(한 단 건너뜀),
 * 표준 → 표준(같은 레벨), 하위 태스크의 자식은 전부 거부된다.
 */
export const canBeChildOf = (child: WorkItemKind, parent: WorkItemKind): boolean => {
  const order: IssueLevel[] = ['epic', 'standard', 'subtask']
  return order.indexOf(levelOf(child)) - order.indexOf(levelOf(parent)) === 1
}

/**
 * 워크플로 상태 ID (FR-30).
 *
 * **폐쇄 enum 이 아니다** — 프로젝트가 상태 집합을 직접 정의한다(`WorkflowState`).
 * 값은 소문자 스네이크로 제한해 URL·질의 파라미터·JSON 키로 안전하게 쓰인다.
 */
export const WorkItemStatus = z
  .string()
  .min(1)
  .max(32)
  .regex(/^[a-z][a-z0-9_]*$/, '소문자·숫자·밑줄만 쓸 수 있습니다')
export type WorkItemStatus = z.infer<typeof WorkItemStatus>

/**
 * 상태의 의미 축.
 *
 * 보드 정렬·번다운·완료 판정은 상태 **이름**이 아니라 이 값을 본다 — 팀이 상태를
 * `qa_대기` 로 바꿔도 "완료로 친다"는 판단이 깨지지 않아야 하기 때문이다.
 */
export const StatusCategory = z.enum(['todo', 'in_progress', 'done'])
export type StatusCategory = z.infer<typeof StatusCategory>

/** 프로젝트가 정의하는 워크플로 상태 하나 = 보드의 열 하나. */
export const WorkflowState = z.object({
  id: WorkItemStatus,
  name: z.string().min(1).max(40),
  category: StatusCategory,
  /** 보드 열 순서. 오름차순. */
  order: z.number().int().min(0).max(99),
})
export type WorkflowState = z.infer<typeof WorkflowState>

/** 프로젝트 생성 시 시드되는 기본 워크플로 — 기존 4상태를 그대로 옮긴 것이다. */
export const DEFAULT_WORKFLOW_STATES: readonly WorkflowState[] = [
  { id: 'backlog', name: '할 일', category: 'todo', order: 0 },
  { id: 'in_progress', name: '진행 중', category: 'in_progress', order: 1 },
  { id: 'review', name: '리뷰', category: 'in_progress', order: 2 },
  { id: 'done', name: '완료', category: 'done', order: 3 },
] as const

/**
 * 우선순위 4단.
 *
 * 보드에서 "무엇부터"를 판단하는 축이다. 상태(칸반 열)와 직교한다 — 리뷰 중인 긴급 건과
 * 백로그의 긴급 건은 다른 문제이므로 열 이동으로 우선순위를 표현할 수 없다.
 */
export const WorkItemPriority = z.enum(['urgent', 'high', 'normal', 'low'])
export type WorkItemPriority = z.infer<typeof WorkItemPriority>

export const SprintState = z.enum(['planned', 'active', 'closed'])
export type SprintState = z.infer<typeof SprintState>

/**
 * 스프린트 주기. 종료일 자동 계산과 다음 스프린트 생성의 근거다.
 * `custom` 은 시작·종료일을 손으로 잡는 경우다.
 */
export const SprintCadence = z.enum(['weekly', 'biweekly', 'custom'])
export type SprintCadence = z.infer<typeof SprintCadence>

/** 주기별 길이(일). `custom` 은 계산하지 않는다. */
export const CADENCE_DAYS: Record<Exclude<SprintCadence, 'custom'>, number> = {
  weekly: 7,
  biweekly: 14,
}

export const WorkItem = z.object({
  id: Ulid,
  projectId: Ulid,
  /** 표시 ID 는 `<프로젝트키>-<number>` 로 합성한다(예: `WGL-142`). */
  number: z.number().int().positive(),
  kind: WorkItemKind,
  title: z.string().min(1).max(300),
  body: z.string().default(''),
  status: WorkItemStatus,
  /** AI 초안은 승인 전 백로그에 진입하지 않는다(FR-7). */
  draft: z.boolean(),
  /** 초안의 근거. 빈 배열이면 화면은 칩을 생략하지 않고 "근거 없음"을 표시한다(UX-DR10). */
  provenance: z.array(Provenance).default([]),
  originRunId: Ulid.nullable().default(null),
  /** AI 추정 제안 — 사람이 수락하기 전까지 `points` 는 그대로다(FR-8). */
  proposedPoints: z.number().int().min(0).max(100).nullable().default(null),
  proposalProvenance: z.array(Provenance).default([]),
  priority: WorkItemPriority.default('normal'),
  points: z.number().int().min(0).max(100).nullable(),
  assigneeId: z.string().nullable(),
  assignee: z.string().nullable(),
  /**
   * 보고자 — 이 이슈를 만든 사람. 생성 시 한 번 박히고 이후 바뀌지 않는다.
   *
   * 알림 스킴의 `recipientType: 'reporter'` 가 이 값을 읽는다. 이 컬럼이 없으면 그 규칙은
   * 저장은 되는데 영원히 발화하지 않는 설정이 된다 — FR-36 이 고치려던 문제 그 자체다.
   * 마이그레이션 이전에 만들어진 이슈는 알 방법이 없어 null 로 남는다.
   */
  reporterId: z.string().nullable(),
  reporter: z.string().nullable(),
  labels: z.array(z.string()),
  parentId: Ulid.nullable(),
  /**
   * 소속 에픽 — `parentId` 체인에서 유도해 서버가 유지하는 역정규화 필드다.
   * 하위 태스크는 부모(표준 이슈)의 에픽을 물려받는다. 에픽 자신은 null 이다.
   *
   * 체인을 매번 2단 거슬러 올라가면 에픽 스코프 조회(문서·코딩·작업실)가 전부
   * N+1 이 되므로 여기 둔다. 쓰기 경로는 `WorkItemService` 단독이다.
   */
  epicId: Ulid.nullable(),
  sprintId: Ulid.nullable(),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
})
export type WorkItem = z.infer<typeof WorkItem>

export const CreateWorkItem = z.object({
  projectId: Ulid,
  kind: WorkItemKind,
  title: z.string().min(1).max(300),
  body: z.string().default(''),
  parentId: Ulid.optional(),
  sprintId: Ulid.optional(),
  priority: WorkItemPriority.default('normal'),
  points: z.number().int().min(0).max(100).optional(),
  labels: z.array(z.string()).default([]),
})
export type CreateWorkItem = z.infer<typeof CreateWorkItem>

export const UpdateWorkItem = z.object({
  title: z.string().min(1).max(300).optional(),
  body: z.string().optional(),
  status: WorkItemStatus.optional(),
  kind: WorkItemKind.optional(),
  priority: WorkItemPriority.optional(),
  points: z.number().int().min(0).max(100).nullable().optional(),
  assigneeId: z.string().nullable().optional(),
  assignee: z.string().nullable().optional(),
  labels: z.array(z.string()).optional(),
  parentId: Ulid.nullable().optional(),
  sprintId: Ulid.nullable().optional(),
})
export type UpdateWorkItem = z.infer<typeof UpdateWorkItem>

export const LinkWorkItems = z.object({
  /** 이 항목이 상대를 막는다. */
  blockedId: Ulid,
})
export type LinkWorkItems = z.infer<typeof LinkWorkItems>

export const Sprint = z.object({
  id: Ulid,
  projectId: Ulid,
  name: z.string().min(1).max(120),
  goal: z.string().default(''),
  state: SprintState,
  cadence: SprintCadence.default('biweekly'),
  startsOn: z.string().nullable(),
  endsOn: z.string().nullable(),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
})
export type Sprint = z.infer<typeof Sprint>

export const CreateSprint = z.object({
  projectId: Ulid,
  name: z.string().min(1).max(120),
  goal: z.string().default(''),
  cadence: SprintCadence.default('biweekly'),
  startsOn: z.string().optional(),
  /** 생략하면 `cadence` 로 계산한다(`custom` 은 계산하지 않으므로 null 로 남는다). */
  endsOn: z.string().optional(),
})
export type CreateSprint = z.infer<typeof CreateSprint>

/** 보드 조회 필터 (FR-6 텍스트·구조 필터). */
export const BoardQuery = z.object({
  projectId: Ulid,
  sprintId: Ulid.optional(),
  assigneeId: z.string().optional(),
  label: z.string().optional(),
  priority: WorkItemPriority.optional(),
  /** 이슈 타입 필터 — 백로그에서 버그만 보기 등. */
  kind: WorkItemKind.optional(),
  /** 레벨 필터. 백로그·보드는 `standard` 만 담는다. */
  level: IssueLevel.optional(),
  /** 에픽 스코프 — 이 에픽에 속한 항목만. 에픽 단위 컨텍스트의 입력이다. */
  epicId: Ulid.optional(),
  /** 스프린트에 들어가지 않은 항목만 — 백로그 화면용. */
  unassignedSprint: z.coerce.boolean().optional(),
  q: z.string().optional(),
})
export type BoardQuery = z.infer<typeof BoardQuery>

/**
 * 초안 일괄 처리 (FR-7).
 *
 * 일괄 승인은 UI 가 "모두 펼쳐 검토"를 마친 뒤에만 활성화하지만(UX-DR12), 그 게이트는
 * 화면의 책임이다 — 서버는 개별 결정의 묶음으로만 취급하고 각각을 감사에 남긴다.
 */
export const ResolveDrafts = z.object({
  ids: z.array(Ulid).min(1).max(200),
  decision: z.enum(['approve', 'discard']),
})
export type ResolveDrafts = z.infer<typeof ResolveDrafts>

/** AI 추정 제안 수락 — 제안값을 정본 `points` 로 옮긴다. 거절은 제안만 지운다. */
export const ResolveEstimate = z.object({
  decision: z.enum(['accept', 'reject']),
})
export type ResolveEstimate = z.infer<typeof ResolveEstimate>

/**
 * 보드 설정 (FR-32) — Jira 보드 패리티.
 *
 * 프로젝트에 영구적으로 물린다 — 세션이 아니라 프로젝트 설정이다.
 * 스윔레인 기준 필드, 열별 WIP 제한, 퀵필터(저장된 필터)를 관리한다.
 */
export const SwimlaneField = z.enum(['assignee', 'priority', 'kind', 'label'])
export type SwimlaneField = z.infer<typeof SwimlaneField>

/** 퀵필터 — Jira 의 저장된 필터. 클릭 한 번으로 보드를 좁힌다. */
export const QuickFilter = z.object({
  id: Ulid,
  name: z.string().min(1).max(80),
  /** 필터 조건 — BoardQuery 의 부분집합. */
  assigneeId: z.string().nullable().optional(),
  priority: WorkItemPriority.optional(),
  label: z.string().optional(),
  /** "내 작업만" — 현재 사용자 기준. */
  mine: z.boolean().optional(),
})
export type QuickFilter = z.infer<typeof QuickFilter>

export const BoardConfig = z.object({
  projectId: Ulid,
  /** 스윔레인을 나눌 기준 필드. null 이면 스윔레인 없음(평면 보드). */
  swimlaneField: SwimlaneField.nullable(),
  /** 열(status)별 WIP 제한. null 이면 제한 없음. 초과 시 경고 표시. */
  wipLimits: z.record(WorkItemStatus, z.number().int().min(0).max(999).nullable()),
  /** 퀵필터 목록 — 프로젝트 단위 저장 필터. */
  quickFilters: z.array(QuickFilter),
  updatedAt: IsoDateTime,
})
export type BoardConfig = z.infer<typeof BoardConfig>

export const UpdateBoardConfig = z.object({
  swimlaneField: SwimlaneField.nullable().optional(),
  wipLimits: z.record(WorkItemStatus, z.number().int().min(0).max(999).nullable()).optional(),
  quickFilters: z.array(QuickFilter).optional(),
})
export type UpdateBoardConfig = z.infer<typeof UpdateBoardConfig>

/* ═══════════════════════════════════════════════���══════════════════════
 * FR-31: 이슈 모델 확장 — 활동 이력·워치·투표·이슈 링크·커스텀 필드
 * ══════════════════════════════════════════════════════════════════════ */

/** 이슈 링크 종류 — FR-6 의 blocks 외에 relates/duplicates/clones 가 추가된다. */
export const LinkType = z.enum(['blocks', 'relates', 'duplicates', 'clones'])
export type LinkType = z.infer<typeof LinkType>

export const IssueLink = z.object({
  id: Ulid,
  sourceId: Ulid,
  targetId: Ulid,
  type: LinkType,
  createdAt: IsoDateTime,
})
export type IssueLink = z.infer<typeof IssueLink>

export const CreateIssueLink = z.object({
  targetId: Ulid,
  type: LinkType,
})
export type CreateIssueLink = z.infer<typeof CreateIssueLink>

/** 활동 이력 — 이슈의 모든 필드 변경(사람·에이전트 포함). 감사 로그(FR-23)와 별개 표면. */
export const ActivityEntry = z.object({
  id: Ulid,
  workItemId: Ulid,
  /** 변경한 주체 — 사용자 ID 또는 런 ID. */
  actorId: z.string(),
  actorKind: z.enum(['human', 'agent']),
  actorLabel: z.string(),
  /** 변경 내용 — { field, from, to } 목록. */
  changes: z.array(z.object({
    field: z.string(),
    from: z.string().nullable(),
    to: z.string().nullable(),
  })),
  createdAt: IsoDateTime,
})
export type ActivityEntry = z.infer<typeof ActivityEntry>

/** 워치 — 이슈 변경 알림 구독. */
export const Watch = z.object({
  workItemId: Ulid,
  userId: z.string(),
  createdAt: IsoDateTime,
})
export type Watch = z.infer<typeof Watch>

/** 투표 — 이슈에 투표. 백로그 정렬·질의 조건으로 사용. */
export const Vote = z.object({
  workItemId: Ulid,
  userId: z.string(),
  createdAt: IsoDateTime,
})
export type Vote = z.infer<typeof Vote>

/** 커스텀 필드 타입 — 텍스트/숫자/선택/날짜/사용자. */
export const CustomFieldType = z.enum(['text', 'number', 'select', 'date', 'user'])
export type CustomFieldType = z.infer<typeof CustomFieldType>

/** 커스텀 필드 정의 — 프로젝트별. */
export const CustomFieldDef = z.object({
  id: Ulid,
  projectId: Ulid,
  name: z.string().min(1).max(80),
  type: CustomFieldType,
  /** select 타입의 선택지. */
  options: z.array(z.string()).default([]),
  /** 화면 스킴 — 이슈 타입별 표시 여부. */
  applicableKinds: z.array(WorkItemKind).default([...WorkItemKind.options]),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
})
export type CustomFieldDef = z.infer<typeof CustomFieldDef>

export const CreateCustomField = z.object({
  projectId: Ulid,
  name: z.string().min(1).max(80),
  type: CustomFieldType,
  options: z.array(z.string()).default([]),
  applicableKinds: z.array(WorkItemKind).default([...WorkItemKind.options]),
})
export type CreateCustomField = z.infer<typeof CreateCustomField>

/* ══════════════════════════════════════════════════════════════════════
 * FR-29: 구조화 질의와 저장 필터 (JQL 상당)
 * ══════════════════════════════════════════════════════════════════════ */

/** 질의 조건 — 필드·연산자·값. JQL 의 단순화된 구조화 표현. */
export const QueryOperator = z.enum(['eq', 'neq', 'in', 'not_in', 'contains', 'gt', 'lt', 'gte', 'lte', 'is_null', 'is_not_null'])
export type QueryOperator = z.infer<typeof QueryOperator>

export const QueryField = z.enum([
  'status', 'priority', 'assignee', 'kind', 'label', 'sprint',
  'points', 'createdAt', 'updatedAt', 'parentId', 'epicId',
])
export type QueryField = z.infer<typeof QueryField>

export const QueryCondition = z.object({
  field: QueryField,
  operator: QueryOperator,
  /** 값 — 문자열·숫자·배열. operator 에 따라 의미가 다르다. */
  value: z.union([z.string(), z.number(), z.array(z.string())]).optional(),
})
export type QueryCondition = z.infer<typeof QueryCondition>

export const StructuredQuery = z.object({
  projectId: Ulid,
  /** AND 조건 목록 — 모두 만족해야 한다. */
  conditions: z.array(QueryCondition),
  /** 정렬 기준. */
  orderBy: QueryField.optional(),
  orderDir: z.enum(['asc', 'desc']).default('desc'),
})
export type StructuredQuery = z.infer<typeof StructuredQuery>

/** 저장 필터 — JQL 저장. 보드·리포트·자동화의 입력으로 재사용. */
export const SavedFilter = z.object({
  id: Ulid,
  projectId: Ulid,
  name: z.string().min(1).max(120),
  /** 질의 조건 — StructuredQuery 의 conditions. */
  conditions: z.array(QueryCondition),
  /** 공유 여부 — 프로젝트 구성원 전체가 사용 가능. */
  shared: z.boolean().default(false),
  createdBy: z.string(),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
})
export type SavedFilter = z.infer<typeof SavedFilter>

export const CreateSavedFilter = z.object({
  projectId: Ulid,
  name: z.string().min(1).max(120),
  conditions: z.array(QueryCondition),
  shared: z.boolean().default(false),
})
export type CreateSavedFilter = z.infer<typeof CreateSavedFilter>

/** 저장 필터 공유 여부 변경 (FR-29). 작성자만 바꿀 수 있다. */
export const UpdateSavedFilter = z.object({
  shared: z.boolean(),
}).strict()
export type UpdateSavedFilter = z.infer<typeof UpdateSavedFilter>

/* ══════════════════════════════════════════════════════════════════════
 * FR-30: 워크플로 커스터마이징 — 상태·전이 규칙
 * ══════════════════════════════════════════════════════════════════════ */

/** 워크플로 전이 규칙 — from 상태에서 to 상태로의 전이 허용. */
export const TransitionRule = z.object({
  from: WorkItemStatus,
  to: WorkItemStatus,
  /** 전이 조건 — 담당자 있어야 함 등. 빈 배열이면 무조건 허용. */
  conditions: z.array(z.object({
    field: z.string(),
    operator: QueryOperator,
    value: z.string().optional(),
  })).default([]),
})
export type TransitionRule = z.infer<typeof TransitionRule>

export const WorkflowConfig = z.object({
  projectId: Ulid,
  /**
   * 프로젝트의 상태 집합 = 보드 열. 최소 1개이며 `done` 범주가 최소 1개 있어야 한다 —
   * 완료 범주가 없으면 번다운·벨로시티가 영원히 0 이 되고 스프린트를 닫을 수 없다.
   */
  states: z.array(WorkflowState).min(1).max(20),
  /** 허용된 전이 규칙 목록. 빈 배열이면 모든 전이 허용(기본). */
  transitions: z.array(TransitionRule),
  updatedAt: IsoDateTime,
})
export type WorkflowConfig = z.infer<typeof WorkflowConfig>

export const UpdateWorkflowConfig = z.object({
  states: z.array(WorkflowState).min(1).max(20).optional(),
  transitions: z.array(TransitionRule).optional(),
})
export type UpdateWorkflowConfig = z.infer<typeof UpdateWorkflowConfig>

/**
 * 상태 집합의 정합성 검증 — 서버·UI 가 같은 규칙을 쓴다.
 *
 * 반려 사유를 **모두 모아** 돌려준다. 첫 실패에서 끊으면 사용자가 한 번에 하나씩만
 * 고치게 되어 상태를 여러 개 손볼 때 왕복이 길어진다.
 */
export const validateWorkflowStates = (states: WorkflowState[]): string[] => {
  const reasons: string[] = []
  if (states.length === 0) reasons.push('상태는 최소 1개여야 합니다')
  const ids = states.map((s) => s.id)
  const dupes = [...new Set(ids.filter((id, i) => ids.indexOf(id) !== i))]
  for (const d of dupes) reasons.push(`상태 ID 가 중복됩니다: ${d}`)
  if (states.length > 0 && !states.some((s) => s.category === 'done')) {
    reasons.push("완료(done) 범주 상태가 최소 1개 필요합니다 — 없으면 스프린트를 닫을 수 없습니다")
  }
  if (states.length > 0 && !states.some((s) => s.category === 'todo')) {
    reasons.push('할 일(todo) 범주 상태가 최소 1개 필요합니다 — 새 이슈가 들어갈 열이 없습니다')
  }
  return reasons
}

/**
 * 전이 규칙이 정의된 상태만 가리키는지 검증한다.
 *
 * 상태를 지웠는데 그 상태를 가리키는 전이가 남으면 보드에서 영영 움직일 수 없는
 * 이슈가 생긴다 — 저장 시점에 막는다.
 */
export const validateTransitions = (
  states: WorkflowState[],
  transitions: TransitionRule[],
): string[] => {
  const ids = new Set(states.map((s) => s.id))
  const reasons: string[] = []
  for (const t of transitions) {
    if (!ids.has(t.from)) reasons.push(`전이의 출발 상태가 정의되어 있지 않습니다: ${t.from}`)
    if (!ids.has(t.to)) reasons.push(`전이의 도착 상태가 정의되어 있지 않습니다: ${t.to}`)
  }
  return reasons
}

/* ══════════════════════════════════════════════════════════════════════
 * FR-33: 리포트 — 번다운·벨로시티·누적 흐름도
 * ══════════════════════════════════════════════════════════════════════ */

export const ReportType = z.enum(['burndown', 'velocity', 'cumulative_flow'])
export type ReportType = z.infer<typeof ReportType>

export const BurndownPoint = z.object({
  date: z.string(),
  totalPoints: z.number(),
  remainingPoints: z.number(),
})
export type BurndownPoint = z.infer<typeof BurndownPoint>

export const VelocityEntry = z.object({
  sprintId: Ulid,
  sprintName: z.string(),
  committedPoints: z.number(),
  completedPoints: z.number(),
})
export type VelocityEntry = z.infer<typeof VelocityEntry>

export const CumulativeFlowPoint = z.object({
  date: z.string(),
  /** 상태 ID → 그 날의 항목 수. 열이 프로젝트마다 다르므로 고정 필드를 두지 않는다. */
  counts: z.record(WorkItemStatus, z.number()),
})
export type CumulativeFlowPoint = z.infer<typeof CumulativeFlowPoint>

/* ══════════════════════════════════════════════════════════════════════
 * FR-35: 릴리스와 컴포넌트
 * ══════════════════════════════════════════════════════════════════════ */

export const ReleaseState = z.enum(['planned', 'in_progress', 'released'])
export type ReleaseState = z.infer<typeof ReleaseState>

export const Release = z.object({
  id: Ulid,
  projectId: Ulid,
  name: z.string().min(1).max(120),
  description: z.string().default(''),
  state: ReleaseState,
  releaseDate: z.string().nullable(),
  /** 포함된 워크 아이템 ID 목록. */
  itemIds: z.array(Ulid).default([]),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
})
export type Release = z.infer<typeof Release>

export const CreateRelease = z.object({
  projectId: Ulid,
  name: z.string().min(1).max(120),
  description: z.string().default(''),
  releaseDate: z.string().optional(),
})
export type CreateRelease = z.infer<typeof CreateRelease>

/** 릴리스에 아이템 배정 (FR-35). 해제는 경로 파라미터로 아이템을 짚으므로 바디가 없다. */
export const AssignReleaseItem = z.object({
  itemId: Ulid,
}).strict()
export type AssignReleaseItem = z.infer<typeof AssignReleaseItem>

export const Component = z.object({
  id: Ulid,
  projectId: Ulid,
  name: z.string().min(1).max(120),
  description: z.string().default(''),
  /** 기본 담당자. */
  leadId: z.string().nullable(),
  leadName: z.string().nullable(),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
})
export type Component = z.infer<typeof Component>

export const CreateComponent = z.object({
  projectId: Ulid,
  name: z.string().min(1).max(120),
  description: z.string().default(''),
  leadId: z.string().optional(),
  leadName: z.string().optional(),
})
export type CreateComponent = z.infer<typeof CreateComponent>

/* ══════════════════════════════════════════════════════════════════════
 * FR-34: 자동화 규칙 — 트리거·조건·액션
 * ══════════════════════════════════════════════════════════════════════ */

/** 자동화 트리거 종류 — 이벤트 기반. */
export const TriggerType = z.enum([
  'item_created',       // 워크 아이템 생성
  'item_status_changed', // 상태 전이
  'item_assigned',      // 담당자 배정
  'sprint_started',     // 스프린트 시작
  'sprint_closed',      // 스프린트 종료
  'pr_merged',          // PR 머지 (외부 이벤트)
  'due_passed',         // 기한 초과
])
export type TriggerType = z.infer<typeof TriggerType>

/** 자동화 액션 종류 — 권한 게이트(FR-22)를 통과해야 실행. */
export const AutomationActionType = z.enum([
  'transition',         // 상태 전이 제안
  'assign',             // 담당자 배정
  'add_label',          // 라벨 추가
  'send_notification',  // 노티 발송
  'set_points',         // 포인트 설정
])
export type AutomationActionType = z.infer<typeof AutomationActionType>

/** 자동화 규칙 — 트리거-조건-액션. */
export const AutomationRule = z.object({
  id: Ulid,
  projectId: Ulid,
  name: z.string().min(1).max(120),
  /** 트리거 — 어떤 이벤트가 규칙을 발화하는가. */
  trigger: TriggerType,
  /** 트리거 조건 — 추가 필터. 빈 배열이면 무조건 발화. */
  conditions: z.array(QueryCondition).default([]),
  /** 액션 — 수행할 작업. */
  action: AutomationActionType,
  /** 액션 파라미터 — 액션 종류별 데이터 (상태값, 라벨명, 담당자ID 등). */
  actionParams: z.record(z.string(), z.string()).default({}),
  /** 활성화 여부 — 비활성 규칙은 실행되지 않는다. */
  enabled: z.boolean().default(true),
  /** AI 초안 여부 — AI가 생성한 규칙은 사람이 활성화해야 한다. */
  draft: z.boolean().default(false),
  createdBy: z.string(),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
})
export type AutomationRule = z.infer<typeof AutomationRule>

export const CreateAutomationRule = z.object({
  projectId: Ulid,
  name: z.string().min(1).max(120),
  trigger: TriggerType,
  conditions: z.array(QueryCondition).default([]),
  action: AutomationActionType,
  actionParams: z.record(z.string(), z.string()).default({}),
  enabled: z.boolean().default(true),
})
export type CreateAutomationRule = z.infer<typeof CreateAutomationRule>

/** 자연어 → 자동화 규칙 초안 요청 (FR-34). 초안은 사람이 검토·확정해야 규칙이 된다. */
export const DraftAutomationRule = z.object({
  description: z.string().min(1).max(500),
}).strict()
export type DraftAutomationRule = z.infer<typeof DraftAutomationRule>

/**
 * 자연어 초안 응답 — 파싱된 규칙 초안(성공 시)과 원문(항상).
 *
 * `rule` 이 null 이면 모델 출력을 규칙으로 파싱하지 못한 것이다 — 그 경우에도 원문(`raw`)을
 * 돌려줘 화면이 "이해하지 못했다"가 아니라 모델이 뭐라고 했는지 보여줄 수 있게 한다.
 */
export const AutomationRuleDraft = z.object({
  name: z.string(),
  trigger: TriggerType,
  conditions: z.array(QueryCondition),
  action: AutomationActionType,
  actionParams: z.record(z.string(), z.string()),
})
export type AutomationRuleDraft = z.infer<typeof AutomationRuleDraft>

/** 자동화 규칙 갱신 — 부분 갱신. 활성화 토글 포함. */
export const UpdateAutomationRule = z.object({
  name: z.string().min(1).max(120).optional(),
  trigger: TriggerType.optional(),
  conditions: z.array(QueryCondition).optional(),
  action: AutomationActionType.optional(),
  actionParams: z.record(z.string(), z.string()).optional(),
  enabled: z.boolean().optional(),
  draft: z.boolean().optional(),
})
export type UpdateAutomationRule = z.infer<typeof UpdateAutomationRule>

/** 자동화 실행 이력 — 규칙별 조회. 잡 레일(FR-16)을 타고 실행. */
export const AutomationExecution = z.object({
  id: Ulid,
  ruleId: Ulid,
  projectId: Ulid,
  /** 트리거된 워크 아이템 ID (있는 경우). */
  workItemId: Ulid.nullable(),
  /** 실행 상태 — pending/running/done/failed. */
  state: z.enum(['pending', 'running', 'done', 'failed']),
  /** 액션 결과 메시지. */
  result: z.string().nullable(),
  /** 권한 게이트 통과 여부. */
  gatePassed: z.boolean().default(false),
  createdAt: IsoDateTime,
  completedAt: IsoDateTime.nullable(),
})
export type AutomationExecution = z.infer<typeof AutomationExecution>

/* ══════════════════════════════════════════════════════════════════════
 * FR-36: 권한·알림 스킴
 * ══════════════════════════════════════════════════════════════════════ */

/** 권한 — 프로젝트별 역할·리소스·액션 매핑. */
export const Permission = z.enum([
  'project_admin',      // 프로젝트 관리
  'project_write',      // 프로젝트 쓰기
  'board_edit',         // 보드 편집
  'item_create',        // 아이템 생성
  'item_edit',          // 아이템 편집
  'item_delete',        // 아이템 삭제
  'item_transition',    // 상태 전이
  'sprint_manage',      // 스프린트 관리
  'release_manage',     // 릴리스 관리
  'automation_manage',  // 자동화 규칙 관리
  'workflow_edit',      // 워크플로 편집
  'report_view',        // 리포트 조회
])
export type Permission = z.infer<typeof Permission>

/**
 * 기본 역할→권한 매핑 — **서버 기본 스킴과 UI 폴백의 단일 출처다.**
 *
 * 이전에는 서버(`scheme.service.ts`)와 UI(`use-schemes.ts`)가 각자 이 표를 들고 있었고
 * 두 표가 이미 어긋나 있었다(admin 의 `workflow_edit`). 설정 화면이 실제와 다른 값을
 * 보여주는 문제를 고치는 중에 같은 문제를 새로 만들지 않으려면 표가 하나여야 한다.
 *
 * 역할이 넓은 쪽에서 좁은 쪽으로 갈수록 권한이 줄어들지만 **포함 관계를 코드로 강제하지
 * 않는다** — 팀이 스킴을 편집해 임의 조합을 만들 수 있어야 하기 때문이다.
 */
export const DEFAULT_ROLE_PERMISSIONS: Record<ProjectRole, Permission[]> = {
  owner: [
    'project_admin',
    'project_write',
    'board_edit',
    'item_create',
    'item_edit',
    'item_delete',
    'item_transition',
    'sprint_manage',
    'release_manage',
    'automation_manage',
    'workflow_edit',
    'report_view',
  ],
  // 소유자와의 차이는 `project_admin` 하나다 — 권한 스킴·구성원 역할을 못 바꾼다.
  admin: [
    'project_write',
    'board_edit',
    'item_create',
    'item_edit',
    'item_delete',
    'item_transition',
    'sprint_manage',
    'release_manage',
    'automation_manage',
    'workflow_edit',
    'report_view',
  ],
  member: ['item_create', 'item_edit', 'item_transition', 'report_view'],
  viewer: ['report_view'],
}

/** 권한 스킴 — 프로젝트별 역할→권한 매핑. FR-25 구성원·역할 모델의 확장. */
export const PermissionScheme = z.object({
  projectId: Ulid,
  /** 역할→권한 매핑. */
  rolePermissions: z.record(ProjectRole, z.array(Permission)),
  updatedAt: IsoDateTime,
})
export type PermissionScheme = z.infer<typeof PermissionScheme>

export const UpdatePermissionScheme = z.object({
  rolePermissions: z.record(ProjectRole, z.array(Permission)),
})
export type UpdatePermissionScheme = z.infer<typeof UpdatePermissionScheme>

/**
 * 내 권한 — 화면이 "무엇을 렌더할지"를 서버 판정과 같은 근거로 정하기 위한 조회 DTO.
 *
 * UI 가 역할·스킴을 각자 해석하면 화면이 허용하는 것과 서버가 허용하는 것이 갈린다.
 * 결정은 서버가 하고 화면은 결과만 읽는다.
 */
export const ProjectPermissions = z.object({
  projectId: Ulid,
  userId: z.string().min(1),
  role: ProjectRole,
  permissions: z.array(Permission),
}).strict()
export type ProjectPermissions = z.infer<typeof ProjectPermissions>

/** 알림 이벤트 — 어떤 이벤트가 노티를 발생시키는가. */
export const NotificationEvent = z.enum([
  'item_created',       // 아이템 생성
  'item_updated',       // 아이템 수정
  'item_status_changed',// 상태 전이
  'item_assigned',      // 담당자 배정
  'item_commented',     // 코멘트
  'item_mentioned',     // 멘션
  'sprint_started',     // 스프린트 시작
  'sprint_closed',      // 스프린트 종료
  'release_created',    // 릴리스 생성
  'approval_requested', // 승인 요청
  'approval_resolved',  // 승인 처리
])
export type NotificationEvent = z.infer<typeof NotificationEvent>

/**
 * **발생원이 아직 없는 이벤트.**
 *
 * 코멘트와 멘션은 워크 그래프에 기능 자체가 없다 — 규칙을 저장할 수는 있지만 아무것도
 * 발화하지 않는다. 이 목록을 두는 이유는 관리 화면이 "설정했으니 동작한다"는 거짓
 * 신호를 주지 않게 하려는 것이다(FR-36 이 고치려던 문제가 정확히 그것이다).
 */
export const INERT_NOTIFICATION_EVENTS = [
  'item_commented',
  'item_mentioned',
] as const satisfies readonly NotificationEvent[]

export const isInertNotificationEvent = (event: NotificationEvent): boolean =>
  (INERT_NOTIFICATION_EVENTS as readonly string[]).includes(event)

/**
 * 알림 스킴 — 이벤트→수신자 매핑. FR-17 수신함 라우팅의 규칙 계층.
 *
 * 역할 수신자는 **아래로 포함**한다: `role:admin` 은 owner+admin, `role:member` 는
 * owner+admin+member 다. 문자 그대로 하나의 역할만 짚으면, 구성원이 소유자 한 명뿐인
 * 프로젝트에서 `role:admin` 규칙이 아무에게도 닿지 않는 함정이 생긴다.
 *
 * 행위자 본인은 어떤 규칙으로도 수신자가 되지 않는다 — 자기가 한 일을 자기 수신함에서
 * 다시 읽을 이유가 없다.
 */
export const NotificationRule = z.object({
  event: NotificationEvent,
  /** 수신자 — role(담당자/보고자/워처/역할) 또는 사용자 ID. */
  recipientType: z.enum(['assignee', 'reporter', 'watchers', 'role:admin', 'role:member', 'custom']),
  /** custom 수신자의 경우 사용자 ID. */
  recipientId: z.string().nullable(),
})
export type NotificationRule = z.infer<typeof NotificationRule>

export const NotificationScheme = z.object({
  projectId: Ulid,
  /** 이벤트→알림 규칙 목록. */
  rules: z.array(NotificationRule).default([]),
  updatedAt: IsoDateTime,
})
export type NotificationScheme = z.infer<typeof NotificationScheme>

/**
 * 기본 알림 규칙 — **서버 기본 스킴(`scheme.service.ts`)과 실제 발송(`notify.service.ts`)의
 * 단일 출처다.** 저장된 알림 스킴 행이 없을 때 이 규칙으로 수신자를 푼다.
 *
 * 발생원이 없는 이벤트(코멘트·멘션)는 넣지 않는다 — 저장은 되는데 안 울리는 규칙을 기본으로
 * 깔면 관리 화면이 거짓 신호를 준다(`INERT_NOTIFICATION_EVENTS` 참조). 승인 요청은 알림
 * 스킴이 아니라 승인 이벤트 구독이 직접 발송하므로 여기에 두지 않는다.
 */
export const DEFAULT_NOTIFICATION_RULES: NotificationRule[] = [
  { event: 'item_assigned', recipientType: 'assignee', recipientId: null },
  { event: 'item_status_changed', recipientType: 'watchers', recipientId: null },
  { event: 'item_updated', recipientType: 'watchers', recipientId: null },
  { event: 'sprint_started', recipientType: 'role:member', recipientId: null },
  { event: 'sprint_closed', recipientType: 'role:member', recipientId: null },
  { event: 'release_created', recipientType: 'role:member', recipientId: null },
]

export const UpdateNotificationScheme = z.object({
  rules: z.array(NotificationRule),
})
export type UpdateNotificationScheme = z.infer<typeof UpdateNotificationScheme>

/* ══════════════════════════════════════════════════════════════════════
 * FR-38: 세션↔워크 아이템 매핑 (Epic 15)
 * ══════════════════════════════════════════════════════════════════════ */

/**
 * 세션 매핑 — 어느 세션이 어느 스토리를 작업했는지의 귀속 메타데이터.
 *
 * **세션 대화 내용은 담지 않는다**(§8 프라이버시). Claude Desktop 등 MCP 클라이언트가
 * 스토리 컨텍스트로 세션을 시작한 사실과 그 출처(client)·식별자(sessionKey)만 남는다.
 */
export const SessionMapping = z.object({
  id: Ulid,
  projectId: Ulid,
  workItemId: Ulid,
  userId: z.string().min(1),
  /** 클라이언트 라벨 — 사람이 읽는 세션 출처(예: "Claude Desktop"). */
  client: z.string().min(1).max(80),
  /** 세션 식별자 — 귀속용 메타. 대화 내용이 아니다. */
  sessionKey: z.string().min(1).max(120),
  note: z.string().max(500).default(''),
  createdAt: IsoDateTime,
})
export type SessionMapping = z.infer<typeof SessionMapping>

/** 세션 매핑 시작 (FR-38) — MCP `map_session` 도구와 REST 가 공유하는 입력. */
export const MapSession = z.object({
  workItemId: Ulid,
  client: z.string().min(1).max(80),
  /** 생략하면 서버가 생성한다 — 클라이언트가 세션 키를 주지 않을 수 있다. */
  sessionKey: z.string().min(1).max(120).optional(),
  note: z.string().max(500).optional(),
}).strict()
export type MapSession = z.infer<typeof MapSession>
