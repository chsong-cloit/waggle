import { z } from 'zod'

/**
 * v2 공통 계약 — `docs-v2/03-architecture/API-MAP.md` §0 의 코드화.
 *
 * v1 과 한 패키지 안에 공존한다. v2 는 `@waggle/contracts/v2` 서브패스로 가져간다.
 */

/** PK 는 ULID. 26자 Crockford base32. */
export const Ulid = z.string().regex(/^[0-9A-HJKMNP-TV-Z]{26}$/, 'ULID가 아닙니다')
export type Ulid = z.infer<typeof Ulid>

/** 시각은 ISO-8601 UTC 저장, 표시 TZ 는 `Asia/Seoul`. */
export const IsoDateTime = z.string().datetime({ offset: true })
/** 날짜만 다루는 필드(시작·종료 예정일 등)는 `YYYY-MM-DD`. */
export const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'YYYY-MM-DD 형식이 아닙니다')

/**
 * 역할 3종 — 서버 구축 시점에 발급되어 온다.
 * 앱에 계정·역할을 만드는 화면이 없다(R-2~R-6 폐기).
 */
export const Role = z.enum(['admin', 'lead', 'member'])
export type Role = z.infer<typeof Role>

export const User = z
  .object({
    id: Ulid,
    loginId: z.string().min(1),
    name: z.string().min(1),
    email: z.string().email().optional(),
    role: Role,
    active: z.boolean(),
  })
  .strict()
export type User = z.infer<typeof User>

/**
 * 오류 코드 — **화면 문구와 1:1**이다.
 * 클라이언트는 `code` 로 분기하고 `message` 를 화면에 그대로 쓴다.
 * 새 코드를 추가하면 문구도 같이 정한다 — 코드만 늘리지 않는다.
 */
export const ErrorCode = z.enum([
  'unreachable',          // 서버에 연결할 수 없습니다. 잠시 후 다시 시도하세요.
  'invalid_credentials',  // 아이디 또는 비밀번호가 올바르지 않습니다.
  'account_disabled',     // 이 계정은 사용할 수 없습니다. 관리자에게 문의하세요.
  'session_expired',      // 세션이 만료되어 다시 로그인해야 합니다.
  'forbidden',            // 이 화면은 <역할> 이상만 볼 수 있습니다.
  'conflict',             // 다른 사람이 먼저 수정했습니다. 최신 내용을 불러옵니다.
  'transition_denied',    // (검증 항목 목록을 detail 로)
  'no_grounds',           // 근거 없음
  'ai_unavailable',       // AI가 연결되지 않았습니다. 관리자에게 문의하세요.
  'llm_key_missing',      // 내 AI 키가 없습니다 — 내 설정에서 등록하세요.
  'out_of_scope',         // 승인 범위 밖입니다 — <경로>
  'audit_failed',         // 기록에 실패해 실행을 중단했습니다.
  'deferred',             // 보내지 못했습니다 — 연결되면 다시 보냅니다. (클라이언트 전용)
  'target_gone',          // 대상이 사라졌습니다.
  'validation_failed',    // 입력을 확인해 주세요.
  'tool_failed',          // MCP 도구가 실패했습니다 — 사유는 detail 로.
  'already_settled',      // 이미 처리된 요청입니다. (남이 먼저 승인·반려했다 — 줄은 서버가 닫았다)
])
export type ErrorCode = z.infer<typeof ErrorCode>

/** 화면 문구의 단일 출처. 서버가 `message` 를 채워 내려보낸다. */
export const ERROR_MESSAGE: Readonly<Record<ErrorCode, string>> = Object.freeze({
  unreachable: '서버에 연결할 수 없습니다. 잠시 후 다시 시도하세요.',
  invalid_credentials: '아이디 또는 비밀번호가 올바르지 않습니다.',
  account_disabled: '이 계정은 사용할 수 없습니다. 관리자에게 문의하세요.',
  session_expired: '세션이 만료되어 다시 로그인해야 합니다.',
  forbidden: '이 화면을 볼 권한이 없습니다.',
  conflict: '다른 사람이 먼저 수정했습니다. 최신 내용을 불러옵니다.',
  transition_denied: '옮길 수 없습니다.',
  no_grounds: '근거 없음',
  ai_unavailable: 'AI가 연결되지 않았습니다. 관리자에게 문의하세요.',
  llm_key_missing: '내 AI 키가 없습니다. 내 설정에서 등록해 주세요.',
  out_of_scope: '승인 범위 밖입니다.',
  audit_failed: '기록에 실패해 실행을 중단했습니다.',
  deferred: '보내지 못했습니다 — 연결되면 다시 보냅니다.',
  target_gone: '대상이 사라졌습니다.',
  validation_failed: '입력을 확인해 주세요.',
  tool_failed: 'MCP 도구가 답하지 못했습니다.',
  already_settled: '이미 처리된 요청입니다.',
})

export const ApiError = z
  .object({
    code: ErrorCode,
    /** 화면에 그대로 쓴다. 서버가 `ERROR_MESSAGE` 로 채운다. */
    message: z.string(),
    /** 코드별 부가 정보. `transition_denied` 는 실패한 검증 목록이 온다. */
    detail: z.unknown().optional(),
  })
  .strict()
export type ApiError = z.infer<typeof ApiError>

/** 목록은 커서 페이지네이션. 오프셋을 쓰지 않는다. */
export const PageQuery = z
  .object({ cursor: z.string().optional(), limit: z.coerce.number().int().min(1).max(200).default(50) })
  .strict()
export type PageQuery = z.infer<typeof PageQuery>

export const page = <T extends z.ZodTypeAny>(item: T) =>
  z.object({ items: z.array(item), nextCursor: z.string().nullable() }).strict()

/**
 * 변이 가능한 것은 버전을 갖는다. 낙관적 잠금 — 어긋나면 `conflict`.
 * 오프라인 보류분을 재전송할 때 **오래된 버전으로 덮어쓰지 않는 근거**가 이 필드다.
 */
export const Versioned = z.object({ version: z.number().int().nonnegative() })

/**
 * 저장 시점은 두 가지뿐이다(API-MAP §0).
 * - `immediate` : 값 하나가 그 자체로 완결된다. «저장» 버튼이 없다.
 * - `explicit`  : 여러 값이 한 덩어리로 의미를 갖는다. 저장 전 **영향 요약**이 뜬다.
 */
export const SaveMode = z.enum(['immediate', 'explicit'])
export type SaveMode = z.infer<typeof SaveMode>
