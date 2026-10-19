/**
 * 재시작 복구의 **판정**과 잡 큐의 **성질** — 스택 없이 돈다.
 *
 * 지키는 것은 넷이다.
 *
 *  ① 잡이 살아 있는가는 상태 + 하트비트로 본다. 줄에 선 것(슬롯이 모자라 기다리는 것)도 산 것이다.
 *  ② «도는 중» 인 턴은 **산 잡이 없을 때만** 닫는다 — 이 프로세스가 돌리는 중이면 DB 가 뭐라 하든 둔다.
 *     닫는 사유는 잡이 남긴 모습으로 고른다(다시 시작됨 · 시간 상한 · 끝났는데 안 닫힘).
 *  ③ «읽는 중» 인 요약은 산 잡이 없으면 다시 넣되, 실패한 잡이 쌓이면 그만 넣는다.
 *  ④ 턴 큐는 **다시 돌리지 않고**(반쯤 돈 턴을 다시 돌리면 제안·명령이 두 번 나간다) 같은 턴이
 *     두 번 줄에 서지 않는다. 산 턴이 시간 상한에 닫히지 않게 상한은 하트비트보다 훨씬 길다.
 */
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import {
  DIGEST_GAVE_UP,
  HEARTBEAT_MISSES,
  TURN_LOST,
  TURN_TIMED_OUT,
  TURN_UNCLOSED,
  failureText,
  jobAlive,
  judgePending,
  judgeTurn,
  type JobView,
} from '../src/modules/jobs/recovery.ts'
import { QUEUES } from '../src/modules/jobs/queues.ts'

const NOW = new Date('2026-10-20T12:00:00Z')
const ago = (ms: number) => new Date(NOW.getTime() - ms)

function job(over: Partial<JobView> = {}): JobView {
  return {
    state: 'active',
    createdOn: ago(10 * 60_000),
    startedOn: ago(9 * 60_000),
    heartbeatOn: ago(10_000),
    heartbeatSeconds: 60,
    failure: null,
    ...over,
  }
}

const GRACE = 2 * 60_000
const turn = (jobs: JobView[], over: { local?: boolean; createdAt?: Date } = {}) =>
  judgeTurn({ createdAt: over.createdAt ?? ago(30 * 60_000), jobs, local: over.local ?? false, now: NOW, graceMs: GRACE })

/* ── ① 잡이 살아 있는가 ───────────────────────────────── */

test('① 줄에 선 잡은 산 것이다 — 슬롯이 모자라 기다리는 것도', () => {
  assert.equal(jobAlive(job({ state: 'created', startedOn: null, heartbeatOn: null }), NOW), true)
  assert.equal(jobAlive(job({ state: 'retry', heartbeatOn: null }), NOW), true)
})

test('① 도는 잡은 하트비트가 두 주기 안에 있어야 산 것이다', () => {
  const limit = 60 * 1000 * HEARTBEAT_MISSES
  assert.equal(jobAlive(job({ heartbeatOn: ago(limit - 1_000) }), NOW), true)
  assert.equal(jobAlive(job({ heartbeatOn: ago(limit + 1_000) }), NOW), false)
  // 한 번도 안 적었으면 시작 시각부터 잰다 — 막 집어 든 잡을 죽었다고 보지 않는다
  assert.equal(jobAlive(job({ heartbeatOn: null, startedOn: ago(30_000) }), NOW), true)
  assert.equal(jobAlive(job({ heartbeatOn: null, startedOn: ago(limit + 1_000) }), NOW), false)
})

test('① 하트비트를 안 쓰는 큐의 도는 잡은 시간 상한에 맡긴다 — 여기서는 산 것이다', () => {
  assert.equal(jobAlive(job({ heartbeatSeconds: null, heartbeatOn: null, startedOn: ago(3_600_000) }), NOW), true)
})

test('① 끝난 잡은 산 것이 아니다', () => {
  for (const state of ['completed', 'failed', 'cancelled'] as const) {
    assert.equal(jobAlive(job({ state, heartbeatOn: ago(1_000) }), NOW), false, state)
  }
})

/* ── ② 도는 턴 — 닫을까 ───────────────────────────────── */

test('② 이 프로세스가 돌리는 턴은 DB 가 뭐라 하든 닫지 않는다', () => {
  // 하트비트가 늦게 적힌 순간에도 — 루프는 살아 있다
  assert.deepEqual(turn([job({ heartbeatOn: ago(10 * 60_000) })], { local: true }), { kind: 'alive' })
  assert.deepEqual(turn([], { local: true }), { kind: 'alive' })
})

test('② 산 잡이 하나라도 있으면 둔다', () => {
  assert.deepEqual(turn([job()]), { kind: 'alive' })
  assert.deepEqual(turn([job({ state: 'failed', createdOn: ago(20 * 60_000) }), job({ state: 'created' })]), { kind: 'alive' })
})

test('② 잡이 없으면 — 방금 만든 턴은 기다리고, 오래된 턴은 «다시 시작됨» 으로 닫는다', () => {
  assert.deepEqual(turn([], { createdAt: ago(GRACE - 1_000) }), { kind: 'wait' })
  assert.deepEqual(turn([], { createdAt: ago(GRACE + 1_000) }), { kind: 'fail', reason: TURN_LOST })
})

test('② 죽은 잡이 남긴 모습으로 사유를 고른다', () => {
  // 워커가 죽어 하트비트가 끊겼다 — 아직 pg-boss 가 실패로 적기 전
  assert.deepEqual(turn([job({ heartbeatOn: ago(10 * 60_000) })]), { kind: 'fail', reason: TURN_LOST })
  // pg-boss 가 적은 것
  assert.deepEqual(turn([job({ state: 'failed', failure: 'job heartbeat timeout' })]), { kind: 'fail', reason: TURN_LOST })
  assert.deepEqual(turn([job({ state: 'failed', failure: 'pg-boss shut down while active' })]), { kind: 'fail', reason: TURN_LOST })
  assert.deepEqual(turn([job({ state: 'failed', failure: 'job timed out' })]), { kind: 'fail', reason: TURN_TIMED_OUT })
  assert.deepEqual(turn([job({ state: 'failed', failure: 'handler execution exceeded 7200s' })]), { kind: 'fail', reason: TURN_TIMED_OUT })
  assert.deepEqual(turn([job({ state: 'cancelled' })]), { kind: 'fail', reason: TURN_LOST })
  // 처리기는 끝났는데 턴이 «도는 중» — 닫기 전에 넘어졌다
  assert.deepEqual(turn([job({ state: 'completed' })]), { kind: 'fail', reason: TURN_UNCLOSED })
})

test('② 잡이 여럿이면 가장 최근 것이 사유를 정한다', () => {
  const old = job({ state: 'completed', createdOn: ago(50 * 60_000) })
  const fresh = job({ state: 'failed', failure: 'job timed out', createdOn: ago(5 * 60_000) })
  assert.deepEqual(turn([old, fresh]), { kind: 'fail', reason: TURN_TIMED_OUT })
  assert.deepEqual(turn([fresh, old]), { kind: 'fail', reason: TURN_TIMED_OUT })
})

/* ── ③ 읽는 중인 요약 — 다시 넣을까 ─────────────────────── */

const pending = (jobs: JobView[], over: { local?: boolean; maxFailed?: number } = {}) =>
  judgePending({ jobs, local: over.local ?? false, now: NOW, maxFailed: over.maxFailed ?? 3 })

test('③ 누가 읽고 있거나 줄에 있으면 두고, 아무도 없으면 다시 넣는다', () => {
  assert.deepEqual(pending([job({ state: 'created' })]), { kind: 'alive' })
  assert.deepEqual(pending([], { local: true }), { kind: 'alive' })
  // 넣다 실패했거나(잡 없음) 읽던 워커가 죽었다
  assert.deepEqual(pending([]), { kind: 'requeue' })
  assert.deepEqual(pending([job({ heartbeatOn: ago(10 * 60_000) })]), { kind: 'requeue' })
  // 잡은 끝났는데 행이 «읽는 중» — 다른 길(«다시 읽기»)이 다시 묶었을 수 있다. 다시 읽어도 해가 없다
  assert.deepEqual(pending([job({ state: 'completed' })]), { kind: 'requeue' })
})

test('③ 실패한 잡이 쌓이면 그만 넣고 사람에게 넘긴다', () => {
  const failed = () => job({ state: 'failed', failure: 'boom' })
  assert.deepEqual(pending([failed(), failed()]), { kind: 'requeue' })
  assert.deepEqual(pending([failed(), failed(), failed()]), { kind: 'give_up', reason: DIGEST_GAVE_UP })
  // 세지 않기로 한 자리(뜰 때 «실패한 것 다시 집기»)는 몇 번이든 넣는다
  assert.deepEqual(pending([failed(), failed(), failed(), failed()], { maxFailed: Infinity }), { kind: 'requeue' })
})

/* ── 실패 사유 읽기 ─────────────────────────────────────── */

test('pg-boss 가 남긴 실패 사유를 모양과 상관없이 읽는다', () => {
  assert.equal(failureText({ value: { message: 'job timed out' } }), 'job timed out')
  assert.equal(failureText({ message: 'boom', name: 'Error', stack: '…' }), 'boom')
  assert.equal(failureText({ value: 'pg-boss shut down while active' }), 'pg-boss shut down while active')
  assert.equal(failureText('plain'), 'plain')
  assert.equal(failureText(null), null)
  assert.equal(failureText({ value: 3 }), null)
})

/* ── ④ 큐의 성질 ────────────────────────────────────────── */

test('④ 턴 큐는 다시 돌리지 않고, 같은 턴이 두 번 줄에 서지 않는다', () => {
  for (const name of ['code-session.turn', 'doc-session.turn'] as const) {
    assert.equal(QUEUES[name].retryLimit, 0, name)
    assert.equal(QUEUES[name].policy, 'exclusive', name)
    assert.ok((QUEUES[name].heartbeatSeconds ?? 0) >= 10, `${name} — 죽은 워커는 하트비트로 안다`)
  }
  // 규칙도 다시 돌리지 않는다 — 코멘트 액션이 두 번 달린다
  assert.equal(QUEUES['automation.rule'].retryLimit, 0)
})

test('④ 요약 큐는 다시 돌려도 되고, 한 번에 하나씩 읽는다', () => {
  for (const name of ['attachment.digest', 'knowledge.doc-digest'] as const) {
    assert.ok(QUEUES[name].retryLimit > 0, name)
    assert.equal(QUEUES[name].policy, 'exclusive', name)
    assert.equal(QUEUES[name].concurrency, 1, name)
  }
})

test('④ 시간 상한은 pg-boss 의 범위 안이고, 하트비트로 죽음을 아는 시간보다 훨씬 길다', () => {
  for (const [name, spec] of Object.entries(QUEUES)) {
    assert.ok(spec.expireInSeconds >= 1 && spec.expireInSeconds < 24 * 3_600, `${name} — 24시간 미만`)
    assert.ok(spec.concurrency >= 1, name)
    if (spec.heartbeatSeconds !== undefined) {
      assert.ok(spec.heartbeatSeconds >= 10, `${name} — pg-boss 하한`)
      assert.ok(spec.heartbeatSeconds * HEARTBEAT_MISSES * 10 <= spec.expireInSeconds, `${name} — 상한이 하트비트보다 넉넉해야 산 턴이 닫히지 않는다`)
    }
  }
})
