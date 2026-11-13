/**
 * 코드 저장소 호스트에 **쓰는 포트** — 「AI에게 맡기기」 만 쓴다(T-20).
 *
 * 읽는 포트(`host.ts`)와 **일부러 다른 파일**이다. 읽는 쪽에는 여전히 쓰는 길이 없고, 쓰는 길은 여기 적힌 것이 전부다:
 *
 * - `commit` — 가지 하나에 커밋 하나를 올린다(가지가 없으면 만든다)
 * - `open` — 그 가지로 PR(MR)을 연다
 *
 * **없는 것**: 머지 · 코멘트 · 가지 지우기 · 강제로 덮어쓰기 · 기본 브랜치에 쓰기. 그 가운데 하나가 필요해지면
 * 이 포트부터 고쳐야 한다 — 그게 의도다. 어느 가지에 쓰는지는 부르는 쪽(`delegation.service.ts`)이 지킨다(`waggle/` 머리말).
 *
 * `source` 는 쓰기가 아니지만 여기 있다 — 맡긴 일의 바닥(소스의 보관 파일)을 정하는 일이라 같은 길에서 쓴다. 읽기 토큰으로 부른다.
 *
 * ⚠ 이 파일은 타입뿐이다(런타임 import 없음). 어댑터는 `import type` 만 한다 — 단위 시험이 어댑터 파일을 바로 읽는다.
 */

/** 바뀐 파일 하나. `delete` 면 내용이 없다. */
export interface HostFileChange {
  path: string
  /** `create` 는 새 파일, `update` 는 있던 파일 — GitLab 이 둘을 가른다. GitHub 은 같은 것으로 본다 */
  action: 'create' | 'update' | 'delete'
  contentBase64?: string
  executable?: boolean
}

export interface CommitInput {
  /** 올릴 가지 */
  branch: string
  /** 부모 커밋 — 가지의 지금 머리. 가지를 새로 만들면 기본 브랜치에서 갈라져 나온 자리 */
  parentSha: string
  /** 가지가 아직 없다 — 만들면서 올린다 */
  create: boolean
  message: string
  files: HostFileChange[]
}

export interface OpenInput {
  /** 올린 가지 */
  branch: string
  /** 받을 브랜치(기본 브랜치) */
  base: string
  title: string
  body: string
}

/** 어댑터가 호스트를 부르는 길 — 읽기(`get`)와 쓰기(`send`). 2xx 가 아니면 사유를 담아 던진다. */
export interface HostWriteHttp {
  get(path: string, query?: Record<string, string | number>): Promise<unknown>
  send(method: 'POST' | 'PATCH', path: string, body: unknown): Promise<unknown>
}

export interface RepoWriteHost {
  /** 기본 브랜치의 지금 머리와 그 머리의 보관 파일(tar.gz)을 받을 길. 길은 `baseUrl` 뒤에 붙인다 */
  source(http: HostWriteHttp, repo: string, branch: string): Promise<{ sha: string; archivePath: string }>
  /** 이 토큰으로 가지를 올릴 수 있는가. 호스트가 말해 주지 않으면 `null` */
  canPush(http: HostWriteHttp, repo: string): Promise<boolean | null>
  commit(http: HostWriteHttp, repo: string, input: CommitInput): Promise<{ sha: string }>
  open(http: HostWriteHttp, repo: string, input: OpenInput): Promise<{ number: number; url: string }>
}
