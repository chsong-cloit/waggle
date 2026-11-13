import { z } from 'zod'
import { IsoDateTime, Ulid } from './common.js'
import { RepoProvider } from './repo.js'

/**
 * 이슈를 AI에게 맡기기 — 화면 `issue` 의 「AI에게 맡기기」 (R-148 · T-20).
 *
 * 사람이 이슈에서 누르면 그 사람의 코딩 세션이 **서버 작업 공간**에서 돈다(사람의 앱이 켜져 있지 않아도 된다).
 * 끝까지 간 턴의 바뀐 것은 `waggle/` 로 시작하는 가지에 올라가고, 처음이면 PR(MR)이 열린다.
 *
 * 세션은 맡긴 사람의 것이다(A-10) — 여기 모양은 «누가 맡겼고 어디까지 왔나» 만 말한다. 세션의 내용은 없다.
 */

/**
 * - `preparing` — 소스를 받아 작업 공간을 세우는 중
 * - `working` — 턴이 도는 중
 * - `published` — 가지에 올렸고 PR 이 열려 있다
 * - `empty` — 턴은 끝났는데 바뀐 파일이 없다
 * - `failed` — 준비 · 턴 · 올리기 가운데 하나가 실패했다(`note` 가 사유)
 * - `stopped` — 사람이 그만뒀다. 올라간 가지와 PR 은 그대로다
 */
export const DelegationState = z.enum(['preparing', 'working', 'published', 'empty', 'failed', 'stopped'])
export type DelegationState = z.infer<typeof DelegationState>

/** 아직 끝나지 않은 맡김 — 한 이슈에 하나만 선다. */
export const DELEGATION_LIVE: readonly DelegationState[] = ['preparing', 'working']

/** 프로젝트 하나에서 함께 도는 맡김의 수. */
export const MAX_LIVE_DELEGATIONS = 3

/** 맡김이 올리는 가지의 머리말 — 호스트에 쓰는 길은 이 머리말이 붙은 가지에만 쓴다. */
export const DELEGATION_BRANCH_PREFIX = 'waggle/'

/** 서버 작업 공간의 경로 머리말 — 코딩 세션의 작업 폴더가 이것으로 시작하면 앱이 아니라 작업 공간으로 간다. 사람은 이 경로를 승인할 수 없다. */
export const SERVER_WORKSPACE_PREFIX = '/waggle-workspace/'

export const DelegationInput = z.object({ connectionId: Ulid }).strict()
export type DelegationInput = z.infer<typeof DelegationInput>

/** 맡길 수 있는 저장소 한 줄 — 쓰기 토큰이 들어 있는 연결만 온다. */
export const DelegationRepo = z.object({ id: Ulid, provider: RepoProvider, repo: z.string() }).strict()
export type DelegationRepo = z.infer<typeof DelegationRepo>

export const DelegationView = z
  .object({
    id: Ulid,
    state: DelegationState,
    provider: RepoProvider,
    repo: z.string(),
    branch: z.string(),
    /** 열린 PR(MR). 아직 없으면 `null` */
    change: z.object({ number: z.number().int(), url: z.string() }).strict().nullable(),
    /** 실패한 사유 · 올리지 못한 파일. 없으면 `null` */
    note: z.string().nullable(),
    by: z.object({ id: Ulid, name: z.string() }).strict(),
    /** 맡긴 사람에게만 온다 — 그 사람만 세션을 연다 */
    sessionId: Ulid.nullable(),
    startedAt: IsoDateTime,
    updatedAt: IsoDateTime,
  })
  .strict()
export type DelegationView = z.infer<typeof DelegationView>

/**
 * 이슈 한 장의 「AI에게 맡기기」 자리.
 *
 * - `enabled` — 서버에 작업 공간이 켜져 있는가. 꺼져 있으면 화면에 이 자리가 없다.
 * - `repos` — 맡길 수 있는 저장소. 비어 있으면 단추 대신 안내가 뜬다.
 * - `blocked` — 지금 맡길 수 없는 사유(끝난 이슈 · 프로젝트의 상한). 없으면 `null`.
 * - `canStop` — 보는 사람이 그만둘 수 있는가(맡긴 사람 · 팀장 · 관리자).
 */
export const IssueDelegation = z
  .object({
    enabled: z.boolean(),
    repos: z.array(DelegationRepo),
    current: DelegationView.nullable(),
    blocked: z.string().nullable(),
    canStop: z.boolean(),
  })
  .strict()
export type IssueDelegation = z.infer<typeof IssueDelegation>
