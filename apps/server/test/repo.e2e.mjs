/**
 * 코드 저장소 연동 E2E (F-16 · R-134 ~ R-137) — **저장소의 사건이 이슈로 돌아오는가.**
 *
 * 무엇을 재나:
 *  ① 연결 — 팀장만 · 닿는 저장소만 · 토큰은 다시 내려오지 않는다
 *  ② 웹훅 — 서명이 맞을 때만 · 이슈 키로 붙는다 · 같은 사건은 한 줄 · PR 사건이 이슈를 옮긴다(전이 규칙은 넘지 않는다)
 *  ③ 주기 동기화 — 웹훅 없이도 worker 가 끌어와 붙인다 · 못 닿으면 사유가 남고 붙어 있던 것은 그대로다
 *  ④ GitLab — 같은 길을 MR 로
 *  ⑤ 해제 — 연결이 사라지면 거기서 붙은 것도 사라진다
 *
 * ## 가짜 호스트는 이 시험이 띄운다
 *
 * 주기 동기화는 **서버가** GitHub · GitLab 을 부르는 길이다. 진짜 호스트를 부를 수는 없으니 이 프로세스가
 * 가짜 호스트를 띄우고, 스택(컨테이너)은 `host.docker.internal` 로 거기 닿는다 — 루프백이 아니라 호스트
 * 게이트웨이라 서버의 나가는 길 검사(`repo/egress-get.ts`)를 그대로 지난다. 스택을 컨테이너 밖에서 돌리면
 * `WAGGLE_E2E_HOST_FROM_STACK` 으로 이 컴퓨터의 (루프백이 아닌) 주소를 준다.
 *
 * 실행: pnpm e2e:up && pnpm test:e2e
 */
import { createHmac } from 'node:crypto'
import { createServer } from 'node:http'
import { API, call, check, done, login, requireStack } from './_auth.mjs'

await requireStack()

const tokens = { lead: await login('lead'), member: await login('member') }
const pid = (await call(tokens.lead, 'GET', '/api/me')).body?.projectId
const statuses = (await call(tokens.lead, 'GET', `/api/projects/${pid}/statuses`)).body ?? []
const categoryOf = (statusId) => statuses.find((s) => s.id === statusId)?.category
const rand = Math.random().toString(36).slice(2, 8)

/* ── 가짜 호스트 ─────────────────────────────────────────────────────── */

/** `/gh/…` 는 GitHub, `/gl/…` 는 GitLab 흉내. 길마다 정해 둔 답을 주고, 토큰이 다르면 401. */
const fake = { token: `tok-${rand}`, routes: new Map(), calls: [] }
const fakeHost = createServer((req, res) => {
  const [path] = req.url.split('?')
  fake.calls.push(path)
  const given = req.headers['private-token'] ?? String(req.headers.authorization ?? '').replace(/^Bearer /, '')
  const send = (status, body) => {
    res.writeHead(status, { 'content-type': 'application/json' })
    res.end(JSON.stringify(body))
  }
  if (given !== fake.token) return send(401, { message: 'Bad credentials' })
  return fake.routes.has(path) ? send(200, fake.routes.get(path)) : send(404, { message: 'Not Found' })
})
await new Promise((resolve) => fakeHost.listen(0, '0.0.0.0', resolve))
const fromStack = process.env.WAGGLE_E2E_HOST_FROM_STACK ?? 'host.docker.internal'
const hostBase = `http://${fromStack}:${fakeHost.address().port}`

const ghRepo = `acme/app-${rand}`
const glRepo = `acme/platform/app-${rand}`
const glProject = `/gl/api/v4/projects/${encodeURIComponent(glRepo)}`
fake.routes.set(`/gh/repos/${ghRepo}`, { full_name: ghRepo, default_branch: 'main', html_url: `https://github.example/${ghRepo}` })
fake.routes.set(`/gh/repos/${ghRepo}/pulls`, [])
fake.routes.set(`/gh/repos/${ghRepo}/branches`, [])
fake.routes.set(`/gh/repos/${ghRepo}/commits`, [])
fake.routes.set(glProject, { path_with_namespace: glRepo, default_branch: 'main', web_url: `https://gitlab.example/${glRepo}` })
fake.routes.set(`${glProject}/merge_requests`, [])
fake.routes.set(`${glProject}/repository/branches`, [])
fake.routes.set(`${glProject}/repository/commits`, [])

/* ── 도우미 ──────────────────────────────────────────────────────────── */

const newIssue = async (title, extra = {}) => (await call(tokens.member, 'POST', '/api/issues', { type: 'task', title, ...extra })).body
const issueNow = async (id) => (await call(tokens.member, 'GET', `/api/issues/${id}`)).body
const refsOf = async (id) => (await call(tokens.member, 'GET', `/api/issues/${id}/code-refs`)).body
const reposNow = async () => (await call(tokens.lead, 'GET', `/api/projects/${pid}/repos`)).body ?? []

/** 호스트가 보내는 것처럼 — 로그인 토큰 없이, 받은 글자 그대로에 서명해서. */
async function hook(path, headers, payload) {
  const raw = JSON.stringify(payload)
  const res = await fetch(`${API}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers(raw) }, body: raw })
  const text = await res.text()
  let body = null
  try { body = text ? JSON.parse(text) : null } catch { /* JSON 이 아닐 수 있다 */ }
  return { status: res.status, body, text }
}
const githubHook = (conn, event, payload, secret = conn.hookSecret) =>
  hook(conn.hookPath, (raw) => ({ 'x-github-event': event, 'x-hub-signature-256': `sha256=${createHmac('sha256', secret).update(raw).digest('hex')}` }), payload)
const gitlabHook = (conn, event, payload, secret = conn.hookSecret) =>
  hook(conn.hookPath, () => ({ 'x-gitlab-event': event, 'x-gitlab-token': secret }), payload)

const now = () => new Date().toISOString()
const pull = (number, over = {}) => ({
  number, title: `PR ${number}`, body: '', html_url: `https://github.example/${ghRepo}/pull/${number}`,
  state: 'open', draft: false, merged_at: null, updated_at: now(),
  user: { login: 'kim' }, head: { ref: `branch-${number}`, sha: `sha-${number}-${rand}` }, ...over,
})
const merged = (pr) => ({ ...pr, state: 'closed', merged: true, merged_at: now(), updated_at: now() })

/** 조건이 참이 될 때까지 기다린다 — 끌어오기는 worker 가 한다. */
async function until(read, ok, ms = 30_000) {
  const end = Date.now() + ms
  let last
  while (Date.now() < end) {
    last = await read()
    if (ok(last)) return last
    await new Promise((r) => setTimeout(r, 500))
  }
  return last
}

const made = []
try {
  /* ── ① 연결 ────────────────────────────────────────────────────────── */

  console.log('\n① 연결')

  const input = { provider: 'github', baseUrl: `${hostBase}/gh`, repo: ghRepo, token: fake.token }

  const byMember = await call(tokens.member, 'POST', `/api/projects/${pid}/repos`, input)
  check(byMember.status === 403, '팀원은 저장소를 연결하지 못한다 — 403', `받은 것: ${byMember.status}`)
  const listByMember = await call(tokens.member, 'GET', `/api/projects/${pid}/repos`)
  check(listByMember.status === 403, '팀원은 연결 목록도 못 본다 — 웹훅 주소가 거기 있다', `받은 것: ${listByMember.status}`)

  const wrongToken = await call(tokens.lead, 'POST', `/api/projects/${pid}/repos`, { ...input, token: 'nope' })
  check(
    wrongToken.status === 422 && /401.*토큰을 확인/.test(String(wrongToken.body?.detail)),
    '틀린 토큰이면 연결되지 않고 **호스트가 답한 사유**가 온다 (422)',
    `받은 것: ${wrongToken.status} ${wrongToken.text?.slice(0, 200)}`,
  )

  const loopback = await call(tokens.lead, 'POST', `/api/projects/${pid}/repos`, { ...input, baseUrl: 'http://localhost:9/gh' })
  check(
    loopback.status === 422 && /나가지 않습니다/.test(String(loopback.body?.detail)),
    '루프백 주소는 거절한다 — 서버 자신을 가리킨다 (422)',
    `받은 것: ${loopback.status} ${loopback.text?.slice(0, 200)}`,
  )

  const badName = await call(tokens.lead, 'POST', `/api/projects/${pid}/repos`, { ...input, repo: 'no-slash' })
  check(
    badName.status === 400 && String(badName.body?.detail).includes('저장소는 «조직/저장소» 모양으로 적습니다.'),
    '저장소 이름이 «조직/저장소» 모양이 아니면 계약이 거절한다 (400)',
    `받은 것: ${badName.status} ${badName.text?.slice(0, 160)}`,
  )

  const created = await call(tokens.lead, 'POST', `/api/projects/${pid}/repos`, input)
  const gh = created.body
  if (gh?.id) made.push(gh.id)
  check(created.status === 201 && gh?.repo === ghRepo && gh?.defaultBranch === 'main', '닿는 저장소는 연결된다 — 이름과 기본 브랜치가 온다', `받은 것: ${created.status} ${created.text?.slice(0, 200)}`)
  check(typeof gh?.hookSecret === 'string' && gh.hookSecret.length >= 20 && String(gh?.hookPath).startsWith('/api/hooks/repo/'), '웹훅 주소와 비밀 값이 만든 응답에 온다')
  check(!created.text.includes(fake.token), '응답 어디에도 토큰이 없다')

  const listed = (await reposNow()).find((r) => r.id === gh?.id)
  check(!!listed && !('hookSecret' in listed) && !JSON.stringify(listed).includes(fake.token), '목록에는 토큰도 비밀 값도 없다', `받은 것: ${JSON.stringify(listed)}`)

  const twice = await call(tokens.lead, 'POST', `/api/projects/${pid}/repos`, { ...input, repo: ghRepo.toUpperCase() })
  check(twice.status === 422 && twice.body?.detail === '이미 연결된 저장소입니다.', '같은 저장소를 또 연결하면 422 — 대소문자가 달라도', `받은 것: ${twice.status} ${twice.text?.slice(0, 160)}`)

  const connectedLog = (await call(tokens.lead, 'GET', '/api/audit?action=repo.connected')).body ?? []
  const logged = connectedLog.find((e) => e.targetId === gh?.id)
  check(!!logged && logged.detail?.repo === ghRepo && !JSON.stringify(logged).includes(fake.token), '연결은 감사 기록에 남는다 — 토큰 없이', `받은 것: ${JSON.stringify(logged)?.slice(0, 200)}`)

  const probe = await call(tokens.lead, 'POST', `/api/repos/${gh?.id}/probe`, {})
  check(probe.body?.ok === true && probe.body?.defaultBranch === 'main', '«연결 확인» — 저장소에 닿으면 이름과 기본 브랜치를 말한다', `받은 것: ${probe.text?.slice(0, 160)}`)

  // 연결 직후의 첫 끌어오기가 끝나기를 기다린다 — 아래 단언이 그 차례와 섞이지 않게
  await until(reposNow, (rows) => rows.find((r) => r.id === gh?.id)?.syncedAt)

  /* ── ② 웹훅 ────────────────────────────────────────────────────────── */

  console.log('\n② 웹훅')

  const a = await newIssue(`E2E 저장소 A ${rand}`)
  const before = await refsOf(a.id)
  check(before?.connected === true && before.refs.length === 0, '저장소가 연결돼 있고 붙은 것이 없다 — connected: true · 빈 목록', `받은 것: ${JSON.stringify(before)}`)

  const unsigned = await githubHook(gh, 'pull_request', { pull_request: pull(7, { title: `${a.key} 로그인 폼` }) }, 'wrong-secret')
  check(unsigned.status === 401, '서명이 틀린 웹훅은 401', `받은 것: ${unsigned.status}`)
  const nowhere = await hook('/api/hooks/repo/no-such-hook', () => ({ 'x-github-event': 'ping' }), {})
  check(nowhere.status === 404, '모르는 웹훅 주소는 404', `받은 것: ${nowhere.status}`)
  check((await refsOf(a.id)).refs.length === 0, '거절된 웹훅은 아무것도 붙이지 않는다')

  const pr7 = pull(7, { title: `${a.key} 로그인 폼` })
  const opened = await githubHook(gh, 'pull_request', { action: 'opened', pull_request: pr7 })
  check(opened.status === 200 && opened.body?.ignored === false && opened.body?.linked === 1, 'PR 제목의 이슈 키로 붙는다', `받은 것: ${opened.status} ${opened.text?.slice(0, 160)}`)

  let refs = (await refsOf(a.id)).refs
  check(
    refs.length === 1 && refs[0].kind === 'change' && refs[0].label === 'PR #7' && refs[0].state === 'open' && refs[0].via === 'title' && refs[0].author === 'kim',
    '«개발» 절에 PR 한 줄 — 이름표 · 상태 · 어디서 붙었나 · 작성자',
    `받은 것: ${JSON.stringify(refs)}`,
  )

  let aNow = await issueNow(a.id)
  check(categoryOf(aNow?.statusId) === 'doing', 'PR 이 열리면 이슈가 «진행 중» 범주로 간다', `받은 것: ${categoryOf(aNow?.statusId)}`)

  const activity = (await call(tokens.member, 'GET', `/api/issues/${a.id}/activity`)).body ?? []
  const byRepo = activity.find((x) => x.field === 'status')
  check(byRepo?.actorKind === 'system' && byRepo?.actorLabel === '코드 저장소 · PR #7', '활동에는 사람이 아니라 «코드 저장소 · PR #7» 이 옮긴 것으로 남는다', `받은 것: ${JSON.stringify(byRepo)}`)

  const movedLog = ((await call(tokens.lead, 'GET', '/api/audit?action=repo.issue_moved')).body ?? []).filter((e) => e.targetId === a.id)
  check(movedLog.length === 1 && movedLog[0].actorKind === 'system' && movedLog[0].detail?.via === 'repo' && movedLog[0].detail?.ref === 'PR #7', '감사 기록에 repo.issue_moved — 행위자 system', `받은 것: ${JSON.stringify(movedLog)?.slice(0, 240)}`)

  const again = await githubHook(gh, 'pull_request', { action: 'edited', pull_request: pr7 })
  check(again.body?.linked === 0 && (await refsOf(a.id)).refs.length === 1, '같은 사건이 또 와도 줄은 하나다')

  const lower = a.key.toLowerCase()
  const push = await githubHook(gh, 'push', {
    ref: `refs/heads/feature/${lower}-login`, after: pr7.head.sha, repository: { html_url: `https://github.example/${ghRepo}` },
    commits: [
      { id: `c1-${rand}`, message: `${a.key} 검증 규칙 정리\n\n본문`, url: `https://github.example/${ghRepo}/commit/c1`, timestamp: now(), author: { name: 'Kim', username: 'kim' } },
      { id: `c2-${rand}`, message: '키 없는 커밋', url: `https://github.example/${ghRepo}/commit/c2`, timestamp: now(), author: { name: 'Kim' } },
    ],
  })
  refs = (await refsOf(a.id)).refs
  check(
    push.body?.linked === 2 && refs.some((r) => r.kind === 'branch' && r.label === `feature/${lower}-login`) && refs.some((r) => r.kind === 'commit' && r.title === `${a.key} 검증 규칙 정리`),
    '푸시 — 소문자 키의 브랜치와 키가 적힌 커밋이 붙는다. 키 없는 커밋은 붙지 않는다',
    `받은 것: ${push.text?.slice(0, 120)} ${JSON.stringify(refs.map((r) => [r.kind, r.label]))}`,
  )
  check(refs[0].kind === 'change', '차례는 PR · 브랜치 · 커밋이다')

  await githubHook(gh, 'check_suite', { check_suite: { head_sha: pr7.head.sha, status: 'completed', conclusion: 'failure' } })
  check((await refsOf(a.id)).refs.find((r) => r.label === 'PR #7')?.checks === 'failure', '검사 사건 — 그 커밋을 머리로 둔 PR 에 결과가 적힌다')

  const star = await githubHook(gh, 'star', { action: 'created' })
  check(star.status === 200 && star.body?.ignored === true, '우리가 보지 않는 사건은 받았다고만 답한다')

  const seen = (await reposNow()).find((r) => r.id === gh.id)
  check(!!seen?.hookSeenAt, '웹훅을 받은 때가 연결 줄에 남는다')

  // 같은 이슈에 PR 이 하나 더 — 브랜치 이름의 키로
  const pr8 = pull(8, { title: '문구 고침', head: { ref: `fix/${lower}-copy`, sha: `sha-8-${rand}` } })
  await githubHook(gh, 'pull_request', { action: 'opened', pull_request: pr8 })
  check((await refsOf(a.id)).refs.some((r) => r.label === 'PR #8' && r.via === 'branch'), 'PR 의 브랜치 이름에 적힌 키로도 붙는다')

  await githubHook(gh, 'pull_request', { action: 'closed', pull_request: merged(pr7) })
  aNow = await issueNow(a.id)
  const waiting = (await refsOf(a.id)).refs.find((r) => r.label === 'PR #7')
  check(
    categoryOf(aNow?.statusId) === 'doing' && waiting?.state === 'merged' && /다른 PR 이 아직 열려 있습니다/.test(String(waiting?.moveNote)),
    '머지됐어도 같은 이슈의 다른 PR 이 열려 있으면 옮기지 않는다 — 사유가 그 줄에 남는다',
    `받은 것: ${categoryOf(aNow?.statusId)} ${JSON.stringify(waiting)}`,
  )

  await githubHook(gh, 'pull_request', { action: 'closed', pull_request: merged(pr8) })
  aNow = await issueNow(a.id)
  refs = (await refsOf(a.id)).refs
  check(categoryOf(aNow?.statusId) === 'done', '마지막 PR 이 머지되면 이슈가 «완료» 범주로 간다', `받은 것: ${categoryOf(aNow?.statusId)}`)
  check(refs.every((r) => r.moveNote === null), '옮겨지면 «못 옮겼습니다» 는 지워진다 — 다른 PR 의 줄에 남은 것까지')

  // 연결 끊기 — 다시 붙지 않는다
  const pr7Ref = refs.find((r) => r.label === 'PR #7')
  const unlinked = await call(tokens.member, 'DELETE', `/api/issues/${a.id}/code-refs/${pr7Ref?.id}`)
  check(unlinked.status === 200 && !(await refsOf(a.id)).refs.some((r) => r.label === 'PR #7'), '«연결 끊기» — 그 줄이 사라진다', `받은 것: ${unlinked.status}`)
  const relink = await githubHook(gh, 'pull_request', { action: 'edited', pull_request: merged(pr7) })
  check(relink.body?.linked === 0 && !(await refsOf(a.id)).refs.some((r) => r.label === 'PR #7'), '끊은 것은 같은 사건이 다시 와도 붙지 않는다')
  const unlinkLog = ((await call(tokens.lead, 'GET', '/api/audit?action=repo.ref_unlinked')).body ?? []).filter((e) => e.targetId === a.id)
  check(unlinkLog.length === 1 && unlinkLog[0].detail?.ref === 'PR #7', '끊은 것은 감사 기록에 남는다')

  /* ── ②-2 옮길 상태 설정 · 전이 규칙 ──────────────────────────────────── */

  console.log('\n②-2 옮길 상태 · 전이 규칙')

  const noStatus = await call(tokens.lead, 'PATCH', `/api/repos/${gh.id}`, { onMerge: { kind: 'status', statusId: 'no-such-status' } })
  check(noStatus.status === 422 && noStatus.body?.detail === '고른 상태가 이 프로젝트에 없습니다.', '이 프로젝트에 없는 상태는 고르지 못한다 (422)', `받은 것: ${noStatus.status} ${noStatus.text?.slice(0, 160)}`)
  const byMemberPatch = await call(tokens.member, 'PATCH', `/api/repos/${gh.id}`, { onMerge: { kind: 'off' } })
  check(byMemberPatch.status === 403, '팀원은 옮길 상태를 못 바꾼다 — 403', `받은 것: ${byMemberPatch.status}`)

  const off = await call(tokens.lead, 'PATCH', `/api/repos/${gh.id}`, { onMerge: { kind: 'off' } })
  check(off.status === 200 && off.body?.onMerge?.kind === 'off', '«머지되면» 을 «옮기지 않음» 으로 둔다', `받은 것: ${off.status}`)
  const b = await newIssue(`E2E 저장소 B ${rand}`)
  const pr9 = pull(9, { title: `${b.key} 옮기지 않음` })
  await githubHook(gh, 'pull_request', { action: 'opened', pull_request: pr9 })
  await githubHook(gh, 'pull_request', { action: 'closed', pull_request: merged(pr9) })
  const bNow = await issueNow(b.id)
  check(categoryOf(bNow?.statusId) === 'doing', '«옮기지 않음» 이면 머지돼도 그 자리다 — 설정이 보드를 바꾼다', `받은 것: ${categoryOf(bNow?.statusId)}`)
  await call(tokens.lead, 'PATCH', `/api/repos/${gh.id}`, { onMerge: { kind: 'auto' } })

  // 열림 사건 없이 머지부터 온 이슈 — «할 일» 에서 «진행 중» 을 거쳐 «완료» 로
  const c = await newIssue(`E2E 저장소 C ${rand}`)
  await githubHook(gh, 'pull_request', { action: 'closed', pull_request: merged(pull(10, { title: `${c.key} 머지부터` })) })
  const cNow = await issueNow(c.id)
  check(categoryOf(cNow?.statusId) === 'done', '«할 일» 에 있던 이슈가 머지되면 정의된 길을 따라 «완료» 까지 간다', `받은 것: ${categoryOf(cNow?.statusId)} ${JSON.stringify((await refsOf(c.id)).refs.map((r) => r.moveNote))}`)

  // 완료 조건을 못 채운 이슈 — 전이 규칙이 막으면 넘지 않는다
  const d = await newIssue(`E2E 저장소 D ${rand}`)
  const withDod = await call(tokens.member, 'PATCH', `/api/issues/${d.id}`, { dod: [{ id: `dod-${rand}`, text: '시험이 통과한다', checked: false }], version: d.version })
  check(withDod.status === 200, '완료 조건을 못 채운 이슈를 만든다', `받은 것: ${withDod.status} ${withDod.text?.slice(0, 160)}`)
  const pr11 = pull(11, { title: `${d.key} 규칙이 막는다` })
  await githubHook(gh, 'pull_request', { action: 'opened', pull_request: pr11 })
  await githubHook(gh, 'pull_request', { action: 'closed', pull_request: merged(pr11) })
  const dNow = await issueNow(d.id)
  const dRef = (await refsOf(d.id)).refs.find((r) => r.label === 'PR #11')
  check(
    categoryOf(dNow?.statusId) === 'doing' && /옮기지 못했습니다/.test(String(dRef?.moveNote)),
    '전이 규칙(완료 조건)이 막으면 옮기지 않고, 무엇이 막았는지 그 줄에 남는다',
    `받은 것: ${categoryOf(dNow?.statusId)} ${dRef?.moveNote}`,
  )

  /* ── ③ 주기 동기화 ───────────────────────────────────────────────────── */

  console.log('\n③ 주기 동기화')

  const e = await newIssue(`E2E 저장소 E ${rand}`)
  const pr20 = pull(20, { title: `${e.key} 끌어오기로 붙는다` })
  fake.routes.set(`/gh/repos/${ghRepo}/pulls`, [pr20])
  fake.routes.set(`/gh/repos/${ghRepo}/commits/${pr20.head.sha}/check-runs`, { check_runs: [{ status: 'completed', conclusion: 'success' }] })
  fake.routes.set(`/gh/repos/${ghRepo}/branches`, [{ name: `chore/${e.key.toLowerCase()}`, commit: { sha: 'b1' } }, { name: 'main', commit: { sha: 'm1' } }])

  const syncedBefore = (await reposNow()).find((r) => r.id === gh.id)?.syncedAt
  const syncing = await call(tokens.lead, 'POST', `/api/repos/${gh.id}/sync`, {})
  check((syncing.status === 200 || syncing.status === 201) && syncing.body?.syncState === 'syncing', '«지금 맞추기» — 줄에 세우고 «맞추는 중» 으로 돌아온다', `받은 것: ${syncing.status} ${syncing.text?.slice(0, 160)}`)
  const after = await until(reposNow, (rows) => {
    const r = rows.find((x) => x.id === gh.id)
    return r?.syncState === 'idle' && r.syncedAt && r.syncedAt !== syncedBefore
  })
  const synced = after?.find((r) => r.id === gh.id)
  check(synced?.syncState === 'idle' && synced?.syncedAt !== syncedBefore && synced?.lastError === null, 'worker 가 끌어오면 맞춘 때가 바뀐다', `받은 것: ${JSON.stringify(synced)}`)

  const eRefs = (await refsOf(e.id)).refs
  check(
    eRefs.some((r) => r.label === 'PR #20' && r.checks === 'success') && eRefs.some((r) => r.kind === 'branch' && r.label === `chore/${e.key.toLowerCase()}`),
    '웹훅 없이도 PR 과 브랜치가 붙는다 — 검사 결과까지',
    `받은 것: ${JSON.stringify(eRefs.map((r) => [r.label, r.checks]))}`,
  )
  check(categoryOf((await issueNow(e.id))?.statusId) === 'doing', '끌어온 PR 이 연결한 뒤에 열린 것이면 이슈를 옮긴다')

  // 호스트가 토큰을 거절하기 시작한다 — 호스트 쪽 토큰이 바뀌었다(아래에서 새 토큰으로 «토큰 바꾸기» 를 한다)
  fake.token = `rotated-${rand}`
  await call(tokens.lead, 'POST', `/api/repos/${gh.id}/sync`, {})
  const failed = (await until(reposNow, (rows) => rows.find((x) => x.id === gh.id)?.lastError))?.find((r) => r.id === gh.id)
  check(/401.*토큰을 확인/.test(String(failed?.lastError)) && failed?.syncState === 'idle', '못 닿으면 **그 사유**가 연결 줄에 남는다', `받은 것: ${JSON.stringify(failed)}`)
  check((await refsOf(e.id)).refs.length === eRefs.length, '못 닿아도 붙어 있던 것은 그대로다')
  const failedProbe = await call(tokens.lead, 'POST', `/api/repos/${gh.id}/probe`, {})
  check(failedProbe.body?.ok === false && /401/.test(String(failedProbe.body?.error)), '«연결 확인» 도 같은 사유를 말한다 — 오류가 아니라 답으로', `받은 것: ${failedProbe.text?.slice(0, 160)}`)

  const badNewToken = await call(tokens.lead, 'PATCH', `/api/repos/${gh.id}`, { token: 'still-wrong' })
  check(badNewToken.status === 422, '«토큰 바꾸기» — 닿지 않는 토큰으로는 바뀌지 않는다 (422)', `받은 것: ${badNewToken.status}`)
  const newToken = await call(tokens.lead, 'PATCH', `/api/repos/${gh.id}`, { token: fake.token })
  check(newToken.status === 200 && newToken.body?.lastError === null && !newToken.text.includes(fake.token), '닿는 토큰으로 바꾸면 사유가 지워진다 — 응답에 토큰은 없다', `받은 것: ${newToken.status} ${newToken.text?.slice(0, 160)}`)

  const rotated = await call(tokens.lead, 'POST', `/api/repos/${gh.id}/hook-secret`, {})
  check(typeof rotated.body?.hookSecret === 'string' && rotated.body.hookSecret !== gh.hookSecret, '«비밀 값 새로 받기» — 새 값이 한 번 온다')
  const oldSecret = await githubHook(gh, 'ping', {})
  const newSecret = await githubHook({ ...gh, hookSecret: rotated.body?.hookSecret }, 'ping', {})
  check(oldSecret.status === 401 && newSecret.status === 200, '옛 비밀 값으로 서명한 사건은 그 순간부터 거절된다', `받은 것: ${oldSecret.status} · ${newSecret.status}`)

  /* ── ③-2 문서 낡음 감지 (F-11 · R-138) ─────────────────────────────── */

  console.log('\n③-2 문서 낡음 감지')

  // 팀 문서가 코드 경로를 말한다. 경로에 난수를 넣는다 — 다른 실행이 남긴 문서와 섞이지 않게
  const codePath = `apps/server/src/modules/pay/refund-${rand}.service.ts`
  const pointing = await call(tokens.lead, 'POST', '/api/docs', {
    title: `E2E 환불 규칙 ${rand}`, state: 'team',
    content: `# 환불\n\n규칙은 \`${codePath}\` 에 있다. 화면은 packages/ui/src/screens/refund-${rand}/ 아래.`,
  })
  const quiet = await call(tokens.lead, 'POST', '/api/docs', { title: `E2E 경로 없는 문서 ${rand}`, state: 'team', content: '# 회의록\n\n코드를 말하지 않는다.' })
  check(pointing.body?.currentSnapshotId && quiet.body?.currentSnapshotId, '코드 경로를 적은 팀 문서와 적지 않은 팀 문서를 올린다', `받은 것: ${pointing.status} ${quiet.status}`)
  const docNow = async (id) => (await call(tokens.member, 'GET', `/api/docs/${id}`)).body
  const pushTo = (branch, sha, files) => githubHook({ ...gh, hookSecret: rotated.body?.hookSecret }, 'push', {
    ref: `refs/heads/${branch}`, after: sha, compare: `https://github.example/${ghRepo}/compare/x...${sha}`,
    repository: { html_url: `https://github.example/${ghRepo}` },
    commits: [{ id: sha, message: '정리', url: `https://github.example/${ghRepo}/commit/${sha}`, timestamp: now(), author: { username: 'kim' }, added: [], modified: files, removed: [] }],
  })
  check((await docNow(pointing.body.id))?.stale === null, '아무것도 안 바뀌었으면 표시가 없다')

  await pushTo('feature/elsewhere', `f1-${rand}`, [codePath])
  check((await docNow(pointing.body.id))?.stale === null, '기본 브랜치가 아닌 곳의 변경은 견주지 않는다 — 아직 팀의 코드가 아니다')

  const leadInboxBefore = ((await call(tokens.lead, 'GET', '/api/inbox')).body ?? []).filter((i) => i.kind === 'change').length
  await pushTo('main', `m1-${rand}`, [codePath, 'README.md'])
  let stale = (await docNow(pointing.body.id))?.stale
  check(
    stale && stale.paths.length === 1 && stale.paths[0] === codePath && stale.repo === ghRepo && stale.sha === `m1-${rand}` && String(stale.url).includes('/compare/'),
    '기본 브랜치에서 문서가 가리키는 파일이 바뀌면 «낡았을 수 있음» 이 선다 — 어느 파일 · 어느 커밋인지와 함께',
    `받은 것: ${JSON.stringify(stale)}`,
  )
  check((await docNow(quiet.body.id))?.stale === null, '그 파일을 말하지 않는 문서에는 서지 않는다')
  const listRow = ((await call(tokens.member, 'GET', '/api/docs')).body ?? []).find((d) => d.id === pointing.body.id)
  check(listRow?.stale === true, '목록에도 표시가 온다')
  const changeItems = ((await call(tokens.lead, 'GET', '/api/inbox')).body ?? []).filter((i) => i.kind === 'change')
  check(changeItems.length === leadInboxBefore + 1 && changeItems.some((i) => String(i.title).includes(`E2E 환불 규칙 ${rand}`)), '문서를 올린 사람의 «나를 기다리는 것» 에 «변경 확인» 한 줄이 선다', `받은 것: ${JSON.stringify(changeItems.map((i) => i.title))}`)
  const flaggedLog = ((await call(tokens.lead, 'GET', '/api/audit?action=doc.stale_flagged')).body ?? []).filter((x) => x.targetId === pointing.body.id)
  check(flaggedLog.length === 1 && flaggedLog[0].actorKind === 'system', '표시가 선 것은 감사 기록에 남는다 — 행위자 system')

  await pushTo('main', `m1-${rand}`, [codePath])
  check(((await call(tokens.lead, 'GET', '/api/inbox')).body ?? []).filter((i) => i.kind === 'change').length === leadInboxBefore + 1, '같은 커밋이 또 와도 줄이 늘지 않는다')

  // 폴더로 적은 것 — 그 아래 파일이 바뀌면 같은 표시에 더해진다(알림은 또 가지 않는다)
  await pushTo('main', `m2-${rand}`, [`packages/ui/src/screens/refund-${rand}/form.tsx`])
  stale = (await docNow(pointing.body.id))?.stale
  check(stale?.paths.length === 2 && stale.sha === `m2-${rand}`, '폴더로 적은 경로 아래의 파일도 잡는다 — 열려 있는 표시에 더해진다', `받은 것: ${JSON.stringify(stale)}`)
  check(((await call(tokens.lead, 'GET', '/api/inbox')).body ?? []).filter((i) => i.kind === 'change').length === leadInboxBefore + 1, '이미 열려 있는 표시에는 또 알리지 않는다')

  const noneToConfirm = await call(tokens.member, 'POST', `/api/docs/${quiet.body.id}/stale/confirm`, {})
  check(noneToConfirm.status === 422 && noneToConfirm.body?.detail === '확인할 변경이 없습니다.', '표시가 없는 문서는 확인할 것이 없다 (422)', `받은 것: ${noneToConfirm.status}`)
  const confirmed = await call(tokens.member, 'POST', `/api/docs/${pointing.body.id}/stale/confirm`, {})
  check((confirmed.status === 200 || confirmed.status === 201) && (await docNow(pointing.body.id))?.stale === null, '«확인했습니다» — 팀 누구나 내린다. 표시가 사라진다', `받은 것: ${confirmed.status} ${confirmed.text?.slice(0, 120)}`)
  check(((await call(tokens.lead, 'GET', '/api/inbox')).body ?? []).filter((i) => i.kind === 'change').length === leadInboxBefore, '확인하면 «변경 확인» 줄이 닫힌다')
  const confirmedLog = ((await call(tokens.lead, 'GET', '/api/audit?action=doc.stale_confirmed')).body ?? []).filter((x) => x.targetId === pointing.body.id)
  check(confirmedLog.length === 1 && confirmedLog[0].actorKind === 'human', '누가 내렸는지 감사 기록에 남는다')

  await pushTo('main', `m2-${rand}`, [codePath])
  check((await docNow(pointing.body.id))?.stale === null, '내린 뒤 같은 커밋이 다시 와도 서지 않는다')
  await pushTo('main', `m3-${rand}`, [codePath])
  check((await docNow(pointing.body.id))?.stale?.sha === `m3-${rand}`, '내린 뒤 **다른 커밋**이 그 파일을 또 바꾸면 다시 선다')

  const resaved = await call(tokens.lead, 'PATCH', `/api/docs/${pointing.body.id}`, {
    content: `# 환불\n\n규칙은 \`${codePath}\` 에 있다. (m3 반영)`, version: (await docNow(pointing.body.id))?.version,
  })
  check(resaved.status === 200 && (await docNow(pointing.body.id))?.stale === null, '문서를 저장하면(새 게시본) 표시가 사라진다 — 지난 판의 말이다', `받은 것: ${resaved.status} ${resaved.text?.slice(0, 120)}`)
  check(!((await call(tokens.lead, 'GET', '/api/inbox')).body ?? []).some((i) => i.kind === 'change' && String(i.title).includes(`E2E 환불 규칙 ${rand}`)), '저장하면 «변경 확인» 줄도 닫힌다')

  // 웹훅 없이 — 끌어오기가 지난번 머리와 지금 머리를 견준다
  fake.routes.set(`/gh/repos/${ghRepo}/branches`, [{ name: 'main', commit: { sha: `h1-${rand}` } }])
  const syncOnce = async () => {
    const t0 = (await reposNow()).find((r) => r.id === gh.id)?.syncedAt
    await call(tokens.lead, 'POST', `/api/repos/${gh.id}/sync`, {})
    await until(reposNow, (rows) => { const r = rows.find((x) => x.id === gh.id); return r?.syncState === 'idle' && r.syncedAt !== t0 })
  }
  await syncOnce() // 머리 h1 을 적는다
  fake.routes.set(`/gh/repos/${ghRepo}/branches`, [{ name: 'main', commit: { sha: `h2-${rand}` } }])
  fake.routes.set(`/gh/repos/${ghRepo}/compare/h1-${rand}...h2-${rand}`, {
    html_url: `https://github.example/${ghRepo}/compare/h1...h2`, files: [{ filename: codePath }],
  })
  await syncOnce()
  stale = (await docNow(pointing.body.id))?.stale
  check(stale?.sha === `h2-${rand}` && stale.paths[0] === codePath, '웹훅 없이도 — 끌어오기가 머리 사이에 바뀐 파일을 견주어 표시를 세운다', `받은 것: ${JSON.stringify(stale)}`)
  for (const d of [pointing, quiet]) await call(tokens.lead, 'DELETE', `/api/docs/${d.body.id}`)

  /* ── ③-3 팀 문서에 비춰 보기 (R-139) ───────────────────────────────── */

  console.log('\n③-3 팀 문서에 비춰 보기')

  // 범위 안에 팀 문서가 하나는 있어야 근거가 선다 — 전체 공통 문서를 하나 올린다
  const rule = await call(tokens.lead, 'POST', '/api/docs', {
    title: `E2E 환불 계산 규칙 ${rand}`, state: 'team',
    content: `# 환불 계산\n\n환불 금액은 결제 금액을 넘지 않는다. refund 계산은 서버에서만 한다.\n\n## 반올림\n\n원 단위 아래는 버린다.`,
  })
  const pr20Ref = (await refsOf(e.id)).refs.find((r) => r.label === 'PR #20')
  const branchRef = (await refsOf(e.id)).refs.find((r) => r.kind === 'branch')
  const reviewPath = `/api/issues/${e.id}/code-refs/${pr20Ref?.id}/review`
  check(pr20Ref?.review === null, '아직 비춰 보지 않은 PR 은 결과가 없다')

  const onBranch = await call(tokens.member, 'POST', `/api/issues/${e.id}/code-refs/${branchRef?.id}/review`, {})
  check(onBranch.status === 422, '브랜치는 비춰 볼 수 없다 — PR 만 (422)', `받은 것: ${onBranch.status}`)

  // 호스트가 변경 내용을 주지 않는다(404) — 실행을 열지 않고 사유로 답한다
  const noFiles = await call(tokens.member, 'POST', reviewPath, {})
  check(noFiles.status === 422 && /찾지 못했습니다\(404\)/.test(String(noFiles.body?.detail)), '변경 내용을 못 읽으면 호스트가 말한 사유로 답한다 (422)', `받은 것: ${noFiles.status} ${noFiles.text?.slice(0, 160)}`)

  fake.routes.set(`/gh/repos/${ghRepo}/pulls/20/files`, [])
  const empty = await call(tokens.member, 'POST', reviewPath, {})
  check(empty.body?.reason === 'no_diff' && empty.body?.findings?.length === 0, '바뀐 파일이 없으면 «볼 변경이 없다» — 모델을 부르지 않는다', `받은 것: ${empty.status} ${empty.text?.slice(0, 160)}`)

  fake.routes.set(`/gh/repos/${ghRepo}/pulls/20/files`, [
    { filename: `src/pay/refund-${rand}.ts`, status: 'modified', patch: '@@ -10,3 +10,3 @@\n-  return amount\n+  return Math.round(amount * rate)\n' },
    { filename: 'assets/logo.png', status: 'added' },
  ])
  const reviewed = await call(tokens.member, 'POST', reviewPath, {})
  const rv = reviewed.body
  check((reviewed.status === 200 || reviewed.status === 201) && Array.isArray(rv?.findings) && rv.findings.length > 0, 'PR 을 팀 문서에 비춰 본다 — 지적이 온다', `받은 것: ${reviewed.status} ${reviewed.text?.slice(0, 300)}`)
  check(
    rv?.findings?.every((f) => f.path === `src/pay/refund-${rand}.ts` && f.grounds.length > 0 && f.grounds.every((g) => g.label && g.quote)),
    '지적은 **실린 파일의 것**이고 지적마다 근거(팀 문서의 절)가 붙어 있다 (A-12)',
    `받은 것: ${JSON.stringify(rv?.findings)?.slice(0, 300)}`,
  )
  check(rv?.partial === true && rv?.skipped?.includes('assets/logo.png'), '조각이 없는 파일은 못 본 것으로 말한다 — 조용히 빼지 않는다', `받은 것: ${JSON.stringify({ partial: rv?.partial, skipped: rv?.skipped })}`)
  check(rv?.outdated === false && typeof rv?.runId === 'string', '결과는 그 PR 의 지금 머리의 것이고, 만든 실행을 가리킨다')

  const run = await call(tokens.member, 'GET', `/api/runs/${rv?.runId}`)
  check(run.status === 200 && run.body?.kind === 'code_review' && run.body?.state === 'done', '실행 이력에 남는다 — 종류 code_review · 완료', `받은 것: ${run.status} ${JSON.stringify({ kind: run.body?.kind, state: run.body?.state })}`)

  const kept = (await refsOf(e.id)).refs.find((r) => r.label === 'PR #20')?.review
  check(kept?.runId === rv?.runId && kept.findings.length === rv.findings.length, '결과는 «개발» 절의 그 PR 줄에 남는다')

  // 본 뒤에 새 커밋이 올라온다
  await githubHook({ ...gh, hookSecret: rotated.body?.hookSecret }, 'pull_request', { action: 'synchronize', pull_request: { ...pr20, head: { ...pr20.head, sha: `sha-20b-${rand}` }, updated_at: now() } })
  check((await refsOf(e.id)).refs.find((r) => r.label === 'PR #20')?.review?.outdated === true, '본 뒤에 새 커밋이 올라오면 «앞 커밋의 결과» 라고 말한다')
  await call(tokens.lead, 'DELETE', `/api/docs/${rule.body?.id}`)

  /* ── ③-4 코드에 묻기 (R-140) ───────────────────────────────────────── */

  console.log('\n③-4 코드에 묻기')

  const askEpic = await call(tokens.member, 'POST', '/api/epics', { title: `코드에 묻기 ${rand}` })
  const ask = await call(tokens.member, 'POST', '/api/doc-sessions', { epicId: askEpic.body?.id, title: `코드에 묻기 ${rand}` })
  const sid = ask.body?.id
  const opened0 = (await call(tokens.member, 'GET', `/api/doc-sessions/${sid}`)).body
  check(opened0?.codeRepos?.includes(ghRepo) && opened0?.readCode === false, '세션이 연결된 저장소를 알고, «코드 저장소도 읽기» 는 꺼져 있다', `받은 것: ${JSON.stringify({ codeRepos: opened0?.codeRepos, readCode: opened0?.readCode })}`)

  const notMine = await call(tokens.lead, 'PUT', `/api/doc-sessions/${sid}/read-code`, { on: true })
  check(notMine.status === 403, '남의 세션은 켜지 못한다 — 403', `받은 것: ${notMine.status}`)
  const notBool = await call(tokens.member, 'PUT', `/api/doc-sessions/${sid}/read-code`, { on: 'yes' })
  check(notBool.status === 400, '켤지 끌지가 아니면 400', `받은 것: ${notBool.status}`)

  /** 턴 하나를 보내고 끝날 때까지 기다린 뒤 그 실행을 돌려준다. */
  const askTurn = async (input) => {
    const turn = await call(tokens.member, 'POST', `/api/doc-sessions/${sid}/turns`, { input })
    await until(
      async () => ((await call(tokens.member, 'GET', `/api/doc-sessions/${sid}`)).body?.turns ?? []).find((x) => x.id === turn.body?.turnId),
      (t) => t && t.state !== 'running',
    )
    return (await call(tokens.member, 'GET', `/api/runs/${turn.body?.runId}`)).body
  }
  const codeFile = `src/pay/refund-${rand}.ts`
  const codeUrl = `https://github.example/${ghRepo}/blob/main/${codeFile}`
  const source = ['// 환불', 'export function refundAmount(paid: number, rate: number): number {', '  return Math.floor(paid * rate)', '}', ''].join('\n')
  fake.routes.set('/gh/search/code', { items: [{ path: codeFile, html_url: codeUrl, text_matches: [{ fragment: 'export function refundAmount(' }] }, { path: 'pnpm-lock.yaml', html_url: 'https://github.example/x' }] })
  fake.routes.set(`/gh/repos/${ghRepo}/contents/${codeFile}`, { encoding: 'base64', size: source.length, content: Buffer.from(source).toString('base64') })

  const askOff = await askTurn('refundAmount 는 어디서 계산하나요?')
  check(
    !(askOff?.artifacts ?? []).flatMap((x) => x.grounds ?? []).some((g) => g.kind === 'repo_code') && !(askOff?.steps ?? []).some((x) => String(x.label).startsWith('저장소 코드')),
    '꺼져 있으면 저장소를 찾지 않는다 — 코드 근거도 실행 단계도 없다',
    `받은 것: ${JSON.stringify((askOff?.steps ?? []).map((x) => x.label))}`,
  )

  const turnedOn = await call(tokens.member, 'PUT', `/api/doc-sessions/${sid}/read-code`, { on: true })
  check(turnedOn.status === 200 && turnedOn.body?.readCode === true && (await call(tokens.member, 'GET', `/api/doc-sessions/${sid}`)).body?.readCode === true, '«코드 저장소도 읽기» 를 켠다')

  const searchesBefore = fake.calls.filter((c) => c === '/gh/search/code').length
  const askOn = await askTurn('refundAmount 는 어디서 계산하나요?')
  const codeGrounds = (askOn?.artifacts ?? []).flatMap((x) => x.grounds ?? []).filter((g) => g.kind === 'repo_code')
  check(askOn?.state === 'done' && codeGrounds.length === 1, '켜면 물음과 맞는 코드가 근거로 남는다 — 잠금 파일은 읽지 않는다', `받은 것: ${askOn?.state} ${JSON.stringify(codeGrounds)?.slice(0, 300)}`)
  check(
    String(codeGrounds[0]?.refId).startsWith(`${codeUrl}#L`) && String(codeGrounds[0]?.quote).includes('export function refundAmount'),
    '근거는 호스트의 그 파일을 가리키고, 인용문이 그때 읽은 코드다',
    `받은 것: ${JSON.stringify(codeGrounds[0])?.slice(0, 300)}`,
  )
  const codeStep = (askOn?.steps ?? []).find((x) => String(x.label).startsWith('저장소 코드'))
  check(
    codeStep?.label === '저장소 코드 1곳 — «refundAmount» 로 찾음' && codeStep?.detail?.code?.files?.[0]?.path === codeFile,
    '무엇으로 찾아 무엇을 실었는지 실행 단계에 남는다 — 조용히 싣지 않는다',
    `받은 것: ${JSON.stringify(codeStep)?.slice(0, 300)}`,
  )
  check(fake.calls.filter((c) => c === '/gh/search/code').length === searchesBefore + 1, '낱말 하나에 호스트 검색 한 번이다')

  // 호스트가 검색을 거절해도 턴은 간다
  fake.routes.delete('/gh/search/code')
  const noHit = await askTurn('transition_service 는 어디에 있나요?')
  const noStep = (noHit?.steps ?? []).find((x) => String(x.label).startsWith('저장소 코드'))
  check(noHit?.state === 'done' && /실린 것 없음/.test(String(noStep?.label)), '못 찾아도 턴은 끝난다 — 왜 코드가 없는지가 남는다', `받은 것: ${noHit?.state} ${noStep?.label}`)
  await call(tokens.member, 'POST', `/api/doc-sessions/${sid}/close`, {})

  /* ── ④ GitLab ───────────────────────────────────────────────────────── */

  console.log('\n④ GitLab')

  const glMade = await call(tokens.lead, 'POST', `/api/projects/${pid}/repos`, { provider: 'gitlab', baseUrl: `${hostBase}/gl`, repo: glRepo, token: fake.token })
  const gl = glMade.body
  if (gl?.id) made.push(gl.id)
  check(glMade.status === 201 && gl?.repo === glRepo, 'GitLab 저장소를 연결한다 — 하위 그룹이 있는 경로', `받은 것: ${glMade.status} ${glMade.text?.slice(0, 200)}`)
  check(fake.calls.includes(glProject), '프로젝트 경로는 한 마디로 인코딩해 부른다')

  const f = await newIssue(`E2E 저장소 F ${rand}`)
  const mrPayload = (state) => ({
    user: { username: 'lee' }, project: { web_url: `https://gitlab.example/${glRepo}` },
    object_attributes: {
      iid: 3, title: `${f.key} MR 로 붙는다`, description: '', url: `https://gitlab.example/${glRepo}/-/merge_requests/3`,
      state, source_branch: 'feature/x', last_commit: { id: `gl-sha-${rand}` }, updated_at: now(),
    },
  })
  const badGl = await gitlabHook(gl, 'Merge Request Hook', mrPayload('opened'), 'wrong')
  check(badGl.status === 401, 'GitLab 웹훅 — 머리의 토큰이 다르면 401', `받은 것: ${badGl.status}`)
  await gitlabHook(gl, 'Merge Request Hook', mrPayload('opened'))
  const fRefs = (await refsOf(f.id)).refs
  check(fRefs.length === 1 && fRefs[0].label === 'MR !3' && fRefs[0].provider === 'gitlab' && fRefs[0].author === 'lee', 'MR 이 붙는다 — 이름표는 호스트의 말로 «MR !3»', `받은 것: ${JSON.stringify(fRefs)}`)
  await gitlabHook(gl, 'Merge Request Hook', mrPayload('merged'))
  check(categoryOf((await issueNow(f.id))?.statusId) === 'done', 'MR 이 머지되면 이슈가 «완료» 범주로 간다')
  await gitlabHook(gl, 'Pipeline Hook', { object_attributes: { sha: `gl-sha-${rand}`, status: 'success' } })
  check((await refsOf(f.id)).refs[0]?.checks === 'success', '파이프라인 결과가 MR 에 적힌다')

  /* ── ⑤ 해제 ─────────────────────────────────────────────────────────── */

  console.log('\n⑤ 해제')

  const byMemberDelete = await call(tokens.member, 'DELETE', `/api/repos/${gl.id}`)
  check(byMemberDelete.status === 403, '팀원은 연결을 해제하지 못한다 — 403', `받은 것: ${byMemberDelete.status}`)
  const removed = await call(tokens.lead, 'DELETE', `/api/repos/${gl.id}`)
  check(removed.status === 200 && (await refsOf(f.id)).refs.length === 0, '연결을 해제하면 거기서 붙은 것도 사라진다', `받은 것: ${removed.status}`)
  const goneHook = await gitlabHook(gl, 'Merge Request Hook', mrPayload('opened'))
  check(goneHook.status === 404, '해제한 연결의 웹훅 주소는 404', `받은 것: ${goneHook.status}`)
  const disconnectedLog = ((await call(tokens.lead, 'GET', '/api/audit?action=repo.disconnected')).body ?? []).filter((x) => x.targetId === gl.id)
  check(disconnectedLog.length === 1, '해제는 감사 기록에 남는다')
} finally {
  // 남겨 두면 다음 실행부터 worker 가 죽은 포트를 5분마다 두드린다
  for (const id of made) await call(tokens.lead, 'DELETE', `/api/repos/${id}`).catch(() => undefined)
  fakeHost.close()
}

done('repo')
