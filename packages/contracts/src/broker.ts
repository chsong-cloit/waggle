import { z } from 'zod'

/**
 * 로컬 실행 평면 브로커의 **전선 규약**(A-14).
 *
 * 방향이 중요하다: 서버가 사용자의 컴퓨터로 전화를 거는 것이 아니라,
 * **데스크탑 앱이 서버로 연결을 걸어 두고** 서버가 그 줄로 명령을 내려보낸다.
 *
 * 왜 뒤집었나 —
 *  ① 서버 설정에 브로커 주소가 하나뿐이면 **팀원이 여럿일 때 성립하지 않는다.**
 *    모두의 요청이 그 한 대로 가서, 남의 컴퓨터 파일을 읽고 쓰게 된다.
 *    이 방향에서는 «누구의 컴퓨터인가» 가 세션 토큰으로 정해지므로 섞일 수가 없다.
 *  ② 노트북은 IP 가 바뀌고 방화벽 뒤에 있고 꺼져 있기도 하다. 나가는 연결만 쓰면
 *    그 셋 중 어느 것도 문제가 되지 않는다.
 *  ③ 사용자 컴퓨터에 **열어 둘 포트가 없어진다.** 예전 구조는 로컬 HTTP 서버를
 *    열어야 했고, 컨테이너에서 닿으려면 루프백이 아니라 전체에 열어야 했다.
 */

/**
 * ## 예산 사다리 — **양쪽이 같은 숫자를 봐야 한다**
 *
 * 이 값들은 서버와 앱이 **함께** 지켜야 성립한다. 그래서 규약에 있다. 예전에는
 * 각자 자기 파일에 상수를 두고 있었고, 그 결과 앱의 실행 상한(120초)이 서버의
 * 죽음 판정(당시 75초)보다 길었다 — 80초짜리 테스트 하나면 서버가 그 연결을
 * 죽었다고 보고 진행 중이던 명령을 전부 버렸다. 어느 쪽 파일을 봐도 그 사실은
 * 안 보였다.
 *
 * ```
 *  25초  POLL_CAP     서버가 롱폴을 붙잡는 시간
 *  40초  POLL_TIMEOUT 앱이 폴 요청을 포기하는 시간   (> POLL_CAP)
 * 120초  EXEC_TIMEOUT exec 한 건의 상한
 * 120초  STALE        폴이 이만큼 없으면 죽은 연결   (> POLL_TIMEOUT × 2)
 * 150초  CALL_TIMEOUT 명령 한 건의 총 예산          (> EXEC_TIMEOUT, > STALE)
 * ```
 *
 * 이 순서가 깨지지 않는지는 `test/broker.unit.ts` 가 지킨다.
 */

/** 서버가 롱폴 하나를 붙잡아 두는 상한. 앱이 더 큰 `wait` 를 보내도 여기서 잘린다. */
export const BROKER_POLL_CAP_MS = 25_000
/** 앱이 폴 요청 하나를 포기하는 시간. 대기 상한보다 넉넉해야 «기다리는 중»이 실패로 안 읽힌다. */
export const BROKER_POLL_TIMEOUT_MS = 40_000
/** `exec` 한 건의 상한. 총 예산보다 **작아야** 한다 — 왕복과 줄 서기가 그 차이에 들어간다. */
export const BROKER_EXEC_TIMEOUT_MS = 120_000
/**
 * 폴이 이만큼 없으면 서버가 연결을 죽은 것으로 본다.
 *
 * **재는 것은 실행 시간이 아니라 연결의 건강이다.** 앱의 폴 루프는 실행과 따로 돌아
 * 무엇을 하고 있든 25초마다 폴을 갱신한다. 그래서 이 값은 폴 요청 타임아웃의 세 배 —
 * 연속으로 세 번 놓쳐야 죽었다고 한다.
 */
export const BROKER_STALE_MS = 120_000
/** 명령 한 건의 총 예산(`BROKER_TIMEOUT_MS` 의 기본값). 줄에서 기다린 시간까지 포함한다. */
export const BROKER_CALL_TIMEOUT_MS = 150_000

/**
 * 한 번의 폴 응답에 담는 명령 수 = 한 번의 회신에 담는 결과 수(`BrokerResults` 의 상한).
 * 한 번에 받은 것은 한 번에 돌려보낼 수 있어야 한다.
 */
export const BROKER_POLL_BATCH = 50

/**
 * `readMany` 한 번에 담는 경로 수.
 *
 * **앱이 이보다 많이 받으면 말없이 잘라 낸다.** 그래서 서버의 묶음 상한
 * (`BrokerSession.readAll`)이 이 값을 넘으면 안 된다 — 넘으면 증상은
 * 「어떤 파일이 색인에서 계속 빠진다」로 나오고, 이유는 어디에도 안 남는다.
 */
export const BROKER_READ_MANY_CAP = 64

/**
 * 브로커가 할 수 있는 일의 전부. 여기 없는 것은 서버가 시킬 수 없다.
 *
 * «살아 있는가»·«어느 폴더인가» 는 여기 없다 — 연결이 붙어 있다는 사실과
 * 연결할 때 알린 폴더가 곧 답이라, 물어보러 갈 필요가 없다.
 */
export const BrokerOp = z.enum([
  'tree',
  'read',
  /**
   * 여러 파일을 **한 번에** 읽는다.
   *
   * `read` 를 파일 수만큼 부르면 왕복도 그만큼이다. 색인은 4천 개까지 읽는데,
   * 그동안 그 줄에 선 다른 명령은 전부 굶었다 — 「AI 하나가 물면 나머지가 안 돈다」의
   * 절반이 여기였다. 한 묶음의 상한은 부르는 쪽이 정한다(`BrokerSession.readAll`).
   */
  'readMany',
  /**
   * 그림 한 장을 **바이트 그대로** 읽는다.
   *
   * `read` 는 utf8 로 읽으므로 png·jpg 가 통과하지 못한다 — 깨진 글자가 오거나
   * 「읽을 수 없습니다」로 끝난다. 모델이 그림을 볼 수 있게 되면서 이 길이 필요해졌다:
   * 시안 파일, 화면 캡처, 붙여 둔 오류 사진은 전부 저장소 안에 있는 그림이다.
   *
   * **승인 경계는 그대로다.** `read` 와 같은 경로 검사를 지나므로, 승인하지 않은
   * 폴더의 그림은 여기로도 나가지 않는다.
   */
  'readImage',
  'write',
  'exec',
  'spawn',
  'proc',
  'search',

  /* ── 코드 색인 ──────────────────────────────────────
   *
   * 색인은 **그 사람 컴퓨터에 있는 파일의 지도**다. 서버는 파일 본문을 갖지
   * 않기로 해 놓고(A-14) 그 파일의 지도는 DB 에 들고 있었다 — 앞뒤가 안 맞고,
   * 무엇보다 **세션마다 한 벌씩** 쌓였다. 같은 저장소로 세션 열 개를 열면
   * 같은 지도가 열 벌이었다.
   *
   * 지도를 파일 옆에 두면 셋이 한꺼번에 풀린다:
   *  ① 서버 DB 가 안 커진다.
   *  ② 지도가 **폴더 단위**가 된다 — 세션이 몇이든 한 벌이다.
   *  ③ 파일과 같은 곳에 있으니 늘 최신이다.
   */
  'indexBuild',
  'indexStatus',
  'repoMap',
  'symbols',
  'impact',

  /**
   * MCP 도구 한 번 부르기 — **`stdio` 서버는 그 사람 컴퓨터에서 돈다.**
   *
   * 개인이 등록한 MCP 서버는 대개 `npx …` 같은 로컬 명령이다. 서버가 그걸 띄우면
   * ① 서버 컨테이너에 그 도구가 있어야 하고 ② 그 사람의 로컬 자원(브라우저·파일·사내
   * VPN)에 서버가 닿아야 한다 — 둘 다 우리가 하지 않기로 한 것이다(A-14·A-18).
   *
   * 앱은 `key` 마다 프로세스를 **하나만** 띄워 들고 있다가, 놀면 스스로 정리한다.
   */
  'mcp',

  /**
   * 공유 브라우저 한 번 만지기 — **그 사람 화면에 떠 있는 창이다.**
   *
   * 머리 없는 브라우저를 서버에서 돌리지 않는 이유는 `browser.ts` 에 적혀 있다.
   * 요약하면 셋이다: 로그인이 그 사람 것이고, 사람이 봐야 하고, 사람이 거들어야 한다.
   *
   * 인자는 `BrowserArgs` — 행위가 열다섯이라 op 를 열다섯 개 늘리는 대신 판별자
   * 하나로 묶었다(`mcp` 가 `method` 로 묶은 것과 같다).
   */
  'browser',
])
export type BrokerOp = z.infer<typeof BrokerOp>

/**
 * 서버 → 앱. `callId` 는 결과를 짝지을 때 쓴다.
 *
 * ## `workdir` 가 명령에 붙어 있는 이유
 *
 * 연결은 **사람 한 명**이고, 그 사람은 세션을 여럿 연다 — 에픽마다 저장소가
 * 다르면 승인한 폴더도 다르다. 예전에는 폴더가 «연결의 성질» 이라 세션을 하나
 * 열 때마다 앱이 폴더를 갈아 끼웠고, 그 순간 **다른 세션의 진행 중인 명령이
 * 통째로 버려졌다** — 「승인 폴더가 … 로 바뀌었습니다」.
 *
 * 폴더는 연결이 아니라 **명령의 성질**이다. 여기 붙어 오면 앱은 세션 A 의 읽기와
 * 세션 B 의 테스트를 같은 시간에, 각자의 폴더에서 돌릴 수 있다.
 *
 * 없으면 앱이 **가장 최근에 연 폴더**에서 돈다 — 폴더가 뜻 없는 작업(`mcp`)과
 * 폴더를 모르는 예전 호출부를 위해서다.
 */
export const BrokerCommand = z.object({
  callId: z.string().min(1),
  op: BrokerOp,
  args: z.unknown(),
  workdir: z.string().min(1).optional(),
  /**
   * 이 명령에 **남은 예산**(ms) — 서버가 명령을 내주는 순간에 잰다.
   *
   * 서버는 `BROKER_TIMEOUT_MS` 가 지나면 그 명령을 실패로 보고하고 잊는다. 그런데
   * 명령은 그 뒤에도 앱의 레인에 앉아 있을 수 있고, 예전에는 그대로 돌았다 —
   * 「실패했습니다」를 들은 쓰기·명령이 몇 분 뒤 사람 컴퓨터에서 실행됐다.
   * 이 값이 있으면 앱이 예산을 넘긴 명령을 **돌리지 않는다**(`brokerDeadline`).
   *
   * 시각이 아니라 남은 시간인 이유: 서버와 노트북의 시계는 맞지 않는다.
   * 옛 앱은 이 칸을 모르고 버린다(이 객체는 `.strict()` 가 아니다 — 서버가 칸을 더해도
   * 옛 앱이 명령 전체를 거부하지 않게). 옛 서버는 이 칸을 안 보낸다 — 그때 앱은
   * 받은 때부터 총 예산을 센다.
   */
  budgetMs: z.number().int().nonnegative().optional(),
})
export type BrokerCommand = z.infer<typeof BrokerCommand>

/**
 * 앱이 이 명령을 **시작해도 되는 마지막 시각**(앱의 시계).
 *
 * `budgetMs` 가 없으면(옛 서버) 받은 때부터 총 예산이다 — 그보다 오래 앉아 있던
 * 명령은 서버가 확실히 포기했다.
 */
export function brokerDeadline(receivedAt: number, budgetMs: number | undefined): number {
  return receivedAt + (budgetMs ?? BROKER_CALL_TIMEOUT_MS)
}

/** 앱 → 서버. 실패도 **결과다** — 응답이 아예 안 오는 것과 구분되어야 한다. */
export const BrokerResult = z.object({
  callId: z.string().min(1),
  ok: z.boolean(),
  data: z.unknown().optional(),
  error: z.string().optional(),
})
export type BrokerResult = z.infer<typeof BrokerResult>

export const BrokerResults = z.object({ results: z.array(BrokerResult).max(50) }).strict()

/**
 * 한 사람의 앱이 **동시에 열어 둘 수 있는 폴더 수.**
 *
 * 세션을 열 때마다 그 세션의 승인 폴더가 목록에 더해진다. 상한이 없으면 앱을
 * 켜 둔 채 세션을 백 개 열었을 때 그 목록이 그대로 자란다 — 승인 경계는 좁을수록
 * 좋다. 넘치면 **가장 오래 안 쓴 것**부터 닫히고, 그 폴더를 쓰던 세션은 다음
 * 호출에서 「앱이 이 폴더를 열고 있지 않습니다」를 듣는다(화면에서 그 세션을
 * 다시 열면 그 자리에서 복구된다).
 */
export const MAX_OPEN_WORKDIRS = 16

/**
 * 앱 → 서버, 연결 시작. **열어 둔 폴더를 함께 알린다** —
 * 서버는 그 경로를 화면에 그대로 보여 주고, 명령을 그중 한 폴더로 보낸다
 * (승인한 폴더와 실제 열린 폴더가 다르면 사람은 엉뚱한 폴더의 설명을
 * 자기 저장소 설명으로 읽는다).
 */
export const BrokerHello = z.object({
  /** 가장 최근에 연 폴더. 폴더를 지정하지 않은 명령이 여기서 돈다. */
  workdir: z.string().min(1),
  /**
   * 앱이 **지금 열어 둔 폴더 전부.** 매번 전체 목록을 보낸다 — 서버는 이걸
   * 그대로 «이 사람이 여는 폴더» 로 삼으므로, 빠진 것은 닫힌 것으로 본다.
   *
   * 없으면 `workdir` 하나만 열려 있는 것으로 친다(예전 앱).
   */
  workdirs: z.array(z.string().min(1)).max(MAX_OPEN_WORKDIRS).optional(),
}).strict()
export type BrokerHello = z.infer<typeof BrokerHello>

/**
 * 앱 **한 대**를 가리키는 id 를 싣는 헤더 — hello·commands·results·bye 네 요청 모두에 붙는다.
 *
 * 예전 연결은 사용자 id 하나였다. 같은 사람이 데스크탑 앱을 두 대 켜면 두 앱이 **한 줄을
 * 나눠 가져갔고**(A 의 폴더 명령을 B 가 받아 「그 폴더를 열고 있지 않습니다」로 거절),
 * `hello` 가 서로의 폴더 목록을 덮었고, 한쪽의 `bye` 가 둘 다 끊었다.
 *
 * **본문이 아니라 헤더인 이유:** `BrokerHello`·`BrokerResults` 는 `.strict()` 라 칸을 더하면
 * 옛 서버가 새 앱의 인사를 400 으로 거절한다 — 앱이 먼저 올라가는 날 아무도 못 붙는다.
 * 헤더는 옛 서버가 모르는 채로 지나간다. `commands`·`bye` 는 본문이 아예 없다.
 *
 * 없으면(옛 앱) 서버는 **사용자 id 를 연결 id 로** 쓴다 — 예전 동작 그대로다.
 */
export const BROKER_INSTANCE_HEADER = 'x-waggle-broker-instance'

/**
 * 앱 인스턴스 id 의 모양. 앱이 처음 켜질 때 만들어 자기 폴더(userData)에 적어 둔다 —
 * 껐다 켜도 같은 연결이라, 서버에 «죽은 앱» 줄이 남아 명령을 받아 가지 않는다.
 *
 * 연결은 `(사용자, 이 id)` 로 갈린다 — 남의 id 를 보내도 남의 줄에 닿지 않는다.
 */
export const BrokerInstanceId = z.string().regex(/^[A-Za-z0-9_-]{8,64}$/, '앱 인스턴스 id 는 영숫자·`-`·`_` 8~64자입니다')
export type BrokerInstanceId = z.infer<typeof BrokerInstanceId>

/**
 * 서버 → 앱, 롱폴 응답. 빈 배열은 «아직 시킬 일이 없다» 이지 오류가 아니다.
 * `reconnect` 는 «너를 모른다» — 서버가 재시작했으니 다시 인사하라는 뜻이다.
 */
export const BrokerCommands = z.object({
  commands: z.array(BrokerCommand),
  reconnect: z.boolean().optional(),
})
export type BrokerCommands = z.infer<typeof BrokerCommands>

/**
 * 롱폴 응답을 **명령 하나씩** 읽는다 — 앱은 `BrokerCommands` 로 통째로 파싱하지 않는다.
 *
 * 통째로 파싱하던 때는 서버가 새 op 하나(`browser` 처럼)를 보내는 순간 묶음 전체가
 * 「서버 응답을 이해하지 못했습니다」로 떨어졌다. 앱은 물러섰다가 다시 폴했고, 그
 * 명령들은 이미 서버 큐에서 빠져나간 뒤라 **같이 온 멀쩡한 명령까지** 150초 뒤
 * 「응답이 없습니다」로 죽었다. 옛 앱 한 대가 새 서버에서 모든 일을 멈추는 구조였다.
 *
 * 이제 모르는 명령은 **그 명령만** 실패로 돌려준다(`rejected`). 짝지을 `callId` 조차
 * 없는 것은 돌려줄 곳이 없으므로 센다(`dropped`). 봉투 자체가 깨졌으면 `null` —
 * 그건 서버와 앱이 아예 다른 말을 하고 있다는 뜻이다.
 */
export function parseBrokerCommands(raw: unknown): {
  commands: BrokerCommand[]
  rejected: BrokerResult[]
  dropped: number
  reconnect: boolean
} | null {
  const envelope = BrokerEnvelope.safeParse(raw)
  if (!envelope.success) return null

  const commands: BrokerCommand[] = []
  const rejected: BrokerResult[] = []
  let dropped = 0
  for (const item of envelope.data.commands) {
    const parsed = BrokerCommand.safeParse(item)
    if (parsed.success) {
      commands.push(parsed.data)
      continue
    }
    const r = (item ?? {}) as { callId?: unknown; op?: unknown }
    if (typeof r.callId !== 'string' || r.callId.length === 0) {
      dropped += 1
      continue
    }
    rejected.push({
      callId: r.callId,
      ok: false,
      error: BrokerOp.safeParse(r.op).success
        ? '이 앱이 읽을 수 없는 모양의 명령입니다 — 데스크탑 앱을 새로 받아야 할 수 있습니다'
        : `이 앱이 모르는 명령입니다 (${String(r.op).slice(0, 40)}) — 데스크탑 앱을 새로 받아야 합니다`,
    })
  }
  return { commands, rejected, dropped, reconnect: envelope.data.reconnect === true }
}

/**
 * 봉투만 — 안의 명령은 하나씩 따로 본다(`parseBrokerCommands`).
 * `.strict()` 가 아니다: 서버가 봉투에 칸을 더해도 옛 앱이 읽어야 한다.
 */
const BrokerEnvelope = z.object({
  commands: z.array(z.unknown()),
  reconnect: z.boolean().optional(),
})

/**
 * `mcp` 작업의 인자 — JSON-RPC 한 번.
 *
 * 핸드셰이크(`initialize`)는 **앱이 알아서** 한다. 서버는 「이 도구 불러 줘」만 말한다.
 */
export const BrokerMcpArgs = z.object({
  /** 등록 id — 이 열쇠로 프로세스를 하나만 띄운다. */
  key: z.string().min(1).max(64),
  command: z.string().min(1).max(200),
  args: z.array(z.string().max(500)).max(32).default([]),
  env: z.record(z.string().min(1).max(64), z.string().max(4_000)).default({}),
  method: z.string().min(1).max(64),
  params: z.unknown().optional(),
}).strict()
export type BrokerMcpArgs = z.infer<typeof BrokerMcpArgs>
