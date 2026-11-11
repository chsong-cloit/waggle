/**
 * 바깥 AI 에게 돌려주는 글 모양 — **이 글이 무엇인지 머리에 적는가.**
 *
 * 받는 쪽(Claude Code · Cursor)은 팀 문서와 개인 문서를 모른다. 개인 문서를 팀 문서처럼 돌려주면
 * 바깥 AI 는 누군가의 초안을 팀의 결정으로 읽고 코드를 짠다.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { errorText, pickSections, renderDoc, renderDocList } from '../src/modules/mcp-host/doc-render.ts'

const base = {
  id: 'd1', title: '배포 절차', state: 'team', epic: 'WGL-3 결제 개편', version: 4,
  approvedAt: '2026-10-01T00:00:00.000Z', hasPendingEdit: false,
}

test('팀 문서는 팀 문서라고 적고, id·version 을 적는다', () => {
  const out = renderDoc({ ...base, which: 'approved', sections: [{ heading: '롤백', body: '오류율이 넘으면 되돌린다' }] })
  assert.match(out, /id: d1 · version: 4/)
  assert.match(out, /\*\*팀 문서\*\*입니다\(2026-10-01 저장\)/)
  assert.match(out, /## 롤백\n오류율이 넘으면 되돌린다/)
})

test('개인 문서는 «팀의 결정으로 읽지 말라»고 적는다', () => {
  const out = renderDoc({ ...base, state: 'personal', approvedAt: null, which: 'draft', body: '초안' })
  assert.match(out, /\*\*개인 문서\*\*입니다/)
  assert.match(out, /팀의 결정으로 읽지 마세요/)
  assert.match(out, /개인 문서\(나만 봄\)/)
})

test('팀 문서의 지금 본문을 통째로 달라고 하면 그렇다고 적는다 — 개인 문서로 읽히지 않게', () => {
  const out = renderDoc({ ...base, which: 'draft', body: '본문' })
  assert.match(out, /팀 문서의 \*\*지금 본문\*\*/)
  assert.doesNotMatch(out, /팀의 결정으로 읽지 마세요/)
})

test('팀에 나간 판과 본문이 다르면(승인이 있던 때 남은 수정본) 그 사실을 적는다', () => {
  const out = renderDoc({ ...base, which: 'approved', hasPendingEdit: true, sections: [] })
  assert.match(out, /팀에 나가지 않은 옛 수정본이 따로 있습니다/)
})

test('목록 — 상태·에픽·저장일·id 를 한 줄에, 찾았으면 어디서 맞았는지', () => {
  const out = renderDocList([
    { id: 'd1', title: '배포 절차', state: 'team', epic: 'WGL-3 결제', lastApprovedAt: '2026-10-01T00:00:00.000Z', match: { field: 'body', text: '…롤백 기준…' } },
    { id: 'd2', title: '회의록', state: 'personal', epic: null, lastApprovedAt: null, summary: '지난 회의' },
  ], '없음')
  assert.match(out, /- 배포 절차 — 팀 문서 · 에픽 WGL-3 결제 · 저장 2026-10-01 \(id: d1\)\n {2}본문: …롤백 기준…/)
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
