/**
 * 이슈를 AI에게 맡기기 E2E (R-148 · T-20) — **사람의 앱 없이 턴이 돌고, 바뀐 것이 가지와 PR 로 올라가는가.**
 *
 * 무엇을 재나:
 *  ① 쓰기 토큰 — 팀장만 · 가지를 올릴 수 있는 토큰만 · 다시 내려오지 않는다 · 없으면 맡길 수 없다
 *  ② 맡기기 — 이슈를 고칠 수 있는 사람이 · 한 이슈에 하나만 · 세션은 맡긴 사람에게만 보인다
 *  ③ 준비와 올리기 — 소스는 읽기 토큰으로 받고(넘겨받은 주소에는 토큰을 싣지 않는다), 서버 작업 공간에서 턴이 돌고,
 *     바뀐 파일이 쓰기 토큰으로 `waggle/` 가지에 올라가고 PR 이 열린다. 기본 브랜치에는 쓰지 않는다
 *  ④ 이어서 — 세션에서 말을 이으면 같은 가지에 커밋이 더해지고(앞으로만) PR 은 다시 열지 않는다
 *  ⑤ 경계 — 서버 작업 공간의 경로는 사람이 승인하지 못한다 · 끝난 이슈와 에픽은 맡길 수 없다
 *  ⑥ 그만두기 — 맡긴 사람이나 팀장 · 올라간 것은 그대로
 *  ⑦ GitLab — 같은 길을 MR 로
 *  ⑧ 작업 공간 사이의 벽 — 명령은 그 작업 공간의 계정으로 돌고, 다른 작업 공간과 서버의 열쇠를 읽지 못한다
 *
 * ## 가짜 호스트는 이 시험이 띄운다
 *
 * 받는 것(보관 파일)도 올리는 것(blob · tree · commit · 가지 · PR)도 이 프로세스의 가짜 호스트가 받는다.
 * 스택(컨테이너)은 `host.docker.internal` 로 거기 닿는다. 턴은 스텁 모델이 돈다 — 이슈 설명의 `[[TOOL:propose_edit]]` 이
 * 파일 하나를 쓰게 한다. **실제 GitHub · GitLab 으로 확인한 것이 아니다.**
 *
 * 실행: pnpm e2e:up && pnpm --filter @waggle/server exec node test/run-all.mjs delegation.e2e
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { call, check, done, login, requireStack } from './_auth.mjs'

await requireStack()

const tokens = { lead: await login('lead'), member: await login('member') }
const me = (await call(tokens.member, 'GET', '/api/me')).body
const pid = me?.projectId
const statuses = (await call(tokens.lead, 'GET', `/api/projects/${pid}/statuses`)).body ?? []
const rand = Math.random().toString(36).slice(2, 8)

/* ── 받을 소스 — 보관 파일 하나 ──────────────────────────────────────── */

const scratch = mkdtempSync(join(tmpdir(), 'waggle-delegation-'))
mkdirSync(join(scratch, `acme-app-${rand}`, 'src'), { recursive: true })
writeFileSync(join(scratch, `acme-app-${rand}`, '.gitignore'), 'node_modules\n')
writeFileSync(join(scratch, `acme-app-${rand}`, 'README.md'), '# app\n')
writeFileSync(join(scratch, `acme-app-${rand}`, 'src', 'a.ts'), 'export const a = 1\n')
execFileSync('tar', ['-czf', 'source.tar.gz', `acme-app-${rand}`], { cwd: scratch })
const archive = readFileSync(join(scratch, 'source.tar.gz'))

/* ── 가짜 호스트 ─────────────────────────────────────────────────────── */

const fake = {
  read: `read-${rand}`,
  write: `write-${rand}`,
  /** 부른 것 전부 — `{ method, path, token, body }` */
  calls: [],
  blobs: new Map(),
  trees: new Map(),
  commits: new Map(),
  refs: new Map(),
  pulls: [],
  mrs: [],
  glCommits: [],
  n: 0,
}
const ghRepo = `acme/app-${rand}`
const glRepo = `acme/platform/app-${rand}`
const gh = `/gh/repos/${ghRepo}`
const gl = `/gl/api/v4/projects/${encodeURIComponent(glRepo)}`
const downloadPath = `/dl/${rand}/signed`

const fakeHost = createServer((req, res) => {
  const [path, query = ''] = req.url.split('?')
  const token = req.headers['private-token'] ?? String(req.headers.authorization ?? '').replace(/^Bearer /, '')
  const chunks = []
  req.on('data', (c) => chunks.push(c))
  req.on('end', () => {
    const raw = Buffer.concat(chunks).toString('utf8')
    let body = null
    try { body = raw ? JSON.parse(raw) : null } catch { /* JSON 이 아닐 수 있다 */ }
    fake.calls.push({ method: req.method, path, query, token, body })
    const send = (status, payload) => {
      res.writeHead(status, { 'content-type': 'application/json' })
      res.end(JSON.stringify(payload))
    }
    const bytes = (payload) => {
      res.writeHead(200, { 'content-type': 'application/gzip' })
      res.end(payload)
    }

    // 넘겨받은 주소 — 서명된 주소라 토큰 없이 열린다(GitHub 의 보관 파일이 이렇게 온다)
    if (path === downloadPath) return bytes(archive)
    if (token !== fake.read && token !== fake.write) return send(401, { message: 'Bad credentials' })
    const writes = req.method !== 'GET'
    if (writes && token !== fake.write) return send(403, { message: 'Resource not accessible by personal access token' })

    /* GitHub */
    if (path === gh && !writes) return send(200, { full_name: ghRepo, default_branch: 'main', permissions: { push: token === fake.write } })
    if (path === `${gh}/pulls` && !writes) return send(200, fake.pulls)
    if ((path === `${gh}/branches` || path === `${gh}/commits`) && !writes) return send(200, [])
    if (path === `${gh}/branches/main` && !writes) return send(200, { commit: { sha: 'ghbase1' } })
    if (path === `${gh}/tarball/ghbase1` && !writes) {
      res.writeHead(302, { location: downloadPath })
      return res.end()
    }
    if (path.startsWith(`${gh}/git/commits/`) && !writes) return send(200, { tree: { sha: `tree-of-${path.split('/').pop()}` } })
    if (path === `${gh}/git/blobs`) {
      const sha = `blob${++fake.n}`
      fake.blobs.set(sha, Buffer.from(body.content, 'base64').toString('utf8'))
      return send(201, { sha })
    }
    if (path === `${gh}/git/trees`) {
      const sha = `tree${++fake.n}`
      fake.trees.set(sha, body)
      return send(201, { sha })
    }
    if (path === `${gh}/git/commits`) {
      const sha = `commit${++fake.n}`
      fake.commits.set(sha, body)
      return send(201, { sha })
    }
    if (path === `${gh}/git/refs` && req.method === 'POST') {
      if (fake.refs.has(body.ref)) return send(422, { message: 'Reference already exists' })
      fake.refs.set(body.ref, body.sha)
      return send(201, { ref: body.ref })
    }
    if (path.startsWith(`${gh}/git/refs/heads/`) && req.method === 'PATCH') {
      fake.refs.set(`refs/heads/${path.slice(`${gh}/git/refs/heads/`.length)}`, body.sha)
      return send(200, { forced: body.force })
    }
    if (path === `${gh}/pulls` && req.method === 'POST') {
      const number = 100 + fake.pulls.length + 1
      const pr = {
        number, title: body.title, body: body.body, html_url: `https://github.example/${ghRepo}/pull/${number}`,
        state: 'open', draft: false, merged_at: null, updated_at: new Date().toISOString(),
        user: { login: 'waggle' }, head: { ref: body.head, sha: fake.refs.get(`refs/heads/${body.head}`) ?? null }, base: { ref: body.base },
      }
      fake.pulls.push(pr)
      return send(201, pr)
    }

    /* GitLab */
    if (path === gl && !writes) {
      return send(200, {
        path_with_namespace: glRepo, default_branch: 'main', web_url: `https://gitlab.example/${glRepo}`,
        permissions: { project_access: { access_level: token === fake.write ? 30 : 20 } },
      })
    }
    if (path === `${gl}/merge_requests` && !writes) return send(200, fake.mrs)
    if ((path === `${gl}/repository/branches` || path === `${gl}/repository/commits`) && !writes) return send(200, [])
    if (path === `${gl}/repository/branches/main` && !writes) return send(200, { commit: { id: 'glbase1' } })
    if (path === `${gl}/repository/archive.tar.gz` && !writes) return bytes(archive)
    if (path === `${gl}/repository/commits` && req.method === 'POST') {
      fake.glCommits.push(body)
      return send(201, { id: `glcommit${fake.glCommits.length}` })
    }
    if (path === `${gl}/merge_requests` && req.method === 'POST') {
      const iid = fake.mrs.length + 1
      const mr = {
        iid, title: body.title, description: body.description, web_url: `https://gitlab.example/${glRepo}/-/merge_requests/${iid}`,
        state: 'opened', draft: false, updated_at: new Date().toISOString(), merged_at: null,
        author: { username: 'waggle' }, source_branch: body.source_branch, target_branch: body.target_branch, sha: null,
      }
      fake.mrs.push(mr)
      return send(201, mr)
    }
    return send(404, { message: 'Not Found' })
  })
})
await new Promise((resolve) => fakeHost.listen(0, '0.0.0.0', resolve))
const fromStack = process.env.WAGGLE_E2E_HOST_FROM_STACK ?? 'host.docker.internal'
const hostBase = `http://${fromStack}:${fakeHost.address().port}`

/* ── 도우미 ──────────────────────────────────────────────────────────── */

/** 스텁 모델이 파일 하나를 쓰게 하는 설명 — 도구 인자는 여기 적힌 값에서 채워진다. */
const editing = (path, content) => `[[TOOL:propose_edit]] 아래 파일을 만든다.\n"path":"${path}"\n"content":"${content}"`
const newIssue = async (title, description = '') => (await call(tokens.member, 'POST', '/api/issues', { type: 'task', title, description })).body
const slot = async (issueId, token = tokens.member) => (await call(token, 'GET', `/api/issues/${issueId}/delegation`)).body
const start = (issueId, connectionId, token = tokens.member) => call(token, 'POST', `/api/issues/${issueId}/delegation`, { connectionId })

/** 조건이 참이 될 때까지 기다린다 — 준비와 턴은 worker 가 한다. */
async function until(read, ok, ms = 90_000) {
  const end = Date.now() + ms
  let last
  while (Date.now() < end) {
    last = await read()
    if (ok(last)) return last
    await new Promise((r) => setTimeout(r, 700))
  }
  return last
}
const settled = (issueId) => until(() => slot(issueId), (s) => s?.current && !['preparing', 'working'].includes(s.current.state))
const writesTo = (prefix) => fake.calls.filter((c) => c.method !== 'GET' && c.path.startsWith(prefix))

const madeRepos = []
try {
  /* ── ① 쓰기 토큰 ───────────────────────────────────────────────────── */

  console.log('\n① 쓰기 토큰')

  const created = await call(tokens.lead, 'POST', `/api/projects/${pid}/repos`, {
    provider: 'github', baseUrl: `${hostBase}/gh`, repo: ghRepo, token: fake.read,
  })
  const repo = created.body
  if (repo?.id) madeRepos.push(repo.id)
  check(created.status === 201 && repo?.canWrite === false, '연결만 한 저장소는 쓰기 토큰이 없다 (canWrite: false)', `받은 것: ${created.status} ${created.text?.slice(0, 200)}`)

  const first = await newIssue(`맡길 이슈 ${rand}`, editing('NOTES.md', `맡긴 일로 만든 파일 ${rand}`))
  const before = await slot(first.id)
  check(before?.enabled === true, '이 서버에는 서버 작업 공간이 켜져 있다', JSON.stringify(before))
  check(
    !(before?.repos ?? []).some((r) => r.id === repo.id),
    '쓰기 토큰이 없는 저장소는 맡길 수 있는 저장소에 나오지 않는다',
    JSON.stringify(before?.repos),
  )
  const early = await start(first.id, repo.id)
  check(early.status === 422 && /쓰기 토큰이 없습니다/.test(String(early.body?.detail)), '쓰기 토큰이 없는 저장소에는 맡길 수 없다 (422)', `받은 것: ${early.status} ${early.text?.slice(0, 200)}`)

  const byMember = await call(tokens.member, 'PATCH', `/api/repos/${repo.id}`, { writeToken: fake.write })
  check(byMember.status === 403, '팀원은 쓰기 토큰을 넣지 못한다. 403', `받은 것: ${byMember.status}`)

  const readOnly = await call(tokens.lead, 'PATCH', `/api/repos/${repo.id}`, { writeToken: fake.read })
  check(
    readOnly.status === 422 && /브랜치를 올릴 수 없습니다/.test(String(readOnly.body?.detail)),
    '가지를 올릴 수 없는 토큰은 받지 않는다 (422)',
    `받은 것: ${readOnly.status} ${readOnly.text?.slice(0, 200)}`,
  )
  const wrong = await call(tokens.lead, 'PATCH', `/api/repos/${repo.id}`, { writeToken: 'nope' })
  check(wrong.status === 422 && /401/.test(String(wrong.body?.detail)), '틀린 토큰은 호스트가 답한 사유와 함께 거절된다 (422)', `받은 것: ${wrong.status} ${wrong.text?.slice(0, 200)}`)

  const withWrite = await call(tokens.lead, 'PATCH', `/api/repos/${repo.id}`, { writeToken: fake.write })
  check(withWrite.status === 200 && withWrite.body?.canWrite === true, '팀장이 쓰기 토큰을 넣는다 (canWrite: true)', `받은 것: ${withWrite.status} ${withWrite.text?.slice(0, 200)}`)
  check(!withWrite.text.includes(fake.write) && !withWrite.text.includes(fake.read), '넣은 토큰은 응답에 다시 내려오지 않는다')
  const listed = await call(tokens.lead, 'GET', `/api/projects/${pid}/repos`)
  check(!listed.text.includes(fake.write), '연결 목록에도 쓰기 토큰이 없다')

  /* ── ② 맡기기 ──────────────────────────────────────────────────────── */

  console.log('\n② 맡기기')

  const ready = await slot(first.id)
  check(
    (ready?.repos ?? []).some((r) => r.id === repo.id && r.repo === ghRepo) && ready?.current === null && ready?.blocked === null,
    '쓰기 토큰을 넣은 저장소가 맡길 수 있는 저장소로 나온다',
    JSON.stringify(ready),
  )

  const bad = await call(tokens.member, 'POST', `/api/issues/${first.id}/delegation`, { connectionId: repo.id, extra: 1 })
  check(bad.status === 400, '모르는 칸이 든 요청은 계약이 거절한다 (400)', `받은 것: ${bad.status}`)

  const started = await start(first.id, repo.id)
  const mine = started.body
  check(
    started.status === 201 && mine?.state === 'preparing' && mine?.by?.id === me.user.id && typeof mine?.sessionId === 'string',
    '맡기면 준비 중으로 서고, 맡긴 사람에게 세션이 온다',
    `받은 것: ${started.status} ${started.text?.slice(0, 300)}`,
  )
  check(
    new RegExp(`^waggle/${first.key}-[0-9a-z]{6}$`).test(mine?.branch ?? ''),
    `가지 이름은 waggle/ 로 시작하고 이슈 키가 들어간다 (${mine?.branch})`,
  )
  const again = await start(first.id, repo.id, tokens.lead)
  check(again.status === 409, '한 이슈에 진행 중인 맡김은 하나다. 두 번째는 409', `받은 것: ${again.status} ${again.text?.slice(0, 200)}`)

  const seenByLead = await slot(first.id, tokens.lead)
  check(
    seenByLead?.current?.id === mine.id && seenByLead.current.sessionId === null && seenByLead.current.by.id === me.user.id,
    '다른 사람에게는 누가 맡겼는지만 보인다. 세션 id 는 내려가지 않는다',
    JSON.stringify(seenByLead?.current),
  )
  const peek = await call(tokens.lead, 'GET', `/api/sessions/${mine.sessionId}`)
  check(peek.status === 403, '맡긴 세션은 팀장도 열지 못한다. 403', `받은 것: ${peek.status}`)

  /* ── ③ 준비와 올리기 ───────────────────────────────────────────────── */

  console.log('\n③ 준비와 올리기')

  const published = await settled(first.id)
  check(
    published?.current?.state === 'published',
    '턴이 끝나면 PR 열림 으로 선다. 사람의 앱은 켜져 있지 않다',
    JSON.stringify(published?.current),
  )
  const branch = mine.branch
  const ref = `refs/heads/${branch}`
  const headSha = fake.refs.get(ref)
  check(!!headSha, `가지 ${branch} 가 호스트에 생겼다`, JSON.stringify([...fake.refs.keys()]))
  check(![...fake.refs.keys()].some((r) => r === 'refs/heads/main'), '기본 브랜치에는 쓰지 않았다')

  const commit = fake.commits.get(headSha)
  check(
    commit?.message === `${first.key} 맡길 이슈 ${rand}` && JSON.stringify(commit?.parents) === '["ghbase1"]',
    '커밋의 부모는 받아 온 기본 브랜치의 머리이고, 메시지에 이슈 키가 있다',
    JSON.stringify(commit),
  )
  const tree = fake.trees.get(commit?.tree)
  const entry = (tree?.tree ?? []).find((t) => t.path === 'NOTES.md')
  check(
    tree?.base_tree === 'tree-of-ghbase1' && tree.tree.length === 1 && fake.blobs.get(entry?.sha) === `맡긴 일로 만든 파일 ${rand}`,
    '올라간 것은 턴이 서버 작업 공간에서 쓴 파일 하나다. 받은 소스의 파일은 다시 올리지 않는다',
    JSON.stringify({ tree, blob: fake.blobs.get(entry?.sha) }),
  )

  const pr = fake.pulls[0]
  check(
    fake.pulls.length === 1 && pr.title === `${first.key} 맡길 이슈 ${rand}` && pr.head.ref === branch && pr.base.ref === 'main',
    'PR 이 하나 열렸다. 제목에 이슈 키, 받는 쪽은 기본 브랜치',
    JSON.stringify(fake.pulls),
  )
  check(
    /AI에게 맡겨/.test(pr?.body ?? '') && /사람이 확인한 변경이 아닙니다/.test(pr?.body ?? '') && !/[—·«»]/.test(pr?.body ?? ''),
    'PR 본문은 누가 맡겼는지와 사람이 확인하지 않았다는 것을 말한다',
    pr?.body,
  )
  check(
    published.current.change?.number === pr?.number && published.current.change?.url === pr?.html_url,
    '이슈의 맡김 줄이 그 PR 을 가리킨다',
    JSON.stringify(published.current.change),
  )

  const ghWrites = writesTo(gh)
  check(ghWrites.length > 0 && ghWrites.every((c) => c.token === fake.write), '쓰는 호출은 전부 쓰기 토큰으로 나갔다')
  check(
    ghWrites.every((c) => /\/git\/(blobs|trees|commits|refs)$|\/pulls$/.test(c.path) && c.method === 'POST'),
    '쓴 것은 blob, tree, commit, 가지 만들기, PR 열기뿐이다',
    JSON.stringify(ghWrites.map((c) => `${c.method} ${c.path}`)),
  )
  const source = fake.calls.filter((c) => c.path === `${gh}/tarball/ghbase1`)
  const download = fake.calls.filter((c) => c.path === downloadPath)
  check(
    source.length === 1 && source[0].token === fake.read && download.length === 1 && download[0].token === '',
    '소스는 읽기 토큰으로 묻고, 넘겨받은 주소에는 토큰을 싣지 않았다',
    JSON.stringify({ source, download }),
  )

  const linked = await until(
    async () => (await call(tokens.member, 'GET', `/api/issues/${first.id}/code-refs`)).body,
    (r) => (r?.refs ?? []).some((x) => x.kind === 'change' && x.url === pr?.html_url),
    40_000,
  )
  check(
    (linked?.refs ?? []).some((x) => x.kind === 'change' && x.url === pr?.html_url),
    '그 PR 이 앞서 만든 연동을 타고 이슈의 개발 절에 붙는다',
    JSON.stringify(linked?.refs),
  )

  const audit = async (action) => ((await call(tokens.lead, 'GET', `/api/audit?action=${action}`)).body ?? []).filter((e) => e.targetId === first.id)
  const [startedLog, pushedLog, openedLog] = [await audit('delegation.started'), await audit('delegation.pushed'), await audit('delegation.opened')]
  check(
    startedLog.length === 1 && startedLog[0].actorKind === 'human' && pushedLog.length === 1 && pushedLog[0].actorKind === 'ai'
      && pushedLog[0].detail?.files === 1 && openedLog.length === 1,
    '맡긴 것, 올린 것, PR 을 연 것이 감사 기록에 남는다. 올린 쪽의 행위자는 AI 다',
    JSON.stringify({ startedLog, pushedLog, openedLog }).slice(0, 400),
  )
  check(
    !JSON.stringify([startedLog, pushedLog, openedLog]).includes(fake.write) && !JSON.stringify(pushedLog).includes(`맡긴 일로 만든 파일`),
    '감사 기록에 토큰과 파일 내용은 없다',
  )

  const session = (await call(tokens.member, 'GET', `/api/sessions/${mine.sessionId}`)).body
  check(
    session?.workspace === 'server' && session?.bypassPermissions === true,
    '그 세션은 서버 작업 공간에서 묻지 않고 돈다',
    JSON.stringify({ workspace: session?.workspace, bypass: session?.bypassPermissions }),
  )

  /* ── ④ 이어서 ──────────────────────────────────────────────────────── */

  console.log('\n④ 이어서')

  const more = await call(tokens.member, 'POST', `/api/sessions/${mine.sessionId}/turns`, {
    input: `[[TOOL:edit_file]] 문장을 고친다.\n"search":"맡긴 일로 만든 파일 ${rand}"\n"replace":"이어서 고친 파일"`,
  })
  check(more.status === 201 || more.status === 200, '맡긴 사람이 세션에서 말을 잇는다', `받은 것: ${more.status} ${more.text?.slice(0, 200)}`)
  const second = await until(() => slot(first.id), (s) => s?.current?.state === 'published' && fake.refs.get(ref) !== headSha)
  const nextSha = fake.refs.get(ref)
  const nextCommit = fake.commits.get(nextSha)
  check(
    nextSha !== headSha && JSON.stringify(nextCommit?.parents) === JSON.stringify([headSha]),
    '같은 가지에 커밋이 더해진다. 부모는 앞서 올린 커밋이다',
    JSON.stringify({ state: second?.current?.state, note: second?.current?.note, nextCommit }),
  )
  check(/\(이어서 고침 2\)$/.test(nextCommit?.message ?? ''), '커밋 메시지가 몇 번째로 이어 고친 것인지 말한다', nextCommit?.message)
  const patch = fake.calls.filter((c) => c.method === 'PATCH' && c.path === `${gh}/git/refs/heads/${branch}`)
  check(patch.length === 1 && patch[0].body?.force === false, '가지 머리는 앞으로만 옮긴다 (force: false)', JSON.stringify(patch.map((c) => c.body)))
  const nextTree = fake.trees.get(nextCommit?.tree)
  check(
    (nextTree?.tree ?? []).length === 1 && fake.blobs.get(nextTree.tree[0].sha)?.includes('이어서 고친 파일'),
    '두 번째 커밋에는 그 뒤에 바뀐 것만 실린다',
    JSON.stringify(nextTree),
  )
  check(fake.pulls.length === 1, 'PR 은 다시 열지 않는다')

  /* ── ⑤ 경계 ────────────────────────────────────────────────────────── */

  console.log('\n⑤ 경계')

  const plain = await call(tokens.member, 'POST', '/api/sessions', { issueId: first.id })
  const grant = await call(tokens.member, 'POST', `/api/sessions/${plain.body?.id}/grants`, { path: `/waggle-workspace/${mine.id}`, mode: 'write' })
  check(
    grant.status === 422 && /서버 작업 공간의 자리/.test(String(grant.body?.detail)),
    '서버 작업 공간의 경로는 사람이 승인하지 못한다 (422)',
    `받은 것: ${grant.status} ${grant.text?.slice(0, 200)}`,
  )
  check(
    plain.status === 201 && !(plain.body?.inheritedPaths ?? []).some((g) => String(g.path).startsWith('/waggle-workspace/')),
    '같은 이슈에서 연 다른 세션이 서버 작업 공간을 물려받지 않는다',
    JSON.stringify(plain.body?.inheritedPaths),
  )

  const epic = (await call(tokens.lead, 'POST', '/api/epics', { title: `맡기기 에픽 ${rand}` })).body
  const epicSlot = epic?.id ? await slot(epic.id) : null
  check(/에픽은 맡길 수 없습니다/.test(String(epicSlot?.blocked)), '에픽은 맡길 수 없다', JSON.stringify(epicSlot))

  const doneStatus = statuses.find((s) => s.category === 'done')
  const finished = await newIssue(`끝난 이슈 ${rand}`)
  const full = (await call(tokens.member, 'GET', `/api/issues/${finished.id}`)).body
  let moved = await call(tokens.member, 'POST', `/api/issues/${finished.id}/transition`, { to: doneStatus?.id, version: full.version })
  if (moved.status !== 200 && moved.status !== 201) {
    // 워크플로가 «할 일 → 완료» 를 바로 허락하지 않으면 «진행 중» 을 거쳐 간다
    const doing = statuses.find((s) => s.category === 'doing')
    await call(tokens.member, 'POST', `/api/issues/${finished.id}/transition`, { to: doing?.id, version: full.version })
    const now = (await call(tokens.member, 'GET', `/api/issues/${finished.id}`)).body
    moved = await call(tokens.member, 'POST', `/api/issues/${finished.id}/transition`, { to: doneStatus?.id, version: now?.version })
  }
  const doneSlot = await slot(finished.id)
  check(
    /끝난 이슈는 맡길 수 없습니다/.test(String(doneSlot?.blocked)) && (await start(finished.id, repo.id)).status === 422,
    '끝난 이슈는 맡길 수 없다 (422)',
    `옮기기: ${moved.status} ${moved.text?.slice(0, 120)} / ${JSON.stringify(doneSlot)}`,
  )

  /* ── ⑥ 그만두기 ────────────────────────────────────────────────────── */

  console.log('\n⑥ 그만두기')

  const idle = await call(tokens.member, 'POST', `/api/issues/${first.id}/delegation/stop`)
  check(idle.status === 422, '도는 맡김이 없으면 그만둘 것이 없다 (422)', `받은 것: ${idle.status}`)

  // 느린 턴 — 그 사이에 그만둔다
  const slow = await newIssue(`그만둘 이슈 ${rand}`, `[[SLOW:15000]] ${editing('SLOW.md', '올라가면 안 되는 파일')}`)
  const slowStart = await start(slow.id, repo.id)
  check(slowStart.status === 201, '다른 이슈를 맡긴다', `받은 것: ${slowStart.status} ${slowStart.text?.slice(0, 200)}`)
  await until(() => slot(slow.id), (s) => s?.current?.state === 'working', 60_000)
  const refsBefore = fake.refs.size

  const stoppedBy = await call(tokens.lead, 'POST', `/api/issues/${slow.id}/delegation/stop`)
  check(
    stoppedBy.status === 201 || stoppedBy.status === 200,
    '팀장이 남이 맡긴 것을 그만둔다',
    `받은 것: ${stoppedBy.status} ${stoppedBy.text?.slice(0, 200)}`,
  )
  check(
    stoppedBy.body?.current?.state === 'stopped' && stoppedBy.body?.canStop === false,
    '그만두면 그만둠 으로 서고, 더 그만둘 것이 없다',
    JSON.stringify(stoppedBy.body?.current),
  )
  await new Promise((r) => setTimeout(r, 18_000))
  const afterStop = await slot(slow.id)
  check(
    afterStop?.current?.state === 'stopped' && fake.refs.size === refsBefore && !fake.refs.has(`refs/heads/${slowStart.body?.branch}`),
    '그만둔 맡김은 턴이 뒤늦게 끝나도 아무것도 올리지 않는다',
    JSON.stringify({ state: afterStop?.current?.state, refs: [...fake.refs.keys()] }),
  )
  const stopLog = ((await call(tokens.lead, 'GET', '/api/audit?action=delegation.stopped')).body ?? []).filter((e) => e.targetId === slow.id)
  check(stopLog.length === 1 && stopLog[0].actorKind === 'human', '그만둔 것이 감사 기록에 남는다', JSON.stringify(stopLog).slice(0, 200))
  check(
    fake.refs.has(ref) && fake.pulls.length === 1,
    '앞서 올라간 가지와 PR 은 그대로다',
  )
  const restart = await start(slow.id, repo.id)
  check(restart.status === 201, '그만둔 이슈는 다시 맡길 수 있다', `받은 것: ${restart.status} ${restart.text?.slice(0, 200)}`)
  const byOwner = await call(tokens.member, 'POST', `/api/issues/${slow.id}/delegation/stop`)
  check((byOwner.status === 201 || byOwner.status === 200) && byOwner.body?.current?.state === 'stopped', '맡긴 사람이 스스로 그만둔다', `받은 것: ${byOwner.status}`)

  /* ── ⑦ GitLab ──────────────────────────────────────────────────────── */

  console.log('\n⑦ GitLab')

  const glCreated = await call(tokens.lead, 'POST', `/api/projects/${pid}/repos`, {
    provider: 'gitlab', baseUrl: `${hostBase}/gl`, repo: glRepo, token: fake.read,
  })
  const glConn = glCreated.body
  if (glConn?.id) madeRepos.push(glConn.id)
  const glLow = await call(tokens.lead, 'PATCH', `/api/repos/${glConn?.id}`, { writeToken: fake.read })
  check(glLow.status === 422, 'GitLab 도 Developer 아래의 토큰은 받지 않는다 (422)', `받은 것: ${glLow.status} ${glLow.text?.slice(0, 200)}`)
  const glWrite = await call(tokens.lead, 'PATCH', `/api/repos/${glConn?.id}`, { writeToken: fake.write })
  check(glWrite.status === 200 && glWrite.body?.canWrite === true, 'GitLab 저장소에 쓰기 토큰을 넣는다', `받은 것: ${glWrite.status} ${glWrite.text?.slice(0, 200)}`)

  const glIssue = await newIssue(`GitLab 에 맡길 이슈 ${rand}`, editing('docs/NEW.md', `MR 로 올라갈 파일 ${rand}`))
  const both = await slot(glIssue.id)
  check((both?.repos ?? []).length >= 2, '저장소가 둘이면 둘 다 고를 수 있다', JSON.stringify(both?.repos))
  const glStart = await start(glIssue.id, glConn.id)
  const glDone = await settled(glIssue.id)
  check(glDone?.current?.state === 'published' && glDone.current.provider === 'gitlab', 'GitLab 에 맡긴 것도 PR 열림 으로 선다', JSON.stringify(glDone?.current))
  const glCommit = fake.glCommits[0]
  check(
    fake.glCommits.length === 1 && glCommit?.branch === glStart.body?.branch && glCommit?.start_sha === 'glbase1'
      && JSON.stringify((glCommit?.actions ?? []).map((a) => [a.action, a.file_path])) === '[["create","docs/NEW.md"]]'
      && Buffer.from(glCommit.actions[0].content, 'base64').toString('utf8') === `MR 로 올라갈 파일 ${rand}`,
    '커밋 하나에 새 파일이 실리고, 가지는 받아 온 머리에서 갈라진다',
    JSON.stringify(glCommit),
  )
  check(
    fake.mrs.length === 1 && fake.mrs[0].source_branch === glStart.body?.branch && fake.mrs[0].target_branch === 'main'
      && fake.mrs[0].title.startsWith(glIssue.key),
    'MR 이 하나 열린다',
    JSON.stringify(fake.mrs),
  )
  check(
    writesTo(gl).every((c) => c.token === fake.write && /\/repository\/commits$|\/merge_requests$/.test(c.path)),
    'GitLab 에 쓴 것도 커밋과 MR 열기뿐이고 쓰기 토큰으로 나갔다',
    JSON.stringify(writesTo(gl).map((c) => `${c.method} ${c.path}`)),
  )

  /* ── ⑧ 작업 공간 사이의 벽 ─────────────────────────────────────────── */

  console.log('\n⑧ 작업 공간 사이의 벽')

  // 맡긴 사람이 자기 세션에서 명령을 띄운다 — 그 명령은 그 작업 공간의 계정으로 돈다.
  const run = async (command) => {
    const made = await call(tokens.member, 'POST', `/api/sessions/${mine.sessionId}/processes`, { command })
    if (made.status !== 201) return `띄우지 못함 ${made.status} ${made.text?.slice(0, 160)}`
    const row = await until(
      async () => ((await call(tokens.member, 'GET', `/api/sessions/${mine.sessionId}/processes`)).body ?? []).find((p) => p.id === made.body.id),
      (p) => p && p.state !== 'running',
      20_000,
    )
    return String(row?.output ?? '')
  }
  const uid = Number((await run('id -u')).trim())
  check(Number.isInteger(uid) && uid >= 30_000, `작업 공간의 명령은 루트가 아니라 그 작업 공간의 계정으로 돈다 (uid ${uid})`)
  const own = await run(`ls /waggle-workspace/${mine.id}`)
  check(own.includes('NOTES.md') && own.includes('README.md'), '자기 작업 공간은 읽힌다', own)
  const other = await run(`ls /waggle-workspace/${glStart.body?.id}`)
  check(/Permission denied/.test(other) && !other.includes('README.md'), '다른 맡김의 작업 공간은 열리지 않는다', other)
  const env = await run('cat /proc/1/environ')
  check(/Permission denied/.test(env) && !env.includes('waggle_e2e_workspace_key'), '작업 공간 서버의 환경값(열쇠)을 읽지 못한다', env.slice(0, 200))
  const meta = await run('ls /waggle-meta')
  check(/Permission denied/.test(meta), '바뀐 것을 세는 저장소가 있는 자리는 열리지 않는다', meta)
  const direct = await run(`curl -s -X POST http://127.0.0.1:8200/ws/${glStart.body?.id}/changes`)
  check(/열쇠가 맞지 않습니다/.test(direct), '작업 공간 안에서 작업 공간 서버를 직접 불러도 열쇠 없이는 거절된다', direct.slice(0, 200))

  /* ── 쓰기 토큰을 지우면 ────────────────────────────────────────────── */

  const removed = await call(tokens.lead, 'PATCH', `/api/repos/${repo.id}`, { writeToken: null })
  check(removed.status === 200 && removed.body?.canWrite === false, '쓰기 토큰을 지운다 (canWrite: false)', `받은 것: ${removed.status}`)
  const afterRemove = await slot(first.id)
  check(!(afterRemove?.repos ?? []).some((r) => r.id === repo.id), '지운 저장소에는 더 맡길 수 없다', JSON.stringify(afterRemove?.repos))
} finally {
  for (const id of madeRepos) await call(tokens.lead, 'DELETE', `/api/repos/${id}`).catch(() => undefined)
  fakeHost.close()
  rmSync(scratch, { recursive: true, force: true })
}

done('delegation.e2e')
