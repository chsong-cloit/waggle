import type { CommitInput, HostWriteHttp, OpenInput, RepoWriteHost } from './host-write.js'

/**
 * GitLab 에 쓰기 — 가지에 커밋 하나를 올리고 MR 을 연다(T-20). 커밋 API 하나가 파일 여럿을 한 번에 받는다.
 *
 * - 가지를 새로 만들 때는 `start_sha` 로 갈라져 나올 자리를 준다. 이미 있는 가지에는 그대로 얹는다(강제로 덮지 않는다).
 * - GitLab 은 새 파일(`create`)과 있던 파일(`update`)을 가른다 — 틀리면 거절한다.
 *
 * ⚠ 런타임 import 가 없다 — 단위 시험(`repo-write.unit.ts`)이 이 파일을 바로 읽는다.
 */

type Bag = Record<string, unknown>
const bag = (v: unknown): Bag => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Bag) : {})
const text = (v: unknown): string => (typeof v === 'string' ? v : '')
const project = (repo: string): string => `/api/v4/projects/${encodeURIComponent(repo)}`

/** 가지를 올릴 수 있는 가장 낮은 자리 — Developer. */
const DEVELOPER = 30

export const gitlabWrite: RepoWriteHost = {
  async source(http, repo, branch) {
    const info = bag(await http.get(`${project(repo)}/repository/branches/${encodeURIComponent(branch)}`))
    const sha = text(bag(info.commit).id)
    if (!sha) throw new Error('저장소의 답에 브랜치의 머리가 없습니다.')
    return { sha, archivePath: `${project(repo)}/repository/archive.tar.gz?sha=${sha}` }
  },

  async canPush(http, repo) {
    const perms = bag(bag(await http.get(project(repo))).permissions)
    const levels = [bag(perms.project_access).access_level, bag(perms.group_access).access_level]
      .filter((v): v is number => typeof v === 'number')
    // 프로젝트 토큰 · 그룹 토큰은 이 칸이 비어 올 수 있다 — 그때는 모른다고 답한다
    return levels.length > 0 ? Math.max(...levels) >= DEVELOPER : null
  },

  async commit(http: HostWriteHttp, repo: string, input: CommitInput) {
    const made = bag(await http.send('POST', `${project(repo)}/repository/commits`, {
      branch: input.branch,
      ...(input.create ? { start_sha: input.parentSha } : {}),
      commit_message: input.message,
      actions: input.files.map((f) => f.action === 'delete'
        ? { action: 'delete', file_path: f.path }
        : {
            action: f.action,
            file_path: f.path,
            content: f.contentBase64 ?? '',
            encoding: 'base64',
            execute_filemode: f.executable === true,
          }),
    }))
    const sha = text(made.id)
    if (!sha) throw new Error('저장소의 답에 커밋이 없습니다.')
    return { sha }
  },

  async open(http: HostWriteHttp, repo: string, input: OpenInput) {
    const mr = bag(await http.send('POST', `${project(repo)}/merge_requests`, {
      source_branch: input.branch, target_branch: input.base, title: input.title, description: input.body,
    }))
    const number = typeof mr.iid === 'number' ? mr.iid : NaN
    if (!Number.isInteger(number)) throw new Error('저장소의 답에 MR 번호가 없습니다.')
    return { number, url: text(mr.web_url) }
  },
}
