/**
 * 훅 — **뒤에서는 못 막는가**가 요점이다.
 *
 * 「뒤에서도 막을 수 있다」고 하면 파일을 쓴 다음 「막았다」고 말하는 훅이 생긴다.
 * 일어난 일을 안 일어났다고 말하는 것이다.
 */
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { matches, parseHooks, readHookOutput } from '../src/modules/code-session/hooks.ts'

test('matcher 로 도구를 고른다', () => {
  const h = { event: 'PreToolUse' as const, command: 'x' }
  assert.equal(matches(h, 'edit_file'), true, 'matcher 가 없으면 전부')
  assert.equal(matches({ ...h, matcher: 'edit_file' }, 'edit_file'), true)
  assert.equal(matches({ ...h, matcher: 'edit_file' }, 'read_file'), false)
  assert.equal(matches({ ...h, matcher: 'edit_file|propose_command' }, 'propose_command'), true)
  assert.equal(matches({ ...h, matcher: '*' }, '아무거나'), true)
})

test('종료 코드 2 는 막으라는 뜻', () => {
  const v = readHookOutput(2, '', 'PreToolUse')
  assert.equal(v.blocked, true)
  assert.match(v.reason ?? '', /막았습니다/)
})

test('JSON 으로 사유와 고친 인자를 준다', () => {
  const v = readHookOutput(0, '{"decision":"deny","reason":"티켓 번호가 없습니다"}', 'PreToolUse')
  assert.equal(v.blocked, true)
  assert.equal(v.reason, '티켓 번호가 없습니다')

  const u = readHookOutput(0, '{"updatedArgs":{"path":"src/a.ts"}}', 'PreToolUse')
  assert.equal(u.blocked, false)
  assert.deepEqual(u.updatedArgs, { path: 'src/a.ts' })
})

test('막을 때는 인자를 고치지 않는다 — 둘 다는 뜻이 모호하다', () => {
  const v = readHookOutput(2, '{"updatedArgs":{"path":"x"}}', 'PreToolUse')
  assert.equal(v.blocked, true)
  assert.equal(v.updatedArgs, null)
})

test('PostToolUse 는 막지 못한다 — 이미 일어난 일이다', () => {
  const v = readHookOutput(2, '{"decision":"deny","reason":"안 돼"}', 'PostToolUse')
  assert.equal(v.blocked, false, '종료 코드 2 여도 막히지 않는다')
  assert.equal(v.message, '안 돼', '대신 말은 전해진다')
})

test('JSON 이 아니어도 오류가 아니다 — 로그만 찍는 훅이 흔하다', () => {
  const v = readHookOutput(0, '포매터를 돌렸습니다\n', 'PostToolUse')
  assert.equal(v.blocked, false)
  assert.equal(v.message, '포매터를 돌렸습니다')
})

test('통과하는 훅은 아무것도 바꾸지 않는다', () => {
  const v = readHookOutput(0, '', 'PreToolUse')
  assert.deepEqual(v, { blocked: false, reason: null, updatedArgs: null, message: null })
})

test('훅 파일이 깨져도 세션이 멎지 않는다', () => {
  const r = parseHooks('{깨진 JSON')
  assert.deepEqual(r.hooks, [])
  assert.match(r.error ?? '', /읽지 못했습니다/)
})

test('command 없는 훅만 버린다', () => {
  const r = parseHooks('{"PreToolUse":[{"matcher":"edit_file"},{"command":"./check.sh","matcher":"edit_file"}]}')
  assert.equal(r.hooks.length, 1)
  assert.equal(r.hooks[0].command, './check.sh')
  assert.match(r.error ?? '', /1개/)
})

test('시간 상한은 60초로 자른다 — 훅이 세션을 붙잡으면 안 된다', () => {
  const r = parseHooks('{"PreToolUse":[{"command":"x","timeoutSec":9999}]}')
  assert.equal(r.hooks[0].timeoutSec, 60)
})
