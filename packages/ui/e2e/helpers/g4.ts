/**
 * G4 도우미 — **세션 두 화면**(`code-session` · `doc-session`)이 같이 쓰는 것.
 *
 * 두 화면은 뼈대 하나(`src/components/session-frame.tsx`)를 나눠 쓴다 — 세션 목록(`nav «내 세션»`)·
 * 입력(`combobox «세션 입력»`)·판 토글(`«{판} 판 열기/닫기»`)·열린 판(`region «{판} 판»`)이 두 화면에서
 * 같은 이름이다. 그래서 찾는 법도 한 벌로 둔다.
 *
 * 공용 `fixtures.ts` 는 다른 표면 시험도 같이 고치므로 건드리지 않고, 여기 덧붙인다.
 */
import type { Locator, Page, Request } from '@playwright/test'
import { expect, gotoSurface, type WaggleApi } from '../fixtures.ts'

export const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/* ── 자리 ─────────────────────────────────────────────────────────────── */

/** 왼쪽 세션 목록 — `<nav aria-label="내 세션">`. 레일(`nav «표면»`)과 다른 길잡이다. */
export function sessionList(page: Page): Locator {
  return page.getByRole('navigation', { name: '내 세션' })
}

/** 목록 머리의 «새 세션». 앞의 `+` 는 낭독에서 빠진다. */
export function newSessionButton(page: Page): Locator {
  return sessionList(page).getByRole('button', { name: '새 세션', exact: true })
}

/**
 * 세션 한 줄 — 이름에 제목이 **들어 있는** 행. 행 이름에는 도는 중 낭독(«도는 중 — », 두 화면 같은 말),
 * 에픽 이름(문서 세션), «닫힘» 이 함께 붙는다.
 */
export function sessionRow(page: Page, title: string): Locator {
  return sessionList(page).getByRole('button', { name: new RegExp(escapeRegExp(title)) })
}

/** 입력 칸 — 두 화면 모두 `combobox «세션 입력»`(`/` 메뉴를 거느린다). */
export function composer(page: Page): Locator {
  return page.getByRole('combobox', { name: '세션 입력' })
}

/** 판 토글 — 열려 있으면 «{판} 판 닫기», 닫혀 있으면 «{판} 판 열기» 가 이름이다(§7). */
export function paneToggle(page: Page, label: string): Locator {
  return page.getByRole('button', { name: new RegExp(`^${escapeRegExp(label)} 판 (열기|닫기)$`) })
}

/** 열린 판 — `role=region` + «{판} 판»(§8). */
export function pane(page: Page, label: string): Locator {
  return page.getByRole('region', { name: `${label} 판` })
}

/**
 * 대화의 턴 하나 — 내가 친 말(`input`, 지시자까지 그대로)이 든 목록 항목.
 * 턴의 상태 꼬리표(«완료»·«실패»·«취소됨»)와 이유 줄, 답의 동작 버튼이 이 안에 있다.
 */
export function turnItem(page: Page, input: string): Locator {
  return page.getByRole('listitem').filter({ has: page.getByText(input, { exact: true }) })
}

/** 머리줄 제목 — `h1` 안의 버튼 이름은 «{제목} 세션 이름 바꾸기»(sr-only 꼬리) 다. */
export function titleButton(page: Page, title: string): Locator {
  return page.getByRole('button', { name: `${title} 세션 이름 바꾸기`, exact: true })
}

/** 지금 주소의 `?session=` — 시작 화면에서 보낸 뒤 그 세션 id 를 읽는다. */
export function sessionIdFromUrl(page: Page): string | null {
  const hash = new URL(page.url()).hash
  return new URLSearchParams(hash.split('?')[1] ?? '').get('session')
}

/* ── 고르기 ───────────────────────────────────────────────────────────── */

/**
 * 시작 화면의 에픽 고르기 — 버튼을 눌러 목록(listbox «에픽»)에서 그 에픽을 누른다.
 * 버튼 이름은 보이는 글 «에픽 · {제목}» 그대로라 «에픽» 으로 **시작**한다.
 */
export async function pickEpic(page: Page, scope: Locator, title: string): Promise<void> {
  const button = scope.getByRole('button', { name: /^에픽/ })
  await button.click()
  await page.getByRole('listbox', { name: '에픽' }).getByRole('option', { name: title, exact: true }).click()
  await expect(button).toContainText(`에픽 · ${title}`)
}

/**
 * 키보드로 그 요소에 닿을 때까지 Tab(또는 Shift+Tab)을 누른다 — 키보드 완주 시험용.
 * 몇 번 눌러야 하는지는 남의 데이터(레일·목록 길이)에 따라 바뀌므로 세지 않고 «닿을 때까지» 누른다.
 */
export async function tabTo(page: Page, target: Locator, { back = false, max = 60 } = {}): Promise<number> {
  await expect(target).toBeVisible()
  for (let i = 0; i < max; i++) {
    if (await target.evaluate((el) => el === document.activeElement)) return i
    await page.keyboard.press(back ? 'Shift+Tab' : 'Tab')
  }
  await expect(target).toBeFocused()
  return max
}

/* ── 열기 ─────────────────────────────────────────────────────────────── */

/**
 * 화면이 부른 API(이벤트 스트림 `/api/stream` 빼고)가 **다 돌아올 때까지** 기다리는 함수를 돌려준다.
 * 열기 **전에** 건다.
 *
 * 왜: 개발 서버는 StrictMode 라 세션 화면의 첫 읽기(`load`)가 두 번 나간다. 그 읽기에는 순서 보장이 없어서,
 * 늦게 돌아온 첫 읽기가 사람이 방금 바꾼 값(승인 방식·이름·지금 이 이슈…)을 옛 값으로 덮었다
 * (2026-10-24 «승인 방식» 시험이 한 번 그렇게 빨갛게 됐다). 화면은 이제 늦은 응답을 버린다(읽기 순번) —
 * 그래도 시험은 첫 읽기를 다 받은 뒤에 바꾼다(무엇을 보는 시험인지 흐리지 않게).
 */
export function apiSettled(page: Page): () => Promise<void> {
  // 수가 아니라 요청 자체를 든다 — 걸기 전에 나간 요청이 뒤에 끝나도(새로고침으로 끊긴 것 등) 셈이 틀어지지 않게
  const inflight = new Set<Request>()
  const counts = (r: Request) => {
    const p = new URL(r.url()).pathname
    return p.startsWith('/api/') && p !== '/api/stream'
  }
  page.on('request', (r) => { if (counts(r)) inflight.add(r) })
  page.on('requestfinished', (r) => { inflight.delete(r) })
  page.on('requestfailed', (r) => { inflight.delete(r) })
  return async () => { await expect.poll(() => inflight.size, { timeout: 20_000 }).toBe(0) }
}

/** `?session=` 으로 세션을 열고, 제목이 서고 첫 읽기가 다 돌아올 때까지 기다린다. */
export async function openSession(page: Page, surface: 'code-session' | 'doc-session', sessionId: string, title: string): Promise<void> {
  const settled = apiSettled(page)
  await gotoSurface(page, surface, { session: sessionId })
  await expect(titleButton(page, title)).toBeVisible()
  await settled()
}

/* ── 재료 · 기다리기 ─────────────────────────────────────────────────── */

/** 문서 세션 한 장의 턴들 — 화면 밖에서 턴이 끝났는지 볼 때. */
export async function docTurns(api: WaggleApi, sessionId: string): Promise<Array<{ id: string; state: string; runId: string | null; input: string }>> {
  const s = await api.ok<{ turns: Array<{ id: string; state: string; runId: string | null; input: string }> }>('GET', `/api/doc-sessions/${sessionId}`)
  return s.turns ?? []
}

/** 문서 세션에 턴을 하나 보내고 끝날 때까지 기다린다(재료 만들기 — 화면을 보는 시험의 앞 준비). */
export async function runDocTurn(api: WaggleApi, sessionId: string, input: string): Promise<{ turnId: string; runId: string }> {
  const t = await api.ok<{ turnId: string; runId: string }>('POST', `/api/doc-sessions/${sessionId}/turns`, { input })
  await expect
    .poll(async () => (await docTurns(api, sessionId)).find((x) => x.id === t.turnId)?.state, { timeout: 30_000 })
    .not.toBe('running')
  return t
}

/** 코딩 세션에 턴을 하나 보내고 끝날 때까지 기다린다 — 브라우저에는 앱이 없어 곧 실패로 끝난다. */
export async function runCodeTurn(api: WaggleApi, sessionId: string, input: string): Promise<{ turnId: string; runId: string }> {
  const t = await api.ok<{ turnId: string; runId: string }>('POST', `/api/sessions/${sessionId}/turns`, { input })
  await expect
    .poll(async () => {
      const turns = await api.ok<Array<{ id: string; state: string }>>('GET', `/api/sessions/${sessionId}/turns`)
      return turns.find((x) => x.id === t.turnId)?.state
    }, { timeout: 30_000 })
    .not.toBe('running')
  return t
}

/** 시험이 만든 작은 CSV — 데이터 파일 올리기용. */
export function csvFile(name: string, tag: string): { name: string; mimeType: string; buffer: Buffer } {
  return { name, mimeType: 'text/csv', buffer: Buffer.from(`월,매출\n1,${tag.length}\n2,7\n`, 'utf8') }
}
