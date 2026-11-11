/**
 * 프리뷰용 가짜 서버 — `window.fetch`를 가로채 고정 데이터를 돌려준다.
 *
 * 화면 코드는 한 줄도 안 바꾼다. `lib/api.ts`가 그대로 `fetch`를 타고,
 * 여기서 경로만 보고 `fixtures.ts`를 준다. 그래서 프리뷰에서 보이는 화면은
 * 실제 앱과 같은 코드다 — 시안과 구현이 갈라질 수 없다.
 */
import * as f from './fixtures'

type Handler = (m: RegExpMatchArray, body: unknown) => unknown

/** 응답 하나 — 동사 · 경로 무늬 · 답. 아래 고정 표와 스토리의 덮어쓰기가 같은 모양을 쓴다. */
export type MockRoute = [method: string, path: RegExp, handler: Handler]

/**
 * 실패 응답 — 핸들러가 이것을 돌려주면 그 상태 코드와 `ApiError` 본문으로 나간다.
 * 화면이 서버의 거절 사유를 어디에 어떻게 그리는지(카드 아래 · 안내 줄)를 띄워 보는 데 쓴다.
 */
export class MockProblem {
  constructor(
    readonly status: number,
    readonly body: { code: string; message: string; detail?: unknown },
  ) {}
}

/**
 * 경로별 덮어쓰기 — **스토리가 «이 상태» 를 만드는 통로.**
 *
 * 고정 표(`ROUTES`)는 표면마다 한 가지 상태만 준다. 빈 목록 · 승인 대기 카드 · 서버의 거절처럼
 * 다른 상태는 그 경로의 답만 갈아 끼우면 된다 — 가짜 서버를 하나 더 만들지 않는다.
 * 덮어쓰기가 고정 표보다 먼저 맞고, 안 맞은 경로는 고정 표로 내려간다.
 */
let overrides: MockRoute[] = []

export function setMockOverrides(routes: MockRoute[]): void {
  overrides = routes
}

/**
 * `'GET /api/docs/:id'` 처럼 적은 것을 응답 하나로 만든다. `:이름` 자리는 한 조각(`[^/]+`)이고
 * 핸들러의 `m[1]`, `m[2]` 로 온다. 답이 함수가 아니면 늘 그 값을 준다.
 */
export function route(spec: string, reply: unknown): MockRoute {
  const [method, path] = spec.split(' ')
  const re = new RegExp(`^${path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/:[A-Za-z]+/g, '([^/]+)')}$`)
  return [method.toUpperCase(), re, typeof reply === 'function' ? (reply as Handler) : () => reply]
}

const ROUTES: MockRoute[] = [
  ['GET', /^\/api\/me$/, () => f.me],
  // 서버는 `{ subscriptions: [...] }` 를 준다. 빈 배열을 주면 화면이 `r.subscriptions`
  // 에서 `undefined` 를 받아 렌더 도중 터진다 — 프리뷰가 실제보다 좁으면 안 된다.
  ['GET', /^\/api\/me\/notifications$/, () => f.notifications],
  ['GET', /^\/api\/me\/llm-key$/, () => f.llmKey],
  ['GET', /^\/api\/me\/mcp-servers$/, () => f.mcpServers],
  // 내 설정 «외부 도구 연결» — 비어 있으면 그 절이 «응답이 없습니다» 한 줄로 끝난다
  ['GET', /^\/api\/me\/access-tokens$/, () => [
    { id: 'pat-1', name: 'Claude Code', scope: 'write', prefix: 'wgl_pat_3fK2', createdAt: '2026-08-18T02:10:00.000Z', lastUsedAt: '2026-08-21T08:40:00.000Z' },
  ]],
  ['GET', /^\/api\/projects\/[^/]+\/mcp-servers$/, () => f.mcpServers],
  // 프로젝트 설정 «코드 저장소» 탭 · 이슈 한 장 «개발» 절 (F-16)
  // 스탠드업 초안(R-147) — 홈의 «스탠드업»
  ['GET', /^\/api\/me\/standup$/, () => f.standup],
  ['POST', /^\/api\/me\/standup\/post$/, () => ({ channel: f.standup.channels[0]!.name })],
  // 오류 추적 연동(R-146) — 프로젝트 설정 «오류 추적» 탭 · 이슈 한 장의 «오류» 절
  ['GET', /^\/api\/projects\/[^/]+\/error-sources$/, () => f.errorSources],
  ['POST', /^\/api\/projects\/[^/]+\/error-sources$/, () => ({ ...f.errorSources[0], id: 'es-new', hookSecret: null })],
  ['PATCH', /^\/api\/error-sources\/[^/]+$/, () => f.errorSources[0]],
  ['DELETE', /^\/api\/error-sources\/[^/]+$/, () => ({ id: 'es-1' })],
  ['POST', /^\/api\/error-sources\/[^/]+\/hook-secret$/, () => ({ ...f.errorSources[0], hookSecret: null })],
  ['GET', /^\/api\/issues\/[^/]+\/errors$/, () => f.issueErrors],
  // 메신저 연동(R-145) — 프로젝트 설정 «알림» 탭의 «채팅방으로 보내기»
  ['GET', /^\/api\/projects\/[^/]+\/messenger-channels$/, () => f.messengerChannels],
  ['POST', /^\/api\/projects\/[^/]+\/messenger-channels$/, () => f.messengerChannels[0]],
  ['PATCH', /^\/api\/messenger-channels\/[^/]+$/, () => f.messengerChannels[0]],
  ['DELETE', /^\/api\/messenger-channels\/[^/]+$/, () => ({ id: 'mc-1' })],
  ['POST', /^\/api\/messenger-channels\/[^/]+\/test$/, () => ({ ok: true, message: null })],
  // 팀 컨벤션(R-144) — 프로젝트 설정 탭 · 내 설정 «컨벤션 후보»
  ['GET', /^\/api\/projects\/[^/]+\/conventions$/, () => f.projectConventions],
  ['POST', /^\/api\/projects\/[^/]+\/conventions$/, () => f.projectConventions.rules[0]],
  ['PATCH', /^\/api\/conventions\/[^/]+$/, () => f.projectConventions.rules[0]],
  ['DELETE', /^\/api\/conventions\/[^/]+$/, () => ({ id: 'cv-1' })],
  ['GET', /^\/api\/me\/convention-candidates$/, () => f.myConventionCandidates],
  ['POST', /^\/api\/convention-candidates\/[^/]+\/propose$/, () => ({ id: 'cc-1', state: 'proposed' })],
  ['POST', /^\/api\/convention-candidates\/[^/]+\/dismiss$/, () => ({ id: 'cc-1', state: 'dismissed' })],
  ['POST', /^\/api\/convention-candidates\/[^/]+\/accept$/, () => f.projectConventions.rules[0]],
  ['POST', /^\/api\/convention-candidates\/[^/]+\/decline$/, () => ({ id: 'cc-9', state: 'declined' })],
  ['GET', /^\/api\/projects\/[^/]+\/repos$/, () => f.repoConnections],
  ['POST', /^\/api\/projects\/[^/]+\/repos$/, () => ({ ...f.repoConnections[0], id: 'repo-new', hookSecret: 'preview-hook-secret-1a2b3c4d5e6f' })],
  ['PATCH', /^\/api\/repos\/[^/]+$/, () => f.repoConnections[0]],
  ['DELETE', /^\/api\/repos\/[^/]+$/, () => ({ id: 'repo-1' })],
  ['POST', /^\/api\/repos\/[^/]+\/probe$/, () => ({ ok: true, repo: 'acme/waggle-app', defaultBranch: 'main' })],
  ['POST', /^\/api\/repos\/[^/]+\/sync$/, () => ({ ...f.repoConnections[0], syncState: 'syncing' })],
  ['POST', /^\/api\/repos\/[^/]+\/hook-secret$/, () => ({ ...f.repoConnections[0], hookSecret: 'preview-hook-secret-9z8y7x6w5v4u' })],
  ['GET', /^\/api\/issues\/[^/]+\/code-refs$/, () => f.issueCodeRefs],
  ['POST', /^\/api\/issues\/[^/]+\/code-refs\/[^/]+\/review$/, () => f.issueCodeRefs.refs[0]!.review],
  ['DELETE', /^\/api\/issues\/[^/]+\/code-refs\/[^/]+$/, () => ({ id: 'ref-1' })],
  ['GET', /^\/api\/health$/, () => ({ build: 'preview', uptimeSeconds: 12_345 })],
  ['POST', /^\/api\/auth\/login$/, () => ({ token: 'preview', expiresAt: '2099-01-01T00:00:00.000Z', user: f.me.user, landing: { kind: 'home' } })],
  ['POST', /^\/api\/auth\/logout$/, () => null],

  ['GET', /^\/api\/home$/, () => f.home],
  ['GET', /^\/api\/inbox$/, () => f.home.waiting],

  ['GET', /^\/api\/epics$/, () => f.epics],
  ['GET', /^\/api\/epics\/[^/]+\/draft\/eligibility$/, () => f.eligibility],
  ['POST', /^\/api\/epics\/[^/]+\/draft$/, () => f.draftResult],
  ['POST', /^\/api\/epics\/[^/]+\/split$/, () => f.splitResult],
  ['PATCH', /^\/api\/epics\/[^/]+$/, () => ({ version: 2 })],
  ['POST', /^\/api\/epics$/, (_m, body) => ({
    id: 'ep-new', key: 'WGL-E9', title: JSON.parse(String(body ?? '{}')).title ?? '새 에픽',
  })],

  ['POST', /^\/api\/issues$/, (_m, body) => {
    const b = JSON.parse(String(body ?? '{}'))
    return { id: 'i-new', key: 'WGL-170', title: b.title ?? '새 이슈', type: b.type ?? 'task', version: 0 }
  }],
  // 하위 이슈 AI 쪼개기 — 후보만 만들고 아무것도 생성하지 않는다
  ['GET', /^\/api\/issues\/[^/]+\/split\/eligibility$/, () => ({ ok: true })],
  ['POST', /^\/api\/issues\/split\/undo$/, () => null],
  ['POST', /^\/api\/issues\/[^/]+\/split\/create$/, (_m, body) => ({
    items: (JSON.parse(String(body ?? '{}')).items ?? []).map((it: { title: string }, i: number) => ({
      id: `i-s${i}`, key: `WGL-2${i}0`, title: it.title,
    })),
    undoToken: 'undo-1',
  })],
  ['POST', /^\/api\/issues\/[^/]+\/split$/, () => f.subtaskSplitResult],
  ['POST', /^\/api\/issues\/query\/parse$/, () => ({ where: {}, errors: [] })],
  ['POST', /^\/api\/issues\/query$/, () => f.issuesQuery],
  ['POST', /^\/api\/issues\/bulk-update$/, (_m, body) => ({
    succeeded: (JSON.parse(String(body ?? '{}')).ids ?? []) as string[],
    skipped: [],
  })],
  ['POST', /^\/api\/issues\/bulk\/undo$/, () => ({ reverted: 2 })],
  ['GET', /^\/api\/issues\/[^/]+\/comments$/, () => f.comments],
  ['GET', /^\/api\/issues\/[^/]+\/activity$/, () => f.activity],
  ['GET', /^\/api\/issues\/[^/]+\/transitions$/, () => f.transitions],
  ['POST', /^\/api\/issues\/[^/]+\/comments$/, () => f.comments[0]],
  ['POST', /^\/api\/issues\/[^/]+\/transition$/, () => ({ statusId: 'st-3', version: 4 })],
  ['PATCH', /^\/api\/issues\/[^/]+$/, () => ({ version: 4 })],
  ['GET', /^\/api\/issues\/[^/]+$/, () => f.issueDetail],

  ['GET', /^\/api\/members$/, () => f.members],

  ['GET', /^\/api\/sprints$/, () => f.sprints],
  ['POST', /^\/api\/sprints$/, () => ({ id: 'sp-new', name: '새 스프린트', goal: '', state: 'planned', startsOn: '2026-09-10', endsOn: '2026-09-23', version: 1 })],
  ['GET', /^\/api\/sprints\/([^/]+)\/issues$/, (m) => f.sprintIssues[m[1]] ?? []],
  ['GET', /^\/api\/sprints\/([^/]+)\/capacity$/, (m) => f.capacity[m[1]] ?? { totalSize: 0, issueCount: 0, counted: 0, pastThroughput: [], avgThroughput: 0 }],
  ['POST', /^\/api\/sprints\/[^/]+\/start$/, () => ({ ok: true })],
  ['GET', /^\/api\/sprints\/[^/]+\/incomplete$/, () => f.sprintIncomplete],
  ['POST', /^\/api\/sprints\/[^/]+\/close$/, () => ({ ok: true })],
  ['PATCH', /^\/api\/sprints\/([^/]+)$/, (m) => ({ id: m[1], version: 2 })],
  ['DELETE', /^\/api\/sprints\/([^/]+)$/, (m) => ({ id: m[1], movedToBacklog: 1 })],
  ['GET', /^\/api\/backlog$/, () => f.backlogRows],
  ['POST', /^\/api\/backlog\/reorder$/, (_m, body) => ({ reordered: JSON.parse(String(body ?? '{}')).items?.length ?? 0 })],
  ['GET', /^\/api\/board$/, () => f.board],
  ['GET', /^\/api\/calendar$/, () => f.calendar],
  ['POST', /^\/api\/calendar\/events$/, () => f.calendar[0]],

  ['GET', /^\/api\/sessions$/, () => f.sessions],
  // 에픽을 «자동» 으로 두고 시작하면 서버가 이슈·에픽을 정해 돌려준다
  ['POST', /^\/api\/sessions$/, () => ({
    id: 'se-1',
    placed: {
      by: 'model',
      issue: { id: 'i-new', key: 'WGL-151', title: '컨텍스트 패널 인용 줄바꿈 고치기', created: true },
      epic: { id: 'ep-1', key: 'WGL-100', title: '세션 신뢰도', created: false },
    },
  })],
  // 코딩 세션 한 장이 부르는 여덟 곳. 여기가 비어 있으면 화면은 «불러오는 중»에서 멈춘다.
  ['GET', /^\/api\/sessions\/[^/]+\/context$/, () => f.codeContext],
  ['GET', /^\/api\/sessions\/[^/]+\/turns$/, () => f.codeTurns],
  ['POST', /^\/api\/sessions\/[^/]+\/turns$/, () => ({ id: 't-5' })],
  ['GET', /^\/api\/sessions\/[^/]+\/denied-access$/, () => f.deniedAccess],
  ['GET', /^\/api\/sessions\/[^/]+\/issues$/, () => f.codeCandidateIssues],
  ['POST', /^\/api\/turns\/[^/]+\/dod\/apply$/, () => ({ issueKey: 'WGL-142', turnedOn: 2, remaining: 2, dodComplete: false })],
  ['GET', /^\/api\/sessions\/[^/]+\/index$/, () => f.codeIndexStatus],
  ['GET', /^\/api\/sessions\/[^/]+\/checkpoints$/, () => f.codeCheckpoints],
  ['GET', /^\/api\/sessions\/[^/]+\/grants$/, () => f.codeGrants],
  ['GET', /^\/api\/sessions\/[^/]+\/processes$/, () => f.codeProcesses],
  ['GET', /^\/api\/sessions\/[^/]+\/progress$/, () => f.codeProgress],
  // 인계 남기기(R-143) — 기록에서 지은 초안을 주고, 남기면 어느 이슈에 남겼는지를 돌려준다
  ['GET', /^\/api\/sessions\/[^/]+\/handoff$/, () => f.codeHandoff],
  ['POST', /^\/api\/sessions\/[^/]+\/handoff$/, () => ({ issueKey: f.codeHandoff.issue.key, commentId: 'c-handoff' })],
  ['GET', /^\/api\/sessions\/([^/]+)$/, (m) => ({ ...f.codeSession, id: m[1] })],
  ['GET', /^\/api\/grants\/exclusions/, () => []],
  ['POST', /^\/api\/sessions\/[^/]+\/grants$/, () => f.codeGrants[0]],

  // 문서 세션 — 코딩 세션과 같은 답 렌더러를 쓴다. 여기도 비워 두면 «불러오는 중»에 멈춘다.
  ['GET', /^\/api\/doc-sessions$/, () => [{ ...f.docSession, turns: undefined, running: true }]],
  ['POST', /^\/api\/doc-sessions$/, () => ({ id: 'gs-1' })],
  ['POST', /^\/api\/doc-sessions\/[^/]+\/turns$/, () => ({ id: 'gt-2' })],
  ['POST', /^\/api\/doc-sessions\/[^/]+\/close$/, () => ({ ok: true })],
  ['PUT', /^\/api\/doc-sessions\/([^/]+)\/read-code$/, (m, body) => ({ id: m[1], readCode: JSON.parse(String(body ?? '{}')).on === true })],
  ['GET', /^\/api\/doc-sessions\/[^/]+\/data$/, () => f.docSessionData],
  ['GET', /^\/api\/doc-sessions\/([^/]+)$/, (m) => ({ ...f.docSession, id: m[1] })],

  ['GET', /^\/api\/skills$/, () => f.skills],
  ['POST', /^\/api\/skills\/draft-from-artifacts$/, () => f.runResult],
  ['POST', /^\/api\/skills\/[^/]+\/publish$/, () => ({ published: true })],
  ['PATCH', /^\/api\/skills\/[^/]+$/, () => ({ version: 5 })],
  ['POST', /^\/api\/skills$/, () => ({ id: 's-new' })],
  // 조직 설정의 스킬 배포 표 — `/api/skills/:id` 보다 **먼저** 맞아야 한다. 뒤에 두면 스킬 한 장이 와서
  // 화면이 `skills.filter` 에서 터진다(조직 설정이 미리보기에서 통째로 안 그려졌다).
  ['GET', /^\/api\/skills\/distribution$/, () => f.skills.map((s, i) => ({
    id: s.id, name: s.name, descript: s.descript, published: s.published, ownerId: s.ownerId,
    origin: null, publishedAt: s.published ? s.createdAt : null, runCount: [14, 6, 3, 0][i] ?? 0,
    steps: s.currentSteps.map((step) => ({ title: step.title })),
  }))],
  ['GET', /^\/api\/skills\/([^/]+)$/, (m) => f.skills.find((s) => s.id === m[1]) ?? f.skills[0]],

  ['GET', /^\/api\/issues\/[^/]+\/attachments$/, () => f.issueAttachments],
  ['GET', /^\/api\/docs$/, () => f.docs],
  ['GET', /^\/api\/docs\/[^/]+\/attachments$/, () => f.docAttachments],
  ['POST', /^\/api\/docs\/[^/]+\/attachments$/, () => f.docAttachments[2]],
  ['POST', /^\/api\/docs\/[^/]+\/file$/, () => ({ version: 5, file: { filename: '세션 재개 규칙.md', readable: true, partial: false } })],
  ['PATCH', /^\/api\/docs\/[^/]+$/, () => ({ version: 5 })],
  ['DELETE', /^\/api\/docs\/[^/]+$/, () => ({})],
  ['POST', /^\/api\/docs$/, () => ({ id: 'd-new' })],
  ['GET', /^\/api\/docs\/[^/]+\/history$/, () => f.docHistory],
  ['POST', /^\/api\/docs\/([^/]+)\/stale\/confirm$/, (m) => ({ id: m[1] })],
  // 목록에서 문서를 **열 수 있어야** 오른쪽 패널(첨부 요약·이력·승인)이 시안 검토에 보인다.
  ['GET', /^\/api\/docs\/([^/]+)$/, (m) => ({ ...f.docDetail, id: m[1] })],

  ['GET', /^\/api\/reports\/events$/, () => f.reportEvents],
  ['GET', /^\/api\/reports\/([a-z]+)$/, (m) => f.reports[m[1]] ?? {}],
  ['POST', /^\/api\/projects\/[^/]+\/retro-draft$/, () => ({ text: '스프린트 24는 34포인트로 시작해 19포인트를 끝냈습니다.\n도중에 8포인트가 추가됐습니다.\n«검토» 상태가 08-16에 새로 생겼습니다.' })],

  ['GET', /^\/api\/admin\/llm-status$/, () => f.llmStatus],
  ['POST', /^\/api\/admin\/llm-probe$/, () => ({ ok: true, answer: '네, 응답할 수 있습니다.', latencyMs: 214 })],
  ['POST', /^\/api\/admin\/vision-probe$/, () => ({ supported: true, latencyMs: 480 })],

  ['GET', /^\/api\/projects\/[^/]+\/permission-scheme$/, () => f.permissionScheme],
  ['POST', /^\/api\/projects\/[^/]+\/permission-scheme$/, () => f.permissionScheme],
  ['GET', /^\/api\/projects\/[^/]+\/notification-scheme$/, () => f.notificationScheme],
  ['POST', /^\/api\/projects\/[^/]+\/notification-scheme$/, () => f.notificationScheme],
  ['GET', /^\/api\/projects\/[^/]+\/issue-types$/, () => f.issueTypes],
  ['GET', /^\/api\/projects\/[^/]+\/custom-fields$/, () => f.customFields],
  ['GET', /^\/api\/projects\/[^/]+\/board-config$/, () => f.boardConfig],
  ['PUT', /^\/api\/projects\/[^/]+\/board-config$/, () => f.boardConfig],
  ['GET', /^\/api\/projects\/[^/]+\/components$/, () => f.components],
  ['GET', /^\/api\/projects\/[^/]+\/rules$/, () => f.rules],
  ['GET', /^\/api\/rules\/[^/]+\/executions$/, () => f.ruleRuns],
  ['POST', /^\/api\/rules\/[^/]+\/dry-run$/, () => ({ affectedCount: 4, sample: [{ id: 'i-1', key: 'WGL-118', title: '' }, { id: 'i-2', key: 'WGL-121', title: '' }] })],
  ['GET', /^\/api\/projects\/[^/]+\/screens\/[^/]+$/, () => f.screenLayout],
  ['PUT', /^\/api\/projects\/[^/]+\/screens\/[^/]+$/, () => ({ ok: true })],

  ['GET', /^\/api\/saved-filters$/, () => f.savedFilters],
  ['GET', /^\/api\/search\/recent$/, () => []],
  // «새 이슈» 의 비슷한 이슈 — 열린 것 하나와 끝난 것 하나(R-142)
  ['GET', /^\/api\/search\/similar-issues$/, () => [
    { id: 'i-88', key: 'WGL-88', title: '로그인 오류가 사파리에서만 난다', status: '진행 중', done: false },
    { id: 'i-41', key: 'WGL-41', title: '로그인 오류 문구', status: '완료', done: true },
  ]],

  ['GET', /^\/api\/projects\/[^/]+\/statuses$/, () => f.statuses],
  ['PUT', /^\/api\/projects\/[^/]+\/statuses$/, () => ({ version: 7 })],
  ['POST', /^\/api\/projects\/[^/]+\/statuses\/impact$/, () => f.impact],
  ['GET', /^\/api\/projects\/[^/]+\/workflow$/, () => f.workflow],
  ['PUT', /^\/api\/projects\/[^/]+\/workflow$/, () => ({ version: 8 })],
  ['POST', /^\/api\/projects\/[^/]+\/workflow\/impact$/, () => ({ affectedCount: 3, strandedCount: 1, message: '이슈 1건이 갈 곳을 잃습니다.' })],
  ['GET', /^\/api\/projects\/[^/]+\/releases\/[^/]+\/candidates$/, () => f.releaseCandidates],
  ['POST', /^\/api\/projects\/[^/]+\/releases\/[^/]+\/notes-draft$/, () => ({ text: '## 0.9.0\n\n- 상태 교체 전 영향 미리보기\n- 레일 권한 숨김 수정' })],
  ['POST', /^\/api\/projects\/[^/]+\/releases\/[^/]+\/release$/, () => ({ state: 'released' })],
  ['PATCH', /^\/api\/projects\/[^/]+\/releases\/[^/]+$/, () => ({ version: 2 })],
  ['GET', /^\/api\/releases\/[^/]+\/issues$/, () => f.releaseIssues],
  ['POST', /^\/api\/releases\/[^/]+\/notes-draft$/, () => ({ draft: '- 상태 교체 전 영향 미리보기 (WGL-088)\n- 레일 권한 숨김 수정 (WGL-081)', issueCount: 2 })],
  ['POST', /^\/api\/releases\/[^/]+\/release$/, () => ({ state: 'released' })],
  ['POST', /^\/api\/releases\/[^/]+\/issues\/[^/]+$/, () => ({ ok: true })],
  ['DELETE', /^\/api\/releases\/[^/]+\/issues\/[^/]+$/, () => ({ ok: true })],
  ['PATCH', /^\/api\/releases\/[^/]+$/, () => ({ version: 2 })],
  ['GET', /^\/api\/projects\/[^/]+\/releases$/, () => f.releases],
  ['POST', /^\/api\/projects\/[^/]+\/releases$/, () => ({ id: 'rel-new' })],
  ['PATCH', /^\/api\/projects\/[^/]+$/, () => ({ version: 7 })],
  ['GET', /^\/api\/projects\/[^/]+$/, () => f.project],

  // 「다시 읽기」 — 눌러도 404 가 나지 않게. 목록은 고정이라 프리뷰에서 요약이 바뀌지는
  // 않는다(가짜 서버는 상태를 들지 않는다) — 버튼이 도는지까지만 본다.
  ['POST', /^\/api\/attachments\/([^/]+)\/digest$/, (m) => ({
    ...f.docAttachments[1], id: m[1],
    summary: '다시 읽었습니다 — 결제 취소 흐름도. 네 칸이 가로로 이어집니다.',
    summaryState: 'ready', summaryBy: 'waggle-text',
  })],

  ['GET', /^\/api\/runs\/([^/]+)$/, (m) => f.codeRuns[m[1]] ?? (m[1] === 'gr-1' ? f.docRun : f.runDetail)],
  ['GET', /^\/api\/runs$/, () => f.runs],
  ['GET', /^\/api\/audit$/, () => f.audit],
]

function json(body: unknown): Response {
  if (body === null) return new Response(null, { status: 204 })
  const failed = body instanceof MockProblem
  return new Response(JSON.stringify(failed ? body.body : body), {
    status: failed ? body.status : 200,
    headers: { 'content-type': 'application/json' },
  })
}

/** 두 번 끼우지 않는다 — 스토리북은 설정 파일을 고칠 때마다 이 모듈을 다시 부른다. */
let installed = false

export function installMockApi(): void {
  if (installed) return
  installed = true
  const real = window.fetch.bind(window)
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const path = new URL(url, window.location.origin).pathname
    if (!path.startsWith('/api/')) return real(input as RequestInfo, init)

    const method = (init?.method ?? 'GET').toUpperCase()
    for (const [m, re, handler] of [...overrides, ...ROUTES]) {
      if (m !== method) continue
      const match = path.match(re)
      // 핸들러가 약속을 돌려줘도 된다 — 끝나지 않는 약속이면 그 화면은 «불러오는 중» 에 머문다
      if (match) return json(await handler(match, init?.body))
    }
    return new Response(JSON.stringify({ code: 'not_found', message: `프리뷰에 ${method} ${path} 응답이 없습니다` }), {
      status: 404,
      headers: { 'content-type': 'application/json' },
    })
  }
}
