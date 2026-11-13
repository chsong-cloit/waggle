import { z } from 'zod'

/**
 * 코드 저장소 연결 (F-16 · R-134 ~ R-137).
 *
 * 저장소의 브랜치·커밋·PR 이 **이슈 키로** 이슈에 붙고, PR 이 열리고 머지되면 이슈가 따라 움직인다.
 * 여기까지는 **읽기만** 한다(A-17). 쓰는 일은 하나뿐이다 — 「AI에게 맡기기」(T-20, `delegation.ts`)가 쓰기 토큰으로
 * `waggle/` 가지에 커밋을 올리고 PR 을 연다. 그 토큰은 읽기 토큰과 따로 받는다.
 *
 * 호스트는 둘이다. 화면과 서버는 호스트를 가리지 않고 아래 한 벌을 쓴다 — 호스트마다 다른 것은
 * 서버의 어댑터(`modules/repo/github.ts` · `gitlab.ts`)가 이 모양으로 옮긴다.
 */

export const RepoProvider = z.enum(['github', 'gitlab'])
export type RepoProvider = z.infer<typeof RepoProvider>

/** 주소를 비우면 쓰는 값 — 호스트의 공개 서비스. 사내 설치는 사람이 적는다. */
export const REPO_DEFAULT_BASE_URL: Record<RepoProvider, string> = {
  github: 'https://api.github.com',
  gitlab: 'https://gitlab.com',
}

/**
 * 저장소 이름 — `조직/저장소`. GitLab 은 하위 그룹이 있어 마디가 셋 이상일 수 있다(`그룹/하위/프로젝트`).
 * 주소에 그대로 들어가므로 마디에 쓸 수 있는 글자를 좁힌다 — `..` 이나 `?` 로 다른 길을 가리키지 못하게.
 */
export const RepoName = z
  .string()
  .trim()
  .min(3)
  .max(200)
  .regex(/^[A-Za-z0-9_.-]+(\/[A-Za-z0-9_.-]+)+$/, `저장소는 '조직/저장소' 모양으로 적습니다.`)
  .refine((v) => !v.split('/').some((part) => /^\.+$/.test(part)), `저장소는 '조직/저장소' 모양으로 적습니다.`)

/**
 * **PR 사건이 이슈를 어디로 옮기나** (R-136).
 *
 * - `auto` — 범주로 고른다. 열리면 «진행 중» 범주, 머지되면 «완료» 범주의 상태 가운데 전이 규칙이 허락하는 첫 것.
 *   상태 이름은 프로젝트가 정한다(A-13) — 그래서 기본값이 이름이 아니라 범주다.
 * - `off` — 옮기지 않는다. 붙기만 한다.
 * - `status` — 팀장이 고른 상태 하나로.
 */
export const RepoMove = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('auto') }).strict(),
  z.object({ kind: z.literal('off') }).strict(),
  z.object({ kind: z.literal('status'), statusId: z.string().min(1) }).strict(),
])
export type RepoMove = z.infer<typeof RepoMove>

/** 토큰은 **자격증명**이다 — 넣을 수만 있고 다시 읽어 갈 수 없다. */
const RepoToken = z.string().trim().min(1).max(500)

export const RepoConnectionInput = z
  .object({
    provider: RepoProvider,
    /** 비우면 호스트의 공개 서비스(`REPO_DEFAULT_BASE_URL`). */
    baseUrl: z.string().trim().url().max(300).optional(),
    repo: RepoName,
    token: RepoToken,
    onOpen: RepoMove.default({ kind: 'auto' }),
    onMerge: RepoMove.default({ kind: 'auto' }),
  })
  .strict()
export type RepoConnectionInput = z.infer<typeof RepoConnectionInput>

/** 고치기 — 준 것만 바뀐다. 호스트·주소·저장소는 고치지 않는다(다른 저장소면 새로 연결한다). */
export const RepoConnectionPatch = z
  .object({
    token: RepoToken.optional(),
    /**
     * **쓰기 토큰**(T-20) — 「AI에게 맡기기」 가 가지를 올리고 PR 을 여는 데만 쓴다. 읽기 토큰과 다른 칸이다.
     * `null` 을 주면 지운다(그 저장소에는 더 맡길 수 없다).
     */
    writeToken: RepoToken.nullable().optional(),
    onOpen: RepoMove.optional(),
    onMerge: RepoMove.optional(),
  })
  .strict()
  .refine(
    (p) => p.token !== undefined || p.writeToken !== undefined || p.onOpen !== undefined || p.onMerge !== undefined,
    '바꿀 것이 없습니다.',
  )
export type RepoConnectionPatch = z.infer<typeof RepoConnectionPatch>

/**
 * 화면에 내려가는 연결 한 줄. **토큰도 웹훅 비밀 값도 없다.**
 *
 * - `syncState` — `syncing` 은 지금 끌어오는 중. 화면이 «맞추는 중입니다.» 를 적는다.
 * - `lastError` — 마지막으로 맞추려다 못 맞춘 사유. 맞추면 비워진다.
 * - `hookPath` — 웹훅을 받는 길(`/api/hooks/repo/…`). 서버 주소는 화면이 붙인다.
 * - `hookSeenAt` — 웹훅을 마지막으로 받은 때. 한 번도 안 왔으면 `null`(주기 동기화만 돌고 있다).
 */
export const RepoConnectionView = z
  .object({
    id: z.string(),
    provider: RepoProvider,
    baseUrl: z.string(),
    repo: z.string(),
    defaultBranch: z.string().nullable(),
    onOpen: RepoMove,
    onMerge: RepoMove,
    syncState: z.enum(['idle', 'syncing']),
    syncedAt: z.string().nullable(),
    lastError: z.string().nullable(),
    hookPath: z.string(),
    hookSeenAt: z.string().nullable(),
    /** 쓰기 토큰이 들어 있는가 — 들어 있으면 이 저장소의 이슈를 AI에게 맡길 수 있다. **토큰 자체는 내려가지 않는다** */
    canWrite: z.boolean(),
    createdAt: z.string(),
  })
  .strict()
export type RepoConnectionView = z.infer<typeof RepoConnectionView>

/** 연결·비밀 값 새로 받기의 응답 — **비밀 값은 여기서만 한 번 내려간다.** */
export const RepoConnectionCreated = RepoConnectionView.extend({ hookSecret: z.string() }).strict()
export type RepoConnectionCreated = z.infer<typeof RepoConnectionCreated>

export const RepoProbeResult = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), repo: z.string(), defaultBranch: z.string().nullable() }).strict(),
  z.object({ ok: z.literal(false), error: z.string() }).strict(),
])
export type RepoProbeResult = z.infer<typeof RepoProbeResult>

/* ── 이슈에 붙은 것 ───────────────────────────────────────── */

/** `change` 는 PR(GitHub) · MR(GitLab)을 함께 부르는 코드 쪽 이름이다 — 화면은 호스트의 말을 쓴다. */
export const CodeRefKind = z.enum(['change', 'branch', 'commit'])
export type CodeRefKind = z.infer<typeof CodeRefKind>

export const CodeChangeState = z.enum(['open', 'merged', 'closed'])
export type CodeChangeState = z.infer<typeof CodeChangeState>

/** 자동 검사(CI)의 결과. 검사가 없으면 `null` — 지어내지 않는다. */
export const CodeChecks = z.enum(['success', 'failure', 'pending'])
export type CodeChecks = z.infer<typeof CodeChecks>

/** 어디에 적힌 키로 붙었나 — 브랜치 이름 · PR 제목 · PR 본문 · 커밋 메시지. */
export const CodeRefVia = z.enum(['branch', 'title', 'body', 'commit'])
export type CodeRefVia = z.infer<typeof CodeRefVia>

/* ── 팀 문서에 비춰 보기 ─────────────────────────────────── */

/** 지적 하나의 근거 — 팀 문서의 절. 화면이 칩으로 그리고, 누르면 그때 원문(`quote`)을 편다. */
export const CodeReviewGround = z
  .object({ id: z.string(), kind: z.string(), refId: z.string(), quote: z.string(), label: z.string() })
  .strict()
export type CodeReviewGround = z.infer<typeof CodeReviewGround>

/**
 * 지적 하나 — **근거가 있는 것만 온다**(A-12). 모델이 근거를 못 댄 지적은 서버가 버리고 그 수(`dropped`)만 말한다.
 *
 * - `severity` — `must`: 문서가 «해야 한다» 고 한 것을 어겼다 · `should`: 살펴볼 것.
 * - `line` — 새 파일 기준 줄. 모델이 못 짚었으면 `null`.
 */
export const CodeReviewFinding = z
  .object({
    path: z.string(),
    line: z.number().int().positive().nullable(),
    severity: z.enum(['must', 'should']),
    comment: z.string(),
    grounds: z.array(CodeReviewGround).min(1),
  })
  .strict()
export type CodeReviewFinding = z.infer<typeof CodeReviewFinding>

/**
 * 지적이 없을 때 **왜** 없는가 — 에픽·이슈 AI 와 같은 갈래다.
 * `clean` 만이 «어긋난 곳을 찾지 못했다» 이고, 나머지는 못 본 것이다.
 */
export const CodeReviewReason = z.enum(['no_sections', 'no_diff', 'llm_failed', 'unparsable', 'no_cites', 'clean'])
export type CodeReviewReason = z.infer<typeof CodeReviewReason>

/**
 * PR 하나를 팀 문서에 비춰 본 결과 (R-139). **Waggle 안에만 남는다** — PR 에 코멘트를 달지 않는다(A-17).
 *
 * - `outdated` — 본 뒤에 PR 에 새 커밋이 올라왔다. 결과는 앞 커밋의 것이다.
 * - `partial` · `skipped` — 변경이 커서 다 싣지 못했다. 무엇을 못 봤는지 그대로 말한다.
 * - `runId` — 실행 이력에서 무엇을 근거로 실었는지까지 되짚는다.
 */
export const CodeReview = z
  .object({
    runId: z.string(),
    at: z.string(),
    headSha: z.string().nullable(),
    outdated: z.boolean(),
    summary: z.string(),
    findings: z.array(CodeReviewFinding),
    dropped: z.number().int().nonnegative(),
    reason: CodeReviewReason.nullable(),
    partial: z.boolean(),
    skipped: z.array(z.string()),
  })
  .strict()
export type CodeReview = z.infer<typeof CodeReview>

/**
 * 이슈 «개발» 절의 한 줄.
 *
 * - `label` — 호스트가 부르는 이름으로 지은 짧은 이름표: `PR #128` · `MR !128` · 브랜치 이름 · 커밋 앞 일곱 자.
 * - `state` · `draft` · `checks` — PR 에만 있다.
 * - `moveNote` — 이 PR 때문에 이슈를 옮기려다 못 옮긴 사유(R-136). 옮겼거나 옮길 일이 없었으면 `null`.
 * - `review` — 이 PR 을 팀 문서에 비춰 본 마지막 결과(R-139). 아직 안 봤으면 `null`.
 */
export const CodeRefView = z
  .object({
    id: z.string(),
    kind: CodeRefKind,
    provider: RepoProvider,
    label: z.string(),
    title: z.string(),
    url: z.string(),
    state: CodeChangeState.nullable(),
    draft: z.boolean(),
    checks: CodeChecks.nullable(),
    branch: z.string().nullable(),
    author: z.string().nullable(),
    at: z.string(),
    via: CodeRefVia,
    moveNote: z.string().nullable(),
    review: CodeReview.nullable(),
  })
  .strict()
export type CodeRefView = z.infer<typeof CodeRefView>

/**
 * `GET /api/issues/:id/code-refs`.
 *
 * `connected` — 이 프로젝트에 저장소가 연결돼 있나. 연결이 없고 붙은 것도 없으면 화면은 절을 **그리지 않는다**
 * (A-17 — 비활성이 아니라 부재).
 */
export const IssueCodeRefs = z
  .object({ connected: z.boolean(), refs: z.array(CodeRefView) })
  .strict()
export type IssueCodeRefs = z.infer<typeof IssueCodeRefs>

/* ── 문서가 가리키는 코드가 바뀌었다 ─────────────────────── */

/**
 * 팀 문서의 «낡았을 수 있음» 표시 (F-11 · R-138).
 *
 * 문서 본문에 적힌 파일·폴더가 저장소의 기본 브랜치에서 바뀌면 선다. **틀렸다는 뜻이 아니다** — 다시 봐야 한다는 뜻이다.
 * 문서를 저장하면(새 게시본) 사라지고, 읽어 보고 그대로 맞으면 사람이 «확인했습니다» 로 내린다.
 *
 * - `paths` — 바뀐 파일 가운데 이 문서가 가리키는 것(많으면 앞의 것만).
 * - `url` — 그 변경을 볼 주소(커밋 · 비교). 호스트가 주지 않았으면 `null`.
 */
export const DocStale = z
  .object({
    paths: z.array(z.string()),
    repo: z.string(),
    sha: z.string().nullable(),
    url: z.string().nullable(),
    detectedAt: z.string(),
  })
  .strict()
export type DocStale = z.infer<typeof DocStale>

