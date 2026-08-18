import { z } from 'zod'
import { IsoDateTime, Provenance, Ulid } from './common.js'

/* ── 채팅 (FR-18) ─────────────────────────────────────── */

/**
 * 대화의 소속 축.
 *
 * - `team` — 프로젝트에 묶인다. 승인된 팀 문서를 컨텍스트로 붙일 수 있고, 에픽으로
 *   범위를 좁히면 그 에픽의 문서·이슈가 근거가 된다.
 * - `personal` — **프로젝트 밖의 개인 대화**다. 팀 문서는 자동으로 붙지 않고 본인
 *   개인 문서만 골라 붙일 수 있다. 대화 본문은 본인만 열람한다.
 *
 * 두 경우 모두 호출은 사내 vLLM 단일 포트를 지난다(NFR-1) — 개인 대화라고 외부
 * 모델로 나가는 경로는 없다. 실행 사실은 감사에 남고 대화 본문은 남기지 않는다(AD-7).
 */
export const ChatScope = z.enum(['team', 'personal'])
export type ChatScope = z.infer<typeof ChatScope>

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
  scope: ChatScope,
  /** `personal` 대화는 프로젝트에 속하지 않는다. */
  projectId: Ulid.nullable(),
  /** 팀 대화의 에픽 범위. null 이면 프로젝트 전체. 개인 대화는 항상 null 이다. */
  epicId: Ulid.nullable(),
  ownerId: z.string(),
  ownerName: z.string(),
  title: z.string(),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
  archivedAt: IsoDateTime.nullable(),
})
export type ChatSession = z.infer<typeof ChatSession>

export const CreateChatSession = z
  .object({
    scope: ChatScope.default('team'),
    /** `team` 이면 필수, `personal` 이면 생략한다. */
    projectId: Ulid.optional(),
    epicId: Ulid.optional(),
    title: z.string().min(1).max(200).default('새 대화'),
  })
  .refine((v) => (v.scope === 'team' ? !!v.projectId : !v.projectId), {
    message: '팀 대화는 projectId 가 필요하고, 개인 대화는 projectId 를 가질 수 없습니다',
    path: ['projectId'],
  })
  .refine((v) => v.scope === 'team' || !v.epicId, {
    message: '개인 대화는 에픽에 묶이지 않습니다',
    path: ['epicId'],
  })
export type CreateChatSession = z.infer<typeof CreateChatSession>

export const PostChatMessage = z.object({
  content: z.string().min(1).max(8000),
})
export type PostChatMessage = z.infer<typeof PostChatMessage>

/**
 * 세션에 문서를 첨부한다.
 *
 * `team` 대화는 **승인된 팀 문서만** 붙는다(FR-18) — 미승인 초안이 대화 로그를 통해
 * 새면 승인 게이트가 무의미해진다. `personal` 대화는 **본인 소유 개인 문서**를 붙일 수
 * 있다. 어느 쪽이든 권한 범위 밖 문서는 거부된다.
 */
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
