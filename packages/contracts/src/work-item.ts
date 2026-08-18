import { z } from 'zod'
import { IsoDateTime, Provenance, Ulid } from './common.js'

/** 에픽 ⊃ 스토리 ⊃ 태스크의 3계층(PRD §3 용어집). */
export const WorkItemKind = z.enum(['epic', 'story', 'task'])
export type WorkItemKind = z.infer<typeof WorkItemKind>

/** 칸반 컬럼과 1:1. 시안의 백로그·진행 중·리뷰·완료가 그대로 온다. */
export const WorkItemStatus = z.enum(['backlog', 'in_progress', 'review', 'done'])
export type WorkItemStatus = z.infer<typeof WorkItemStatus>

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
  labels: z.array(z.string()),
  parentId: Ulid.nullable(),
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
  startsOn: z.string().optional(),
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
  applicableKinds: z.array(WorkItemKind).default(['epic', 'story', 'task']),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
})
export type CustomFieldDef = z.infer<typeof CustomFieldDef>

export const CreateCustomField = z.object({
  projectId: Ulid,
  name: z.string().min(1).max(80),
  type: CustomFieldType,
  options: z.array(z.string()).default([]),
  applicableKinds: z.array(WorkItemKind).default(['epic', 'story', 'task']),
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
  'points', 'createdAt', 'updatedAt', 'parentId',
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
  /** 허용된 전이 규칙 목록. 빈 배열이면 모든 전이 허용(기본). */
  transitions: z.array(TransitionRule),
  updatedAt: IsoDateTime,
})
export type WorkflowConfig = z.infer<typeof WorkflowConfig>

export const UpdateWorkflowConfig = z.object({
  transitions: z.array(TransitionRule),
})
export type UpdateWorkflowConfig = z.infer<typeof UpdateWorkflowConfig>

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
  backlog: z.number(),
  inProgress: z.number(),
  review: z.number(),
  done: z.number(),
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

/** 권한 스킴 — 프로젝트별 역할→권한 매핑. FR-25 구성원·역할 모델의 확장. */
export const PermissionScheme = z.object({
  projectId: Ulid,
  /** 역할→권한 매핑. */
  rolePermissions: z.record(z.enum(['owner', 'admin', 'member', 'viewer']), z.array(Permission)),
  updatedAt: IsoDateTime,
})
export type PermissionScheme = z.infer<typeof PermissionScheme>

export const UpdatePermissionScheme = z.object({
  rolePermissions: z.record(z.enum(['owner', 'admin', 'member', 'viewer']), z.array(Permission)),
})
export type UpdatePermissionScheme = z.infer<typeof UpdatePermissionScheme>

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

/** 알림 스킴 — 이벤트→수신자 매핑. FR-17 수신함 라우팅의 규칙 계층. */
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

export const UpdateNotificationScheme = z.object({
  rules: z.array(NotificationRule),
})
export type UpdateNotificationScheme = z.infer<typeof UpdateNotificationScheme>
