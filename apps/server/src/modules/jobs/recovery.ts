/**
 * 재시작 복구의 **판정** — DB 도 잡 큐도 모른다. 들어온 사실만으로 정한다.
 *
 * 왜 따로 두나
 * ────────────
 * 「이 턴은 아직 누가 돌리고 있나」는 틀리면 양쪽으로 다 아프다.
 *  · 산 것을 죽었다고 보면 — 도는 턴이 「서버가 다시 시작되어 멈췄습니다」로 닫히고,
 *    그 뒤에도 루프는 계속 돌며 제안을 세운다. 사람은 닫힌 턴 아래 쌓이는 것을 본다.
 *  · 죽은 것을 산다고 보면 — 예전 그대로다. 「도는 중」이 영영 남고(6일짜리가 있었다),
 *    문서 세션은 «도는 턴이 있으면 새 턴을 받지 않는다» 때문에 세션째 막힌다.
 * 그래서 판정을 DB·큐 코드와 떼어 두고 단위 시험으로 지킨다(`test/jobs-recovery.unit.ts`).
 *
 * ⚠ 이 파일은 **아무것도 import 하지 않는다** — 단위 시험이 노드 타입 지우기로 바로 읽는다.
 */

/** pg-boss 잡 상태. 순서가 뜻을 가진다(created < retry < active < 끝난 것들). */
export type JobState = 'created' | 'retry' | 'active' | 'completed' | 'cancelled' | 'failed'

/** 판정에 쓰는 잡 한 건 — pg-boss 의 메타데이터에서 필요한 것만. */
export interface JobView {
  state: JobState
  createdOn: Date
  startedOn: Date | null
  /** 워커가 마지막으로 «아직 돈다» 고 적은 시각. 하트비트를 안 쓰는 큐는 비어 있다. */
  heartbeatOn: Date | null
  heartbeatSeconds: number | null
  /** 실패했으면 그 사유 — pg-boss 가 적은 것(시간 초과·하트비트 끊김·처리기 오류). */
  failure: string | null
}

/**
 * 하트비트를 **몇 번 놓쳐야** 죽은 것으로 보나.
 *
 * 한 번이면 DB 가 잠깐 느린 것만으로 산 턴을 닫는다. 워커는 주기의 절반마다 적으므로
 * (`heartbeatSeconds / 2`) 두 주기를 넘게 조용하면 그때는 정말 아무도 없다.
 */
export const HEARTBEAT_MISSES = 2

/** 서버(워커)가 내려가며 턴을 끝까지 못 돌렸다 — 잡이 없거나, 잡이 끊겼다. */
export const TURN_LOST = '서버가 다시 시작되어 멈췄습니다'
/** 잡이 시간 상한(`expireInSeconds`)을 넘겼다. */
export const TURN_TIMED_OUT = '실행 시간 상한을 넘겨 멈췄습니다'
/** 잡은 끝났는데 턴이 «도는 중» 으로 남았다 — 처리기가 턴을 닫기 전에 넘어졌다. */
export const TURN_UNCLOSED = '실행은 끝났지만 턴을 닫지 못했습니다'
/** 요약 잡이 몇 번을 실패해 더는 넣지 않는다. */
export const DIGEST_GAVE_UP = '여러 번 읽으려 했지만 끝내지 못했습니다 — «다시 읽기» 를 눌러 주세요.'

/** 이 잡을 지금 누가 돌리고 있거나 곧 돌릴 것인가. */
export function jobAlive(job: JobView, now: Date): boolean {
  // 줄에 서 있다 — 슬롯이 모자라 기다리는 것도 산 것이다
  if (job.state === 'created' || job.state === 'retry') return true
  if (job.state !== 'active') return false
  // 하트비트를 안 쓰는 큐는 시간 상한이 정한다 — 여기서는 산 것으로 둔다
  if (!job.heartbeatSeconds) return true
  const last = job.heartbeatOn ?? job.startedOn ?? job.createdOn
  return now.getTime() - last.getTime() <= job.heartbeatSeconds * 1000 * HEARTBEAT_MISSES
}

/** 같은 키에 잡이 여럿이면(다시 넣은 것) 가장 최근 것이 그 일의 마지막 모습이다. */
function latest(jobs: JobView[]): JobView | null {
  let pick: JobView | null = null
  for (const j of jobs) if (!pick || j.createdOn.getTime() > pick.createdOn.getTime()) pick = j
  return pick
}

/** 죽은 잡이 남긴 모습으로 사유를 고른다. 모르는 모양이면 «다시 시작됐다» 로 본다. */
function lostReason(job: JobView): string {
  if (job.state === 'completed') return TURN_UNCLOSED
  if (job.state === 'failed' && job.failure && /timed out|exceeded/i.test(job.failure)) return TURN_TIMED_OUT
  return TURN_LOST
}

export type TurnVerdict =
  | { kind: 'alive' }
  /** 잡이 아직 안 보이지만 방금 만든 턴이다 — 다음 차례에 다시 본다. */
  | { kind: 'wait' }
  | { kind: 'fail'; reason: string }

/**
 * `running` 인 턴 하나 — **닫을까?**
 *
 * 턴 잡은 다시 돌리지 않는다(`retryLimit: 0`). 반쯤 돈 턴을 처음부터 다시 돌리면 이미 낸
 * 편집 제안·명령·MCP 호출이 한 번 더 나간다. 그래서 복구가 할 수 있는 일은 **실패로 닫고
 * 이유를 남기는 것** 하나다 — 사람이 보고 다시 보낸다.
 */
export function judgeTurn(t: {
  createdAt: Date
  jobs: JobView[]
  /** 이 프로세스가 지금 이 턴을 돌리고 있다 — DB 가 뭐라 하든 산 것이다. */
  local: boolean
  now: Date
  /** 턴을 만든 뒤 잡이 보이기까지 기다려 주는 시간. */
  graceMs: number
}): TurnVerdict {
  if (t.local) return { kind: 'alive' }
  if (t.jobs.some((j) => jobAlive(j, t.now))) return { kind: 'alive' }
  const last = latest(t.jobs)
  if (!last) {
    return t.now.getTime() - t.createdAt.getTime() < t.graceMs ? { kind: 'wait' } : { kind: 'fail', reason: TURN_LOST }
  }
  return { kind: 'fail', reason: lostReason(last) }
}

export type PendingVerdict =
  | { kind: 'alive' }
  | { kind: 'requeue' }
  | { kind: 'give_up'; reason: string }

/**
 * 「읽는 중」(`pending`)에 묶인 요약 하나 — **다시 넣을까?**
 *
 * 요약은 다시 읽어도 되는 일이다(같은 칸을 덮어쓸 뿐이다). 그래서 산 잡이 없으면 다시 넣는다.
 * 다만 **끝없이 넣지는 않는다** — 잡 하나는 이미 제 안에서 재시도를 다 쓰고 실패한 것이라,
 * 그런 잡이 `maxFailed` 개 쌓였으면 무엇을 해도 같은 결과다. 그때는 실패로 적고 사람에게 넘긴다.
 */
export function judgePending(p: {
  jobs: JobView[]
  local: boolean
  now: Date
  /** 실패한 잡이 이만큼 쌓이면 그만 넣는다. `Infinity` 면 세지 않는다. */
  maxFailed: number
}): PendingVerdict {
  if (p.local) return { kind: 'alive' }
  if (p.jobs.some((j) => jobAlive(j, p.now))) return { kind: 'alive' }
  const failed = p.jobs.filter((j) => j.state === 'failed').length
  if (failed >= p.maxFailed) return { kind: 'give_up', reason: DIGEST_GAVE_UP }
  return { kind: 'requeue' }
}

/**
 * pg-boss 가 잡의 `output` 에 남긴 실패 사유를 글로.
 *
 * 모양이 한 가지가 아니다 — 시간 초과·하트비트는 `{ value: { message } }`, 처리기가 던진
 * 오류는 직렬화된 오류(`{ message, name, stack }`), 문자열을 던졌으면 `{ value: '…' }`.
 */
export function failureText(output: unknown): string | null {
  if (!output || typeof output !== 'object') return typeof output === 'string' ? output : null
  const o = output as { message?: unknown; value?: unknown }
  if (typeof o.message === 'string') return o.message
  if (typeof o.value === 'string') return o.value
  if (o.value && typeof o.value === 'object' && typeof (o.value as { message?: unknown }).message === 'string') {
    return (o.value as { message: string }).message
  }
  return null
}
