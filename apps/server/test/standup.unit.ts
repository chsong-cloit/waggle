/**
 * 스탠드업 초안 — 기록을 세 묶음으로(DB·모델 없음). 실행: pnpm test:unit
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { MAX_LINES, buildStandup, previousWorkday, sinceLabel, standupText, workdaysBetween, type StandupFacts } from '../src/modules/inbox/standup.ts'

const ref = (n: number) => ({ key: `WGL-${n}`, title: `이슈 ${n}` })
const facts = (over: Partial<StandupFacts> = {}): StandupFacts => ({
  finished: [], started: [], created: [], coded: [], merged: [], doing: [], next: [], overdue: [], stale: [], failing: [], ...over,
})

test('어제 한 일 — 한 이슈는 한 줄이다. 끝낸 이슈를 «진행» 으로 또 적지 않는다', () => {
  const s = buildStandup(facts({
    finished: [ref(1)],
    coded: [{ ...ref(1), turns: 5 }, { ...ref(2), turns: 3 }],
    started: [ref(2), ref(3)],
    created: [ref(3), ref(4)],
  }))
  assert.deepEqual(s.did.map((l) => `${l.tag} ${l.issueKey} ${l.note}`), [
    'done WGL-1 ', 'progress WGL-2 코딩 세션 요청 3번', 'progress WGL-3 시작', 'created WGL-4 ',
  ])
})

test('머지는 끝낸 이슈여도 따로 적는다 — 무엇이 나갔는지는 다른 사실이다', () => {
  const s = buildStandup(facts({ finished: [ref(1)], merged: [{ label: 'PR #12', issue: ref(1) }] }))
  assert.deepEqual(s.did.map((l) => `${l.tag} ${l.issueKey} ${l.note}`), ['done WGL-1 ', 'merged WGL-1 PR #12'])
})

test('오늘 할 일 — 진행 중인 것이 먼저, 그 뒤에 스프린트의 다음 것 조금. 진행 중인 것이 없으면 다음 것을 넉넉히', () => {
  const next = [1, 2, 3, 4].map((n) => ({ ...ref(n), status: '할 일' }))
  const busy = buildStandup(facts({ doing: [{ ...ref(9), status: '진행 중' }], next }))
  assert.deepEqual(busy.today.map((l) => l.issueKey), ['WGL-9', 'WGL-1', 'WGL-2'])
  assert.equal(busy.today[0]!.note, '진행 중')
  const idle = buildStandup(facts({ next }))
  assert.deepEqual(idle.today.map((l) => l.issueKey), ['WGL-1', 'WGL-2', 'WGL-3', 'WGL-4'])
  // 진행 중인 이슈가 «다음 것» 에 또 나오지 않는다
  assert.deepEqual(buildStandup(facts({ doing: [{ ...ref(1), status: '진행 중' }], next })).today.map((l) => l.issueKey), ['WGL-1', 'WGL-2', 'WGL-3'])
})

test('막힌 것 — 한 이슈는 가장 급한 사유 하나만. 기한 지남 → 검사 실패 → 조용함', () => {
  const s = buildStandup(facts({
    overdue: [{ ...ref(1), days: 3 }],
    failing: [{ label: 'PR #7', issue: ref(1) }, { label: 'MR !4', issue: ref(2) }],
    stale: [{ ...ref(2), days: 4 }, { ...ref(3), days: 5 }],
  }))
  assert.deepEqual(s.blocked.map((l) => `${l.issueKey} ${l.note}`), [
    'WGL-1 기한이 3일 지났습니다', 'WGL-2 MR !4 검사 실패', 'WGL-3 5일째 움직임이 없습니다',
  ])
})

test('묶음마다 줄 수에 상한이 있다', () => {
  const many = Array.from({ length: MAX_LINES + 5 }, (_, i) => ref(i + 1))
  const s = buildStandup(facts({ finished: many, doing: many.map((m) => ({ ...m, status: '진행 중' })), overdue: many.map((m) => ({ ...m, days: 1 })) }))
  assert.equal(s.did.length, MAX_LINES)
  assert.equal(s.today.length, MAX_LINES)
  assert.equal(s.blocked.length, MAX_LINES)
})

test('보낼 글 — 빈 묶음은 «없음» 이라고 적는다', () => {
  const text = standupText(buildStandup(facts({ finished: [ref(1)], doing: [{ ...ref(2), status: '진행 중' }] })), '어제')
  assert.equal(text, [
    '어제 한 일', '- 끝냄 WGL-1 이슈 1', '',
    '오늘 할 일', '- WGL-2 이슈 2 — 진행 중', '',
    '막힌 것', '- 없음',
  ].join('\n'))
})

test('«어제» 는 앞선 근무일이다 — 월요일의 어제는 금요일', () => {
  assert.equal(previousWorkday('2026-11-11'), '2026-11-10') // 수 → 화
  assert.equal(previousWorkday('2026-11-09'), '2026-11-06') // 월 → 금
  assert.equal(previousWorkday('2026-11-08'), '2026-11-06') // 일 → 금
  assert.equal(previousWorkday('2026-01-01'), '2025-12-31') // 해 넘김
  assert.equal(sinceLabel('2026-11-11', '2026-11-10'), '어제')
  assert.equal(sinceLabel('2026-11-09', '2026-11-06'), '지난 금요일부터')
})

test('근무일 수 — 주말은 세지 않는다', () => {
  assert.equal(workdaysBetween('2026-11-06', '2026-11-09'), 1) // 금 → 월
  assert.equal(workdaysBetween('2026-11-04', '2026-11-11'), 5) // 수 → 다음 수
  assert.equal(workdaysBetween('2026-11-11', '2026-11-11'), 0)
})
