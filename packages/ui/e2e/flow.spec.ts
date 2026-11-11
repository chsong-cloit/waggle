import type { Page, Route } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { expectSurface, gotoSurface, openFromRail, waitForApi, type WaggleApi } from './fixtures.ts'
import {
  test,
  expect,
  expectBothThemesRender,
  failWith,
  goOffline,
  moveToCategory,
  patchIssue,
  patchJson,
  statusName,
  tabUntil,
  utcDay,
} from './helpers/g1.ts'

/**
 * `flow` — 리포트(옛 이름 «흐름»). 기획서가 없다(`docs-v2/06-screens/` 에 없음).
 * 출처는 SURFACES §3.11(남은 양 추이 · 상태별 정체 · 처리량 · 꺾인 구간 → 그 시점의 사건 · 스프린트 간 비교 ·
 * «회고 초안» · 평가·해석 금지 · 개인별 집계 금지) · `design-system/screens/flow/README.md`(Flow1~4) · 화면 `src/screens/flow.tsx`.
 *
 * 스프린트는 팀장이 API 로 **«계획» 상태로만** 만든다 — 시작하면 모든 시험의 보드·홈이 바뀐다.
 * 남은 양 추이는 계획 스프린트도 시작일부터 날마다 센다(`report-release.service.ts` burndown).
 * 시험이 끝나면 담은 이슈를 보관하고 스프린트를 지운다.
 *
 * 날짜는 `utcDay` 로 짓는다 — 리포트 서버는 지표의 하루를 아직 UTC 로 자른다(`helpers/g1.ts` utcDay 머리말).
 *
 * ── 출처 → 시험 ────────────────────────────────────────────────────────
 *  레일 도달 · 단축키 `g f`                               → 「레일 «리포트» 로 들어오고 …」
 *  Flow4 데이터 부족 — 빈 차트를 그리지 않는다              → 「비교할 데이터가 없으면 …」
 *  Flow2 지표 탭 전환(탭 목록 · ←→)                        → 「탭을 누르면 …」
 *  §3.11 남은 양 추이(R-67) · 크기 미입력 고지              → 「남은 양 — …」
 *  §3.11 꺾인 구간 → 그 시점의 사건(이슈 추가·되돌아간 카드) → 「그래프의 점(표의 남은 양)을 누르면 그날 있었던 일 …」
 *  §3.11 처리량(R-68)                                      → 「처리량 — …」
 *  §3.11 상태별 정체(R-69)                                 → 「상태별 정체 — …」
 *  §3.11 스프린트 간 비교(R-70)                            → 「스프린트 비교 — …」
 *  §3.11 «회고 초안» · 평가·해석 금지(Flow3)               → 「회고 초안 — …」
 *  §3.11 비책임 — 개인별 집계 금지                         → 「개인별 집계가 없다 …」
 *  에픽 리포트(화면 코드 · R-105)                          → 「에픽 — …」
 *  내보내기(화면 코드 · contracts ReportExportInput)       → 「«내보내기» 는 …」 · 「내보낸 CSV 는 표 모양이다…」 · 「내보내기는 고른 스프린트의 숫자를 담는다」 · 서버 E2E ⑰
 *  스프린트 바꾸기(화면 코드)                              → 「스프린트를 바꾼 뒤 늦게 온 앞 스프린트의 지표가 …」
 *  프로젝트 범위(projectId)                                → 「…요청마다 프로젝트가 실린다」(점 시험 안) · 서버 E2E ⑰
 *  오류 · 저하                                             → 「불러오지 못하면 …」 · 「연결이 끊기면 …」
 *  키보드(R-82)                                            → 「탭을 누르면 … 키보드로도」 · 「남은 양 … 표의 단추로 닿는다」(점 시험 안)
 *  라이트/다크                                             → 「라이트·다크 둘 다에서 리포트가 그려진다」
 *
 * ── 자동화하지 않은 것 ────────────────────────────────────────────────
 *  «추이가 꺾인 구간 표식»(SURFACES §3.11) — 화면에 꺾임 표식이 없다(점마다 누를 수 있을 뿐). 보고했다.
 *  R-115 초과 구간 · R-129 구획 집계 · R-130 버전 번다운 — 화면에 그 탭이 없다(`flow.tsx` TABS 다섯).
 *  닫힌 스프린트가 있을 때의 비교 — 스프린트를 닫으려면 시작해야 한다(모든 시험의 보드가 바뀐다).
 */

const heading = (page: Page) => page.getByRole('heading', { level: 1, name: '리포트', exact: true })
const tabs = (page: Page) => page.getByRole('tablist', { name: '지표' })
const tab = (page: Page, name: string) => tabs(page).getByRole('tab', { name, exact: true })
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

interface Made {
  sprint: { id: string; name: string; startsOn: string; endsOn: string }
  issues: Array<{ id: string; key: string; title: string }>
}

/**
 * 스프린트 하나와 그 안의 이슈들. `sizes[i] === null` 이면 크기를 안 적는다. `done` 에 든 순번은 완료로 옮긴다.
 * 정리(이슈 보관 → 스프린트 지우기)를 `cleanup` 에 건다.
 */
async function sprintWith(
  lead: WaggleApi,
  cleanup: (fn: () => Promise<unknown>) => void,
  opts: { name: string; startsOn: string; endsOn: string; sizes: Array<number | null>; done: number[] },
): Promise<Made> {
  const sprint = await lead.ok('POST', '/api/sprints', { name: opts.name, startsOn: opts.startsOn, endsOn: opts.endsOn })
  cleanup(() => lead.call('DELETE', `/api/sprints/${sprint.id}`))
  const issues: Made['issues'] = []
  for (const [i, size] of opts.sizes.entries()) {
    const issue = await lead.createIssue({ type: 'task', title: `${opts.name} 이슈 ${i + 1}`, sprintId: sprint.id })
    cleanup(() => lead.call('POST', `/api/issues/${issue.id}/archive`))
    if (size !== null) await patchIssue(lead, issue.id, { size })
    if (opts.done.includes(i)) await moveToCategory(lead, issue.id, 'done')
    issues.push(issue)
  }
  return { sprint, issues }
}

/** 지표 요청(`/api/reports/*`)의 오간 것 — 화면이 아직 받는 중인지 본다. */
function trackReports(page: Page) {
  const t = { started: 0, finished: [] as string[] }
  const isReport = (u: string) => new URL(u).pathname.startsWith('/api/reports/')
  page.on('request', (r) => { if (isReport(r.url())) t.started++ })
  page.on('requestfinished', (r) => { if (isReport(r.url())) t.finished.push(r.url()) })
  page.on('requestfailed', (r) => { if (isReport(r.url())) t.finished.push(r.url()) })
  return t
}

/**
 * 리포트를 열고 그 스프린트를 고른다 — 남의 스프린트가 기본으로 잡혀 있을 수 있다.
 *
 * 화면은 스프린트를 바꾸면 앞 요청의 답을 버린다(`flow.tsx` seq — 아래 「늦게 온 앞 스프린트…」 시험이 본다).
 * 그래도 남의 스프린트 지표까지 받을 까닭이 없으니 **고른 스프린트가 아닌 지표 요청(남은 양·처리량·상태별 정체)은 끊어**
 * 고른 스프린트의 지표를 다 받을 때까지 기다린다. 돌려받은 함수를 부르면 그 끊기를 푼다.
 */
async function openWithSprint(page: Page, sprint: { id: string; name: string }): Promise<() => Promise<void>> {
  const t = trackReports(page)
  const others = (u: URL) => /^\/api\/reports\/(burndown|throughput|cfd)$/.test(u.pathname) && u.searchParams.get('sprintId') !== sprint.id
  const cut = (route: Route) => route.abort('aborted').catch(() => undefined)
  await page.route(others, cut)
  await gotoSurface(page, 'flow')
  await expect(heading(page)).toBeVisible()
  const select = page.getByRole('combobox', { name: '스프린트' })
  await expect(select.getByRole('option', { name: sprint.name, exact: true })).toHaveCount(1)
  await select.selectOption({ label: sprint.name })
  const settled = () =>
    ['burndown', 'throughput', 'cfd'].every((k) => t.finished.some((u) => u.includes(`/api/reports/${k}?`) && u.includes(`sprintId=${sprint.id}`)))
  await expect.poll(() => ({ ok: settled() && t.started === t.finished.length, started: t.started, finished: t.finished.length }), { timeout: 20_000 })
    .toMatchObject({ ok: true })
  return () => page.unroute(others, cut)
}

/** 표에서 그 날짜로 시작하는 줄. */
const rowOn = (page: Page, date: string) => page.getByRole('row', { name: new RegExp(`(^|\\s)${date}(\\s|$)`) })

test.describe('리포트 — 들어오기와 탭', () => {
  test('레일 «리포트» 로 들어오고 `g f` 로도 온다 — 지표 탭 다섯, 스프린트 고르기, 내보내기·회고 초안', async ({ page }) => {
    await gotoSurface(page, 'today')
    await openFromRail(page, 'flow')
    await expect(heading(page)).toBeVisible()
    for (const name of ['남은 양', '처리량', '상태별 정체', '스프린트 비교', '에픽']) await expect(tab(page, name)).toBeVisible()
    await expect(tab(page, '남은 양')).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByRole('combobox', { name: '스프린트' })).toBeVisible()
    await expect(page.getByRole('button', { name: '내보내기', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: '회고 초안', exact: true })).toBeVisible()

    await gotoSurface(page, 'today')
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    await page.keyboard.press('g')
    await page.keyboard.press('f')
    await expectSurface(page, 'flow')
  })

  test('비교할 데이터가 없으면 빈 차트 대신 «비교할 데이터가 아직 없습니다.» 와 보드로 가는 길 — 회고 초안은 누를 수 없다 (Flow4)', async ({ page }) => {
    // 스프린트가 하나도 없는 팀 — 남의 시험이 만든 스프린트를 지울 수 없으니 이 페이지의 응답만 비운다.
    await patchJson(page, '/api/sprints', () => [])
    await patchJson(page, '/api/reports/burndown', (b) => ({ ...b, points: [] }))
    await gotoSurface(page, 'flow')

    await expect(page.getByText('비교할 데이터가 아직 없습니다.', { exact: true })).toBeVisible()
    await expect(page.getByText('스프린트를 한 번 종료하면 추이, 처리량을 볼 수 있습니다.', { exact: true })).toBeVisible()
    await expect(page.getByRole('img', { name: /^남은 양 추이/ })).toHaveCount(0)
    await expect(page.getByRole('button', { name: '회고 초안', exact: true })).toBeDisabled()

    await tab(page, '처리량').click()
    await expect(page.getByText('비교할 데이터가 아직 없습니다.', { exact: true })).toBeVisible()

    await page.getByRole('link', { name: '이번 스프린트 현황 보기', exact: true }).click()
    await expectSurface(page, 'board')
  })

  test('탭을 누르면 그 지표로 바뀌고 «고름» 표시가 옮겨 간다 — 키보드(←→)로도 (Flow2 · R-82)', async ({ page }) => {
    await gotoSurface(page, 'flow')
    await tab(page, '에픽').click()
    await expect(tab(page, '에픽')).toHaveAttribute('aria-selected', 'true')
    await expect(tab(page, '남은 양')).toHaveAttribute('aria-selected', 'false')
    await expect(page.getByRole('heading', { level: 2, name: '에픽 리포트', exact: true })).toBeVisible()

    // 탭 목록 안은 ←→ 로 옮긴다 — 옮긴 탭이 곧바로 골라진다. 탭 목록에서 Tab 은 고른 탭 하나에만 선다.
    await expect(tab(page, '에픽')).toBeFocused()
    await page.keyboard.press('ArrowLeft')
    await expect(tab(page, '스프린트 비교')).toBeFocused()
    await expect(tab(page, '스프린트 비교')).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByRole('heading', { level: 2, name: '에픽 리포트', exact: true })).toHaveCount(0)
    await expect(page.getByRole('tabpanel', { name: '스프린트 비교' })).toBeVisible()
    await page.keyboard.press('End')
    await expect(tab(page, '에픽')).toBeFocused()
    await page.keyboard.press('ArrowRight')
    await expect(tab(page, '남은 양')).toHaveAttribute('aria-selected', 'true')
  })

  /*
   * 상단 검색 상자의 목록은 포커스가 상자 밖으로 나가면 닫힌다(`search-box.tsx`). 예전에는 바깥 «마우스 누름»에만
   * 닫혀서, 문서 첫머리부터 Tab 으로 지나가면 목록이 열린 채 탭 줄을 덮었다.
   */
  test('상단 검색에 들렀다 Tab 으로 지나가면 검색 목록이 닫힌다 — 탭 줄을 덮지 않는다 (셸)', async ({ page }) => {
    await gotoSurface(page, 'flow')
    const search = page.getByRole('textbox', { name: '에픽, 이슈, 팀 문서, 스킬 검색' })
    await search.focus()
    await expect(page.getByText(/^이슈 키\(|^최근 검색$/).first()).toBeVisible()
    await tabUntil(page, tab(page, '남은 양'), 80)
    await expect(page.getByText(/^이슈 키\(|^최근 검색$/)).toHaveCount(0)
  })
})

test.describe('리포트 — 고른 스프린트의 지표', () => {
  test('남은 양 — 날마다 담긴 양·남은 양을 그래프와 표로, 크기 없는 이슈는 1로 센다고 말한다 (R-67)', async ({ page, api, cleanup, tag }) => {
    const today = utcDay(0)
    const { sprint } = await sprintWith(api.lead, cleanup, {
      name: `리포트 남은 양 ${tag}`, startsOn: utcDay(-3), endsOn: utcDay(7), sizes: [3, 2, null], done: [0],
    })
    await openWithSprint(page, sprint)

    await expect(page.getByRole('heading', { level: 2, name: '남은 양 추이', exact: true })).toBeVisible()
    await expect(page.getByRole('img', { name: '남은 양 추이: 4일', exact: true })).toBeVisible()
    await expect(page.getByText('크기 미입력 1건은 1로 셌습니다', { exact: true })).toBeVisible()
    // 오늘 줄 — 담긴 양 3+2+1 = 6, 완료 3 → 남은 양 3. 시작일 줄은 아직 담긴 것이 없다.
    const todayRow = rowOn(page, today)
    await expect(todayRow.getByRole('cell')).toHaveText(['4', today, '6', '3'])
    await expect(rowOn(page, utcDay(-3)).getByRole('cell')).toHaveText(['1', utcDay(-3), '0', '0'])
    await expect(page.getByText('점을 누르면 그날 있었던 일로 갑니다.', { exact: true })).toBeVisible()
  })

  test('그래프의 점(표의 남은 양)을 누르면 그날 있었던 일 — 추가된 이슈와 상태 전이를 키·제목과 함께 (§3.11 블랙박스 금지)', async ({ page, api, me, cleanup, tag }) => {
    const today = utcDay(0)
    const { sprint, issues } = await sprintWith(api.lead, cleanup, {
      name: `리포트 사건 ${tag}`, startsOn: utcDay(-1), endsOn: utcDay(7), sizes: [3, 2], done: [0],
    })
    const [todo, done] = [await statusName(api.lead, 'todo'), await statusName(api.lead, 'done')]
    await openWithSprint(page, sprint)

    // 점은 마우스로만 눌린다 — 같은 일을 표의 단추로 한다(키보드 길).
    const picked = waitForApi(page, 'GET', '/api/reports/events')
    await tabUntil(page, rowOn(page, today).getByRole('button'), 120)
    await page.keyboard.press('Enter')
    const res = await picked
    expect(res.ok()).toBe(true)
    // 요청마다 프로젝트가 실린다 — 비워 보내면 서버가 프로젝트 구분 없이 셌다.
    expect(new URL(res.url()).searchParams.get('projectId')).toBe(me!.projectId)

    const box = page.getByRole('region', { name: `${today}에 있었던 일` })
    await expect(box).toBeVisible()
    const first = issues[0]!
    await expect(box.getByRole('listitem').filter({ hasText: first.key }).filter({ hasText: '이슈 추가' })).toContainText(first.title)
    await expect(box.getByRole('listitem').filter({ hasText: first.key }).filter({ hasText: '상태 전이' })).toContainText(`${todo} → ${done}`)
    await expect(box.getByRole('listitem').filter({ hasText: issues[1]!.key }).filter({ hasText: '이슈 추가' })).toBeVisible()

    await box.getByRole('button', { name: '닫기', exact: true }).click()
    await expect(box).toHaveCount(0)
  })

  test('처리량 — 날마다 추가·완료 건수 (R-68)', async ({ page, api, cleanup, tag }) => {
    const today = utcDay(0)
    const { sprint } = await sprintWith(api.lead, cleanup, {
      name: `리포트 처리량 ${tag}`, startsOn: utcDay(-2), endsOn: utcDay(7), sizes: [1, 1, 1], done: [1],
    })
    await openWithSprint(page, sprint)
    await tab(page, '처리량').click()
    await expect(page.getByRole('heading', { level: 2, name: '처리량', exact: true })).toBeVisible()
    await expect(rowOn(page, today).getByRole('cell').nth(1)).toHaveText('3')
    await expect(rowOn(page, today).getByRole('cell').nth(2)).toHaveText('1')
  })

  test('상태별 정체 — 상태 이름을 열로, 날마다 쌓인 건수 (R-69)', async ({ page, api, cleanup, tag }) => {
    const today = utcDay(0)
    const { sprint } = await sprintWith(api.lead, cleanup, {
      name: `리포트 정체 ${tag}`, startsOn: utcDay(-2), endsOn: utcDay(7), sizes: [1, 1, 1], done: [2],
    })
    const [todo, done] = [await statusName(api.lead, 'todo'), await statusName(api.lead, 'done')]
    await openWithSprint(page, sprint)
    await tab(page, '상태별 정체').click()

    await expect(page.getByText('한 열의 숫자가 며칠째 안 줄면 거기가 막힌 자리입니다.', { exact: true })).toBeVisible()
    // 열 차례는 상태 차례가 아니라 처음 나온 차례다 — 머리에서 열 자리를 찾아 그 칸을 읽는다.
    await expect.poll(async () => {
      const headers = (await page.getByRole('columnheader').allTextContents()).map((h) => h.trim())
      const cells = (await rowOn(page, today).getByRole('cell').allTextContents()).map((c) => c.trim())
      return { [todo]: cells[headers.indexOf(todo)], [done]: cells[headers.indexOf(done)] }
    }).toEqual({ [todo]: '2', [done]: '1' })
  })

  test('스프린트 비교 — 담긴 크기·끝낸 크기·비율·건수를 나란히, 담긴 게 없으면 비율은 «—» (R-70)', async ({ page, api, cleanup, tag }) => {
    // 비교표는 시작일이 늦은 다섯 개만 싣는다 — 남의 스프린트에 밀리지 않게 먼 미래에 세운다.
    const n = parseInt(tag.slice(0, 4), 16) % 300
    const start = utcDay(365 * 14 + n)
    const full = await sprintWith(api.lead, cleanup, { name: `비교 담음 ${tag}`, startsOn: start, endsOn: utcDay(365 * 14 + n + 13), sizes: [2, 2], done: [0] })
    const empty = await sprintWith(api.lead, cleanup, { name: `비교 빈 ${tag}`, startsOn: utcDay(365 * 14 + n + 1), endsOn: utcDay(365 * 14 + n + 14), sizes: [], done: [] })
    await gotoSurface(page, 'flow')
    await tab(page, '스프린트 비교').click()

    await expect(page.getByRole('row', { name: new RegExp(escapeRe(full.sprint.name)) }).getByRole('cell'))
      .toHaveText([full.sprint.name, `${full.sprint.startsOn} ~ ${full.sprint.endsOn}`, '4', '2', '50%', '1 / 2'])
    await expect(page.getByRole('row', { name: new RegExp(escapeRe(empty.sprint.name)) }).getByRole('cell'))
      .toHaveText([empty.sprint.name, `${empty.sprint.startsOn} ~ ${empty.sprint.endsOn}`, '0', '0', '-', '0 / 0'])
  })

  test('회고 초안 — 평가 없이 사실만, 문장마다 근거, «개인 문서로 저장» 하면 내 개인 문서가 된다 (§3.11 · Flow3)', async ({ page, api, me, cleanup, tag }) => {
    const { sprint } = await sprintWith(api.lead, cleanup, {
      name: `리포트 회고 ${tag}`, startsOn: utcDay(-3), endsOn: utcDay(7), sizes: [3, 2, null], done: [0],
    })
    await openWithSprint(page, sprint)

    const drafted = waitForApi(page, 'POST', '/api/reports/retro-draft')
    await page.getByRole('button', { name: '회고 초안', exact: true }).click()
    expect((await drafted).ok()).toBe(true)
    const draft = page.getByRole('region', { name: `회고 초안: ${sprint.name}` })
    const fact = (text: string) => draft.getByRole('listitem').filter({ hasText: text })
    await expect(fact('담긴 이슈 3건 중 1건이 완료되었다.')).toContainText('근거: 스프린트 집계')
    await expect(fact('담긴 크기 5 중 3이 완료되었다.')).toContainText('근거: 스프린트 집계')
    await expect(fact('스프린트 시작 뒤에 이슈 3건이 추가되었다.')).toContainText('근거: 활동 이력')
    await expect(draft).toContainText('평가, 해석은 쓰지 않습니다. 판단은 회고에서 사람이 합니다.')
    // 문장마다 근거가 있다.
    for (const li of await draft.getByRole('listitem').all()) await expect(li).toContainText('근거: ')

    const saved = waitForApi(page, 'POST', '/api/docs')
    await draft.getByRole('button', { name: '개인 문서로 저장', exact: true }).click()
    const doc = await (await saved).json()
    await expect(draft).toHaveCount(0)
    const mine: Array<{ id: string; title: string; state: string }> = await api.member.ok('GET', `/api/docs?authorId=${me!.user.id}`)
    const found = mine.find((d) => d.id === doc.id)
    expect(found?.title).toBe(`${sprint.name} 회고 초안`)
    expect(found?.state).toBe('personal')
  })

  /*
   * 스프린트를 바꾸면 화면은 **앞 스프린트의 늦은 답을 버린다**(`flow.tsx` seq). 안 버리면 고른 칸은 «B» 인데
   * 표와 그래프는 «A» 의 숫자를 그린다. 느린 망을 흉내 내려고 A 의 지표 응답만 늦게 보낸다
   * (시험 쪽 지연이다 — 화면을 기다리는 `waitForTimeout` 이 아니다).
   */
  test('스프린트를 바꾼 뒤 늦게 온 앞 스프린트의 지표가 고른 스프린트의 표를 덮지 않는다', async ({ page, api, cleanup, tag }) => {
    const today = utcDay(0)
    const a = await sprintWith(api.lead, cleanup, { name: `리포트 앞 ${tag}`, startsOn: utcDay(-2), endsOn: utcDay(7), sizes: [1], done: [] })
    const b = await sprintWith(api.lead, cleanup, { name: `리포트 뒤 ${tag}`, startsOn: utcDay(-2), endsOn: utcDay(7), sizes: [2, 2], done: [] })
    // 화면이 응답 본문을 다 읽은 순간을 센다(`api.ts` 는 `res.text()` 로 읽는다) — 「화면 손에 들어갔다」를 기다리려고.
    await page.addInitScript(() => {
      const w = window as unknown as { __bodyDone: string[] }
      w.__bodyDone = []
      const orig = Response.prototype.text
      Response.prototype.text = async function (this: Response) {
        const v = await orig.call(this)
        w.__bodyDone.push(this.url)
        return v
      }
    })
    const release = await openWithSprint(page, b.sprint)
    await expect(rowOn(page, today).getByRole('cell').nth(2)).toHaveText('4')
    await release()

    await page.route((u) => u.pathname.startsWith('/api/reports/') && u.searchParams.get('sprintId') === a.sprint.id, async (route) => {
      await new Promise((r) => setTimeout(r, 1_500))
      await route.continue().catch(() => undefined)
    })
    const select = page.getByRole('combobox', { name: '스프린트' })
    await select.selectOption({ label: a.sprint.name })
    await select.selectOption({ label: b.sprint.name })
    await expect(rowOn(page, today).getByRole('cell').nth(2)).toHaveText('4')

    // 늦은 A 의 지표 셋을 화면이 다 읽고, 그것을 그릴 틈(작업 한 번 + 두 프레임)을 준 뒤에도 B 의 숫자여야 한다.
    await expect.poll(() => page.evaluate((id) => {
      const done = (window as unknown as { __bodyDone: string[] }).__bodyDone
      return ['burndown', 'throughput', 'cfd'].every((k) => done.some((u) => u.includes(`/api/reports/${k}?`) && u.includes(`sprintId=${id}`)))
    }, a.sprint.id), { timeout: 20_000 }).toBe(true)
    await page.evaluate(() => new Promise((r) => setTimeout(() => requestAnimationFrame(() => requestAnimationFrame(() => r(null))), 0)))
    await expect(select).toHaveValue(b.sprint.id)
    await expect(rowOn(page, today).getByRole('cell').nth(2)).toHaveText('4', { timeout: 1_000 })
  })

  test('개인별 집계가 없다 — 어느 지표 표에도 사람 열이 없다 (§3.11 비책임)', async ({ page, api, cleanup, tag }) => {
    const { sprint } = await sprintWith(api.lead, cleanup, {
      name: `리포트 사람 ${tag}`, startsOn: utcDay(-1), endsOn: utcDay(7), sizes: [1], done: [],
    })
    await openWithSprint(page, sprint)
    for (const name of ['남은 양', '처리량', '상태별 정체', '스프린트 비교', '에픽']) {
      await tab(page, name).click()
      await expect(tab(page, name)).toHaveAttribute('aria-selected', 'true')
      // 표가 실제로 그려졌다 — 그렇지 않으면 «사람 열 없음» 이 빈 화면에서 저절로 맞는다.
      await expect(page.getByRole('columnheader').first()).toBeVisible()
      const headers = await page.getByRole('columnheader').allTextContents()
      expect(headers.join('|'), `'${name}' 표에 사람 열이 있습니다`).not.toMatch(/담당|사람|작성자|보고자/)
    }
  })
})

test.describe('리포트 — 에픽 · 내보내기', () => {
  test('에픽 — 하위 이슈로 잰 진척, 하위가 없으면 0% 가 아니라 «하위 이슈 없음», 제목을 누르면 그 에픽이 열린다 (R-105)', async ({ page, api, tag }) => {
    const bare = await api.member.createEpic({ title: `리포트 빈 에픽 ${tag}` })
    const epic = await api.member.createEpic({ title: `리포트 에픽 ${tag}` })
    await api.member.createIssue({ type: 'story', title: `리포트 에픽 하위 ${tag}`, epicId: epic.id })
    await gotoSurface(page, 'flow')
    await tab(page, '에픽').click()

    const bareRow = page.getByRole('row', { name: new RegExp(escapeRe(bare.title)) })
    await expect(bareRow).toContainText('하위 이슈 없음')
    await expect(bareRow).not.toContainText('0%')
    await expect(bareRow.getByRole('cell').nth(2)).toHaveText('-')
    const row = page.getByRole('row', { name: new RegExp(escapeRe(epic.title)) })
    await expect(row).toContainText('0/1 (0%)')
    await expect(row.getByRole('cell').nth(2)).toHaveText('1')

    await row.getByRole('link', { name: epic.title, exact: true }).click()
    await expect(page).toHaveURL(new RegExp(`#/epics\\?epic=${epic.id}$`))
    await expect(page.getByRole('dialog', { name: `에픽 ${epic.title}` })).toBeVisible()
  })

  test('«내보내기» 는 지금 탭 이름으로 CSV 파일을 내려 준다', async ({ page }) => {
    await gotoSurface(page, 'flow')
    let download = page.waitForEvent('download')
    await page.getByRole('button', { name: '내보내기', exact: true }).click()
    expect((await download).suggestedFilename()).toBe('burndown.csv')

    await tab(page, '처리량').click()
    download = page.waitForEvent('download')
    await page.getByRole('button', { name: '내보내기', exact: true }).click()
    expect((await download).suggestedFilename()).toBe('throughput.csv')
  })

  /*
   * 내보낸 CSV 는 **화면 표와 같은 열**의 표다(`insight/report-csv.ts`). 앞에 BOM(엑셀이 UTF-8 로 읽게).
   * 예전에는 객체 응답을 `JSON.stringify` 해 «.csv» 이름으로 JSON 한 줄이 내려왔다.
   */
  test('내보낸 CSV 는 표 모양이다 — BOM · 첫 줄이 화면 표의 열 이름이고 JSON 이 아니다', async ({ page }) => {
    await gotoSurface(page, 'flow')
    const download = page.waitForEvent('download')
    await page.getByRole('button', { name: '내보내기', exact: true }).click()
    const raw = readFileSync((await (await download).path())!, 'utf8')
    expect(raw.charCodeAt(0), '앞에 BOM 이 없습니다').toBe(0xfeff)
    const text = raw.slice(1)
    expect(text.trimStart().startsWith('{'), `CSV 가 아니라 JSON 입니다: ${text.slice(0, 80)}`).toBe(false)
    expect(text.split(/\r?\n/)[0]).toBe('일차,날짜,담긴 양,남은 양')
  })

  /*
   * 내보내기 본문은 지표 조회와 같은 이름의 칸이다(contracts `ReportExportInput` — `{ projectId, sprintId }`).
   * 예전에는 화면이 `{ sprintId }` 를, 서버가 `body.params` 를 읽어 고른 스프린트가 버려졌다(파일은 `points: []`).
   */
  test('내보내기는 고른 스프린트·프로젝트의 숫자를 담는다 — 화면 표의 날짜가 파일에도 있다', async ({ page, api, me, cleanup, tag }) => {
    const { sprint } = await sprintWith(api.lead, cleanup, {
      name: `리포트 내보내기 ${tag}`, startsOn: utcDay(-2), endsOn: utcDay(7), sizes: [1], done: [],
    })
    await openWithSprint(page, sprint)
    await expect(rowOn(page, utcDay(0))).toBeVisible()
    const asked = page.waitForRequest((r) => r.method() === 'POST' && new URL(r.url()).pathname === '/api/reports/burndown/export')
    const download = page.waitForEvent('download')
    await page.getByRole('button', { name: '내보내기', exact: true }).click()
    expect((await asked).postDataJSON()).toEqual({ projectId: me!.projectId, sprintId: sprint.id })
    const text = readFileSync((await (await download).path())!, 'utf8')
    expect(text).toContain(`1,${utcDay(-2)},0,0`)
    expect(text).toContain(utcDay(0))
  })
})

test.describe('리포트 — 오류 · 저하 · 테마', () => {
  test('불러오지 못하면 그 이유를 한 줄로 알린다', async ({ page }) => {
    await failWith(page, '/api/sprints', 500, { code: 'unreachable', message: '서버에 연결할 수 없습니다. 잠시 후 다시 시도하세요.' })
    await gotoSurface(page, 'flow')
    await expect(heading(page)).toBeVisible()
    await expect(page.getByText('서버에 연결할 수 없습니다. 잠시 후 다시 시도하세요.', { exact: true })).toBeVisible()
  })

  test('연결이 끊기면 «오프라인» 을 알리고 내보내기·회고 초안을 막는다', async ({ page }) => {
    await goOffline(page, '/api/sprints')
    await gotoSurface(page, 'flow')
    await expect(page.getByText(/^오프라인입니다. 마지막으로 받은 내용입니다\./)).toBeVisible()
    await expect(page.getByRole('button', { name: '내보내기', exact: true })).toBeDisabled()
    await expect(page.getByRole('button', { name: '회고 초안', exact: true })).toBeDisabled()
  })

  test('라이트·다크 둘 다에서 리포트가 그려진다', async ({ account, pageAs }) => {
    const acc = await account('member')
    const page = await pageAs(acc.session)
    await expectBothThemesRender(page, () => gotoSurface(page, 'flow'), heading(page))
  })
})
