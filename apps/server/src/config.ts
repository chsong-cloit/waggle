import { z } from 'zod'

/**
 * 설정은 env 변수로 주입하고 **부팅 시 zod 로 검증한다 — 실패하면 기동을 거부한다**
 * (아키텍처 스파인 Consistency Conventions).
 */
const schema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),

  /**
   * 런타임 DB 연결. **감사 로그에 UPDATE/DELETE 권한이 없는 롤**이어야 한다(AD-7).
   * 마이그레이션용 소유자 연결은 `DATABASE_URL_OWNER` 로 분리되어 있고 런타임은 쓰지 않는다.
   */
  DATABASE_URL: z.string().url(),

  /** 토큰의 `iss` 가 이 값과 정확히 같아야 한다(브라우저가 받는 발급자 주소). */
  OIDC_ISSUER: z.string().url(),
  /** JWKS 를 실제로 가져올 주소. 컨테이너 내부에서는 서비스명으로 붙으므로 iss 와 다를 수 있다. */
  OIDC_JWKS_URI: z.string().url(),
  /** 이 리소스 서버를 가리키는 audience — Keycloak 의 audience mapper 가 넣어 준다(AD-9). */
  OIDC_AUDIENCE: z.string().min(1),

  /**
   * AD-3: 게이트웨이의 baseURL 은 **사내 vLLM 단일 허용 목록**이다.
   * 플랫폼에 외부 LLM API 경로를 두지 않는다(NFR-1) — 이 값 하나만 바꿔 실제 vLLM 으로 간다.
   */
  LLM_BASE_URL: z.string().url().default('http://llm:8000/v1'),
  /** 모델명은 설정값이다 — 코드에 하드코딩하지 않는다(AD-3). */
  LLM_MODEL: z.string().min(1).default('waggle-stub-1'),
  /** vLLM API 키 — 스텁은 빈 값이어도 동작한다. */
  LLM_API_KEY: z.string().default(''),
  LLM_TIMEOUT_MS: z.coerce.number().int().positive().default(60_000),

  /**
   * AD-13: 코드 실행은 이 주소 뒤의 **일회용 격리 컨테이너**에서만 일어난다.
   * 서버 프로세스에서 직접 실행하는 경로는 존재하지 않는다.
   */
  SANDBOX_URL: z.string().url().default('http://sandbox:8100'),
  SANDBOX_CPU_SECONDS: z.coerce.number().int().positive().default(10),
  SANDBOX_MEMORY_MB: z.coerce.number().int().positive().default(512),
  SANDBOX_WALL_SECONDS: z.coerce.number().int().positive().default(30),
  /** 코딩 세션의 명령은 빌드·테스트가 돌 수 있어 1회용 실행보다 넉넉하다(FR-26). */
  SANDBOX_SESSION_WALL_SECONDS: z.coerce.number().int().positive().default(120),

  CORS_ORIGINS: z
    .string()
    .default('')
    .transform((v) => v.split(',').map((s) => s.trim()).filter(Boolean)),

  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
})

export type Config = z.infer<typeof schema>

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = schema.safeParse(env)
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `  - ${i.path.join('.') || '(root)'}: ${i.message}`)
      .join('\n')
    // 기동 거부 — 잘못된 설정으로 뜬 서버가 조용히 오작동하는 것보다 낫다.
    throw new Error(`설정이 유효하지 않아 기동을 중단합니다.\n${issues}`)
  }
  return parsed.data
}
