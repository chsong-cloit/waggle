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
  ['GET', /^\/api\/me\/notifications$/, () => []],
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
  ['PATCH', /^\/api\/sprints\/([^/]+)$/, (m) => ({ id: m[1], version: 2 })],
  ['DELETE', /^\/api\/sprints\/([^/]+)$/, (m) => ({ id: m[1], movedToBacklog: 1 })],
  ['GET', /^\/api\/backlog$/, () => f.backlogRows],
  ['POST', /^\/api\/backlog\/reorder$/, (_m, body) => ({ reordered: JSON.parse(String(body ?? '{}')).items?.length ?? 0 })],
  ['GET', /^\/api\/board$/, () => f.board],
  ['GET', /^\/api\/calendar$/, () => f.calendar],
  ['POST', /^\/api\/calendar\/events$/, () => f.calendar[0]],

  ['GET', /^\/api\/sessions$/, () => f.sessions],
  ['POST', /^\/api\/sessions$/, () => ({ id: 'se-1' })],
  ['GET', /^\/api\/sessions\/[^/]+\/context$/, () => f.sessionContext],
  ['GET', /^\/api\/sessions\/[^/]+\/turns$/, () => f.sessionTurns],
  ['POST', /^\/api\/sessions\/[^/]+\/turns$/, () => ({ id: 't-5' })],
  ['GET', /^\/api\/sessions\/[^/]+\/denied-access$/, () => f.deniedAccess],

  ['GET', /^\/api\/skills$/, () => f.skills],
  ['POST', /^\/api\/skills\/draft-from-artifacts$/, () => f.runResult],
  ['POST', /^\/api\/skills\/[^/]+\/publish$/, () => ({ published: true })],
  ['PATCH', /^\/api\/skills\/[^/]+$/, () => ({ version: 5 })],
  ['POST', /^\/api\/skills$/, () => ({ id: 's-new' })],

  ['GET', /^\/api\/docs$/, () => f.docs],
  ['GET', /^\/api\/docs\/[^/]+\/snapshots$/, () => f.docSnapshots],
  ['POST', /^\/api\/docs\/[^/]+\/(approve|reject|promote)$/, () => ({ state: 'team' })],
  ['PATCH', /^\/api\/docs\/[^/]+$/, () => ({ updatedAt: '2026-08-21T09:00:00.000Z' })],
  ['POST', /^\/api\/docs$/, () => ({ id: 'd-new' })],

  ['GET', /^\/api\/reports\/events$/, () => f.reportEvents],
  ['GET', /^\/api\/reports\/([a-z]+)$/, (m) => f.reports[m[1]] ?? {}],
  ['POST', /^\/api\/projects\/[^/]+\/retro-draft$/, () => ({ text: '스프린트 24는 34포인트로 시작해 19포인트를 끝냈습니다.\n도중에 8포인트가 추가됐습니다.\n«검토» 상태가 08-16에 새로 생겼습니다.' })],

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
  ['GET', /^\/api\/projects\/[^/]+\/releases$/, () => f.releases],
  ['POST', /^\/api\/projects\/[^/]+\/releases$/, () => ({ id: 'rel-new' })],
  ['PATCH', /^\/api\/projects\/[^/]+$/, () => ({ version: 7 })],
  ['GET', /^\/api\/projects\/[^/]+$/, () => f.project],

  ['GET', /^\/api\/runs\/[^/]+$/, () => f.runDetail],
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
