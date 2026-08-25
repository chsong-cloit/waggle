/**
 * 부분 편집 — **조용히 틀리지 않는가**가 요점이다.
 *
 * 절반만 적용된 파일, 엉뚱한 자리가 바뀐 파일은 원본보다 나쁘다.
 * 여기서는 그 두 가지가 일어나지 않는지, 그리고 실패했을 때 모델이
 * 무엇을 고쳐 다시 보내야 하는지 말해 주는지를 본다.
 */
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { applyEdits } from '../src/modules/code-session/patch.ts'

const SRC = `export function greet(name: string) {
  const msg = 'hello'
  return msg + name
}

export function farewell(name: string) {
  const msg = 'bye'
  return msg + name
}
`

test('한 곳을 정확히 바꾼다', () => {
  const r = applyEdits(SRC, [{ search: "const msg = 'hello'", replace: "const msg = '안녕'" }])
  assert.equal(r.ok, true)
  assert.equal(r.applied, 1)
  assert.match(r.content, /const msg = '안녕'/)
  assert.match(r.content, /const msg = 'bye'/, '다른 곳은 그대로다')
})

test('여러 곳에 걸리면 거절한다 — 첫 번째를 고르지 않는다', () => {
  const r = applyEdits(SRC, [{ search: '  return msg + name', replace: '  return `${msg} ${name}`' }])
  assert.equal(r.ok, false)
  assert.equal(r.failures[0].reason, 'ambiguous')
  assert.deepEqual(r.failures[0].matchLines, [3, 8], '몇 줄에 있는지 알려 준다')
  assert.equal(r.content, SRC, '원문이 그대로다')
})

test('못 찾으면 무엇을 하라고 말해 준다', () => {
  const r = applyEdits(SRC, [{ search: 'const msg = "hello"', replace: 'x' }])
  assert.equal(r.ok, false)
  assert.equal(r.failures[0].reason, 'not_found')
  assert.match(r.failures[0].message, /read_file/, '다시 읽으라고 알려 준다')
})

test('들여쓰기만 틀렸으면 봐 준다', () => {
  const r = applyEdits(SRC, [{ search: "const msg = 'bye'\nreturn msg + name", replace: "return '잘 가, ' + name" }])
  assert.equal(r.ok, true, '앞 공백이 없어도 찾아낸다')
  assert.match(r.content, /잘 가/)
})

test('하나라도 실패하면 아무것도 바꾸지 않는다', () => {
  const r = applyEdits(SRC, [
    { search: "const msg = 'hello'", replace: "const msg = '안녕'" },   // 되는 것
    { search: '존재하지 않는 코드', replace: 'x' },                        // 안 되는 것
  ])
  assert.equal(r.ok, false)
  assert.equal(r.applied, 0, '앞의 성공분도 되돌린다')
  assert.equal(r.content, SRC)
})

test('여러 편집을 순서대로 적용한다', () => {
  const r = applyEdits(SRC, [
    { search: "const msg = 'hello'", replace: "const msg = '안녕'" },
    { search: "const msg = 'bye'", replace: "const msg = '잘 가'" },
  ])
  assert.equal(r.ok, true)
  assert.equal(r.applied, 2)
  assert.match(r.content, /'안녕'/)
  assert.match(r.content, /'잘 가'/)
})

test('빈 replace 는 삭제다', () => {
  const r = applyEdits(SRC, [{ search: "  const msg = 'hello'\n", replace: '' }])
  assert.equal(r.ok, true)
  assert.ok(!r.content.includes("'hello'"))
})

test('빈 search 는 거절한다 — 어디에 넣을지 알 수 없다', () => {
  const r = applyEdits(SRC, [{ search: '', replace: 'x' }])
  assert.equal(r.ok, false)
  assert.equal(r.failures[0].reason, 'empty_search')
})

/* ═══ 줄 비교 ═══ */
import { diffLines } from '../src/modules/code-session/patch.ts'

test('한 줄 지우면 그 뒤가 밀려 보이지 않는다', () => {
  const before = 'a\nb\nc\nd\ne'
  const after = 'a\nc\nd\ne'
  const d = diffLines(before, after)
  assert.equal(d.filter((l) => l.kind !== 'same').length, 1, '바뀐 줄은 하나뿐이다')
  assert.equal(d.find((l) => l.kind === 'del')?.text, 'b')
})

test('한 줄 바꾸면 추가 1 · 삭제 1 만 나온다', () => {
  const d = diffLines('a\nb\nc', 'a\nB\nc')
  assert.equal(d.filter((l) => l.kind === 'del').length, 1)
  assert.equal(d.filter((l) => l.kind === 'add').length, 1)
  assert.equal(d.filter((l) => l.kind === 'same').length, 2)
})

test('줄 번호는 그 줄이 실제로 있는 파일 기준이다', () => {
  //  전: a b c        후: a X b c
  const d = diffLines('a\nb\nc', 'a\nX\nb\nc')
  const add = d.find((l) => l.kind === 'add')
  assert.equal(add?.text, 'X')
  assert.equal(add?.no, 2, '고친 뒤 파일에서 2번째 줄이다')
  const last = d.filter((l) => l.kind === 'same').at(-1)
  assert.equal(last?.text, 'c')
  assert.equal(last?.no, 4, '앞에 한 줄 늘었으므로 4번째다')
})

test('제외 반영은 after 원문에서 그 줄만 뺀다 — 길이에 상관없이', () => {
  // applyEdit 이 쓰는 계산과 같은 식. 400줄 넘는 파일에서 잘려 사라지던 자리.
  const after = Array.from({ length: 900 }, (_, i) => `line ${i + 1}`).join('\n')
  const excluded = new Set([450])
  const content = after.split('\n').filter((_, i) => !excluded.has(i + 1)).join('\n')
  assert.equal(content.split('\n').length, 899, '한 줄만 빠진다')
  assert.match(content, /line 900$/, '뒷부분이 살아 있다')
  assert.ok(!content.includes('line 450\n'), '뺀 줄은 없다')
})

test('완전히 다른 파일도 견딘다', () => {
  const d = diffLines('a\nb', 'x\ny\nz')
  assert.equal(d.filter((l) => l.kind === 'del').length, 2)
  assert.equal(d.filter((l) => l.kind === 'add').length, 3)
})
