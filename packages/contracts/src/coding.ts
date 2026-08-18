import { z } from 'zod'
import { IsoDateTime, Ulid } from './common.js'

/**
 * 코딩 에이전트 세션 (FR-26).
 *
 * Claude Code / Codex 형 세션을 사내 vLLM 위에서 직접 제공한다.
 * 외부 LLM API 경로가 없는 환경(NFR-1)에서 개발자에게 AI를 전달하는 유일한 경로다.
 *
 * 설계 기반:
 * - Hermes Agent: 프로젝트 영구 설정, smart approvals, AGENTS.md 자동 로딩, 세션 resume
 * - claude-code-im: exit_plan_mode 도구, 컨텍스트 3단계(토큰 기준), 중간 스티어링, progress.md 이어가기
 */

/* ═══ 세션 상태 ════════════════════════════════════════════ */
export const CodingSessionState = z.enum(['open', 'closed'])
export type CodingSessionState = z.infer<typeof CodingSessionState>

/* ═══ 턴 역할 ══════════════════════════════════════════════ */
export const CodingTurnRole = z.enum(['user', 'assistant', 'tool', 'system'])
export type CodingTurnRole = z.infer<typeof CodingTurnRole>

/* ═══ 도구 ═════════════════════════════════════════════════ */
/**
 * 도구 어휘.
 *
 * 읽기 도구는 승인 없이 즉시 실행 — 매 파일 열람마다 승인을 요구하면 세션이 성립하지 않는다.
 * 쓰기·실행 도구만 게이트를 지난다.
 * exit_plan_mode는 autoApproved와 무관하게 항상 사용자 확인 (claude-code-im 기준).
 */
export const CodingTool = z.enum([
  'list_files',
  'read_file',
  'search_code',
  'edit_file',
  'run_command',
  'git_status',
  'git_diff',
  'git_log',
  'exit_plan_mode',
])
export type CodingTool = z.infer<typeof CodingTool>

/** 승인이 필요한 도구 — 파일을 바꾸거나 명령을 돌리는 것들. */
export const GATED_CODING_TOOLS = ['edit_file', 'run_command'] as const satisfies readonly CodingTool[]

export const isGatedTool = (tool: string): boolean =>
  (GATED_CODING_TOOLS as readonly string[]).includes(tool)

/** 플랜 모드에서 허용되는 읽기 전용 도구 (claude-code-im PLAN_ALLOWED 기준). */
export const PLAN_ALLOWED_TOOLS = new Set([
  'list_files',
  'read_file',
  'search_code',
  'git_status',
  'git_diff',
  'git_log',
  'exit_plan_mode',
])

/* ═══ 턴 상태 ══════════════════════════════════════════════ */
export const CodingTurnState = z.enum([
  'done',
  'awaiting_approval',
  'plan_pending',
  'rejected',
  'failed',
])
export type CodingTurnState = z.infer<typeof CodingTurnState>

/* ═══ 턴 ══════════════════════════════════════════════════ */
export const CodingTurn = z.object({
  id: Ulid,
  sessionId: Ulid,
  role: CodingTurnRole,
  content: z.string(),
  toolName: z.string().nullable(),
  toolInput: z.record(z.string(), z.unknown()).default({}),
  toolResult: z.unknown().nullable(),
  /** 파일 편집 전 내용 — 승인 화면이 무엇이 바뀌는지 보여줘야 한다. */
  toolBefore: z.string().nullable(),
  approvalRequestId: Ulid.nullable(),
  state: CodingTurnState,
  degraded: z.boolean(),
  createdAt: IsoDateTime,
}).strict()
export type CodingTurn = z.infer<typeof CodingTurn>

/* ═══ 세션 ════════════════════════════════════════════════ */
export const CodingSession = z.object({
  id: Ulid,
  projectId: Ulid,
  /**
   * 에픽 스코프 — 이 에픽의 팀 문서와 하위 이슈가 세션 컨텍스트로 로드된다(FR-26).
   * `workItemId` 로 시작하면 그 아이템의 에픽이 자동으로 채워진다.
   */
  epicId: Ulid.nullable(),
  workItemId: Ulid.nullable(),
  ownerId: z.string(),
  ownerName: z.string(),
  title: z.string(),
  state: CodingSessionState,
  /** 세션 단위 자동 승인 — 프로젝트 설정에서 복사. */
  autoApproved: z.boolean(),
  /** 플랜 모드 — 런타임 토글. AI가 exit_plan_mode 도구로 계획 제시 → 사용자 승인 → 해제. */
  planMode: z.boolean(),
  /** 로컬 프로젝트 디렉토리 경로 — 프로젝트 설정에서 복사. */
  localWorkdir: z.string().nullable(),
  /** 로컬 브로커 URL — 프로젝트 설정에서 복사. */
  brokerUrl: z.string().nullable(),
  /** 워크트리 브랜치명 — enter_worktree 시 설정, exit_worktree 시 null. */
  worktreeBranch: z.string().nullable(),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
  closedAt: IsoDateTime.nullable(),
}).strict()
export type CodingSession = z.infer<typeof CodingSession>

/* ═══ 세션 시작 ════════════════════════════════════════════ */
/**
 * 세션 시작 — projectId만 필수.
 * 나머지 설정(자율 코딩, temperature, 로컬 경로 등)은 프로젝트 설정에서 자동 적용.
 * 세션 시작 시 체크박스·입력폼 없음 — "새 세션" 버튼 하나.
 */
export const StartCodingSession = z.object({
  projectId: Ulid,
  /**
   * 에픽에서 시작하면 그 에픽의 팀 문서와 하위 이슈 전체가 CONTEXT.md 로 로드된다.
   * `workItemId` 를 함께 주면 그 아이템의 에픽으로 덮어쓴다 — 아이템이 곧 범위를 정한다.
   */
  epicId: Ulid.optional(),
  /** 작업에서 시작하면 그 작업의 참고 자료가 CONTEXT.md로 로드된다 (FR-4 → FR-26). */
  workItemId: Ulid.optional(),
  title: z.string().min(1).max(200).default('코딩 세션'),
}).strict()
export type StartCodingSession = z.infer<typeof StartCodingSession>

/* ═══ 세션 런타임 업데이트 ══════════════════════════════════ */
/**
 * 세션 런타임 업데이트 — 플랜 모드를 중간에 켜고 끈다.
 * 프로젝트 설정(temperature, autoApproved 등)은 ⚙에서 영구 저장되므로
 * 세션 런타임에서는 플랜 모드 토글만 허용한다.
 */
export const UpdateCodingSession = z.object({
  planMode: z.boolean().optional(),
}).strict()
export type UpdateCodingSession = z.infer<typeof UpdateCodingSession>

/* ═══ 메시지 전송 ══════════════════════════════════════════ */
export const SendCodingMessage = z.object({
  content: z.string().min(1).max(8000),
}).strict()
export type SendCodingMessage = z.infer<typeof SendCodingMessage>

/* ═══ 워크트리 ═════════════════════════════════════════════ */
export const EnterWorktree = z.object({
  /** 워크트리 브랜치명 — agent/<name> 형식. */
  branch: z.string().min(1).max(100),
}).strict()
export type EnterWorktree = z.infer<typeof EnterWorktree>

export const ExitWorktree = z.object({
  /** apply(패치 적용), discard(폐기), keep(보존). */
  action: z.enum(['apply', 'discard', 'keep']),
}).strict()
export type ExitWorktree = z.infer<typeof ExitWorktree>

/* ═══ 작업공간 ═════════════════════════════════════════════ */
export const WorkspaceEntry = z.object({
  path: z.string(),
  kind: z.enum(['file', 'dir']),
  bytes: z.number().int().nonnegative().optional(),
}).strict()
export type WorkspaceEntry = z.infer<typeof WorkspaceEntry>

/* ═══ progress.md ══════════════════════════════════════════ */
export const ProgressFile = z.object({
  /** progress.md 파일 경로 (프로젝트 루트 기준). */
  path: z.string().default('progress.md'),
  /** 파일 내용. */
  content: z.string(),
  /** 이전 세션에서 이어갈 수 있으면 true. */
  hasProgress: z.boolean(),
}).strict()
export type ProgressFile = z.infer<typeof ProgressFile>
