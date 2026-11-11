/**
 * 지표 내보내기(`insight/report-csv.ts`) — «.csv» 가 **표**인지 본다.
 *
 * 예전에는 객체 응답을 `JSON.stringify` 해서 «.csv» 이름으로 JSON 한 줄이 나갔다.
 * 여기서는 ① 머리줄이 화면 표의 열 이름인지 ② 따옴표·쉼표·줄바꿈이 든 칸이 깨지지 않는지
 * ③ 수식처럼 보이는 제목이 실행되지 않는지 ④ 빈 지표도 머리줄은 내는지 본다.
 */
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { csvCell, reportTable, toCsv } from '../src/modules/insight/report-csv.ts'

test('남은 양 — 화면 표와 같은 열(일차·날짜·담긴 양·남은 양), 줄마다 하루', () => {
  const csv = toCsv(reportTable({
    kind: 'burndown', total: 6, done: 3, remaining: 3, unsized: 1,
    points: [
      { day: 1, date: '2026-10-21', scope: 0, remaining: 0 },
      { day: 2, date: '2026-10-22', scope: 6, remaining: 3 },
    ],
  }))
  assert.equal(csv, '일차,날짜,담긴 양,남은 양\r\n1,2026-10-21,0,0\r\n2,2026-10-22,6,3')
  assert.ok(!csv.trimStart().startsWith('{'), 'JSON 이 아니다')
})

test('상태별 정체 — 열 이름은 상태 이름이고, 나온 차례대로 선다', () => {
  const csv = toCsv(reportTable({
    kind: 'cfd',
    columns: [{ id: 'S1', name: '할 일' }, { id: 'S2', name: '완료' }],
    points: [{ date: '2026-10-22', counts: { S2: 1, S1: 2 } }, { date: '2026-10-23', counts: { S1: 1, S2: 2, none: 1 } }],
  }))
  assert.equal(csv.split('\r\n')[0], '날짜,완료,할 일,상태 없음')
  assert.equal(csv.split('\r\n')[2], '2026-10-23,2,1,1')
})

test('스프린트 비교 · 에픽 — 화면처럼 «—» · «하위 이슈 없음» 으로 쓴다(0% 가 아니다)', () => {
  const sprint = toCsv(reportTable({
    kind: 'sprint',
    sprints: [{ name: '빈 스프린트', startsOn: new Date('2026-10-01T00:00:00Z'), endsOn: '2026-10-14T00:00:00.000Z', committed: 0, done: 0, rate: null, doneCount: 0, issueCount: 0 }],
  }))
  assert.equal(sprint.split('\r\n')[1], '빈 스프린트,2026-10-01 ~ 2026-10-14,0,0,없음,0 / 0')

  const epic = toCsv(reportTable({
    kind: 'epic',
    epics: [{ title: '빈 에픽', progress: null, remaining: null, late: false }, { title: '에픽', progress: { done: 1, total: 4, percent: 25 }, remaining: 3, late: true }],
  }))
  assert.deepEqual(epic.split('\r\n'), ['에픽,진척,잔여,지연', '빈 에픽,하위 이슈 없음,없음,', '에픽,1/4 (25%),3,지연'])
})

test('쉼표·따옴표·줄바꿈이 든 칸은 따옴표로 묶고, 안의 따옴표는 둘로 쓴다', () => {
  assert.equal(csvCell('로그인, 회원가입'), '"로그인, 회원가입"')
  assert.equal(csvCell(`'"큰" 따옴표'`), `"'""큰"" 따옴표'"`)
  assert.equal(csvCell('두\n줄'), '"두\n줄"')
  assert.equal(csvCell(3), '3')
  assert.equal(csvCell(-1), '-1', '숫자 칸은 건드리지 않는다')
  assert.equal(csvCell(null), '')
})

test('수식처럼 시작하는 글자 칸은 앞에 따옴표 하나를 붙인다 — 표 프로그램이 실행하지 않게', () => {
  assert.equal(csvCell('=HYPERLINK("x")'), `"'=HYPERLINK(""x"")"`)
  assert.equal(csvCell('+1 하기'), "'+1 하기")
  assert.equal(csvCell('@멘션'), "'@멘션")
})

test('줄이 없어도 머리줄은 낸다 — 빈 파일은 «고장» 으로 읽힌다', () => {
  assert.equal(toCsv(reportTable({ kind: 'throughput', total: 0, byDay: [] })), '날짜,추가,완료')
})

test('화면에 표가 없는 종류도 JSON 한 덩이가 아니라 칸으로 편다', () => {
  const csv = toCsv(reportTable({ kind: 'version', releases: [{ id: 'R1', name: 'v1' }] }))
  assert.equal(csv, 'id,name\r\nR1,v1')
  const control = toCsv(reportTable({ kind: 'control', average: 0, p50: 0, p90: 0, points: [] }))
  assert.equal(control, 'average,p50,p90\r\n0,0,0')
})
