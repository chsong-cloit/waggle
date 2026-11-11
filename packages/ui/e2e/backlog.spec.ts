import type { Locator, Page } from '@playwright/test'
import {
  test,
  expect,
  dialog,
  expectSurface,
  gotoSurface,
  openFromRail,
  waitForApi,
} from './fixtures.ts'
import {
  createSprint,
  cutOff,
  dodGuarded,
  failWith,
  fulfillJson,
  freeTransition,
  rewriteJson,
  getIssue,
  patchIssue,
  statusIn,
  statusesOf,
  topOf,
  transitionIssue,
} from './helpers/g2.ts'

/**
 * `backlog` — 백로그(다음 주기에 무엇을 담을지). 기획서 없음 → `docs-v2/02-ux/SURFACES.md` §3.17(핵심 규칙 ①~③) ·
 * 화면 `src/screens/backlog.tsx` 의 실제 동작(시안 Board6).
 *
 * 스프린트 **시작·종료**는 진행 중인 스프린트(판이 보는 것)를 바꾸므로 `backlog.global.spec.ts` 에 있다.
 * 여기서 만드는 스프린트는 모두 «계획» 상태이고, 시험이 끝나면 지운다.
 *
 * ── 출처 → 시험 ─────────────────────────────────────────────────────────
 *  SURFACES §2 도달(레일 · 보드의 «백로그») · X-5 `g l`  → 「들어가기」 둘 (보드 쪽 길은 board.global.spec.ts)
 *  §3.17 백로그와 열린 스프린트를 한 화면에 세로로         → 「백로그 줄이 이슈 단계로 선다 — 값 칸이 자리를 지킨다」
 *  §3.17 스프린트 만들기·고치기·지우기                      → 「만들기(이름 필수 · 날짜 순서)」 · 「고치기」 · 「지우면 담긴 것은 백로그로」
 *                                                           + 「지운 안내의 조사」 · 「팀원에게는 스프린트 단추가 없다」 · 「낡은 권한의 거절 사유」
 *  §3.17 담기·빼기(끌어 놓기 + «옮기기» 메뉴 + 여러 건)    → 「행 메뉴로 담고 빼기」 · 「여러 건을 한 번에」
 *  §3.17 행에서 진행 상태·담당·크기·에픽 · 핵심 규칙 ③    → 「행 칸을 눌러 그 자리에서」 · 「고른 여러 줄도 같은 길」 · 「상태는 전이 규칙을 지나고 막힌 이유가 돌아온다」
 *  §3.17 순위(위·아래 + 맨 위로/맨 아래로) · R-82         → 「한 칸씩 · 맨 위로 — 다시 열어도 그 차례」
 *  핵심 규칙 ②(하위는 부모 줄 안에 «하위 n/m»)              → 「하위 이슈는 따로 서지 않는다」
 *  §3.17 담긴 크기 합계 · 처리량 나란히                    → 「건수·크기 합·크기 미입력 · «이번» 포인트」
 *  묶음 접기 · 메뉴 Esc                                    → 각 하나
 *  행 → issue                                              → 「키·제목은 이슈 한 장으로」
 *  오류 · 저하                                             → 「못 받으면 이유」 · 「끊기면 오프라인 + 만들기 잠금」
 *
 * ── 자동화하지 않은 것 ─────────────────────────────────────────────────
 *  끌어 놓기(드래그) — 같은 조작의 키보드·메뉴 경로(«옮기기»·위/아래)로 시험한다(R-82 가 요구하는 것은 그 경로다).
 *  «지난 스프린트 처리량» 막대 — 닫힌 스프린트(프로젝트 전체 기록)에 따라 바뀐다. «이번» 막대만 본다.
 */

test.use({ role: 'lead' })

/*
 * 이 화면은 남이 낸 `issue`·`sprint` 이벤트마다 목록을 다시 읽는다. 다시 읽기는 이제 안내 줄을 지우지 않지만
 * (아래 「남이 이슈를 옮겨도」), 다시 읽는 사이의 그림이 단언과 겹치지 않게 그 시험 말고는 이벤트 스트림을 끊고 본다
 * (스트림 자체의 시험은 board.global.spec.ts · issue.spec.ts 에 있다).
 */
test.beforeEach(async ({ page }, info) => {
  if (!info.title.includes('남이 이슈를 옮겨도')) await cutOff(page, 'GET', '/api/stream')
})

/** 묶음 — `<section>` 에 이름이 없다(보고). 머리의 접기 단추(aria-expanded)를 가진 묶음으로 찾는다. */
function group(page: Page, name: string): Locator {
  return page.locator('section').filter({
    has: page.getByRole('button', { name, exact: true, expanded: true })
      .or(page.getByRole('button', { name, exact: true, expanded: false })),
  })
}
const rowIn = (scope: Locator, key: string) =>
  scope.getByRole('listitem').filter({ has: scope.page().getByRole('checkbox', { name: `${key} 고르기` }) })
const note = (page: Page) => page.locator('p[aria-live="polite"]')
const pickBar = (page: Page) => page.getByText(/^\d+건 선택됨$/).locator('..')
/** 줄의 «더 보기» 메뉴 — 역할·이름이 없다(보고). 메뉴 안의 «옮기기» 머리글의 부모로 찾는다(한 번에 하나만 열린다). */
const rowMenu = (page: Page) => page.getByText('옮기기', { exact: true }).locator('..')

/** 이 시험만의 «계획» 스프린트. 끝나면 지운다(담긴 것은 서버가 백로그로 돌려보낸다). */
async function ownSprint(api: any, name: string, keys: string[] = [], extra: { goal?: string } = {}) {
  const sprint = await createSprint(api.lead, { name, goal: extra.goal })
  if (keys.length) {
    const ids = await Promise.all(keys.map(async (k) => (await getIssue(api.lead, k)).id))
    await api.lead.ok('POST', '/api/issues/bulk-update', { ids, patch: { sprintId: sprint.id } })
  }
  return sprint
}

test.describe('백로그 — 들어가기', () => {
  test('레일 «백로그»로 들어가면 머리에 «백로그»와 «스프린트 만들기», 맨 아래에 «백로그» 묶음 (SURFACES §2 · §3.17)', async ({ page }) => {
    await gotoSurface(page, 'today')
    await openFromRail(page, 'backlog')
    await expect(page.getByRole('heading', { level: 1, name: '백로그', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: '스프린트 만들기' })).toBeVisible()
    await expect(group(page, '백로그')).toBeVisible()
  })

  test('키보드 `g` `l` 로 닿는다 (X-5)', async ({ page }) => {
    await gotoSurface(page, 'today')
    await page.keyboard.press('g')
    await page.keyboard.press('l')
    await expectSurface(page, 'backlog')
  })

  test('백로그 줄은 키·타입·제목과 에픽·진행 상태·담당·크기 칸을 늘 같은 자리에 둔다 — 값이 없어도 (§3.17)', async ({ page, api, tag }) => {
    const todo = await statusIn(api.lead, 'todo')
    const it = await api.lead.createIssue({ type: 'bug', title: `백로그 줄 ${tag}` })
    await gotoSurface(page, 'backlog')
    const row = rowIn(group(page, '백로그'), it.key)
    await expect(row.getByRole('link', { name: it.key })).toHaveAttribute('href', `#/issue?key=${it.key}`)
    await expect(row).toContainText('버그')
    await expect(row.getByRole('button', { name: `${it.key} 에픽 바꾸기` })).toHaveText('에픽 없음')
    await expect(row.getByRole('button', { name: `${it.key} 진행 상태 바꾸기` })).toHaveText(todo.name)
    await expect(row.getByRole('button', { name: `${it.key} 담당 바꾸기` })).toHaveText('담당 없음')
    await expect(row.getByRole('button', { name: `${it.key} 크기 바꾸기` })).toHaveText('-')
  })

  test('줄의 제목을 누르면 이슈 한 장으로 간다', async ({ page, api, tag }) => {
    const it = await api.lead.createIssue({ type: 'task', title: `백로그에서 열기 ${tag}` })
    await gotoSurface(page, 'backlog')
    await rowIn(group(page, '백로그'), it.key).getByRole('link', { name: `백로그에서 열기 ${tag}` }).click()
    await expectSurface(page, 'issue')
    await expect(page).toHaveURL(new RegExp(`key=${it.key}$`))
  })
})

test.describe('백로그 — 스프린트 만들기 · 고치기 · 지우기', () => {
  test('«스프린트 만들기» — 이름이 있어야 켜지고, 만들면 «계획» 묶음이 선다 · 비어 있으면 시작할 수 없다', async ({ page, api, tag }) => {
    const name = `G2 만든 스프린트 ${tag}`
    try {
      await gotoSurface(page, 'backlog')
      await page.getByRole('button', { name: '스프린트 만들기' }).click()
      const dlg = dialog(page, '스프린트 만들기')
      await expect(dlg.getByLabel('이름')).toBeFocused()
      await expect(dlg.getByRole('button', { name: '만들기' })).toBeDisabled()
      await dlg.getByLabel('이름').fill(name)
      await dlg.getByLabel('목표').fill(`목표 ${tag}`)
      await dlg.getByLabel('시작', { exact: true }).fill('2027-03-02')
      await dlg.getByLabel('종료', { exact: true }).fill('2027-03-15')
      const made = waitForApi(page, 'POST', '/api/sprints')
      await dlg.getByRole('button', { name: '만들기' }).click()
      expect((await made).ok()).toBe(true)
      await expect(dlg).toHaveCount(0)

      const g = group(page, name)
      await expect(g).toContainText('계획')
      await expect(g).toContainText('03/02~03/15')
      await expect(g).toContainText('0건')
      await expect(g).toContainText(`목표: 목표 ${tag}`)
      await expect(g.getByText('아직 담긴 것이 없습니다.')).toBeVisible()
      await expect(g.getByRole('button', { name: '시작', exact: true })).toBeDisabled()
    } finally {
      for (const s of await api.lead.ok<any[]>('GET', '/api/sprints')) if (s.name === name) await api.lead.call('DELETE', `/api/sprints/${s.id}`)
    }
  })

  test('종료일이 시작일보다 앞서면 «종료일이 시작일보다 앞설 수 없습니다.»로 막는다 · Escape 로 닫는다', async ({ page, tag }) => {
    await gotoSurface(page, 'backlog')
    await page.getByRole('button', { name: '스프린트 만들기' }).click()
    const dlg = dialog(page, '스프린트 만들기')
    await dlg.getByLabel('이름').fill(`G2 거꾸로 ${tag}`)
    await dlg.getByLabel('시작', { exact: true }).fill('2027-03-15')
    await dlg.getByLabel('종료', { exact: true }).fill('2027-03-02')
    let posted = false
    page.on('request', (r) => { if (r.method() === 'POST' && new URL(r.url()).pathname === '/api/sprints') posted = true })
    await dlg.getByRole('button', { name: '만들기' }).click()
    await expect(dlg.getByText('종료일이 시작일보다 앞설 수 없습니다.')).toBeVisible()
    expect(posted).toBe(false)
    await dlg.getByLabel('이름').press('Escape')
    await expect(dlg).toHaveCount(0)
  })

  test('«고치기» — 같은 폼으로 이름·목표를 고친다', async ({ page, api, tag }) => {
    const sprint = await ownSprint(api, `G2 고칠 스프린트 ${tag}`)
    try {
      await gotoSurface(page, 'backlog')
      await group(page, sprint.name).getByRole('button', { name: '고치기' }).click()
      const dlg = dialog(page, '스프린트 고치기')
      await expect(dlg.getByLabel('이름')).toHaveValue(sprint.name)
      await dlg.getByLabel('이름').fill(`G2 고친 스프린트 ${tag}`)
      await dlg.getByLabel('목표').fill(`고친 목표 ${tag}`)
      const saved = waitForApi(page, 'PATCH', `/api/sprints/${sprint.id}`)
      await dlg.getByRole('button', { name: '저장' }).click()
      expect((await saved).ok()).toBe(true)
      await expect(group(page, `G2 고친 스프린트 ${tag}`)).toContainText(`목표: 고친 목표 ${tag}`)
    } finally {
      await api.lead.call('DELETE', `/api/sprints/${sprint.id}`)
    }
  })

  test('«삭제» — 지우기 전에 담긴 것이 백로그로 돌아간다고 말하고, 지우면 정말 돌아간다 (§3.17)', async ({ page, api, tag }) => {
    const it = await api.lead.createIssue({ type: 'task', title: `돌아올 것 ${tag}` })
    // 이름 끝이 받침 있는 글자 — «을»(받침 없는 이름은 아래 시험).
    const sprint = await ownSprint(api, `G2 지울 스프린트 ${tag} 1반`, [it.key])
    try {
      await gotoSurface(page, 'backlog')
      const g = group(page, sprint.name)
      await g.getByRole('button', { name: '삭제', exact: true }).click()
      await expect(g.getByText('지우면 담긴 1건은 백로그로 돌아갑니다.')).toBeVisible()
      await g.getByRole('button', { name: '취소' }).click()
      await expect(g.getByText('지우면 담긴 1건은 백로그로 돌아갑니다.')).toHaveCount(0)

      await g.getByRole('button', { name: '삭제', exact: true }).click()
      const gone = waitForApi(page, 'DELETE', `/api/sprints/${sprint.id}`)
      await g.getByRole('button', { name: '삭제', exact: true }).click()
      expect((await gone).ok()).toBe(true)
      await expect(note(page)).toContainText(`'${sprint.name}'을 지웠습니다. 담겨 있던 1건은 백로그로 돌아갔습니다.`)
      await expect(group(page, sprint.name)).toHaveCount(0)
      await expect(rowIn(group(page, '백로그'), it.key)).toBeVisible()
      expect((await getIssue(api.lead, it.key)).sprintId).toBeNull()
    } finally {
      await api.lead.call('DELETE', `/api/sprints/${sprint.id}`)
    }
  })

  /* 예전에는 지운·시작 안내가 «을»을 박아 썼다 — 지금은 같은 화면의 다른 안내처럼 `josa()` 로 받침을 본다. */
  test('받침 없는 이름의 스프린트를 지우면 «…»를 지웠습니다 — 조사가 이름을 따른다', async ({ page, api, tag }) => {
    const sprint = await ownSprint(api, `G2 ${tag} 2주차`)
    try {
      await gotoSurface(page, 'backlog')
      const g = group(page, sprint.name)
      await g.getByRole('button', { name: '삭제', exact: true }).click()
      await g.getByRole('button', { name: '삭제', exact: true }).click()
      await expect(note(page)).toContainText(`'${sprint.name}'를 지웠습니다.`)
    } finally {
      await api.lead.call('DELETE', `/api/sprints/${sprint.id}`)
    }
  })

  test('팀원에게는 «스프린트 만들기»·«시작»·«고치기»·«삭제»가 없다 — 담기·순위는 그대로다 · 주소로 불러도 서버가 거절한다 (A-13.1 · 권한 스킴 sprint_manage)', async ({ pageAs, api, tag }) => {
    const it = await api.lead.createIssue({ type: 'task', title: `팀원 담기 ${tag}` })
    const sprint = await ownSprint(api, `G2 팀원 볼 스프린트 ${tag}`, [it.key])
    try {
      const page = await pageAs('member')
      await cutOff(page, 'GET', '/api/stream')
      await gotoSurface(page, 'backlog')
      const g = group(page, sprint.name)
      await expect(rowIn(g, it.key)).toBeVisible()
      await expect(page.getByRole('button', { name: '스프린트 만들기' })).toHaveCount(0)
      for (const name of ['시작', '고치기', '삭제']) await expect(g.getByRole('button', { name, exact: true })).toHaveCount(0)
      await expect(rowIn(g, it.key).getByRole('button', { name: `${it.key} 아래로` })).toBeVisible()
      const denied = await api.member.call('POST', '/api/sprints', { name: `G2 팀원 스프린트 ${tag}`, goal: '', startsOn: '2026-01-05', endsOn: '2026-01-16' })
      expect(denied.status).toBe(403)
      expect(denied.body?.detail).toBe('스프린트는 팀장, 관리자만 관리할 수 있습니다.')
      const all = await api.lead.ok<any[]>('GET', '/api/sprints')
      expect(all.some((s) => s.name === `G2 팀원 스프린트 ${tag}`)).toBe(false)
    } finally {
      await api.lead.call('DELETE', `/api/sprints/${sprint.id}`)
    }
  })

  /*
   * 화면이 받은 권한이 낡았을 때(창을 연 뒤 팀장이 권한 탭을 바꿨다) — 서버 거절의 사유(`detail`)를 그대로 말한다.
   * 예전에는 `message`(403 의 카탈로그 문구 «이 화면을 볼 권한이 없습니다.»)를 띄웠다. 낡은 권한은 `/me` 응답을 고쳐 흉내 낸다.
   */
  test('권한이 낡아 «스프린트 만들기»가 보였어도, 만들려 하면 «스프린트는 팀장·관리자만 관리할 수 있습니다.»라고 이유를 말한다', async ({ pageAs, tag }) => {
    const page = await pageAs('member')
    await cutOff(page, 'GET', '/api/stream')
    await rewriteJson(page, 'GET', '/api/me', (me) => ({ ...me, permissions: [...(me.permissions ?? []), 'sprint_manage'] }))
    await gotoSurface(page, 'backlog')
    await page.getByRole('button', { name: '스프린트 만들기' }).click()
    const dlg = dialog(page, '스프린트 만들기')
    await dlg.getByLabel('이름').fill(`G2 팀원 사유 ${tag}`)
    await dlg.getByRole('button', { name: '만들기' }).click()
    await expect(dlg.getByText('스프린트는 팀장, 관리자만 관리할 수 있습니다.')).toBeVisible()
  })
})

test.describe('백로그 — 담기 · 빼기', () => {
  test('행 «더 보기» → «옮기기»로 스프린트에 담고, 다시 «백로그»로 뺀다 (§3.17 · R-82)', async ({ page, api, tag }) => {
    const it = await api.lead.createIssue({ type: 'task', title: `담고 뺄 것 ${tag}` })
    const sprint = await ownSprint(api, `G2 담기 ${tag}`)
    try {
      await gotoSurface(page, 'backlog')
      await rowIn(group(page, '백로그'), it.key).getByRole('button', { name: `${it.key} 더 보기` }).click()
      const moved = waitForApi(page, 'POST', '/api/issues/bulk-update')
      await rowMenu(page).getByRole('button', { name: sprint.name, exact: true }).click()
      expect((await moved).ok()).toBe(true)
      await expect(note(page)).toContainText(new RegExp(`1건을 '${sprint.name}'(으로|로) 옮겼습니다\\.`))
      await expect(rowIn(group(page, sprint.name), it.key)).toBeVisible()
      await expect(rowIn(group(page, '백로그'), it.key)).toHaveCount(0)
      expect((await getIssue(api.lead, it.key)).sprintId).toBe(sprint.id)

      await rowIn(group(page, sprint.name), it.key).getByRole('button', { name: `${it.key} 더 보기` }).click()
      await rowMenu(page).getByRole('button', { name: '백로그', exact: true }).click()
      await expect(note(page)).toContainText(`1건을 '백로그'로 옮겼습니다.`)
      await expect(rowIn(group(page, '백로그'), it.key)).toBeVisible()
    } finally {
      await api.lead.call('DELETE', `/api/sprints/${sprint.id}`)
    }
  })

  test('여러 줄을 골라 아래 막대의 «옮길 곳»으로 한 번에 담는다 · «선택 해제»', async ({ page, api, tag }) => {
    const a = await api.lead.createIssue({ type: 'task', title: `한꺼번에 1 ${tag}` })
    const b = await api.lead.createIssue({ type: 'task', title: `한꺼번에 2 ${tag}` })
    const sprint = await ownSprint(api, `G2 한꺼번에 ${tag}`)
    try {
      await gotoSurface(page, 'backlog')
      const back = group(page, '백로그')
      await rowIn(back, a.key).getByRole('checkbox', { name: `${a.key} 고르기` }).check()
      await rowIn(back, b.key).getByRole('checkbox', { name: `${b.key} 고르기` }).check()
      await expect(page.getByText('2건 선택됨')).toBeVisible()

      const moved = waitForApi(page, 'POST', '/api/issues/bulk-update')
      await pickBar(page).getByRole('button', { name: sprint.name, exact: true }).click()
      expect((await moved).ok()).toBe(true)
      await expect(note(page)).toContainText(new RegExp(`2건을 '${sprint.name}'(으로|로) 옮겼습니다\\.`))
      await expect(rowIn(group(page, sprint.name), a.key)).toBeVisible()
      await expect(rowIn(group(page, sprint.name), b.key)).toBeVisible()
      await expect(page.getByText(/건 선택됨$/)).toHaveCount(0)

      await rowIn(group(page, sprint.name), a.key).getByRole('checkbox', { name: `${a.key} 고르기` }).check()
      await pickBar(page).getByRole('button', { name: '선택 해제' }).click()
      await expect(page.getByText(/건 선택됨$/)).toHaveCount(0)
    } finally {
      await api.lead.call('DELETE', `/api/sprints/${sprint.id}`)
    }
  })
})

test.describe('백로그 — 행에서 값 바꾸기', () => {
  test('크기 칸을 눌러 그 자리에서 고른다 — «1건의 크기를 «3»으로 바꿨습니다.» (§3.17 · 핵심 규칙 ③)', async ({ page, api, tag }) => {
    const it = await api.lead.createIssue({ type: 'task', title: `크기 ${tag}` })
    await gotoSurface(page, 'backlog')
    const row = rowIn(group(page, '백로그'), it.key)
    await row.getByRole('button', { name: `${it.key} 크기 바꾸기` }).click()
    const menu = row.getByRole('menu')
    await expect(menu.getByRole('menuitemradio', { name: '미입력' })).toHaveAttribute('aria-checked', 'true')
    const saved = waitForApi(page, 'POST', '/api/issues/bulk-update')
    await menu.getByRole('menuitemradio', { name: '3', exact: true }).click()
    expect((await saved).request().postDataJSON()).toEqual({ ids: [it.id], patch: { size: 3 } })
    await expect(note(page)).toContainText(`1건의 크기를 '3'으로 바꿨습니다.`)
    await expect(rowIn(group(page, '백로그'), it.key).getByRole('button', { name: `${it.key} 크기 바꾸기` })).toHaveText('3')
  })

  test('담당·에픽 칸도 같은 길이다', async ({ page, api, sessions, tag }) => {
    await api.lead.createEpic({ title: `행 에픽 ${tag}` })
    const it = await api.lead.createIssue({ type: 'task', title: `담당 에픽 ${tag}` })
    await gotoSurface(page, 'backlog')
    let row = rowIn(group(page, '백로그'), it.key)
    await row.getByRole('button', { name: `${it.key} 담당 바꾸기` }).click()
    await row.getByRole('menu').getByRole('menuitemradio', { name: sessions.member.user.name }).click()
    await expect(note(page)).toContainText(new RegExp(`1건의 담당을 '${sessions.member.user.name}'(으로|로) 바꿨습니다\\.`))

    row = rowIn(group(page, '백로그'), it.key)
    await row.getByRole('button', { name: `${it.key} 에픽 바꾸기` }).click()
    await row.getByRole('menu').getByRole('menuitemradio', { name: `행 에픽 ${tag}` }).click()
    await expect(rowIn(group(page, '백로그'), it.key).getByRole('button', { name: `${it.key} 에픽 바꾸기` })).toHaveText(`행 에픽 ${tag}`)
    const saved = await getIssue(api.lead, it.key)
    expect(saved.assigneeId).toBe(sessions.member.user.id)
    expect(saved.epic?.title).toBe(`행 에픽 ${tag}`)
  })

  test('진행 상태도 행에서 바꾼다 — 전이 규칙을 지난다 (핵심 규칙 ③ · A-13)', async ({ page, api, tag }) => {
    const [first] = await statusesOf(api.lead)
    const free = await freeTransition(api.lead, first.id)
    const it = await api.lead.createIssue({ type: 'task', title: `행 상태 ${tag}`, statusId: first.id })
    await gotoSurface(page, 'backlog')
    const row = rowIn(group(page, '백로그'), it.key)
    await row.getByRole('button', { name: `${it.key} 진행 상태 바꾸기` }).click()
    await row.getByRole('menu').getByRole('menuitemradio', { name: free.to.name }).click()
    await expect(note(page)).toContainText(new RegExp(`1건의 진행 상태를 '${free.to.name}'(으로|로) 바꿨습니다\\.`))
    expect((await getIssue(api.lead, it.key)).statusId).toBe(free.to.id)
  })

  test('전이 검증에 막히면 그 줄은 바뀌지 않고, 막은 이유가 그대로 돌아온다 — 판에서 끌 때와 같은 판정 (핵심 규칙 ③)', async ({ page, api, tag }) => {
    const guard = await dodGuarded(api.lead)
    const it = await api.lead.createIssue({ type: 'task', title: `행 막힘 ${tag}`, statusId: guard.from.id })
    await patchIssue(api.lead, it.key, { dod: [{ id: `d-${tag}`, text: '남은 일', checked: false }] })
    await gotoSurface(page, 'backlog')
    const row = rowIn(group(page, '백로그'), it.key)
    await row.getByRole('button', { name: `${it.key} 진행 상태 바꾸기` }).click()
    await row.getByRole('menu').getByRole('menuitemradio', { name: guard.to.name }).click()
    await expect(note(page)).toContainText(`바꾸지 못했습니다. ${it.key} `)
    await expect(note(page)).toContainText('(전이 검증)')
    expect((await getIssue(api.lead, it.key)).statusId).toBe(guard.from.id)
  })

  test('고른 여러 줄의 담당을 아래 막대에서 한 번에 바꾼다 — 한 줄일 때와 같은 축·같은 길', async ({ page, api, sessions, tag }) => {
    const a = await api.lead.createIssue({ type: 'task', title: `여러 담당 1 ${tag}` })
    const b = await api.lead.createIssue({ type: 'task', title: `여러 담당 2 ${tag}` })
    await gotoSurface(page, 'backlog')
    const back = group(page, '백로그')
    await rowIn(back, a.key).getByRole('checkbox', { name: `${a.key} 고르기` }).check()
    await rowIn(back, b.key).getByRole('checkbox', { name: `${b.key} 고르기` }).check()
    const bar = pickBar(page)
    await bar.getByRole('button', { name: '고른 2건의 담당 바꾸기' }).click()
    const saved = waitForApi(page, 'POST', '/api/issues/bulk-update')
    await bar.getByRole('menu').getByRole('menuitemradio', { name: sessions.lead.user.name }).click()
    expect((await saved).request().postDataJSON().ids.sort()).toEqual([a.id, b.id].sort())
    await expect(note(page)).toContainText(new RegExp(`2건의 담당을 '${sessions.lead.user.name}'(으로|로) 바꿨습니다\\.`))
    expect((await getIssue(api.lead, a.key)).assigneeId).toBe(sessions.lead.user.id)
    expect((await getIssue(api.lead, b.key)).assigneeId).toBe(sessions.lead.user.id)
  })

  test('칸 메뉴는 Escape 로 닫힌다 — 바꾸지 않는다', async ({ page, api, tag }) => {
    const it = await api.lead.createIssue({ type: 'task', title: `메뉴 닫기 ${tag}` })
    await gotoSurface(page, 'backlog')
    const row = rowIn(group(page, '백로그'), it.key)
    await row.getByRole('button', { name: `${it.key} 크기 바꾸기` }).click()
    await expect(row.getByRole('menu')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(row.getByRole('menu')).toHaveCount(0)
    await expect(row.getByRole('button', { name: `${it.key} 크기 바꾸기` })).toHaveAttribute('aria-expanded', 'false')
  })

  /*
   * 예전에는 다시 읽기(`load`)가 안내 줄을 통째로 지웠다 — 남이 아무 이슈나 옮기면 방금 한 일의 결과가 닫기 전에 사라졌다.
   * 지금은 다시 읽기가 자기가 쓴 실패(목록을 못 받았다)만 지운다.
   */
  test('남이 이슈를 옮겨도 방금 한 일의 안내 줄은 남는다 — 닫기를 누를 때까지', async ({ page, api, tag }) => {
    const [first] = await statusesOf(api.lead)
    const free = await freeTransition(api.lead, first.id)
    const mine = await api.lead.createIssue({ type: 'task', title: `안내 남기 ${tag}` })
    const elsewhere = await api.member.createIssue({ type: 'task', title: `남의 일 ${tag}`, statusId: first.id })
    // 열린 스프린트를 비워 둔다 — 그러면 다시 읽기(`load`)가 백로그 하나만 받고 곧바로 끝나서, «남의 일»의 상태 칸이
    // 바뀌어 보이는 그 그림에서 다시 읽기가 끝나 있다(스프린트별 목록을 기다리는 사이에 단언이 먼저 끝나지 않게).
    await fulfillJson(page, 'GET', '/api/sprints', [])
    await gotoSurface(page, 'backlog')
    const row = rowIn(group(page, '백로그'), mine.key)
    await row.getByRole('button', { name: `${mine.key} 크기 바꾸기` }).click()
    await row.getByRole('menu').getByRole('menuitemradio', { name: '5', exact: true }).click()
    await expect(note(page)).toContainText(`1건의 크기를 '5'로 바꿨습니다.`)

    // 팀원이 다른 이슈를 옮긴다 → 이 화면이 이벤트를 받아 다시 읽는다 → 그 이슈의 상태 칸이 바뀐다
    await transitionIssue(api.member, elsewhere.key, free.to.id)
    await expect(rowIn(group(page, '백로그'), elsewhere.key).getByRole('button', { name: `${elsewhere.key} 진행 상태 바꾸기` }))
      .toHaveText(free.to.name, { timeout: 15_000 })
    await expect(note(page)).toContainText(`1건의 크기를 '5'로 바꿨습니다.`)
  })
})

test.describe('백로그 — 순위', () => {
  test('위·아래로 한 칸씩, «맨 위로»로 한 번에 — 다시 열어도 그 차례다 (§3.17 순위 · R-82)', async ({ page, api, tag }) => {
    const a = await api.lead.createIssue({ type: 'task', title: `순위 가 ${tag}` })
    const b = await api.lead.createIssue({ type: 'task', title: `순위 나 ${tag}` })
    const c = await api.lead.createIssue({ type: 'task', title: `순위 다 ${tag}` })
    // 이 시험만의 스프린트에 담아 둔다 — 백로그 묶음은 남의 줄과 섞인다.
    const sprint = await ownSprint(api, `G2 순위 ${tag}`, [a.key, b.key, c.key])
    try {
      await gotoSurface(page, 'backlog')
      const g = () => group(page, sprint.name)
      const order = async () => {
        const ys = await Promise.all([a, b, c].map(async (x) => ({ key: x.key, y: await topOf(rowIn(g(), x.key)) })))
        return ys.sort((p, q) => p.y - q.y).map((x) => x.key)
      }
      await expect.poll(order).toEqual([a.key, b.key, c.key])
      await expect(rowIn(g(), a.key).getByRole('button', { name: `${a.key} 위로` })).toBeDisabled()
      await expect(rowIn(g(), c.key).getByRole('button', { name: `${c.key} 아래로` })).toBeDisabled()

      const saved = waitForApi(page, 'POST', '/api/backlog/reorder')
      await rowIn(g(), a.key).getByRole('button', { name: `${a.key} 아래로` }).click()
      expect((await saved).ok()).toBe(true)
      await expect.poll(order).toEqual([b.key, a.key, c.key])

      await rowIn(g(), c.key).getByRole('button', { name: `${c.key} 더 보기` }).click()
      await rowMenu(page).getByRole('button', { name: '맨 위로' }).click()
      await expect.poll(order).toEqual([c.key, b.key, a.key])

      await page.reload()
      await expect(g()).toBeVisible()
      await expect.poll(order).toEqual([c.key, b.key, a.key])
    } finally {
      await api.lead.call('DELETE', `/api/sprints/${sprint.id}`)
    }
  })

  /* 순위는 우선순위가 아니다 — 차례를 바꿔도 «높음·보통»은 그대로다(핵심 규칙 · 예전 서버가 덮어썼다). */
  test('순서를 바꿔도 우선순위는 그대로다 — 순위는 우선순위가 아니다 (§3.17 핵심 규칙)', async ({ page, api, tag }) => {
    const a = await api.lead.createIssue({ type: 'task', title: `우선 가 ${tag}` })
    const b = await api.lead.createIssue({ type: 'task', title: `우선 나 ${tag}` })
    await patchIssue(api.lead, a.key, { priority: 'high' })
    const sprint = await ownSprint(api, `G2 우선 ${tag}`, [a.key, b.key])
    try {
      await gotoSurface(page, 'backlog')
      const saved = waitForApi(page, 'POST', '/api/backlog/reorder')
      await rowIn(group(page, sprint.name), a.key).getByRole('button', { name: `${a.key} 아래로` }).click()
      await saved
      expect((await getIssue(api.lead, a.key)).priority).toBe('high')
      expect((await getIssue(api.lead, b.key)).priority).toBe('normal')
    } finally {
      await api.lead.call('DELETE', `/api/sprints/${sprint.id}`)
    }
  })
})

test.describe('백로그 — 묶음 · 합계', () => {
  test('하위 이슈는 따로 줄에 서지 않고 부모 줄 안에 «하위 완료/전체»로 접힌다 (핵심 규칙 ②)', async ({ page, api, tag }) => {
    const done = await statusIn(api.lead, 'done')
    const parent = await api.lead.createIssue({ type: 'story', title: `부모 줄 ${tag}` })
    const s1 = await api.lead.createSubtask({ parentId: parent.id, title: `하위 줄 1 ${tag}` })
    const s2 = await api.lead.createSubtask({ parentId: parent.id, title: `하위 줄 2 ${tag}` })
    await transitionIssue(api.lead, s1.key, done.id)
    await gotoSurface(page, 'backlog')
    const back = group(page, '백로그')
    const row = rowIn(back, parent.key)
    await expect(row.getByRole('link', { name: '1/2' })).toHaveAttribute('title', '하위 이슈 1 / 2')
    await expect(rowIn(back, s1.key)).toHaveCount(0)
    await expect(rowIn(back, s2.key)).toHaveCount(0)
  })

  test('스프린트 머리에 건수·크기 합·완료·크기 미입력을, 아래에 «이번» 포인트를 숫자로 놓는다 (§3.17 · F-05.5)', async ({ page, api, tag }) => {
    const done = await statusIn(api.lead, 'done')
    const a = await api.lead.createIssue({ type: 'task', title: `포인트 3 ${tag}` })
    const b = await api.lead.createIssue({ type: 'task', title: `포인트 5 ${tag}` })
    const c = await api.lead.createIssue({ type: 'task', title: `포인트 없음 ${tag}` })
    await patchIssue(api.lead, a.key, { size: 3 })
    await patchIssue(api.lead, b.key, { size: 5 })
    await transitionIssue(api.lead, a.key, done.id)
    const sprint = await ownSprint(api, `G2 포인트 ${tag}`, [a.key, b.key, c.key])
    try {
      await gotoSurface(page, 'backlog')
      const g = group(page, sprint.name)
      await expect(g).toContainText('3건, 크기 8, 완료 1')
      await expect(g.getByText('크기 미입력 1건')).toBeVisible()
      await expect(g.getByText('포인트', { exact: true })).toBeVisible()
      await expect(g.getByText('이번', { exact: true }).locator('..')).toContainText('8')
      // 「이만큼 담으세요」 같은 권고는 없다 — 숫자를 나란히 놓기만 한다(F-05.5)
      await expect(g.getByText(/담으세요|권장/)).toHaveCount(0)
    } finally {
      await api.lead.call('DELETE', `/api/sprints/${sprint.id}`)
    }
  })

  test('묶음 머리를 누르면 접히고 다시 누르면 펴진다', async ({ page, api, tag }) => {
    const it = await api.lead.createIssue({ type: 'task', title: `접기 ${tag}` })
    const sprint = await ownSprint(api, `G2 접기 ${tag}`, [it.key])
    try {
      await gotoSurface(page, 'backlog')
      const head = page.getByRole('button', { name: sprint.name, exact: true, expanded: true })
      await head.click()
      await expect(page.getByRole('button', { name: sprint.name, exact: true, expanded: false })).toBeVisible()
      await expect(page.getByRole('checkbox', { name: `${it.key} 고르기` })).toHaveCount(0)
      await page.getByRole('button', { name: sprint.name, exact: true, expanded: false }).click()
      await expect(page.getByRole('checkbox', { name: `${it.key} 고르기` })).toBeVisible()
    } finally {
      await api.lead.call('DELETE', `/api/sprints/${sprint.id}`)
    }
  })
})

test.describe('백로그 — 오류 · 저하', () => {
  test('백로그를 못 받으면 서버가 준 이유를 안내 줄에 적는다', async ({ page }) => {
    await failWith(page, 'GET', '/api/backlog', 500, '백로그를 읽지 못했습니다.')
    await gotoSurface(page, 'backlog')
    await expect(note(page)).toContainText('백로그를 읽지 못했습니다.')
  })

  test('연결이 끊기면 «오프라인» 안내 — «스프린트 만들기»가 잠긴다 (저하)', async ({ page }) => {
    await cutOff(page, 'GET', '/api/sprints')
    await gotoSurface(page, 'backlog')
    await expect(page.getByText('오프라인입니다. 마지막으로 받은 내용입니다.')).toBeVisible()
    await expect(page.getByRole('button', { name: '스프린트 만들기' })).toBeDisabled()
  })
})
