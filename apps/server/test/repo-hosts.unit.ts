/**
 * 코드 저장소 어댑터(`repo/github.ts` · `repo/gitlab.ts`) — 호스트의 말을 포트의 말로 옮긴다.
 *
 * 지키는 것:
 *  · 두 호스트가 **같은 모양**으로 나온다 — 그 위(`RepoSyncService`)는 어느 호스트인지 모른다
 *  · 웹훅은 **그 연결의 비밀 값**으로만 통과한다. 본문이 한 글자 달라도 · 값이 달라도 거절
 *  · 낯선 모양은 던지지 않고 그 칸을 비운다 — 사건 한 줄 때문에 묶음 전체를 버리지 않는다
 *  · 호스트에는 GET 만 보낸다(A-17 — 포트에 쓰는 길이 없다)
 */
import { strict as assert } from 'node:assert'
import { createHmac } from 'node:crypto'
import { test } from 'node:test'
import { github, githubChange, githubChecks } from '../src/modules/repo/github.ts'
import { gitlab, gitlabChange, gitlabChecks } from '../src/modules/repo/gitlab.ts'
import type { HostHttp } from '../src/modules/repo/host.ts'

/** 주소마다 정해 둔 답을 주는 가짜 호스트. 부른 주소를 적어 둔다. */
function fakeHttp(answers: Record<string, unknown | ((query: Record<string, string | number>) => unknown)>) {
  const calls: Array<{ path: string; query: Record<string, string | number> }> = []
  const http: HostHttp = {
    async get(path, query = {}, opts) {
      calls.push({ path, query })
      if (!(path in answers)) {
        if (opts?.optional) return null
        throw new Error(`시험이 답을 정해 두지 않은 주소: ${path}`)
      }
      const a = answers[path]
      return typeof a === 'function' ? (a as (q: Record<string, string | number>) => unknown)(query) : a
    },
  }
  return { http, calls }
}

/* ── GitHub ──────────────────────────────────────────────── */

const pr = {
  number: 128, title: 'WGL-142 로그인 폼 검증', body: '본문', html_url: 'https://github.com/acme/app/pull/128',
  state: 'open', draft: false, merged_at: null, updated_at: '2026-11-11T09:00:00Z',
  user: { login: 'kim' }, head: { ref: 'feature/wgl-142-login', sha: 'abc123' },
}

test('GitHub PR — 열림 · 초안 · 머지됨 · 닫힘을 가른다', () => {
  assert.deepEqual(githubChange(pr), {
    number: 128, title: 'WGL-142 로그인 폼 검증', body: '본문', url: 'https://github.com/acme/app/pull/128',
    state: 'open', draft: false, author: 'kim', branch: 'feature/wgl-142-login', headSha: 'abc123',
    updatedAt: '2026-11-11T09:00:00.000Z', mergedAt: null,
  })
  assert.equal(githubChange({ ...pr, draft: true })?.draft, true)
  // «닫힘» 이 둘이다 — 머지돼서 닫힌 것과 그냥 닫은 것
  const merged = githubChange({ ...pr, state: 'closed', merged_at: '2026-11-11T10:00:00Z' })
  assert.equal(merged?.state, 'merged')
  assert.equal(merged?.mergedAt, '2026-11-11T10:00:00.000Z')
  assert.equal(githubChange({ ...pr, state: 'closed' })?.state, 'closed')
  // 웹훅은 `merged: true` 로도 말한다
  assert.equal(githubChange({ ...pr, state: 'closed', merged: true })?.state, 'merged')
})

test('GitHub PR — 번호가 없으면 PR 이 아니고, 낯선 칸은 비운다', () => {
  assert.equal(githubChange({ title: '번호 없음' }), null)
  assert.equal(githubChange(null), null)
  const bare = githubChange({ number: 1 })
  assert.equal(bare?.title, '')
  assert.equal(bare?.author, null)
  assert.equal(bare?.headSha, null)
})

test('GitHub 검사 — 하나라도 실패면 실패, 도는 것이 있으면 도는 중, 없으면 «없음»', () => {
  const done = (conclusion: string) => ({ status: 'completed', conclusion })
  assert.equal(githubChecks([done('success'), done('skipped')]), 'success')
  assert.equal(githubChecks([done('success'), done('failure')]), 'failure')
  assert.equal(githubChecks([done('success'), { status: 'in_progress', conclusion: null }]), 'pending')
  assert.equal(githubChecks([done('timed_out')]), 'failure')
  // 검사가 하나도 없는 것은 «통과» 가 아니다
  assert.equal(githubChecks([]), null)
})

test('GitHub 웹훅 — 본문의 HMAC 이 맞을 때만 통과한다', () => {
  const raw = Buffer.from(JSON.stringify({ action: 'opened' }))
  const sign = (secret: string, body: Buffer) => `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`
  assert.equal(github.verify({ 'x-hub-signature-256': sign('s3cret', raw) }, raw, 's3cret'), true)
  // 남의 비밀 값으로 서명한 것
  assert.equal(github.verify({ 'x-hub-signature-256': sign('other', raw) }, raw, 's3cret'), false)
  // 본문이 한 글자 다른 것
  assert.equal(github.verify({ 'x-hub-signature-256': sign('s3cret', raw) }, Buffer.from(`${raw.toString()} `), 's3cret'), false)
  // 서명이 없거나 꼴이 다른 것
  assert.equal(github.verify({}, raw, 's3cret'), false)
  assert.equal(github.verify({ 'x-hub-signature-256': 'sha1=abc' }, raw, 's3cret'), false)
})

test('GitHub 웹훅 — PR · 푸시 · 브랜치 지우기 · 검사 · 모르는 사건', () => {
  const repository = { html_url: 'https://github.com/acme/app' }

  const opened = github.webhook({ 'x-github-event': 'pull_request' }, { action: 'opened', pull_request: pr, repository })
  assert.equal(opened?.changes.length, 1)
  assert.equal(opened?.changes[0]?.number, 128)

  const push = github.webhook({ 'x-github-event': 'push' }, {
    ref: 'refs/heads/feature/wgl-142-login', after: 'abc123', repository,
    compare: 'https://github.com/acme/app/compare/000...abc123',
    commits: [{
      id: 'abc123', message: 'WGL-142 검증 규칙\n\n본문', url: 'https://github.com/acme/app/commit/abc123', timestamp: '2026-11-11T08:00:00Z', author: { name: 'Kim', username: 'kim' },
      added: ['src/new.ts'], modified: ['src/a.ts', 'src/new.ts'], removed: ['src/old.ts'],
    }],
  })
  // 푸시가 바꾼 파일 — 더한 것 · 고친 것 · 지운 것을 겹치지 않게
  assert.deepEqual(push?.pushes, [{
    branch: 'feature/wgl-142-login', sha: 'abc123', url: 'https://github.com/acme/app/compare/000...abc123',
    paths: ['src/new.ts', 'src/a.ts', 'src/old.ts'],
  }])
  assert.deepEqual(push?.branches, [{ name: 'feature/wgl-142-login', sha: 'abc123', url: 'https://github.com/acme/app/tree/feature/wgl-142-login' }])
  assert.deepEqual(push?.commits, [{ sha: 'abc123', message: 'WGL-142 검증 규칙\n\n본문', url: 'https://github.com/acme/app/commit/abc123', author: 'kim', at: '2026-11-11T08:00:00.000Z' }])

  const deleted = github.webhook({ 'x-github-event': 'push' }, { ref: 'refs/heads/old', deleted: true, repository })
  assert.deepEqual(deleted?.deletedBranches, ['old'])
  assert.deepEqual(github.webhook({ 'x-github-event': 'delete' }, { ref: 'old', ref_type: 'branch', repository })?.deletedBranches, ['old'])

  // 태그 푸시는 우리가 보는 것이 아니다
  assert.equal(github.webhook({ 'x-github-event': 'push' }, { ref: 'refs/tags/v1', repository }), null)

  const suite = github.webhook({ 'x-github-event': 'check_suite' }, { check_suite: { head_sha: 'abc123', status: 'completed', conclusion: 'failure' } })
  assert.deepEqual(suite?.checks, [{ sha: 'abc123', state: 'failure' }])

  // 걸자마자 오는 두드림 — 사건은 없지만 받았다
  assert.deepEqual(github.webhook({ 'x-github-event': 'ping' }, { zen: '…' }), { changes: [], branches: [], deletedBranches: [], commits: [], checks: [], pushes: [] })
  assert.equal(github.webhook({ 'x-github-event': 'star' }, {}), null)
})

test('GitHub 끌어오기 — PR · 검사 · 브랜치 · 기본 브랜치의 커밋. `since` 보다 오래된 PR 에서 멈춘다', async () => {
  const { http, calls } = fakeHttp({
    '/repos/acme/app': { full_name: 'acme/app', default_branch: 'main', html_url: 'https://github.com/acme/app' },
    '/repos/acme/app/pulls': [
      pr,
      { ...pr, number: 100, updated_at: '2026-11-01T00:00:00Z' },
      { ...pr, number: 99, updated_at: '2026-10-01T00:00:00Z' },
    ],
    '/repos/acme/app/commits/abc123/check-runs': { check_runs: [{ status: 'completed', conclusion: 'success' }] },
    '/repos/acme/app/branches': [{ name: 'main', commit: { sha: 'm1' } }, { name: 'feature/wgl-142-login', commit: { sha: 'abc123' } }],
    '/repos/acme/app/commits': [{ sha: 'm1', html_url: 'https://github.com/acme/app/commit/m1', author: { login: 'lee' }, commit: { message: 'WGL-7 정리', author: { name: 'Lee', date: '2026-11-11T07:00:00Z' } } }],
  })
  const { batch, defaultBranch, head } = await github.pull(http, 'acme/app', { since: new Date('2026-11-10T00:00:00Z'), defaultBranch: null, head: null })

  assert.equal(defaultBranch, 'main')
  // 기본 브랜치의 지금 머리 — 지난번 머리가 없으면(처음) 견주지 않고 머리만 돌려준다
  assert.equal(head, 'm1')
  assert.deepEqual(batch.pushes, [])
  assert.equal(calls.some((c) => c.path.includes('/compare/')), false)
  assert.deepEqual(batch.changes.map((c) => c.number), [128])
  assert.deepEqual(batch.checks, [{ sha: 'abc123', state: 'success' }])
  assert.deepEqual(batch.branches.map((b) => b.name), ['main', 'feature/wgl-142-login'])
  assert.equal(batch.branches[1]?.url, 'https://github.com/acme/app/tree/feature/wgl-142-login')
  assert.deepEqual(batch.commits, [{ sha: 'm1', message: 'WGL-7 정리', url: 'https://github.com/acme/app/commit/m1', author: 'lee', at: '2026-11-11T07:00:00.000Z' }])
  // 커밋은 기본 브랜치의, `since` 뒤의 것만 묻는다
  const commits = calls.find((c) => c.path === '/repos/acme/app/commits')
  assert.equal(commits?.query.sha, 'main')
  assert.equal(commits?.query.since, '2026-11-10T00:00:00.000Z')
})

test('GitHub 끌어오기 — 검사를 읽을 권한이 없어도(403) 나머지는 온다', async () => {
  const { http } = fakeHttp({
    '/repos/acme/app': { default_branch: 'main', html_url: 'https://github.com/acme/app' },
    '/repos/acme/app/pulls': [pr],
    '/repos/acme/app/branches': [],
    '/repos/acme/app/commits': [],
  })
  const { batch } = await github.pull(http, 'acme/app', { since: null, defaultBranch: null, head: null })
  assert.equal(batch.changes.length, 1)
  assert.deepEqual(batch.checks, [])
})

test('GitHub 끌어오기 — 기본 브랜치의 머리가 지난번과 다르면 그 사이에 바뀐 파일을 묻는다', async () => {
  const routes = {
    '/repos/acme/app': { default_branch: 'main', html_url: 'https://github.com/acme/app' },
    '/repos/acme/app/pulls': [],
    '/repos/acme/app/branches': [{ name: 'main', commit: { sha: 'new' } }],
    '/repos/acme/app/commits': [],
    '/repos/acme/app/compare/old...new': {
      html_url: 'https://github.com/acme/app/compare/old...new',
      files: [{ filename: 'src/a.ts' }, { filename: 'src/renamed.ts', previous_filename: 'src/before.ts' }],
    },
  }
  const moved = await github.pull(fakeHttp(routes).http, 'acme/app', { since: null, defaultBranch: 'main', head: 'old' })
  assert.equal(moved.head, 'new')
  // 이름을 바꾼 파일은 옛 이름도 «바뀐 것» 이다 — 문서는 옛 이름을 적고 있다
  assert.deepEqual(moved.batch.pushes, [{
    branch: 'main', sha: 'new', url: 'https://github.com/acme/app/compare/old...new',
    paths: ['src/a.ts', 'src/renamed.ts', 'src/before.ts'],
  }])

  // 머리가 그대로면 묻지 않는다
  const same = fakeHttp(routes)
  const still = await github.pull(same.http, 'acme/app', { since: null, defaultBranch: 'main', head: 'new' })
  assert.deepEqual(still.batch.pushes, [])
  assert.equal(same.calls.some((c) => c.path.includes('/compare/')), false)

  // 지난번 머리가 사라졌으면(강제 푸시 — 404) 그 차례는 건너뛰고 머리만 새로 준다
  const { '/repos/acme/app/compare/old...new': _gone, ...withoutCompare } = routes
  const forced = await github.pull(fakeHttp(withoutCompare).http, 'acme/app', { since: null, defaultBranch: 'main', head: 'old' })
  assert.equal(forced.head, 'new')
  assert.deepEqual(forced.batch.pushes, [])
})

test('GitHub 인증 머리 — 토큰은 Authorization 에, User-Agent 가 있다', () => {
  const h = github.headers('tok')
  assert.equal(h.authorization, 'Bearer tok')
  assert.ok(h['user-agent'])
})

/* ── GitLab ──────────────────────────────────────────────── */

const mr = {
  iid: 12, title: 'WGL-142 로그인 폼 검증', description: '본문', web_url: 'https://gitlab.사내/acme/app/-/merge_requests/12',
  state: 'opened', draft: false, merged_at: null, updated_at: '2026-11-11T09:00:00Z',
  author: { username: 'kim' }, source_branch: 'feature/wgl-142-login', sha: 'abc123',
}

test('GitLab MR — GitHub PR 과 같은 모양으로 나온다', () => {
  assert.deepEqual(gitlabChange(mr), {
    number: 12, title: 'WGL-142 로그인 폼 검증', body: '본문', url: 'https://gitlab.사내/acme/app/-/merge_requests/12',
    state: 'open', draft: false, author: 'kim', branch: 'feature/wgl-142-login', headSha: 'abc123',
    updatedAt: '2026-11-11T09:00:00.000Z', mergedAt: null,
  })
  assert.equal(gitlabChange({ ...mr, state: 'merged', merged_at: '2026-11-11T10:00:00Z' })?.state, 'merged')
  assert.equal(gitlabChange({ ...mr, state: 'closed' })?.state, 'closed')
  // 머지 처리 중(`locked`)은 아직 열린 것이다
  assert.equal(gitlabChange({ ...mr, state: 'locked' })?.state, 'open')
  // 옛 판은 초안을 `work_in_progress` 로 말한다
  assert.equal(gitlabChange({ ...mr, work_in_progress: true })?.draft, true)
  assert.equal(gitlabChange({ title: 'iid 없음' }), null)
})

test('GitLab 검사 — 파이프라인 상태. 취소·건너뜀은 «없음» 이다', () => {
  assert.equal(gitlabChecks('success'), 'success')
  assert.equal(gitlabChecks('failed'), 'failure')
  assert.equal(gitlabChecks('running'), 'pending')
  assert.equal(gitlabChecks('pending'), 'pending')
  assert.equal(gitlabChecks('canceled'), null)
  assert.equal(gitlabChecks('skipped'), null)
  assert.equal(gitlabChecks(undefined), null)
})

test('GitLab 웹훅 — 머리에 실린 토큰이 비밀 값과 같을 때만 통과한다', () => {
  const raw = Buffer.from('{}')
  assert.equal(gitlab.verify({ 'x-gitlab-token': 's3cret' }, raw, 's3cret'), true)
  assert.equal(gitlab.verify({ 'x-gitlab-token': 's3cre' }, raw, 's3cret'), false)
  assert.equal(gitlab.verify({ 'x-gitlab-token': 'x'.repeat(500) }, raw, 's3cret'), false)
  assert.equal(gitlab.verify({}, raw, 's3cret'), false)
})

test('GitLab 웹훅 — MR · 푸시 · 브랜치 지우기 · 파이프라인 · 모르는 사건', () => {
  const project = { web_url: 'https://gitlab.사내/acme/app' }

  const merged = gitlab.webhook({ 'x-gitlab-event': 'Merge Request Hook' }, {
    user: { username: 'kim' }, project,
    object_attributes: {
      iid: 12, title: 'WGL-142 로그인 폼 검증', description: '', url: 'https://gitlab.사내/acme/app/-/merge_requests/12',
      state: 'merged', action: 'merge', source_branch: 'feature/wgl-142-login', last_commit: { id: 'abc123' },
      // 웹훅의 때는 이 꼴로도 온다
      updated_at: '2026-11-11 10:00:00 UTC',
    },
  })
  assert.equal(merged?.changes[0]?.state, 'merged')
  assert.equal(merged?.changes[0]?.author, 'kim')
  assert.equal(merged?.changes[0]?.headSha, 'abc123')
  assert.equal(merged?.changes[0]?.updatedAt, '2026-11-11T10:00:00.000Z')
  assert.equal(merged?.changes[0]?.mergedAt, '2026-11-11T10:00:00.000Z')

  const push = gitlab.webhook({ 'x-gitlab-event': 'Push Hook' }, {
    ref: 'refs/heads/feature/wgl-142-login', before: '0'.repeat(40), after: 'abc123', project,
    commits: [{ id: 'abc123', message: 'WGL-142 검증 규칙', url: 'https://gitlab.사내/acme/app/-/commit/abc123', timestamp: '2026-11-11T08:00:00+09:00', author: { name: 'Kim' }, added: [], modified: ['src/a.ts'], removed: [] }],
  })
  // 새 브랜치의 첫 푸시는 견줄 앞 커밋이 없다 — 파일은 알지만 비교 주소는 없다
  assert.deepEqual(push?.pushes, [{ branch: 'feature/wgl-142-login', sha: 'abc123', url: null, paths: ['src/a.ts'] }])
  const onMain = gitlab.webhook({ 'x-gitlab-event': 'Push Hook' }, {
    ref: 'refs/heads/main', before: 'aaa111', after: 'bbb222', project,
    commits: [{ id: 'bbb222', message: '정리', added: ['docs/x.md'], modified: [], removed: ['src/old.ts'] }],
  })
  assert.deepEqual(onMain?.pushes, [{
    branch: 'main', sha: 'bbb222', url: 'https://gitlab.사내/acme/app/-/compare/aaa111...bbb222', paths: ['docs/x.md', 'src/old.ts'],
  }])
  assert.deepEqual(push?.branches, [{ name: 'feature/wgl-142-login', sha: 'abc123', url: 'https://gitlab.사내/acme/app/-/tree/feature/wgl-142-login' }])
  assert.equal(push?.commits[0]?.author, 'Kim')
  assert.equal(push?.commits[0]?.at, '2026-11-10T23:00:00.000Z')

  // 지운 브랜치는 `after` 가 0 뿐이다
  const deleted = gitlab.webhook({ 'x-gitlab-event': 'Push Hook' }, { ref: 'refs/heads/old', after: '0'.repeat(40), project })
  assert.deepEqual(deleted?.deletedBranches, ['old'])

  const pipeline = gitlab.webhook({ 'x-gitlab-event': 'Pipeline Hook' }, { object_attributes: { sha: 'abc123', status: 'failed' } })
  assert.deepEqual(pipeline?.checks, [{ sha: 'abc123', state: 'failure' }])

  assert.equal(gitlab.webhook({ 'x-gitlab-event': 'Note Hook' }, {}), null)
  assert.equal(gitlab.webhook({ 'x-gitlab-event': 'Tag Push Hook' }, { ref: 'refs/tags/v1' }), null)
})

test('GitLab 끌어오기 — 프로젝트 경로를 한 마디로 인코딩하고, `since` 를 호스트에 넘긴다', async () => {
  const base = '/api/v4/projects/acme%2Fplatform%2Fapp'
  const { http, calls } = fakeHttp({
    [base]: { path_with_namespace: 'acme/platform/app', default_branch: 'main', web_url: 'https://gitlab.사내/acme/platform/app' },
    [`${base}/merge_requests`]: [mr],
    [`${base}/pipelines`]: [{ status: 'running' }],
    [`${base}/repository/branches`]: [{ name: 'feature/wgl-142-login', commit: { id: 'abc123' }, web_url: 'https://gitlab.사내/acme/platform/app/-/tree/feature/wgl-142-login' }],
    [`${base}/repository/commits`]: [{ id: 'm1', message: 'WGL-7 정리\n', web_url: 'https://gitlab.사내/c/m1', author_name: 'Lee', committed_date: '2026-11-11T07:00:00Z' }],
  })
  const since = new Date('2026-11-10T00:00:00Z')
  const { batch, defaultBranch, head } = await gitlab.pull(http, 'acme/platform/app', { since, defaultBranch: null, head: 'old' })

  assert.equal(defaultBranch, 'main')
  // 기본 브랜치가 목록에 없으면 그 브랜치 하나를 따로 묻는다 — 없으면(404) 머리를 모른다고 답한다
  assert.equal(head, null)
  assert.deepEqual(batch.pushes, [])
  assert.deepEqual(batch.changes.map((c) => c.number), [12])
  assert.deepEqual(batch.checks, [{ sha: 'abc123', state: 'pending' }])
  assert.equal(batch.branches[0]?.name, 'feature/wgl-142-login')
  assert.deepEqual(batch.commits, [{ sha: 'm1', message: 'WGL-7 정리\n', url: 'https://gitlab.사내/c/m1', author: 'Lee', at: '2026-11-11T07:00:00.000Z' }])
  assert.equal(calls.find((c) => c.path === `${base}/merge_requests`)?.query.updated_after, since.toISOString())
  assert.equal(calls.find((c) => c.path === `${base}/repository/commits`)?.query.ref_name, 'main')
})

test('GitLab 끌어오기 — 머리가 바뀌었으면 비교를 묻는다. 옛 경로도 바뀐 것이다', async () => {
  const base = '/api/v4/projects/acme%2Fapp'
  const { http, calls } = fakeHttp({
    [base]: { default_branch: 'main', web_url: 'https://gitlab.사내/acme/app' },
    [`${base}/merge_requests`]: [],
    [`${base}/repository/branches`]: [{ name: 'main', commit: { id: 'new' } }],
    [`${base}/repository/commits`]: [],
    [`${base}/repository/compare`]: { diffs: [{ new_path: 'src/a.ts', old_path: 'src/a.ts' }, { new_path: 'src/b2.ts', old_path: 'src/b.ts' }] },
  })
  const { batch, head } = await gitlab.pull(http, 'acme/app', { since: null, defaultBranch: 'main', head: 'old' })
  assert.equal(head, 'new')
  assert.deepEqual(batch.pushes, [{
    branch: 'main', sha: 'new', url: 'https://gitlab.사내/acme/app/-/compare/old...new', paths: ['src/a.ts', 'src/b2.ts', 'src/b.ts'],
  }])
  assert.deepEqual(calls.find((c) => c.path === `${base}/repository/compare`)?.query, { from: 'old', to: 'new' })
})

test('GitLab 인증 머리 — 토큰은 PRIVATE-TOKEN 에', () => {
  assert.equal(gitlab.headers('tok')['private-token'], 'tok')
})

/* ── 둘이 같다 ───────────────────────────────────────────── */

test('코드 검색 · 파일 읽기 — 두 호스트가 같은 모양으로 준다', async () => {
  const gh = fakeHttp({
    '/search/code': { items: [{ path: 'src/pay/refund.ts', html_url: 'https://github.com/acme/app/blob/main/src/pay/refund.ts', text_matches: [{ fragment: 'function refund(' }, { fragment: 'refund(x)' }] }] },
    '/repos/acme/app/contents/src/pay/refund.ts': { encoding: 'base64', size: 12, content: Buffer.from('export const a = 1\n').toString('base64') },
    '/repos/acme/app/contents/logo.png': { encoding: 'base64', size: 4, content: Buffer.from([0x89, 0x50, 0x00, 0x47]).toString('base64') },
    '/repos/acme/app/contents/big.js': { encoding: 'base64', size: 900_000, content: '' },
  })
  const opts = { baseUrl: 'https://api.github.com', defaultBranch: 'main' }
  assert.deepEqual(await github.search(gh.http, 'acme/app', 'refund', opts), [
    { path: 'src/pay/refund.ts', url: 'https://github.com/acme/app/blob/main/src/pay/refund.ts', fragment: 'function refund(\n…\nrefund(x)' },
  ])
  // 낱말에 저장소를 묶어 묻는다
  assert.equal(gh.calls[0]?.query.q, 'refund repo:acme/app')
  assert.equal(await github.file(gh.http, 'acme/app', 'src/pay/refund.ts', 'main'), 'export const a = 1\n')
  // 글이 아닌 파일 · 너무 큰 파일 · 없는 파일은 «없음» 이다
  assert.equal(await github.file(gh.http, 'acme/app', 'logo.png', 'main'), null)
  assert.equal(await github.file(gh.http, 'acme/app', 'big.js', 'main'), null)
  assert.equal(await github.file(gh.http, 'acme/app', 'nowhere.ts', 'main'), null)
  // 검색이 꺼져 있거나 권한이 없으면(403 · 404) 빈 목록이다 — 턴을 실패시키지 않는다
  assert.deepEqual(await github.search(fakeHttp({}).http, 'acme/app', 'refund', opts), [])

  const base = '/api/v4/projects/acme%2Fapp'
  const gl = fakeHttp({
    [`${base}/search`]: [{ path: 'src/pay/refund.ts', data: 'function refund(', startline: 12, ref: 'main' }],
    [`${base}/repository/files/src%2Fpay%2Frefund.ts`]: { encoding: 'base64', size: 12, content: Buffer.from('export const a = 1\n').toString('base64') },
  })
  assert.deepEqual(await gitlab.search(gl.http, 'acme/app', 'refund', { baseUrl: 'https://gitlab.사내/', defaultBranch: 'main' }), [
    { path: 'src/pay/refund.ts', url: 'https://gitlab.사내/acme/app/-/blob/main/src/pay/refund.ts#L12', fragment: 'function refund(' },
  ])
  assert.deepEqual(gl.calls[0]?.query, { scope: 'blobs', search: 'refund', per_page: 8 })
  assert.equal(await gitlab.file(gl.http, 'acme/app', 'src/pay/refund.ts', 'main'), 'export const a = 1\n')
  assert.equal(await gitlab.file(gl.http, 'acme/app', 'nowhere.ts', 'main'), null)
})

test('변경 내용 — 두 호스트가 같은 모양으로 준다. 조각이 없는 파일은 빈 채로', async () => {
  const gh = fakeHttp({
    '/repos/acme/app/pulls/128/files': [
      { filename: 'src/a.ts', status: 'modified', patch: '@@ -1 +1 @@\n-a\n+b' },
      { filename: 'logo.png', status: 'added' },
    ],
  })
  assert.deepEqual(await github.diff(gh.http, 'acme/app', 128), {
    files: [{ path: 'src/a.ts', status: 'modified', patch: '@@ -1 +1 @@\n-a\n+b' }, { path: 'logo.png', status: 'added', patch: '' }],
    more: false,
  })

  const base = '/api/v4/projects/acme%2Fapp/merge_requests/12'
  const rows = [
    { new_path: 'src/a.ts', old_path: 'src/a.ts', diff: '@@ -1 +1 @@\n-a\n+b' },
    { new_path: 'src/new.ts', old_path: 'src/new.ts', new_file: true, diff: '+x' },
    { new_path: 'src/moved.ts', old_path: 'src/before.ts', renamed_file: true, diff: '' },
    { new_path: 'src/gone.ts', old_path: 'src/gone.ts', deleted_file: true, diff: '-y' },
  ]
  const want = {
    files: [
      { path: 'src/a.ts', status: 'modified', patch: '@@ -1 +1 @@\n-a\n+b' },
      { path: 'src/new.ts', status: 'added', patch: '+x' },
      { path: 'src/moved.ts', status: 'renamed', patch: '' },
      { path: 'src/gone.ts', status: 'removed', patch: '-y' },
    ],
    more: false,
  }
  // 새 판은 `/diffs`
  assert.deepEqual(await gitlab.diff(fakeHttp({ [`${base}/diffs`]: rows }).http, 'acme/app', 12), want)
  // 옛 판은 `/diffs` 가 없다(404) — `/changes` 를 본다
  const old = fakeHttp({ [`${base}/changes`]: { changes: rows } })
  assert.deepEqual(await gitlab.diff(old.http, 'acme/app', 12), want)
  assert.deepEqual(old.calls.map((c) => c.path), [`${base}/diffs`, `${base}/changes`])
})

test('닿는지 확인 — 두 호스트가 같은 답을 준다', async () => {
  const gh = fakeHttp({ '/repos/acme/app': { full_name: 'Acme/App', default_branch: 'main' } })
  assert.deepEqual(await github.probe(gh.http, 'acme/app'), { repo: 'Acme/App', defaultBranch: 'main' })
  const gl = fakeHttp({ '/api/v4/projects/acme%2Fapp': { path_with_namespace: 'acme/app', default_branch: null } })
  assert.deepEqual(await gitlab.probe(gl.http, 'acme/app'), { repo: 'acme/app', defaultBranch: null })
})
