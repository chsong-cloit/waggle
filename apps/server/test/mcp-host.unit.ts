/**
 * 바깥 AI 에게 돌려주는 글 모양 — **이 글이 무엇인지 머리에 적는가.**
 *
 * 받는 쪽(Claude Code · Cursor)은 승인본과 수정본을 모른다. 수정본을 승인본처럼 돌려주면
 * 바깥 AI 는 아직 정해지지 않은 것을 팀의 결정으로 읽고 코드를 짠다.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { errorText, pickSections, renderDoc, renderDocList } from '../src/modules/mcp-host/doc-render.ts'

const base = {
  id: 'd1', title: '배포 절차', state: 'team', epic: 'WGL-3 결제 개편', version: 4,
  approvedAt: '2026-10-01T00:00:00.000Z', hasPendingEdit: false,
}

test('승인본은 승인본이라고 적고, 고칠 때 쓸 id·version 을 적는다', () => {
  const out = renderDoc({ ...base, which: 'approved', sections: [{ heading: '롤백', body: '오류율이 넘으면 되돌린다' }] })
  assert.match(out, /id: d1 · version: 4/)
  assert.match(out, /\*\*승인본\*\*입니다\(2026-10-01 승인\)/)
  assert.match(out, /## 롤백\n오류율이 넘으면 되돌린다/)
})

test('수정본은 «팀의 결정으로 읽지 말라»고 적는다', () => {
  const out = renderDoc({ ...base, which: 'draft', body: '고치는 중' })
  assert.match(out, /아직 승인되지 않은 수정본/)
  assert.match(out, /팀의 결정으로 읽지 마세요/)
})

test('한 번도 승인 안 된 문서도 그렇다고 적는다', () => {
  const out = renderDoc({ ...base, state: 'personal', approvedAt: null, which: 'draft', body: '초안' })
  assert.match(out, /한 번도 승인되지 않은 문서/)
  assert.match(out, /개인 문서\(나만 봄\)/)
})

test('승인본을 줄 때 기다리는 수정본이 있으면 그 사실을 적는다', () => {
  const out = renderDoc({ ...base, which: 'approved', hasPendingEdit: true, sections: [] })
  assert.match(out, /승인을 기다리는 수정본이 따로 있습니다/)
})

test('목록 — 상태·에픽·승인일·id 를 한 줄에, 찾았으면 어디서 맞았는지', () => {
  const out = renderDocList([
    { id: 'd1', title: '배포 절차', state: 'team', epic: 'WGL-3 결제', lastApprovedAt: '2026-10-01T00:00:00.000Z', match: { field: 'body', text: '…롤백 기준…' } },
    { id: 'd2', title: '회의록', state: 'personal', epic: null, lastApprovedAt: null, summary: '지난 회의' },
  ], '없음')
  assert.match(out, /- 배포 절차 — 팀 문서 · 에픽 WGL-3 결제 · 승인 2026-10-01 \(id: d1\)\n {2}본문: …롤백 기준…/)
  assert.match(out, /- 회의록 — 개인 문서\(나만 봄\) · 전체 공통 \(id: d2\)\n {2}요약: 지난 회의/)
  assert.equal(renderDocList([], '없음'), '없음')
})

test('Nest 예외는 몸통의 사람 말을 꺼낸다 — 예외 이름을 넘기지 않는다', () => {
  const nest = { getResponse: () => ({ code: 'conflict', message: '다른 사람이 먼저 수정했습니다.' }), message: 'Unprocessable Entity Exception' }
  assert.equal(errorText(nest), '다른 사람이 먼저 수정했습니다.')
  assert.equal(errorText(new Error('그냥 오류')), '그냥 오류')
})

test('절 고르기 — 공백·대소문자 무시', () => {
  const s = [{ heading: '롤백 기준' }, { heading: 'API 키' }]
  assert.deepEqual(pickSections(s, '롤백기준'), [{ heading: '롤백 기준' }])
  assert.deepEqual(pickSections(s, 'api'), [{ heading: 'API 키' }])
  assert.equal(pickSections(s, '').length, 2)
})
