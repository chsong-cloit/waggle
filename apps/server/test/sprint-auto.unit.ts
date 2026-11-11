/**
 * 스프린트 자동 열기·넘기기의 판정(`work/sprint-auto.ts`).
 *
 * 지키는 것: 사람이 정한 것은 건드리지 않는다(유효한 진행 중 스프린트 · 미리 세워 둔 계획). 기간이 지났거나
 * 진행 중인 것이 없을 때만 움직이고, 새 스프린트는 앞 스프린트의 길이를 따른다.
 */
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { nextSprintName, planSprint, sprintDays } from '../src/modules/work/sprint-auto.ts'

const d = (s: string) => new Date(`${s}T00:00:00.000Z`)
const sprint = (id: string, name: string, state: string, from: string, to: string) => ({ id, name, state, startsOn: d(from), endsOn: d(to) })

test('진행 중이고 끝날 날이 안 지났으면 그대로 둔다 — 마지막 날도 «안 지남»', () => {
  const s = [sprint('s1', '스프린트 3', 'active', '2026-11-02', '2026-11-15')]
  assert.deepEqual(planSprint(d('2026-11-10'), s), { kind: 'keep', sprintId: 's1' })
  assert.deepEqual(planSprint(new Date('2026-11-15T23:30:00.000Z'), s), { kind: 'keep', sprintId: 's1' })
})

test('끝날 날이 지났으면 넘긴다 — 닫을 것을 가리키고, 같은 길이로 오늘부터 새로 연다', () => {
  const s = [sprint('s1', '스프린트 3', 'active', '2026-11-02', '2026-11-15')]
  assert.deepEqual(planSprint(d('2026-11-16'), s), {
    kind: 'open', name: '스프린트 4', startsOn: '2026-11-16', endsOn: '2026-11-29', closeId: 's1',
  })
})

test('사람이 미리 세워 둔 계획이 이긴다 — 오늘이 기간에 드는 계획 중 스프린트를 시작한다', () => {
  const s = [
    sprint('s1', '스프린트 3', 'active', '2026-11-02', '2026-11-15'),
    sprint('s2', '릴리스 준비', 'planned', '2026-11-16', '2026-11-22'),
    sprint('s3', '먼 계획', 'planned', '2026-12-01', '2026-12-14'),
  ]
  assert.deepEqual(planSprint(d('2026-11-17'), s), { kind: 'start', sprintId: 's2', closeId: 's1' })
  // 진행 중인 것이 유효하면 계획이 있어도 그대로다
  assert.deepEqual(planSprint(d('2026-11-10'), s), { kind: 'keep', sprintId: 's1' })
})

test('하나도 없으면 2주짜리 첫 스프린트를 연다', () => {
  assert.deepEqual(planSprint(d('2026-11-10'), []), {
    kind: 'open', name: '스프린트 1', startsOn: '2026-11-10', endsOn: '2026-11-23', closeId: null,
  })
})

test('진행 중인 것이 없으면 가장 최근에 끝난 스프린트의 길이를 따른다', () => {
  const s = [
    sprint('s1', 'Sprint 7', 'closed', '2026-10-01', '2026-10-07'),
    sprint('s0', 'Sprint 6', 'closed', '2026-09-01', '2026-09-14'),
  ]
  assert.deepEqual(planSprint(d('2026-11-10'), s), {
    kind: 'open', name: '스프린트 8', startsOn: '2026-11-10', endsOn: '2026-11-16', closeId: null,
  })
})

test('길이 — 양 끝을 다 세고, 이상한 길이는 본보기로 삼지 않는다', () => {
  assert.equal(sprintDays({ startsOn: d('2026-11-02'), endsOn: d('2026-11-15') }), 14)
  assert.equal(sprintDays({ startsOn: d('2026-11-02'), endsOn: d('2026-11-02') }), 14, '하루짜리')
  assert.equal(sprintDays({ startsOn: d('2026-01-01'), endsOn: d('2026-06-30') }), 14, '반년짜리')
  assert.equal(sprintDays(null), 14)
})

test('이름 — 가장 큰 번호 다음, 번호가 없으면 개수 다음', () => {
  assert.equal(nextSprintName(['스프린트 24', '스프린트 9']), '스프린트 25')
  assert.equal(nextSprintName(['릴리스 준비', '안정화']), '스프린트 3')
  assert.equal(nextSprintName([]), '스프린트 1')
})
