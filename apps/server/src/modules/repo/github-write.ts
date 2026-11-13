import type { CommitInput, HostWriteHttp, OpenInput, RepoWriteHost } from './host-write.js'

/**
 * GitHub 에 쓰기 — 가지에 커밋 하나를 올리고 PR 을 연다(T-20). git 을 쓰지 않고 REST(Git Data API)로 한다:
 * 파일마다 blob → tree → commit → 가지 머리. 그래서 토큰이 작업 공간에 들어갈 일이 없다.
 *
 * - 가지 머리는 **앞으로만** 옮긴다(`force: false`) — 그사이 누가 그 가지에 올렸으면 호스트가 거절한다.
 * - 지운 파일은 tree 에 `sha: null` 로 적는다.
 *
 * ⚠ 런타임 import 가 없다 — 단위 시험(`repo-write.unit.ts`)이 이 파일을 바로 읽는다.
 */

type Bag = Record<string, unknown>
const bag = (v: unknown): Bag => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Bag) : {})
const text = (v: unknown): string => (typeof v === 'string' ? v : '')
/** 브랜치 이름을 주소에 — 마디 사이의 `/` 는 남긴다. */
const branchPath = (name: string): string => name.split('/').map(encodeURIComponent).join('/')

function need(value: string, what: string): string {
  if (!value) throw new Error(`저장소의 답에 ${what}가 없습니다.`)
  return value
}

export const githubWrite: RepoWriteHost = {
  async source(http, repo, branch) {
    const info = bag(await http.get(`/repos/${repo}/branches/${branchPath(branch)}`))
    const sha = need(text(bag(info.commit).sha), '브랜치의 머리')
    return { sha, archivePath: `/repos/${repo}/tarball/${sha}` }
  },

  async canPush(http, repo) {
    const perms = bag(bag(await http.get(`/repos/${repo}`)).permissions)
    return typeof perms.push === 'boolean' ? perms.push : null
  },

  async commit(http: HostWriteHttp, repo: string, input: CommitInput) {
    const base = `/repos/${repo}/git`
    const parent = bag(await http.get(`${base}/commits/${input.parentSha}`))
    const baseTree = need(text(bag(parent.tree).sha), '부모 커밋의 tree')

    const tree: Bag[] = []
    for (const f of input.files) {
      const mode = f.executable ? '100755' : '100644'
      if (f.action === 'delete') {
        tree.push({ path: f.path, mode: '100644', type: 'blob', sha: null })
        continue
      }
      const blob = bag(await http.send('POST', `${base}/blobs`, { content: f.contentBase64 ?? '', encoding: 'base64' }))
      tree.push({ path: f.path, mode, type: 'blob', sha: need(text(blob.sha), 'blob') })
    }
    const made = bag(await http.send('POST', `${base}/trees`, { base_tree: baseTree, tree }))
    const commit = bag(await http.send('POST', `${base}/commits`, {
      message: input.message, tree: need(text(made.sha), 'tree'), parents: [input.parentSha],
    }))
    const sha = need(text(commit.sha), '커밋')

    if (input.create) await http.send('POST', `${base}/refs`, { ref: `refs/heads/${input.branch}`, sha })
    else await http.send('PATCH', `${base}/refs/heads/${branchPath(input.branch)}`, { sha, force: false })
    return { sha }
  },

  async open(http: HostWriteHttp, repo: string, input: OpenInput) {
    const pr = bag(await http.send('POST', `/repos/${repo}/pulls`, {
      title: input.title, head: input.branch, base: input.base, body: input.body,
    }))
    const number = typeof pr.number === 'number' ? pr.number : NaN
    if (!Number.isInteger(number)) throw new Error('저장소의 답에 PR 번호가 없습니다.')
    return { number, url: text(pr.html_url) }
  },
}
