/**
 * 교환대를 **프로세스 밖으로** 옮기면서 생긴 판단들.
 *
 * 연결이 사람 하나에 줄 하나이던 때의 사고가 여기 있다 — 같은 사람이 앱을 두 대 켜면
 *  ① 두 앱이 한 줄을 나눠 가져가 A 의 폴더 명령을 B 가 받아 「그 폴더를 열고 있지 않습니다」로 거절했고,
 *  ② `hello` 가 서로의 폴더 목록을 덮었고,
 *  ③ 한쪽의 `bye` 가 둘 다 끊었다.
 * 그리고 표가 api 메모리에 있어서 worker 는 브로커를 부를 수 없었다. 그 사이를 잇는 알림이
 * 놓쳐져도 일이 멈추지 않는지(재확인 주기)도 숫자의 관계로 지킨다.
 */
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { BROKER_CALL_TIMEOUT_MS, BROKER_INSTANCE_HEADER, BrokerInstanceId } from '@waggle/contracts'
import {
  FOLDERLESS, RELAY_LADDER, ORPHAN_GRACE_MS, SIGNAL_IDS_PER_MESSAGE,
  budgetLeft, connectionIdOf, decodeSignal, encodeSignal, inClosedFolders, isLive,
  liveByRecency, openFolders, outcomeOf, routeCommand, waiterKey,
  type ConnView,
} from '../src/modules/broker/relay-rules.ts'
import { isOpen } from '../src/modules/code-session/paths.ts'

const NOW = 1_000_000_000
const conn = (id: string, workdirs: string[], agoMs: number): ConnView => ({ id, workdirs, lastPollAt: NOW - agoMs })

/* ── 어느 앱의 줄인가 ─────────────────────────────────── */

test('같은 폴더를 연 앱이 둘이면 가장 최근에 폴한 쪽으로 간다', () => {
  const r = routeCommand([conn('laptop', ['/w/a'], 20_000), conn('desk', ['/w/a'], 1_000)], 'read', '/w/a', NOW, isOpen)
  assert.deepEqual(r, { ok: true, connectionId: 'desk', root: '/w/a' })
})

test('그 폴더를 연 앱에만 간다 — 다른 폴더만 연 앱이 더 최근이어도 — 이게 원래 사고였다', () => {
  const r = routeCommand([conn('desk', ['/w/b'], 0), conn('laptop', ['/w/a'], 30_000)], 'exec', '/w/a', NOW, isOpen)
  assert.ok(r.ok, '한 줄을 나눠 가지던 때는 B 가 받아 「열고 있지 않습니다」로 거절했다')
  assert.equal(r.connectionId, 'laptop')
})

test('macOS 심링크 경로도 같은 폴더로 친다', () => {
  const r = routeCommand([conn('a', ['/private/tmp/repo'], 0)], 'read', '/tmp/repo', NOW, isOpen)
  assert.ok(r.ok)
  assert.equal(r.connectionId, 'a')
})

test('죽은 연결로는 보내지 않는다', () => {
  const r = routeCommand([conn('ghost', ['/w/a'], 10 * 60_000), conn('alive', ['/w/a'], 60_000)], 'read', '/w/a', NOW, isOpen)
  assert.ok(r.ok)
  assert.equal(r.connectionId, 'alive', '꺼진 앱의 줄로 가면 2분 반을 기다린 뒤 「응답이 없습니다」로 죽는다')
})

test('살아 있는 앱이 없으면 «연결 없음»', () => {
  assert.deepEqual(routeCommand([], 'read', '/w/a', NOW, isOpen), { ok: false, reason: '연결 없음' })
  assert.deepEqual(routeCommand([conn('ghost', ['/w/a'], 10 * 60_000)], 'read', '/w/a', NOW, isOpen), { ok: false, reason: '연결 없음' })
})

test('아무 앱도 그 폴더를 안 열었으면 거는 자리에서 말한다 — 열린 폴더와 함께', () => {
  const r = routeCommand([conn('a', ['/w/b'], 0), conn('b', ['/w/c', '/w/b'], 5_000)], 'write', '/w/a', NOW, isOpen)
  assert.equal(r.ok, false)
  assert.ok(!r.ok)
  assert.match(r.reason, /«\/w\/a» 를 열고 있지 않습니다/)
  assert.match(r.reason, /\/w\/b · \/w\/c/, '두 앱의 폴더를 한 번씩 — 겹친 /w/b 는 한 번')
})

test('폴더를 안 준 호출은 가장 최근에 폴한 앱의 가장 최근 폴더로', () => {
  const r = routeCommand([conn('old', ['/w/x'], 9_000), conn('new', ['/w/y', '/w/z'], 1_000)], 'tree', null, NOW, isOpen)
  assert.deepEqual(r, { ok: true, connectionId: 'new', root: '/w/y' })
})

test('폴더가 뜻 없는 일은 폴더를 붙이지 않고 가장 최근 앱으로', () => {
  for (const op of FOLDERLESS) {
    const r = routeCommand([conn('a', ['/w/a'], 9_000), conn('b', ['/w/b'], 1_000)], op, '/w/a', NOW, isOpen)
    assert.deepEqual(r, { ok: true, connectionId: 'b', root: null }, `${op} 에 세션 폴더를 붙이면 그 폴더가 닫힐 때 거절당한다`)
  }
})

test('같은 시각이면 매번 같은 앱으로 — 판정이 흔들리지 않는다', () => {
  const a = routeCommand([conn('b', ['/w'], 0), conn('a', ['/w'], 0)], 'read', '/w', NOW, isOpen)
  const b = routeCommand([conn('a', ['/w'], 0), conn('b', ['/w'], 0)], 'read', '/w', NOW, isOpen)
  assert.deepEqual(a, b)
})

/* ── 화면이 보는 그림 ─────────────────────────────────── */

test('열린 폴더는 가장 최근 앱의 것부터, 같은 곳은 한 번', () => {
  const open = openFolders([conn('old', ['/w/x', '/w/y'], 9_000), conn('new', ['/w/y/', '/w/z'], 1_000)], NOW, isOpen)
  assert.deepEqual(open, ['/w/y/', '/w/z', '/w/x'])
})

test('열린 폴더의 맨 앞이 폴더 없는 명령이 실제로 가는 곳과 같다', () => {
  const conns = [conn('a', ['/w/p', '/w/q'], 3_000), conn('b', ['/w/r'], 2_000)]
  const r = routeCommand(conns, 'read', null, NOW, isOpen)
  assert.ok(r.ok)
  assert.equal(r.root, openFolders(conns, NOW, isOpen)[0], '화면이 「지금 이 폴더」라고 말한 곳과 명령이 도는 곳이 다르면 안 된다')
})

test('죽은 앱의 폴더는 그림에 없다', () => {
  assert.deepEqual(openFolders([conn('ghost', ['/w/x'], 10 * 60_000)], NOW, isOpen), [])
})

test('살아 있음의 경계 — 120초까지는 산다', () => {
  assert.equal(isLive(NOW - 120_000, NOW), true)
  assert.equal(isLive(NOW - 120_001, NOW), false)
  assert.deepEqual(liveByRecency([conn('x', [], 120_001), conn('y', [], 0)], NOW).map((c) => c.id), ['y'])
})

/* ── 닫힌 폴더 ────────────────────────────────────────── */

test('닫힌 폴더의 명령만 고른다 — 옆 폴더·폴더 없는 명령은 산다', () => {
  const got = inClosedFolders([
    { callId: '1', root: '/w/a' },
    { callId: '2', root: '/w/b' },
    { callId: '3', root: null },
    { callId: '4', root: '/private/tmp/c' },
  ], ['/w/a', '/tmp/c'], isOpen)
  assert.deepEqual([...got.entries()], [['/w/a', ['1']], ['/private/tmp/c', ['4']]])
})

/* ── 앱 한 대 = 연결 하나 · 옛 앱 호환 ─────────────────── */

test('헤더가 없으면 옛 앱 — 사람 id 가 곧 연결 id (예전 동작)', () => {
  assert.equal(connectionIdOf('u1', undefined), 'u1')
  assert.equal(connectionIdOf('u1', ''), 'u1')
})

test('헤더가 있으면 앱마다 다른 줄', () => {
  assert.equal(connectionIdOf('u1', '6f1c2b9e-1d2a-4f0b-9a71-3b9e4c2d1a00'), '6f1c2b9e-1d2a-4f0b-9a71-3b9e4c2d1a00')
  assert.equal(connectionIdOf('u1', ['app-0001', 'app-0002']), 'app-0001', '헤더가 둘이면 첫 것')
})

test('모양이 틀린 앱 id 는 옛 앱으로 치지 않는다 — 같은 사람의 옛 앱 줄에 섞이지 않게', () => {
  assert.equal(connectionIdOf('u1', 'short'), null)
  assert.equal(connectionIdOf('u1', 'has space here'), null)
  assert.equal(connectionIdOf('u1', 'x'.repeat(65)), null)
})

test('앱이 만드는 id(randomUUID)는 규약의 모양을 지난다', () => {
  assert.equal(BrokerInstanceId.safeParse(crypto.randomUUID()).success, true)
  assert.equal(BROKER_INSTANCE_HEADER, BROKER_INSTANCE_HEADER.toLowerCase(), 'Fastify 는 헤더 이름을 소문자로 준다')
})

/* ── 결말 ─────────────────────────────────────────────── */

test('서버가 거둔 것·시간이 지난 것은 «브로커 없음», 앱이 못 한 것은 앱의 말 그대로', () => {
  assert.deepEqual(outcomeOf('done', null, 'read'), { ok: true })
  assert.deepEqual(outcomeOf('failed', '작업공간 밖의 경로입니다', 'read'), { ok: false, unavailable: false, message: '작업공간 밖의 경로입니다' })
  assert.deepEqual(outcomeOf('dropped', '승인 폴더 /w 가 닫혔습니다', 'read'), { ok: false, unavailable: true, message: '승인 폴더 /w 가 닫혔습니다' })
  assert.deepEqual(outcomeOf('expired', null, 'exec'), { ok: false, unavailable: true, message: 'exec 응답이 없습니다' })
})

test('남은 예산은 음수가 아니다 — 줄에서 기다린 만큼 줄어 있다', () => {
  assert.equal(budgetLeft(NOW + 5_000, NOW), 5_000)
  assert.equal(budgetLeft(NOW - 1, NOW), 0)
})

/* ── 프로세스 사이의 말 ─────────────────────────────────── */

test('알림은 되읽힌다', () => {
  for (const s of [
    { k: 'cmd', u: 'u1', c: 'app-0001' },
    { k: 'conn', u: 'u1' },
    { k: 'res', ids: ['01J0000000000000000000000A'] },
  ] as const) {
    const [payload, ...rest] = encodeSignal(s)
    assert.equal(rest.length, 0)
    assert.deepEqual(decodeSignal(payload!), s)
  }
})

test('결과 알림은 Postgres 상한(8000바이트) 안으로 쪼갠다', () => {
  const ids = Array.from({ length: 250 }, (_, i) => `01J${String(i).padStart(23, '0')}`)
  const parts = encodeSignal({ k: 'res', ids })
  assert.equal(parts.length, Math.ceil(250 / SIGNAL_IDS_PER_MESSAGE))
  for (const p of parts) assert.ok(Buffer.byteLength(p) < 8_000, `${Buffer.byteLength(p)}바이트 — 넘치면 NOTIFY 가 통째로 실패한다`)
  assert.deepEqual(parts.flatMap((p) => (decodeSignal(p) as { ids: string[] }).ids), ids, '한 id 도 잃지 않는다')
})

test('모르는 말은 버린다 — 다른 판의 서버가 같은 채널에 있어도 죽지 않는다', () => {
  assert.equal(decodeSignal('nope'), null)
  assert.equal(decodeSignal('{"k":"teleport"}'), null)
  assert.equal(decodeSignal('{"k":"cmd","u":"u1"}'), null)
  assert.equal(decodeSignal('{"k":"res","ids":[]}'), null)
})

test('롱폴 열쇠는 사람과 앱을 섞지 않는다', () => {
  assert.notEqual(waiterKey('ab', 'c'), waiterKey('a', 'bc'))
})

/* ── 사다리 ────────────────────────────────────────────── */

test('알림을 놓쳐도 롱폴 한 바퀴를 통째로 기다리지 않는다', () => {
  assert.ok(RELAY_LADDER.recheckMs * 5 <= RELAY_LADDER.pollCapMs, '재확인이 폴 상한에 가까우면 사람에게는 「AI 가 25초씩 멈춘다」로 보인다')
})

test('죽은 연결은 판정 뒤 금방 거둔다', () => {
  assert.ok(RELAY_LADDER.sweepMs * 4 <= RELAY_LADDER.staleMs)
})

test('연결 그림은 죽음 판정보다 훨씬 자주 새로 읽는다', () => {
  assert.ok(RELAY_LADDER.cacheRefreshMs * 10 <= RELAY_LADDER.staleMs, '그림이 늦으면 붙은 앱을 「꺼져 있다」고 말한다')
})

test('주인 없는 명령은 지우기 전에 먼저 «시간 지남» 으로 알린다', () => {
  // 청소는 마감 기준이다: 마감 + 여유 → expired(기다리던 쪽이 이유를 받는다), 마감 + 보관 → 삭제.
  // 순서가 뒤집히면 다른 프로세스의 호출이 「응답이 없습니다」 대신 아무 말 없이 사라진 행을 찾는다.
  assert.ok(RELAY_LADDER.retainMs > ORPHAN_GRACE_MS + RELAY_LADDER.sweepMs * 2)
  assert.ok(RELAY_LADDER.retainMs >= BROKER_CALL_TIMEOUT_MS, '끝난 행이 명령 하나의 총 예산만큼은 남아 있어야 늦게 온 쪽이 볼 수 있다')
})
