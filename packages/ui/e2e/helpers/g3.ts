/**
 * G3 표면(팀 문서 · 스킬 · 실행 이력 · 조직 설정 · 프로젝트 설정) 시험이 함께 쓰는 도우미.
 *
 * `fixtures.ts` 를 고치지 않으려고 여기 둔다 — 다른 시험 묶음이 같은 시간에 그 파일을 쓴다.
 * 여기 것은 **G3 시험만** 가져다 쓴다. 모양은 `fixtures.ts` 의 무늬(던지지 않는 `call` · 던지는 `ok`)를 따른다.
 */
import {
  request as playwrightRequest,
  type APIRequestContext,
  type Locator,
  type Page,
  type Request as PwRequest,
} from '@playwright/test'
import {
  test as base,
  expect,
  gotoSurface,
  waitForApi,
  WaggleApi,
  type DocRef,
  type EpicRef,
  type Role,
  type Session,
} from '../fixtures.ts'

/* ── 에픽 하나 — 워커마다 ─────────────────────────────────────────────── */

/**
 * G3 시험이 만드는 문서는 **이 에픽에** 넣는다.
 *
 * 「전체 공통」 팀 문서로 올리면 다른 시험의 AI 맥락(문서 세션 · 이슈 AI)에 그 문서가 한 줄씩
 * 실리고, 스텁의 `[[EXPAND:D1]]` 이 가리키는 문서가 바뀔 수 있다. 에픽 범위로 두면
 * 그 에픽의 세션에만 실린다(`docScopeWhere`). 에픽은 워커마다 하나만 만든다 — 시험마다 만들면
 * 에픽 목록이 실행마다 수십 개씩 불어난다.
 */
export const test = base.extend<object, { g3Epic: EpicRef }>({
  g3Epic: [
    async ({ sessions }, use, workerInfo) => {
      const request = await playwrightRequest.newContext({ baseURL: workerInfo.project.use.baseURL })
      const epic = await new WaggleApi(request, sessions.lead).createEpic({
        title: `G3 시험 에픽 ${randomSuffix()}`,
        description: 'G3 UI 시험이 만드는 문서를 담는 에픽입니다.',
      })
      await request.dispose()
      await use(epic)
    },
    { scope: 'worker' },
  ],
})

export { expect }

/**
 * `*.global.spec.ts` 용 — 예전에는 여기서 시험 하나씩 잠갔다(`.auth/g3-global.lock`).
 * 지금은 `fixtures.ts` 의 `_globalLock` 이 global 프로젝트 워커 전부를 잠근다(`global-lock.ts`) — 이름만 남긴다.
 */
export const testGlobal = test

function randomSuffix(): string {
  return Math.random().toString(16).slice(2, 10)
}

/* ── 문서 ─────────────────────────────────────────────────────────────── */

/** 문서 한 장을 주소로 연다(`#/knowledge?doc=…`) — 머리의 «← 팀 문서» 가 뜰 때까지. */
export async function openDoc(page: Page, docId: string): Promise<void> {
  // 문서 한 장은 받은 응답으로 본문 칸을 통째로 다시 채운다 — 처음 읽기(StrictMode 두 번)가 다 끝난 뒤에 손댄다.
  trackApi(page)
  await gotoSurface(page, 'knowledge', { doc: docId })
  await expect(page.getByRole('button', { name: '← 팀 문서', exact: true })).toBeVisible()
  await apiSettled(page)
}

/** 문서 머리의 상태 배지 — 머리줄(`banner`)과 옆 칸에 같은 배지가 둘 있다. 머리줄 것을 본다. */
export function docBadge(page: Page): Locator {
  return page.getByRole('main').locator('header').first()
}

/** 올리기·파일 바꾸기에 싣는 파일 — 화면이 보내는 모양(이름 · 형식 · base64)과 같다. */
export function docFile(filename: string, text: string, mimeType = 'text/plain') {
  return { filename, mimeType, contentBase64: Buffer.from(text, 'utf8').toString('base64') }
}

/**
 * **파일로 올린 문서** — 그 파일이 곧 문서다(`POST /api/docs { file }`). 제목을 비우면 파일 이름에서 확장자를 뗀 것이
 * 제목이 되고, 본문은 파일에서 읽은 글이다. 글 파일(`.txt` · `.md`)만 쓴다 — 격리 실행기 없이 읽힌다.
 */
export async function fileDoc(
  author: WaggleApi,
  input: { filename: string; text: string; title?: string; epicId?: string; state?: 'personal' | 'team' },
): Promise<DocRef & { file?: { filename: string; readable: boolean; partial: boolean } }> {
  return author.ok('POST', '/api/docs', {
    ...(input.title ? { title: input.title } : {}),
    ...(input.epicId ? { epicId: input.epicId } : {}),
    state: input.state ?? 'personal',
    file: docFile(input.filename, input.text),
  })
}

/** 문서의 자리를 바꾼다(개인 ↔ 팀) — 화면의 «팀 문서로 올리기» · «개인 문서로 돌리기» 와 같은 길. 작성자만 된다. */
export async function moveDoc(author: WaggleApi, docId: string, state: 'personal' | 'team') {
  const now = await author.getDoc(docId)
  return author.ok('PATCH', `/api/docs/${docId}`, { state, version: now.version })
}

/** 본문을 바꾼다 — 화면이 쓰는 `PATCH /api/docs/:id` 와 같은 길(판을 함께 보낸다). 팀 문서면 그 자리에서 새 게시본이 선다. */
export async function editDocBody(author: WaggleApi, docId: string, content: string) {
  const now = await author.getDoc(docId)
  return author.ok('PATCH', `/api/docs/${docId}`, { content, version: now.version })
}

/* ── 실행 이력 · 감사 ─────────────────────────────────────────────────── */

/**
 * 감사 표에서 **그 대상의 줄들**. 대상 칸은 `종류 · id 끝 6자리` 로 그려진다(`trace.tsx`).
 * 남의 기록과 섞이지 않게 내가 만든 대상의 id 로만 고른다.
 */
export function auditRows(page: Page, targetKind: string, targetId: string): Locator {
  return page.getByRole('row').filter({ hasText: `${targetKind} · ${targetId.slice(-6)}` })
}

/** 감사 표의 줄 가운데 행위 칸이 정확히 그 이름표인 것. */
export function auditRowWith(page: Page, targetKind: string, targetId: string, label: string): Locator {
  return auditRows(page, targetKind, targetId).filter({ has: page.getByRole('cell', { name: label, exact: true }) })
}

/** 실행 이력 → «전체 기록» 을 연다(팀장·관리자). */
export async function openAudit(page: Page): Promise<void> {
  await gotoSurface(page, 'trace')
  const loaded = waitForApi(page, 'GET', '/api/audit')
  await page.getByRole('group', { name: '보기' }).getByRole('button', { name: '전체 기록', exact: true }).click()
  expect((await loaded).ok()).toBe(true)
  await expect(page.getByRole('columnheader', { name: '행위', exact: true })).toBeVisible()
}

/**
 * 실행 목록에서 **입력값에 그 글이 든 실행**을 연다.
 *
 * 목록 줄은 «종류 · 시각 · 상태» 뿐이라 남의 실행과 구별되지 않는다. 그래서 위치로 고르지 않고
 * 하나씩 열어 「입력값」에 내 꼬리표가 있는지 본다. 누른 직후에는 앞 실행의 상세가 한 장면 남아 있어서,
 * 줄이 «현재» 가 된 뒤 잠깐(1.5초) 그 글이 뜨는지 지켜보고 안 뜨면 다음 줄로 간다.
 */
export async function openRunWithInput(page: Page, needle: string, max = 25): Promise<void> {
  const items = page.getByRole('main').getByRole('listitem').getByRole('button')
  await expect(items.first()).toBeVisible()
  const n = Math.min(await items.count(), max)
  const input = runSection(page, '입력값').getByText(needle)
  for (let i = 0; i < n; i++) {
    const item = items.nth(i)
    await item.click()
    await expect(item).toHaveAttribute('aria-current', 'page')
    const found = await expect.poll(() => input.count(), { timeout: 1_500 }).toBeGreaterThan(0).then(() => true, () => false)
    if (found) return
  }
  throw new Error(`실행 목록 앞 ${n}건 가운데 입력값에 «${needle}» 이 든 실행이 없습니다`)
}

/** 실행 상세의 한 절(머리 `h3`). 절에는 이름이 없어 머리로 고른다. */
export function runSection(page: Page, title: string | RegExp): Locator {
  return page.locator('section').filter({ has: page.getByRole('heading', { level: 3, name: title }) })
}

/**
 * 문서 세션에서 턴 하나를 돌리고 끝날 때까지 기다린다 — 근거(문서 절)가 실린 실행이 하나 생긴다.
 * 턴은 worker 가 돈다(`v2-core.e2e.mjs` 의 `runTurn` 과 같은 길). 끝나지 않으면 worker 가 살아 있는지 본다.
 */
export async function runDocTurn(who: WaggleApi, sessionId: string, input: string): Promise<{ runId: string; state: string }> {
  const t = await who.ok<{ turnId: string; runId: string }>('POST', `/api/doc-sessions/${sessionId}/turns`, { input })
  let state = 'running'
  await expect.poll(async () => {
    const got = await who.ok<{ turns?: Array<{ id: string; state: string }> }>('GET', `/api/doc-sessions/${sessionId}`)
    state = got.turns?.find((x) => x.id === t.turnId)?.state ?? 'running'
    return state
  }, { timeout: 30_000, message: '문서 세션 턴이 끝나지 않습니다 — E2E 스택의 worker 가 살아 있는지 보세요' }).toMatch(/^(done|failed|cancelled)$/)
  return { runId: t.runId, state }
}

/* ── 스킬 ─────────────────────────────────────────────────────────────── */

export interface SkillStep { title: string; grounds?: string[]; ask?: string; check?: string }

/** 스킬을 만들고(필요하면) 판 하나를 얹는다. 지울 때는 `deleteSkill`. */
export async function makeSkill(
  who: WaggleApi,
  input: { name: string; descript?: string; steps?: SkillStep[]; body?: string },
): Promise<{ id: string; name: string }> {
  const s = await who.ok<{ id: string; name: string }>('POST', '/api/skills', { name: input.name, descript: input.descript ?? '' })
  if (input.steps || input.body) {
    await who.ok('POST', `/api/skills/${s.id}/versions`, { steps: input.steps ?? [], body: input.body ?? '' })
  }
  return s
}

/** 정리 — 배포돼 있으면 관리자가 먼저 내린다. 이미 없으면 조용히 넘어간다. */
export async function deleteSkill(owner: WaggleApi, skillId: string, admin?: WaggleApi): Promise<void> {
  if (admin) await admin.call('DELETE', `/api/skills/${skillId}/publish`)
  await owner.call('DELETE', `/api/skills/${skillId}`)
}

/** 그 사람이 가진 스킬 가운데 이름이 맞는 것(가져오기·복제로 생긴 것을 정리할 때). */
export async function ownedSkillsNamed(who: WaggleApi, name: string): Promise<Array<{ id: string; name: string }>> {
  const all = await who.ok<Array<{ id: string; name: string; ownerId: string }>>('GET', '/api/skills')
  return all.filter((s) => s.name === name && s.ownerId === who.session?.user.id)
}

/** 스킬 화면에서 이름으로 찾아 연다 — 출처 묶음이 접혀 있어 «스킬 찾기» 로 편다. */
export async function openSkillFromList(page: Page, name: string): Promise<void> {
  await page.getByRole('textbox', { name: '스킬 찾기' }).fill(name)
  await page.getByRole('navigation', { name: '스킬' }).getByRole('button', { name, exact: true }).click()
  await expect(page.getByRole('heading', { level: 1, name, exact: true })).toBeVisible()
}

/* ── 시험용 계정 ──────────────────────────────────────────────────────── */

export const TEST_PASSWORD = 'g3-ui-시험-비밀번호'

/**
 * 관리자가 **새 계정**을 만들고, 초대를 받아 비밀번호를 정한 세션까지 돌려준다.
 * 시드 계정 셋은 다른 시험이 다 쓰므로 역할·사용 여부를 바꾸는 시험은 이 계정으로만 한다.
 * 초대 수락이 세션을 열어 주므로 로그인 시도(시도 제한에 걸리는)를 쓰지 않는다.
 */
export async function createTestMember(
  admin: WaggleApi,
  request: APIRequestContext,
  tag: string,
  role: Role = 'member',
): Promise<{ id: string; loginId: string; name: string; session: Session }> {
  const loginId = `g3-${tag}`
  const name = `시험 ${tag}`
  const made = await admin.ok<{ member: { id: string; loginId: string; name: string }; invite: { token: string } }>(
    'POST', '/api/members', { loginId, name, role },
  )
  const anon = new WaggleApi(request, null)
  const accepted = await anon.ok<{ token: string; user: Session['user'] }>(
    'POST', '/api/auth/accept-invite', { token: made.invite.token, password: TEST_PASSWORD },
  )
  const me = await new WaggleApi(request, { role, token: accepted.token, user: accepted.user, projectId: '' }).me()
  return { id: made.member.id, loginId, name, session: { role, token: accepted.token, user: accepted.user, projectId: me.projectId } }
}

/* ── 프로젝트 설정 되돌리기 ──────────────────────────────────────────── */

interface StatusRow { id: string; name: string; category: string; order: number }

/**
 * 상태 집합을 **시험 전 모양으로** 되돌린다 — 시험 중에 더한 상태는 지우고(그 상태의 이슈는
 * 같은 범주의 원래 상태로 옮긴다), 바꾼 이름·범주·순서는 원래대로.
 */
export async function restoreStatuses(lead: WaggleApi, original: StatusRow[]): Promise<void> {
  const projectId = lead.session!.projectId
  const now: StatusRow[] = await lead.statuses()
  const keep = new Set(original.map((s) => s.id))
  const moveTo: Record<string, string> = {}
  for (const s of now) {
    if (keep.has(s.id)) continue
    const target = original.find((o) => o.category === s.category) ?? original[0]
    moveTo[s.id] = target.id
  }
  const same = now.length === original.length
    && now.every((s) => {
      const o = original.find((x) => x.id === s.id)
      return o && o.name === s.name && o.category === s.category && o.order === s.order
    })
  if (same) return
  const project = await lead.project()
  await lead.ok('PUT', `/api/projects/${projectId}/statuses`, {
    statuses: original.map((s) => ({ id: s.id, name: s.name, category: s.category, order: s.order })),
    version: project.version,
    moveTo,
  })
}

/* ── 화면이 받기를 마칠 때까지 ───────────────────────────────────────── */

const tracked = new WeakMap<Page, { inflight: Set<PwRequest>; last: number }>()

/**
 * 이 탭의 API 요청을 센다(이벤트 스트림 `/api/stream` 은 뺀다). `apiSettled` 와 짝이다 — 화면을 열기 **전에** 건다.
 *
 * 왜 필요한가: 개발 서버의 화면은 `StrictMode` 라 처음 읽기가 두 번 돌고, 설정 탭 몇 개(상태 · 화면 배치)는 받은 응답으로
 * 표를 통째로 다시 채운다. 첫 응답으로 표가 서자마자 고치면, 늦게 온 두 번째 응답이 고친 것을 덮는다(시험이 사람보다 빠를 때만).
 */
export function trackApi(page: Page): void {
  if (tracked.has(page)) return
  const st = { inflight: new Set<PwRequest>(), last: Date.now() }
  const isApi = (r: PwRequest) => {
    const p = new URL(r.url()).pathname
    return p.startsWith('/api/') && p !== '/api/stream'
  }
  page.on('request', (r) => { if (isApi(r)) { st.inflight.add(r); st.last = Date.now() } })
  const done = (r: PwRequest) => { if (st.inflight.delete(r)) st.last = Date.now() }
  page.on('requestfinished', done)
  page.on('requestfailed', done)
  tracked.set(page, st)
}

/** 도는 요청이 없고 마지막 요청이 끝난 지 `quietMs` 가 지났다 — 받은 것으로 화면을 다 그렸다. */
export async function apiSettled(page: Page, quietMs = 300): Promise<void> {
  const st = tracked.get(page)
  if (!st) throw new Error('apiSettled 전에 trackApi(page) 를 거세요')
  await expect.poll(() => st.inflight.size === 0 && Date.now() - st.last >= quietMs, {
    timeout: 15_000, intervals: [100], message: '화면의 API 요청이 끝나지 않습니다',
  }).toBe(true)
}

/** 화면이 쓰는 저장 버튼 — 탭마다 «저장» 이 하나씩 있다. */
export function saveButton(page: Page): Locator {
  return page.getByRole('button', { name: '저장', exact: true })
}
