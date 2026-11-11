import { createHmac, timingSafeEqual } from 'node:crypto'
import type { CodeChecks } from '@waggle/contracts'
import type { HostBatch, HostBranch, HostChange, HostCodeHit, HostCommit, HostDiff, HostHttp, PullOptions, RepoHost } from './host.js'

/**
 * GitHub 어댑터 — github.com 과 Enterprise Server(`https://호스트/api/v3`)가 같은 REST 다.
 *
 * 하는 일은 **옮겨 적기**뿐이다: GitHub 의 말(`pull_request` · `merged_at` · `check_runs`)을 포트의 말
 * (`HostChange` · `state: 'merged'` · `checks`)로. 판단(어느 이슈인가 · 옮길 것인가)은 여기 없다.
 *
 * 호스트가 준 것은 전부 `unknown` 으로 받는다 — 모양이 다르면 그 칸을 비우지, 던지지 않는다.
 * 웹훅 한 줄이 낯설다고 사건 전체를 버리면 그 PR 은 다음 주기 동기화까지 안 보인다.
 *
 * ⚠ 런타임 import 는 `node:crypto` 뿐이다 — 단위 시험(`repo-hosts.unit.ts`)이 이 파일을 바로 읽는다.
 *   그래서 아래 작은 읽기 도우미가 `gitlab.ts` 에도 한 벌 있다(둘이 서로를 import 하지 못한다).
 */

/* ── 읽기 도우미 ─────────────────────────────────────────── */

type Bag = Record<string, unknown>
const bag = (v: unknown): Bag => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Bag) : {})
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
const text = (v: unknown): string => (typeof v === 'string' ? v : '')
const textOrNull = (v: unknown): string | null => (typeof v === 'string' && v ? v : null)
/** 호스트가 때를 주지 않았으면 **받은 때**를 적는다 — 줄을 버리는 것보다 낫다. */
const when = (v: unknown): string => {
  const d = typeof v === 'string' ? new Date(v) : null
  return d && !Number.isNaN(d.getTime()) ? d.toISOString() : new Date().toISOString()
}
const header = (headers: Record<string, string | string[] | undefined>, name: string): string => {
  const v = headers[name]
  return Array.isArray(v) ? (v[0] ?? '') : (v ?? '')
}
/** 브랜치 이름을 주소에 — 마디 사이의 `/` 는 남긴다. */
const branchPath = (name: string): string => name.split('/').map(encodeURIComponent).join('/')

const EMPTY = (): HostBatch => ({ changes: [], branches: [], deletedBranches: [], commits: [], checks: [], pushes: [] })
/** 글자 목록만 남긴다 — 겹치는 것 없이. */
const names = (...lists: unknown[]): string[] => [...new Set(lists.flatMap((l) => list(l)).filter((v): v is string => typeof v === 'string' && v.length > 0))]

/* ── 옮겨 적기 ───────────────────────────────────────────── */

/** REST 의 PR 한 줄 · 웹훅의 `pull_request` — 같은 모양이다. 번호가 없으면 PR 이 아니다. */
export function githubChange(raw: unknown): HostChange | null {
  const pr = bag(raw)
  const number = typeof pr.number === 'number' ? pr.number : NaN
  if (!Number.isInteger(number)) return null
  const head = bag(pr.head)
  const mergedAt = textOrNull(pr.merged_at)
  return {
    number,
    title: text(pr.title),
    body: text(pr.body),
    url: text(pr.html_url),
    // «닫힘» 이 둘이다 — 머지돼서 닫힌 것과 그냥 닫은 것. 이슈를 옮기는 것은 앞의 것뿐이다.
    state: mergedAt || pr.merged === true ? 'merged' : pr.state === 'open' ? 'open' : 'closed',
    draft: pr.draft === true,
    author: textOrNull(bag(pr.user).login),
    branch: text(head.ref),
    headSha: textOrNull(head.sha),
    updatedAt: when(pr.updated_at),
    mergedAt: mergedAt ? when(mergedAt) : null,
  }
}

/**
 * 검사 여럿 → 하나. **하나라도 실패면 실패, 하나라도 도는 중이면 도는 중**이다 —
 * 사람이 PR 화면에서 읽는 것과 같은 차례다. 검사가 하나도 없으면 `null`(«통과» 가 아니다).
 */
export function githubChecks(runs: unknown[]): CodeChecks | null {
  let pending = false
  let passed = false
  for (const raw of runs) {
    const run = bag(raw)
    if (run.status !== 'completed') {
      pending = true
      continue
    }
    const c = text(run.conclusion)
    if (c === 'success' || c === 'neutral' || c === 'skipped') passed = true
    else if (c) return 'failure'
  }
  return pending ? 'pending' : passed ? 'success' : null
}

/** 옛 방식의 커밋 상태(`status` 사건) — 검사 실행을 쓰지 않는 CI 가 아직 이걸 보낸다. */
function commitStatus(state: unknown): CodeChecks | null {
  if (state === 'success') return 'success'
  if (state === 'failure' || state === 'error') return 'failure'
  return state === 'pending' ? 'pending' : null
}

function githubCommit(raw: unknown): HostCommit | null {
  const row = bag(raw)
  const sha = text(row.sha)
  if (!sha) return null
  const commit = bag(row.commit)
  const author = bag(commit.author)
  return {
    sha,
    message: text(commit.message),
    url: text(row.html_url),
    // 계정에 묶인 커밋이면 계정 이름, 아니면 커밋에 적힌 이름
    author: textOrNull(bag(row.author).login) ?? textOrNull(author.name),
    at: when(author.date ?? bag(commit.committer).date),
  }
}

/* ── 포트 ────────────────────────────────────────────────── */

/** 처음 맞출 때 보는 PR 쪽수 — 최근 100건. 그 앞의 것은 누가 건드리면 그때 들어온다. */
const FIRST_CHANGE_PAGES = 2
const CHANGE_PAGES = 5
const BRANCH_PAGES = 5
const COMMIT_PAGES = 3
/** 한 차례에 검사 결과를 묻는 PR 수 — 열린 PR 마다 호출 하나다. */
const CHECKED_CHANGES = 20
/** 변경 내용을 볼 때 받는 파일 수 — 그보다 많으면 «일부만 봤다» 고 말한다. */
const DIFF_FILES = 100
/** 검색 한 번에 받는 파일 수. */
const SEARCH_HITS = 8
/** 이보다 큰 파일은 읽지 않는다 — 생성된 파일·묶음 파일이 맥락을 먹는다. */
const FILE_BYTES = 200_000

/** base64 로 온 파일을 글로. 글이 아니면(널 바이트) `null`. */
function decodeFile(content: unknown, encoding: unknown, size: unknown): string | null {
  if (typeof content !== 'string' || encoding !== 'base64') return null
  if (typeof size === 'number' && size > FILE_BYTES) return null
  const buf = Buffer.from(content, 'base64')
  if (buf.length > FILE_BYTES || buf.includes(0)) return null
  return buf.toString('utf8')
}

export const github: RepoHost = {
  headers(token) {
    return {
      authorization: `Bearer ${token}`,
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
      // GitHub 은 User-Agent 없는 요청을 거절한다
      'user-agent': 'waggle',
    }
  },

  async probe(http, repo) {
    const info = bag(await http.get(`/repos/${repo}`))
    return { repo: text(info.full_name) || repo, defaultBranch: textOrNull(info.default_branch) }
  },

  async pull(http: HostHttp, repo: string, opts: PullOptions) {
    const info = bag(await http.get(`/repos/${repo}`))
    const defaultBranch = textOrNull(info.default_branch) ?? opts.defaultBranch
    const web = text(info.html_url)
    const batch = EMPTY()

    // PR — 최근에 바뀐 것부터. `since` 보다 오래된 줄을 만나면 그 뒤는 볼 것이 없다.
    const pages = opts.since ? CHANGE_PAGES : FIRST_CHANGE_PAGES
    paging: for (let page = 1; page <= pages; page += 1) {
      const rows = list(await http.get(`/repos/${repo}/pulls`, {
        state: 'all', sort: 'updated', direction: 'desc', per_page: 50, page,
      }))
      for (const raw of rows) {
        const change = githubChange(raw)
        if (!change) continue
        if (opts.since && new Date(change.updatedAt) < opts.since) break paging
        batch.changes.push(change)
      }
      if (rows.length < 50) break
    }

    // 열린 PR 의 검사 — 토큰에 그 권한이 없으면(403) 검사만 비운다. 동기화를 실패시키지 않는다.
    const open = batch.changes.filter((c) => c.state === 'open' && c.headSha).slice(0, CHECKED_CHANGES)
    for (const change of open) {
      const got = await http.get(`/repos/${repo}/commits/${change.headSha}/check-runs`, { per_page: 100 }, { optional: true })
      if (got === null) continue
      batch.checks.push({ sha: change.headSha!, state: githubChecks(list(bag(got).check_runs)) })
    }

    for (let page = 1; page <= BRANCH_PAGES; page += 1) {
      const rows = list(await http.get(`/repos/${repo}/branches`, { per_page: 100, page }))
      for (const raw of rows) {
        const row = bag(raw)
        const name = text(row.name)
        if (name) batch.branches.push({ name, sha: textOrNull(bag(row.commit).sha), url: web ? `${web}/tree/${branchPath(name)}` : '' })
      }
      if (rows.length < 100) break
    }

    /*
      기본 브랜치의 머리가 지난번과 다르면 **그 사이에 바뀐 파일**을 묻는다 — 팀 문서가 가리키는 파일인지 견줄 재료다.
      지난번 머리가 사라졌으면(강제 푸시) 404 가 온다 — 그 차례는 건너뛰고 머리만 새로 적는다.
    */
    let head = defaultBranch ? batch.branches.find((b) => b.name === defaultBranch)?.sha ?? null : null
    if (defaultBranch && !head) {
      const one = await http.get(`/repos/${repo}/branches/${branchPath(defaultBranch)}`, undefined, { optional: true })
      head = textOrNull(bag(bag(one).commit).sha)
    }
    if (defaultBranch && opts.head && head && opts.head !== head) {
      const diff = await http.get(`/repos/${repo}/compare/${opts.head}...${head}`, undefined, { optional: true })
      if (diff !== null) {
        const files = list(bag(diff).files).map(bag)
        batch.pushes.push({
          branch: defaultBranch, sha: head, url: textOrNull(bag(diff).html_url),
          // 이름을 바꾼 파일은 옛 이름도 «바뀐 것» 이다 — 문서는 옛 이름을 적고 있다
          paths: names(files.map((f) => f.filename), files.map((f) => f.previous_filename)),
        })
      }
    }

    // 커밋 — 기본 브랜치에 들어온 것. 처음에는 최근 한 쪽만(저장소의 역사 전체를 끌어오지 않는다).
    if (defaultBranch) {
      const pagesOfCommits = opts.since ? COMMIT_PAGES : 1
      for (let page = 1; page <= pagesOfCommits; page += 1) {
        const rows = list(await http.get(`/repos/${repo}/commits`, {
          sha: defaultBranch, per_page: 100, page, ...(opts.since ? { since: opts.since.toISOString() } : {}),
        }))
        for (const raw of rows) {
          const commit = githubCommit(raw)
          if (commit) batch.commits.push(commit)
        }
        if (rows.length < 100) break
      }
    }

    return { batch, defaultBranch, head }
  },

  async diff(http, repo, number): Promise<HostDiff> {
    const rows = list(await http.get(`/repos/${repo}/pulls/${number}/files`, { per_page: DIFF_FILES, page: 1 }))
    return {
      files: rows.map(bag).filter((f) => text(f.filename)).map((f) => ({
        path: text(f.filename), status: text(f.status) || 'modified',
        // 이진 파일·아주 큰 파일은 호스트가 조각을 주지 않는다
        patch: text(f.patch),
      })),
      more: rows.length >= DIFF_FILES,
    }
  },

  /**
   * 코드 검색. 맞은 자리의 조각은 따로 달라고 해야 준다(`text-match` 머리). 검색은 기본 브랜치만 본다 —
   * GitHub 이 그렇게 색인한다. 호출 한도가 다른 API 보다 좁다(분당 10회 안팎) — 부르는 쪽이 낱말 수를 줄인다.
   */
  async search(http, repo, term): Promise<HostCodeHit[]> {
    const got = await http.get('/search/code', { q: `${term} repo:${repo}`, per_page: SEARCH_HITS }, {
      optional: true, headers: { accept: 'application/vnd.github.text-match+json' },
    })
    return list(bag(got).items).map(bag).filter((i) => text(i.path)).map((i) => ({
      path: text(i.path),
      url: text(i.html_url),
      fragment: list(i.text_matches).map((m) => text(bag(m).fragment)).filter(Boolean).join('\n…\n'),
    }))
  },

  async file(http, repo, path, ref): Promise<string | null> {
    const got = bag(await http.get(`/repos/${repo}/contents/${branchPath(path)}`, ref ? { ref } : undefined, { optional: true }))
    return decodeFile(got.content, got.encoding, got.size)
  },

  verify(headers, raw, secret) {
    const given = header(headers, 'x-hub-signature-256')
    if (!given.startsWith('sha256=')) return false
    const want = `sha256=${createHmac('sha256', secret).update(raw).digest('hex')}`
    const a = Buffer.from(given)
    const b = Buffer.from(want)
    return a.length === b.length && timingSafeEqual(a, b)
  },

  webhook(headers, body) {
    const event = header(headers, 'x-github-event')
    const payload = bag(body)
    const web = text(bag(payload.repository).html_url)
    const batch = EMPTY()

    // 웹훅을 걸면 GitHub 이 먼저 한 번 두드린다 — 사건은 없지만 «닿았다» 는 사실이 남는다.
    if (event === 'ping') return batch

    if (event === 'pull_request') {
      const change = githubChange(payload.pull_request)
      if (change) batch.changes.push(change)
      return batch
    }

    if (event === 'push') {
      const ref = text(payload.ref)
      if (!ref.startsWith('refs/heads/')) return null
      const name = ref.slice('refs/heads/'.length)
      if (payload.deleted === true) {
        batch.deletedBranches.push(name)
        return batch
      }
      batch.branches.push(branchOf(name, textOrNull(payload.after), web))
      const pushed = list(payload.commits).map(bag)
      batch.pushes.push({
        branch: name, sha: textOrNull(payload.after), url: textOrNull(payload.compare),
        paths: names(...pushed.flatMap((c) => [c.added, c.modified, c.removed])),
      })
      for (const raw of list(payload.commits)) {
        const c = bag(raw)
        const sha = text(c.id)
        if (!sha) continue
        const author = bag(c.author)
        batch.commits.push({
          sha, message: text(c.message), url: text(c.url),
          author: textOrNull(author.username) ?? textOrNull(author.name),
          at: when(c.timestamp),
        })
      }
      return batch
    }

    if (event === 'create' || event === 'delete') {
      if (payload.ref_type !== 'branch') return null
      const name = text(payload.ref)
      if (!name) return null
      if (event === 'delete') batch.deletedBranches.push(name)
      else batch.branches.push(branchOf(name, null, web))
      return batch
    }

    /*
      검사 — 사건 하나는 **검사 묶음 하나**의 결과다(CI 가 둘이면 묶음도 둘). 여기서는 온 것을 그대로
      적고, 전부를 모은 값은 다음 주기 동기화가 다시 적는다(`pull` 의 check-runs). 그 사이 최대 5분은
      «마지막으로 끝난 묶음» 의 결과가 보인다 — 웹훅에서 호스트를 다시 부르지 않으려는 것이다.
    */
    if (event === 'check_suite') {
      const suite = bag(payload.check_suite)
      const sha = text(suite.head_sha)
      if (!sha) return null
      batch.checks.push({ sha, state: githubChecks([{ status: suite.status, conclusion: suite.conclusion }]) })
      return batch
    }
    if (event === 'check_run') {
      const run = bag(payload.check_run)
      const sha = text(run.head_sha)
      if (!sha) return null
      batch.checks.push({ sha, state: githubChecks([run]) })
      return batch
    }
    if (event === 'status') {
      const sha = text(payload.sha)
      if (!sha) return null
      batch.checks.push({ sha, state: commitStatus(payload.state) })
      return batch
    }

    return null
  },
}

function branchOf(name: string, sha: string | null, web: string): HostBranch {
  return { name, sha, url: web ? `${web}/tree/${branchPath(name)}` : '' }
}
