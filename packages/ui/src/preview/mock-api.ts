/**
 * 프리뷰용 가짜 서버 — `window.fetch`를 가로채 고정 데이터를 돌려준다.
 *
 * 화면 코드는 한 줄도 안 바꾼다. `lib/api.ts`가 그대로 `fetch`를 타고,
 * 여기서 경로만 보고 `fixtures.ts`를 준다. 그래서 프리뷰에서 보이는 화면은
 * 실제 앱과 같은 코드다 — 시안과 구현이 갈라질 수 없다.
 */
import * as f from './fixtures'

type Handler = (m: RegExpMatchArray, body: unknown) => unknown

const ROUTES: Array<[string, RegExp, Handler]> = [
  ['GET', /^\/api\/me$/, () => f.me],
  // 서버는 `{ subscriptions: [...] }` 를 준다. 빈 배열을 주면 화면이 `r.subscriptions`
  // 에서 `undefined` 를 받아 렌더 도중 터진다 — 프리뷰가 실제보다 좁으면 안 된다.
  ['GET', /^\/api\/me\/notifications$/, () => f.notifications],
  ['GET', /^\/api\/me\/llm-key$/, () => f.llmKey],
  ['GET', /^\/api\/me\/mcp-servers$/, () => f.mcpServers],
  ['GET', /^\/api\/projects\/[^/]+\/mcp-servers$/, () => f.mcpServers],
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
  ['POST', /^\/api\/sessions$/, () => ({ id: 'se-1' })],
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
  ['GET', /^\/api\/sessions\/([^/]+)$/, (m) => ({ ...f.codeSession, id: m[1] })],
  ['GET', /^\/api\/grants\/exclusions/, () => []],

  // 문서 세션 — 코딩 세션과 같은 답 렌더러를 쓴다. 여기도 비워 두면 «불러오는 중»에 멈춘다.
  ['GET', /^\/api\/doc-sessions$/, () => [{ ...f.docSession, turns: undefined, running: true }]],
  ['POST', /^\/api\/doc-sessions$/, () => ({ id: 'gs-1' })],
  ['POST', /^\/api\/doc-sessions\/[^/]+\/turns$/, () => ({ id: 'gt-2' })],
  ['POST', /^\/api\/doc-sessions\/[^/]+\/close$/, () => ({ ok: true })],
  ['GET', /^\/api\/doc-sessions\/[^/]+\/data$/, () => f.docSessionData],
  ['GET', /^\/api\/doc-sessions\/([^/]+)$/, (m) => ({ ...f.docSession, id: m[1] })],

  ['GET', /^\/api\/skills$/, () => f.skills],
  ['POST', /^\/api\/skills\/draft-from-artifacts$/, () => f.runResult],
  ['POST', /^\/api\/skills\/[^/]+\/publish$/, () => ({ published: true })],
  ['PATCH', /^\/api\/skills\/[^/]+$/, () => ({ version: 5 })],
  ['POST', /^\/api\/skills$/, () => ({ id: 's-new' })],
  ['GET', /^\/api\/skills\/([^/]+)$/, (m) => f.skills.find((s) => s.id === m[1]) ?? f.skills[0]],

  ['GET', /^\/api\/issues\/[^/]+\/attachments$/, () => f.issueAttachments],
  ['GET', /^\/api\/docs$/, () => f.docs],
  ['GET', /^\/api\/docs\/[^/]+\/attachments$/, () => f.docAttachments],
  ['POST', /^\/api\/docs\/[^/]+\/attachments$/, () => f.docAttachments[2]],
  ['GET', /^\/api\/docs\/[^/]+\/snapshots$/, () => f.docSnapshots],
  ['POST', /^\/api\/docs\/[^/]+\/(approve|reject|promote)$/, () => ({ state: 'team' })],
  ['PATCH', /^\/api\/docs\/[^/]+$/, () => ({ updatedAt: '2026-08-21T09:00:00.000Z' })],
  ['POST', /^\/api\/docs$/, () => ({ id: 'd-new' })],
  ['GET', /^\/api\/docs\/[^/]+\/history$/, () => f.docHistory],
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
  return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })
}

export function installMockApi(): void {
  const real = window.fetch.bind(window)
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const path = new URL(url, window.location.origin).pathname
    if (!path.startsWith('/api/')) return real(input as RequestInfo, init)

    const method = (init?.method ?? 'GET').toUpperCase()
    for (const [m, re, handler] of ROUTES) {
      if (m !== method) continue
      const match = path.match(re)
      if (match) return json(handler(match, init?.body))
    }
    return new Response(JSON.stringify({ code: 'not_found', message: `프리뷰에 ${method} ${path} 응답이 없습니다` }), {
      status: 404,
      headers: { 'content-type': 'application/json' },
    })
  }
}
