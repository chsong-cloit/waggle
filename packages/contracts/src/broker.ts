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
])
export type BrokerOp = z.infer<typeof BrokerOp>

/** 서버 → 앱. `callId` 는 결과를 짝지을 때 쓴다. */
export const BrokerCommand = z.object({
  callId: z.string().min(1),
  op: BrokerOp,
  args: z.unknown(),
})
export type BrokerCommand = z.infer<typeof BrokerCommand>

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
 * 앱 → 서버, 연결 시작. **승인한 폴더를 함께 알린다** —
 * 서버는 그 경로를 화면에 그대로 보여 준다(승인한 폴더와 실제 열린 폴더가
 * 다르면 사람은 엉뚱한 폴더의 설명을 자기 저장소 설명으로 읽는다).
 */
export const BrokerHello = z.object({ workdir: z.string().min(1) }).strict()
export type BrokerHello = z.infer<typeof BrokerHello>

/**
 * 서버 → 앱, 롱폴 응답. 빈 배열은 «아직 시킬 일이 없다» 이지 오류가 아니다.
 * `reconnect` 는 «너를 모른다» — 서버가 재시작했으니 다시 인사하라는 뜻이다.
 */
export const BrokerCommands = z.object({
  commands: z.array(BrokerCommand),
  reconnect: z.boolean().optional(),
})
export type BrokerCommands = z.infer<typeof BrokerCommands>
