/**
 * 접힌 자리의 기록 — **결정이 살아남는가**가 요점이다.
 *
 * 「30개가 접혔습니다」만 남기면 「그 함수는 안 건드리기로 했다」가 같이 사라지고,
 * 모델은 곧장 다시 건드린다. 여기서는 그게 남는지를 본다.
 */
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { isEmpty, merge, observe, render } from '../src/modules/code-session/observations.ts'

const call = (name: string, args: unknown) => ({
  role: 'assistant', content: null,
  tool_calls: [{ id: 'c1', function: { name, arguments: JSON.stringify(args) } }],
})

test('무엇을 읽고 고치고 돌렸는지 뽑는다', () => {
  const o = observe([
    call('read_file', { path: 'a.ts' }),
    call('read_file', { path: 'b.ts' }),
    call('edit_file', { path: 'a.ts', edits: [] }),
    call('propose_command', { command: 'npm', args: ['run', 'test'] }),
  ])
  assert.deepEqual(o.read, ['a.ts', 'b.ts'])
  assert.deepEqual(o.edited, ['a.ts'])
  assert.deepEqual(o.ran, ['npm run test'])
})

test('할 일 목록은 통째로 살아남는다 — 이게 결정 기록이다', () => {
  const o = observe([
    call('write_todos', { items: [{ text: 'auth 만 고친다', state: 'done' }, { text: 'router 는 건드리지 않는다', state: 'todo' }] }),
  ])
  assert.equal(o.todos.length, 2)
  assert.equal(o.todos[1].text, 'router 는 건드리지 않는다')
  assert.match(render(o, 30), /router 는 건드리지 않는다/, '기록에 그대로 실린다')
})

test('목록은 마지막 것이 이긴다 — 쌓이지 않는다', () => {
  const o = observe([
    call('write_todos', { items: [{ text: '처음 계획', state: 'todo' }] }),
    call('write_todos', { items: [{ text: '바뀐 계획', state: 'doing' }] }),
  ])
  assert.deepEqual(o.todos.map((t) => t.text), ['바뀐 계획'])
})

test('사람이 도중에 덧붙인 말은 «최신 방향»으로 남는다', () => {
  const o = observe([{ role: 'user', content: '[진행 중에 사람이 덧붙였습니다] 그만, board.tsx 만 봐' }])
  assert.deepEqual(o.steers, ['그만, board.tsx 만 봐'])
  assert.match(render(o, 5), /최신 방향/)
})

test('같은 파일을 두 번 적지 않는다', () => {
  const o = observe([call('read_file', { path: 'a.ts' }), call('read_file', { path: 'a.ts' })])
  assert.deepEqual(o.read, ['a.ts'])
})

test('도구 결과가 치워져도 «무엇을 불렀는지»는 남는다', () => {
  // 2단계 치우기는 tool 메시지 내용만 비운다. 호출 기록은 assistant 쪽에 있다.
  const o = observe([
    call('read_file', { path: 'a.ts' }),
    { role: 'tool', tool_call_id: 'c1', content: '{"cleared":true}' },
  ])
  assert.deepEqual(o.read, ['a.ts'])
})

test('아무것도 안 했으면 기록을 만들지 않는다', () => {
  assert.equal(isEmpty(observe([{ role: 'user', content: '안녕' }])), true)
})

test('깨진 인자로 터지지 않는다', () => {
  const o = observe([{ role: 'assistant', tool_calls: [{ id: 'x', function: { name: 'read_file', arguments: '{깨짐' } }] }])
  assert.equal(isEmpty(o), true)
})

test('여러 턴을 합칠 때도 목록은 마지막 것', () => {
  const a = observe([call('read_file', { path: 'a.ts' }), call('write_todos', { items: [{ text: '옛 계획' }] })])
  const b = observe([call('read_file', { path: 'b.ts' }), call('write_todos', { items: [{ text: '새 계획' }] })])
  const m = merge([a, b])
  assert.deepEqual(m.read, ['a.ts', 'b.ts'])
  assert.deepEqual(m.todos.map((t) => t.text), ['새 계획'])
})

test('기록은 «처음이 아니다»를 분명히 말한다', () => {
  const text = render(observe([call('read_file', { path: 'a.ts' })]), 12)
  assert.match(text, /아래 보이는 것이 처음이 아닙니다/)
  assert.match(text, /12개/)
  assert.match(text, /이미 읽은 파일/)
})
