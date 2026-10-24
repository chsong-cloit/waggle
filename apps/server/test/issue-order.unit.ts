/**
 * 이슈 목록 정렬 — 키마다 방향과 뜻(`work/issue-order.ts`).
 *
 * 실제로 있었던 일: 받은 키를 그대로 `asc` 로 넘겨 «우선순위»가 글자 순(«높음»이 «최고» 위, «보통»이 맨 아래),
 * «최근 변경»이 가장 오래전 것부터 섰다(UI 시험 issues.spec.ts).
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { issueOrder, sortByPriority } from '../src/modules/work/issue-order.ts'

const at = (n: number) => new Date(2026, 0, 1, 0, 0, n)

test('우선순위는 정의된 차례(최고 → 높음 → 보통 → 낮음 → 최저) — 글자 순이 아니다', () => {
  const rows = ['normal', 'highest', 'low', 'high', 'lowest'].map((priority, i) => ({ id: `i${i}`, priority, createdAt: at(i) }))
  assert.deepEqual(sortByPriority(rows).map((r) => r.priority), ['highest', 'high', 'normal', 'low', 'lowest'])
})

test('같은 우선순위끼리는 최근에 만든 것이 먼저 · 모르는 값은 맨 뒤', () => {
  const rows = [
    { id: 'a', priority: 'high', createdAt: at(1) },
    { id: 'b', priority: '???', createdAt: at(9) },
    { id: 'c', priority: 'high', createdAt: at(5) },
  ]
  assert.deepEqual(sortByPriority(rows).map((r) => r.id), ['c', 'a', 'b'])
})

test('최근 변경은 방금 고친 것이 위 · 마감은 급한 것부터(없는 것은 뒤) · 키는 발급 차례', () => {
  assert.deepEqual(issueOrder('updatedAt')[0], { updatedAt: 'desc' })
  assert.deepEqual(issueOrder('dueOn')[0], { dueOn: { sort: 'asc', nulls: 'last' } })
  assert.deepEqual(issueOrder('key')[0], { createdAt: 'asc' })
  assert.deepEqual(issueOrder(undefined)[0], { createdAt: 'desc' })
  assert.deepEqual(issueOrder('아무거나')[0], { createdAt: 'desc' }, '모르는 키를 칸 이름으로 넘기지 않는다')
})
