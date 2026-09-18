/**
 * 브로커의 **줄 서기**를 지킨다.
 *
 * 여기 있는 것은 전부 한 가지 사고에서 나왔다 — 「AI 하나가 물고 있으면 그다음
 * 아무것도 안 돈다」. 원인은 셋이었고 셋 다 «따로 있는 숫자» 였다:
 *
 *  ① 앱의 폴 루프가 실행을 기다렸다 → 명령 하나가 나머지 전부를 굶겼다.
 *  ② 앱의 실행 상한(120초) > 서버의 죽음 판정(75초) → 오래 걸리는 명령은
 *    끝나기도 전에 연결째 버려졌다.
 *  ③ 색인이 파일 수(최대 4천)만큼 왕복했다 → 그동안 그 줄은 색인 차지였다.
 *
 * ②·③ 은 숫자의 관계라서 여기서 잡을 수 있다. ① 은 구조라서 못 잡는다 —
 * 대신 ② 의 사다리가 서 있는 한, 다시 결합하더라도 연결이 죽지는 않는다.
 */
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import {
  BROKER_CALL_TIMEOUT_MS,
  BROKER_EXEC_TIMEOUT_MS,
  BROKER_POLL_BATCH,
  BROKER_POLL_CAP_MS,
  BROKER_POLL_TIMEOUT_MS,
  BROKER_READ_MANY_CAP,
  BROKER_STALE_MS,
  BrokerResults,
} from '@waggle/contracts'
import { chunkReads, collectReads } from '../src/modules/broker/read-batch.ts'
import { closedSince, isOpen, openSet } from '../src/modules/code-session/paths.ts'

/* ── ② 예산 사다리 ─────────────────────────────────────── */

test('폴 요청 상한은 서버가 붙잡는 시간보다 길다', () => {
  assert.ok(
    BROKER_POLL_TIMEOUT_MS > BROKER_POLL_CAP_MS,
    '짧으면 앱이 「기다리는 중」을 매번 실패로 읽고 무한히 다시 건다',
  )
})

test('죽음 판정은 폴 요청 상한의 세 배 이상이다', () => {
  assert.ok(
    BROKER_STALE_MS >= BROKER_POLL_TIMEOUT_MS * 3,
    '연속으로 세 번 놓쳐야 죽었다고 한다 — 한 번 끊겼다고 연결을 버리면 안 된다',
  )
})

test('죽음 판정은 실행 상한보다 짧지 않다 — 이게 원래 사고였다', () => {
  assert.ok(
    BROKER_STALE_MS >= BROKER_EXEC_TIMEOUT_MS,
    '75초 < 120초 였다. 80초짜리 테스트 하나면 서버가 연결째 버렸다',
  )
})

test('명령 하나의 총 예산은 실행 상한보다 넉넉하다', () => {
  assert.ok(
    BROKER_CALL_TIMEOUT_MS > BROKER_EXEC_TIMEOUT_MS,
    '총 예산에는 줄 서기와 왕복이 함께 들어간다',
  )
  assert.ok(
    BROKER_CALL_TIMEOUT_MS - BROKER_EXEC_TIMEOUT_MS >= 20_000,
    '여유가 10초뿐이면 큐에서 조금만 기다려도 실행 도중에 포기당한다',
  )
  assert.ok(
    BROKER_CALL_TIMEOUT_MS > BROKER_STALE_MS,
    '연결이 끊긴 사실이 「응답이 없습니다」보다 먼저 도착해야 이유를 말할 수 있다',
  )
})

test('한 번에 받은 명령은 한 번에 돌려보낼 수 있다', () => {
  const results = (n: number) =>
    Array.from({ length: n }, (_, i) => ({ callId: `c${i}`, ok: true, data: null }))
  assert.equal(BrokerResults.safeParse({ results: results(BROKER_POLL_BATCH) }).success, true)
  assert.equal(
    BrokerResults.safeParse({ results: results(BROKER_POLL_BATCH + 1) }).success,
    false,
    '폴 묶음이 회신 상한보다 크면 결과를 나눠 보내야 하는데, 그 사실이 어디에도 안 적혀 있다',
  )
})

/* ── ③ 묶음 읽기 ───────────────────────────────────────── */

const paths = (n: number, prefix = 'f') => Array.from({ length: n }, (_, i) => `${prefix}${i}.ts`)

test('한 묶음이 앱의 상한을 넘지 않는다', () => {
  const calls = chunkReads(paths(500), new Map(paths(500).map((p) => [p, 100])))

  assert.ok(calls.length > 0)
  for (const c of calls) {
    assert.ok(
      c.length <= BROKER_READ_MANY_CAP,
      `앱은 ${BROKER_READ_MANY_CAP}개를 넘으면 말없이 잘라 낸다 — 그 파일들은 영영 안 읽힌다`,
    )
  }
  assert.equal(calls.flat().length, 500, '한 경로도 빠뜨리지 않는다')
})

test('4천 개를 파일 수만큼 왕복하지 않는다 — 이게 원래 사고였다', () => {
  const many = paths(4_000)
  const calls = chunkReads(many, new Map(many.map((p) => [p, 2_000])))

  assert.ok(calls.length <= 4_000 / BROKER_READ_MANY_CAP + 1, `왕복 ${calls.length}번`)
  assert.ok(calls.length < 100, `예전에는 4000번이었다 — 지금 ${calls.length}번`)
})

test('큰 파일이 몰리면 개수가 아니라 용량에서 끊는다', () => {
  const big = paths(40)
  // 한 개가 1MB — 개수 상한(64)에 닿기 훨씬 전에 용량 상한(2MB)이 먼저 온다.
  const calls = chunkReads(big, new Map(big.map((p) => [p, 1024 * 1024])))

  assert.ok(calls.length >= 20, `용량으로 끊어야 한다 — 지금 ${calls.length}묶음`)
  for (const c of calls) assert.ok(c.length <= 2, `한 묶음이 2MB 를 넘었다 (${c.length}개)`)
})

test('크기를 모르면 보수적으로 잡는다', () => {
  const calls = chunkReads(paths(100))

  for (const c of calls) {
    assert.ok(c.length <= 16, `크기를 모를 때는 16개씩 — 지금 ${c.length}개`)
  }
  assert.equal(calls.flat().length, 100)
})

test('혼자서 상한을 넘는 파일도 보내기는 한다', () => {
  const one = ['huge.bin']
  const calls = chunkReads(one, new Map([['huge.bin', 99 * 1024 * 1024]]))

  assert.deepEqual(calls, [one], '안 보내면 부르는 쪽에는 「없는 파일」로 보인다')
})

test('큰 파일 뒤에 오는 작은 파일이 그 묶음에 끌려들어 가지 않는다', () => {
  const calls = chunkReads(
    ['huge.bin', 'a.ts', 'b.ts'],
    new Map([['huge.bin', 99 * 1024 * 1024], ['a.ts', 100], ['b.ts', 100]]),
  )

  assert.deepEqual(calls, [['huge.bin'], ['a.ts', 'b.ts']])
})

test('못 읽은 파일은 결과에서 빠진다 — 빈 내용으로 채우지 않는다', () => {
  const got = collectReads(paths(3).map((p) => (p === 'f1.ts'
    ? { path: p, content: null }
    : { path: p, content: `내용:${p}` })))

  assert.equal(got.size, 2)
  assert.equal(got.has('f1.ts'), false, '못 읽은 것을 빈 문자열로 채우면 「빈 파일」과 구별되지 않는다')
  assert.equal(got.get('f0.ts'), '내용:f0.ts')
})

test('읽을 것이 없으면 묻지 않는다', () => {
  assert.deepEqual(chunkReads([]), [], '빈 묶음을 보내면 앱이 「읽을 경로가 없습니다」로 거절한다')
})

test('빈 파일은 빈 파일로 남는다 — 못 읽은 것과 다르다', () => {
  const got = collectReads([{ path: 'empty.ts', content: '' }])

  assert.equal(got.get('empty.ts'), '')
  assert.equal(got.has('empty.ts'), true)
})

/* ── ④ 열어 둔 폴더 ─────────────────────────────────────
 *
 * 이것도 같은 사고의 다른 얼굴이다 — 「AI 하나가 물고 있으면 그다음 아무것도
 * 안 돈다」. 다만 여기서 무는 것은 시간이 아니라 **폴더**였다.
 *
 * 연결이 폴더를 하나만 알았다. 그래서 에픽이 다른 세션을 번갈아 열면 그때마다
 * 폴더가 갈아 끼워졌고, 앞 세션에서 돌던 명령이 전부 버려졌다. 사람에게 보이는
 * 것은 「승인 폴더가 … 로 바뀌었습니다」 한 줄뿐이라, 자기가 방금 옆 세션을
 * 열어 본 것이 원인이라는 사실을 알 길이 없었다.
 */

test('세션을 하나 더 열어도 먼저 열린 폴더는 닫히지 않는다 — 이게 원래 사고였다', () => {
  const before = openSet(['/repo/a'])
  const after = openSet(['/repo/b', '/repo/a'])

  assert.deepEqual(closedSince(before, after), [], '더해진 것뿐인데 무언가 닫혔다면, 옆 세션의 일이 끊긴다')
  assert.equal(isOpen(after, '/repo/a'), true)
  assert.equal(isOpen(after, '/repo/b'), true)
})

test('목록에서 빠진 폴더만 닫힌 것으로 본다', () => {
  assert.deepEqual(closedSince(openSet(['/repo/a', '/repo/b']), openSet(['/repo/b'])), ['/repo/a'])
})

test('가장 최근에 연 폴더가 맨 앞이다 — 폴더를 안 정한 명령이 거기서 돈다', () => {
  assert.equal(openSet(['/repo/b', '/repo/a'])[0], '/repo/b')
})

test('같은 곳을 가리키는 두 이름은 한 폴더다', () => {
  const open = openSet(['/repo/a/', '/repo/a', '/repo/a//'])

  assert.deepEqual(open, ['/repo/a'], '두 벌로 들고 있으면 「열고 있는데 안 열고 있다」가 된다')
  assert.equal(isOpen(open, '/repo/a/'), true)
})

test('열지 않은 폴더는 열려 있다고 하지 않는다', () => {
  assert.equal(isOpen(openSet(['/repo/a']), '/repo/b'), false, '승인 경계가 여기서 무너지면 남의 폴더가 열린다')
  assert.equal(isOpen(openSet(['/repo/a']), '/repo/ab'), false, '앞부분이 같다고 같은 폴더가 아니다')
})

test('빈 줄은 폴더가 아니다', () => {
  assert.deepEqual(openSet(['', '   ', '/repo/a']), ['/repo/a'])
})
