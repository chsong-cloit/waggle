/**
 * 명령 모양 고르기 — **틀린 실행보다 지어낸 결과가 나쁘다.**
 *
 * 한 줄로 온 명령을 그대로 spawn 에 넘기면 ENOENT 로 죽는데, 모델은 그 빈 결과를
 * 보고도 「돌려 봤더니 5가 나왔다」고 답했다. 그래서 애초에 죽지 않게 만든다.
 */
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { normalizeCommand, tokenize } from '../src/modules/code-session/command.ts'

test('따옴표 안의 공백으로는 가르지 않는다', () => {
  assert.deepEqual(tokenize('node -e "console.log(2+3)"'), ['node', '-e', 'console.log(2+3)'])
  assert.deepEqual(tokenize("git commit -m 'fix: 두 낱말'"), ['git', 'commit', '-m', 'fix: 두 낱말'])
})

test('따옴표는 벗긴다 — 셸이 없으니 인자에 글자로 남으면 안 된다', () => {
  assert.deepEqual(tokenize('echo ""'), ['echo', ''], '빈 인자도 인자다')
  assert.deepEqual(tokenize('x "a b" c'), ['x', 'a b', 'c'])
})

test('한 줄로 온 것을 가른다', () => {
  const n = normalizeCommand('npm run test', [])
  assert.equal(n.command, 'npm')
  assert.deepEqual(n.args, ['run', 'test'])
  assert.equal(n.split, true)
})

test('이미 갈라서 준 것은 건드리지 않는다', () => {
  const n = normalizeCommand('npm', ['run', 'test'])
  assert.equal(n.command, 'npm')
  assert.deepEqual(n.args, ['run', 'test'])
  assert.equal(n.split, false)
})

test('공백 없는 명령은 그대로', () => {
  const n = normalizeCommand('tsc', [])
  assert.equal(n.command, 'tsc')
  assert.deepEqual(n.args, [])
  assert.equal(n.split, false)
})

test('셸 연산자가 있으면 밝힌다 — 갈라도 뜻이 보존되지 않는다', () => {
  assert.equal(normalizeCommand('npm test && npm run lint', []).shellSyntax, true)
  assert.equal(normalizeCommand('cat a.txt | grep x', []).shellSyntax, true)
  assert.equal(normalizeCommand('echo hi > out.txt', []).shellSyntax, true)
  assert.equal(normalizeCommand('npm run test', []).shellSyntax, false)
})

test('실제로 죽었던 그 명령', () => {
  const n = normalizeCommand('node -e "console.log(2+3)"', [])
  assert.equal(n.command, 'node')
  assert.deepEqual(n.args, ['-e', 'console.log(2+3)'])
})
