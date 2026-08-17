import { z } from 'zod'

/** PK는 ULID다(아키텍처 컨벤션). 26자 Crockford base32. */
export const Ulid = z.string().regex(/^[0-9A-HJKMNP-TV-Z]{26}$/, 'ULID가 아닙니다')
export type Ulid = z.infer<typeof Ulid>

/** 시각은 ISO-8601 UTC로 저장하고 표시 기본 TZ는 `Asia/Seoul` 이다. */
export const IsoDateTime = z.string().datetime({ offset: true })

/** v1 사람 역할은 2단이다(AD-12). */
export const Role = z.enum(['admin', 'member'])
export type Role = z.infer<typeof Role>

export const Principal = z.object({
  id: z.string().min(1),
  username: z.string().min(1),
  name: z.string().min(1),
  email: z.string().email().optional(),
  role: Role,
})
export type Principal = z.infer<typeof Principal>

/**
 * 에러 응답은 RFC 9457 `application/problem+json` 이다.
 * 내부 예외를 그대로 흘리지 않는다 — 5xx 는 일반 문구로 덮는다.
 */
export const Problem = z.object({
  type: z.string().default('about:blank'),
  title: z.string(),
  status: z.number().int(),
  detail: z.string().optional(),
  instance: z.string().optional(),
})
export type Problem = z.infer<typeof Problem>

/** 목록 API 는 커서 기반 페이지네이션을 쓴다 — 오프셋 금지. */
export const PageQuery = z.object({
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
})
export type PageQuery = z.infer<typeof PageQuery>

export const page = <T extends z.ZodTypeAny>(item: T) =>
  z.object({ items: z.array(item), nextCursor: z.string().nullable() })

/**
 * 출처 3형(AD-14). 근거를 요구하는 산출물은 이 필드를 **스키마 레벨 필수**로 선언한다 —
 * "근거 없는 AI 산출물 금지"를 프롬프트가 아니라 스키마가 강제한다.
 */
export const Provenance = z.object({
  kind: z.enum(['doc_anchor', 'work_item', 'code_path']),
  ref: z.string().min(1),
})
export type Provenance = z.infer<typeof Provenance>
