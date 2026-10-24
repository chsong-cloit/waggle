/**
 * UI E2E 도우미 — **표면 시험은 `@playwright/test` 대신 여기서 `test`·`expect` 를 가져온다.**
 *
 *   import { test, expect, gotoSurface } from './fixtures.ts'
 *   test.use({ role: 'lead' })          // 이 파일의 page 는 팀장으로 로그인된 채 열린다
 *   test('…', async ({ page, api, tag }) => { … })
 *
 * ── 로그인 ───────────────────────────────────────────────────────────────
 * 화면 로그인은 `entry.spec.ts` 만 본다. 나머지는 **API 로 받은 세션을 브라우저에 미리 얹는다.**
 * 토큰은 `sessionStorage['waggle-token']` 에 산다(`src/lib/auth.ts`). Playwright 의 storageState 는
 * 쿠키·localStorage 만 담고 sessionStorage 를 담지 못해서, 대신 init script 로 앱보다 먼저 넣는다.
 * 역할별 세션은 `auth.setup.ts` 가 한 번 만들어 `e2e/.auth/<역할>.json` 에 두고, 워커가 읽어 쓴다
 * (없거나 끊겼으면 워커가 스스로 다시 받는다 — `--no-deps` 로 돌려도 된다).
 *
 * ⚠ **공유 세션으로 로그아웃하지 않는다.** 서버는 로그아웃할 때 그 세션 행을 지운다 — 같은 토큰을
 *   쓰는 다른 워커의 시험이 전부 「세션 만료」로 떨어진다. 로그아웃·만료를 보는 시험은
 *   `freshSession(역할)` 로 자기 세션을 따로 받는다(끝나면 알아서 정리된다).
 *
 * ── 시험 데이터 ─────────────────────────────────────────────────────────
 * 화면은 늘 **가장 먼저 만들어진 프로젝트 하나**를 본다(`apps/server/src/current-project.ts`).
 * 시험이 새 프로젝트를 만들어도 화면에는 나오지 않는다 — 그래서 프로젝트를 만드는 도우미가 없다.
 * 모든 시험이 같은 프로젝트를 나눠 쓰므로, 만드는 것마다 `tag`(난수 접미사)를 이름에 넣고
 * 화면에서도 그 이름으로 찾는다. 「목록 첫 줄」 같은 위치로 찾지 않는다.
 * 요청 모양은 `apps/server/test/v2-core.e2e.mjs` 가 실제로 쓰는 것을 따랐다.
 *
 * ── 스텁 모델 지시자 ────────────────────────────────────────────────────
 * E2E 스택의 모델은 스텁이다(`infra/compose/llm-stub/server.mjs`). **사람이 치는 입력 칸**(문서 세션·
 * 코딩 세션의 입력, 이슈 AI 요청 등)에 아래 지시자를 덧붙이면 그대로 따른다. 지시자는 사용자 메시지에
 * 실려야 하므로 화면에 친 글에 넣는다 — 화면의 대화 줄에는 지시자가 그대로 보이니, 단언은 지시자를 뺀 말로.
 *   `[[TOOL:create_doc]]`  그 도구를 tool_call 로 부른다      → `STUB.tool('create_doc')`
 *   `[[EXPAND:D1]]`        첫 호출에서 팀 문서 D1(첨부는 A1)을 펼쳐 달라고 한다 → `STUB.expand('D1')`
 *   `[[SLOW:3000]]`        3초 늦게 답한다(진행 표시·멈춤 시험) → `STUB.slow(3000)`
 *   `[[FAIL:503]]`         그 상태로 실패한다(오류 문구 시험)   → `STUB.fail(503)`
 *   `[[THINK:없음]]`       생각을 내놓지 않는 모델 흉내          → `STUB.noThink`
 * 지시자는 user 메시지 전부에서 **마지막 것**만 읽는다(앞 턴의 지시자는 무시된다).
 *
 * 지시자 없이도 스텁은 **형식을 맞춘다** — 시험이 응답을 바꿔 끼우지 않아도 성공 경로가 돈다.
 *   - 프롬프트 끝의 `형식: {…}` 견본을 중첩 객체·배열까지 채운다(에픽 초안·쪼개기·하위 이슈·스프린트 쪼개기).
 *     `cites` 는 컨텍스트에 실제로 실린 절 번호 앞 두 개, `size`·`"story"` 같은 열거값은 견본 그대로,
 *     `"… 또는 null"` 은 null, 그 밖의 글은 칸마다 다른 고정 문장(`[stub] …` — 칸끼리 닮지 않아 «되뱉기»로 안 버려진다).
 *     후보 목록(객체 배열)은 **두 건**이고, 제목은 `[stub] <에픽·이슈 제목> — 후보 1` — 제목에 tag 를 넣었으면 tag 로 찾힌다.
 *   - 요청에 `response_format.json_schema` 가 실리면 그 스키마대로, `[[TOOL:…]]` 도구 인자는 그 도구의 `parameters` 대로.
 *   - 평평한 견본(문서 요약 등)은 예전 그대로다. 실제로 무엇을 답하는지는 `server.mjs` 의 `fillNested`.
 * AI 턴은 worker 가 돈다. 턴이 «도는 중»에서 안 끝나면 worker 가 살아 있는지 먼저 본다.
 *
 * ── 전역 시험 잠금 ──────────────────────────────────────────────────────
 * `global` 프로젝트의 워커는 `global-lock.ts` 의 잠금을 쥐고 돈다(아래 `_globalLock`) — 같은 컴퓨터의 다른
 * 실행과 전역 시험이 겹치지 않는다. 실행기(`run.ts`)가 단계 전체를 이미 쥐고 있으면 그대로 지나간다.
 * `*.global.spec.ts` 는 따로 잠그지 않는다.
 */
import {
  test as base,
  expect,
  request as playwrightRequest,
  type APIRequestContext,
  type BrowserContext,
  type Locator,
  type Page,
  type Response,
} from '@playwright/test'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { SCREENS, OFF_RAIL_LABEL, type ScreenId } from '../src/lib/screens.ts'
import { acquireGlobalLock, describeOwner } from './global-lock.ts'

export { expect }
export type { ScreenId }

/* ── 계정 ─────────────────────────────────────────────────────────────── */

/** 시드가 발급하는 계정 셋. 아이디가 곧 역할 이름이다(`apps/server/test/_auth.mjs`). */
export const ROLES = ['admin', 'lead', 'member'] as const
export type Role = (typeof ROLES)[number]

/** 시드 비밀번호 — 서버 시험과 **같은 출처·같은 변수**(`WAGGLE_E2E_PASSWORD`, 기본 `waggle-dev`). */
export const PASSWORD = process.env.WAGGLE_E2E_PASSWORD ?? 'waggle-dev'

/** 개발 서버를 거치지 않는 API 주소 — `auth.setup.ts` 가 프록시 대상 대조에만 쓴다. */
export const API_DIRECT = process.env.WAGGLE_E2E_API ?? 'http://localhost:53000'

/** 레일 아래칸이 역할을 부르는 말(`src/App.tsx`). */
export const ROLE_LABEL: Record<Role, string> = { admin: '관리자', lead: '팀장', member: '팀원' }

/** 앱이 세션 토큰을 두는 자리(`src/lib/auth.ts`). 바뀌면 모든 시험이 로그인 화면에서 멈춘다. */
const TOKEN_KEY = 'waggle-token'
const SEEDED_KEY = '__waggle_e2e_seeded'
const AUTH_DIR = fileURLToPath(new URL('./.auth/', import.meta.url))

export interface Session {
  role: Role
  token: string
  user: { id: string; loginId: string; name: string; role: Role }
  projectId: string
}

/**
 * API 로 로그인해서 세션 하나를 받는다. `request` 의 baseURL 은 개발 서버(같은 출처)다.
 * 화면이 쓰는 길(`POST /api/auth/login` → `GET /api/me`)과 같다.
 */
export async function loginSession(request: APIRequestContext, role: Role, password = PASSWORD): Promise<Session> {
  const res = await request.post('/api/auth/login', { data: { loginId: role, password } })
  const body = await res.json().catch(() => null)
  if (!res.ok() || !body?.token) {
    throw new Error(
      `로그인 실패 (${role}) ${res.status()} ${JSON.stringify(body)}\n` +
        '  E2E 스택이 비어 있으면 시드를 한 번 넣으세요 — AGENTS.md 「E2E 스택」의 seed 명령.',
    )
  }
  const me = await request.get('/api/me', { headers: { authorization: `Bearer ${body.token}` } })
  const meBody = await me.json().catch(() => null)
  if (!me.ok() || !meBody?.projectId) throw new Error(`/api/me 실패 (${role}) ${me.status()} ${JSON.stringify(meBody)}`)
  return { role, token: body.token, user: body.user, projectId: meBody.projectId }
}

function sessionFile(role: Role): string {
  return `${AUTH_DIR}${role}.json`
}

/** `auth.setup.ts` 가 만든 세션을 쓴다. 쓰다 만 파일이 읽히지 않게 옆에 쓰고 이름을 바꾼다. */
export function writeSessionFile(session: Session): void {
  mkdirSync(AUTH_DIR, { recursive: true })
  const tmp = `${sessionFile(session.role)}.${process.pid}.${randomUUID().slice(0, 6)}`
  writeFileSync(tmp, JSON.stringify(session, null, 2))
  renameSync(tmp, sessionFile(session.role))
}

function readSessionFile(role: Role): Session | null {
  try {
    const s = JSON.parse(readFileSync(sessionFile(role), 'utf8')) as Session
    return s?.token && s.role === role ? s : null
  } catch {
    return null
  }
}

/**
 * 브라우저 컨텍스트에 세션을 얹는다 — 앱 스크립트보다 먼저 `sessionStorage` 에 토큰을 넣는다.
 *
 * **탭마다 한 번만** 넣는다. 매 로드마다 넣으면 화면에서 로그아웃한 뒤 새로고침했을 때 다시
 * 로그인돼 버려, 「로그아웃하면 로그인 화면에 남는다」를 시험할 수 없다.
 */
export async function seedSession(context: BrowserContext, session: Session): Promise<void> {
  await context.addInitScript(
    ({ token, tokenKey, seededKey }) => {
      try {
        if (window.sessionStorage.getItem(seededKey)) return
        window.sessionStorage.setItem(tokenKey, token)
        window.sessionStorage.setItem(seededKey, '1')
      } catch {
        // about:blank 같은 불투명 출처에서는 저장소가 없다 — 앱 주소로 오면 다시 돈다.
      }
    },
    { token: session.token, tokenKey: TOKEN_KEY, seededKey: SEEDED_KEY },
  )
}

/* ── API ──────────────────────────────────────────────────────────────── */

export interface ApiResult<T = any> {
  status: number
  ok: boolean
  body: T
  text: string
}

export interface EpicRef { id: string; key: string; title: string }
export interface DocRef { id: string; title: string; state: string; version: number }
export interface SessionRef { id: string; title: string; kind: string; [k: string]: unknown }
export interface IssueRow {
  id: string
  key: string
  type: string
  level: string
  title: string
  statusId: string
  epicId: string | null
  parentId: string | null
  version: number
  [k: string]: unknown
}

/** `POST /api/issues` 가 받는 칸 — `IssueService.create`(`apps/server/src/modules/work/issue.service.ts`). */
export interface IssueInput {
  type: string
  title: string
  description?: string
  epicId?: string | null
  sprintId?: string | null
  statusId?: string
  assigneeId?: string | null
}

/** 하위 이슈 — 같은 `POST /api/issues` 에 `parentId` 를 실으면 서버가 타입을 subtask 로 고정한다. */
export interface SubtaskInput {
  parentId: string
  title: string
  description?: string
  assigneeId?: string | null
  priority?: string
  size?: number | null
  startsOn?: string | null
  dueOn?: string | null
}

/**
 * 한 역할의 API 호출기. `call` 은 실패도 **던지지 않고 돌려준다**(거절을 단언할 자리),
 * 이름 붙은 도우미(`createEpic` 등)는 재료 만들기용이라 2xx 가 아니면 바로 던진다.
 */
export class WaggleApi {
  constructor(
    private readonly request: APIRequestContext,
    readonly session: Session | null,
  ) {}

  private get who(): string {
    return this.session?.role ?? '익명'
  }

  async call<T = any>(method: string, path: string, body?: unknown): Promise<ApiResult<T>> {
    const res = await this.request.fetch(path, {
      method,
      headers: this.session ? { authorization: `Bearer ${this.session.token}` } : {},
      ...(body !== undefined ? { data: body } : {}),
    })
    const text = await res.text()
    let json: any = null
    try { json = text ? JSON.parse(text) : null } catch { /* 본문이 JSON 이 아닐 수 있다 */ }
    return { status: res.status(), ok: res.ok(), body: json as T, text }
  }

  /** 2xx 가 아니면 던진다 — 재료를 못 만들었으면 그 뒤 단언은 의미가 없다. */
  async ok<T = any>(method: string, path: string, body?: unknown): Promise<T> {
    const r = await this.call<T>(method, path, body)
    if (!r.ok) throw new Error(`${method} ${path} → ${r.status} (${this.who}) ${r.text.slice(0, 300)}`)
    return r.body
  }

  me(): Promise<any> {
    return this.ok('GET', '/api/me')
  }

  /** 화면이 보는 그 프로젝트(이름·키 등). */
  project(): Promise<any> {
    return this.ok('GET', `/api/projects/${this.requireSession().projectId}`)
  }

  /** 프로젝트가 소유한 상태 집합 — 상태 이름을 시험에 박지 말고 여기서 읽는다(A-13). */
  statuses(): Promise<any> {
    return this.ok('GET', `/api/projects/${this.requireSession().projectId}/statuses`)
  }

  createEpic(input: { title: string; description?: string }): Promise<EpicRef> {
    return this.ok('POST', '/api/epics', input)
  }

  createIssue(input: IssueInput): Promise<IssueRow> {
    return this.ok('POST', '/api/issues', input)
  }

  createSubtask(input: SubtaskInput): Promise<IssueRow> {
    return this.ok('POST', '/api/issues', input)
  }

  /** 첨부 하나 — `contentBase64` 는 파일 바이트의 base64. */
  attachToIssue(issueId: string, file: { filename: string; mimeType: string; contentBase64: string }): Promise<any> {
    return this.ok('POST', `/api/issues/${issueId}/attachments`, file)
  }

  /** 개인 문서로 시작한다. 팀 문서로 만들려면 `publishTeamDoc`. */
  createDoc(input: { title: string; content: string; epicId?: string }): Promise<DocRef> {
    return this.ok('POST', '/api/docs', input)
  }

  getDoc(docId: string): Promise<any> {
    return this.ok('GET', `/api/docs/${docId}`)
  }

  /** 검토 요청(«팀에 올리기») — 팀장·관리자의 «나를 기다리는 것»에 도착한다. */
  requestReview(docId: string): Promise<any> {
    return this.ok('POST', `/api/docs/${docId}/promote`)
  }

  /** 승인 — 팀장·관리자만. */
  approveDoc(docId: string): Promise<any> {
    return this.ok('POST', `/api/docs/${docId}/approve`)
  }

  /** 반려 — 사유가 없으면 서버가 막는다. */
  rejectDoc(docId: string, reason: string): Promise<any> {
    return this.ok('POST', `/api/docs/${docId}/reject`, { reason })
  }

  inbox(): Promise<any[]> {
    return this.ok('GET', '/api/inbox')
  }

  createDocSession(input: { epicId: string; title: string }): Promise<SessionRef> {
    return this.ok('POST', '/api/doc-sessions', input)
  }

  createCodeSession(input: { epicId: string; title: string }): Promise<SessionRef> {
    return this.ok('POST', '/api/sessions', input)
  }

  private requireSession(): Session {
    if (!this.session) throw new Error('익명 호출기로는 프로젝트를 알 수 없습니다 — 역할 호출기(api.member 등)를 쓰세요')
    return this.session
  }
}

/** 팀원이 쓰고 → 검토를 요청하고 → 팀장이 승인한 **팀 문서**. `v2-core.e2e.mjs` ⑭ 의 `approved` 와 같은 길. */
export async function publishTeamDoc(
  author: WaggleApi,
  approver: WaggleApi,
  input: { title: string; content: string; epicId?: string },
): Promise<DocRef> {
  const doc = await author.createDoc(input)
  await author.requestReview(doc.id)
  await approver.approveDoc(doc.id)
  return doc
}

/**
 * 난수 접미사 — 시험이 만드는 이름에 넣는다.
 * 초 단위 시각을 쓰지 않는다: 같은 초에 두 워커가 돌면 겹친다(AGENTS.md 「E2E 스택」).
 */
export function uniqueTag(): string {
  return randomUUID().replace(/-/g, '').slice(0, 8)
}

/** 스텁 모델 지시자 — 머리 주석 참고. */
export const STUB = {
  tool: (name: string) => `[[TOOL:${name}]]`,
  expand: (ref: string) => `[[EXPAND:${ref}]]`,
  slow: (ms: number) => `[[SLOW:${ms}]]`,
  fail: (status: number) => `[[FAIL:${status}]]`,
  noThink: '[[THINK:없음]]',
} as const

/* ── 픽스처 ───────────────────────────────────────────────────────────── */

interface WorkerFixtures {
  /** 역할별 **공유** 세션 — 워커마다 한 번 확인한다. 로그아웃 금지(머리 주석). */
  sessions: Record<Role, Session>
  /** `global` 프로젝트 워커가 쥐는 전역 시험 잠금(머리 주석). 다른 프로젝트에서는 아무것도 안 한다. */
  _globalLock: void
}

/** 잠금을 기다리는 한도 — 다른 실행의 global 단계가 끝날 때까지. */
const GLOBAL_LOCK_WAIT_MS = Number(process.env.WAGGLE_E2E_GLOBAL_LOCK_WAIT_MS ?? 30 * 60_000)

interface TestFixtures {
  /** 기본 `page` 가 어느 역할로 열리나. `null` 이면 로그인하지 않은 채 열린다. 기본 `member`. */
  role: Role | null
  /** 화면에서 잡히지 않은 예외(pageerror)가 나면 시험을 실패시킨다. 기본 `true`. */
  failOnPageError: boolean
  /** 지금 `page` 의 세션(`role: null` 이면 `null`). */
  me: Session | null
  /** 역할별 API 호출기(공유 세션) + `anon`(토큰 없음). */
  api: Record<Role, WaggleApi> & { anon: WaggleApi }
  /** 이 시험만의 난수 접미사. */
  tag: string
  /** 이 시험만의 새 세션 — 로그아웃·만료를 봐도 남의 시험을 끊지 않는다. 끝나면 정리한다. */
  freshSession: (role: Role) => Promise<Session>
  /** 다른 역할(또는 `freshSession` 이 준 세션)로 로그인된 **두 번째 브라우저**. 끝나면 닫힌다. */
  pageAs: (who: Role | Session) => Promise<Page>
  _pageErrors: string[]
  _crashGuard: void
}

export const test = base.extend<TestFixtures, WorkerFixtures>({
  _globalLock: [
    async ({}, use, workerInfo) => {
      if (workerInfo.project.name !== 'global') return use()
      const lock = await acquireGlobalLock({
        runId: process.env.WAGGLE_E2E_RUN_ID ?? `pid-${process.pid}`,
        by: '워커',
        waitMs: GLOBAL_LOCK_WAIT_MS,
        onWait: (owner) => console.log(`[전역 시험 잠금] 다른 실행을 기다립니다 — ${describeOwner(owner)}`),
      })
      try {
        await use()
      } finally {
        lock.release()
      }
    },
    { scope: 'worker', auto: true, timeout: GLOBAL_LOCK_WAIT_MS + 60_000 },
  ],

  sessions: [
    async ({}, use, workerInfo) => {
      const request = await playwrightRequest.newContext({ baseURL: workerInfo.project.use.baseURL })
      const out = {} as Record<Role, Session>
      for (const role of ROLES) {
        const saved = readSessionFile(role)
        // 첫 요청은 넉넉히 기다린다 — 개발 서버를 막 띄운 직후 프록시 첫 요청이 10초 넘게 멈춘 적이 있다.
        const alive = saved
          ? (await request.get('/api/me', { headers: { authorization: `Bearer ${saved.token}` }, timeout: 30_000 })).ok()
          : false
        if (saved && alive) {
          out[role] = saved
        } else {
          out[role] = await loginSession(request, role)
          writeSessionFile(out[role])
        }
      }
      await request.dispose()
      await use(out)
    },
    { scope: 'worker' },
  ],

  role: ['member', { option: true }],
  failOnPageError: [true, { option: true }],

  _pageErrors: async ({}, use) => {
    await use([])
  },

  _crashGuard: [
    async ({ _pageErrors, failOnPageError }, use, testInfo) => {
      await use()
      if (_pageErrors.length === 0) return
      await testInfo.attach('pageerror', { body: _pageErrors.join('\n\n'), contentType: 'text/plain' })
      if (failOnPageError) {
        throw new Error(
          `화면에서 잡히지 않은 예외 ${_pageErrors.length}건 — 제품 결함일 수 있습니다. 첨부 «pageerror» 를 보세요.\n` +
            _pageErrors[0].split('\n').slice(0, 3).join('\n'),
        )
      }
    },
    { auto: true },
  ],

  context: async ({ context, role, sessions, _pageErrors }, use) => {
    context.on('weberror', (e) => _pageErrors.push(e.error().stack ?? String(e.error())))
    if (role) await seedSession(context, sessions[role])
    await use(context)
  },

  me: async ({ role, sessions }, use) => {
    await use(role ? sessions[role] : null)
  },

  api: async ({ request, sessions }, use) => {
    await use({
      admin: new WaggleApi(request, sessions.admin),
      lead: new WaggleApi(request, sessions.lead),
      member: new WaggleApi(request, sessions.member),
      anon: new WaggleApi(request, null),
    })
  },

  tag: async ({}, use) => {
    await use(uniqueTag())
  },

  freshSession: async ({ request }, use) => {
    const made: Session[] = []
    await use(async (role) => {
      const s = await loginSession(request, role)
      made.push(s)
      return s
    })
    // 이미 화면에서 로그아웃했으면 서버에 지울 행이 없을 뿐이다 — 결과를 보지 않는다.
    for (const s of made) await new WaggleApi(request, s).call('POST', '/api/auth/logout')
  },

  pageAs: async ({ browser, baseURL, locale, timezoneId, viewport, sessions, _pageErrors }, use) => {
    const contexts: BrowserContext[] = []
    await use(async (who) => {
      const session = typeof who === 'string' ? sessions[who] : who
      const ctx = await browser.newContext({ baseURL, locale, timezoneId, viewport })
      contexts.push(ctx)
      ctx.on('weberror', (e) => _pageErrors.push(e.error().stack ?? String(e.error())))
      await seedSession(ctx, session)
      return ctx.newPage()
    })
    for (const ctx of contexts) await ctx.close()
  },
})

/* ── 화면 조작 ────────────────────────────────────────────────────────── */

/** 표면 이름 — 레일 라벨(`SCREENS`) 또는 레일 밖 이름(`OFF_RAIL_LABEL`). 정본은 `src/lib/screens.ts`. */
export function surfaceLabel(id: ScreenId): string {
  return SCREENS.find((s) => s.id === id)?.label ?? OFF_RAIL_LABEL[id] ?? id
}

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** 좌측 레일(`<nav aria-label="표면">`). */
export function rail(page: Page): Locator {
  return page.getByRole('navigation', { name: '표면' })
}

/**
 * 레일의 표면 버튼. 라벨로 **시작하는** 이름으로 찾는다 — 코딩 세션은 브라우저에서 «앱 전용» 꼬리표가
 * 이름에 붙는다. 레일을 접어도 같은 이름(`title`)으로 찾힌다.
 */
export function railItem(page: Page, id: ScreenId): Locator {
  const def = SCREENS.find((s) => s.id === id)
  if (!def) throw new Error(`«${id}» 는 레일에 없는 표면입니다 — gotoSurface 로 여세요`)
  return rail(page).getByRole('button', { name: new RegExp(`^${escapeRegExp(def.label)}`) })
}

/** 셸(레일)이 떴다 = 세션 확인이 끝나고 로그인된 화면이다. */
export async function waitForShell(page: Page): Promise<void> {
  await expect(rail(page)).toBeVisible()
}

/** 표면 하나가 터지면 `ScreenBoundary` 가 «…» 화면을 그리지 못했습니다 를 띄운다. 그게 없어야 한다. */
export async function expectNoCrash(page: Page): Promise<void> {
  await expect(page.getByRole('heading', { name: /화면을 그리지 못했습니다$/ })).toHaveCount(0)
}

/**
 * 주소로 표면을 연다 — `#/<id>` (+ `?key=WGL-1` 같은 질의). 로그인된 `page` 에서 쓴다.
 * 셸이 뜨고 화면이 터지지 않았는지까지 본다. 화면 내용은 각 시험이 기다린다.
 */
export async function gotoSurface(
  page: Page,
  id: ScreenId,
  query?: string | Record<string, string>,
): Promise<void> {
  const q = typeof query === 'string' ? query.replace(/^\?/, '') : query ? new URLSearchParams(query).toString() : ''
  await page.goto(`/#/${id}${q ? `?${q}` : ''}`)
  await waitForShell(page)
  await expectNoCrash(page)
}

/** 레일을 눌러 표면으로 간다(마우스 도달 — R-82). */
export async function openFromRail(page: Page, id: ScreenId): Promise<void> {
  await railItem(page, id).click()
  await expectSurface(page, id)
}

/**
 * 지금 그 표면에 있다 — 주소와 레일의 «현재» 표시가 함께 맞아야 한다.
 * 로그인 직후의 홈은 주소가 비어 있다(셸의 기본 표면이 `today`).
 */
export async function expectSurface(page: Page, id: ScreenId): Promise<void> {
  const hash = id === 'today' ? /(^[^#]*$)|#\/today(\?|$)/ : new RegExp(`#/${escapeRegExp(id)}(\\?|$)`)
  await expect(page).toHaveURL(hash)
  if (SCREENS.some((s) => s.id === id)) await expect(railItem(page, id)).toHaveAttribute('aria-current', 'page')
  await expectNoCrash(page)
}

/**
 * 로그인 폼에 치고 «로그인» 을 누른다. 결과는 부른 쪽이 단언한다.
 * 이 화면을 보는 시험(`entry.spec.ts`) 말고는 쓸 일이 없다 — 다른 시험은 `role`/`pageAs` 로 들어간다.
 */
export async function loginByForm(page: Page, loginId: string, password = PASSWORD): Promise<void> {
  await page.getByLabel('아이디', { exact: true }).fill(loginId)
  await page.getByLabel('비밀번호', { exact: true }).fill(password)
  await page.getByRole('button', { name: '로그인', exact: true }).click()
}

/**
 * 낭독 영역(`aria-live` · `role=status` · `role=alert`). 이 제품에는 전역 토스트가 없다 —
 * 저장·실패 안내는 화면마다 이 영역에 한 줄로 뜬다.
 */
export function liveRegions(page: Page): Locator {
  return page.locator('[aria-live], [role="status"], [role="alert"]')
}

/** 낭독 영역 어딘가에 그 말이 뜰 때까지 기다린다. */
export async function expectAnnounced(page: Page, text: string | RegExp): Promise<void> {
  await expect(liveRegions(page).filter({ hasText: text }).first()).toBeVisible()
}

/** 이름으로 대화상자를 찾는다(`role=dialog` + `aria-label`). */
export function dialog(page: Page, name: string | RegExp): Locator {
  return page.getByRole('dialog', { name })
}

/**
 * 그 API 응답을 기다린다 — 조작 **전에** 걸고, 조작 뒤에 await 한다.
 *   const saved = waitForApi(page, 'PATCH', /^\/api\/issues\/[^/]+$/)
 *   await page.getByRole('button', { name: '저장' }).click()
 *   expect((await saved).ok()).toBe(true)
 * 「잠깐 기다리기」(`waitForTimeout`) 대신 이걸 쓴다.
 */
export function waitForApi(page: Page, method: string, path: string | RegExp): Promise<Response> {
  return page.waitForResponse((r) => {
    if (r.request().method() !== method.toUpperCase()) return false
    const p = new URL(r.url()).pathname
    return typeof path === 'string' ? p === path : path.test(p)
  })
}
