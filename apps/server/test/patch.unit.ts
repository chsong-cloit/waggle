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

test('**못 찾은 원문에는 파일의 가장 비슷한 실제 줄을 돌려준다** — 지어낸 줄 · 다른 파일의 줄', async () => {
  const { applyEdits, nearestLines } = await import('../src/modules/code-session/patch.ts')
  const file = [
    'login.title=로그인',
    'login.networkError=서버에 연결할 수 없습니다. 네트워크 상태를 확인해 주세요.',
    'errorScreen.retry=다시 시도',
    'errorScreen.home=홈으로',
    '',
  ].join('\n')
  // 없는 말을 덧붙여 지어낸 줄
  assert.deepEqual(nearestLines(file, 'errorScreen.home=홈으로 이동')[0], '4: errorScreen.home=홈으로')
  // 다른 언어 파일에서 읽은 줄 — 같은 키의 이 파일 줄을 가리킨다
  assert.ok(nearestLines(file, 'login.networkError=No se puede acceder al servidor.')[0]!.startsWith('2: login.networkError=서버에'))
  // 닮은 줄이 없으면 권하지 않는다
  assert.deepEqual(nearestLines(file, 'completely.unrelated=zzz'), [])
  const r = applyEdits(file, [{ search: 'errorScreen.home=홈으로 이동', replace: 'x' }])
  assert.equal(r.ok, false)
  assert.equal(r.failures[0]!.reason, 'not_found')
  assert.deepEqual(r.failures[0]!.nearest?.[0], '4: errorScreen.home=홈으로')
  assert.ok(r.failures[0]!.message.includes('nearest'))
})

test('**원문을 비운 편집은 바꿀 내용의 첫 줄로 자리를 정한다** — 그 줄이 파일에 딱 한 번 있을 때만', async () => {
  const { applyEdits, inferSearch } = await import('../src/modules/code-session/patch.ts')
  const file = [
    'export function safe(v: string) {',
    '  if (!v.startsWith("/")) return "/";',
    '  if (v === "/api" || v.startsWith("/api/")) return "/";',
    '',
    '  return v;',
    '}',
    '',
  ].join('\n')
  const replace = 'if (v === "/api" || v.startsWith("/api/")) return "/";\n  if (v === "/login" || v.startsWith("/login?")) return "/";'
  assert.equal(inferSearch(file, replace), '  if (v === "/api" || v.startsWith("/api/")) return "/";')
  const r = applyEdits(file, [{ search: '', replace: `  ${replace}` }])
  assert.equal(r.ok, true)
  assert.ok(r.content.includes('v.startsWith("/login?")'))
  assert.equal(r.content.split('v.startsWith("/api/")').length, 2, '원래 줄이 두 번 들어가지 않는다')
  assert.equal(r.inferred?.length, 1)
  // 첫 줄이 파일에 없거나, 여러 번 나오거나, 바꿀 내용이 그 한 줄뿐이면 짐작하지 않는다
  assert.equal(inferSearch(file, 'const brandNew = 1\nconst other = 2'), null)
  assert.equal(inferSearch('a = 1234567\na = 1234567\n', 'a = 1234567\nb = 2'), null)
  assert.equal(inferSearch(file, '  return v;'), null)
  assert.equal(applyEdits(file, [{ search: '', replace: 'const brandNew = 1\nconst other = 2' }]).failures[0]!.reason, 'empty_search')
})

test('**원래 있던 줄을 많이 지우는 전체 쓰기를 알아본다** — 테스트를 더하라는데 파일을 갈아엎는 것', async () => {
  const { destructiveRewrite, rewriteLoss } = await import('../src/modules/code-session/patch.ts')
  const before = Array.from({ length: 6 }, (_, i) => `it("시험 ${i}", () => {\n  assert.equal(f(${i}), ${i});\n});`).join('\n\n')
  const added = `${before}\n\nit("새 시험", () => {\n  assert.equal(f(9), 9);\n});`
  assert.equal(destructiveRewrite(before, added), null)
  assert.deepEqual(rewriteLoss(before, added), { removed: 0, total: 18 })
  const wiped = 'it("새 시험", () => {\n  assert.equal(f(9), 9);\n});'
  const loss = destructiveRewrite(before, wiped)
  assert.ok(loss && loss.removed >= 11)
  // 작은 파일 · 몇 줄만 바뀐 것은 막지 않는다
  assert.equal(destructiveRewrite('a\nb\nc', 'x'), null)
  assert.equal(destructiveRewrite(before, before.replace('시험 0', '시험 영').replace('f(1), 1', 'f(1), 2')), null)
})
