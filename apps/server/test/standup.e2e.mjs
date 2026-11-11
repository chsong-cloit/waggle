/**
 * 스탠드업 초안 E2E (R-147) — **기록에서 뽑는다. 내 것만 보이고, 내가 고친 글만 채팅방에 나간다.**
 *
 * 무엇을 재나:
 *  ① 초안 — 세 묶음이 온다 · «어제» 는 앞선 근무일이다 · 지금 진행 중인 내 이슈가 «오늘 할 일» 에,
 *     기한을 넘긴 내 이슈가 «막힌 것» 에 선다 · 남의 이슈는 내 초안에 없다 · 보낼 글이 세 묶음을 담는다
 *  ② 채팅방에 보내기 — 팀장이 스탠드업을 받기로 한 방에만 · 고친 글이 그대로 간다 · 기록에 남는다(글은 싣지 않는다)
 *
 * «어제 한 일» 은 어제의 기록에서 온다 — 이 시험이 방금 한 일은 **오늘**이라 거기 서지 않는다(그게 맞다).
 * 어제의 기록을 세 묶음으로 줄 세우는 판정은 `standup.unit.ts` 가 본다.
 * 실행: pnpm e2e:up && pnpm test:e2e
 */
import { createServer } from 'node:http'
import { call, check, done, login, requireStack } from './_auth.mjs'

await requireStack()

const tokens = { lead: await login('lead'), member: await login('member') }
const me = (await call(tokens.member, 'GET', '/api/me')).body
const pid = me?.projectId
const tag = `zs${Math.random().toString(36).slice(2, 8)}`
const tz = 'Asia/Seoul'
const standup = async (who = 'member') => (await call(tokens[who], 'GET', `/api/me/standup?tz=${encodeURIComponent(tz)}`)).body
const statuses = (await call(tokens.lead, 'GET', `/api/projects/${pid}/statuses`)).body ?? []
const doing = statuses.find((s) => s.category === 'doing')

/* ── 가짜 채팅방 ── */
const got = []
const room = createServer((req, res) => {
  let raw = ''
  req.on('data', (c) => { raw += c })
  req.on('end', () => {
    try { got.push({ path: req.url, body: JSON.parse(raw) }) } catch { got.push({ path: req.url, body: null }) }
    res.writeHead(200, { 'content-type': 'text/plain' })
    res.end('ok')
  })
})
await new Promise((resolve) => room.listen(0, '0.0.0.0', resolve))
const roomBase = `http://${process.env.WAGGLE_E2E_HOST_FROM_STACK ?? 'host.docker.internal'}:${room.address().port}`
const channelsBase = `/api/projects/${pid}/messenger-channels`
for (const c of (await call(tokens.lead, 'GET', channelsBase)).body ?? []) await call(tokens.lead, 'DELETE', `/api/messenger-channels/${c.id}`)

try {
  console.log('\n① 초안')

  const mine = (await call(tokens.member, 'POST', '/api/issues', { type: 'task', title: `스탠드업 진행 ${tag}`, assigneeId: me.user.id })).body
  const now = (await call(tokens.member, 'GET', `/api/issues/${mine.id}`)).body
  const moved = await call(tokens.member, 'POST', `/api/issues/${mine.id}/transition`, { to: doing.id, version: now.version })
  check(moved.status === 200 || moved.status === 201, '내 이슈를 «진행 중» 범주로 옮긴다', `받은 것: ${moved.status} ${moved.text?.slice(0, 160)}`)

  const late = (await call(tokens.member, 'POST', '/api/issues', { type: 'task', title: `스탠드업 기한 ${tag}`, assigneeId: me.user.id })).body
  const lateNow = (await call(tokens.member, 'GET', `/api/issues/${late.id}`)).body
  const due = await call(tokens.member, 'PATCH', `/api/issues/${late.id}`, { dueOn: '2026-01-05', version: lateNow.version })
  check(due.status === 200, '다른 내 이슈에 지난 기한을 건다', `받은 것: ${due.status} ${due.text?.slice(0, 160)}`)

  const theirs = (await call(tokens.lead, 'POST', '/api/issues', { type: 'task', title: `남의 이슈 ${tag}` })).body

  const s = await standup()
  check(
    /^\d{4}-\d{2}-\d{2}$/.test(s?.date ?? '') && /^\d{4}-\d{2}-\d{2}$/.test(s?.since ?? '') && s.since < s.date
      && Array.isArray(s.did) && Array.isArray(s.today) && Array.isArray(s.blocked),
    '세 묶음과 오늘 · «어제» 의 날짜가 온다',
    `받은 것: ${JSON.stringify(s)?.slice(0, 200)}`,
  )
  const sinceDay = new Date(`${s.since}T00:00:00.000Z`).getUTCDay()
  check(sinceDay !== 0 && sinceDay !== 6 && (s.sinceLabel === '어제' || /^지난 .요일부터$/.test(s.sinceLabel)), '«어제» 는 근무일이다 — 주말을 건너면 그 요일을 말한다', `받은 것: ${s.since} ${s.sinceLabel}`)

  const todayLine = s.today.find((l) => l.issueKey === mine.key)
  check(todayLine?.note === doing.name && todayLine.title === `스탠드업 진행 ${tag}`, '지금 진행 중인 내 이슈가 «오늘 할 일» 에 선다 — 상태 이름과 함께', `받은 것: ${JSON.stringify(todayLine)}`)
  const blockedLine = s.blocked.find((l) => l.issueKey === late.key)
  check(/^기한이 \d+일 지났습니다$/.test(blockedLine?.note ?? ''), '기한을 넘긴 내 이슈가 «막힌 것» 에 선다 — 며칠 지났는지와 함께', `받은 것: ${JSON.stringify(blockedLine)}`)
  check(!s.did.some((l) => l.issueKey === mine.key), '방금(오늘) 한 일은 «어제 한 일» 에 서지 않는다')
  check(!JSON.stringify(s).includes(theirs.key), '남의 이슈는 내 초안에 없다')
  check(
    s.text.includes(`${s.sinceLabel} 한 일`) && s.text.includes('오늘 할 일') && s.text.includes('막힌 것')
      && s.text.includes(`- ${mine.key} 스탠드업 진행 ${tag} — ${doing.name}`),
    '보낼 글이 세 묶음을 담는다',
    s.text.slice(0, 300),
  )
  const leads = await standup('lead')
  check(!JSON.stringify(leads).includes(mine.key) && !JSON.stringify(leads).includes(late.key), '팀장의 초안에 내 이슈가 섞이지 않는다 — 초안은 그 사람의 것이다')
  const anon = await call(null, 'GET', '/api/me/standup')
  check(anon.status === 401, '로그인 없이는 받지 못한다', `받은 것: ${anon.status}`)

  console.log('\n② 채팅방에 보내기')

  check((s.channels ?? []).length === 0, '스탠드업을 받는 채팅방이 없으면 보낼 곳이 없다')
  const plain = await call(tokens.lead, 'POST', channelsBase, { provider: 'slack', name: `#소식만-${tag}`, url: `${roomBase}/news/${tag}`, events: ['issue.created'] })
  const open = await call(tokens.lead, 'POST', channelsBase, { provider: 'slack', name: `#스탠드업-${tag}`, url: `${roomBase}/standup/${tag}`, events: ['standup'] })
  const withChannels = await standup()
  check(
    withChannels.channels.length === 1 && withChannels.channels[0].id === open.body?.id && !('urlHint' in withChannels.channels[0]),
    '팀장이 «스탠드업» 을 켠 채팅방만 보낼 곳으로 온다 — 주소의 흔적은 내려오지 않는다',
    JSON.stringify(withChannels.channels),
  )

  const text = `${withChannels.text}\n\n덧붙임: 기한 건은 오늘 오전에 정리 ${tag}`
  const sent = await call(tokens.member, 'POST', '/api/me/standup/post', { channelId: open.body?.id, text })
  check((sent.status === 200 || sent.status === 201) && sent.body?.channel === `#스탠드업-${tag}`, '고친 글을 채팅방에 보낸다 — 어느 방에 보냈는지 돌려준다', `받은 것: ${sent.status} ${sent.text?.slice(0, 160)}`)
  const arrived = got.find((g) => g.path === `/standup/${tag}`)
  check(
    String(arrived?.body?.text).includes(`${me.user.name} 님의 스탠드업 — `) && arrived.body.text.includes(`덧붙임: 기한 건은 오늘 오전에 정리 ${tag}`),
    '채팅방에 보낸 사람의 이름과 고친 글이 그대로 닿는다',
    JSON.stringify(arrived?.body)?.slice(0, 240),
  )
  const log = ((await call(tokens.lead, 'GET', '/api/audit?action=messenger.standup_posted')).body ?? []).filter((e) => e.targetId === open.body?.id)
  check(log.length === 1 && log[0].detail?.chars === text.length && !JSON.stringify(log).includes('덧붙임'), '보낸 것이 기록에 남는다 — 글은 싣지 않는다(글자 수만)', JSON.stringify(log).slice(0, 200))

  const wrongRoom = await call(tokens.member, 'POST', '/api/me/standup/post', { channelId: plain.body?.id, text })
  check(wrongRoom.status === 422 && !got.some((g) => g.path === `/news/${tag}` && String(g.body?.text).includes('덧붙임')), '스탠드업을 받기로 하지 않은 채팅방으로는 보내지 못한다', `받은 것: ${wrongRoom.status}`)
  const blank = await call(tokens.member, 'POST', '/api/me/standup/post', { channelId: open.body?.id, text: '   ' })
  check(blank.status === 400, '빈 글은 보내지 못한다', `받은 것: ${blank.status}`)
} finally {
  for (const c of (await call(tokens.lead, 'GET', channelsBase)).body ?? []) await call(tokens.lead, 'DELETE', `/api/messenger-channels/${c.id}`)
  await new Promise((resolve) => room.close(resolve))
}

done('스탠드업 초안')
