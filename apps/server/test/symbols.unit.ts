/**
 * 코드 색인의 알맹이 — **찾은 것만 말하는가**를 본다.
 *
 * 정규식으로 뽑으므로 놓치는 게 있다. 그건 알고 하는 선택이다. 문제는
 * «없는 걸 있다고 하거나», «중심이 아닌 걸 중심이라고» 할 때 생긴다.
 */
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { extractSymbols, extractUsages, familyOf, isTestPath, rankFiles, skipPath } from '../src/modules/code-session/symbols.ts'

test('TS 의 흔한 정의를 뽑는다', () => {
  const src = `
export function greet(name: string) {}
export const compute = (a: number) => a * 2
export class Store {}
export interface Options { x: number }
export type Id = string
const LIMIT = 10
`
  const got = extractSymbols('a.ts', src)
  const by = (n: string) => got.find((s) => s.name === n)
  assert.equal(by('greet')?.kind, 'function')
  assert.equal(by('compute')?.kind, 'function', '화살표 함수도 함수다')
  assert.equal(by('Store')?.kind, 'class')
  assert.equal(by('Options')?.kind, 'type')
  assert.equal(by('Id')?.kind, 'type')
  assert.equal(by('LIMIT')?.kind, 'const')
})

test('줄 번호가 맞는다 — 사람이 그 줄로 간다', () => {
  const got = extractSymbols('a.ts', 'const a = 1\n\nexport function target() {}\n')
  assert.equal(got.find((s) => s.name === 'target')?.line, 3)
})

test('다른 언어도 뽑는다', () => {
  assert.equal(extractSymbols('a.py', 'def run(x):\n  pass\n')[0]?.name, 'run')
  assert.equal(extractSymbols('a.go', 'func Handle(w http.ResponseWriter) {}')[0]?.name, 'Handle')
  assert.equal(extractSymbols('a.rs', 'pub fn parse(s: &str) {}')[0]?.name, 'parse')
  assert.equal(extractSymbols('a.rb', 'def call_me\nend')[0]?.name, 'call_me')
})

test('모르는 확장자는 손대지 않는다', () => {
  assert.equal(familyOf('README.md'), null)
  assert.deepEqual(extractSymbols('README.md', 'function looksLikeCode() {}'), [])
})

test('주석과 문자열 속 이름은 참조로 세지 않는다', () => {
  const u = extractUsages(`
// callThis 는 주석이라 세면 안 된다
const msg = "callThis 도 문자열이라 안 된다"
realCall(1)
`)
  assert.ok(u.has('realCall'), '진짜 호출은 센다')
  assert.ok(!u.has('callThis'), '주석, 문자열은 안 센다')
})

test('테스트 파일과 건너뛸 경로를 가른다', () => {
  assert.equal(isTestPath('src/foo.test.ts'), true)
  assert.equal(isTestPath('test/run.e2e.mjs'), true)
  assert.equal(isTestPath('src/foo.ts'), false)
  assert.equal(skipPath('node_modules/x/index.js'), true)
  assert.equal(skipPath('dist/main.js'), true)
  assert.equal(skipPath('src/dist-helper.ts'), false, '이름에 dist 가 들어갈 뿐인 건 건너뛰지 않는다')
})

test('많이 불리는 쪽이 위로 온다 — 개수만 세는 게 아니다', () => {
  // core 를 셋이 부르고, 그중 hub 는 둘이 부른다
  const edges = new Map([
    ['hub.ts', new Set(['core.ts'])],
    ['a.ts', new Set(['core.ts', 'hub.ts'])],
    ['b.ts', new Set(['core.ts', 'hub.ts'])],
    ['leaf.ts', new Set<string>()],
  ])
  const ranked = rankFiles(edges)
  assert.equal(ranked[0].path, 'core.ts', '가장 많이, 높은 곳에서 불린다')
  assert.ok(
    ranked.findIndex((r) => r.path === 'hub.ts') < ranked.findIndex((r) => r.path === 'leaf.ts'),
    '불리는 것이 안 불리는 것보다 위다',
  )
})

test('대화에서 언급한 파일은 끌어올린다', () => {
  const edges = new Map([['a.ts', new Set(['core.ts'])], ['b.ts', new Set(['core.ts'])]])
  const plain = rankFiles(edges)
  const boosted = rankFiles(edges, new Map([['b.ts', 50]]))
  assert.ok(
    boosted.findIndex((r) => r.path === 'b.ts') < plain.findIndex((r) => r.path === 'b.ts'),
    '언급한 파일이 위로 온다',
  )
})

test('빈 그래프에서도 터지지 않는다', () => {
  assert.deepEqual(rankFiles(new Map()), [])
})

test('함수 안 지역 변수는 정의가 아니다', () => {
  const src = `export function outer() {
  const local = 1
  return local
}
const TOP = 2
`
  const names = extractSymbols('a.ts', src).map((s) => s.name)
  assert.ok(names.includes('outer'))
  assert.ok(names.includes('TOP'), '최상위 const 는 정의다')
  assert.ok(!names.includes('local'), '함수 안 변수는 아니다')
})

test('우리 워크트리 사본은 색인하지 않는다 — 같은 파일이 두 번 나온다', () => {
  assert.equal(skipPath('.waggle/wt/agent-x/session.ts'), true)
  assert.equal(skipPath('src/session.ts'), false)
})

test('한 글자 이름은 심볼로 세지 않는다 — 어디에나 있어 이어 봐야 뜻이 없다', () => {
  const names = extractSymbols('a.ts', 'const x = 1\nfunction y() {}\nconst real = 2\n').map((s) => s.name)
  assert.deepEqual(names, ['real'])
})

/* ═══ 진짜 파서가 잡는 것 ═══ */

test('여러 줄에 걸친 선언도 잡는다 — 정규식이 놓치던 것', () => {
  const src = `export function
  spanningLines(
    a: number,
  ) {}
`
  assert.deepEqual(extractSymbols('a.ts', src).map((s) => s.name), ['spanningLines'])
})

test('데코레이터가 앞에 붙어도 클래스를 잡는다', () => {
  const src = '@Injectable()\nexport class MyService {}\n'
  const got = extractSymbols('a.ts', src)
  assert.equal(got.find((s) => s.name === 'MyService')?.kind, 'class')
})

test('클래스 메서드도 심볼이다 — 부름의 대상이니까', () => {
  const src = 'export class Store {\n  saveToken(t: string) {}\n  clearAll() {}\n}\n'
  const names = extractSymbols('a.ts', src).map((s) => s.name)
  assert.ok(names.includes('saveToken'))
  assert.ok(names.includes('clearAll'))
})

test('문자열 안의 «함수처럼 보이는 것»은 안 잡는다', () => {
  const src = 'const doc = `\nexport function fakeOne() {}\n`\nexport function realOne() {}\n'
  const names = extractSymbols('a.ts', src).map((s) => s.name)
  assert.ok(names.includes('realOne'))
  assert.ok(!names.includes('fakeOne'), '템플릿 문자열 안은 코드가 아니다')
})

test('함수 안 지역 변수는 여전히 안 잡는다', () => {
  const src = 'export function outer() {\n  const inner = () => 1\n  return inner\n}\n'
  const names = extractSymbols('a.ts', src).map((s) => s.name)
  assert.ok(names.includes('outer'))
  assert.ok(!names.includes('inner'))
})

test('문법이 깨져도 아무것도 안 뽑는 것보다 낫다', () => {
  const src = 'export function ok1() {}\nthis is not ((( valid\nexport function ok2() {}\n'
  const names = extractSymbols('a.ts', src).map((s) => s.name)
  assert.ok(names.length > 0, '뭐라도 뽑는다')
})

test('TSX 도 읽는다', () => {
  const src = 'export function Button({ label }: { label: string }) {\n  return <button>{label}</button>\n}\n'
  assert.deepEqual(extractSymbols('a.tsx', src).map((s) => s.name), ['Button'])
})

test('다른 언어는 여전히 정규식이다', () => {
  assert.equal(extractSymbols('a.py', 'def handle(x):\n  pass\n')[0]?.name, 'handle')
})
