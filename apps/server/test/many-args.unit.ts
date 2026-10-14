/**
 * `path` 하나와 `paths` 여럿을 **같은 목록으로** 읽는가.
 *
 * 이 함수가 틀리면 나타나는 모양은 조용하다 — 모델이 여덟 개를 담아 보냈는데
 * 하나만 처리되고, 사람은 「왜 저것만 봤지」를 알 길이 없다. 그래서 여기서 묻는다.
 */
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { manyArgs } from '../src/modules/code-session/many-args.ts'

test('예전 모양(하나)도 그대로 받는다', () => {
  // 모델은 `path` 로도 부른다. 한쪽만 받으면 「인자가 없습니다」가 돌아가고,
  // 모델은 그걸 고치느라 왕복을 한 번 더 쓴다 — 왕복을 줄이려다 늘리는 셈이다.
  assert.deepEqual(manyArgs({ path: 'a.ts' }, 'path', 'paths'), ['a.ts'])
  assert.deepEqual(manyArgs({ paths: ['a.ts', 'b.ts'] }, 'path', 'paths'), ['a.ts', 'b.ts'])
})

test('둘 다 주면 합친다', () => {
  assert.deepEqual(manyArgs({ path: 'c.ts', paths: ['a.ts'] }, 'path', 'paths'), ['a.ts', 'c.ts'])
})

test('같은 것을 두 번 찾지 않는다', () => {
  assert.deepEqual(manyArgs({ path: 'a.ts', paths: ['a.ts', 'a.ts'] }, 'path', 'paths'), ['a.ts'])
})

test('빈 것과 공백은 버린다', () => {
  assert.deepEqual(manyArgs({ paths: ['', '  ', 'a.ts', null] }, 'path', 'paths'), ['a.ts'])
  assert.deepEqual(manyArgs({}, 'path', 'paths'), [])
})

test('한 번에 여덟 개까지', () => {
  // 상한이 없으면 모델이 마흔 개를 담고, 그건 브로커로 마흔 번 동시에 나간다.
  const many = Array.from({ length: 40 }, (_, i) => `f${i}.ts`)
  assert.equal(manyArgs({ paths: many }, 'path', 'paths').length, 8)
})

test('공백은 앞뒤만 다듬는다 — 찾는 말 안의 공백은 뜻이 있다', () => {
  assert.deepEqual(manyArgs({ queries: ['  type:"overlay" '] }, 'query', 'queries'), ['type:"overlay"'])
})
