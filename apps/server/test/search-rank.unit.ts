/**
 * 검색 줄 세우기(`search/rank.ts`) — 낱말로 나눠 찾고, 얼마나 맞았는지로 줄 세운다.
 *
 * 지키는 것: 통째로 맞은 것이 맨 앞 · 제목이 본문보다 앞 · 전부 맞은 것이 있으면 일부 맞은 것을 섞지 않는다 ·
 * 비슷한 제목은 낱말 둘 이상이 겹쳐야 한다(한 낱말로는 모든 이슈가 비슷해진다).
 */
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { around, rank, score, titleSimilarity } from '../src/modules/search/rank.ts'

const q = (phrase: string, words: string[]) => ({ phrase, words })
const issue = (title: string, description = '') => [
  { name: 'title', text: title, weight: 3 },
  { name: 'description', text: description, weight: 1 },
]

test('통째로 맞은 자리가 가장 무겁다 — 낱말만 맞은 것보다 앞선다', () => {
  const exact = score(issue('로그인 오류 고치기'), q('로그인 오류', ['로그인', '오류']))
  const apart = score(issue('오류가 나는 로그인 화면'), q('로그인 오류', ['로그인', '오류']))
  assert.ok(exact.score > apart.score)
  // 떨어져 있어도 낱말이 전부 맞으면 «전부 맞음» 이다 — 예전 검색은 이것을 못 찾았다
  assert.equal(apart.all, true)
  assert.equal(apart.hits, 2)
})

test('제목에서 맞은 것이 설명에서 맞은 것보다 앞서고, 어디서 맞았는지를 말한다', () => {
  const inTitle = score(issue('환불 계산'), q('환불', ['환불']))
  const inBody = score(issue('결제 정리', '환불 금액을 다시 계산한다'), q('환불', ['환불']))
  assert.ok(inTitle.score > inBody.score)
  assert.deepEqual(inTitle.match, { field: 'title', text: '환불 계산' })
  assert.equal(inBody.match?.field, 'description')
  // 둘 다에서 맞으면 제목을 보인다
  assert.equal(score(issue('환불 계산', '환불 금액'), q('환불', ['환불'])).match?.field, 'title')
  // 제목에 없는 낱말이 있으면 **그 낱말이 맞은 자리**를 보인다 — 제목은 이미 보이고, 궁금한 것은 그 말이 어디 있나다
  const mixed = score(issue('결제 정리', '사파리에서만 반올림이 다르다'), q('결제 반올림', ['결제', '반올림']))
  assert.equal(mixed.all, true)
  assert.equal(mixed.match?.field, 'description')
  assert.ok(mixed.match?.text.includes('반올림'))
})

test('대소문자를 가리지 않고, 같은 낱말은 가장 무거운 자리 한 번만 센다', () => {
  const s = score(issue('API 키 발급', 'api 키를 다시 발급한다'), q('api', ['api']))
  assert.equal(s.hits, 1)
  assert.equal(s.match?.field, 'title')
})

test('아무것도 안 맞으면 0 — 낱말이 없는 검색은 통째로만 본다', () => {
  assert.equal(score(issue('보드 열 순서'), q('환불', ['환불'])).score, 0)
  assert.equal(score(issue('보드 열 순서'), q('열 순', [])).all, true)
  assert.equal(score(issue('보드 열 순서'), q('', [])).score, 0)
})

const row = (title: string, days: number, description = '') => ({ title, description, updatedAt: new Date(2026, 10, 11 - days) })
const fieldsOf = (r: { title: string; description: string }) => issue(r.title, r.description)

test('전부 맞은 줄이 있으면 그것들만 낸다 — 한 낱말만 맞은 줄을 섞지 않는다', () => {
  const rows = [row('로그인 화면 정리', 0), row('오류가 나는 로그인', 5), row('오류 문구 통일', 1)]
  const { items, partial } = rank(rows, fieldsOf, q('로그인 오류', ['로그인', '오류']), 20)
  assert.deepEqual(items.map((i) => i.title), ['오류가 나는 로그인'])
  assert.equal(partial, false)
})

test('전부 맞은 줄이 없으면 일부 맞은 줄을 내고 그렇다고 말한다 — 같은 점수면 최근 것이 앞선다', () => {
  const rows = [row('로그인 화면 정리', 3), row('오류 문구 통일', 1), row('보드 열 순서', 0)]
  const { items, partial } = rank(rows, fieldsOf, q('로그인 오류', ['로그인', '오류']), 20)
  assert.deepEqual(items.map((i) => i.title), ['오류 문구 통일', '로그인 화면 정리'])
  assert.equal(partial, true)
})

test('줄 수를 넘으면 점수가 높은 것부터 자른다', () => {
  const rows = [row('환불 정리', 0, ''), row('결제', 0, '환불'), row('환불 환불 계산', 9)]
  const { items } = rank(rows, fieldsOf, q('환불', ['환불']), 2)
  assert.equal(items.length, 2)
  assert.ok(items.every((i) => i.title.includes('환불')))
})

test('맞은 자리의 앞뒤 글 — 길면 양쪽을 줄인다', () => {
  const long = `${'가'.repeat(80)} 롤백 기준 ${'나'.repeat(80)}`
  const got = around(long, '롤백 기준')
  assert.ok(got?.startsWith('…') && got.endsWith('…') && got.includes('롤백 기준'))
  assert.equal(around('짧은 글', '없는 말'), null)
})

test('비슷한 제목 — 낱말 둘 이상이 겹쳐야 하고, 짧은 쪽을 얼마나 품는지로 잰다', () => {
  // 한쪽이 다른 쪽을 품는다
  assert.equal(titleSimilarity(['로그인', '오류'], ['로그인', '오류', '사파리', '에서만']), 1)
  assert.equal(titleSimilarity(['로그인', '오류', '문구'], ['로그인', '오류', '고치기', '사파리']), 2 / 3)
  // 한 낱말만 겹친 것은 비슷한 것이 아니다 — 「로그인」 한 낱말로는 모든 로그인 이슈가 비슷해진다
  assert.equal(titleSimilarity(['로그인', '오류'], ['로그인', '화면', '정리']), 0)
  // 한 낱말짜리 제목끼리 같으면 같은 것이다
  assert.equal(titleSimilarity(['환불'], ['환불']), 1)
  assert.equal(titleSimilarity(['환불'], ['환불', '계산']), 0)
  assert.equal(titleSimilarity([], ['환불']), 0)
  assert.equal(titleSimilarity(['API', '키'], ['api', '키']), 1)
})
