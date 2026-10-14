/**
 * 업무 코어의 순수 판정 — **조용히 통과시키면 화면이 거짓말을 하게 되는 것들.**
 *
 *  - 판 조건이 `projectId`·`archived` 를 덮어써 남의 카드가 판에 서지 않는가
 *  - 상태 저장이 남는 상태를 지우지 않는가(지우면 전이가 FK 로 전멸한다)
 *  - 이슈가 갈 곳을 남는 상태로만 받는가
 *  - 실행기가 모르는 규칙을 저장 때 거절하는가
 *  - 올린 사람이 적은 형식으로 스크립트가 도는 파일을 inline 으로 내주지 않는가
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  InvalidInput, boardFilterWhere, checkTransitionRules, downloadDisposition, parseDay, planStatusSave,
} from '../src/modules/work/work-rules.ts'

/* ── 판 조건 ── */

test('판 조건은 허용한 칸만 where 에 넣는다', () => {
  assert.deepEqual(boardFilterWhere(undefined), {})
  assert.deepEqual(boardFilterWhere({ assigneeId: 'u1', priority: ['high', 'highest'], labels: 'api', epicId: null }), {
    assigneeId: 'u1',
    priority: { in: ['high', 'highest'] },
    labels: { hasSome: ['api'] },
    epicId: null,
  })
})

test('판이 정하는 칸(projectId·sprintId·archived)은 조건으로 덮지 못한다', () => {
  for (const field of ['projectId', 'sprintId', 'archived', 'level', 'OR']) {
    assert.throws(() => boardFilterWhere({ [field]: 'x' }), InvalidInput, field)
  }
})

test('값이 문자열·null·그 목록이 아니면 거절한다 — Prisma 연산자를 실어 보내지 못한다', () => {
  assert.throws(() => boardFilterWhere({ assigneeId: { not: 'u1' } }), InvalidInput)
  assert.throws(() => boardFilterWhere([]), InvalidInput)
  assert.throws(() => boardFilterWhere('assigneeId'), InvalidInput)
})

/* ── 날짜 ── */

test('못 읽는 날짜는 null — Invalid Date 를 DB 로 보내지 않는다', () => {
  assert.equal(parseDay('2026-13-45'), null)
  assert.equal(parseDay(''), null)
  assert.equal(parseDay(undefined), null)
  assert.equal(parseDay('2026-10-14')?.toISOString().slice(0, 10), '2026-10-14')
})

/* ── 상태 저장 ── */

const existing = [
  { id: 'S_TODO', name: '할 일' },
  { id: 'S_DOING', name: '진행 중' },
  { id: 'S_DONE', name: '완료' },
]

test('이름만 고친 저장은 아무것도 지우지 않는다 — 전이가 산다', () => {
  const plan = planStatusSave(existing, [
    { id: 'S_TODO', name: '해야 할 일', category: 'todo', order: 0 },
    { id: 'S_DOING', name: '진행 중', category: 'doing', order: 1 },
    { id: 'S_DONE', name: '완료', category: 'done', order: 2 },
  ], undefined)
  assert.deepEqual(plan.removed, [])
  assert.deepEqual(plan.renamed, ['S_TODO'])
})

test('이름을 맞바꾸는 저장도 두 줄 다 «바뀐 이름»으로 잡는다', () => {
  const plan = planStatusSave(existing, [
    { id: 'S_TODO', name: '진행 중', category: 'todo', order: 0 },
    { id: 'S_DOING', name: '할 일', category: 'doing', order: 1 },
    { id: 'S_DONE', name: '완료', category: 'done', order: 2 },
  ], undefined)
  assert.deepEqual(plan.renamed.sort(), ['S_DOING', 'S_TODO'])
})

test('빠진 줄만 지우고, 새 줄은 id 없이 만든다', () => {
  const plan = planStatusSave(existing, [
    { id: 'S_TODO', name: '할 일', category: 'todo', order: 0 },
    { name: '검토', category: 'doing', order: 1 },
    { id: 'S_DONE', name: '완료', category: 'done', order: 2 },
  ], { S_DOING: 'S_TODO' })
  assert.deepEqual(plan.removed, [{ id: 'S_DOING', name: '진행 중' }])
  assert.deepEqual(plan.moveTo, { S_DOING: 'S_TODO' })
  assert.equal(plan.rows[1].id, undefined)
})

test('이슈는 남는 상태로만 옮긴다 — 함께 지워지는 상태·없는 상태·남는 상태에서 출발은 거절', () => {
  const rows = [
    { id: 'S_TODO', name: '할 일', category: 'todo', order: 0 },
    { id: 'S_DONE', name: '완료', category: 'done', order: 1 },
  ]
  assert.throws(() => planStatusSave(existing, rows, { S_DOING: 'S_GONE' }), InvalidInput)
  assert.throws(() => planStatusSave(existing, rows, { S_TODO: 'S_DONE' }), InvalidInput)
  const twoGone = [{ id: 'S_DONE', name: '완료', category: 'done', order: 0 }]
  assert.throws(() => planStatusSave(existing, twoGone, { S_TODO: 'S_DOING' }), InvalidInput)
})

test('남의 프로젝트 상태 id · 같은 id 두 번 · 같은 이름 두 번 · 모르는 범주 · 완료 없음은 거절', () => {
  const done = { id: 'S_DONE', name: '완료', category: 'done', order: 9 }
  assert.throws(() => planStatusSave(existing, [{ id: 'OTHER', name: 'x', category: 'todo', order: 0 }, done], undefined), InvalidInput)
  assert.throws(() => planStatusSave(existing, [{ id: 'S_TODO', name: 'a', category: 'todo', order: 0 }, { id: 'S_TODO', name: 'b', category: 'todo', order: 1 }, done], undefined), InvalidInput)
  assert.throws(() => planStatusSave(existing, [{ name: '완료', category: 'todo', order: 0 }, done], undefined), InvalidInput)
  assert.throws(() => planStatusSave(existing, [{ name: '보류', category: 'blocked', order: 0 }, done], undefined), InvalidInput)
  assert.throws(() => planStatusSave(existing, [{ id: 'S_TODO', name: '할 일', category: 'todo', order: 0 }], undefined), InvalidInput)
  assert.throws(() => planStatusSave(existing, [], undefined), InvalidInput)
  assert.throws(() => planStatusSave(existing, [{ name: '   ', category: 'done', order: 0 }], undefined), InvalidInput)
})

/* ── 전이 규칙 ── */

test('화면이 고를 수 있는 규칙은 전부 저장된다', () => {
  const r = checkTransitionRules('완료로', {
    conditions: [{ type: 'role', role: 'lead' }, { type: 'assignee_self' }, { type: 'reporter_self' }, { type: 'has_assignee' }],
    validators: [{ type: 'field_required', field: 'assigneeId' }, { type: 'dod_checked' }, { type: 'size_required' }],
    postFunctions: [{ type: 'set_done_at' }, { type: 'clear_assignee' }],
  })
  assert.equal(r.conditions.length, 4)
  assert.equal(r.postFunctions.length, 2)
})

test('실행기가 모르는 규칙·값이 빠진 규칙은 저장 때 거절한다', () => {
  assert.throws(() => checkTransitionRules('t', { postFunctions: [{ type: 'notify' }] }), InvalidInput)
  assert.throws(() => checkTransitionRules('t', { conditions: [{ type: 'in_group' }] }), InvalidInput)
  assert.throws(() => checkTransitionRules('t', { validators: [{ kind: 'dod_checked' }] }), InvalidInput)
  assert.throws(() => checkTransitionRules('t', { conditions: [{ type: 'role' }] }), InvalidInput)
  assert.throws(() => checkTransitionRules('t', { validators: [{ type: 'field_required' }] }), InvalidInput)
  assert.throws(() => checkTransitionRules('t', { conditions: { type: 'role', role: 'lead' } }), InvalidInput)
  assert.deepEqual(checkTransitionRules('t', {}), { conditions: [], validators: [], postFunctions: [] })
})

/* ── 첨부 내려받기 ── */

test('그림·pdf·글만 inline 으로 연다', () => {
  assert.deepEqual(downloadDisposition('image/png'), { contentType: 'image/png', inline: true })
  assert.deepEqual(downloadDisposition('application/pdf'), { contentType: 'application/pdf', inline: true })
  assert.deepEqual(downloadDisposition('text/plain'), { contentType: 'text/plain; charset=utf-8', inline: true })
  assert.deepEqual(downloadDisposition('TEXT/PLAIN; charset=EUC-KR'), { contentType: 'text/plain; charset=euc-kr', inline: true })
})

test('스크립트가 돌 수 있는 형식은 내려받기로만 준다', () => {
  for (const t of ['text/html', 'image/svg+xml', 'application/xhtml+xml', 'text/javascript', 'application/xml']) {
    assert.equal(downloadDisposition(t).inline, false, t)
  }
})

test('헤더에 실을 수 없는 형식은 알 수 없는 파일로 낸다', () => {
  assert.deepEqual(downloadDisposition('text/html\r\nSet-Cookie: x=1'), { contentType: 'application/octet-stream', inline: false })
  assert.deepEqual(downloadDisposition(''), { contentType: 'application/octet-stream', inline: false })
})
