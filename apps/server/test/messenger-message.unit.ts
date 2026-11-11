/**
 * 채팅방에 올릴 한 줄 — 무엇을 올리고 어떤 모양인가(DB·소켓 없음). 실행: pnpm test:unit
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { bodyFor, issueUrl, lineOf, noteBody, pickNews, slackBody, teamsBody, urlHint } from '../src/modules/messenger/message.ts'

const news = (over = {}) => ({ kind: 'issue.created' as const, key: 'WGL-1', title: '로그인 오류', level: 'standard', url: null, ...over })

test('무엇으로 올릴지 — 고른 일만, 완료는 한 줄만, 하위태스크는 올리지 않는다', () => {
  assert.equal(pickNews(['issue.created'], { kind: 'issue.created' }, 'standard'), 'issue.created')
  assert.equal(pickNews(['issue.done'], { kind: 'issue.created' }, 'standard'), null)
  assert.equal(pickNews(['issue.created'], { kind: 'issue.created' }, 'subtask'), null)
  assert.equal(pickNews(['issue.transitioned', 'issue.done'], { kind: 'issue.transitioned', toDone: true }, 'standard'), 'issue.done')
  assert.equal(pickNews(['issue.transitioned'], { kind: 'issue.transitioned', toDone: true }, 'standard'), 'issue.transitioned')
  assert.equal(pickNews(['issue.done'], { kind: 'issue.transitioned', toDone: false }, 'standard'), null)
  assert.equal(pickNews(['standup'], { kind: 'issue.transitioned', toDone: true }, 'standard'), null)
})

test('한 줄 — 머리말 · 이슈 · 덧붙임. 에픽은 «새 에픽», 완료는 어디서 어디로', () => {
  assert.deepEqual(lineOf(news()), { head: '새 이슈', subject: 'WGL-1 로그인 오류', tail: '', url: null })
  assert.equal(lineOf(news({ level: 'epic' })).head, '새 에픽')
  assert.deepEqual(
    lineOf(news({ kind: 'issue.done', from: '진행 중', to: '완료', assignee: '김지원' })),
    { head: '완료', subject: 'WGL-1 로그인 오류', tail: '진행 중 → 완료 · 담당 김지원', url: null },
  )
  assert.equal(lineOf(news({ kind: 'issue.transitioned', from: null, to: '검토' })).tail, '검토')
  assert.ok(lineOf(news({ title: '가'.repeat(300) })).subject.endsWith('…'))
})

test('Slack — 링크는 <주소|글자>, 꺾쇠와 & 는 바꿔 적는다', () => {
  const line = lineOf(news({ title: 'a < b && c > d', url: 'https://waggle.example/#/issue?key=WGL-1' }))
  assert.equal(slackBody(line).text, '*새 이슈* <https://waggle.example/#/issue?key=WGL-1|WGL-1 a &lt; b &amp;&amp; c &gt; d>')
  assert.equal(slackBody(lineOf(news({ kind: 'issue.done', to: '완료' }))).text, '*완료* WGL-1 로그인 오류 — 완료')
})

test('Teams — 적응형 카드와, 옛 커넥터가 읽는 text 를 함께 싣는다', () => {
  const body = teamsBody(lineOf(news({ url: 'https://waggle.example/#/issue?key=WGL-1' }))) as any
  assert.equal(body.type, 'message')
  assert.equal(body.text, '**새 이슈** [WGL-1 로그인 오류](https://waggle.example/#/issue?key=WGL-1)')
  const card = body.attachments[0]
  assert.equal(card.contentType, 'application/vnd.microsoft.card.adaptive')
  assert.equal(card.content.body[1].text, 'WGL-1 로그인 오류')
  assert.equal(card.content.actions[0].url, 'https://waggle.example/#/issue?key=WGL-1')
  // 주소를 모르면 단추가 없다 — 눌러도 갈 곳 없는 단추를 만들지 않는다
  assert.equal((teamsBody(lineOf(news())) as any).attachments[0].content.actions, undefined)
})

test('메신저에 맞는 본문 — 모르는 메신저는 { text }', () => {
  assert.ok('attachments' in bodyFor('teams', lineOf(news())))
  assert.deepEqual(Object.keys(bodyFor('slack', lineOf(news()))), ['text'])
  assert.deepEqual(Object.keys(bodyFor('mattermost', lineOf(news()))), ['text'])
})

test('사람이 쓴 글(스탠드업) — 머리말과 본문. 길면 자른다', () => {
  assert.equal((noteBody('slack', '김지원 님의 스탠드업', '어제: <A>\n오늘: B') as any).text, '*김지원 님의 스탠드업*\n어제: &lt;A&gt;\n오늘: B')
  const teams = noteBody('teams', '김지원 님의 스탠드업', '어제\n- A\n\n오늘\n- B') as any
  assert.deepEqual(teams.attachments[0].content.body.map((b: any) => b.text), ['김지원 님의 스탠드업', '어제\n- A', '오늘\n- B'])
  assert.ok((noteBody('slack', 'h', '가'.repeat(5000)) as any).text.length < 3_100)
})

test('주소의 흔적 — 호스트와 끝 네 글자만. 주소 전체는 내려가지 않는다', () => {
  assert.equal(urlHint('https://hooks.slack.com/services/T000/B000/abcdefgh1234'), 'hooks.slack.com/****1234')
  assert.equal(urlHint('주소 아님'), '****')
  assert.ok(!urlHint('https://hooks.slack.com/services/T000/B000/abcdefgh1234').includes('abcdefgh'))
})

test('이슈로 가는 주소 — 서버가 자기 주소를 모르면 없다', () => {
  assert.equal(issueUrl('https://waggle.example/', 'WGL-1'), 'https://waggle.example/#/issue?key=WGL-1')
  assert.equal(issueUrl(undefined, 'WGL-1'), null)
})
