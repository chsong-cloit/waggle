/**
 * 실행 이력 — «승인 당시 / 지금» 대조와 기간 거르개. 스택 없이 돈다.
 *
 * 지키는 것은 둘이다.
 *  ① **지금 판의 «같은 절»은 제목으로 찾는다.** 앵커(`s0`·`s1` …)는 승인본 안의 순서라, 앞에 절이
 *     하나 끼면 같은 앵커가 다른 절을 가리킨다. 그 절을 «지금» 칸에 띄우면 사람은 «이 절이 이렇게
 *     바뀌었다» 로 읽는다 — 사실이 아닌데 사실처럼 보인다. 같은 제목이 없으면 «없음» 이다.
 *  ② 날짜로 읽히지 않는 기간은 쿼리까지 가지 않는다 — `Invalid Date` 가 500 으로 바뀌던 자리다.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { matchSection } from '../src/modules/insight/ground-compare.ts'
import { periodRange } from '../src/modules/insight/period.ts'

const v2 = [
  { anchor: 's0', heading: '개요' },
  { anchor: 's1', heading: '끼운 절' },
  { anchor: 's2', heading: '롤백 기준' },
]

test('제목이 같은 절을 고른다 — 앞에 절이 끼어 앵커가 밀려도', () => {
  assert.deepEqual(matchSection({ anchor: 's1', heading: '롤백 기준' }, v2), { anchor: 's2' })
})

test('같은 제목이 여럿이면 앵커까지 같은 절을 고르고, 없으면 첫 절', () => {
  const twins = [
    { anchor: 's0', heading: '메모' },
    { anchor: 's1', heading: '메모' },
  ]
  assert.deepEqual(matchSection({ anchor: 's1', heading: '메모' }, twins), { anchor: 's1' })
  assert.deepEqual(matchSection({ anchor: 's5', heading: '메모' }, twins), { anchor: 's0' })
})

test('제목 앞뒤 공백은 같은 제목으로 본다', () => {
  assert.deepEqual(matchSection({ anchor: 's2', heading: ' 롤백 기준 ' }, v2), { anchor: 's2' })
})

test('지금 판에 같은 제목이 없으면 «없음» — 같은 앵커의 다른 절을 대신 고르지 않는다', () => {
  assert.equal(matchSection({ anchor: 's1', heading: '배포 절차' }, v2), null)
  assert.equal(matchSection({ anchor: 's1', heading: '배포 절차' }, []), null)
})

test('그때도 절을 특정하지 않았으면(앵커 없는 옛 근거) 지금도 승인본 머리', () => {
  assert.deepEqual(matchSection({ anchor: null, heading: null }, v2), { anchor: null })
  // 앵커는 있었지만 그때 판에서 절을 못 찾은 근거 — 그때 칸도 머리를 보였다.
  assert.deepEqual(matchSection({ anchor: 's9', heading: null }, v2), { anchor: null })
})

test('기간 — 없으면 조건 없음, 있으면 시각 조건', () => {
  assert.deepEqual(periodRange(), {})
  assert.deepEqual(periodRange('', ''), {})
  const r = periodRange('2026-10-01T00:00:00.000Z', '2026-10-24T00:00:00.000Z')
  assert.equal(r?.range?.gte?.toISOString(), '2026-10-01T00:00:00.000Z')
  assert.equal(r?.range?.lte?.toISOString(), '2026-10-24T00:00:00.000Z')
  assert.deepEqual(Object.keys(periodRange('2026-10-01T00:00:00.000Z')?.range ?? {}), ['gte'])
})

test('기간 — 날짜로 읽히지 않으면 null(부르는 쪽이 400)', () => {
  assert.equal(periodRange('어제'), null)
  assert.equal(periodRange(undefined, 'not-a-date'), null)
  assert.equal(periodRange('2026-10-01T00:00:00.000Z', 'not-a-date'), null)
})
