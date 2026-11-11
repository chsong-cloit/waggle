/**
 * 바깥 도구(MCP)의 일 도구 — **바깥 AI 가 준 말을 Waggle 의 것과 대조하는 자리**(`mcp-host/work-render.ts`).
 *
 * 지키는 것: 완료 조건은 번호·글로 받되 어느 것인지 모르면 켜지 않는다. 옮길 상태는 이름이 아니라
 * 워크플로의 순서와 범주로 고른다(A-13). 돌려주는 글은 무엇이 저절로 움직였는지 말한다.
 */
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import {
  advanceTargets, dodOf, pickDod, renderMyWork, renderStarted,
} from '../src/modules/mcp-host/work-render.ts'
import { guarded } from '../src/modules/mcp-host/doc-render.ts'
import { epicByFolderName } from '../src/modules/code-session/placement.ts'

const dod = [
  { id: 'd-1', text: '부분 환불 두 번에도 금액이 음수가 되지 않는다', checked: false },
  { id: 'd-2', text: '단위 시험이 있다', checked: true },
  { id: 'd-3', text: '환불 이력에 남는다', checked: false },
]

test('완료 조건 — 번호로 고른다(«1» · «#3» · «1.»), 이미 켜진 것은 따로 센다', () => {
  const r = pickDod(dod, ['1', '#3', '2.'])
  assert.deepEqual(r.turn.map((d) => d.id), ['d-1', 'd-3'])
  assert.deepEqual(r.already.map((d) => d.id), ['d-2'])
  assert.deepEqual(r.unknown, [])
})

test('완료 조건 — 글의 일부로 고르되, 없는 번호·둘 이상에 맞는 글은 켜지 않는다', () => {
  assert.deepEqual(pickDod(dod, ['환불 이력']).turn.map((d) => d.id), ['d-3'])
  // «환불» 은 둘에 맞는다 — 어느 것인지 모르는 체크는 켜지 않는다
  const vague = pickDod(dod, ['환불', '9', '없는 조건'])
  assert.deepEqual(vague.turn, [])
  assert.deepEqual(vague.unknown, ['환불', '9', '없는 조건'])
  // 같은 것을 두 번 말해도 한 번
  assert.equal(pickDod(dod, ['1', '1', '음수가 되지 않는다']).turn.length, 1)
})

test('이슈의 dod 칸 — 모양이 다른 줄은 버린다', () => {
  assert.deepEqual(dodOf([{ id: 'a', text: ' 조건 ', checked: true }, { text: 'id 없음' }, null, 'x']), [{ id: 'a', text: '조건', checked: true }])
  assert.deepEqual(dodOf(null), [])
})

const statuses = [
  { id: 's-todo', name: '할 일', category: 'todo', order: 0 },
  { id: 's-doing', name: '진행 중', category: 'doing', order: 1 },
  { id: 's-review', name: '리뷰', category: 'doing', order: 2 },
  { id: 's-done', name: '완료', category: 'done', order: 3 },
]

test('마무리 — 지금 상태보다 뒤의 단계를 순서대로, «할 일» 로는 돌아가지 않는다', () => {
  assert.deepEqual(advanceTargets(statuses, 's-doing').targets.map((s) => s.name), ['리뷰', '완료'])
  assert.deepEqual(advanceTargets(statuses, 's-done').targets, [])
  // 순서가 뒤섞여 들어와도 order 로 본다 · 뒤에 놓인 «할 일» 범주(보류 등)는 건너뛴다
  const odd = [...statuses].reverse().concat([{ id: 's-hold', name: '보류', category: 'todo', order: 4 }])
  assert.deepEqual(advanceTargets(odd, 's-review').targets.map((s) => s.name), ['완료'])
})

test('마무리 — 상태 이름을 주면 그것 하나(공백·대소문자 무시), 없는 이름은 unknown', () => {
  assert.deepEqual(advanceTargets(statuses, 's-doing', ' 완료 ').targets.map((s) => s.id), ['s-done'])
  assert.deepEqual(advanceTargets(statuses, 's-doing', '진행중').targets, [])   // 지금 상태 — 옮길 것이 없다
  assert.equal(advanceTargets(statuses, 's-doing', 'QA').unknown, 'QA')
})

test('작업 시작의 답 — 무엇을 세웠고 무엇이 움직였는지, 읽을 문서와 다음에 부를 것을 말한다', () => {
  const out = renderStarted({
    issue: { key: 'WGL-142', title: '환불 금액 음수', type: 'bug', status: '진행 중', epic: 'WGL-12 결제 개편', sprint: '스프린트 7', dod },
    issueCreated: true, epicCreated: true, movedTo: '진행 중',
    docs: [{ id: 'doc-1', title: '환불 API', savedAt: '2026-11-10T03:00:00.000Z' }],
  })
  assert.match(out, /이슈 WGL-142 을 새로 만들었습니다\. 에픽 WGL-12 결제 개편 도 새로 만들었습니다\. 상태를 «진행 중» 로 옮겼습니다\./)
  assert.match(out, /상태 «진행 중» · 에픽 WGL-12 결제 개편 · 스프린트 «스프린트 7»/)
  assert.match(out, /1\. \[ \] 부분 환불 두 번에도 금액이 음수가 되지 않는다\n2\. \[x\] 단위 시험이 있다/)
  assert.match(out, /- 환불 API · 저장 2026-11-10 \(id: doc-1\)/)
  assert.match(out, /finish_work\(issue: "WGL-142"\)/)

  const cont = renderStarted({
    issue: { key: 'WGL-10', title: '이어 하기', type: 'task', status: '진행 중', epic: null, sprint: null, dod: [] },
    issueCreated: false, epicCreated: false, movedTo: null, docs: [],
  })
  assert.match(cont, /하던 이슈 WGL-10 을 이어 갑니다\./)
  assert.doesNotMatch(cont, /옮겼습니다/)
  assert.match(cont, /에픽 없음 · 스프린트 밖/)
  assert.match(cont, /완료 조건: 없음/)
  assert.match(cont, /팀 문서가 아직 없습니다/)
})

test('내 일 — 스프린트 한 줄, 하고 있는 일과 맡은 할 일을 가른다', () => {
  const out = renderMyWork({
    sprint: { name: '스프린트 7', endsOn: '2026-11-20T00:00:00.000Z', issueCount: 14, issueDone: 5 },
    issues: [
      { key: 'WGL-142', title: '환불', status: '진행 중', category: 'doing', epic: 'WGL-12 결제', inSprint: true, dodDone: 1, dodTotal: 3 },
      { key: 'WGL-150', title: '다음 일', status: '할 일', category: 'todo', epic: null, inSprint: false, dodDone: 0, dodTotal: 0 },
    ],
  }, new Date('2026-11-11T00:00:00.000Z'))
  assert.match(out, /이번 스프린트: «스프린트 7» · 2026-11-20 까지\(9일 남음\) · 이슈 14건 중 5건 끝남/)
  assert.match(out, /하고 있는 일:\n- WGL-142 환불 — «진행 중» · 에픽 WGL-12 결제 · 완료 조건 1\/3/)
  assert.match(out, /맡은 할 일:\n- WGL-150 다음 일 — «할 일» · 스프린트 밖/)

  const empty = renderMyWork({ sprint: null, issues: [] })
  assert.match(empty, /진행 중인 스프린트가 없습니다/)
  assert.match(empty, /하고 있는 일이 없습니다/)
})

test('도구 결과 — 실패는 던지지 않고 사람 말로 돌려준다', async () => {
  assert.deepEqual(await guarded(async () => '됨'), { content: [{ type: 'text', text: '됨' }] })
  const bad = await guarded(async () => { throw new Error('하고 있는 이슈가 여럿입니다') })
  assert.equal(bad.isError, true)
  assert.equal(bad.content[0]!.text, '하고 있는 이슈가 여럿입니다')
})

test('폴더 이름과 같은 이름의 에픽을 되찾는다 — 부를 때마다 에픽이 하나씩 더 서지 않게', () => {
  const epics = [{ id: 'e-1', title: '결제 개편' }, { id: 'e-2', title: ' Waggle ' }]
  assert.equal(epicByFolderName(epics, '/Users/me/Project/waggle/')?.id, 'e-2')
  assert.equal(epicByFolderName(epics, '/Users/me/other'), null)
  assert.equal(epicByFolderName(epics, null), null)
})
