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
