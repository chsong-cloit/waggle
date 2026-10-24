/**
 * G1 표면(홈 · 내 설정 · 캘린더 · 리포트 · 릴리스) 시험이 함께 쓰는 도우미.
 *
 * `fixtures.ts` 는 고치지 않는다(다른 표면 시험이 같은 시간에 쓴다). 여기서 그 `test` 를
 * **한 겹 더 넓혀** 쓴다 — 가져오는 쪽은 `./helpers/g1.ts` 의 `test`·`expect` 를 쓴다.
 *
 * ── 새 계정(`account`) ──────────────────────────────────────────────────
 * 공유 계정(admin·lead·member)의 내 설정(이름·테마·홈 순서·AI 키·비밀번호·MCP)을 바꾸면,
 * 같은 시간에 도는 다른 시험(레일 아래칸의 이름을 보는 `entry.spec.ts` 등)이 흔들린다.
 * README 규칙 7 대로 **계정이 필요하면 새로 만든다** — 관리자가 `POST /api/members` 로 만들고,
 * 그 초대로 본인이 비밀번호를 정한다(`POST /api/auth/accept-invite`, 화면 밖의 길과 같다).
 * 시험이 끝나면 그 계정을 **끈다**(지우는 길은 없다 — 과거 담당이 누구였는지 남아야 해서).
 * 새 계정은 «나를 기다리는 것»·«내 이슈»가 비어 있어서 홈의 빈 상태를 남의 데이터 없이 본다.
 *
 * ── 응답 바꿔 끼우기(`patchJson` · `failWith` · `goOffline`) ───────────────
 * 섹션 오류·AI 미연결·오프라인·«진행 중 스프린트 없음»처럼 **팀 전체가 같이 보는 상태**는
 * 시험이 서버를 그렇게 만들 수 없다(만들면 남의 시험이 깨진다). 그 상태만 그 페이지의 응답을
 * 바꿔 끼워 화면이 어떻게 말하는지 본다. 서버가 실제로 내는 모양을 받아서 칸만 고친다.
 */
import type { Locator, Page, Route } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { test as base, expect, uniqueTag, WaggleApi, type Role, type Session } from '../fixtures.ts'

export { expect }

/* ── 새 계정 ─────────────────────────────────────────────────────────── */

export interface Account {
  session: Session
  api: WaggleApi
  id: string
  loginId: string
  name: string
  /** 이 시험이 정한 비밀번호 — 비밀번호 바꾸기 시험만 쓴다. */
  password: string
}

interface G1Fixtures {
  /** 이 시험만의 새 계정. 끝나면 끈다. */
  account: (role?: Role, opts?: { name?: string }) => Promise<Account>
  /** 시험이 끝날 때 거꾸로 돌릴 정리(일정·스프린트 지우기 등). 실패해도 다음 정리로 간다. */
  cleanup: (fn: () => Promise<unknown>) => void
}

export const test = base.extend<G1Fixtures>({
  account: async ({ request, api }, use) => {
    const made: Account[] = []
    await use(async (role = 'member', opts = {}) => {
      const suffix = uniqueTag()
      const loginId = `g1-${suffix}`
      const name = opts.name ?? `시험${suffix.slice(0, 4)}`
      const created = await api.admin.ok<{ member: { id: string }; invite: { token: string } }>(
        'POST', '/api/members', { loginId, name, role },
      )
      // 시험 값이다 — 이 계정은 시험이 끝나면 꺼진다.
      const password = `g1-${randomUUID()}`
      const res = await request.post('/api/auth/accept-invite', { data: { token: created.invite.token, password } })
      const body = await res.json().catch(() => null)
      if (!res.ok() || !body?.token) throw new Error(`초대 받기 실패 ${res.status()} ${JSON.stringify(body)}`)
      const me = await request.get('/api/me', { headers: { authorization: `Bearer ${body.token}` } })
      const meBody = await me.json()
      const session: Session = {
        role,
        token: body.token,
        user: { id: meBody.user.id, loginId, name: meBody.user.name, role },
        projectId: meBody.projectId,
      }
      const acc: Account = { session, api: new WaggleApi(request, session), id: created.member.id, loginId, name, password }
      made.push(acc)
      return acc
    })
    for (const a of made) await api.admin.call('PATCH', `/api/members/${a.id}`, { active: false })
  },

  cleanup: async ({}, use) => {
    const fns: Array<() => Promise<unknown>> = []
    await use((fn) => { fns.push(fn) })
    for (const fn of fns.reverse()) await fn().catch(() => undefined)
  },
})

/* ── 응답 바꿔 끼우기 ─────────────────────────────────────────────────── */

/** 시험이 끝나 페이지가 닫히는 중에 들어온 요청의 오류 — 버린다. */
const ENDING = /disposed|closed|Target page|Test ended/i

const pathIs = (path: string | RegExp) => (url: URL) =>
  typeof path === 'string' ? url.pathname === path : path.test(url.pathname)

/** 서버가 준 JSON 을 받아 `mutate` 로 고쳐 돌려준다. 다른 메서드는 그대로 지나간다. */
export async function patchJson(
  page: Page,
  path: string | RegExp,
  mutate: (body: any) => any,
  method = 'GET',
): Promise<void> {
  await page.route(pathIs(path), async (route: Route) => {
    if (route.request().method() !== method) return route.fallback()
    try {
      const res = await route.fetch()
      const body = await res.json()
      await route.fulfill({ response: res, json: mutate(body) })
    } catch (e) {
      // 시험이 끝나 페이지가 닫히는 중에 들어온 요청(다른 표면으로 옮겨 간 뒤 등)은 버린다.
      if (ENDING.test(String(e))) return
      throw e
    }
  })
}

/** 그 요청을 서버 오류 모양(`ApiError`)으로 실패시킨다. */
export async function failWith(
  page: Page,
  path: string | RegExp,
  status: number,
  body: { code: string; message: string; detail?: unknown },
  method = 'GET',
): Promise<void> {
  await page.route(pathIs(path), async (route: Route) => {
    if (route.request().method() !== method) return route.fallback()
    await route.fulfill({ status, json: body }).catch((e) => { if (!ENDING.test(String(e))) throw e })
  })
}

/** 그 요청을 연결 끊김으로 떨어뜨린다 — 화면의 «오프라인» 판정(`ApiError.status === 0`)이 선다. */
export async function goOffline(page: Page, path: string | RegExp): Promise<void> {
  await page.route(pathIs(path), (route: Route) =>
    route.abort('connectionrefused').catch((e) => { if (!ENDING.test(String(e))) throw e }))
}

/* ── 찾기 ────────────────────────────────────────────────────────────── */

/**
 * 제목(h2)으로 `<section>` 을 찾는다.
 *
 * ⚠ 임시 찾기 — 홈의 섹션에는 접근성 이름(`aria-labelledby`)이 없어 `getByRole('region')` 으로
 * 잡히지 않는다(보고함). 그래서 태그 + 제목으로 좁힌다.
 */
export function sectionByHeading(page: Page, name: string): Locator {
  return page.locator('section').filter({ has: page.getByRole('heading', { level: 2, name, exact: true }) })
}

/**
 * 그 요소에 포커스가 갈 때까지 Tab 을 누른다 — 마우스 없이 닿는지(R-82).
 * 지금 포커스(없으면 문서 첫머리)에서 앞으로만 간다. 대상이 지금 포커스보다 앞에 있으면 닿지 못한다.
 */
export async function tabUntil(page: Page, target: Locator, max = 80): Promise<void> {
  for (let i = 0; i < max; i++) {
    if (await target.evaluate((el) => el === document.activeElement).catch(() => false)) return
    await page.keyboard.press('Tab')
  }
  throw new Error(`Tab ${max}번 안에 닿지 못했습니다`)
}

/** 지금 포커스가 문서 몸통(아무 데도 아님)에 떨어져 있는가. */
export async function focusIsLost(page: Page): Promise<boolean> {
  return page.evaluate(() => !document.activeElement || document.activeElement === document.body)
}

/* ── 날짜 ────────────────────────────────────────────────────────────── */

const DAY = 86_400_000

/**
 * UTC 날짜 `YYYY-MM-DD`.
 *
 * **리포트 시험만 쓴다** — 리포트 서버는 지표의 하루를 아직 UTC 로 자른다(`report-release.service.ts`
 * burndown · throughput · cfd · events 가 `toISOString().slice(0, 10)`). 시험이 서버와 같은 자로 재야
 * 한국 09:00(UTC 자정) 앞뒤로 흔들리지 않는다. 홈·캘린더는 사람의 시간대로 자르므로 `localDay` 를 쓴다.
 */
export function utcDay(offsetDays = 0, from = new Date()): string {
  return new Date(from.getTime() + offsetDays * DAY).toISOString().slice(0, 10)
}

/**
 * 시험 브라우저의 시간대 — `playwright.config.ts` 의 `timezoneId`(박지 않는다 — 설정에서 읽는다).
 * 홈의 «오늘»·캘린더의 날짜·시각은 이 시간대로 그려지고, 홈은 이 이름을 서버에 실어 보낸다.
 */
export function testTimeZone(): string {
  try {
    const tz = (test.info().project.use as { timezoneId?: string }).timezoneId
    if (tz) return tz
  } catch { /* 시험 밖에서 불렀다 */ }
  return Intl.DateTimeFormat().resolvedOptions().timeZone
}

/** 시험 시간대의 날짜 `YYYY-MM-DD` — 화면이 «오늘»로 보는 날. */
export function localDay(offsetDays = 0, from = new Date(), tz = testTimeZone()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' })
    .format(new Date(from.getTime() + offsetDays * DAY))
}

/** 그 순간 그 시간대가 UTC 보다 몇 ms 앞서 있나. */
function offsetMs(at: number, tz: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(new Date(at))
  const n = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0)
  return Date.UTC(n('year'), n('month') - 1, n('day'), n('hour') % 24, n('minute'), n('second')) - (at - (at % 1000))
}

/**
 * 시험 시간대의 벽시계(`YYYY-MM-DD` · `HH:MM`) → 그 순간의 ISO(UTC).
 * 사람이 «2031-05-20 14:00» 에 만든 일정을 API 로 만들 때 — 화면이 같은 순간으로 그린다.
 */
export function zonedIso(ymd: string, hm = '00:00', tz = testTimeZone()): string {
  const [y, m, d] = ymd.split('-').map(Number)
  const [hh, mm] = hm.split(':').map(Number)
  const guess = Date.UTC(y!, m! - 1, d!, hh!, mm!)
  const first = guess - offsetMs(guess, tz)
  return new Date(guess - offsetMs(first, tz)).toISOString()
}

/** 그 순간의 시험 시간대 날짜 — 서버가 돌려준 시각이 «어느 날» 인지. */
export function localDayOf(iso: string, tz = testTimeZone()): string {
  return localDay(0, new Date(iso), tz)
}

/**
 * 남의 데이터와 겹치지 않을 먼 날 하나 — 2031~2033년의 8~22일 사이에서 고른다.
 * 달 보기에서 그 날이 늘 «이번 달»이고, 남의 시험이 같은 날에 일정을 쌓을 일이 거의 없다.
 * `noon` 은 **시험 시간대로** 그날 정오다(브라우저 시계를 세울 때).
 */
export function farDay(): { y: number; m: number; d: number; ymd: string; noon: Date } {
  const n = parseInt(randomUUID().replace(/-/g, '').slice(0, 8), 16)
  const y = 2031 + (n % 3)
  const m = 1 + (Math.floor(n / 3) % 12)
  const d = 8 + (Math.floor(n / 36) % 15)
  const ymd = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
  return { y, m, d, ymd, noon: new Date(zonedIso(ymd, '12:00')) }
}

/** `YYYY-MM-DD` 에 날을 더한다(UTC). */
export function addDays(ymd: string, n: number): string {
  return new Date(new Date(`${ymd}T00:00:00.000Z`).getTime() + n * DAY).toISOString().slice(0, 10)
}

/* ── 일 만들기 ───────────────────────────────────────────────────────── */

/** 이슈 칸 고치기 — 서버는 읽은 판(`version`)을 요구한다. */
export async function patchIssue(api: WaggleApi, id: string, patch: Record<string, unknown>): Promise<any> {
  const cur = await api.ok('GET', `/api/issues/${id}`)
  return api.ok('PATCH', `/api/issues/${id}`, { ...patch, version: cur.version })
}

/**
 * 그 범주(todo/doing/done)의 첫 상태로 옮긴다 — 상태 이름을 박지 않는다(A-13).
 * 정의된 전이가 막으면(워크플로를 남이 바꿨을 때) 사유를 대는 예외 전이로 간다.
 */
export async function moveToCategory(api: WaggleApi, id: string, category: 'todo' | 'doing' | 'done'): Promise<string> {
  const statuses: Array<{ id: string; category: string; order: number }> = await api.statuses()
  const to = [...statuses].sort((a, b) => a.order - b.order).find((s) => s.category === category)
  if (!to) throw new Error(`«${category}» 범주 상태가 없습니다`)
  const cur = await api.ok('GET', `/api/issues/${id}`)
  const plain = await api.call('POST', `/api/issues/${id}/transition`, { to: to.id, version: cur.version })
  if (plain.ok) return to.id
  const again = await api.ok('GET', `/api/issues/${id}`)
  await api.ok('POST', `/api/issues/${id}/transition`, {
    to: to.id, version: again.version, override: { reason: 'UI E2E 재료' },
  })
  return to.id
}

/** 그 범주 상태의 이름 — 화면에 뜨는 상태 이름을 단언할 때. */
export async function statusName(api: WaggleApi, category: 'todo' | 'doing' | 'done'): Promise<string> {
  const statuses: Array<{ name: string; category: string; order: number }> = await api.statuses()
  const s = [...statuses].sort((a, b) => a.order - b.order).find((x) => x.category === category)
  if (!s) throw new Error(`«${category}» 범주 상태가 없습니다`)
  return s.name
}

/* ── 테마 ────────────────────────────────────────────────────────────── */

/**
 * 라이트·다크 둘 다에서 화면이 그려지는지 가볍게 본다 — 셸이 뜨고, 터지지 않고,
 * `html.dark` 가 바뀌고, 레일 바탕과 제목 글자색이 같지 않다(글자가 바탕에 묻히지 않는다).
 * 테마 «시스템»인 계정으로 연다(새 계정의 기본값).
 */
export async function expectBothThemesRender(page: Page, open: () => Promise<void>, heading: Locator): Promise<void> {
  const seen: Record<string, string> = {}
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme })
    await open()
    await expect(heading).toBeVisible()
    await expect.poll(() => page.locator('html').evaluate((e) => e.classList.contains('dark'))).toBe(scheme === 'dark')
    await expect(page.getByRole('heading', { name: /화면을 그리지 못했습니다$/ })).toHaveCount(0)
    const colors = await heading.evaluate((h) => {
      const nav = document.querySelector('nav[aria-label="표면"]')
      return { bg: nav ? getComputedStyle(nav).backgroundColor : '', fg: getComputedStyle(h).color }
    })
    expect(colors.fg, `${scheme}: 제목 글자색이 레일 바탕과 같습니다`).not.toBe(colors.bg)
    seen[scheme] = colors.bg
  }
  expect(seen.light, '라이트·다크의 바탕이 같습니다 — 테마가 칠해지지 않았습니다').not.toBe(seen.dark)
}
