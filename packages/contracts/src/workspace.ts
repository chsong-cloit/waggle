import { z } from 'zod'
import { IsoDateTime, Provenance, Ulid } from './common.js'

/* ── 채팅 (FR-18) ─────────────────────────────────────── */

export const ChatRole = z.enum(['user', 'assistant', 'system'])
export type ChatRole = z.infer<typeof ChatRole>

export const ChatMessage = z.object({
  id: Ulid,
  sessionId: Ulid,
  role: ChatRole,
  content: z.string(),
  /** 이 답이 AI 저하 상태에서 만들어졌는가 — 사후에도 구분 가능해야 한다(NFR-4). */
  degraded: z.boolean(),
  provenance: z.array(Provenance).default([]),
  createdAt: IsoDateTime,
})
export type ChatMessage = z.infer<typeof ChatMessage>

export const ChatSession = z.object({
  id: Ulid,
  projectId: Ulid,
  ownerId: z.string(),
  ownerName: z.string(),
  title: z.string(),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
  archivedAt: IsoDateTime.nullable(),
})
export type ChatSession = z.infer<typeof ChatSession>

export const CreateChatSession = z.object({
  projectId: Ulid,
  title: z.string().min(1).max(200).default('새 대화'),
})
export type CreateChatSession = z.infer<typeof CreateChatSession>

export const PostChatMessage = z.object({
  content: z.string().min(1).max(8000),
})
export type PostChatMessage = z.infer<typeof PostChatMessage>

/** 세션에 팀 문서를 첨부한다. 승인된 팀 문서만 — 권한 범위 밖 문서는 거부된다(FR-18). */
export const AttachChatDoc = z.object({
  docId: Ulid,
})
export type AttachChatDoc = z.infer<typeof AttachChatDoc>

/* ── 코드인터프리터 (FR-19, AD-13) ─────────────────────── */

/**
 * 실행 상태.
 *
 * `planned` 와 `approved` 를 나누는 것이 이 기능의 핵심이다 — 계획이 존재한다는 것과
 * 실행이 허가됐다는 것은 다르고, 그 경계가 흐려지면 "승인 전 미실행"이 무너진다.
 */
export const CodeExecutionState = z.enum([
  'planned',
  'approved',
  'running',
  'succeeded',
  'failed',
  'discarded',
])
export type CodeExecutionState = z.infer<typeof CodeExecutionState>

export const CodeArtifact = z.object({
  name: z.string(),
  kind: z.enum(['table', 'chart', 'file']),
  bytes: z.number().int().nonnegative(),
  /** 표는 CSV, 차트는 PNG(base64 data URI). 미리보기용 소량만 인라인한다. */
  preview: z.string().nullable(),
})
export type CodeArtifact = z.infer<typeof CodeArtifact>

export const CodeExecution = z.object({
  id: Ulid,
  sessionId: Ulid,
  projectId: Ulid,
  requestedBy: z.string(),
  plan: z.string(),
  code: z.string(),
  state: CodeExecutionState,
  approvalRequestId: Ulid.nullable(),
  stdout: z.string(),
  stderr: z.string(),
  exitCode: z.number().int().nullable(),
  artifacts: z.array(CodeArtifact).default([]),
  durationMs: z.number().int().nullable(),
  error: z.string().nullable(),
  createdAt: IsoDateTime,
  startedAt: IsoDateTime.nullable(),
  finishedAt: IsoDateTime.nullable(),
})
export type CodeExecution = z.infer<typeof CodeExecution>

/**
 * 실행 **계획 요청**. 이 호출은 코드를 만들 뿐 실행하지 않는다 —
 * 실행은 승인 처리(`POST /api/approvals/:id`) 하나를 통해서만 도달한다(AD-13).
 */
export const RequestCodeExecution = z.object({
  /** 자연어 요청. 코드를 직접 붙여도 되지만 계획은 항상 사람이 읽고 승인한다. */
  request: z.string().min(2).max(4000),
})
export type RequestCodeExecution = z.infer<typeof RequestCodeExecution>

/** 샌드박스 정책 — 화면이 승인 전에 그대로 보여준다. 값은 서버가 정한다. */
export const SandboxPolicy = z.object({
  networkBlocked: z.literal(true),
  cpuSeconds: z.number().int().positive(),
  memoryMb: z.number().int().positive(),
  wallSeconds: z.number().int().positive(),
  workdirIsolated: z.literal(true),
})
export type SandboxPolicy = z.infer<typeof SandboxPolicy>
