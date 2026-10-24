/**
 * G2 도우미 — `epics` · `issues` · `issue` · `board` · `backlog` 시험이 같이 쓴다.
 *
 * `fixtures.ts` 를 고치지 않으려고 여기 둔다(다른 묶음과 같은 시간에 쓰인다).
 * 원칙은 `fixtures.ts` 와 같다 — **상태 이름을 박지 않는다**(A-13). 상태는 프로젝트가 소유한
 * 집합(`statuses()`)에서 범주(`StatusCategory` = todo/doing/done — 계약의 닫힌 enum)로 고르고,
 * 전이 검증은 워크플로(`GET /api/projects/:id/workflow`)에서 읽는다.
 */
import { expect, type Page, type Route, type Locator } from '@playwright/test'
import type { IssueRow, WaggleApi } from '../fixtures.ts'

/* ── 날짜 ─────────────────────────────────────────────────────────────── */

/** 브라우저와 같은 시간대(`timezoneId: 'Asia/Seoul'`)의 오늘 + n일 — `YYYY-MM-DD`. */
export function day(offset = 0): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' })
    .format(new Date(Date.now() + offset * 86_400_000))
}

/* ── 상태 · 워크플로 ──────────────────────────────────────────────────── */

export interface StatusRow { id: string; name: string; category: string; order: number }
export interface Validator { type: string; message?: string }
export interface TransitionDef {
  id: string
  fromStatusId: string
  toStatusId: string
  name: string
  validators: Validator[]
}

export async function statusesOf(api: WaggleApi): Promise<StatusRow[]> {
  const rows = (await api.statuses()) as StatusRow[]
  return [...rows].sort((a, b) => a.order - b.order)
}

/** 그 범주의 첫 상태(순서대로). 없으면 시험 전제가 깨진 것이라 던진다. */
export async function statusIn(api: WaggleApi, category: 'todo' | 'doing' | 'done'): Promise<StatusRow> {
  const s = (await statusesOf(api)).find((x) => x.category === category)
  if (!s) throw new Error(`이 프로젝트에 «${category}» 범주의 상태가 없습니다 — 워크플로가 바뀌었는지 보세요.`)
  return s
}

export async function workflowOf(api: WaggleApi): Promise<{ statuses: StatusRow[]; transitions: TransitionDef[] }> {
  const pid = api.session!.projectId
  return api.ok('GET', `/api/projects/${pid}/workflow`)
}

/**
 * 완료 조건 대조(`dod_checked`)가 걸린 전이 하나 — 거절 패널을 시험하는 재료.
 * 새 이슈가 서는 상태(첫 상태)에서 나가는 것을 먼저 고른다 — 이슈를 옮기지 않고 바로 시험할 수 있다.
 */
export async function dodGuarded(api: WaggleApi): Promise<{ from: StatusRow; to: StatusRow; message: string }> {
  const wf = await workflowOf(api)
  const byId = new Map(wf.statuses.map((s) => [s.id, s]))
  const guarded = wf.transitions.filter((t) => t.validators.some((v) => v.type === 'dod_checked'))
  const first = [...wf.statuses].sort((a, b) => a.order - b.order)[0]
  const t = guarded.find((x) => x.fromStatusId === first?.id) ?? guarded[0]
  if (!t) throw new Error('워크플로에 완료 조건 대조(dod_checked)가 걸린 전이가 없습니다 — 거절 시험의 전제가 없습니다.')
  return {
    from: byId.get(t.fromStatusId)!,
    to: byId.get(t.toStatusId)!,
    message: t.validators.find((v) => v.type === 'dod_checked')?.message ?? '',
  }
}

/** 검증이 하나도 없는 전이 — «그냥 옮겨진다»를 시험하는 재료. */
export async function freeTransition(api: WaggleApi, fromId: string): Promise<{ to: StatusRow; name: string }> {
  const wf = await workflowOf(api)
  const t = wf.transitions.find((x) => x.fromStatusId === fromId && x.validators.length === 0)
  if (!t) throw new Error('검증 없는 전이가 없습니다 — 워크플로가 바뀌었는지 보세요.')
  return { to: wf.statuses.find((s) => s.id === t.toStatusId)!, name: t.name }
}

/* ── 이슈 ─────────────────────────────────────────────────────────────── */

export function getIssue(api: WaggleApi, keyOrId: string): Promise<IssueRow & Record<string, any>> {
  return api.ok('GET', `/api/issues/${keyOrId}`)
}

/** 판(version)을 읽어 붙여 고친다 — 낙관적 잠금에 걸리지 않게. */
export async function patchIssue(api: WaggleApi, keyOrId: string, patch: Record<string, unknown>): Promise<any> {
  const cur = await getIssue(api, keyOrId)
  return api.ok('PATCH', `/api/issues/${cur.id}`, { ...patch, version: cur.version })
}

export async function transitionIssue(api: WaggleApi, keyOrId: string, to: string): Promise<any> {
  const cur = await getIssue(api, keyOrId)
  return api.ok('POST', `/api/issues/${cur.id}/transition`, { to, version: cur.version })
}

/** 본문(`text ~`)으로 이슈를 찾는다 — 화면과 같은 질의 길. 보관된 것은 안 나온다. */
export async function findIssues(api: WaggleApi, text: string): Promise<IssueRow[]> {
  const r = await api.ok<{ items: IssueRow[] }>('POST', '/api/issues/query', {
    q: { kind: 'group', join: 'and', nodes: [{ kind: 'cond', field: 'text', op: '~', values: [text] }] },
    limit: 100,
  })
  return r.items
}

export async function patchEpic(api: WaggleApi, epicId: string, patch: Record<string, unknown>): Promise<any> {
  const list = await api.ok<Array<{ id: string; version?: number }>>('GET', '/api/epics')
  const cur = list.find((e) => e.id === epicId)
  return api.ok('PATCH', `/api/epics/${epicId}`, { ...patch, version: cur?.version ?? 0 })
}

/* ── 스프린트 ─────────────────────────────────────────────────────────── */

export interface SprintRow { id: string; name: string; goal: string; state: string; startsOn: string; endsOn: string; version: number }

export function sprintsOf(api: WaggleApi): Promise<SprintRow[]> {
  return api.ok('GET', '/api/sprints')
}

/** 팀장·관리자만 만든다 — `api.lead` 로 부른다. */
export function createSprint(
  api: WaggleApi,
  input: { name: string; goal?: string; startsOn?: string; endsOn?: string },
): Promise<SprintRow> {
  return api.ok('POST', '/api/sprints', {
    name: input.name,
    goal: input.goal ?? '',
    startsOn: input.startsOn ?? day(0),
    endsOn: input.endsOn ?? day(13),
  })
}

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
/** ULID 앞 10자에 든 만든 시각(ms). 서버의 id 는 ULID 다. */
export function ulidTime(id: string): number {
  let t = 0
  for (const c of id.slice(0, 10).toUpperCase()) t = t * 32 + CROCKFORD.indexOf(c)
  return t
}

/** 스프린트 하나를 치운다 — 진행 중이면 닫고(담긴 것은 백로그로), 지운다. */
export async function dropSprint(api: WaggleApi, id: string): Promise<void> {
  const s = (await sprintsOf(api)).find((x) => x.id === id)
  if (!s) return
  if (s.state === 'active') await api.call('POST', `/api/sprints/${s.id}/close`, { carryOver: 'backlog' })
  await api.call('DELETE', `/api/sprints/${s.id}`)
}

/**
 * 이름이 그 머리로 시작하는 스프린트 중 **만든 지 `olderThanMs` 넘은 것**을 치운다 — 끊긴 실행이 남긴 것.
 *
 * 왜 나이를 보나: `global` 은 `ui` 의 teardown 이라 **누가 어떤 파일을 돌리든 전역 시험이 전부 따라 돈다.**
 * 여러 사람이 같은 스택에 시험을 돌리면 같은 전역 파일이 다른 프로세스에서 동시에 돈다 — 머리만 보고 치우면
 * 살아 있는 남의 실행의 스프린트를 닫아 서로를 깨뜨린다(실제로 그랬다). 방금 만든 것은 누군가 쓰는 중이다.
 */
export async function cleanupSprints(api: WaggleApi, prefix: string, olderThanMs = 5 * 60_000): Promise<void> {
  const now = Date.now()
  for (const s of await sprintsOf(api)) {
    if (!s.name.startsWith(prefix)) continue
    if (now - ulidTime(s.id) < olderThanMs) continue
    await dropSprint(api, s.id)
  }
}

/* ── 응답 고정 · 끊기 ─────────────────────────────────────────────────── */

type PathMatch = string | RegExp
const hit = (url: URL, path: PathMatch) => (typeof path === 'string' ? url.pathname === path : path.test(url.pathname))

/**
 * 그 경로·방법의 요청만 가로챈다. 나머지는 그대로 서버로 간다(`fallback`).
 * 이벤트 스트림(`/api/stream`) 같은 다른 요청을 건드리지 않으려고 경로를 정확히 맞춘다.
 */
export async function intercept(
  page: Page,
  method: string,
  path: PathMatch,
  handler: (route: Route) => Promise<void> | void,
): Promise<void> {
  await page.route((url) => hit(url, path), async (route) => {
    if (route.request().method() !== method.toUpperCase()) return route.fallback()
    await handler(route)
  })
}

/** 응답을 고정한다(서버에 가지 않는다). */
export function fulfillJson(page: Page, method: string, path: PathMatch, body: unknown, status = 200): Promise<void> {
  return intercept(page, method, path, (route) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }))
}

/** 서버 오류를 흉내 낸다 — 서버가 실제로 쓰는 오류 모양(`code` + `message`). */
export function failWith(page: Page, method: string, path: PathMatch, status = 500, message = '서버에 문제가 생겼습니다.'): Promise<void> {
  return fulfillJson(page, method, path, { code: 'internal', message }, status)
}

/** 연결을 끊는다 — 화면에서는 «오프라인»(`ApiError.isOffline`)이 된다. */
export function cutOff(page: Page, method: string, path: PathMatch): Promise<void> {
  return intercept(page, method, path, (route) => route.abort('connectionrefused'))
}

/** 실제 서버 응답을 받아 고쳐 돌려준다 — 실행 id 같은 진짜 값은 살린다. */
export function rewriteJson(
  page: Page,
  method: string,
  path: PathMatch,
  edit: (body: any) => any,
): Promise<void> {
  return intercept(page, method, path, async (route) => {
    const res = await route.fetch()
    const body = await res.json()
    await route.fulfill({ response: res, json: edit(body) })
  })
}

/**
 * 화면이 **보낸** 요청을 화면 안에서 센다 — `fetch` 를 감싸 기록한다.
 *
 * 「저장하지 않는다」를 응답을 기다려서는 증명할 수 없다(안 오는 것을 기다리면 시간 초과뿐이다).
 * 화면의 저장은 이벤트 처리기 안에서 곧바로 `fetch` 를 부르므로, 키를 누른 뒤 `sentRequests` 를
 * 읽으면 그 사이에 보낸 것이 빠짐없이 들어 있다. 화면이 뜬 **뒤에** 건다(새로 고치면 풀린다).
 */
export async function recordRequests(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as { __g2Sent?: Array<{ method: string; path: string; body: string }>; fetch: typeof fetch }
    if (w.__g2Sent) return
    w.__g2Sent = []
    const real = w.fetch.bind(w)
    w.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href)
      w.__g2Sent!.push({ method: (init?.method ?? 'GET').toUpperCase(), path: url.pathname, body: typeof init?.body === 'string' ? init.body : '' })
      return real(input, init)
    }
  })
}

export function sentRequests(page: Page): Promise<Array<{ method: string; path: string; body: string }>> {
  return page.evaluate(() => (window as unknown as { __g2Sent?: Array<{ method: string; path: string; body: string }> }).__g2Sent ?? [])
}

/**
 * 그 요청 하나를 **붙잡아 둔다** — 돌려받은 `release()` 를 부르면 그제야 서버로 보낸다.
 * 응답이 늦게 오는 상황(옛 응답이 새 응답보다 늦게 도착)을 시간에 기대지 않고 만든다.
 */
export async function hold(
  page: Page,
  method: string,
  path: PathMatch,
  when: (body: string) => boolean,
): Promise<() => void> {
  let release!: () => void
  const gate = new Promise<void>((r) => { release = r })
  await intercept(page, method, path, async (route) => {
    if (!when(route.request().postData() ?? '')) return route.fallback()
    await gate
    await route.fallback()
  })
  return release
}

/**
 * 이벤트 스트림(`GET /api/stream`)에 **시험이 직접** 붙는다 — 화면이 무엇을 받는지가 아니라 서버가 무엇을 내보내는지 본다.
 * 화면은 `issue` 이벤트가 오면 «어느 이슈든» 다시 읽으므로, 화면만 보면 남의 시험이 낸 이벤트에 우연히 통과한다.
 */
export async function openStream(apiBase: string, token: string): Promise<{ chunks: string[]; close: () => void }> {
  const ctrl = new AbortController()
  const res = await fetch(`${apiBase}/api/stream`, {
    headers: { authorization: `Bearer ${token}`, accept: 'text/event-stream' },
    signal: ctrl.signal,
  })
  if (!res.ok || !res.body) throw new Error(`스트림에 붙지 못했습니다 — ${res.status}`)
  const chunks: string[] = []
  const reader = res.body.getReader()
  const dec = new TextDecoder()
  void (async () => {
    let buf = ''
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        buf += dec.decode(value, { stream: true })
        let i = buf.indexOf('\n\n')
        while (i >= 0) {
          chunks.push(buf.slice(0, i))
          buf = buf.slice(i + 2)
          i = buf.indexOf('\n\n')
        }
      }
    } catch { /* 닫으면 끝난다 */ }
  })()
  return { chunks, close: () => ctrl.abort() }
}

/* ── 찾기 ─────────────────────────────────────────────────────────────── */

export const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** 그 이름으로 **시작하는** 단추(이름 뒤에 숫자·표식이 붙는 단추). */
export function buttonStartingWith(scope: Page | Locator, text: string): Locator {
  return scope.getByRole('button', { name: new RegExp(`^${escapeRe(text)}`) })
}

/** 화면에서 그 표의 줄 — 키로 찾는다(줄 순서·개수에 기대지 않는다). */
export function rowOf(scope: Page | Locator, key: string): Locator {
  return scope.getByRole('row').filter({ has: scope.getByRole('link', { name: key, exact: true }) })
}

/** 보이는 순서 — 요소들의 화면 위치(y)로 잰다. */
export async function topOf(l: Locator): Promise<number> {
  const box = await l.boundingBox()
  expect(box, '요소가 화면에 그려지지 않았습니다').not.toBeNull()
  return box!.y
}
