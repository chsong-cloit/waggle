/**
 * 세션 목록의 «승인 대기 {n}» — **사람이 눌러야 하는 카드인가** 의 판정(`code-session/pending.ts`).
 *
 * 지키는 것: 화면의 카드가 버튼을 그리는 조건과 같다. 둘이 갈라지면 목록은 「승인 대기 2」라는데
 * 세션을 열면 누를 것이 없거나(사람은 목록을 못 믿게 된다), 그 반대가 된다.
 */
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { CARD_KINDS, STATE_ONLY_KINDS, awaitsHuman } from '../src/modules/code-session/pending.ts'

const card = (kind: string, payload: unknown = {}, accepted = false) => ({ kind, accepted, payload })

test('반영·실행·시작·옮기기를 기다리는 카드는 센다', () => {
  for (const kind of ['edit', 'command', 'mcp_call', 'process', 'plan', 'issue_transition']) {
    assert.equal(awaitsHuman(card(kind)), true, kind)
  }
  assert.equal(awaitsHuman(card('issue_comment', { body: '고친 이유' })), true)
  assert.equal(awaitsHuman(card('dod_check', { items: [{ verdict: 'unmet' }, { verdict: 'met' }] })), true)
})

test('이미 누른 것(반영됨·자동 승인으로 지나간 것)은 세지 않는다', () => {
  for (const kind of CARD_KINDS) assert.equal(awaitsHuman(card(kind, { body: 'x', items: [{ verdict: 'met' }] }, true)), false, kind)
})

test('«건너뛰기» · «다시 계획» 한 것은 세지 않는다', () => {
  assert.equal(awaitsHuman(card('command', { declined: true })), false)
  assert.equal(awaitsHuman(card('mcp_call', { declined: true })), false)
  assert.equal(awaitsHuman(card('plan', { rejected: true })), false)
  // 편집·프로세스에도 «건너뛰기» 가 있다 — 원하지 않는 제안이 영영 대기로 남지 않게
  assert.equal(awaitsHuman(card('edit', { path: 'a.ts', declined: true })), false)
  assert.equal(awaitsHuman(card('process', { command: 'npm run dev', declined: true })), false)
})

test('부르다 실패한 MCP 호출은 다시 누를 수 있다 — 대기로 센다', () => {
  assert.equal(awaitsHuman(card('mcp_call', { error: '연결 거부', humanAt: '2026-10-20T00:00:00Z' })), true)
})

test('누를 버튼이 없는 카드는 세지 않는다 — 켤 «만족» 이 없는 대조 · 본문 없는 코멘트', () => {
  assert.equal(awaitsHuman(card('dod_check', { items: [{ verdict: 'unmet' }, { verdict: 'unknown' }] })), false)
  assert.equal(awaitsHuman(card('dod_check', {})), false)
  assert.equal(awaitsHuman(card('issue_comment', { body: '   ' })), false)
})

test('카드가 아닌 산출물(답·메모·격리 실행 결과)은 세지 않는다', () => {
  for (const kind of ['answer', 'note', 'sandbox_result', 'todos', 'verify']) assert.equal(awaitsHuman(card(kind)), false, kind)
})

test('내용을 읽지 않는 종류는 내용 없이도 같은 답을 낸다 — 목록이 그 종류의 내용을 끌어오지 않는다', () => {
  for (const kind of STATE_ONLY_KINDS) {
    assert.ok((CARD_KINDS as readonly string[]).includes(kind), kind)
    assert.equal(awaitsHuman(card(kind, null)), awaitsHuman(card(kind, { path: 'a.ts', after: '…', command: 'npm run dev' })), kind)
  }
  // «건너뛰기» 가 생긴 종류는 내용을 봐야 한다 — 그런 종류가 여기 들어오면 건너뛴 카드도 대기로 센다.
  for (const kind of ['command', 'mcp_call', 'plan']) assert.equal(STATE_ONLY_KINDS.has(kind), false, kind)
})
