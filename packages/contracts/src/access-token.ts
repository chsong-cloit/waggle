import { z } from 'zod'

/**
 * 개인 접근 토큰 — **바깥 도구가 이 사람 이름으로 Waggle 에 붙는 열쇠.**
 *
 * Claude Code · Cursor 같은 도구가 MCP 로 팀 문서를 읽고 쓸 때 쓴다(`/api/mcp`).
 * 로그인 세션 토큰을 그대로 쓰게 하지 않는 이유: 세션은 브라우저가 들고 있다가 사라지는
 * 것이고, 바깥 도구 설정 파일에 들어가는 열쇠는 **오래 살고, 이름이 있고, 권한이 좁고,
 * 하나만 끊을 수 있어야** 한다.
 *
 * 원문은 만들 때 한 번만 내려간다. 서버에는 해시만 남는다.
 */
export const AccessTokenScope = z.enum(['read', 'write'])
export type AccessTokenScope = z.infer<typeof AccessTokenScope>

/** `POST /api/me/access-tokens` */
export const AccessTokenInput = z.object({
  /** 어디에 쓰는 토큰인지 — 「회사 노트북 Claude Code」. 끊을 때 이걸 보고 고른다. */
  name: z.string().trim().min(1).max(60),
  scope: AccessTokenScope,
}).strict()
export type AccessTokenInput = z.infer<typeof AccessTokenInput>

/** 목록 한 줄 — 원문은 없다. */
export const AccessTokenView = z.object({
  id: z.string(),
  name: z.string(),
  scope: AccessTokenScope,
  /** 어느 토큰인지 알아보는 앞 몇 글자. 이것만으로는 쓸 수 없다. */
  prefix: z.string(),
  createdAt: z.string(),
  lastUsedAt: z.string().nullable(),
}).strict()
export type AccessTokenView = z.infer<typeof AccessTokenView>

/** 만든 직후 **한 번만** — 원문 토큰이 실린다. */
export const AccessTokenCreated = AccessTokenView.extend({ token: z.string() }).strict()
export type AccessTokenCreated = z.infer<typeof AccessTokenCreated>
