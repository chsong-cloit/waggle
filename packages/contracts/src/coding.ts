import { z } from 'zod'
import { IsoDateTime, Ulid } from './common.js'

/**
 * 코딩 에이전트 세션 (FR-26).
 *
 * Claude Code / Codex 형 세션을 Waggle 이 직접 제공한다. 외부 LLM API 를 쓸 수 없는
 * 환경에서는 MCP(FR-3)로 붙일 클라이언트 자체가 없으므로, 이것이 개발자에게 AI 를
 * 전달하는 실제 경로다.
 */

export const CodingSessionState = z.enum(['open', 'closed'])
export type CodingSessionState = z.infer<typeof CodingSessionState>

export const CodingTurnRole = z.enum(['user', 'assistant', 'tool'])
export type CodingTurnRole = z.infer<typeof CodingTurnRole>

/**
 * 도구 어휘.
 *
 * 읽기(`read_file`·`list_files`·`search_code`)는 승인 없이 돈다 — 사람이 매 파일 열람을
 * 승인해야 하면 세션이 성립하지 않는다. **쓰기와 실행만** 게이트를 지난다.
 */
export const CodingTool = z.enum([
  'list_files',
  'read_file',
  'search_code',
  'edit_file',
  'run_command',
])
export type CodingTool = z.infer<typeof CodingTool>

/** 승인이 필요한 도구 — 파일을 바꾸거나 명령을 돌리는 것들. */
export const GATED_CODING_TOOLS = ['edit_file', 'run_command'] as const satisfies readonly CodingTool[]

export const isGatedTool = (tool: string): boolean =>
  (GATED_CODING_TOOLS as readonly string[]).includes(tool)

export const CodingTurnState = z.enum(['done', 'awaiting_approval', 'rejected', 'failed'])
export type CodingTurnState = z.infer<typeof CodingTurnState>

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
})
export type CodingTurn = z.infer<typeof CodingTurn>

export const CodingSession = z.object({
  id: Ulid,
  projectId: Ulid,
  workItemId: Ulid.nullable(),
  ownerId: z.string(),
  ownerName: z.string(),
  title: z.string(),
  state: CodingSessionState,
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
  closedAt: IsoDateTime.nullable(),
})
export type CodingSession = z.infer<typeof CodingSession>

export const StartCodingSession = z.object({
  projectId: Ulid,
  /** 작업에서 시작하면 그 작업의 참고 자료가 세션에 로드된다(FR-4 → FR-26). */
  workItemId: Ulid.optional(),
  title: z.string().min(1).max(200).default('코딩 세션'),
})
export type StartCodingSession = z.infer<typeof StartCodingSession>

export const SendCodingMessage = z.object({
  content: z.string().min(1).max(8000),
})
export type SendCodingMessage = z.infer<typeof SendCodingMessage>

export const WorkspaceEntry = z.object({
  path: z.string(),
  kind: z.enum(['file', 'dir']),
  bytes: z.number().int().nonnegative().optional(),
})
export type WorkspaceEntry = z.infer<typeof WorkspaceEntry>
