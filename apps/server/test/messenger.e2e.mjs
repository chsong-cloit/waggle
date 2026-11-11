/**
 * 메신저 연동 E2E (R-145) — **고른 일이 생기면 채팅방에 한 줄이 올라간다. 나가기만 한다.**
 *
 * 무엇을 재나:
 *  ① 연결 — 팀장만 · 주소는 다시 못 읽는다(흔적만) · 서버 자신으로는 걸지 못한다 · 기록에 주소가 없다
 *  ② 시험 메시지 — 채팅방이 받았는지를 그 자리에서 답한다 · 못 받으면 사유가 줄에 남는다
 *  ③ 소식 — 이슈가 생기면 · 옮겨지면 · 완료되면 고른 방에만 올라간다. Slack 은 { text }, Teams 는 카드.
 *     하위태스크는 올리지 않는다 · 꺼 둔 방에는 가지 않는다 · 설명은 나가지 않는다
 *
 * 가짜 채팅방은 이 시험이 띄운다(스택의 컨테이너가 `host.docker.internal` 로 닿는다) — 실제 Slack · Teams 가 아니다.
 * 본문의 모양은 `messenger-message.unit.ts` 가 본다.
 * 실행: pnpm e2e:up && pnpm test:e2e
 */
import { createServer } from 'node:http'
import { call, check, done, login, requireStack } from './_auth.mjs'

await requireStack()

const tokens = { lead: await login('lead'), member: await login('member') }
const pid = (await call(tokens.lead, 'GET', '/api/me')).body?.projectId
const tag = `zm${Math.random().toString(36).slice(2, 8)}`
const base = `/api/projects/${pid}/messenger-channels`
const audit = async (action) => (await call(tokens.lead, 'GET', `/api/audit?action=${action}`)).body ?? []

/* ── 가짜 채팅방 ─────────────────────────────────────────────────────── */

/** 길마다 받은 본문을 모은다. `/down/…` 은 받지 않는 방이다. */
const got = []
const room = createServer((req, res) => {
  let raw = ''
  req.on('data', (c) => { raw += c })
  req.on('end', () => {
    const path = req.url.split('?')[0]
    let body = null
    try { body = JSON.parse(raw) } catch { /* JSON 이 아닌 본문 */ }
    got.push({ path, body, type: req.headers['content-type'] })
    if (path.startsWith('/down/')) {
      res.writeHead(404, { 'content-type': 'text/plain' })
      return res.end('no_service')
    }
    res.writeHead(200, { 'content-type': 'text/plain' })
    res.end('ok')
  })
})
await new Promise((resolve) => room.listen(0, '0.0.0.0', resolve))
const fromStack = process.env.WAGGLE_E2E_HOST_FROM_STACK ?? 'host.docker.internal'
const roomBase = `http://${fromStack}:${room.address().port}`
const at = (path) => got.filter((g) => g.path === path)
/** 보내는 것은 worker 다 — 올 때까지 잠깐 본다. */
const waitFor = async (path, test, tries = 40) => {
  for (let i = 0; i < tries; i++) {
    const hit = at(path).find(test)
    if (hit) return hit
    await new Promise((r) => setTimeout(r, 250))
  }
  return null
}

// 앞 실행이 남긴 연결을 치운다 — 채팅방은 다섯 개까지다
for (const c of (await call(tokens.lead, 'GET', base)).body ?? []) await call(tokens.lead, 'DELETE', `/api/messenger-channels/${c.id}`)

try {
  console.log('\n① 연결')

  const slackPath = `/slack/${tag}/secret-tail-9876`
  const made = await call(tokens.lead, 'POST', base, {
    provider: 'slack', name: `#dev-${tag}`, url: `${roomBase}${slackPath}`, events: ['issue.created', 'issue.done', 'issue.done'],
  })
  check(
    made.status === 201 && made.body?.provider === 'slack' && made.body?.enabled === true
      && JSON.stringify(made.body.events) === JSON.stringify(['issue.created', 'issue.done']),
    '팀장이 채팅방을 건다 — 겹쳐 고른 일은 하나로',
    `받은 것: ${made.status} ${made.text?.slice(0, 200)}`,
  )
  check(
    made.body?.urlHint?.endsWith('/****9876') && !JSON.stringify(made.body).includes('secret-tail') && !('url' in (made.body ?? {})),
    '주소는 다시 내려오지 않는다 — 호스트와 끝 네 글자만',
    `받은 것: ${JSON.stringify(made.body)?.slice(0, 200)}`,
  )
  const listed = (await call(tokens.lead, 'GET', base)).body ?? []
  check(listed.length === 1 && !JSON.stringify(listed).includes('secret-tail'), '목록에도 주소가 없다')

  const byMember = await call(tokens.member, 'POST', base, { provider: 'slack', name: 'x', url: `${roomBase}/x`, events: [] })
  const memberList = await call(tokens.member, 'GET', base)
  check(byMember.status === 403 && memberList.status === 403, '팀원은 걸지도 보지도 못한다', `받은 것: ${byMember.status} · ${memberList.status}`)

  const loop = await call(tokens.lead, 'POST', base, { provider: 'slack', name: '자기 자신', url: 'http://localhost:3000/hook', events: [] })
  const meta = await call(tokens.lead, 'POST', base, { provider: 'slack', name: '메타데이터', url: 'http://169.254.169.254/latest', events: [] })
  check(loop.status === 422 && meta.status === 422 && String(loop.body?.detail).includes('보내지 않습니다'), '서버 자신 · 클라우드 메타데이터 주소로는 걸지 못한다', `받은 것: ${loop.status} · ${meta.status} ${loop.text?.slice(0, 120)}`)
  const junk = await call(tokens.lead, 'POST', base, { provider: 'kakao', name: 'x', url: `${roomBase}/x`, events: [] })
  const badEvent = await call(tokens.lead, 'POST', base, { provider: 'slack', name: 'x', url: `${roomBase}/x`, events: ['doc.published'] })
  check(junk.status === 400 && badEvent.status === 400, '모르는 메신저 · 모르는 일은 400', `받은 것: ${junk.status} · ${badEvent.status}`)

  const connLog = (await audit('messenger.connected')).filter((e) => e.targetId === made.body?.id)
  check(
    connLog.length === 1 && connLog[0].detail?.name === `#dev-${tag}` && typeof connLog[0].detail?.host === 'string'
      && !JSON.stringify(connLog[0]).includes('secret-tail'),
    '건 것이 기록에 남는다 — 어느 호스트인지만. 주소는 싣지 않는다',
    JSON.stringify(connLog).slice(0, 240),
  )

  console.log('\n② 시험 메시지')

  const tested = await call(tokens.lead, 'POST', `/api/messenger-channels/${made.body?.id}/test`, {})
  check((tested.status === 200 || tested.status === 201) && tested.body?.ok === true, '시험 메시지를 보내면 채팅방이 받았는지 그 자리에서 답한다', `받은 것: ${tested.status} ${tested.text?.slice(0, 160)}`)
  const hello = at(slackPath)[0]
  check(typeof hello?.body?.text === 'string' && hello.body.text.includes('Waggle 연결 시험') && String(hello.type).includes('application/json'), '채팅방에 { text } 가 JSON 으로 닿는다', JSON.stringify(hello)?.slice(0, 200))
  check(!!((await call(tokens.lead, 'GET', base)).body ?? [])[0]?.lastOkAt, '마지막으로 보낸 때가 줄에 남는다')

  const down = await call(tokens.lead, 'POST', base, { provider: 'slack', name: `#down-${tag}`, url: `${roomBase}/down/${tag}`, events: [] })
  const failed = await call(tokens.lead, 'POST', `/api/messenger-channels/${down.body?.id}/test`, {})
  check(failed.body?.ok === false && String(failed.body?.message).includes('찾지 못했습니다') && !String(failed.body?.message).includes(roomBase), '채팅방이 받지 않으면 사유를 말한다 — 주소는 싣지 않는다', `받은 것: ${failed.text?.slice(0, 200)}`)
  const downRow = ((await call(tokens.lead, 'GET', base)).body ?? []).find((c) => c.id === down.body?.id)
  check(typeof downRow?.lastError === 'string' && downRow.lastOkAt === null, '못 보낸 사유가 줄에 남는다', JSON.stringify(downRow)?.slice(0, 200))
  await call(tokens.lead, 'DELETE', `/api/messenger-channels/${down.body?.id}`)

  console.log('\n③ 소식')

  const teamsPath = `/teams/${tag}/hook`
  const teams = await call(tokens.lead, 'POST', base, { provider: 'teams', name: `개발 ${tag}`, url: `${roomBase}${teamsPath}`, events: ['issue.transitioned'] })
  check(teams.status === 201, 'Teams 채팅방을 하나 더 건다 — 상태 이동만 받는다', `받은 것: ${teams.status} ${teams.text?.slice(0, 160)}`)

  const secret = `바깥에나가면안되는설명${tag}`
  const issue = (await call(tokens.member, 'POST', '/api/issues', { type: 'task', title: `채팅방 소식 ${tag} <b>&`, description: secret })).body
  const created = await waitFor(slackPath, (g) => String(g.body?.text).includes(issue.key))
  check(
    !!created && created.body.text.startsWith('*새 이슈* ') && created.body.text.includes(`채팅방 소식 ${tag} &lt;b&gt;&amp;`),
    '이슈가 생기면 Slack 방에 «새 이슈» 한 줄이 올라간다 — 꺾쇠와 & 는 바꿔 적는다',
    `받은 것: ${JSON.stringify(created?.body)}`,
  )

  const sub = (await call(tokens.member, 'POST', '/api/issues', { parentId: issue.id, title: `조각 ${tag}` })).body
  const statuses = (await call(tokens.lead, 'GET', `/api/projects/${pid}/statuses`)).body ?? []
  const doing = statuses.find((s) => s.category === 'doing')
  const doneStatus = statuses.find((s) => s.category === 'done')
  // 옮길 때는 지금 판(version)을 함께 준다 — 남이 먼저 고친 이슈를 덮어쓰지 않게
  const move = async (to) => {
    const now = (await call(tokens.member, 'GET', `/api/issues/${issue.id}`)).body
    return call(tokens.member, 'POST', `/api/issues/${issue.id}/transition`, { to, version: now?.version })
  }
  const m1 = await move(doing.id)
  check(m1.status === 200 || m1.status === 201, '이슈를 «진행 중» 범주로 옮긴다', `받은 것: ${m1.status} ${m1.text?.slice(0, 160)}`)
  const moved = await waitFor(teamsPath, (g) => JSON.stringify(g.body).includes(issue.key))
  const card = moved?.body?.attachments?.[0]?.content
  check(
    moved?.body?.type === 'message' && card?.type === 'AdaptiveCard' && card.body?.[0]?.text === '상태 이동' && String(card.body?.[2]?.text).includes(`→ ${doing.name}`),
    '옮겨지면 Teams 방에 카드가 올라간다 — 어디서 어디로',
    `받은 것: ${JSON.stringify(moved?.body)?.slice(0, 300)}`,
  )

  // 완료 — Slack 방은 «완료» 를, Teams 방은 «상태 이동» 을 받는다. 한 방에 두 줄이 올라가지 않는다
  let m2 = await move(doneStatus.id)
  if (m2.status === 422) {
    // 완료 조건 검증이 걸린 프로젝트 — 조건이 없는 이슈라 그대로 지나야 하지만, 막히면 사유를 보인다
    console.log(`       (완료로 옮기지 못함: ${m2.text?.slice(0, 160)})`)
  }
  check(m2.status === 200 || m2.status === 201, '이슈를 «완료» 범주로 옮긴다', `받은 것: ${m2.status} ${m2.text?.slice(0, 200)}`)
  const finished = await waitFor(slackPath, (g) => String(g.body?.text).startsWith('*완료* ') && g.body.text.includes(issue.key))
  check(!!finished && finished.body.text.includes(`→ ${doneStatus.name}`), '완료되면 Slack 방에 «완료» 한 줄이 올라간다', `받은 것: ${JSON.stringify(finished?.body)}`)
  await waitFor(teamsPath, (g) => JSON.stringify(g.body).includes(`→ ${doneStatus.name}`))
  await new Promise((r) => setTimeout(r, 1500))
  const slackLines = at(slackPath).filter((g) => String(g.body?.text).includes(issue.key)).map((g) => g.body.text.split(' ')[0])
  check(JSON.stringify(slackLines) === JSON.stringify(['*새', '*완료*']), 'Slack 방에는 고른 일만 — «진행 중» 으로 옮긴 것은 오지 않았다', `받은 것: ${JSON.stringify(slackLines)}`)
  const teamsLines = at(teamsPath).filter((g) => JSON.stringify(g.body).includes(issue.key))
  check(teamsLines.length === 2 && teamsLines.every((g) => g.body.attachments[0].content.body[0].text === '상태 이동'), 'Teams 방에는 상태 이동 두 줄 — «새 이슈» 는 오지 않았다', `받은 것: ${teamsLines.length}`)
  check(!!sub?.key && !got.some((g) => JSON.stringify(g.body).includes(`조각 ${tag}`)), '하위태스크는 올리지 않는다', `받은 것: ${JSON.stringify(sub)?.slice(0, 160)}`)
  check(!got.some((g) => JSON.stringify(g.body).includes(secret)), '이슈의 설명은 나가지 않는다 — 키 · 제목 · 상태뿐이다')
  check(!got.some((g) => /https?:\/\/[^"]*#\/issue/.test(JSON.stringify(g.body))), '서버가 자기 주소를 모르면(APP_URL 없음) 링크 없이 글자만 나간다')

  // 꺼 둔 방에는 가지 않는다
  const off = await call(tokens.lead, 'PATCH', `/api/messenger-channels/${made.body?.id}`, { enabled: false })
  check(off.status === 200 && off.body?.enabled === false, '채팅방을 꺼 둔다', `받은 것: ${off.status}`)
  const quiet = (await call(tokens.member, 'POST', '/api/issues', { type: 'task', title: `꺼 둔 방 ${tag}` })).body
  await new Promise((r) => setTimeout(r, 2500))
  check(!at(slackPath).some((g) => String(g.body?.text).includes(quiet.key)), '꺼 둔 방에는 소식이 가지 않는다')
  const updLog = (await audit('messenger.updated')).filter((e) => e.targetId === made.body?.id)
  check(updLog.length === 1 && JSON.stringify(updLog[0].detail?.changed) === JSON.stringify(['enabled']), '켜고 끈 것이 기록에 남는다 — 무엇을 바꿨는지와 함께', JSON.stringify(updLog).slice(0, 200))

  const gone = await call(tokens.lead, 'DELETE', `/api/messenger-channels/${made.body?.id}`)
  await call(tokens.lead, 'DELETE', `/api/messenger-channels/${teams.body?.id}`)
  check(gone.status === 200 && ((await call(tokens.lead, 'GET', base)).body ?? []).length === 0, '연결을 해제한다')
} finally {
  for (const c of (await call(tokens.lead, 'GET', base)).body ?? []) await call(tokens.lead, 'DELETE', `/api/messenger-channels/${c.id}`)
  await new Promise((resolve) => room.close(resolve))
}

done('메신저 연동')
