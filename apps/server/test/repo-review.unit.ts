/**
 * PR 을 팀 문서에 비춰 보기(`repo/review.ts`) — 변경 내용을 예산 안으로 줄이고 모델의 답을 다듬는다.
 *
 * 지키는 것: **조용히 자르지 않는다**(무엇을 못 봤는지 돌려준다) · **보지 않은 파일의 지적은 받지 않는다**(지어낸 것이다).
 */
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { clipDiff, normalizeFinding, reviewQuery } from '../src/modules/repo/review.ts'

const file = (path: string, patch: string, status = 'modified') => ({ path, status, patch })

test('작은 변경은 그대로 실린다 — 파일마다 머리 줄', () => {
  const d = clipDiff([file('src/a.ts', '@@ -1 +1 @@\n-a\n+b'), file('src/b.ts', '@@ -1 +1 @@\n+c', 'added')])
  assert.equal(d.text, '### src/a.ts (modified)\n@@ -1 +1 @@\n-a\n+b\n\n### src/b.ts (added)\n@@ -1 +1 @@\n+c')
  assert.deepEqual(d.shown, ['src/a.ts', 'src/b.ts'])
  assert.deepEqual(d.skipped, [])
  assert.equal(d.clipped, false)
})

test('큰 파일은 앞부분만 — 잘랐다고 적는다', () => {
  const d = clipDiff([file('src/big.ts', 'x'.repeat(500))], 10_000, 100)
  assert.equal(d.clipped, true)
  assert.match(d.text, /이 파일의 나머지 400자는 싣지 못했습니다/)
  assert.deepEqual(d.shown, ['src/big.ts'])
})

test('자리가 모자라면 뒤 파일은 못 본 것으로 돌려준다 — 조용히 빼지 않는다', () => {
  const d = clipDiff([file('a.ts', 'x'.repeat(900)), file('b.ts', 'y'.repeat(900)), file('c.ts', 'z')], 1_000, 900)
  assert.deepEqual(d.shown, ['a.ts'])
  assert.deepEqual(d.skipped, ['b.ts', 'c.ts'])
})

test('조각이 없는 파일(이진 등)은 못 본 것이다', () => {
  const d = clipDiff([file('logo.png', ''), file('src/a.ts', '+a')])
  assert.deepEqual(d.shown, ['src/a.ts'])
  assert.deepEqual(d.skipped, ['logo.png'])
})

test('지적 — 실린 파일의 것만 받고, 줄 번호는 양의 정수만', () => {
  const shown = ['apps/server/src/a.ts', 'src/b.ts']
  assert.deepEqual(
    normalizeFinding({ path: 'apps/server/src/a.ts', line: 12, severity: 'must', comment: ' 규칙과 다릅니다 ' }, shown),
    { path: 'apps/server/src/a.ts', line: 12, severity: 'must', comment: '규칙과 다릅니다' },
  )
  // diff 머리의 `b/` 와 뒤쪽만 적은 경로도 그 파일이다
  assert.equal(normalizeFinding({ path: 'b/src/b.ts', comment: 'x' }, shown)?.path, 'src/b.ts')
  assert.equal(normalizeFinding({ path: 'src/a.ts', comment: 'x' }, shown)?.path, 'apps/server/src/a.ts')
  // 보지 않은 파일
  assert.equal(normalizeFinding({ path: 'src/never.ts', comment: 'x' }, shown), null)
  assert.equal(normalizeFinding({ comment: 'x' }, shown), null)
  // 줄 번호를 못 짚었으면 비운다
  assert.equal(normalizeFinding({ path: 'src/b.ts', line: 0, comment: 'x' }, shown)?.line, null)
  assert.equal(normalizeFinding({ path: 'src/b.ts', line: '12', comment: 'x' }, shown)?.line, null)
})

test('지적 — 무게는 둘뿐이고, 말이 없으면 지적이 아니다', () => {
  const shown = ['src/b.ts']
  assert.equal(normalizeFinding({ path: 'src/b.ts', severity: 'critical', comment: 'x' }, shown)?.severity, 'should')
  assert.equal(normalizeFinding({ path: 'src/b.ts', comment: '   ' }, shown), null)
  assert.equal(normalizeFinding(null, shown), null)
  assert.equal(normalizeFinding('문장', shown), null)
})

test('팀 문서를 고를 글 — PR 제목과 경로의 마디', () => {
  const q = reviewQuery('WGL-142 환불 계산', ['apps/server/src/modules/pay/refund.service.ts'])
  assert.match(q, /^WGL-142 환불 계산\n/)
  for (const w of ['apps', 'server', 'modules', 'pay', 'refund', 'service']) assert.ok(q.includes(w), w)
  // 두 글자 마디(ts)는 뺀다
  assert.equal(/\bts\b/.test(q.split('\n')[1] ?? ''), false)
})
