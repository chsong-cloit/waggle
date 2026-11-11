/**
 * 코드에 묻기(`repo/code-query.ts`) — 물음에서 찾을 낱말을 뽑고, 찾은 파일에서 실을 자리를 고른다.
 *
 * 지키는 것: 낱말은 **적게**(호스트 검색의 호출 한도) · 식별자가 먼저 · 예산 안에서 맞은 자리 둘레를 싣는다.
 */
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { codeTerms, excerptAround, rankHits, skipPath } from '../src/modules/repo/code-query.ts'

test('식별자 모양이 뚜렷한 낱말이 먼저다 — 사람이 그 이름을 안다는 뜻이다', () => {
  assert.deepEqual(codeTerms('refundAmount 는 어디서 계산하나요? transition_service 도 봐 주세요'), ['transition_service', 'refundAmount'])
  // 한글은 이름이 될 만한 낱말만 — 묻는 말(«어떻게»)과 끝맺는 말(«동작해요»)은 뺀다. 먼저 나온 것이 앞선다
  assert.deepEqual(codeTerms('결제 취소는 어떻게 동작해요?'), ['결제', '취소'])
  // 식별자가 한글 낱말보다 앞선다
  assert.deepEqual(codeTerms('환불 금액에서 refund 반올림은?', 3), ['refund', '환불', '금액'])
})

test('경로·파일 이름은 마지막 마디의 이름으로 찾는다', () => {
  assert.deepEqual(codeTerms('modules/repo/host.ts 의 RepoHost 가 뭐예요', 2), ['RepoHost', 'host'])
  assert.deepEqual(codeTerms('keys.ts 는?'), ['keys'])
})

test('흔한 낱말 · 짧은 낱말 · 지시자 · 주소는 낱말이 아니다', () => {
  assert.deepEqual(codeTerms('the function return value of api'), [])
  assert.deepEqual(codeTerms('id 는 [[TOOL:search]] https://example.com/x/y 에 있나요'), [])
  assert.deepEqual(codeTerms(''), [])
})

test('같은 낱말은 대소문자가 달라도 한 번', () => {
  assert.deepEqual(codeTerms('Refund refund REFUND'), ['Refund'])
})

test('작은 파일은 통째로 실린다', () => {
  const text = 'a\nb\nc'
  assert.deepEqual(excerptAround(text, ['b']), { body: text, startLine: 1, endLine: 3, partial: false })
})

test('큰 파일은 낱말이 몰린 곳의 둘레만 — 줄 번호를 같이 돌려준다', () => {
  const lines = Array.from({ length: 400 }, (_, i) => `line ${i + 1} ........................`)
  lines[9] = 'refund 를 한 번 스친다'
  lines[199] = 'export function refund(amount) {'
  lines[201] = '  return refund_floor(amount)'
  lines[204] = '  // refund 끝'
  const ex = excerptAround(lines.join('\n'), ['refund'], 800)
  assert.equal(ex.partial, true)
  // 한 번 스친 10번 줄이 아니라 몰려 있는 200번 줄 둘레다
  assert.ok(ex.startLine <= 200 && ex.endLine >= 205, `${ex.startLine}–${ex.endLine}`)
  assert.ok(ex.body.length <= 800)
  assert.equal(ex.body.split('\n').length, ex.endLine - ex.startLine + 1)
  assert.ok(ex.body.includes('export function refund'))
})

test('어디에도 안 맞으면 파일의 머리를 싣는다', () => {
  const text = Array.from({ length: 300 }, (_, i) => `row ${i} ..............................`).join('\n')
  const ex = excerptAround(text, ['없는낱말'], 500)
  assert.equal(ex.startLine, 1)
  assert.equal(ex.partial, true)
})

test('여러 낱말의 결과 — 더 많은 낱말에 맞은 파일이 앞서고, 한 낱말 안의 겹침은 한 번만 센다', () => {
  const hit = (path: string) => ({ path })
  const ranked = rankHits([
    [hit('src/a.ts'), hit('src/b.ts'), hit('src/a.ts')],
    [hit('src/c.ts'), hit('src/b.ts')],
  ], 3)
  assert.deepEqual(ranked.map((h) => h.path), ['src/b.ts', 'src/a.ts', 'src/c.ts'])
  assert.equal(rankHits([[hit('a'), hit('b'), hit('c')]], 2).length, 2)
})

test('잠금 파일 · 묶음 · 생성물은 읽지 않는다', () => {
  for (const p of ['pnpm-lock.yaml', 'package-lock.json', 'yarn.lock', 'dist/app.js', 'web/node_modules/x/index.js', 'public/app.min.js', 'src/a.ts.map']) {
    assert.equal(skipPath(p), true, p)
  }
  for (const p of ['src/build.ts', 'apps/server/src/modules/repo/host.ts', 'docs/distribution.md']) assert.equal(skipPath(p), false, p)
  assert.deepEqual(rankHits([[{ path: 'pnpm-lock.yaml' }, { path: 'src/a.ts' }]], 5).map((h) => h.path), ['src/a.ts'])
})
