/**
 * 로그인 시도 제한이 **막아야 할 것은 막고, 막지 말아야 할 것은 안 막는가.**
 *
 * 틀리면 둘 중 하나다 — 비밀번호를 끝없이 넣어 볼 수 있거나(안 막음),
 * 한 프록시 뒤의 팀이 아침에 다 같이 로그인하다 잠긴다(잘못 막음).
 * 시각은 시험이 정한다(`now` 인자) — 기다리지 않는다.
 */
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { LoginThrottle, type LoginRules } from '../src/modules/auth/login-throttle.ts'

const RULES: LoginRules = {
  id: { max: 3, windowMs: 60_000 },
  ip: { max: 5, windowMs: 60_000 },
}

/** 틀린 시도 하나 — 세고, 틀렸다고 알린다. 막혔으면 남은 ms. */
function miss(t: LoginThrottle, loginId: string, ip: string | undefined, now: number): number {
  const wait = t.take({ loginId, ip }, now)
  if (wait === 0) t.settle({ loginId, ip }, false, now)
  return wait
}

function hit(t: LoginThrottle, loginId: string, ip: string | undefined, now: number): number {
  const wait = t.take({ loginId, ip }, now)
  if (wait === 0) t.settle({ loginId, ip }, true, now)
  return wait
}

test('한 아이디를 정한 횟수만큼 틀리면 창이 끝날 때까지 막는다', () => {
  const t = new LoginThrottle(RULES)
  assert.equal(miss(t, 'admin', '10.0.0.1', 0), 0)
  assert.equal(miss(t, 'admin', '10.0.0.1', 1_000), 0)
  assert.equal(miss(t, 'admin', '10.0.0.1', 2_000), 0)
  // 네 번째는 막힌다 — 남은 시간은 첫 실패에서 잰 창의 끝까지
  assert.equal(t.take({ loginId: 'admin', ip: '10.0.0.1' }, 10_000), 50_000)
  // 막힌 동안 맞는 비밀번호여도 막힌다 — 그래야 넣어 보기가 끝까지 막힌다
  assert.equal(hit(t, 'admin', '10.0.0.1', 30_000), 30_000)
  // 창이 끝나면 다시 된다
  assert.equal(hit(t, 'admin', '10.0.0.1', 60_000), 0)
})

test('막힌 동안의 시도는 창을 늘리지 않는다', () => {
  const t = new LoginThrottle(RULES)
  for (let i = 0; i < 3; i++) miss(t, 'lead', undefined, 0)
  for (let s = 1; s < 60; s++) assert.ok(miss(t, 'lead', undefined, s * 1_000) > 0)
  assert.equal(miss(t, 'lead', undefined, 60_000), 0)
})

test('주소를 바꿔 가며 넣어도 아이디 칸에서 걸린다', () => {
  const t = new LoginThrottle(RULES)
  assert.equal(miss(t, 'member', '1.1.1.1', 0), 0)
  assert.equal(miss(t, 'member', '2.2.2.2', 0), 0)
  assert.equal(miss(t, 'member', '3.3.3.3', 0), 0)
  assert.ok(miss(t, 'member', '4.4.4.4', 0) > 0)
})

test('한 주소에서 여러 아이디를 번갈아 넣으면 주소 칸에서 걸린다', () => {
  const t = new LoginThrottle(RULES)
  for (let i = 0; i < 5; i++) assert.equal(miss(t, `user${i}`, '9.9.9.9', 0), 0)
  assert.ok(miss(t, 'user9', '9.9.9.9', 0) > 0)
  // 다른 주소의 사람은 상관없다
  assert.equal(miss(t, 'user9', '8.8.8.8', 0), 0)
})

test('맞으면 그 아이디의 숫자를 지운다', () => {
  const t = new LoginThrottle(RULES)
  miss(t, 'admin', undefined, 0)
  miss(t, 'admin', undefined, 0)
  assert.equal(hit(t, 'admin', undefined, 0), 0)
  // 지워졌으니 다시 세 번까지 틀릴 수 있다
  for (let i = 0; i < 3; i++) assert.equal(miss(t, 'admin', undefined, 0), 0)
  assert.ok(miss(t, 'admin', undefined, 0) > 0)
})

test('주소 칸은 성공을 세지 않는다 — 한 프록시 뒤의 팀이 다 같이 들어와도 안 막힌다', () => {
  const t = new LoginThrottle(RULES)
  for (let i = 0; i < 20; i++) assert.equal(hit(t, `user${i}`, '10.0.0.254', 0), 0)
  // 그 주소에서 틀린 것만 쌓인다
  for (let i = 0; i < 5; i++) assert.equal(miss(t, `typo${i}`, '10.0.0.254', 0), 0)
  assert.ok(miss(t, 'typo9', '10.0.0.254', 0) > 0)
})

test('결과를 보기 전에 센다 — 동시에 쏟아 넣어도 정한 횟수까지만 통과한다', () => {
  const t = new LoginThrottle(RULES)
  // 아무것도 settle 하지 않은 채 몰아서 take — 동시에 들어온 요청들이다
  const passed = Array.from({ length: 50 }, () => t.take({ loginId: 'admin' }, 0)).filter((w) => w === 0).length
  assert.equal(passed, 3)
})

test('아이디는 대소문자·앞뒤 공백을 가리지 않고 한 칸으로 센다', () => {
  const t = new LoginThrottle(RULES)
  miss(t, 'Admin', undefined, 0)
  miss(t, ' admin', undefined, 0)
  miss(t, 'ADMIN ', undefined, 0)
  assert.ok(miss(t, 'admin', undefined, 0) > 0)
})

test('지어낸 주소가 쏟아져도 칸 수는 상한을 넘지 않는다', () => {
  const t = new LoginThrottle(RULES, 100)
  for (let i = 0; i < 1_000; i++) miss(t, `u${i}`, `ip-${i}`, i)
  assert.ok(t.size <= 100, `칸 수: ${t.size}`)
})
