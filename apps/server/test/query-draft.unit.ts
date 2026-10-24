/**
 * 자연어 → 조건 초안 — 서버가 짓는 글을 화면 파서가 읽는다(`work/query-draft.ts`).
 *
 * 실제로 있었던 일: 서버가 모델에게 Prisma 칸 이름으로 받아 `assigneeId = "me"` 를 지었고, 화면의 계약 파서는
 * 그 칸을 몰라 «적용»이 아무것도 안 했다(UI 시험 issues.spec.ts «말로»).
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { parseQuery, QUERY_FIELDS } from '@waggle/contracts'
import { draftSystemPrompt, readDraft } from '../src/modules/work/query-draft.ts'

test('모델이 계약 조건식으로 답하면 — 서버가 다시 쓴 글을 화면 파서가 오류 없이 읽는다', () => {
  const r = readDraft('{"q":"assignee = 나 AND type = 버그 AND status.category != 완료","explain":[{"phrase":"내가 맡은","expr":"assignee = 나"}]}')
  assert.ok(r.ok)
  if (!r.ok) return
  assert.equal(r.text, 'assignee = 나 AND type = 버그 AND status.category != 완료')
  const again = parseQuery(r.text)
  assert.deepEqual(again.errors, [])
  assert.deepEqual(again.node, r.node)
  assert.deepEqual(r.explain, [{ phrase: '내가 맡은', expr: 'assignee = 나' }])
})

test('코드 울타리(```json)에 싸여 와도 읽는다', () => {
  assert.equal(readDraft('```json\n{"q":"priority in (최고, 높음)"}\n```').ok, true)
})

test('옛 모양(Prisma 칸 이름)·파서가 못 읽는 글·빈 조건·JSON 아님은 초안이 아니다', () => {
  assert.equal(readDraft('{"where":{"assigneeId":"me"}}').ok, false)
  assert.equal(readDraft('{"q":"assigneeId = \\"me\\""}').ok, false)
  assert.equal(readDraft('{"q":""}').ok, false)
  assert.equal(readDraft('조건을 만들었습니다').ok, false)
})

test('모델에게 주는 규칙은 계약 표의 필드 이름을 그대로 쓴다 — 이 프로젝트의 상태 이름도 싣는다', () => {
  const p = draftSystemPrompt({ statuses: ['할 일', '완료'], sprints: [], epics: ['온보딩'] })
  for (const f of QUERY_FIELDS) assert.ok(p.includes(`- ${f.name} (`), `${f.name} 이 규칙에 없다`)
  assert.match(p, /상태: 할 일, 완료/)
  assert.match(p, /에픽: 온보딩/)
  assert.doesNotMatch(p, /assigneeId|statusId/, 'Prisma 칸 이름을 가르치지 않는다')
})
