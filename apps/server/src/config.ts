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
   * **저장하는 비밀을 잠그는 열쇠의 재료** — 서명 키가 아니다.
   *
   * 세션 토큰은 무작위 32바이트이고 DB 에는 해시만 둔다(`auth.service.ts`) — 이 값과 상관없다.
   * 이 값은 `secret-box.ts` 가 용도별 AES 열쇠를 파생하는 데 쓴다: 사람이 넣은 개인 AI 키,
   * MCP 서버의 헤더·환경값.
   *
   * ⚠ **운영 중에 바꾸면 이미 저장된 그 비밀들을 다시 못 연다.** 개인 AI 키와 MCP 인증 값을
   * 전부 다시 넣어야 한다. 「유출이 의심돼 돌린다」면 그 재입력까지가 한 작업이다.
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
   * 모델이 답하기 전에 «생각» 에 쓰는 정도 — 용도별(코드 짓기 / 글 만들기). `llm/reasoning.ts`.
   * **비워 두면 보내지 않는다**(제공 측의 기본). `none` 은 생각을 끈다 — 사람 컴퓨터에서 도는 느린 모델에서
   * 글 만들기(문서 세션 · 쪼개기 · 초안)가 분 단위로 늘어지는 것을 막는 자리다.
   */
  LLM_REASONING_CODE: z.enum(['', 'none', 'low', 'medium', 'high']).default(''),
  LLM_REASONING_TEXT: z.enum(['', 'none', 'low', 'medium', 'high']).default(''),

  /**
   * **코딩 세션의 턴을 누가 돌리나** — `builtin`(기본 · `LLM_*` 의 코드 짓기 모델) | `cursor`(Cursor SDK).
   *
   * `cursor` 면 모델과 «다음에 무엇을 할지» 는 Cursor 가, 도구의 실행은 Waggle 이 한다(`code-session/cursor-turn.ts`).
   * 승인 카드 · 권한 규칙 · 브로커 · 감사 기록은 그대로다. **추론은 Cursor 의 서버에서 돈다** — 코드와 요청이
   * 바깥으로 나가고 요금이 붙는다. 그래서 배포한 사람이 일부러 켠다(A-18 — 화면에 켜는 자리가 없다).
   * 문서 세션 · 이슈 AI 같은 글 만들기와 코딩 세션의 짧은 판정은 여전히 `LLM_*` 로 간다.
   *
   * `cursor-loopback` 은 **시험용**이다 — Cursor 대신 `LLM_*` 의 모델로 같은 길을 돈다(`code-session/cursor-loopback.ts`).
   * E2E 스택이 그 길을 키 없이 돌려 보려고 있다. 운영에 쓰지 않는다.
   */
  CODE_ENGINE: z.enum(['builtin', 'cursor', 'cursor-loopback']).default('builtin'),
  /** Cursor 의 사용자 키 또는 서비스 계정 키. 팀 관리자 키는 SDK 가 받지 않는다. */
  CURSOR_API_KEY: z.string().default(''),
  /** 쓸 모델의 id — 계정마다 목록이 다르다(`pnpm cursor:probe` 가 보여 준다). 기본값이 없다(A-3). */
  CURSOR_MODEL: z.string().default(''),
  /** 모델 매개변수 — `id=value` 를 쉼표로 잇는다(예: 생각하는 정도). 무엇이 되는지는 모델 목록이 말한다. */
  CURSOR_MODEL_PARAMS: z.string().default(''),
  /**
   * Cursor 에이전트의 대화 기록을 둘 자리. 비우면 임시 폴더다 — **컨테이너를 다시 만들면 사라진다**
   * (그때는 세션의 지난 대화를 글로 옮겨 새로 시작한다 — 도구 결과는 옮기지 않는다). 볼륨을 붙이면 이어진다.
   */
  CURSOR_STATE_DIR: z.string().default(''),
  /**
   * Waggle 의 시스템 프롬프트를 어떻게 넘기나 — `prepend`(기본 · 턴의 첫 글 앞에 붙인다) |
   * `replace`(Cursor 의 시스템 프롬프트를 갈아 끼운다 · 계정에 그 권한이 있어야 한다).
   */
  CURSOR_SYSTEM_PROMPT: z.enum(['prepend', 'replace']).default('prepend'),
  /** 이만큼 Cursor 에서 아무 소식이 없으면 그 왕복을 끊는다. */
  CURSOR_IDLE_MS: z.coerce.number().int().positive().default(180_000),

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
   * 사람이 브라우저로 여는 Waggle 의 주소 — `https://waggle.example.com`.
   *
   * 채팅방에 올리는 줄(메신저 연동)이 이슈로 가는 링크를 이걸로 만든다. 비워 두면 링크 없이 글자만 나간다 —
   * 서버는 자기가 바깥에서 어떤 주소로 불리는지 스스로 알 수 없다(A-18: 배포가 정한다).
   */
  APP_URL: z.preprocess((v) => (v === '' ? undefined : v), z.string().url().optional()),
  /** 채팅방 웹훅 호출 하나의 상한. */
  MESSENGER_TIMEOUT_MS: z.coerce.number().int().positive().default(8_000),

  /** 코드 저장소 호스트(GitHub · GitLab) 호출 하나의 상한. */
  REPO_TIMEOUT_MS: z.coerce.number().int().positive().default(20_000),
  /**
   * 코드 저장소를 **주기적으로 끌어오는 간격**(분).
   *
   * 웹훅이 서버에 닿으면 사건은 바로 온다. 이 값은 웹훅이 닿지 못하는 망(사내 서버 ← github.com)과
   * 놓친 웹훅을 메우는 바닥이다 — 늦을 뿐 빠지지 않게. 줄이면 호스트의 호출 한도를 더 먹는다.
   */
  REPO_SYNC_MINUTES: z.coerce.number().int().min(1).max(1_440).default(5),

  /**
   * A-15: 일반 세션 코드 실행은 일회용 격리 컨테이너에서 한다.
   */
  SANDBOX_URL: z.string().url().default('http://sandbox:8100'),
  SANDBOX_CPU_SECONDS: z.coerce.number().int().positive().default(10),
  SANDBOX_MEMORY_MB: z.coerce.number().int().positive().default(512),
  SANDBOX_WALL_SECONDS: z.coerce.number().int().positive().default(30),
  SANDBOX_SESSION_WALL_SECONDS: z.coerce.number().int().positive().default(120),

  /**
   * 서버 작업 공간(T-20) — 「AI에게 맡기기」 의 코딩 세션이 파일을 고치고 명령을 돌리는 컨테이너.
   *
   * **열쇠가 비어 있으면 그 기능이 꺼진다.** 서버가 팀의 코드를 고쳐 올릴 수 있게 되는 일이라
   * 배포한 사람이 일부러 켠다(A-18). 열쇠는 작업 공간 컨테이너와 같은 값이어야 한다.
   */
  WORKSPACE_URL: z.string().url().default('http://workspace:8200'),
  WORKSPACE_KEY: z.preprocess((v) => (v === '' ? undefined : v), z.string().min(16).optional()),
  /** 호스트에서 소스(보관 파일)를 받아 작업 공간에 넘기는 일 하나의 상한. */
  WORKSPACE_SOURCE_TIMEOUT_MS: z.coerce.number().int().positive().default(300_000),
  /** 조용한 작업 공간을 지우기까지(시간). 세션을 닫으면 바로 지운다. */
  WORKSPACE_TTL_HOURS: z.coerce.number().int().positive().default(168),

  /**
   * 첨부 파일이 실제로 놓이는 곳.
   *
   * 예전에는 파일 내용이 **DB 안에** 들어갔다. 첨부와 본문이 함께 백업되는 장점이 있었지만,
   * 대신 `pg_dump` 용량이 첨부 용량과 같이 커지고 미리보기 한 번에 DB 를 읽었다.
   * 이제 볼륨의 파일로 두고 DB 에는 **내용 해시만** 남긴다 —
   * 같은 파일을 두 사람이 올리면 해시가 같아 한 벌만 저장된다.
   *
   * 백업이 둘로 나뉘는 대가는 `scripts/backup.sh` 가 한 번에 담아 흡수한다.
   */
  ATTACHMENT_DIR: z.string().default('/data/attachments'),

  /**
   * 모델에 **이미지를 실을 수 있는가.**
   *
   * `auto` — 기동 때 모델에게 물어본다(`/v1/models`). 판정에 실패하면 «못 싣는다»로 본다.
   * `on` · `off` — 사람이 못 박는다. 사내 모델이 바뀌는 중이라 자동 판정이 흔들릴 때 쓴다.
   *
   * 못 싣는 모델일 때 **기능을 끄지 않는다.** 이미지는 첨부로 남고 글자만 모델에 간다 —
   * 이 제품의 저하 규칙이 「끄는 대신 낮춘다」이기 때문이다(NFR-4).
   */
  LLM_VISION: z.enum(['auto', 'on', 'off']).default('auto'),

  /**
   * 한 번의 호출에 실을 수 있는 이미지 장수 상한.
   *
   * 이미지 한 장이 글 몇 페이지만큼 맥락을 먹는다. 상한이 없으면 첨부가 많은 이슈 하나로
   * 맥락 창이 통째로 차고, 정작 질문이 잘린다. **조용히 자르지 않고** 넘치면 말한다.
   */
  LLM_VISION_MAX_IMAGES: z.coerce.number().int().positive().default(4),

  /**
   * 첨부를 **올릴 때 한 번 읽어 요약을 적어 두는가.**
   *
   * 왜 켜 두나 — 첨부를 맥락에 통째로 싣는 방식은 두 가지로 무너진다. 큰 파일 한 장이
   * 창을 통째로 먹거나(글), 사람이 붙인 그림이 매 턴 다시 실려 토큰을 태운다(그림).
   * 올릴 때 한 번 읽고 **요약만 남기면** 맥락에는 한 줄이 실리고, 원문은 필요할 때
   * 펼친다(「쓸 때 읽는다」).
   *
   * `off` 로 두면 요약을 만들지 않는다 — 첨부는 그대로 남고 이름만 맥락에 실린다.
   * 기능을 끄는 것이 아니라 **낮추는 것**이다(NFR-4).
   */
  ATTACHMENT_DIGEST: z.enum(['on', 'off']).default('on'),

  /**
   * 요약을 만들 때 모델에게 보여 줄 **글 첨부의 앞부분** 길이.
   *
   * 전문을 보여 주면 요약 한 번에 맥락 창을 태운다. 요약이 답해야 할 물음은
   * 「무엇을 담은 파일인가 · 칸이 어떻게 생겼나」이고, 그건 앞부분이면 답이 나온다.
   */
  ATTACHMENT_DIGEST_HEAD_CHARS: z.coerce.number().int().positive().default(6_000),

  /**
   * 한 턴에 **펼칠 수 있는 첨부 건수** 상한.
   *
   * 펼치기는 모델이 「요약만으로는 모르겠다」고 말했을 때만 도는 두 번째 호출이다.
   * 상한이 없으면 모델이 전부 펼쳐 달라고 말하고, 그 순간 요약을 둔 이유가 사라진다.
   */
  ATTACHMENT_EXPAND_MAX: z.coerce.number().int().nonnegative().default(2),

  /** 펼친 **글** 첨부가 한 턴에 차지할 수 있는 글자 수 상한. 넘치면 자르고 잘랐다고 적는다. */
  ATTACHMENT_EXPAND_CHARS: z.coerce.number().int().positive().default(24_000),

  /**
   * 팀 문서를 **승인할 때 한 번 읽어** 요약·핵심어·절마다 한 줄을 적어 두는가.
   *
   * 검색이 본문 말고 요약·핵심어로도 찾고, AI 맥락이 요청에 맞는 문서만 고르는 재료다.
   * `off` 면 모델을 부르지 않고 제목·절 제목·첫 문단으로 적는다(`plain`) — 고르기와 검색은
   * 그대로 돈다. 기능을 끄는 것이 아니라 **낮추는 것**이다(NFR-4).
   */
  DOC_DIGEST: z.enum(['on', 'off']).default('on'),

  /** 한 턴에 펼칠 수 있는 **목록 문서**(`D1`…) 건수 상한. 첨부 펼치기와 같은 이유로 둔다. */
  DOC_EXPAND_MAX: z.coerce.number().int().nonnegative().default(2),

  /** 펼친 팀 문서 본문이 한 턴에 차지할 수 있는 글자 수 상한. */
  DOC_EXPAND_CHARS: z.coerce.number().int().positive().default(16_000),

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
