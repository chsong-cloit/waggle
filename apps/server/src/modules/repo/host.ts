import type { CodeChangeState, CodeChecks } from '@waggle/contracts'

/**
 * 코드 저장소 호스트의 **포트** — GitHub 과 GitLab 이 이 한 벌로 보인다(A-17 · T-9).
 *
 * 호스트마다 다른 것(주소 모양 · 인증 머리 · 사건 이름 · «열림» 을 부르는 말)은 어댑터
 * (`github.ts` · `gitlab.ts`)가 여기 모양으로 옮긴다. 그 위(`repo-sync.service.ts`)는 어느 호스트인지 모른다.
 *
 * **읽기만 있다.** 이 포트에 쓰는 길이 없으므로, 호스트에 쓰려면 포트부터 고쳐야 한다 — 그게 의도다.
 * 쓰는 일은 「AI에게 맡기기」 하나뿐이고(T-20), 그 포트는 일부러 다른 파일이다(`host-write.ts`) — 이 포트를 쓰는 코드는 여전히 읽기만 한다.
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
  /**
   * 브랜치에 들어온 변경 — **어느 파일이 바뀌었나.** 기본 브랜치의 것이 팀 문서와 견주어진다(문서 낡음 감지).
   * 웹훅은 푸시 사건의 파일 목록을, 주기 동기화는 지난번 머리와 지금 머리의 비교를 적는다.
   */
  pushes: HostPush[]
}

export interface HostPush {
  branch: string
  /** 그 변경 뒤의 머리 */
  sha: string | null
  /** 그 변경을 볼 주소(비교 화면) */
  url: string | null
  paths: string[]
}

/**
 * 어댑터가 호스트를 부르는 길. **GET 뿐이다.**
 *
 * 2xx 가 아니면 사유를 담아 던진다(`http.ts`) — 어댑터는 상태 코드를 해석하지 않는다.
 * `optional` 을 주면 403 · 404 는 `null` 로 돌아온다 — 토큰에 그 권한이 없거나 그 기능이 꺼져 있을 때
 * (검사 결과처럼) 동기화 전체를 실패시키지 않으려는 것이다.
 */
export interface HostHttp {
  get(
    path: string, query?: Record<string, string | number>,
    /** `headers` — 이 호출에만 얹는 머리(같은 이름이면 덮는다). 검색처럼 다른 답 모양을 달라고 할 때 쓴다 */
    opts?: { optional?: boolean; headers?: Record<string, string> },
  ): Promise<unknown>
}

export interface PullOptions {
  /** 이 뒤에 바뀐 것만. 처음이면 `null` — 어댑터가 최근 것 한 쪽씩만 본다 */
  since: Date | null
  defaultBranch: string | null
  /** 기본 브랜치의 지난번 머리 — 지금 머리와 다르면 그 사이에 바뀐 파일을 묻는다. 처음이면 `null` */
  head: string | null
}

/** PR 하나가 바꾼 파일 — 바뀐 줄(`patch`)은 통합 diff 조각이다. 이진 파일·너무 큰 파일은 비어 있다. */
export interface HostDiffFile {
  path: string
  /** `added` | `modified` | `removed` | `renamed` */
  status: string
  patch: string
}

export interface HostDiff {
  files: HostDiffFile[]
  /** 한 번에 받는 수를 넘어 뒤가 더 있다 — 보는 쪽이 «일부만 봤다» 고 말한다 */
  more: boolean
}

/** 코드 검색에서 맞은 파일 하나 — 기본 브랜치의 것이다. */
export interface HostCodeHit {
  path: string
  /** 호스트에서 그 파일을 여는 주소 */
  url: string
  /** 호스트가 준 맞은 자리의 조각 — 없으면 빈 글 */
  fragment: string
}

export interface RepoHost {
  /** 인증 머리 — 토큰을 어디에 싣는가는 호스트마다 다르다 */
  headers(token: string): Record<string, string>
  /** 저장소에 닿는가 — 이름과 기본 브랜치 */
  probe(http: HostHttp, repo: string): Promise<{ repo: string; defaultBranch: string | null }>
  /** 주기 동기화 한 차례 — 기본 브랜치(이름이 바뀌었을 수 있다)와 그 지금 머리도 같이 돌려준다 */
  pull(http: HostHttp, repo: string, opts: PullOptions): Promise<{ batch: HostBatch; defaultBranch: string | null; head: string | null }>
  /**
   * 웹훅이 **이 연결의 것**인가. GitHub 은 본문의 HMAC, GitLab 은 머리의 토큰이다.
   * `raw` 는 받은 바이트 그대로 — 다시 직렬화한 JSON 으로는 서명이 맞지 않는다.
   */
  verify(headers: Record<string, string | string[] | undefined>, raw: Buffer, secret: string): boolean
  /** PR 하나의 변경 내용 — 팀 문서에 비춰 볼 재료(코드 리뷰). 사람이 누를 때만 부른다 */
  diff(http: HostHttp, repo: string, number: number): Promise<HostDiff>
  /**
   * 낱말 하나로 저장소의 코드를 찾는다(기본 브랜치) — «코드에 묻기» 의 재료. 호스트의 검색이 꺼져 있거나
   * 토큰에 권한이 없으면 빈 목록이다(문서 세션의 턴을 실패시키지 않는다).
   */
  search(http: HostHttp, repo: string, term: string, opts: { baseUrl: string; defaultBranch: string | null }): Promise<HostCodeHit[]>
  /** 파일 하나의 글. 글이 아니거나(이진) 너무 크면 `null` */
  file(http: HostHttp, repo: string, path: string, ref: string | null): Promise<string | null>
  /** 웹훅 사건 하나 → 묶음. 우리가 보지 않는 사건이면 `null` */
  webhook(headers: Record<string, string | string[] | undefined>, body: unknown): HostBatch | null
}
