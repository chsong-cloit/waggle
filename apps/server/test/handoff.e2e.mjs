/**
 * 세션 인계 E2E (R-143) — **세션은 열지 않고, 주인이 읽고 고친 글만 이슈에 남는다.**
 *
 * 무엇을 재나:
 *  ① 초안 — 기록에서 짓는다(요청한 말이 들어 있다) · 읽기만 하고 아무것도 쓰지 않는다
 *  ② 남기기 — 그 세션이 가리키는 이슈에 주인의 이름으로 코멘트가 달리고, 감사 기록에 남는다(본문은 싣지 않는다)
 *  ③ 경계 — 남의 세션은 초안도 남기기도 못 한다(A-10) · 가리키는 이슈가 없으면 사유와 함께 422 · 빈 글은 422
 *
 * 이 스택에는 데스크톱 앱이 없어 편집·명령 카드는 서지 않는다 — 카드가 글에 어떻게 실리는지는 `handoff.unit.ts` 가 본다.
 * 실행: pnpm e2e:up && pnpm test:e2e
 */
import { call, check, done, login, requireStack } from './_auth.mjs'

await requireStack()

const tokens = { lead: await login('lead'), member: await login('member') }
const tag = Math.random().toString(36).slice(2, 8)

const epic = (await call(tokens.lead, 'POST', '/api/epics', { title: `인계 ${tag}` })).body
const issue = (await call(tokens.member, 'POST', '/api/issues', { type: 'task', title: `인계 시험 ${tag}`, epicId: epic.id })).body
const commentsOf = async () => (await call(tokens.member, 'GET', `/api/issues/${issue.id}/comments`)).body ?? []

console.log('\n① 초안')

const session = (await call(tokens.member, 'POST', '/api/sessions', { issueId: issue.id })).body
const empty = await call(tokens.member, 'GET', `/api/sessions/${session.id}/handoff`)
check(
  empty.status === 200 && empty.body?.text === '' && empty.body?.issue?.id === issue.id,
  '한 번도 요청하지 않은 세션은 초안이 비어 있다. 남길 곳(이슈)은 알려 준다',
  `받은 것: ${empty.status} ${JSON.stringify(empty.body)?.slice(0, 200)}`,
)

// 요청은 이슈를 가리키지 않은 채로 보낸다 — 이슈를 가리킨 턴은 그 이슈를 «진행 중» 으로 옮기고 스프린트를 연다
// (코딩이 먼저다 · T-7). 그러면 «진행 중인 스프린트가 없어야» 하는 판 시험이 이 시험 뒤에 깨진다.
await call(tokens.member, 'PATCH', `/api/sessions/${session.id}`, { currentIssueId: null })
const ask = `로그인 오류 문구를 고쳐 줘 ${tag}`
const turn = await call(tokens.member, 'POST', `/api/sessions/${session.id}/turns`, { input: ask })
check(turn.status === 200 || turn.status === 201, '요청을 하나 보낸다', `받은 것: ${turn.status} ${turn.text?.slice(0, 160)}`)
// 턴이 끝나기를 기다린다 — 앱이 없어 실패로 끝나도 된다(요청한 말이 초안에 실리는지만 본다)
for (let i = 0; i < 40; i++) {
  const turns = (await call(tokens.member, 'GET', `/api/sessions/${session.id}/turns`)).body ?? []
  if (turns.length > 0 && turns.every((t) => t.state !== 'running')) break
  await new Promise((r) => setTimeout(r, 500))
}

await call(tokens.member, 'PATCH', `/api/sessions/${session.id}`, { currentIssueId: issue.id })
const before = (await commentsOf()).length
const draft = await call(tokens.member, 'GET', `/api/sessions/${session.id}/handoff`)
check(
  draft.status === 200 && String(draft.body?.text).startsWith('## 인계: ') && String(draft.body?.text).includes(ask),
  '초안에 요청한 말이 그대로 실린다',
  `받은 것: ${draft.status} ${String(draft.body?.text).slice(0, 240)}`,
)
check(draft.body?.issue?.key === issue.key, '초안이 남길 이슈를 함께 준다', `받은 것: ${JSON.stringify(draft.body?.issue)}`)
check((await commentsOf()).length === before, '초안을 읽는 것만으로는 이슈에 아무것도 달리지 않는다')

console.log('\n② 남기기')

const note = `${draft.body.text}\n\n문구는 TERMS 표기에 맞췄다. 남은 것은 영문 문구다. ${tag}`
const posted = await call(tokens.member, 'POST', `/api/sessions/${session.id}/handoff`, { text: note })
check(
  (posted.status === 200 || posted.status === 201) && posted.body?.issueKey === issue.key && !!posted.body?.commentId,
  '인계를 남기면 어느 이슈에 남겼는지를 돌려준다',
  `받은 것: ${posted.status} ${posted.text?.slice(0, 200)}`,
)
const after = await commentsOf()
const mine = after.find((c) => c.id === posted.body?.commentId)
const me = (await call(tokens.member, 'GET', '/api/me')).body?.user
check(
  !!mine && String(mine.body ?? mine.content ?? '').includes(`남은 것은 영문 문구다. ${tag}`),
  '사람이 고친 글이 그대로 이슈의 코멘트가 된다',
  `받은 것: ${JSON.stringify(mine)?.slice(0, 300)}`,
)
check(
  !!mine && (mine.authorId === me?.id || mine.author?.id === me?.id) && (mine.authorKind ?? 'human') !== 'ai',
  '코멘트는 세션 주인의 이름으로 달린다(AI 가 쓴 것이 아니다)',
  `받은 것: ${JSON.stringify({ authorId: mine?.authorId, author: mine?.author, kind: mine?.authorKind, me: me?.id })}`,
)
const log = ((await call(tokens.lead, 'GET', '/api/audit?action=coding.handoff_posted')).body ?? []).filter((e) => e.targetId === issue.id)
check(
  log.length === 1 && log[0].detail?.sessionId === session.id && !JSON.stringify(log[0].detail).includes(tag),
  '감사 기록에 남는다. 어느 세션, 어느 이슈, 몇 자. 본문은 싣지 않는다',
  `받은 것: ${JSON.stringify(log)?.slice(0, 300)}`,
)

// 닫힌 세션에서도 남긴다 — 자리를 비운 뒤에 남기는 일이 흔하다
await call(tokens.member, 'POST', `/api/sessions/${session.id}/close`, {})
const closedPost = await call(tokens.member, 'POST', `/api/sessions/${session.id}/handoff`, { text: `닫은 뒤에 덧붙임 ${tag}` })
check(closedPost.status === 200 || closedPost.status === 201, '닫힌 세션에서도 인계를 남긴다', `받은 것: ${closedPost.status} ${closedPost.text?.slice(0, 160)}`)

console.log('\n③ 경계')

const peekDraft = await call(tokens.lead, 'GET', `/api/sessions/${session.id}/handoff`)
const peekPost = await call(tokens.lead, 'POST', `/api/sessions/${session.id}/handoff`, { text: '남이 남기는 글' })
check(peekDraft.status === 403 && peekPost.status === 403, '남의 세션은 초안도 남기기도 못 한다. 팀장이어도 (A-10)', `받은 것: ${peekDraft.status}, ${peekPost.status}`)

const blank = await call(tokens.member, 'POST', `/api/sessions/${session.id}/handoff`, { text: '   ' })
check(blank.status === 422, '빈 글은 남기지 않는다(422)', `받은 것: ${blank.status}`)

const loose = (await call(tokens.member, 'POST', '/api/sessions', { epicId: epic.id, title: `이슈 없는 세션 ${tag}` })).body
const looseDraft = await call(tokens.member, 'GET', `/api/sessions/${loose.id}/handoff`)
check(looseDraft.status === 200 && looseDraft.body?.issue === null, '가리키는 이슈가 없으면 초안의 남길 곳이 비어 온다', `받은 것: ${looseDraft.status} ${JSON.stringify(looseDraft.body)}`)
const loosePost = await call(tokens.member, 'POST', `/api/sessions/${loose.id}/handoff`, { text: '갈 곳 없는 글' })
check(
  loosePost.status === 422 && String(loosePost.body?.detail).includes('이슈가 없습니다'),
  '가리키는 이슈가 없으면 사유와 함께 422',
  `받은 것: ${loosePost.status} ${loosePost.text?.slice(0, 200)}`,
)

done('세션 인계')
