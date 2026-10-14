/**
 * 브로커 **전선 규약**이 서버와 앱의 판 차이를 견디는가.
 *
 * 서버와 앱은 따로 배포된다. 서버가 먼저 올라가면 옛 앱이 새 명령을 받고, 앱이 먼저
 * 올라가면 새 앱이 옛 서버의 명령을 받는다. 여기 있는 것은 둘 다에서 실제로 일이
 * 멈췄던 자리다:
 *
 *  ① 옛 앱이 모르는 op 하나를 받으면 **묶음 전체**를 「이해하지 못했습니다」로 버렸다 —
 *    같이 온 멀쩡한 명령까지 150초 뒤 「응답이 없습니다」로 죽었다.
 *  ② 서버가 「응답이 없습니다」로 포기한 명령을 앱이 몇 분 뒤에 그대로 실행했다 —
 *    실패로 보고된 쓰기가 파일을 바꿨다.
 */
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import {
  BROKER_CALL_TIMEOUT_MS,
  BrokerCommand,
  brokerDeadline,
  parseBrokerCommands,
} from '@waggle/contracts'

/* ── ① 명령은 하나씩 읽는다 ──────────────────────────────── */

test('모르는 op 는 그 명령만 실패로 돌아가고, 같이 온 명령은 산다 — 이게 원래 사고였다', () => {
  const got = parseBrokerCommands({
    commands: [
      { callId: 'a', op: 'read', args: { path: 'x' } },
      { callId: 'b', op: 'teleport', args: {} },
      { callId: 'c', op: 'write', args: { path: 'y', content: '' } },
    ],
  })

  assert.ok(got, '봉투는 멀쩡하다 — 통째로 버리면 안 된다')
  assert.deepEqual(got.commands.map((c) => c.callId), ['a', 'c'])
  assert.equal(got.rejected.length, 1)
  assert.equal(got.rejected[0]!.callId, 'b', '짝지을 수 있어야 서버가 150초를 기다리지 않는다')
  assert.equal(got.rejected[0]!.ok, false)
  assert.match(got.rejected[0]!.error ?? '', /teleport/, '무엇을 몰랐는지 말해야 사람이 앱을 새로 받는다')
})

test('callId 조차 없는 것은 돌려줄 곳이 없으니 센다', () => {
  const got = parseBrokerCommands({ commands: [{ op: 'read' }, null, 7] })

  assert.ok(got)
  assert.equal(got.commands.length, 0)
  assert.equal(got.rejected.length, 0)
  assert.equal(got.dropped, 3)
})

test('아는 op 인데 모양이 틀리면 «모르는 명령» 이라고 하지 않는다', () => {
  const got = parseBrokerCommands({ commands: [{ callId: 'a', op: 'read', budgetMs: -1 }] })

  assert.ok(got)
  assert.equal(got.rejected.length, 1)
  assert.doesNotMatch(got.rejected[0]!.error ?? '', /모르는 명령/)
})

test('봉투 자체가 깨졌으면 null — 서버와 앱이 아예 다른 말을 하고 있다', () => {
  assert.equal(parseBrokerCommands({ cmds: [] }), null)
  assert.equal(parseBrokerCommands('nope'), null)
})

test('재접속 신호는 그대로 전해진다', () => {
  assert.equal(parseBrokerCommands({ commands: [], reconnect: true })?.reconnect, true)
  assert.equal(parseBrokerCommands({ commands: [] })?.reconnect, false)
})

test('서버가 명령에 칸을 더해도 옛 앱이 명령을 거부하지 않는다', () => {
  // `budgetMs` 를 처음 보낸 날의 옛 앱이 이 자리였다. 명령이 `.strict()` 면 새 칸 하나로
  // 모든 명령이 「읽을 수 없는 모양」이 된다.
  const r = BrokerCommand.safeParse({ callId: 'a', op: 'read', args: {}, someday: 1 })
  assert.equal(r.success, true)
})

test('서버가 봉투에 칸을 더해도 읽는다', () => {
  assert.ok(parseBrokerCommands({ commands: [], someday: true }))
})

/* ── ② 서버가 포기한 명령은 돌리지 않는다 ─────────────────── */

test('남은 예산이 오면 앱은 받은 때부터 그만큼만 기다린다', () => {
  assert.equal(brokerDeadline(1_000, 5_000), 6_000)
  assert.equal(brokerDeadline(1_000, 0), 1_000, '이미 다 쓴 명령은 받자마자 마감이다')
})

test('옛 서버(예산 없음)면 받은 때부터 총 예산이다 — 그보다 오래 앉은 명령은 서버가 확실히 포기했다', () => {
  assert.equal(brokerDeadline(1_000, undefined), 1_000 + BROKER_CALL_TIMEOUT_MS)
})

test('남은 예산은 음수가 아니다', () => {
  assert.equal(BrokerCommand.safeParse({ callId: 'a', op: 'read', args: {}, budgetMs: 0 }).success, true)
  assert.equal(BrokerCommand.safeParse({ callId: 'a', op: 'read', args: {}, budgetMs: -5 }).success, false)
})
