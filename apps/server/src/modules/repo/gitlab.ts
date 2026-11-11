import { createHash, timingSafeEqual } from 'node:crypto'
import type { CodeChecks } from '@waggle/contracts'
import type { HostBatch, HostBranch, HostChange, HostCodeHit, HostCommit, HostDiff, HostHttp, PullOptions, RepoHost } from './host.js'

/**
 * GitLab 어댑터 — gitlab.com 과 사내 설치가 같은 REST(v4)다. 주소는 호스트까지만 받고 `/api/v4` 는 여기서 붙인다.
 *
 * GitHub 과 다른 것만 적는다:
 *  · 변경 요청을 **MR** 이라 부르고 번호는 프로젝트 안의 `iid` 다(화면은 `MR !12`)
 *  · 프로젝트를 주소에 넣을 때 경로 전체를 한 마디로 인코딩한다(`그룹%2F프로젝트`)
 *  · 웹훅은 서명이 아니라 **머리에 실린 토큰**으로 확인한다(`X-Gitlab-Token`)
 *  · 웹훅의 때는 `2026-11-11 10:00:00 UTC` 꼴로도 온다
 *  · 검사는 파이프라인이다
 *
 * ⚠ 런타임 import 는 `node:crypto` 뿐이다 — `github.ts` 머리말과 같은 이유로 읽기 도우미가 한 벌 더 있다.
 */

/* ── 읽기 도우미 ─────────────────────────────────────────── */

type Bag = Record<string, unknown>
const bag = (v: unknown): Bag => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Bag) : {})
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
const text = (v: unknown): string => (typeof v === 'string' ? v : '')
const textOrNull = (v: unknown): string | null => (typeof v === 'string' && v ? v : null)
/** `2026-11-11 10:00:00 UTC` 도 읽는다. 못 읽으면 **받은 때**. */
const when = (v: unknown): string => {
  const raw = typeof v === 'string' ? v.trim() : ''
  const fixed = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} UTC$/.test(raw) ? `${raw.slice(0, 10)}T${raw.slice(11, 19)}Z` : raw
  const d = fixed ? new Date(fixed) : null
  return d && !Number.isNaN(d.getTime()) ? d.toISOString() : new Date().toISOString()
}
const header = (headers: Record<string, string | string[] | undefined>, name: string): string => {
  const v = headers[name]
  return Array.isArray(v) ? (v[0] ?? '') : (v ?? '')
}
const branchPath = (name: string): string => name.split('/').map(encodeURIComponent).join('/')

const EMPTY = (): HostBatch => ({ changes: [], branches: [], deletedBranches: [], commits: [], checks: [], pushes: [] })
const names = (...lists: unknown[]): string[] => [...new Set(lists.flatMap((l) => list(l)).filter((v): v is string => typeof v === 'string' && v.length > 0))]
/** 없는 커밋 — 브랜치를 만들 때의 `before`, 지울 때의 `after`. */
const ZERO = /^0+$/

/* ── 옮겨 적기 ───────────────────────────────────────────── */

/** `opened` · `locked`(머지 처리 중) → 열림. `merged` → 머지됨. 그 밖은 닫힘. */
function changeState(state: unknown): HostChange['state'] {
  if (state === 'merged') return 'merged'
  return state === 'opened' || state === 'locked' ? 'open' : 'closed'
}

/** REST 의 MR 한 줄. */
export function gitlabChange(raw: unknown): HostChange | null {
  const mr = bag(raw)
  const number = typeof mr.iid === 'number' ? mr.iid : NaN
  if (!Number.isInteger(number)) return null
  const state = changeState(mr.state)
  const mergedAt = textOrNull(mr.merged_at)
  return {
    number,
    title: text(mr.title),
    body: text(mr.description),
    url: text(mr.web_url),
    state,
    draft: mr.draft === true || mr.work_in_progress === true,
    author: textOrNull(bag(mr.author).username),
    branch: text(mr.source_branch),
    headSha: textOrNull(mr.sha),
    updatedAt: when(mr.updated_at),
    mergedAt: state === 'merged' ? when(mergedAt ?? mr.updated_at) : null,
  }
}

/** 웹훅의 MR — REST 와 칸 이름이 다르다(`url` · `last_commit.id`, 작성자는 바깥의 `user`). */
function hookChange(payload: Bag): HostChange | null {
  const oa = bag(payload.object_attributes)
  const number = typeof oa.iid === 'number' ? oa.iid : NaN
  if (!Number.isInteger(number)) return null
  const state = changeState(oa.state)
  return {
    number,
    title: text(oa.title),
    body: text(oa.description),
    url: text(oa.url),
    state,
    draft: oa.draft === true || oa.work_in_progress === true,
    author: textOrNull(bag(payload.user).username),
    branch: text(oa.source_branch),
    headSha: textOrNull(bag(oa.last_commit).id),
    updatedAt: when(oa.updated_at),
    mergedAt: state === 'merged' ? when(oa.merged_at ?? oa.updated_at) : null,
  }
}

/** 파이프라인 상태 → 검사. 취소·건너뜀은 «결과 없음» 이다 — 실패로 적지 않는다. */
export function gitlabChecks(status: unknown): CodeChecks | null {
  if (status === 'success') return 'success'
  if (status === 'failed') return 'failure'
  const running = ['created', 'waiting_for_resource', 'preparing', 'pending', 'running', 'scheduled', 'manual']
  return typeof status === 'string' && running.includes(status) ? 'pending' : null
}

function gitlabCommit(raw: unknown): HostCommit | null {
  const row = bag(raw)
  const sha = text(row.id)
  if (!sha) return null
  return {
    sha,
    message: text(row.message) || text(row.title),
    url: text(row.web_url),
    author: textOrNull(row.author_name),
    at: when(row.committed_date ?? row.created_at),
  }
}

/* ── 포트 ────────────────────────────────────────────────── */

const FIRST_CHANGE_PAGES = 2
const CHANGE_PAGES = 5
const BRANCH_PAGES = 5
const COMMIT_PAGES = 3
const CHECKED_CHANGES = 20
const DIFF_FILES = 100
const SEARCH_HITS = 8
const FILE_BYTES = 200_000

/** base64 로 온 파일을 글로. 글이 아니면(널 바이트) · 너무 크면 `null` — `github.ts` 의 것과 한 벌. */
function decodeFile(content: unknown, encoding: unknown, size: unknown): string | null {
  if (typeof content !== 'string' || encoding !== 'base64') return null
  if (typeof size === 'number' && size > FILE_BYTES) return null
  const buf = Buffer.from(content, 'base64')
  if (buf.length > FILE_BYTES || buf.includes(0)) return null
  return buf.toString('utf8')
}

/** 프로젝트를 가리키는 주소 머리 — 경로 전체가 한 마디다. */
const project = (repo: string): string => `/api/v4/projects/${encodeURIComponent(repo)}`

export const gitlab: RepoHost = {
  headers(token) {
    return { 'private-token': token, accept: 'application/json' }
  },

  async probe(http, repo) {
    const info = bag(await http.get(project(repo)))
    return { repo: text(info.path_with_namespace) || repo, defaultBranch: textOrNull(info.default_branch) }
  },

  async pull(http: HostHttp, repo: string, opts: PullOptions) {
    const base = project(repo)
    const info = bag(await http.get(base))
    const defaultBranch = textOrNull(info.default_branch) ?? opts.defaultBranch
    const web = text(info.web_url)
    const batch = EMPTY()

    const pages = opts.since ? CHANGE_PAGES : FIRST_CHANGE_PAGES
    for (let page = 1; page <= pages; page += 1) {
      const rows = list(await http.get(`${base}/merge_requests`, {
        state: 'all', order_by: 'updated_at', sort: 'desc', per_page: 50, page,
        ...(opts.since ? { updated_after: opts.since.toISOString() } : {}),
      }))
      for (const raw of rows) {
        const change = gitlabChange(raw)
        if (change) batch.changes.push(change)
      }
      if (rows.length < 50) break
    }

    // 열린 MR 의 파이프라인 — 그 커밋의 가장 최근 것 하나. CI 를 안 쓰는 프로젝트는 403 · 빈 목록이다.
    const open = batch.changes.filter((c) => c.state === 'open' && c.headSha).slice(0, CHECKED_CHANGES)
    for (const change of open) {
      const got = await http.get(`${base}/pipelines`, { sha: change.headSha!, per_page: 1, order_by: 'id', sort: 'desc' }, { optional: true })
      if (got === null) continue
      const latest = list(got)[0]
      batch.checks.push({ sha: change.headSha!, state: latest ? gitlabChecks(bag(latest).status) : null })
    }

    for (let page = 1; page <= BRANCH_PAGES; page += 1) {
      const rows = list(await http.get(`${base}/repository/branches`, { per_page: 100, page }))
      for (const raw of rows) {
        const row = bag(raw)
        const name = text(row.name)
        if (!name) continue
        batch.branches.push({
          name, sha: textOrNull(bag(row.commit).id),
          url: text(row.web_url) || (web ? `${web}/-/tree/${branchPath(name)}` : ''),
        })
      }
      if (rows.length < 100) break
    }

    // 기본 브랜치의 머리가 지난번과 다르면 그 사이에 바뀐 파일을 묻는다(`github.ts` 의 같은 자리)
    let head = defaultBranch ? batch.branches.find((b) => b.name === defaultBranch)?.sha ?? null : null
    if (defaultBranch && !head) {
      const one = await http.get(`${base}/repository/branches/${encodeURIComponent(defaultBranch)}`, undefined, { optional: true })
      head = textOrNull(bag(bag(one).commit).id)
    }
    if (defaultBranch && opts.head && head && opts.head !== head) {
      const diff = await http.get(`${base}/repository/compare`, { from: opts.head, to: head }, { optional: true })
      if (diff !== null) {
        const files = list(bag(diff).diffs).map(bag)
        batch.pushes.push({
          branch: defaultBranch, sha: head,
          url: textOrNull(bag(diff).web_url) ?? (web ? `${web}/-/compare/${opts.head}...${head}` : null),
          paths: names(files.map((f) => f.new_path), files.map((f) => f.old_path)),
        })
      }
    }

    if (defaultBranch) {
      const pagesOfCommits = opts.since ? COMMIT_PAGES : 1
      for (let page = 1; page <= pagesOfCommits; page += 1) {
        const rows = list(await http.get(`${base}/repository/commits`, {
          ref_name: defaultBranch, per_page: 100, page, ...(opts.since ? { since: opts.since.toISOString() } : {}),
        }))
        for (const raw of rows) {
          const commit = gitlabCommit(raw)
          if (commit) batch.commits.push(commit)
        }
        if (rows.length < 100) break
      }
    }

    return { batch, defaultBranch, head }
  },

  /**
   * MR 의 변경 내용. 새 판은 `/diffs`(쪽 단위), 옛 판은 `/changes`(한 덩어리)로 준다 — 앞의 것이 없으면(404) 뒤의 것을 본다.
   */
  async diff(http, repo, number): Promise<HostDiff> {
    const base = `${project(repo)}/merge_requests/${number}`
    const paged = await http.get(`${base}/diffs`, { per_page: DIFF_FILES, page: 1 }, { optional: true })
    const rows = paged !== null ? list(paged) : list(bag(await http.get(`${base}/changes`)).changes)
    return {
      files: rows.map(bag).filter((f) => text(f.new_path) || text(f.old_path)).map((f) => ({
        path: text(f.new_path) || text(f.old_path),
        status: f.new_file === true ? 'added' : f.deleted_file === true ? 'removed' : f.renamed_file === true ? 'renamed' : 'modified',
        patch: text(f.diff),
      })),
      more: paged !== null && rows.length >= DIFF_FILES,
    }
  },

  /**
   * 코드 검색 — 프로젝트 안의 파일 글(`scope=blobs`). 맞은 자리의 조각(`data`)과 시작 줄이 같이 온다.
   * 주소는 호스트 주소 + 프로젝트 경로로 짓는다(검색 답에는 없다).
   */
  async search(http, repo, term, opts): Promise<HostCodeHit[]> {
    const got = await http.get(`${project(repo)}/search`, { scope: 'blobs', search: term, per_page: SEARCH_HITS }, { optional: true })
    const web = `${opts.baseUrl.replace(/\/+$/, '')}/${repo}`
    return list(got).map(bag).filter((i) => text(i.path)).map((i) => {
      const ref = text(i.ref) || opts.defaultBranch || 'HEAD'
      const line = typeof i.startline === 'number' && i.startline > 0 ? `#L${i.startline}` : ''
      return { path: text(i.path), url: `${web}/-/blob/${branchPath(ref)}/${branchPath(text(i.path))}${line}`, fragment: text(i.data) }
    })
  },

  async file(http, repo, path, ref): Promise<string | null> {
    const got = bag(await http.get(
      `${project(repo)}/repository/files/${encodeURIComponent(path)}`, { ref: ref ?? 'HEAD' }, { optional: true },
    ))
    return decodeFile(got.content, got.encoding, got.size)
  },

  /**
   * GitLab 은 본문에 서명하지 않는다 — 등록할 때 적은 비밀 값을 머리에 그대로 실어 보낸다.
   * 길이가 다른 값끼리는 `timingSafeEqual` 이 던지므로 둘 다 해시한 뒤 견준다(길이도 새지 않는다).
   */
  verify(headers, _raw, secret) {
    const given = header(headers, 'x-gitlab-token')
    if (!given) return false
    const digest = (v: string) => createHash('sha256').update(v).digest()
    return timingSafeEqual(digest(given), digest(secret))
  },

  webhook(headers, body) {
    const event = header(headers, 'x-gitlab-event')
    const payload = bag(body)
    const web = text(bag(payload.project).web_url)
    const batch = EMPTY()

    if (event === 'Merge Request Hook') {
      const change = hookChange(payload)
      if (change) batch.changes.push(change)
      return batch
    }

    if (event === 'Push Hook') {
      const ref = text(payload.ref)
      if (!ref.startsWith('refs/heads/')) return null
      const name = ref.slice('refs/heads/'.length)
      const after = text(payload.after)
      if (!after || ZERO.test(after)) {
        batch.deletedBranches.push(name)
        return batch
      }
      batch.branches.push(branchOf(name, after, web))
      const before = text(payload.before)
      const pushed = list(payload.commits).map(bag)
      batch.pushes.push({
        branch: name, sha: after,
        url: web && before && !ZERO.test(before) ? `${web}/-/compare/${before}...${after}` : null,
        paths: names(...pushed.flatMap((c) => [c.added, c.modified, c.removed])),
      })
      for (const raw of list(payload.commits)) {
        const c = bag(raw)
        const sha = text(c.id)
        if (!sha) continue
        batch.commits.push({
          sha, message: text(c.message) || text(c.title), url: text(c.url),
          author: textOrNull(bag(c.author).name),
          at: when(c.timestamp),
        })
      }
      return batch
    }

    if (event === 'Pipeline Hook') {
      const oa = bag(payload.object_attributes)
      const sha = text(oa.sha)
      if (!sha) return null
      batch.checks.push({ sha, state: gitlabChecks(oa.status) })
      return batch
    }

    return null
  },
}

function branchOf(name: string, sha: string | null, web: string): HostBranch {
  return { name, sha, url: web ? `${web}/-/tree/${branchPath(name)}` : '' }
}
