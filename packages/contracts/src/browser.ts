import { z } from 'zod'

/**
 * 공유 브라우저 — **사람과 AI 가 같은 창을 본다.**
 *
 * 앱 안에 크로미움 화면(Electron `WebContentsView`)을 하나 띄우고, 그 화면을
 * 로컬 실행 평면(A-14)의 브로커 op `browser` 로 내준다. 파일·명령·바깥 도구가
 * 이미 그 길로 가고 있으므로 포트도 프로세스도 새로 열지 않는다.
 *
 * ## 왜 «공유» 인가 — 이게 설계의 중심이다
 *
 * 머리 없는 브라우저를 서버에서 돌리는 길도 있었다. 그러면 셋이 동시에 깨진다:
 *
 *  ① **로그인이 안 된다.** 사내 위키도 스테이징도 회사 계정 뒤에 있다. 서버가 그
 *    쿠키를 갖는다는 건 서버가 그 사람의 계정을 갖는다는 뜻이다.
 *  ② **사람이 못 본다.** AI 가 무엇을 보고 무엇을 눌렀는지 글로만 오면, 「눌렀습니다」
 *    를 믿는 수밖에 없다. 그건 R-47 이 금지한 블랙박스다.
 *  ③ **사람이 못 거든다.** 캡차·2단계 인증·모달 하나면 자동화는 거기서 끝난다.
 *    같은 창이면 사람이 손으로 넘기고 AI 가 이어 간다.
 *
 * 그래서 화면은 **사람의 것**이고, AI 는 사람이 넘겨준 오리진에서만 움직인다.
 *
 * ## 승인 경계 — 폴더 승인과 같은 모양
 *
 * 브로커가 승인한 폴더 밖 파일을 안 내주듯(`safePath`), 브라우저도 **사람이 넘긴
 * 오리진** 밖으로 나가지 않는다. 경계는 **앱이 강제한다** — 서버가 보내는 인자를
 * 믿고 여는 구조면, 서버 쪽 결함 하나가 그 사람의 로그인된 세션 전체로 번진다.
 *
 * 넘기는 행위(`grant`)는 사람이 패널에서 누른다. 그 한 번이 그 오리진에서의
 * 읽기·조작 승인이고, 그 뒤의 모든 행위는 세션 스텝으로 남으며 **사람이 같은
 * 화면에서 실시간으로 본다.** 클릭마다 승인 버튼을 세우지 않는 이유가 이것이다 —
 * 열 번 누를 일에 열 번 묻는 승인은 사람이 읽지 않고 누르는 승인이 된다.
 *
 * 다만 같은 화면을 봐도 **되돌릴 수 없거나 자격증명에 닿는 것**은 여전히 사람이
 * 누른다(`BROWSER_ALWAYS_ASK`).
 */

/* ── 예산 ───────────────────────────────────────────────
 *
 * 서버와 앱이 같이 지켜야 하는 값만 여기 있다. 앱만의 사정(뷰 수명·유휴 정리)은
 * 앱에 둔다. 브로커의 예산 사다리(`broker.ts`)에 얹히므로, 여기 값은 전부
 * `BROKER_EXEC_TIMEOUT_MS` 보다 작아야 한다.
 */

/** 브라우저 행위 한 건의 상한. 페이지 로드 대기까지 포함한다. */
export const BROWSER_ACTION_TIMEOUT_MS = 30_000
/**
 * 한 번의 스냅샷에 담는 요소 수.
 *
 * DOM 을 통째로 주면 맥락 창이 페이지 한 장에 찬다 — 실제로 그렇게 만든 도구들이
 * 「한 번 읽고 나면 아무것도 못 한다」로 끝났다. 조작할 수 있는 것과 글을 가진 것만
 * 추려서 `ref` 를 붙인다.
 */
export const BROWSER_SNAPSHOT_NODE_CAP = 400
/** `text` 가 돌려주는 글자 수 상한. */
export const BROWSER_TEXT_CAP = 20_000
/** 콘솔·네트워크·사람 조작 기록을 각각 몇 줄까지 들고 있나(고리 버퍼). */
export const BROWSER_LOG_CAP = 300
/**
 * 그림 한 장의 상한. `readImage` 와 같은 이유로 둔다 — base64 로 4/3 배가 되고
 * 그 전부가 맥락 창을 먹는다.
 */
export const BROWSER_SHOT_BYTE_CAP = 2 * 1024 * 1024

/**
 * 넘긴 오리진 안에서도 **사람이 누르는 것.**
 *
 * 같은 화면을 보고 있다는 사실이 이 넷까지 덮어 주지는 않는다:
 *  · `eval` — 페이지 안에서 임의 코드를 돈다. 다른 모든 경계를 우회할 수 있다.
 *  · 쿠키·스토리지의 **값** — 그건 자격증명이다. 이름과 플래그는 값 없이 나간다.
 *  · 승인 목록 **밖 오리진**으로의 이동 — 경계를 넓히는 일은 경계를 넓히는 사람이 한다.
 *  · 파일 고르기 — 그 사람 디스크의 파일이 바깥으로 나가는 길이다.
 */
export const BROWSER_ALWAYS_ASK = ['eval', 'reveal', 'cross-origin', 'file'] as const
export type BrowserAskReason = (typeof BROWSER_ALWAYS_ASK)[number]

/* ── 무엇을 시킬 수 있나 ────────────────────────────────── */

/**
 * 브라우저가 할 수 있는 일의 전부. 여기 없는 것은 서버가 시킬 수 없다.
 *
 * 읽기와 조작을 이름만으로 갈라 두었다 — 권한 규칙(`permissions.ts`)이 이 이름으로
 * 무늬를 적고, 화면의 타임라인도 이 이름으로 줄을 그린다.
 */
export const BrowserAction = z.enum([
  /* 읽기 */
  'state',
  'snapshot',
  'text',
  'screenshot',
  'console',
  'network',
  'storage',
  'events',
  /* 조작 */
  'navigate',
  'click',
  'type',
  'press',
  'scroll',
  'select',
  'eval',
])
export type BrowserAction = z.infer<typeof BrowserAction>

/** 조작 계열 — 페이지의 상태를 바꾼다. 읽기와 달리 타임라인에 굵게 남는다. */
export const BROWSER_WRITE_ACTIONS: readonly BrowserAction[] = [
  'navigate', 'click', 'type', 'press', 'scroll', 'select', 'eval',
]

/**
 * 요소 참조 — `ref_12` 꼴.
 *
 * 좌표가 아니라 참조를 쓴다. 좌표는 스크롤 한 번, 배너 하나에 어긋나고, 어긋난
 * 클릭은 «눌렀다»고 보고된 채 엉뚱한 것을 누른다. 참조는 스냅샷이 발급하고 앱이
 * 들고 있다가 실제 노드로 되돌린다 — 그 사이 노드가 사라졌으면 **실패로 말한다.**
 */
export const BrowserRef = z.string().regex(/^ref_\d{1,5}$/, 'ref_12 꼴이어야 합니다.')

const Snapshot = z.object({
  action: z.literal('snapshot'),
  /** 이 요소 아래만. 긴 페이지에서 한 구역만 볼 때. */
  ref: BrowserRef.optional(),
  maxNodes: z.number().int().min(1).max(BROWSER_SNAPSHOT_NODE_CAP).default(BROWSER_SNAPSHOT_NODE_CAP),
}).strict()

const Text = z.object({
  action: z.literal('text'),
  maxChars: z.number().int().min(100).max(BROWSER_TEXT_CAP).default(BROWSER_TEXT_CAP),
}).strict()

const Screenshot = z.object({
  action: z.literal('screenshot'),
  /** 보이는 만큼이 기본. 긴 페이지 전체는 대개 읽을 수 없을 만큼 작아진다. */
  fullPage: z.boolean().default(false),
}).strict()

const Console = z.object({
  action: z.literal('console'),
  level: z.enum(['all', 'error']).default('all'),
  limit: z.number().int().min(1).max(BROWSER_LOG_CAP).default(50),
}).strict()

const Network = z.object({
  action: z.literal('network'),
  /** 주소에 이 글자가 든 것만. 한 요청의 본문을 보려면 `requestId` 를 준다. */
  urlLike: z.string().max(200).optional(),
  requestId: z.string().max(64).optional(),
  limit: z.number().int().min(1).max(BROWSER_LOG_CAP).default(50),
}).strict()

const Storage = z.object({
  action: z.literal('storage'),
  kind: z.enum(['cookie', 'local', 'session']),
  /**
   * 값까지 볼 것인가. **기본은 아니다** — 세션 쿠키 하나면 그 사람으로 로그인된다.
   * 켜면 사람이 누르는 자리가 선다(`BROWSER_ALWAYS_ASK`).
   */
  reveal: z.boolean().default(false),
}).strict()

const Events = z.object({
  action: z.literal('events'),
  /** 이 시각(ms) 이후 것만 — 지난 턴에 읽은 것을 다시 읽지 않게. */
  since: z.number().int().nonnegative().optional(),
  limit: z.number().int().min(1).max(BROWSER_LOG_CAP).default(50),
}).strict()

const Navigate = z.object({
  action: z.literal('navigate'),
  /** 주소, 또는 `back` · `forward` · `reload`. */
  url: z.string().min(1).max(2_000),
}).strict()

const Click = z.object({
  action: z.literal('click'),
  ref: BrowserRef,
  button: z.enum(['left', 'right']).default('left'),
  clickCount: z.union([z.literal(1), z.literal(2)]).default(1),
}).strict()

const Type = z.object({
  action: z.literal('type'),
  ref: BrowserRef,
  text: z.string().max(10_000),
  /** 다 치고 Enter 까지. 검색창처럼 치자마자 보내는 자리를 위해. */
  submit: z.boolean().default(false),
}).strict()

const Press = z.object({
  action: z.literal('press'),
  /** `Enter` · `Escape` · `Tab` · `ArrowDown` 같은 키 이름 하나. */
  key: z.string().min(1).max(32),
}).strict()

const Scroll = z.object({
  action: z.literal('scroll'),
  /** 주면 그 요소가 보이게 스크롤한다. 없으면 창을 움직인다. */
  ref: BrowserRef.optional(),
  direction: z.enum(['up', 'down', 'top', 'bottom']).default('down'),
  amount: z.number().int().min(1).max(20).default(3),
}).strict()

const Select = z.object({
  action: z.literal('select'),
  ref: BrowserRef,
  value: z.string().max(1_000),
}).strict()

const Eval = z.object({
  action: z.literal('eval'),
  script: z.string().min(1).max(8_000),
}).strict()

const State = z.object({ action: z.literal('state') }).strict()

/** 브로커 op `browser` 의 인자 — 서버가 앱에 보내는 것 전부. */
export const BrowserArgs = z.discriminatedUnion('action', [
  State, Snapshot, Text, Screenshot, Console, Network, Storage, Events,
  Navigate, Click, Type, Press, Scroll, Select, Eval,
])
export type BrowserArgs = z.infer<typeof BrowserArgs>

/* ── 무엇이 돌아오나 ────────────────────────────────────
 *
 * 결과는 zod 가 아니라 타입이다 — 브로커 결과는 앱이 만들어 서버가 그대로 쓰고,
 * 경계에서 한 번 더 파싱하지 않는다(`BrokerResult.data` 가 `unknown` 인 이유).
 * 그래도 **모양은 한 곳에 적혀 있어야** 앱과 서버가 갈라지지 않는다.
 */

/** 지금 무엇이 열려 있고, AI 가 어디까지 닿을 수 있나. */
export interface BrowserState {
  open: boolean
  url: string | null
  title: string | null
  origin: string | null
  loading: boolean
  /** 지금 오리진이 사람에게서 넘겨받은 것인가. 아니면 조작이 전부 막힌다. */
  granted: boolean
  /** 사람이 넘긴 오리진 전부 — 화면과 모델이 같은 목록을 본다. */
  grantedOrigins: string[]
}

/** 스냅샷 한 줄. `ref` 가 붙은 것만 조작할 수 있다. */
export interface BrowserNode {
  ref: string
  role: string
  name?: string
  value?: string
  /** 눌러도 아무 일 없는 것을 모델이 누르지 않게. */
  disabled?: boolean
  checked?: boolean
  /** 화면 밖에 있는 것 — 누르기 전에 스크롤이 필요하다. */
  offscreen?: boolean
  depth: number
}

export interface BrowserSnapshot {
  url: string
  title: string
  nodes: BrowserNode[]
  /** 상한에 걸려 잘렸나. 잘린 걸 모르면 «없다» 로 읽는다. */
  truncated: boolean
}

export interface BrowserConsoleLine {
  at: number
  level: 'log' | 'info' | 'warn' | 'error' | 'debug'
  text: string
  /** 어디서 났나 — 파일:줄. 없을 수 있다. */
  source?: string
  /**
   * 어느 오리진의 페이지가 남긴 것인가.
   *
   * 기록은 앱 수명 내내 한 고리에 쌓인다 — 사람이 넘기지 않은 사이트에 들렀다 와도
   * 그 줄이 같은 고리에 있다. 이 칸으로 **지금 넘겨받은 오리진의 것만** 내준다.
   */
  origin?: string
}

export interface BrowserNetworkLine {
  requestId: string
  at: number
  method: string
  url: string
  status?: number
  mimeType?: string
  bytes?: number
  durationMs?: number
  /** 실패한 것은 상태가 없다 — 이유가 대신 온다. */
  failed?: string
  /** 이 요청을 보낸 페이지의 오리진(페이지 이동이면 가는 곳). 콘솔 줄의 `origin` 과 같은 쓰임이다. */
  origin?: string
}

/** 쿠키·스토리지 한 줄. **값은 `reveal` 없이 오지 않는다.** */
export interface BrowserStorageLine {
  name: string
  domain?: string
  path?: string
  httpOnly?: boolean
  secure?: boolean
  sameSite?: string
  expires?: number
  /** 값의 길이 — 있는지 없는지는 값 없이도 알 수 있다. */
  size: number
  value?: string
}

/**
 * 사람이 한 조작 한 줄.
 *
 * AI 가 이걸 읽고 「방금 로그인 버튼을 누르셨네요」 를 알 수 있다. 재현 절차를
 * 사람이 다시 적을 필요가 없어지는 자리다 — 결함 보고의 절반이 여기서 나온다.
 */
export interface BrowserUserEvent {
  at: number
  kind: 'click' | 'input' | 'change' | 'submit' | 'key' | 'navigate' | 'error'
  /**
   * 누가 했나.
   *
   * AI 의 클릭도 **진짜 입력 사건**으로 나간다(신뢰받는 이벤트가 아니면 사이트가
   * 반응하지 않는 자리가 많다). 그래서 같은 리스너에 사람 것과 똑같이 잡히고,
   * 표시가 없으면 타임라인이 「사람이 눌렀다」로 거짓말을 한다.
   */
  by: 'user' | 'ai'
  /** 접근성 이름이 있으면 그것, 없으면 선택자. */
  target?: string
  url?: string
  /**
   * 무엇을 쳤나 — **마스킹된 것만.** 비밀번호 칸은 아예 기록하지 않고, 나머지도
   * 기본은 글자 수다. 사람의 입력을 그대로 모델에 보내는 것은 화면 공유와 다른
   * 이야기다(`BROWSER_INPUT_MASK`).
   */
  value?: string
  /** 그 조작이 일어난 페이지의 오리진 — 앱이 붙인다(탐침이 보낸 주소를 믿지 않는다). */
  origin?: string
}

/** 입력값을 가릴 때 쓰는 글자. 「12자」 처럼 길이만 남긴다. */
export const BROWSER_INPUT_MASK = '•'

/** 조작 결과 — 무엇이 달라졌는지 한 줄로. */
export interface BrowserActed {
  ok: true
  action: BrowserAction
  /**
   * 조작 뒤의 주소. **넘겨받지 않은 오리진으로 옮겨 갔으면 `null`** 이고 `note` 가 그 사실만
   * 말한다 — 넘기지 않은 페이지의 주소는 그 사람의 열람 기록이다.
   */
  url: string | null
  /** 조작 뒤 페이지가 옮겨 갔나. 모델이 다음에 스냅샷을 다시 뜰지 판단한다. */
  navigated?: boolean
  note?: string
}

/** 사람이 눌러야 하는 자리. 실패가 아니라 **대기**다. */
export interface BrowserNeedsGrant {
  ok: false
  needs: BrowserAskReason
  origin?: string
  note: string
}
