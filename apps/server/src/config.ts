import { BROKER_CALL_TIMEOUT_MS } from '@waggle/contracts'
import { z } from 'zod'

/**
 * 설정은 env 변수로 주입하고 **부팅 시 zod 로 검증한다** — 실패하면 기동을 거부한다.
 *
 * v2: 인증은 서버 발급 계정(비밀번호 해시)이므로 OIDC 설정이 없다(A-18).
 * 팀·AI 엔드포인트·모델·계정은 서버 구축 시점에 고정된다.
 */
const schema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),

  /**
   * 런타임 DB 연결. **감사 로그에 UPDATE/DELETE 권한이 없는 롤**이어야 한다(A-7).
   * 마이그레이션용 소유자 연결은 `DATABASE_URL_OWNER` 로 분리되어 있다.
   */
  DATABASE_URL: z.string().url(),

  /** 비밀번호 해시 산화물. 계정은 서버 구축 시점에 발급되어 온다. */
  BCRYPT_ROUNDS: z.coerce.number().int().positive().default(12),

  /**
   * 세션 토큰 서명 비밀키. 서버 설정값 — 앱이 아닌 서버가 세션을 발급한다.
   */
  SESSION_SECRET: z.string().min(32),
  SESSION_TTL_HOURS: z.coerce.number().int().positive().default(72),

  /**
   * A-3: vLLM 단일 포트. 용도별 모델 2종(코드 짓기 / 글 만들기)은 서버 설정값이다.
   * 코드에 모델명을 박지 않는다.
   */
  LLM_BASE_URL: z.string().url().default('http://llm:8000/v1'),
  LLM_MODEL_CODE: z.string().min(1).default('waggle-code'),
  LLM_MODEL_TEXT: z.string().min(1).default('waggle-text'),
  LLM_API_KEY: z.string().default(''),
  LLM_TIMEOUT_MS: z.coerce.number().int().positive().default(60_000),
  /**
   * 한 번의 호출에 허용하는 출력 토큰.
   *
   * 추론형 모델은 **답을 내기 전에 토큰을 쓴다** — 사소한 프롬프트에도 500토큰 넘게
   * 생각한 뒤 본문을 낸다. 상한이 빠듯하면 `finish_reason: length` 로 잘려
   * 본문이 빈 채로 돌아오고, 화면에는 「근거 없음」으로 보인다.
   */
  /**
   * 한 번의 응답에 허용하는 출력 토큰.
   *
   * **추론 모델은 답을 내기 전에 생각에 토큰을 쓴다.** 8,000 으로는 어려운 물음에서
   * 생각만으로 상한에 닿아 빈손으로 끝났다. 창이 327k 인데 출력만 8k 로 조이는 건
   * 균형이 안 맞는다.
   */
  LLM_MAX_TOKENS: z.coerce.number().int().positive().default(16_000),
  /**
   * 모델의 맥락 창 크기. **0이면 모델에게 직접 물어본다** (`/v1/models` 의 `max_model_len`).
   * 물어보는 쪽이 기본인 이유: 여기에 숫자를 박아 두면 모델을 바꿨을 때 조용히 틀리고,
   * 틀린 방향이 «창이 더 크다»면 요청이 통째로 거부된다.
   */
  LLM_CONTEXT_TOKENS: z.coerce.number().int().min(0).default(0),

  /**
   * 로컬 브로커 명령 하나의 총 예산 — **줄에서 기다린 시간까지 포함한다.**
   *
   * **주소도 열쇠도 여기 없다.** 데스크탑 앱이 서버로 연결을 걸어 오고, 그 연결의
   * 세션 토큰이 «누구의 컴퓨터인가» 를 정한다. 예전에는 서버가 주소 하나(`BROKER_URL`)로
   * 전화를 걸었는데, 그건 **팀원이 여럿이면 모두가 그 한 대를 만진다**는 뜻이었다.
   *
   * 앱의 `exec` 상한(120초)보다 **넉넉히 커야** 한다. 예전 값 130초는 여유가
   * 10초뿐이라, 큐에서 조금만 기다린 120초짜리 명령은 실행이 끝나기도 전에
   * 서버가 「응답이 없습니다」로 포기했다 — 그리고 앱은 아무도 안 기다리는
   * 결과를 들고 돌아왔다. 사다리 전체는 `broker.hub.ts` 의 `STALE_MS` 에 있다.
   */
  BROKER_TIMEOUT_MS: z.coerce.number().int().positive().default(BROKER_CALL_TIMEOUT_MS),

  /** 외부 MCP 서버 호출 상한. */
  MCP_TIMEOUT_MS: z.coerce.number().int().positive().default(30_000),
  /**
   * 세션에 붙일 MCP 서버 — JSON 배열.
   * 예: `[{"name":"wiki","url":"http://mcp.internal/wiki"}]`
   */
  MCP_SERVERS: z.string().default('[]'),

  /**
   * A-15: 일반 세션 코드 실행은 일회용 격리 컨테이너에서 한다.
   */
  SANDBOX_URL: z.string().url().default('http://sandbox:8100'),
  SANDBOX_CPU_SECONDS: z.coerce.number().int().positive().default(10),
  SANDBOX_MEMORY_MB: z.coerce.number().int().positive().default(512),
  SANDBOX_WALL_SECONDS: z.coerce.number().int().positive().default(30),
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
    throw new Error(`설정이 유효하지 않아 기동을 중단합니다.\n${issues}`)
  }
  return parsed.data
}
