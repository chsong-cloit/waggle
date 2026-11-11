/**
 * 오류 추적 연동 E2E (R-146) — **도구가 알린 오류 묶음 하나가 버그 이슈 하나가 된다. 받기만 한다.**
 *
 * 무엇을 재나:
 *  ① 연결 — 팀장만 · Sentry 는 비밀 값을 사람이 넣고(되돌려주지 않는다), 직접 보내기는 Waggle 이 만들어 한 번 준다
 *  ② 받기 — 서명이 맞는 것만 받는다 · 새 오류는 버그 이슈가 된다(활동 이력의 행위자는 그 도구) ·
 *     같은 오류는 이슈를 새로 세우지 않고 횟수만 더한다 · 낮은 수준 · 다른 소식 · 꺼 둔 연결은 이슈가 되지 않는다
 *  ③ 끝낸 이슈의 오류가 또 나면 — 다시 열지 않고 «끝난 뒤 다시 발생» 이 서고 담당자에게 한 줄 간다
 *  ④ 비밀 값을 바꾸면 옛 값으로 서명한 것은 거절된다 · 해제해도 이슈는 남는다
 *
 * 도구는 이 시험이 흉내 낸다(서명한 본문을 웹훅에 보낸다) — 실제 Sentry 가 아니다.
 * 도구마다 다른 본문의 모양은 `error-ingest.unit.ts` 가 본다.
 * 실행: pnpm e2e:up && pnpm test:e2e
 */
import { createHmac } from 'node:crypto'
import { API, call, check, done, login, requireStack } from './_auth.mjs'

await requireStack()

const tokens = { lead: await login('lead'), member: await login('member') }
const pid = (await call(tokens.lead, 'GET', '/api/me')).body?.projectId
const tag = `ze${Math.random().toString(36).slice(2, 8)}`
const base = `/api/projects/${pid}/error-sources`
const audit = async (action) => (await call(tokens.lead, 'GET', `/api/audit?action=${action}`)).body ?? []
const sign = (secret, raw) => createHmac('sha256', secret).update(raw).digest('hex')

/** 도구가 보내는 것처럼 — 받은 글자 그대로에 서명해서. */
async function hook(path, headers, payload) {
  const raw = JSON.stringify(payload)
  const res = await fetch(`${API}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers(raw) }, body: raw })
  const text = await res.text()
  let body = null
  try { body = JSON.parse(text) } catch { /* JSON 이 아닌 답 */ }
  return { status: res.status, body, text }
}
const sentry = (conn, secret, resource, payload) =>
  hook(conn.hookPath, (raw) => ({ 'sentry-hook-resource': resource, 'sentry-hook-signature': sign(secret, raw) }), payload)
const generic = (conn, secret, payload) =>
  hook(conn.hookPath, (raw) => ({ 'x-waggle-signature': `sha256=${sign(secret, raw)}` }), payload)
const sentryIssue = (id, over = {}) => ({
  action: 'created',
  data: { issue: { id, title: `TypeError ${tag}: quote is undefined`, culprit: `ContextPanel(${tag}.tsx)`, level: 'error', web_url: `https://sentry.example/issues/${id}/`, metadata: { value: `비밀이섞일수있는메시지${tag}` }, ...over } },
})

// 앞 실행이 남긴 연결을 치운다 — 도구는 세 개까지다
for (const s of (await call(tokens.lead, 'GET', base)).body ?? []) await call(tokens.lead, 'DELETE', `/api/error-sources/${s.id}`)

try {
  console.log('\n① 연결')

  const clientSecret = `sentry-client-secret-${tag}`
  const noSecret = await call(tokens.lead, 'POST', base, { provider: 'sentry', name: `운영 Sentry ${tag}` })
  check(noSecret.status === 400, 'Sentry 는 Client Secret 없이 걸지 못한다', `받은 것: ${noSecret.status} ${noSecret.text?.slice(0, 160)}`)
  const made = await call(tokens.lead, 'POST', base, { provider: 'sentry', name: `운영 Sentry ${tag}`, secret: clientSecret })
  check(
    made.status === 201 && made.body?.provider === 'sentry' && made.body?.minLevel === 'error' && String(made.body?.hookPath).startsWith('/api/hooks/errors/'),
    '팀장이 Sentry 를 건다 — 웹훅 주소가 나오고, 받을 수준은 «오류부터» 가 기본이다',
    `받은 것: ${made.status} ${made.text?.slice(0, 200)}`,
  )
  check(made.body?.hookSecret === null && !JSON.stringify(made.body).includes(clientSecret), '사람이 넣은 비밀 값은 되돌려주지 않는다')
  const conn = made.body

  const gen = await call(tokens.lead, 'POST', base, { provider: 'generic', name: `직접 ${tag}`, minLevel: 'warning' })
  check(gen.status === 201 && typeof gen.body?.hookSecret === 'string' && gen.body.hookSecret.length >= 24, '직접 보내기는 Waggle 이 비밀 값을 만들어 한 번 준다', `받은 것: ${gen.status} ${gen.text?.slice(0, 160)}`)
  const listed = (await call(tokens.lead, 'GET', base)).body ?? []
  check(listed.length === 2 && !JSON.stringify(listed).includes(gen.body?.hookSecret) && listed.every((s) => !('hookSecret' in s)), '목록에는 비밀 값이 없다')

  const byMember = await call(tokens.member, 'POST', base, { provider: 'generic', name: 'x' })
  const memberList = await call(tokens.member, 'GET', base)
  check(byMember.status === 403 && memberList.status === 403, '팀원은 걸지도 보지도 못한다', `받은 것: ${byMember.status} · ${memberList.status}`)
  const connLog = (await audit('error_source.connected')).filter((e) => e.targetId === conn.id)
  check(connLog.length === 1 && !JSON.stringify(connLog).includes(clientSecret), '건 것이 기록에 남는다 — 비밀 값은 싣지 않는다', JSON.stringify(connLog).slice(0, 200))

  console.log('\n② 받기')

  const forged = await sentry(conn, '틀린 비밀 값', 'issue', sentryIssue(`${tag}-1`))
  const unsigned = await hook(conn.hookPath, () => ({ 'sentry-hook-resource': 'issue' }), sentryIssue(`${tag}-1`))
  const nowhere = await hook('/api/hooks/errors/does-not-exist', () => ({}), {})
  check(forged.status === 401 && unsigned.status === 401 && nowhere.status === 404, '서명이 틀리거나 없으면 401, 없는 주소는 404', `받은 것: ${forged.status} · ${unsigned.status} · ${nowhere.status}`)

  const first = await sentry(conn, clientSecret, 'issue', sentryIssue(`${tag}-1`))
  check(first.status === 200 && first.body?.ignored === false && /^[A-Z]+-\d+$/.test(first.body?.issueKey ?? ''), '새 오류는 이슈가 된다 — 어느 이슈인지 돌려준다', `받은 것: ${first.status} ${first.text?.slice(0, 200)}`)
  // 이슈는 키로도 읽힌다
  const detail = (await call(tokens.member, 'GET', `/api/issues/${first.body?.issueKey}`)).body
  const issueId = detail?.id
  check(
    detail?.type === 'bug' && detail.title === `TypeError ${tag}: quote is undefined` && String(detail.description).startsWith(`운영 Sentry ${tag} 이(가) 알린 오류로 만든 이슈입니다.`),
    '버그 이슈다 — 제목은 오류의 제목, 설명의 첫 줄이 어디서 왔는지 말한다',
    `받은 것: ${JSON.stringify({ type: detail?.type, title: detail?.title, d: String(detail?.description).slice(0, 80) })}`,
  )
  check(String(detail?.description).includes(`- 위치: \`ContextPanel(${tag}.tsx)\``) && String(detail?.description).includes(`https://sentry.example/issues/${tag}-1/`), '설명에 위치와 원문 주소가 있다')
  const activity = (await call(tokens.member, 'GET', `/api/issues/${issueId}/activity`)).body ?? []
  const born = activity.find((a) => a.field === 'created')
  check(born?.actorKind === 'system' && born.actorLabel === `운영 Sentry ${tag}`, '활동 이력에 사람이 아니라 그 도구가 세운 것으로 남는다', JSON.stringify(born)?.slice(0, 200))
  const madeLog = (await audit('error_source.issue_created')).filter((e) => e.targetId === conn.id && e.detail?.externalId === `${tag}-1`)
  check(
    madeLog.length === 1 && madeLog[0].actorKind === 'system' && madeLog[0].detail?.via === 'error_source' && !JSON.stringify(madeLog).includes('비밀이섞일수있는메시지'),
    '이슈를 세운 것이 기록에 남는다 — 행위자는 system, 오류 메시지 본문은 싣지 않는다',
    JSON.stringify(madeLog).slice(0, 240),
  )

  const errorsOf = async () => (await call(tokens.member, 'GET', `/api/issues/${issueId}/errors`)).body?.errors ?? []
  const one = await errorsOf()
  check(
    one.length === 1 && one[0].count === 1 && one[0].level === 'error' && one[0].source?.name === `운영 Sentry ${tag}` && one[0].regressedAt === null,
    '이슈 한 장의 «오류» 절에 그 오류 묶음이 선다',
    JSON.stringify(one).slice(0, 240),
  )

  // 같은 오류가 또 온다 — 알림 규칙(event_alert)으로 와도 같은 묶음이면 같은 이슈다
  const again = await sentry(conn, clientSecret, 'event_alert', {
    action: 'triggered', data: { event: { event_id: 'ev-2', issue_id: `${tag}-1`, title: `TypeError ${tag}: quote is undefined`, level: 'fatal', environment: 'production' } },
  })
  check(again.body?.ignored === false && again.body?.issueKey === first.body?.issueKey, '같은 오류가 또 오면 이슈를 새로 세우지 않는다', `받은 것: ${again.text?.slice(0, 160)}`)
  const two = await errorsOf()
  check(two.length === 1 && two[0].count === 2 && two[0].level === 'fatal', '횟수가 늘고 수준은 마지막 것으로 바뀐다', JSON.stringify(two).slice(0, 200))

  const low = await sentry(conn, clientSecret, 'issue', sentryIssue(`${tag}-low`, { level: 'warning' }))
  const resolved = await sentry(conn, clientSecret, 'issue', { ...sentryIssue(`${tag}-res`), action: 'resolved' })
  const install = await sentry(conn, clientSecret, 'installation', { action: 'created', data: {} })
  check(low.body?.ignored === true && resolved.body?.ignored === true && install.body?.ignored === true, '받을 수준보다 낮은 것 · 해결됨 · 설치 확인은 이슈가 되지 않는다', `받은 것: ${low.text} ${resolved.text} ${install.text}`)

  const warn = await generic(gen.body, gen.body.hookSecret, { fingerprint: `pay-${tag}`, title: `결제 시간 초과 ${tag}`, level: 'warning', environment: 'staging' })
  check(warn.body?.ignored === false && !!warn.body?.issueKey && warn.body.issueKey !== first.body?.issueKey, '직접 보내기 — «경고부터» 로 건 도구는 경고도 이슈로 세운다', `받은 것: ${warn.text?.slice(0, 160)}`)
  const bare = await generic(gen.body, gen.body.hookSecret, { title: '묶음 없는 오류' })
  check(bare.body?.ignored === true, '묶음(fingerprint)이 없는 것은 이슈가 되지 않는다 — 올 때마다 새 이슈가 서게 된다')

  const off = await call(tokens.lead, 'PATCH', `/api/error-sources/${gen.body.id}`, { enabled: false })
  const muted = await generic(gen.body, gen.body.hookSecret, { fingerprint: `muted-${tag}`, title: `꺼 둔 동안 ${tag}`, level: 'error' })
  check(off.body?.enabled === false && muted.status === 200 && muted.body?.ignored === true, '꺼 둔 연결은 받아도 이슈를 세우지 않는다', `받은 것: ${muted.text?.slice(0, 120)}`)
  const rows = (await call(tokens.lead, 'GET', base)).body ?? []
  check(rows.find((s) => s.id === conn.id)?.groups === 1 && !!rows.find((s) => s.id === conn.id)?.lastEventAt, '연결 줄에 이슈가 된 오류 수와 마지막으로 받은 때가 보인다', JSON.stringify(rows.find((s) => s.id === conn.id))?.slice(0, 200))

  console.log('\n③ 끝낸 이슈의 오류가 또 나면')

  const statuses = (await call(tokens.lead, 'GET', `/api/projects/${pid}/statuses`)).body ?? []
  const categoryOf = (statusId) => statuses.find((s) => s.id === statusId)?.category
  const moveTo = async (category) => {
    const now = (await call(tokens.lead, 'GET', `/api/issues/${issueId}`)).body
    if (categoryOf(now?.statusId) === category) return true
    const to = statuses.find((s) => s.category === category)
    const r = await call(tokens.lead, 'POST', `/api/issues/${issueId}/transition`, { to: to.id, version: now.version })
    return r.status === 200 || r.status === 201
  }
  await call(tokens.lead, 'PATCH', `/api/issues/${issueId}`, { assigneeId: (await call(tokens.member, 'GET', '/api/me')).body?.user?.id, version: (await call(tokens.lead, 'GET', `/api/issues/${issueId}`)).body?.version })
  check(await moveTo('doing') && await moveTo('done'), '이슈를 끝낸다(«진행 중» 을 거쳐 «완료» 범주로)')

  const back = await sentry(conn, clientSecret, 'issue', { ...sentryIssue(`${tag}-1`), action: 'unresolved' })
  check(back.body?.issueKey === first.body?.issueKey, '끝낸 이슈의 오류가 다시 온다', `받은 것: ${back.text?.slice(0, 160)}`)
  const three = await errorsOf()
  check(three[0]?.count === 3 && typeof three[0]?.regressedAt === 'string', '«끝난 뒤 다시 발생» 이 선다', JSON.stringify(three).slice(0, 200))
  const stillDone = (await call(tokens.lead, 'GET', `/api/issues/${issueId}`)).body
  check(categoryOf(stillDone?.statusId) === 'done', '이슈를 다시 열지는 않는다 — 다시 열지는 사람이 정한다')
  const inbox = (await call(tokens.member, 'GET', '/api/inbox')).body ?? []
  const told = inbox.filter((i) => i.refId === issueId && i.kind === 'change')
  check(told.length === 1 && told[0].title.includes('다시 발생했습니다') && told[0].deepLink === `#/issue?key=${first.body?.issueKey}`, '담당자의 «나를 기다리는 것» 에 한 줄이 선다', JSON.stringify(told).slice(0, 200))
  await sentry(conn, clientSecret, 'issue', { ...sentryIssue(`${tag}-1`), action: 'unresolved' })
  const inbox2 = ((await call(tokens.member, 'GET', '/api/inbox')).body ?? []).filter((i) => i.refId === issueId && i.kind === 'change')
  check(inbox2.length === 1 && (await errorsOf())[0]?.count === 4, '곧바로 또 와도 한 줄을 더 세우지 않는다 — 횟수만 는다')

  console.log('\n④ 비밀 값 바꾸기 · 해제')

  const nextSecret = `sentry-client-secret-next-${tag}`
  const empty = await call(tokens.lead, 'POST', `/api/error-sources/${conn.id}/hook-secret`, {})
  check(empty.status === 422, 'Sentry 는 새 Client Secret 없이 비밀 값을 바꾸지 못한다', `받은 것: ${empty.status}`)
  const rotated = await call(tokens.lead, 'POST', `/api/error-sources/${conn.id}/hook-secret`, { secret: nextSecret })
  check((rotated.status === 200 || rotated.status === 201) && rotated.body?.hookSecret === null, 'Sentry 의 비밀 값을 바꾼다 — 넣은 값은 되돌려주지 않는다', `받은 것: ${rotated.status} ${rotated.text?.slice(0, 120)}`)
  const oldSig = await sentry(conn, clientSecret, 'issue', sentryIssue(`${tag}-2`))
  const newSig = await sentry(conn, nextSecret, 'issue', sentryIssue(`${tag}-2`, { title: `RangeError ${tag}` }))
  check(oldSig.status === 401 && newSig.body?.ignored === false, '옛 값으로 서명한 것은 거절되고, 새 값으로 서명한 것은 받는다', `받은 것: ${oldSig.status} · ${newSig.text?.slice(0, 120)}`)
  const genRotated = await call(tokens.lead, 'POST', `/api/error-sources/${gen.body.id}/hook-secret`, {})
  check(typeof genRotated.body?.hookSecret === 'string' && genRotated.body.hookSecret !== gen.body.hookSecret, '직접 보내기는 새 비밀 값을 만들어 한 번 준다')

  const gone = await call(tokens.lead, 'DELETE', `/api/error-sources/${conn.id}`)
  const after = await hook(conn.hookPath, () => ({}), {})
  check(gone.status === 200 && after.status === 404, '연결을 해제하면 그 주소는 더 받지 않는다', `받은 것: ${gone.status} · ${after.status}`)
  const kept = await call(tokens.member, 'GET', `/api/issues/${issueId}`)
  check(kept.status === 200 && (await errorsOf()).length === 0, '이미 만든 이슈는 남는다 — «오류» 절만 사라진다', `받은 것: ${kept.status}`)
} finally {
  for (const s of (await call(tokens.lead, 'GET', base)).body ?? []) await call(tokens.lead, 'DELETE', `/api/error-sources/${s.id}`)
}

done('오류 추적 연동')
