/**
 * 스킬 받기 — 출처 · 이름 · 단계 모양.
 *
 * 여기 있는 것은 전부 실제로 있었던 일에서 나왔다:
 *  - 가져온 스킬의 머리말에 `origin: waggle` 한 줄이면 목록의 «Waggle» 묶음에 섞였다
 *    (함께 실려 온 것처럼 보인다).
 *  - 만들기·새 판 라우트가 아무 모양이나 받아서, `steps` 에 객체가 든 판을 «검사»하면
 *    `steps.forEach is not a function` 으로 500 이 났다. `/이름` 으로 부르면 `flatMap` 에서 터졌다.
 *  - 이름에 빗금·줄바꿈이 들어가 `/이름` 으로 부를 수 없는 스킬이 화면에서 만들어졌다.
 */
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { SkillCreateRequest, SkillVersionRequest } from '@waggle/contracts'
import { importOrigin, parseSkillMarkdown } from '../src/modules/skill/skill-package.ts'
import { stepList } from '../src/modules/skill/skill-steps.ts'

/* ── 출처 ───────────────────────────────────────── */

test('제품의 출처를 주장하면 가져온 자리로 적는다', () => {
  for (const claimed of ['waggle', 'waggle/builtin', 'Waggle', 'bmad/bmm@6.11.0', 'bmad/core', ' waggle ']) {
    assert.equal(importOrigin(claimed, '.claude/skills'), '가져오기: .claude/skills', claimed)
  }
  assert.equal(importOrigin('waggle', undefined), '가져오기')
})

test('출처를 안 적었으면 가져온 자리다', () => {
  assert.equal(importOrigin(undefined, 'e2e'), '가져오기: e2e')
  assert.equal(importOrigin('   ', 'e2e'), '가져오기: e2e')
})

test('그 밖의 출처는 그대로 둔다 — 어디서 왔는지 알려 주는 말이다', () => {
  assert.equal(importOrigin('anthropic/skills', 'e2e'), 'anthropic/skills')
  // 비슷하게 생겼어도 제품 출처가 아니면 막지 않는다 — 화면은 `waggle`·`waggle/…`·`bmad/…` 만 묶는다
  assert.equal(importOrigin('wagglers', 'e2e'), 'wagglers')
})

test('머리말의 origin 은 해석기가 그대로 넘긴다 — 받을지는 가져오는 쪽이 정한다', () => {
  const parsed = parseSkillMarkdown('---\nname: x\norigin: waggle\n---\n본문', 'x')
  assert.ok(!('message' in parsed))
  assert.equal((parsed as { origin?: string }).origin, 'waggle')
})

/* ── 단계 모양 ───────────────────────────────────── */

test('목록이 아닌 옛 판은 단계가 없는 것으로 읽는다 — 터지지 않는다', () => {
  assert.deepEqual(stepList({ declaration: 'x' }), [])
  assert.deepEqual(stepList(null), [])
  assert.deepEqual(stepList('steps'), [])
})

test('목록 안의 이상한 원소는 빈 단계가 된다 — 검사가 그 줄을 짚는다', () => {
  assert.deepEqual(stepList([{ title: 'a' }, null, 3, ['x']]), [{ title: 'a' }, {}, {}, {}])
})

test('새 판 — 화면 편집기·가져오기·예전 편집기가 낳는 모양을 받는다', () => {
  const editor = { steps: [{ title: '', grounds: [], ask: '', check: '' }], body: '본문' }
  const imported = { steps: [{ title: 'gather', grounds: ['read_file'], check: '규칙', inputs: ['topic: 주제'], note: '지시문' }] }
  const legacy = { steps: [{ title: '비밀 단계', inputs: {}, grounds: [{ kind: 'doc', refId: 'x' }], ask: '프롬프트', check: '검사' }] }
  for (const body of [editor, imported, legacy]) {
    assert.equal(SkillVersionRequest.safeParse(body).success, true, JSON.stringify(body))
  }
})

test('새 판 — 단계가 목록이 아니면 받지 않는다', () => {
  assert.equal(SkillVersionRequest.safeParse({ steps: { a: 1 } }).success, false)
  assert.equal(SkillVersionRequest.safeParse({}).success, false, '단계 없이 오면 지난 판의 단계가 조용히 사라진다')
  assert.equal(SkillVersionRequest.safeParse({ steps: [{ title: 'x', unknown: 1 }] }).success, false, '닫힌 모양 — 모르는 칸은 받지 않는다')
})

/* ── 이름 ───────────────────────────────────────── */

test('이름 — `/이름` 으로 부를 수 있어야 한다', () => {
  assert.equal(SkillCreateRequest.safeParse({ name: '주간 보고' }).success, true)
  assert.equal(SkillCreateRequest.safeParse({ name: '  주간 보고  ' }).data?.name, '주간 보고', '앞뒤 공백은 지운다')
  for (const bad of ['', '   ', 'a/b', '줄\n바꿈', '/주간', 'x'.repeat(65)]) {
    assert.equal(SkillCreateRequest.safeParse({ name: bad }).success, false, JSON.stringify(bad))
  }
})

test('이름 규칙은 가져오기 해석기와 한 벌이다', () => {
  // 화면에서 만든 이름과 폴더에서 온 이름이 다른 규칙을 따르면 한쪽만 `/` 로 불린다
  const bad = parseSkillMarkdown('---\nname: a/b\n---\n본문', 'x')
  assert.ok('message' in bad)
  assert.equal(SkillCreateRequest.safeParse({ name: 'a/b' }).success, false)
})
