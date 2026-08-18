import { z } from 'zod'
import { IsoDateTime, Ulid } from './common.js'

/**
 * 프로젝트 — 워크 그래프의 최상위 단위이자 **접근 권한·노티 구독의 스코프**(FR-25).
 *
 * 소유 모듈은 `work-graph` 다(결정 D-1). `context-hub`·`calendar`·`notify` 는 `projectId` 를
 * ULID soft reference 로 들고 존재 검증은 work-graph 의 query port 로 한다 —
 * 모듈 경계를 넘는 FK 제약은 금지다(컨벤션).
 */
export const Project = z.object({
  id: Ulid,
  /** 표시용 짧은 키. 워크 아이템 표시 ID `WGL-<n>` 의 접두다. */
  key: z.string().regex(/^[A-Z][A-Z0-9]{1,9}$/, '대문자 2~10자 키여야 합니다'),
  name: z.string().min(1).max(120),
  description: z.string().max(2000).default(''),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
})
export type Project = z.infer<typeof Project>

export const ProjectMember = z.object({
  projectId: Ulid,
  userId: z.string().min(1),
  username: z.string().min(1),
  name: z.string().min(1),
  joinedAt: IsoDateTime,
})
export type ProjectMember = z.infer<typeof ProjectMember>

export const CreateProject = Project.pick({ key: true, name: true }).extend({
  description: z.string().max(2000).optional(),
})
export type CreateProject = z.infer<typeof CreateProject>

export const ProjectWithMembers = Project.extend({
  members: z.array(ProjectMember),
})
export type ProjectWithMembers = z.infer<typeof ProjectWithMembers>

/** 구성원 추가 입력. 실제 사용자 정보는 인가 서버가 소유하므로 여기서는 참조값만 받는다. */
export const AddProjectMember = z.object({
  userId: z.string().min(1),
  username: z.string().min(1),
  name: z.string().min(1),
})
export type AddProjectMember = z.infer<typeof AddProjectMember>

/**
 * 프로젝트 단위 코딩 설정 (AD-21).
 *
 * 세션이 아니라 **프로젝트에 영구적으로 물린다** — 세션 시작 시 자동으로 읽어 적용한다.
 * Hermes Agent 의 프로젝트별 설정, Claude Desktop 의 workdir 기억과 같은 패턴이다.
 */
export const ProjectCodingConfig = z.object({
  projectId: Ulid,
  /** 로컬 프로젝트 디렉토리 경로 — 데스크톱 브로커가 이 경로의 파일을 직접 읽고 쓴다. */
  localWorkdir: z.string().nullable(),
  /** 로컬 브로커 URL — 데스크톱 브로커가 루프백에서 돌고 있으면 그 주소. */
  brokerUrl: z.string().nullable(),
  /** 로컬 브로커 인증 키. */
  brokerApiKey: z.string().nullable(),
  /** 세션 단위 자동 승인 — AI 자율 편집·실행 허용. */
  autoApproved: z.boolean(),
  /** 승인 모드 — Hermes 기준 smart(보조 LLM 평가) / manual(모두 승인) / off(모두 자동). */
  approvalMode: z.enum(['smart', 'manual', 'off']).default('smart'),
  /** 자동 승인 명령 목록 — 승인한 명령은 이후 자동 허용 (Hermes command_allowlist). */
  commandAllowlist: z.array(z.string()).default([]),
  /** 모델 temperature — 프로젝트별 조정. */
  temperature: z.number().nullable(),
  /** 모델 max_tokens — 프로젝트별 조정. */
  maxTokens: z.number().int().nullable(),
  /** 모델 top_p — 프로젝트별 조정. */
  topP: z.number().nullable(),
  /** 모델 top_k — 프로젝트별 조정 (vLLM 지원). */
  topK: z.number().int().nullable(),
  /** 반복 패널티 (vLLM 지원). */
  repetitionPenalty: z.number().nullable(),
  /** 모델 effort — 추론 강도 (low/medium/high). vLLM reasoning_effort로 전달. */
  effort: z.enum(['low', 'medium', 'high']).default('medium'),
  /** 세션 시작 시 자동 컨텍스트 수집 — git status, 트리, AGENTS.md. */
  autoContext: z.boolean(),
  /** 시스템 프롬프트 추가 지시 — 프로젝트 특화 지침. */
  systemPrompt: z.string(),
  /** 외부 MCP 서버 목록. */
  mcpServers: z.array(z.object({
    url: z.string().url(),
    name: z.string().min(1).max(64),
    apiKey: z.string().optional(),
  }).strict()).default([]),
  updatedAt: IsoDateTime,
}).strict()
export type ProjectCodingConfig = z.infer<typeof ProjectCodingConfig>

export const UpdateProjectCodingConfig = z.object({
  localWorkdir: z.string().max(1024).nullable().optional(),
  brokerUrl: z.string().max(256).nullable().optional(),
  brokerApiKey: z.string().max(256).nullable().optional(),
  autoApproved: z.boolean().optional(),
  approvalMode: z.enum(['smart', 'manual', 'off']).optional(),
  commandAllowlist: z.array(z.string()).optional(),
  temperature: z.number().min(0).max(2).nullable().optional(),
  maxTokens: z.number().int().min(1).max(128000).nullable().optional(),
  topP: z.number().min(0).max(1).nullable().optional(),
  topK: z.number().int().min(1).nullable().optional(),
  repetitionPenalty: z.number().min(0).max(2).nullable().optional(),
  effort: z.enum(['low', 'medium', 'high']).optional(),
  autoContext: z.boolean().optional(),
  systemPrompt: z.string().max(4000).optional(),
  mcpServers: z.array(z.object({
    url: z.string().url(),
    name: z.string().min(1).max(64),
    apiKey: z.string().optional(),
  }).strict()).optional(),
}).strict()
export type UpdateProjectCodingConfig = z.infer<typeof UpdateProjectCodingConfig>
