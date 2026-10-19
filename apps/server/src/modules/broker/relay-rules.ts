import { z } from 'zod'
import {
  BROKER_POLL_CAP_MS, BROKER_STALE_MS, BrokerInstanceId,
  type BrokerOp,
} from '@waggle/contracts'

/**
 * 교환대의 **판단**만 — 누구의 줄로 보낼지, 언제 죽었다고 볼지, 프로세스끼리 무슨 말을 주고받는지.
 *
 * `broker.hub.ts` 는 Nest 가 들고 있고 DB 를 물어서 단위 시험으로 못 부른다. 그래서
 * 상태 없는 결정은 여기 잎에 둔다(`test/broker-relay.unit.ts`). **상대 경로 import 가 없는
 * 이유**도 같다 — 시험은 노드가 타입만 지우고 바로 돌리므로 `.js` → `.ts` 를 못 푼다.
 * 경로 비교(`isOpen`)는 그래서 인자로 받는다.
 */

/* ── 시간 ────────────────────────────────────────────────
 *
 * 깨우기는 `LISTEN/NOTIFY` 가 한다. 아래 주기들은 **알림을 놓쳤을 때** 줍는 그물이다 —
 * 리스너가 다시 붙는 사이, 알림을 보내는 쿼리가 실패한 사이에 생긴 일을 줍는다.
 */

/**
 * 기다리는 폴·기다리는 호출을 DB 로 다시 확인하는 주기.
 *
 * 롱폴 상한(25초)보다 **훨씬** 짧아야 한다 — 알림 하나를 놓쳤다고 명령이 폴 한 바퀴를
 * 통째로 기다리면, 사람에게는 「AI 가 25초씩 멈춘다」로 보인다.
 */
export const RECHECK_MS = 2_000
/** 다른 프로세스가 바꾼 연결 목록을 통째로 다시 읽는 주기 — `online()` 이 보는 그림의 신선도. */
export const CACHE_REFRESH_MS = 5_000
/** 죽은 연결·주인 없는 명령을 거두는 주기. 죽음 판정(120초)보다 충분히 짧다. */
export const SWEEP_MS = 15_000
/**
 * 건 쪽의 타이머가 이미 처리했어야 할 명령에 주는 여유.
 *
 * 건 쪽이 살아 있으면 마감 그 순간 스스로 `expired` 로 바꾼다. 그보다 이만큼 지나도
 * 살아 있는 행은 **건 프로세스가 죽은 것**이다(재시작 · 배포).
 */
export const ORPHAN_GRACE_MS = 5_000
/** 끝난 명령 행을 마감 뒤 이만큼 남겨 둔다 — 가져갈 쪽이 죽었을 때를 위한 청소 기준. */
export const RETAIN_MS = 10 * 60_000

/**
 * 앱이 아직 가져가지 않은 명령의 상한 — **연결 하나당.**
 *
 * 없으면 앱이 뒤처지는 동안 줄이 무한히 자란다. 넘치면 **그 자리에서 거절한다**:
 * 150초를 기다렸다가 「응답이 없습니다」로 죽는 것보다 낫다.
 */
export const QUEUE_CAP = 1_000

/**
 * **폴더에 묶지 않는** 일 — 붙일 폴더가 뜻이 없다.
 *
 * `mcp` 는 작업 폴더 밖의 명령이고(`npx …`), `browser` 는 앱에 하나뿐인 화면이다
 * (`BrokerSession.browser` 주석). 예전에는 `browser` 에도 세션 폴더가 붙어서, 그 폴더가
 * 닫히면 「폴더로 묶지 않는다」던 브라우저 호출이 「앱이 «…» 를 열고 있지 않습니다」로
 * 거절당했다. 앱 쪽 짝은 `broker-agent.ts` 의 같은 이름이다.
 */
export const FOLDERLESS: ReadonlySet<BrokerOp> = new Set<BrokerOp>(['mcp', 'browser'])

/* ── 명령의 상태 ───────────────────────────────────────── */

/**
 * - `queued` 줄에 섰다 · `delivered` 앱이 가져갔다 — 여기까지가 **살아 있는** 명령이다.
 * - `done` 앱이 해냈다 · `failed` 앱이 못 했다고 돌려줬다(이유가 앱의 말이다)
 * - `dropped` 서버가 거뒀다 — 앱이 떠났거나 그 폴더가 닫혔다
 * - `expired` 마감이 지났다 — 서버가 포기했다
 */
export const LIVE_STATES = ['queued', 'delivered'] as const
export const FINAL_STATES = ['done', 'failed', 'dropped', 'expired'] as const
export type CommandState = typeof LIVE_STATES[number] | typeof FINAL_STATES[number]

/**
 * 끝난 명령을 **건 쪽에 어떤 말로** 돌려줄 것인가.
 *
 * `unavailable` 은 `BrokerUnavailable` 이 된다 — 「앱이 없다·폴더가 닫혔다·시간이 지났다」는
 * 부르는 쪽(`agent.service.ts`)이 «파일이 없다» 와 갈라 읽는 오류다. 앱이 돌려준 실패는
 * 앱의 말 그대로 평범한 오류다. 예전 메모리 교환대가 내던 것과 같은 갈래다.
 */
export function outcomeOf(
  state: string,
  error: string | null,
  op: string,
): { ok: true } | { ok: false; unavailable: boolean; message: string } {
  switch (state) {
    case 'done': return { ok: true }
    case 'failed': return { ok: false, unavailable: false, message: error ?? '브로커가 이유 없이 거절했습니다' }
    case 'dropped': return { ok: false, unavailable: true, message: error ?? '데스크탑 앱이 연결을 끊었습니다' }
    default: return { ok: false, unavailable: true, message: `${op} 응답이 없습니다` }
  }
}

/** 앱이 내줄 때 남은 예산 — 줄에서 기다린 만큼 줄어 있어야 앱이 「서버는 이미 포기했다」를 안다. */
export function budgetLeft(deadline: number, now: number): number {
  return Math.max(0, deadline - now)
}

/* ── 연결 ─────────────────────────────────────────────── */

/**
 * 요청이 **어느 앱 한 대**에서 왔는가.
 *
 * 헤더가 없으면(옛 앱) 사용자 id 가 곧 연결 id 다 — 예전처럼 한 사람에 줄 하나.
 * 모양이 틀린 헤더는 `null` — 옛 앱으로 쳐서 남의 줄(같은 사람의 옛 앱 줄)에 섞지 않는다.
 */
export function connectionIdOf(userId: string, header: string | string[] | undefined): string | null {
  const raw = Array.isArray(header) ? header[0] : header
  if (raw === undefined || raw === '') return userId
  const parsed = BrokerInstanceId.safeParse(raw)
  return parsed.success ? parsed.data : null
}

/** 프로세스가 들고 있는 연결 한 줄 — DB 행의 그림자. */
export interface ConnView {
  id: string
  /** 맨 앞이 가장 최근에 연 폴더. */
  workdirs: string[]
  lastPollAt: number
}

/** 경로 비교 — `code-session/paths.ts` 의 `isOpen` 을 받는다. */
export type IsOpen = (open: string[], path: string) => boolean

/** 폴이 이만큼 없으면 죽은 연결이다(`BROKER_STALE_MS` — 사다리는 규약에 있다). */
export function isLive(lastPollAt: number, now: number): boolean {
  return now - lastPollAt <= BROKER_STALE_MS
}

/** 살아 있는 연결을 **가장 최근에 폴한 쪽부터.** 같으면 id 로 — 매번 같은 답이 나오게. */
export function liveByRecency<T extends ConnView>(conns: T[], now: number): T[] {
  return conns
    .filter((c) => isLive(c.lastPollAt, now))
    .sort((a, b) => b.lastPollAt - a.lastPollAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
}

/**
 * 그 사람의 앱들이 열어 둔 폴더 전부 — **가장 최근에 폴한 앱의 것부터**, 같은 곳은 한 번.
 *
 * 맨 앞이 「폴더를 지정하지 않은 명령이 도는 곳」과 같아야 한다(`routeCommand`).
 * 화면이 「지금 이 폴더를 보고 있습니다」로 보여 주는 것이 실제로 명령이 가는 곳이다.
 */
export function openFolders(conns: ConnView[], now: number, isOpen: IsOpen): string[] {
  const out: string[] = []
  for (const c of liveByRecency(conns, now)) {
    for (const w of c.workdirs) if (!isOpen(out, w)) out.push(w)
  }
  return out
}

export type Route =
  | { ok: true; connectionId: string; root: string | null }
  | { ok: false; reason: string }

/**
 * 명령 하나를 **어느 앱의 줄**에 세울 것인가 — 거는 순간 정한다.
 *
 * - 폴더에 묶는 일 → 그 폴더를 연 앱 중 **가장 최근에 폴한** 쪽. 자다 깬 노트북보다
 *   지금 폴하고 있는 데스크탑이 먼저다.
 * - 폴더를 안 준 호출 → 가장 최근에 폴한 앱의, 가장 최근에 연 폴더.
 * - 폴더가 뜻 없는 일(`FOLDERLESS`) → 가장 최근에 폴한 앱. 폴더를 줘도 붙이지 않는다.
 *
 * 그 폴더를 아무 앱도 안 열고 있으면 **여기서 말한다.** 안 그러면 앱이 엉뚱한 폴더에서
 * 실행하거나, 「응답이 없습니다」로 150초 뒤에 죽는다 — 둘 다 이유가 안 남는다.
 */
export function routeCommand(
  conns: ConnView[],
  op: BrokerOp,
  workdir: string | null,
  now: number,
  isOpen: IsOpen,
): Route {
  const live = liveByRecency(conns, now)
  const newest = live[0]
  if (!newest) return { ok: false, reason: '연결 없음' }

  if (FOLDERLESS.has(op)) return { ok: true, connectionId: newest.id, root: null }
  if (!workdir) return { ok: true, connectionId: newest.id, root: newest.workdirs[0] ?? null }

  const serving = live.find((c) => isOpen(c.workdirs, workdir))
  if (serving) return { ok: true, connectionId: serving.id, root: workdir }

  const open = openFolders(live, now, isOpen)
  return {
    ok: false,
    reason: `데스크탑 앱이 «${workdir}» 를 열고 있지 않습니다` +
      (open.length > 0 ? ` (지금 열린 폴더: ${open.join(' · ')})` : ''),
  }
}

/**
 * 닫힌 폴더에서 돌던 명령 — **닫힌 폴더별로** 묶는다(거절 문구에 그 폴더가 들어간다).
 *
 * 폴더 없는 명령(`mcp`·`browser`)은 여기 안 나온다. 옆 폴더의 세션도 안 나온다 —
 * 세션을 하나 더 열었다고 먼저 열린 세션의 일이 끊기면 안 된다.
 */
export function inClosedFolders(
  commands: Array<{ callId: string; root: string | null }>,
  closed: string[],
  isOpen: IsOpen,
): Map<string, string[]> {
  const out = new Map<string, string[]>()
  for (const c of commands) {
    if (!c.root || !isOpen(closed, c.root)) continue
    const list = out.get(c.root) ?? []
    list.push(c.callId)
    out.set(c.root, list)
  }
  return out
}

/* ── 프로세스 사이의 말 ─────────────────────────────────
 *
 * 한 채널에 세 가지 말이 오간다. 알림 본문은 Postgres 가 8000바이트에서 자르므로
 * **id 만** 싣는다 — 내용은 언제나 DB 에서 다시 읽는다. 그래서 알림 하나를 놓쳐도
 * 잃는 것은 «빨리 깨어날 기회» 뿐이다.
 */

export const SIGNAL_CHANNEL = 'waggle_broker'
/** 결과 알림 하나에 싣는 callId 수 — ULID 26자 × 100 이면 3KB 남짓이다. */
export const SIGNAL_IDS_PER_MESSAGE = 100

const Signal = z.discriminatedUnion('k', [
  /** 이 연결의 줄에 새 명령이 섰다 — 그 앱의 롱폴을 들고 있는 프로세스가 깨어난다. */
  z.object({ k: z.literal('cmd'), u: z.string().min(1), c: z.string().min(1) }).strict(),
  /** 이 명령들이 끝났다 — 기다리던 프로세스가 결과를 가져간다. */
  z.object({ k: z.literal('res'), ids: z.array(z.string().min(1)).min(1).max(SIGNAL_IDS_PER_MESSAGE) }).strict(),
  /** 이 사람의 연결이 바뀌었다(인사·작별·죽음) — 각 프로세스가 그 사람 줄만 다시 읽는다. */
  z.object({ k: z.literal('conn'), u: z.string().min(1) }).strict(),
])
export type Signal = z.infer<typeof Signal>

/** 보낼 말 → 알림 본문들. 결과 알림은 상한에 맞게 쪼갠다. */
export function encodeSignal(signal: Signal): string[] {
  if (signal.k !== 'res') return [JSON.stringify(signal)]
  const out: string[] = []
  for (let i = 0; i < signal.ids.length; i += SIGNAL_IDS_PER_MESSAGE) {
    out.push(JSON.stringify({ k: 'res', ids: signal.ids.slice(i, i + SIGNAL_IDS_PER_MESSAGE) }))
  }
  return out
}

/** 받은 본문 → 말. 모르는 모양은 `null` — 다른 판의 서버가 같은 채널에 있어도 죽지 않는다. */
export function decodeSignal(payload: string): Signal | null {
  try {
    const parsed = Signal.safeParse(JSON.parse(payload))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

/** 프로세스 안에서 «이 앱의 롱폴» 을 가리키는 열쇠. */
export function waiterKey(userId: string, connectionId: string): string {
  return `${userId}\u0000${connectionId}`
}

/**
 * 사다리에 새로 끼운 숫자들이 **기존 사다리를 깨지 않는가** — 시험이 이걸 본다.
 * 여기 두는 이유: 숫자를 고치는 사람이 이 파일을 열면 관계가 같이 보인다.
 */
export const RELAY_LADDER = {
  recheckMs: RECHECK_MS,
  pollCapMs: BROKER_POLL_CAP_MS,
  sweepMs: SWEEP_MS,
  staleMs: BROKER_STALE_MS,
  cacheRefreshMs: CACHE_REFRESH_MS,
  retainMs: RETAIN_MS,
} as const
