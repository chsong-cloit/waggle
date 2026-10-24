import type { Page } from '@playwright/test'
import { expectSurface, gotoSurface, openFromRail, waitForApi } from './fixtures.ts'
import {
  test,
  expect,
  addDays,
  expectBothThemesRender,
  failWith,
  farDay,
  goOffline,
  localDayOf,
  patchIssue,
  patchJson,
  tabUntil,
  zonedIso,
} from './helpers/g1.ts'

/**
 * `calendar` — 캘린더. 기획서는 추가분만 있다(`docs-v2/06-screens/calendar.md` — C-1~C-3 · 권한 · 시간대).
 * 출처는 그 추가분과 SURFACES §3.16(월/주 뷰 · 스프린트 막대 · 팀 행사 등록·편집·삭제 · 일정에 이슈 걸기 · 내 이슈 마감 레이어 ·
 * 달력에서 끌어 옮기지 않는다) · `design-system/screens/calendar/README.md`(Cal1~3) · 화면 `src/screens/calendar.tsx`.
 *
 * **날짜를 고정한다.** 시험마다 2031~2033년의 먼 날 하나를 골라(`farDay`) 브라우저 시계를 그날에 세운다
 * (`page.clock.setFixedTime` — 시각만 고정하고 타이머는 그대로 돈다). 일정·이슈 기간도 그날에 만든다 —
 * 오늘 날짜에 쌓이는 남의 일정이 칸을 넘치게 해서(«+N건») 내 줄이 가려지는 일이 없다.
 * 스프린트 겹만 응답을 바꿔 끼운다 — 스프린트를 실제로 만들면 모든 시험의 백로그·보드에 줄이 는다.
 *
 * **시각은 시험 시간대로 짓는다**(`zonedIso` — `playwright.config.ts` 의 `timezoneId`). 화면은 브라우저 시간대로
 * 그리고 적은 시각을 그 시간대로 저장한다 — 시험이 UTC 로 지으면 그 차이만큼 다른 날·다른 시각을 단언하게 된다.
 *
 * ── 출처 → 시험 ────────────────────────────────────────────────────────
 *  레일 도달 · 단축키 `g c`(SURFACES §2 도달 규칙)          → 「레일 «캘린더» 로 들어오고 …」
 *  §3.16 월/주 뷰 · 달 단위 이동                            → 「월 ↔ 주 보기 …」 · 「«다음»·«이전»·«오늘» …」 · 「1월 31일에서 «다음» …」
 *  §3.16 팀 행사 등록 · 시간대                              → 「«새 일정» 으로 만들면 …」 · 「날짜 칸의 «+» 는 …」 · 「적은 시각 그대로 뜬다…」
 *  §3.16 팀 행사 편집·삭제 · 추가분 C-1 권한                → 「팀 일정을 누르면 «일정 고치기» …」 · 「«삭제» 하면 …」 · 「남이 만든 일정은 …」 · 「팀장은 …」 · 서버 E2E ⑰
 *  §3.16 일정에 이슈 걸기 · Cal2 상호 표시 · C-3 안내 줄     → 「관련 이슈 키를 적으면 …」 · 「없는 이슈 키를 적으면 …」
 *  §3.16 스프린트 막대 · 내 이슈 마감 레이어 · 겹 끄기       → 「겹 끄기 — …」 · 「이슈 기간은 시작·계속·종료로 …」 · 「«내 이슈 기간» 겹에는 내 이슈만 …」 · 서버 E2E ⑰
 *  추가분 C-2 날짜 칸 이름                                  → 「레일 «캘린더» 로 들어오고 …」(칸을 이름으로 센다)
 *  §3.16 비책임 — 달력에서 기간을 바꾸지 않는다              → 「이슈 기간은 … 달력에서 고치지 않는다」
 *  하루 칸 넘침                                             → 「하루에 다섯 건이면 넷만 보이고 «+1건»」
 *  오류 · 저하                                              → 「불러오지 못하면 …」 · 「연결이 끊기면 …」
 *  키보드(R-82)                                             → 「마우스 없이 새 일정을 만든다 …」 · 「날짜 칸의 «+» 는 … 키보드로 닿으면 보인다」
 *  라이트/다크                                              → 「라이트·다크 둘 다에서 캘린더가 그려진다」
 *  홈 «오늘 일정» → 캘린더                                  → today.spec.ts 「오늘 일정 — …누르면 캘린더로 간다」
 *
 * ── 자동화하지 않은 것 ────────────────────────────────────────────────
 *  Cal3 «드래그 변경» — SURFACES §3.16 이 «달력에서 끌어 옮기지 않는다»로 뒤집었다. 끌기 시험을 쓰지 않는다.
 *  회사 일정(M365) 겹 — R-112 보류.
 */

const heading = (page: Page) => page.getByRole('heading', { level: 1, name: '캘린더', exact: true })
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const parts = (ymd: string) => {
  const [y, m, d] = ymd.split('-').map(Number)
  return { y: y!, m: m!, d: d! }
}

/** 날짜 칸의 «+». */
const addButton = (page: Page, ymd: string) => {
  const { m, d } = parts(ymd)
  return page.getByRole('button', { name: `${m}월 ${d}일에 일정 추가`, exact: true })
}
/** 그 날의 칸 — 칸마다 날짜 이름이 붙어 있다(추가분 C-2 «N월 N일»). */
const dayCell = (page: Page, ymd: string) => {
  const { m, d } = parts(ymd)
  return page.getByRole('group', { name: `${m}월 ${d}일`, exact: true })
}

/** 브라우저 시계를 그날 정오(시험 시간대)에 세우고 캘린더를 연다. */
async function openAt(page: Page, ymd: string): Promise<void> {
  await page.clock.setFixedTime(new Date(zonedIso(ymd, '12:00')))
  await gotoSurface(page, 'calendar')
  await expect(heading(page)).toBeVisible()
}

/** 화면이 일정 시각을 그리는 꼴 — 브라우저에서 같은 식으로 만든다(Node ICU 는 «PM» 으로 낸다). */
const timeKo = (page: Page, iso: string) =>
  page.evaluate((at) => new Date(at).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' }), iso)

test.describe('캘린더 — 들어오기와 보기', () => {
  test('레일 «캘린더» 로 들어오고 `g c` 로도 온다 — 이번 달 제목, 월요일부터 6주(42칸) (SURFACES §2 · §3.16)', async ({ page }) => {
    const day = farDay()
    await page.clock.setFixedTime(day.noon)
    await gotoSurface(page, 'today')
    await openFromRail(page, 'calendar')
    await expect(heading(page)).toBeVisible()
    await expect(page.getByText(`${day.y}년 ${day.m}월`, { exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: /일에 일정 추가$/ })).toHaveCount(42)
    // 칸마다 날짜 이름(C-2) — 오늘 칸은 «오늘 날짜» 로 표시된다.
    await expect(dayCell(page, day.ymd)).toHaveAttribute('aria-current', 'date')
    await expect(page.getByText('이슈 기간은 이슈에서 정합니다.', { exact: true })).toBeVisible()

    await gotoSurface(page, 'today')
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    await page.keyboard.press('g')
    await page.keyboard.press('c')
    await expectSurface(page, 'calendar')
  })

  test('월 ↔ 주 보기 — 주는 그 주 7일만, 제목에 «… 일 주»', async ({ page }) => {
    const day = farDay()
    await openAt(page, day.ymd)
    const unit = page.getByRole('group', { name: '보기 단위' })
    await expect(unit.getByRole('button', { name: '월', exact: true })).toHaveAttribute('aria-pressed', 'true')

    await unit.getByRole('button', { name: '주', exact: true }).click()
    await expect(unit.getByRole('button', { name: '주', exact: true })).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByText(`${day.y}년 ${day.m}월 ${day.d}일 주`, { exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: /일에 일정 추가$/ })).toHaveCount(7)
    await expect(addButton(page, day.ymd)).toHaveCount(1)

    await unit.getByRole('button', { name: '월', exact: true }).click()
    await expect(page.getByRole('button', { name: /일에 일정 추가$/ })).toHaveCount(42)
  })

  test('«다음»·«이전» 으로 달을 옮기고 «오늘» 로 돌아온다', async ({ page }) => {
    const day = farDay()
    await openAt(page, day.ymd)
    const next = day.m === 12 ? `${day.y + 1}년 1월` : `${day.y}년 ${day.m + 1}월`
    const prev = day.m === 1 ? `${day.y - 1}년 12월` : `${day.y}년 ${day.m - 1}월`

    await page.getByRole('button', { name: '다음', exact: true }).click()
    await expect(page.getByText(next, { exact: true })).toBeVisible()
    await page.getByRole('button', { name: '오늘', exact: true }).click()
    await expect(page.getByText(`${day.y}년 ${day.m}월`, { exact: true })).toBeVisible()
    await page.getByRole('button', { name: '이전', exact: true }).click()
    await expect(page.getByText(prev, { exact: true })).toBeVisible()
  })

  /*
   * 달 이동은 달 단위다(추가분 — 날짜는 그 달에 있는 만큼). 예전에는 «30일 더하기»라
   * 1월 31일 + 30일 = 3월 2일로 2월을 건너뛰었다(29·30·31일에서 시작하면 짧은 달마다 같은 일이 났다).
   */
  test('1월 31일에서 «다음» 을 누르면 2월이고, 한 번 더 누르면 3월이다 — 달을 건너뛰지 않는다', async ({ page }) => {
    await page.clock.setFixedTime(new Date(zonedIso('2031-01-31', '12:00')))
    await gotoSurface(page, 'calendar')
    await expect(page.getByText('2031년 1월', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: '다음', exact: true }).click()
    await expect(page.getByText('2031년 2월', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: '다음', exact: true }).click()
    await expect(page.getByText('2031년 3월', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: '이전', exact: true }).click()
    await page.getByRole('button', { name: '이전', exact: true }).click()
    await expect(page.getByText('2031년 1월', { exact: true })).toBeVisible()
  })

  /*
   * 달 제목·«오늘» 표시는 **보는 사람의 날짜**다. 시험 시간대 오전 8시(UTC 로는 전날 23시)에 열어도
   * 그날이 «오늘»이다 — 예전에는 UTC 날짜로 그려 한국 0~9시 동안 하루 늦었다(달 첫날이면 달 제목까지).
   */
  test('이른 아침(UTC 로는 전날)에 열어도 달 제목과 «오늘» 은 그날이다 — 달 첫날 오전 8시', async ({ page }) => {
    await page.clock.setFixedTime(new Date(zonedIso('2031-03-01', '08:00')))
    await gotoSurface(page, 'calendar')
    await expect(page.getByText('2031년 3월', { exact: true })).toBeVisible()
    await expect(dayCell(page, '2031-03-01')).toHaveAttribute('aria-current', 'date')
    await expect(dayCell(page, '2031-02-28')).not.toHaveAttribute('aria-current', 'date')
  })
})

test.describe('캘린더 — 팀 일정 만들기·고치기·지우기', () => {
  test('«새 일정» 으로 만들면 그 날 칸에 제목으로 뜬다 — 제목이 없으면 만들 수 없다 (§3.16 팀 행사 등록)', async ({ page, api, cleanup, tag }) => {
    const day = farDay()
    await openAt(page, day.ymd)
    const title = `배포 리허설 ${tag}`

    await page.getByRole('button', { name: '새 일정', exact: true }).click()
    const dlg = page.getByRole('dialog', { name: '새 일정' })
    await expect(dlg).toBeVisible()
    await expect(dlg.getByLabel('날짜', { exact: true })).toHaveValue(day.ymd)
    await expect(dlg.getByRole('button', { name: '만들기', exact: true })).toBeDisabled()
    const titleInput = dlg.getByLabel('제목', { exact: true })
    await expect(titleInput).toBeFocused()
    await expect(dlg.getByLabel('관련 이슈 (키)', { exact: true })).toBeVisible()
    await titleInput.fill(title)
    await dlg.getByLabel('시각', { exact: true }).fill('14:30')

    const made = waitForApi(page, 'POST', '/api/calendar/events')
    await dlg.getByRole('button', { name: '만들기', exact: true }).click()
    const ev = await (await made).json()
    cleanup(() => api.member.call('DELETE', `/api/calendar/events/${ev.id}`))

    await expect(dlg).toHaveCount(0)
    await expect(dayCell(page, day.ymd).getByRole('button', { name: new RegExp(escapeRe(title)) })).toBeVisible()
    // 서버에 적은 그 순간(시험 시간대 그날 14:30)으로 남았다.
    expect(ev.startsAt).toBe(zonedIso(day.ymd, '14:30'))
    expect(localDayOf(ev.startsAt)).toBe(day.ymd)
  })

  /*
   * 사람이 «시각 10:00» 을 적으면 **그 사람의 10시**로 저장하고 그대로 그린다. 예전에는 `${day}T10:00:00.000Z`
   * (UTC 10시)로 보내 한국에서 오후 7시로 떴고, 고치기 창은 UTC 로 읽어 «10:00» 을 보여 줘서 같은 일정이 두 시각을 말했다.
   */
  test('적은 시각 그대로 뜬다 — 오전 10:00 에 만든 일정은 달력에서도 고치기 창에서도 10:00 이다', async ({ page, api, cleanup, tag }) => {
    const day = farDay()
    await openAt(page, day.ymd)
    const title = `시각 확인 ${tag}`

    await page.getByRole('button', { name: '새 일정', exact: true }).click()
    const dlg = page.getByRole('dialog', { name: '새 일정' })
    await dlg.getByLabel('제목', { exact: true }).fill(title)
    await dlg.getByLabel('시각', { exact: true }).fill('10:00')
    const made = waitForApi(page, 'POST', '/api/calendar/events')
    await dlg.getByRole('button', { name: '만들기', exact: true }).click()
    const ev = await (await made).json()
    cleanup(() => api.member.call('DELETE', `/api/calendar/events/${ev.id}`))
    expect(ev.startsAt).toBe(zonedIso(day.ymd, '10:00'))

    const item = dayCell(page, day.ymd).getByRole('button', { name: new RegExp(escapeRe(title)) })
    await expect(item).toContainText(await timeKo(page, zonedIso(day.ymd, '10:00'))) // «오전 10:00»
    await item.click()
    const edit = page.getByRole('dialog', { name: '일정 고치기' })
    await expect(edit.getByLabel('시각', { exact: true })).toHaveValue('10:00')
    await expect(edit.getByLabel('날짜', { exact: true })).toHaveValue(day.ymd)
  })

  test('날짜 칸의 «+» 는 그 날짜로 새 일정 창을 연다 — 키보드로 닿으면 보인다 (R-82)', async ({ page }) => {
    const day = farDay()
    await openAt(page, day.ymd)
    const target = addDays(day.ymd, 1)
    const plus = addButton(page, target)

    await tabUntil(page, plus, 120)
    await expect.poll(() => plus.evaluate((el) => getComputedStyle(el).opacity)).toBe('1')
    await page.keyboard.press('Enter')
    const dlg = page.getByRole('dialog', { name: '새 일정' })
    await expect(dlg.getByLabel('날짜', { exact: true })).toHaveValue(target)
    await dlg.getByRole('button', { name: '취소', exact: true }).click()
    await expect(dlg).toHaveCount(0)
  })

  test('마우스 없이 새 일정을 만든다 — Tab 으로 «새 일정», 제목은 바로 입력, Tab 으로 «만들기» (R-82)', async ({ page, api, cleanup, tag }) => {
    const day = farDay()
    await openAt(page, day.ymd)
    const title = `키보드 일정 ${tag}`

    await tabUntil(page, page.getByRole('button', { name: '새 일정', exact: true }))
    await page.keyboard.press('Enter')
    const dlg = page.getByRole('dialog', { name: '새 일정' })
    await expect(dlg.getByLabel('제목', { exact: true })).toBeFocused()
    await page.keyboard.type(title)
    const create = dlg.getByRole('button', { name: '만들기', exact: true })
    await tabUntil(page, create, 20)
    const made = waitForApi(page, 'POST', '/api/calendar/events')
    await page.keyboard.press('Enter')
    const ev = await (await made).json()
    cleanup(() => api.member.call('DELETE', `/api/calendar/events/${ev.id}`))
    await expect(dayCell(page, day.ymd).getByRole('button', { name: new RegExp(escapeRe(title)) })).toBeVisible()
  })

  test('내가 만든 팀 일정을 누르면 «일정 고치기» — 제목과 날짜를 고쳐 저장하면 옮긴 날에 새 제목으로 뜬다 (§3.16 편집)', async ({ page, api, cleanup, tag }) => {
    const day = farDay()
    const ev = await api.member.ok('POST', '/api/calendar/events', { title: `고칠 일정 ${tag}`, startsAt: zonedIso(day.ymd, '14:00') })
    cleanup(() => api.member.call('DELETE', `/api/calendar/events/${ev.id}`))
    await openAt(page, day.ymd)

    await dayCell(page, day.ymd).getByRole('button', { name: new RegExp(escapeRe(ev.title)) }).click()
    const dlg = page.getByRole('dialog', { name: '일정 고치기' })
    const titleInput = dlg.getByLabel('제목', { exact: true })
    await expect(titleInput).toHaveValue(ev.title)
    await expect(titleInput).toBeFocused()

    const renamed = `고친 일정 ${tag}`
    const moved = addDays(day.ymd, 1)
    await titleInput.fill(renamed)
    await dlg.getByLabel('날짜', { exact: true }).fill(moved)
    const saved = waitForApi(page, 'PATCH', `/api/calendar/events/${ev.id}`)
    await dlg.getByRole('button', { name: '저장', exact: true }).click()
    expect((await saved).ok()).toBe(true)

    await expect(dlg).toHaveCount(0)
    await expect(dayCell(page, moved).getByRole('button', { name: new RegExp(escapeRe(renamed)) })).toBeVisible()
    await expect(page.getByRole('button', { name: new RegExp(escapeRe(ev.title)) })).toHaveCount(0)
    await expect(dayCell(page, day.ymd).getByRole('button', { name: new RegExp(escapeRe(renamed)) })).toHaveCount(0)
  })

  /*
   * 팀 일정은 **만든 사람과 팀장·관리자만** 고친다(추가분 C-1). 남이 만든 일정은 팀원에게 글로만 선다 —
   * 누르는 단추가 없다(권한 밖 컨트롤은 부재). 서버도 403 으로 막는다(주소를 아는 사람은 단추 없이도 부른다).
   */
  test('남이 만든 일정은 팀원에게 고치기 단추 없이 글로만 서고, 주소로 고쳐도 403 이다 (추가분 C-1)', async ({ page, api, cleanup, tag }) => {
    const day = farDay()
    const ev = await api.lead.ok('POST', '/api/calendar/events', { title: `팀장 일정 ${tag}`, startsAt: zonedIso(day.ymd, '14:00') })
    cleanup(() => api.lead.call('DELETE', `/api/calendar/events/${ev.id}`))
    await openAt(page, day.ymd)

    const cell = dayCell(page, day.ymd)
    await expect(cell.getByText(new RegExp(escapeRe(ev.title)))).toBeVisible()
    await expect(cell.getByRole('button', { name: new RegExp(escapeRe(ev.title)) })).toHaveCount(0)

    const patched = await api.member.call('PATCH', `/api/calendar/events/${ev.id}`, { title: `가로챈 ${tag}` })
    expect(patched.status).toBe(403)
    expect(patched.body?.detail).toBe('일정은 만든 사람과 팀장·관리자만 고칠 수 있습니다.')
    expect((await api.member.call('DELETE', `/api/calendar/events/${ev.id}`)).status).toBe(403)
  })

  test('팀장은 팀원이 만든 일정도 고친다 (추가분 C-1)', async ({ pageAs, api, cleanup, tag }) => {
    const day = farDay()
    const ev = await api.member.ok('POST', '/api/calendar/events', { title: `팀원 일정 ${tag}`, startsAt: zonedIso(day.ymd, '14:00') })
    cleanup(() => api.member.call('DELETE', `/api/calendar/events/${ev.id}`))
    const page = await pageAs('lead')
    await openAt(page, day.ymd)

    await dayCell(page, day.ymd).getByRole('button', { name: new RegExp(escapeRe(ev.title)) }).click()
    const dlg = page.getByRole('dialog', { name: '일정 고치기' })
    const renamed = `팀장이 고친 ${tag}`
    await dlg.getByLabel('제목', { exact: true }).fill(renamed)
    const saved = waitForApi(page, 'PATCH', `/api/calendar/events/${ev.id}`)
    await dlg.getByRole('button', { name: '저장', exact: true }).click()
    expect((await saved).ok()).toBe(true)
    await expect(dayCell(page, day.ymd).getByRole('button', { name: new RegExp(escapeRe(renamed)) })).toBeVisible()
  })

  test('«삭제» 하면 달력에서 사라진다 — 서버에서도 없다 (§3.16 삭제)', async ({ page, api, tag }) => {
    const day = farDay()
    const ev = await api.member.ok('POST', '/api/calendar/events', { title: `지울 일정 ${tag}`, startsAt: zonedIso(day.ymd, '14:00') })
    await openAt(page, day.ymd)

    await dayCell(page, day.ymd).getByRole('button', { name: new RegExp(escapeRe(ev.title)) }).click()
    const dlg = page.getByRole('dialog', { name: '일정 고치기' })
    const removed = waitForApi(page, 'DELETE', `/api/calendar/events/${ev.id}`)
    await dlg.getByRole('button', { name: '삭제', exact: true }).click()
    expect((await removed).ok()).toBe(true)
    await expect(dlg).toHaveCount(0)
    await expect(page.getByRole('button', { name: new RegExp(escapeRe(ev.title)) })).toHaveCount(0)

    const left: Array<{ id: string }> = await api.member.ok('GET', `/api/calendar?from=${addDays(day.ymd, -1)}&to=${addDays(day.ymd, 1)}`)
    expect(left.some((e) => e.id === ev.id)).toBe(false)
  })

  test('하루에 다섯 건이면 넷만 보이고 «+1건»', async ({ page, api, cleanup, tag }) => {
    const day = farDay()
    for (let i = 0; i < 5; i++) {
      const ev = await api.member.ok('POST', '/api/calendar/events', { title: `넘침 ${i} ${tag}`, startsAt: zonedIso(day.ymd, `${String(9 + i).padStart(2, '0')}:00`) })
      cleanup(() => api.member.call('DELETE', `/api/calendar/events/${ev.id}`))
    }
    await openAt(page, day.ymd)
    // 팀 일정 겹만 남긴다 — 같은 날에 걸린 남의 이슈 기간·스프린트가 칸 수를 바꾸지 않게.
    await page.getByRole('checkbox', { name: '스프린트', exact: true }).uncheck()
    await page.getByRole('checkbox', { name: '내 이슈 기간', exact: true }).uncheck()
    const cell = dayCell(page, day.ymd)
    await expect(cell.getByRole('button', { name: new RegExp(`넘침 \\d ${tag}`) })).toHaveCount(4)
    await expect(cell.getByText('+1건', { exact: true })).toBeVisible()
  })
})

test.describe('캘린더 — 일정에 이슈 걸기', () => {
  test('관련 이슈 키를 적으면 그 이슈 상세에 «관련 일정» 으로 함께 뜬다 (§3.16 · Cal2 상호 표시)', async ({ page, api, cleanup, tag }) => {
    const day = farDay()
    const issue = await api.member.createIssue({ type: 'task', title: `일정 건 이슈 ${tag}` })
    cleanup(() => api.member.call('POST', `/api/issues/${issue.id}/archive`))
    await openAt(page, day.ymd)
    const title = `이슈 회의 ${tag}`

    await page.getByRole('button', { name: '새 일정', exact: true }).click()
    const dlg = page.getByRole('dialog', { name: '새 일정' })
    await dlg.getByLabel('제목', { exact: true }).fill(title)
    await expect(dlg).toContainText('그 이슈의 상세에도 «관련 일정»으로 함께 뜹니다.')
    await dlg.getByLabel('관련 이슈 (키)', { exact: true }).fill(issue.key)
    const made = waitForApi(page, 'POST', '/api/calendar/events')
    const linked = waitForApi(page, 'POST', /^\/api\/calendar\/events\/[^/]+\/links$/)
    await dlg.getByRole('button', { name: '만들기', exact: true }).click()
    const ev = await (await made).json()
    cleanup(() => api.member.call('DELETE', `/api/calendar/events/${ev.id}`))
    expect((await linked).ok()).toBe(true)
    await expect(dlg).toHaveCount(0)

    await page.clock.setFixedTime(new Date())
    await gotoSurface(page, 'issue', { key: issue.key })
    await expect(page.getByRole('heading', { level: 2, name: '관련 일정', exact: true })).toBeVisible()
    await expect(page.getByRole('link', { name: title, exact: true })).toHaveAttribute('href', '#/calendar')
  })

  /*
   * 없는 키를 적으면 일정은 만들고 창을 닫되, «…이슈를 찾지 못해 일정만 만들었습니다.» 를 달력 위 안내 줄에 남긴다
   * (추가분 C-3). 예전에는 그 말을 세운 바로 다음 줄에서 창을 닫아 한 프레임도 안 보였다 — 사람은 이슈가 걸린 줄 알았다.
   */
  test('없는 이슈 키를 적으면 창이 닫힌 뒤에도 «…이슈를 찾지 못해 일정만 만들었습니다.» 가 보인다 (추가분 C-3)', async ({ page, api, cleanup, tag }) => {
    const day = farDay()
    await openAt(page, day.ymd)
    const key = `NOPE-${tag}`

    await page.getByRole('button', { name: '새 일정', exact: true }).click()
    const dlg = page.getByRole('dialog', { name: '새 일정' })
    await dlg.getByLabel('제목', { exact: true }).fill(`없는 이슈 ${tag}`)
    await dlg.getByLabel('관련 이슈 (키)', { exact: true }).fill(key)
    const made = waitForApi(page, 'POST', '/api/calendar/events')
    await dlg.getByRole('button', { name: '만들기', exact: true }).click()
    const ev = await (await made).json()
    cleanup(() => api.member.call('DELETE', `/api/calendar/events/${ev.id}`))

    await expect(dlg).toHaveCount(0)
    await expect(page.getByRole('status').filter({ hasText: `«${key}» 이슈를 찾지 못해 일정만 만들었습니다.` })).toBeVisible()
    await expect(dayCell(page, day.ymd).getByRole('button', { name: new RegExp(escapeRe(`없는 이슈 ${tag}`)) })).toBeVisible()
  })
})

test.describe('캘린더 — 겹(팀 일정 · 스프린트 · 내 이슈 기간)', () => {
  test('겹 끄기 — «팀 일정»·«스프린트»·«내 이슈 기간» 을 끄면 그 겹만 사라지고, 켜면 돌아온다 (§3.16)', async ({ page, api, me, cleanup, tag }) => {
    const day = farDay()
    const ev = await api.member.ok('POST', '/api/calendar/events', { title: `겹 일정 ${tag}`, startsAt: zonedIso(day.ymd, '14:00') })
    cleanup(() => api.member.call('DELETE', `/api/calendar/events/${ev.id}`))
    const issue = await api.member.createIssue({ type: 'task', title: `겹 이슈 ${tag}`, assigneeId: me!.user.id })
    cleanup(() => api.member.call('POST', `/api/issues/${issue.id}/archive`))
    await patchIssue(api.member, issue.id, { startsOn: day.ymd, dueOn: day.ymd })
    const sprintName = `겹 스프린트 ${tag}`
    await patchJson(page, '/api/calendar', (items) => [
      ...items,
      { id: `sprint:g1-${tag}`, kind: 'sprint', title: sprintName, startsAt: `${day.ymd}T00:00:00.000Z`, endsAt: `${day.ymd}T00:00:00.000Z`, source: 'auto' },
    ])
    await openAt(page, day.ymd)

    const cell = dayCell(page, day.ymd)
    const event = cell.getByRole('button', { name: new RegExp(escapeRe(ev.title)) })
    const sprint = cell.getByRole('link', { name: sprintName, exact: true })
    const mine = cell.getByRole('link', { name: `${issue.key} ${issue.title}`, exact: true })
    await expect(event).toBeVisible()
    await expect(sprint).toHaveAttribute('href', '#/board')
    await expect(mine).toBeVisible()

    for (const [label, gone, kept] of [
      ['팀 일정', event, [sprint, mine]],
      ['스프린트', sprint, [event, mine]],
      ['내 이슈 기간', mine, [event, sprint]],
    ] as const) {
      const box = page.getByRole('checkbox', { name: label, exact: true })
      await expect(box).toBeChecked()
      await box.uncheck()
      await expect(gone).toHaveCount(0)
      for (const k of kept) await expect(k).toBeVisible()
      await box.check()
      await expect(gone).toBeVisible()
    }
  })

  test('이슈 기간은 시작·계속·종료로 이어 그리고, 누르면 그 이슈로 간다 — 달력에서 고치지 않는다 (§3.16 비책임)', async ({ page, api, me, cleanup, tag }) => {
    const day = farDay()
    const issue = await api.member.createIssue({ type: 'task', title: `기간 이슈 ${tag}`, assigneeId: me!.user.id })
    cleanup(() => api.member.call('POST', `/api/issues/${issue.id}/archive`))
    await patchIssue(api.member, issue.id, { startsOn: day.ymd, dueOn: addDays(day.ymd, 2) })
    await openAt(page, day.ymd)

    const name = `${issue.key} ${issue.title}`
    await expect(dayCell(page, day.ymd).getByRole('link', { name: `${name} · 시작`, exact: true })).toBeVisible()
    await expect(dayCell(page, addDays(day.ymd, 1)).getByRole('link', { name: `${name} · 계속`, exact: true })).toBeVisible()
    const end = dayCell(page, addDays(day.ymd, 2)).getByRole('link', { name: `${name} · 종료`, exact: true })
    await expect(end).toBeVisible()
    // 이슈 기간에는 고치는 창이 없다 — 링크일 뿐이다.
    await expect(page.getByRole('button', { name: new RegExp(escapeRe(issue.title)) })).toHaveCount(0)

    await end.click()
    await expectSurface(page, 'issue')
    await expect(page).toHaveURL(new RegExp(`key=${issue.key}$`))
  })

  /*
   * 겹 이름은 «내 이슈 기간»(SURFACES §3.16 «내 이슈 마감 레이어») — 서버가 **담당 = 나** 인 이슈만 준다.
   * 예전에는 기간이 있는 모든 이슈를 줘서, 팀이 커지면 남의 이슈로 칸이 넘쳐(«+N건») 내 이슈가 가려졌다.
   */
  test('«내 이슈 기간» 겹에는 내 이슈만 뜬다 — 남에게 맡긴 이슈는 없다 (§3.16 내 이슈 마감 레이어)', async ({ page, api, me, sessions, cleanup, tag }) => {
    const day = farDay()
    const mine = await api.member.createIssue({ type: 'task', title: `내 기간 ${tag}`, assigneeId: me!.user.id })
    cleanup(() => api.member.call('POST', `/api/issues/${mine.id}/archive`))
    await patchIssue(api.member, mine.id, { startsOn: day.ymd, dueOn: day.ymd })
    const theirs = await api.lead.createIssue({ type: 'task', title: `남의 기간 ${tag}`, assigneeId: sessions.lead.user.id })
    cleanup(() => api.lead.call('POST', `/api/issues/${theirs.id}/archive`))
    await patchIssue(api.lead, theirs.id, { startsOn: day.ymd, dueOn: day.ymd })
    await openAt(page, day.ymd)

    await expect(page.getByRole('checkbox', { name: '내 이슈 기간', exact: true })).toBeChecked()
    // 겹이 실제로 그려졌다 — 내 이슈는 뜬다(이게 없으면 아래 «없다» 가 빈 화면에서 저절로 맞는다).
    await expect(dayCell(page, day.ymd).getByRole('link', { name: `${mine.key} ${mine.title}`, exact: true })).toBeVisible()
    await expect(dayCell(page, day.ymd).getByRole('link', { name: new RegExp(escapeRe(theirs.title)) })).toHaveCount(0)
  })
})

test.describe('캘린더 — 오류 · 저하 · 테마', () => {
  test('불러오지 못하면 그 이유를 한 줄로 알린다 — 달력 틀은 그대로다', async ({ page }) => {
    const day = farDay()
    await failWith(page, '/api/calendar', 500, { code: 'unreachable', message: '서버에 연결할 수 없습니다. 잠시 후 다시 시도하세요.' })
    await openAt(page, day.ymd)
    await expect(page.getByText('서버에 연결할 수 없습니다. 잠시 후 다시 시도하세요.', { exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: /일에 일정 추가$/ })).toHaveCount(42)
    await expect(page.getByRole('button', { name: '새 일정', exact: true })).toBeEnabled()
  })

  test('연결이 끊기면 «오프라인» 을 알리고 «새 일정» 을 막는다', async ({ page }) => {
    const day = farDay()
    await goOffline(page, '/api/calendar')
    await openAt(page, day.ymd)
    await expect(page.getByText(/^오프라인 — 마지막으로 받은 내용입니다\./)).toBeVisible()
    await expect(page.getByRole('button', { name: '새 일정', exact: true })).toBeDisabled()
  })

  test('라이트·다크 둘 다에서 캘린더가 그려진다', async ({ account, pageAs }) => {
    const acc = await account('member')
    const page = await pageAs(acc.session)
    const day = farDay()
    await expectBothThemesRender(page, () => openAt(page, day.ymd), heading(page))
  })
})
