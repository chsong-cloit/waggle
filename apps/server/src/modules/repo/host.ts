import type { CodeChangeState, CodeChecks } from '@waggle/contracts'

/**
 * 코드 저장소 호스트의 **포트** — GitHub 과 GitLab 이 이 한 벌로 보인다(A-17 · T-9).
 *
 * 호스트마다 다른 것(주소 모양 · 인증 머리 · 사건 이름 · «열림» 을 부르는 말)은 어댑터
 * (`github.ts` · `gitlab.ts`)가 여기 모양으로 옮긴다. 그 위(`repo-sync.service.ts`)는 어느 호스트인지 모른다.
 *
 * **읽기만 있다.** 이 포트에 쓰는 길이 없으므로, 호스트에 쓰려면 포트부터 고쳐야 한다 — 그게 의도다.
 *
 * ⚠ 이 파일은 타입뿐이다(런타임 import 없음). 어댑터는 여기서 `import type` 만 한다 — 단위 시험이
 *   노드 타입 지우기로 어댑터 파일을 바로 읽는다.
 */

/** PR(GitHub) · MR(GitLab) 하나. */
export interface HostChange {
  number: number
  title: string
  body: string
  url: string
  state: CodeChangeState
  draft: boolean
  author: string | null
  /** 이 변경이 올라온 브랜치 */
  branch: string
  headSha: string | null
  /** 호스트가 말한 «마지막으로 바뀐 때» */
  updatedAt: string
  mergedAt: string | null
}

export interface HostBranch {
  name: string
  sha: string | null
  url: string
}

export interface HostCommit {
  sha: string
  message: string
  url: string
  author: string | null
  at: string
}

/** 한 번에 들어온 것 — 웹훅 사건 하나도, 주기 동기화 한 차례도 이 모양이다. */
export interface HostBatch {
  changes: HostChange[]
  branches: HostBranch[]
  /** 지워진 브랜치 이름 — 웹훅만 안다(주기 동기화는 «없어진 것» 을 묻지 않는다) */
  deletedBranches: string[]
  commits: HostCommit[]
  /** 커밋 하나의 검사 결과 — 그 커밋을 머리로 둔 PR 에 적힌다 */
  checks: Array<{ sha: string; state: CodeChecks | null }>
}

/**
 * 어댑터가 호스트를 부르는 길. **GET 뿐이다.**
 *
 * 2xx 가 아니면 사유를 담아 던진다(`http.ts`) — 어댑터는 상태 코드를 해석하지 않는다.
 * `optional` 을 주면 403 · 404 는 `null` 로 돌아온다 — 토큰에 그 권한이 없거나 그 기능이 꺼져 있을 때
 * (검사 결과처럼) 동기화 전체를 실패시키지 않으려는 것이다.
 */
export interface HostHttp {
  get(path: string, query?: Record<string, string | number>, opts?: { optional?: boolean }): Promise<unknown>
}

export interface PullOptions {
  /** 이 뒤에 바뀐 것만. 처음이면 `null` — 어댑터가 최근 것 한 쪽씩만 본다 */
  since: Date | null
  defaultBranch: string | null
}

export interface RepoHost {
  /** 인증 머리 — 토큰을 어디에 싣는가는 호스트마다 다르다 */
  headers(token: string): Record<string, string>
  /** 저장소에 닿는가 — 이름과 기본 브랜치 */
  probe(http: HostHttp, repo: string): Promise<{ repo: string; defaultBranch: string | null }>
  /** 주기 동기화 한 차례 — 기본 브랜치도 같이 돌려준다(이름이 바뀌었을 수 있다) */
  pull(http: HostHttp, repo: string, opts: PullOptions): Promise<{ batch: HostBatch; defaultBranch: string | null }>
  /**
   * 웹훅이 **이 연결의 것**인가. GitHub 은 본문의 HMAC, GitLab 은 머리의 토큰이다.
   * `raw` 는 받은 바이트 그대로 — 다시 직렬화한 JSON 으로는 서명이 맞지 않는다.
   */
  verify(headers: Record<string, string | string[] | undefined>, raw: Buffer, secret: string): boolean
  /** 웹훅 사건 하나 → 묶음. 우리가 보지 않는 사건이면 `null` */
  webhook(headers: Record<string, string | string[] | undefined>, body: unknown): HostBatch | null
}
