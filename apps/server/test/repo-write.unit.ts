/**
 * 코드 저장소에 쓰는 어댑터(`repo/github-write.ts` · `repo/gitlab-write.ts`)와 쓰는 길(`repo/http.ts`) — T-20.
 *
 * 지키는 것:
 * - 쓰는 호출은 **가지에 커밋 · PR 열기**뿐이다. 가지 머리는 앞으로만 옮긴다(`force: false`).
 * - 가지를 새로 만들 때만 갈라져 나올 자리를 준다.
 * - 거절은 무엇을 고쳐야 하는지 말한다 — 그 문장이 이슈의 맡김 줄에 그대로 뜬다.
 */
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { githubWrite } from '../src/modules/repo/github-write.ts'
import { gitlabWrite } from '../src/modules/repo/gitlab-write.ts'
import { hostWriteHttp, RepoHostError, writeRefusal, type RawGet, type RawSend } from '../src/modules/repo/http.ts'
import type { HostWriteHttp } from '../src/modules/repo/host-write.ts'

type Call = { method: string; path: string; body?: any }

/** 부른 것을 적어 두고, 길마다 정해 둔 답을 주는 가짜 호스트. */
function fakeHttp(reply: (call: Call) => unknown): { http: HostWriteHttp; calls: Call[] } {
  const calls: Call[] = []
  return {
    calls,
    http: {
      async get(path) {
        const call = { method: 'GET', path }
        calls.push(call)
        return reply(call)
      },
      async send(method, path, body) {
        const call = { method, path, body }
        calls.push(call)
        return reply(call)
      },
    },
  }
}

const FILES = [
  { path: 'src/a.ts', action: 'create' as const, contentBase64: 'YQ==' },
  { path: 'bin/run.sh', action: 'update' as const, contentBase64: 'Yg==', executable: true },
  { path: 'old.ts', action: 'delete' as const },
]

test('GitHub — 소스: 브랜치의 머리와 그 머리의 보관 파일', async () => {
  const { http, calls } = fakeHttp(() => ({ commit: { sha: 'abc123' } }))
  assert.deepEqual(await githubWrite.source(http, 'acme/app', 'release/1.0'), { sha: 'abc123', archivePath: '/repos/acme/app/tarball/abc123' })
  assert.equal(calls[0]?.path, '/repos/acme/app/branches/release/1.0')
})

test('GitHub — 새 가지에 올린다: blob → tree → commit → 가지를 만든다', async () => {
  let blob = 0
  const { http, calls } = fakeHttp((c) => {
    if (c.path.endsWith('/git/commits/base1')) return { tree: { sha: 'tree0' } }
    if (c.path.endsWith('/git/blobs')) return { sha: `blob${++blob}` }
    if (c.path.endsWith('/git/trees')) return { sha: 'tree1' }
    if (c.path.endsWith('/git/commits')) return { sha: 'commit1' }
    return {}
  })
  const out = await githubWrite.commit(http, 'acme/app', {
    branch: 'waggle/WGL-1-abc', parentSha: 'base1', create: true, message: 'WGL-1 제목', files: FILES,
  })
  assert.equal(out.sha, 'commit1')

  // 지운 파일은 blob 을 올리지 않는다
  assert.equal(calls.filter((c) => c.path.endsWith('/git/blobs')).length, 2)
  const tree = calls.find((c) => c.path.endsWith('/git/trees'))!.body
  assert.equal(tree.base_tree, 'tree0')
  assert.deepEqual(tree.tree, [
    { path: 'src/a.ts', mode: '100644', type: 'blob', sha: 'blob1' },
    { path: 'bin/run.sh', mode: '100755', type: 'blob', sha: 'blob2' },
    { path: 'old.ts', mode: '100644', type: 'blob', sha: null },
  ])
  assert.deepEqual(calls.find((c) => c.path.endsWith('/git/commits') && c.method === 'POST')!.body, {
    message: 'WGL-1 제목', tree: 'tree1', parents: ['base1'],
  })
  const last = calls.at(-1)!
  assert.equal(last.method, 'POST')
  assert.equal(last.path, '/repos/acme/app/git/refs')
  assert.deepEqual(last.body, { ref: 'refs/heads/waggle/WGL-1-abc', sha: 'commit1' })
})

test('GitHub — 있는 가지에는 머리를 앞으로만 옮긴다', async () => {
  const { http, calls } = fakeHttp((c) => {
    if (c.method === 'GET') return { tree: { sha: 'tree0' } }
    return { sha: 'x1' }
  })
  await githubWrite.commit(http, 'acme/app', {
    branch: 'waggle/WGL-1-abc', parentSha: 'head1', create: false, message: 'm', files: [FILES[0]!],
  })
  const last = calls.at(-1)!
  assert.equal(last.method, 'PATCH')
  assert.equal(last.path, '/repos/acme/app/git/refs/heads/waggle/WGL-1-abc')
  assert.deepEqual(last.body, { sha: 'x1', force: false })
})

test('GitHub — 쓰는 호출은 정해진 길뿐이다(머지 · 코멘트 · 지우기가 없다)', async () => {
  const { http, calls } = fakeHttp((c) => (c.method === 'GET' ? { tree: { sha: 't' } } : { sha: 's', number: 7, html_url: 'u' }))
  await githubWrite.commit(http, 'acme/app', { branch: 'waggle/x', parentSha: 'p', create: true, message: 'm', files: FILES })
  await githubWrite.open(http, 'acme/app', { branch: 'waggle/x', base: 'main', title: 't', body: 'b' })
  const writes = calls.filter((c) => c.method !== 'GET').map((c) => `${c.method} ${c.path.replace('/repos/acme/app', '')}`)
  for (const w of writes) assert.match(w, /^POST \/(git\/(blobs|trees|commits|refs)|pulls)$/)
})

test('GitHub — PR 을 연다', async () => {
  const { http, calls } = fakeHttp(() => ({ number: 128, html_url: 'https://github.com/acme/app/pull/128' }))
  const pr = await githubWrite.open(http, 'acme/app', { branch: 'waggle/WGL-1-abc', base: 'main', title: 'WGL-1 제목', body: '본문' })
  assert.deepEqual(pr, { number: 128, url: 'https://github.com/acme/app/pull/128' })
  assert.deepEqual(calls[0], {
    method: 'POST', path: '/repos/acme/app/pulls',
    body: { title: 'WGL-1 제목', head: 'waggle/WGL-1-abc', base: 'main', body: '본문' },
  })
})

test('GitHub — 가지를 올릴 수 있는가: 호스트가 말한 대로, 말이 없으면 모른다', async () => {
  assert.equal(await githubWrite.canPush(fakeHttp(() => ({ permissions: { push: true } })).http, 'a/b'), true)
  assert.equal(await githubWrite.canPush(fakeHttp(() => ({ permissions: { push: false } })).http, 'a/b'), false)
  assert.equal(await githubWrite.canPush(fakeHttp(() => ({})).http, 'a/b'), null)
})

test('GitLab — 소스: 브랜치의 머리와 그 머리의 보관 파일', async () => {
  const { http, calls } = fakeHttp(() => ({ commit: { id: 'abc123' } }))
  assert.deepEqual(await gitlabWrite.source(http, 'group/sub/app', 'main'), {
    sha: 'abc123', archivePath: '/api/v4/projects/group%2Fsub%2Fapp/repository/archive.tar.gz?sha=abc123',
  })
  assert.equal(calls[0]?.path, '/api/v4/projects/group%2Fsub%2Fapp/repository/branches/main')
})

test('GitLab — 커밋 하나에 파일 여럿. 새 가지에만 갈라져 나올 자리를 준다', async () => {
  const { http, calls } = fakeHttp(() => ({ id: 'commit1' }))
  const out = await gitlabWrite.commit(http, 'group/app', {
    branch: 'waggle/WGL-1-abc', parentSha: 'base1', create: true, message: 'WGL-1 제목', files: FILES,
  })
  assert.equal(out.sha, 'commit1')
  assert.equal(calls.length, 1)
  assert.equal(calls[0]!.path, '/api/v4/projects/group%2Fapp/repository/commits')
  assert.deepEqual(calls[0]!.body, {
    branch: 'waggle/WGL-1-abc',
    start_sha: 'base1',
    commit_message: 'WGL-1 제목',
    actions: [
      { action: 'create', file_path: 'src/a.ts', content: 'YQ==', encoding: 'base64', execute_filemode: false },
      { action: 'update', file_path: 'bin/run.sh', content: 'Yg==', encoding: 'base64', execute_filemode: true },
      { action: 'delete', file_path: 'old.ts' },
    ],
  })

  const again = fakeHttp(() => ({ id: 'commit2' }))
  await gitlabWrite.commit(again.http, 'group/app', { branch: 'waggle/WGL-1-abc', parentSha: 'commit1', create: false, message: 'm', files: [FILES[0]!] })
  assert.equal('start_sha' in again.calls[0]!.body, false)
  assert.equal('force' in again.calls[0]!.body, false)
})

test('GitLab — MR 을 연다', async () => {
  const { http, calls } = fakeHttp(() => ({ iid: 12, web_url: 'https://gitlab.com/group/app/-/merge_requests/12' }))
  const mr = await gitlabWrite.open(http, 'group/app', { branch: 'waggle/WGL-1-abc', base: 'main', title: 'WGL-1 제목', body: '본문' })
  assert.deepEqual(mr, { number: 12, url: 'https://gitlab.com/group/app/-/merge_requests/12' })
  assert.deepEqual(calls[0]!.body, { source_branch: 'waggle/WGL-1-abc', target_branch: 'main', title: 'WGL-1 제목', description: '본문' })
})

test('GitLab — 가지를 올릴 수 있는가: Developer 부터', async () => {
  const at = (level: number | null) => fakeHttp(() => ({ permissions: { project_access: level === null ? null : { access_level: level } } })).http
  assert.equal(await gitlabWrite.canPush(at(30), 'g/a'), true)
  assert.equal(await gitlabWrite.canPush(at(20), 'g/a'), false)
  assert.equal(await gitlabWrite.canPush(at(null), 'g/a'), null)
  const group = fakeHttp(() => ({ permissions: { project_access: { access_level: 10 }, group_access: { access_level: 40 } } })).http
  assert.equal(await gitlabWrite.canPush(group, 'g/a'), true)
})

test('호스트의 답에 필요한 것이 없으면 던진다 — 빈 값으로 다음 호출을 하지 않는다', async () => {
  await assert.rejects(githubWrite.source(fakeHttp(() => ({})).http, 'a/b', 'main'), /브랜치의 머리/)
  await assert.rejects(githubWrite.open(fakeHttp(() => ({})).http, 'a/b', { branch: 'waggle/x', base: 'main', title: 't', body: 'b' }), /PR 번호/)
  await assert.rejects(gitlabWrite.commit(fakeHttp(() => ({})).http, 'a/b', { branch: 'waggle/x', parentSha: 'p', create: true, message: 'm', files: [] }), /커밋/)
})

test('쓰기를 거절한 사유 — 무엇을 고칠지 말하고, 호스트가 한 말을 붙인다', () => {
  assert.match(writeRefusal(401, {}, ''), /쓰기 토큰을 받아 주지 않았습니다\(401\)/)
  assert.match(writeRefusal(403, {}, ''), /쓰기를 거절했습니다\(403\).*브랜치를 올리고 PR 을 열 권한/)
  assert.match(writeRefusal(404, {}, ''), /쓰기 토큰의 범위/)
  assert.match(writeRefusal(403, { 'x-ratelimit-remaining': '0' }, ''), /호출 한도/)
  assert.equal(writeRefusal(422, {}, '{"message":"Reference already exists"}'), '저장소가 받지 않았습니다(422): Reference already exists')
  assert.equal(writeRefusal(400, {}, '{"error":"branch is invalid"}'), '저장소가 받지 않았습니다(400): branch is invalid')
  assert.equal(writeRefusal(500, {}, '<html>'), '저장소가 받지 않았습니다(500).')
})

test('쓰는 길 — 같은 주소 머리와 인증 머리로 읽고 쓴다', async () => {
  const seen: Array<{ method: string; url: string; headers: Record<string, string>; body?: string }> = []
  const get: RawGet = async (url, headers) => {
    seen.push({ method: 'GET', url, headers })
    return { status: 200, headers: {}, body: '{"ok":1}' }
  }
  const send: RawSend = async (method, url, headers, body) => {
    seen.push({ method, url, headers, body })
    return { status: 201, headers: {}, body: '{"sha":"s"}' }
  }
  const http = hostWriteHttp('https://ghe.사내/api/v3/', { authorization: 'Bearer w' }, 5_000, get, send)
  assert.deepEqual(await http.get('/repos/a/b', { x: 1 }), { ok: 1 })
  assert.deepEqual(await http.send('POST', '/repos/a/b/git/blobs', { content: 'YQ==' }), { sha: 's' })
  assert.equal(seen[0]!.url, 'https://ghe.사내/api/v3/repos/a/b?x=1')
  assert.equal(seen[1]!.url, 'https://ghe.사내/api/v3/repos/a/b/git/blobs')
  assert.equal(seen[1]!.body, '{"content":"YQ=="}')
  assert.equal(seen[1]!.headers.authorization, 'Bearer w')
})

test('쓰는 길 — 2xx 가 아니면 사유로 던진다', async () => {
  const get: RawGet = async () => ({ status: 200, headers: {}, body: '{}' })
  const send: RawSend = async () => ({ status: 403, headers: {}, body: '{"message":"Resource not accessible"}' })
  const http = hostWriteHttp('https://api.github.com', {}, 5_000, get, send)
  await assert.rejects(http.send('POST', '/x', {}), (e: unknown) => e instanceof RepoHostError && e.status === 403 && /쓰기를 거절/.test(e.message))
})
