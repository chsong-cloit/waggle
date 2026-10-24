/**
 * 에픽 판정 — 기간 순서 · 제목 중복 · 진척 두 기준(`work/epic-rules.ts`).
 *
 * 실제로 있었던 일: 종료일이 시작일보다 앞선 기간이 200 으로 저장됐고, 쪼개기 만들기는 이미 있는 제목을
 * 그대로 한 번 더 만들었고, 크기 기준 진척은 크기를 안 적은 이슈를 조용히 빼서 실제보다 앞서 보였다
 * (UI 시험 epics.spec.ts).
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { datesOutOfOrder, epicProgress, findDuplicate, isIsoDay, sameTitle } from '../src/modules/work/epic-rules.ts'

test('날짜 꼴 — YYYY-MM-DD 이고 달력에 있는 날만', () => {
  assert.equal(isIsoDay('2026-10-24'), true)
  assert.equal(isIsoDay('2026-02-31'), false, '없는 날은 다음 달로 넘기지 않는다')
  assert.equal(isIsoDay('2026-13-01'), false)
  assert.equal(isIsoDay('2026-1-5'), false)
  assert.equal(isIsoDay('어제'), false)
})

test('종료가 시작보다 앞이면 거꾸로 — 같은 날은 하루짜리, 한쪽이 비면 판정하지 않는다', () => {
  assert.equal(datesOutOfOrder('2026-10-10', '2026-10-09'), true)
  assert.equal(datesOutOfOrder('2026-10-10', '2026-10-10'), false)
  assert.equal(datesOutOfOrder('2026-10-10', '2026-11-01'), false)
  assert.equal(datesOutOfOrder(null, '2026-10-01'), false)
  assert.equal(datesOutOfOrder('2026-10-10', null), false)
})

test('제목 중복 — 앞뒤·겹친 공백만 무시하고, 고른 것을 돌려준다', () => {
  const rows = [{ key: 'W-1', title: '로그인 고치기' }, { key: 'W-2', title: '로그인(웹)' }]
  assert.equal(sameTitle('  로그인   고치기 ', '로그인 고치기'), true)
  assert.equal(findDuplicate(' 로그인 고치기', rows)?.key, 'W-1')
  assert.equal(findDuplicate('로그인(앱)', rows), undefined, '일부러 나눈 제목은 중복이 아니다')
})

test('진척 — 건수와 크기를 함께 내고, 크기 미입력을 센다', () => {
  const p = epicProgress([
    { size: 3, done: true },
    { size: 5, done: false },
    { size: null, done: true },
  ])
  assert.deepEqual(
    { done: p.done, total: p.total, sizeDone: p.sizeDone, sizeTotal: p.sizeTotal, unsized: p.unsized, size: p.size, category: p.category },
    { done: 2, total: 3, sizeDone: 3, sizeTotal: 8, unsized: 1, size: 38, category: 'doing' },
  )
  assert.equal(epicProgress([{ size: null, done: false }]).size, 0, '크기 합이 0 이면 0 — 나누지 않는다')
  assert.equal(epicProgress([{ size: 1, done: true }]).category, 'done')
})
