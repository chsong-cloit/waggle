/**
 * 실행 접근 통제 — **남의 실행은 없는 것이다. 팀 일의 실행만 팀장이 본다.**
 *
 * 실제로 있었던 일: `GET /api/runs/:id` · `GET /api/grounds/:id` 는 판정 없이 id 만 알면
 * 열렸다. 문서 세션 턴이면 그 사람이 친 말과 받은 답이 통째로 나간다(A-10). 격리 실행·
 * 되묻기 답·«반영됨» 표시는 남의 실행에도 눌렸고, `GET /api/runs` 는 누구나 `actorId` 만
 * 바꿔 남의 실행 목록을 받았다.
 *
 * 규칙을 라우트마다 적으면 라우트가 늘 때 한 벌씩 빠진다 — 그래서 `run-access.ts` 한 벌을
 * 두고 여기서 그 한 벌을 지킨다.
 */
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { canActOnRun, canSeeRun, isPersonalRun, isTeamViewer, runListScope } from '../src/modules/llm/run-access.ts'

const teamRun = { actorId: '만든이', originKind: 'epic' }
const sessionRun = { actorId: '주인', originKind: 'session_turn' }
const queryRun = { actorId: '주인', originKind: 'session' }

test('만든 사람은 보고 손댄다', () => {
  assert.equal(canSeeRun(teamRun, { id: '만든이', role: 'member' }), true)
  assert.equal(canActOnRun(teamRun, '만든이'), true)
})

test('세션 주인은 그 세션의 실행을 보고 손댄다 — 만든 사람이 아니어도', () => {
  const run = { actorId: '예전이름', originKind: 'session_turn' }
  assert.equal(canActOnRun(run, '주인', '주인'), true)
  assert.equal(canSeeRun(run, { id: '주인', role: 'member' }, '주인'), true)
})

test('팀장·관리자는 팀 일의 실행을 본다 — 손대지는 못한다', () => {
  for (const role of ['lead', 'admin']) {
    assert.equal(canSeeRun(teamRun, { id: '팀장', role }), true, `${role} 은 실행 이력 전체를 본다`)
    assert.equal(canActOnRun(teamRun, '팀장'), false, '격리 실행, 되묻기 답은 주인만: 남의 세션 파일이 실려 간다')
  }
})

test('팀원은 남의 실행을 못 본다', () => {
  assert.equal(canSeeRun(teamRun, { id: '남', role: 'member' }), false)
  assert.equal(canSeeRun(teamRun, { id: '남', role: null }), false, '역할을 못 읽으면 가장 좁게')
})

test('개인 대화의 실행은 팀장·관리자에게도 안 보인다 (A-10)', () => {
  assert.equal(isPersonalRun(sessionRun), true)
  assert.equal(isPersonalRun(queryRun), true)
  for (const role of ['lead', 'admin']) {
    assert.equal(canSeeRun(sessionRun, { id: '팀장', role }, '주인'), false, '실행 상세에는 사람이 친 말과 답이 그대로 있다')
    assert.equal(canSeeRun(queryRun, { id: '팀장', role }), false)
  }
})

test('빈 사용자 id 는 아무것도 열지 않는다', () => {
  // 세션 주인을 못 찾았을 때(`null`)와 빈 id 가 서로를 열쇠로 삼지 않는다
  assert.equal(canActOnRun({ actorId: '' }, ''), false)
  assert.equal(canActOnRun({ actorId: '주인' }, '', ''), false)
  assert.equal(canSeeRun({ actorId: '', originKind: 'epic' }, { id: '', role: 'admin' }), false)
})

test('팀장 판정은 두 역할뿐이다', () => {
  assert.equal(isTeamViewer('lead'), true)
  assert.equal(isTeamViewer('admin'), true)
  assert.equal(isTeamViewer('member'), false)
  assert.equal(isTeamViewer(undefined), false)
})

/* ── 목록 범위 ───────────────────────────────────── */

test('팀원의 목록은 제 실행뿐이다', () => {
  assert.deepEqual(runListScope({ id: '나', role: 'member' }), { actorId: '나' })
  assert.deepEqual(runListScope({ id: '나', role: 'member' }, '나'), { actorId: '나' })
})

test('팀원이 남의 사람으로 거르면 거절한다 — 조용히 제 것으로 바꾸지 않는다', () => {
  // 바꿔 주면 「그 사람은 실행이 없다」는 거짓말이 된다
  assert.equal(runListScope({ id: '나', role: 'member' }, '남'), null)
})

test('팀장의 목록은 제 것 + 남의 팀 일 실행 — 남의 개인 대화는 목록에도 없다', () => {
  const all = runListScope({ id: '팀장', role: 'lead' }) as { OR: Array<Record<string, unknown>> }
  assert.deepEqual(all.OR[0], { actorId: '팀장' })
  assert.deepEqual(all.OR[1], { originKind: { notIn: ['session_turn', 'session'] } })

  assert.deepEqual(runListScope({ id: '팀장', role: 'admin' }, '남'), { actorId: '남', originKind: { notIn: ['session_turn', 'session'] } })
  assert.deepEqual(runListScope({ id: '팀장', role: 'admin' }, '팀장'), { actorId: '팀장' }, '제 것을 고르면 제 대화도 나온다')
})

test('사용자가 없으면 목록도 없다', () => {
  assert.equal(runListScope({ id: '', role: 'admin' }), null)
})
