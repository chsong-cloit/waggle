import type { Locator, Page } from '@playwright/test'
import {
  test,
  expect,
  API_DIRECT,
  STUB,
  expectSurface,
  gotoSurface,
  openFromRail,
  waitForApi,
  type Role,
} from './fixtures.ts'
import {
  cutOff,
  day,
  dodGuarded,
  findIssues,
  freeTransition,
  fulfillJson,
  getIssue,
  hold,
  openStream,
  patchIssue,
  recordRequests,
  rewriteJson,
  sentRequests,
  statusesOf,
  topOf,
} from './helpers/g2.ts'

/**
 * `issue` — 이슈 한 장. 기획서 추가분 `docs-v2/06-screens/issue.md` · `docs-v2/02-ux/SURFACES.md` §3.5(핵심 규칙 ①~④) ·
 * `design-system/screens/issue/README.md` · 화면 `src/screens/issue.tsx` 의 실제 동작.
 * 들어가는 길은 실제 딥링크 `#/issue?key=WGL-N` 이다(목록 행·보드 카드·백로그 줄에서 오는 길은 각 표면 시험에 있다).
 *
 * ── 출처 → 시험 ─────────────────────────────────────────────────────────
 *  §2 도달(딥링크) · 핵심 규칙 ①(한 장 · 이정표 = 절 머리)    → 「딥링크로 열면 한 장에 절이 다 있다」 · 「이정표를 누르면 그 절이 «지금»」 · 없는 키
 *  핵심 규칙 ④(위로 가는 길)                                → 「하위 이슈는 에픽 › 부모 › 하위 이슈」 · 「에픽 없는 이슈는 단계만」 · 「에픽 링크가 그 에픽을 연다」
 *  §3.5 제목·설명·완료 조건                                  → 「제목 Enter 저장」 · 「Escape 로 되돌린 제목은 저장되지 않는다」 · 「설명은 칸을 떠나면 저장」 · 「완료 조건 추가·체크·삭제」
 *  §3.5 «AI로 채우기»(스텁) · 추가분 I-1                     → 「설명 칸을 초안으로 채운다 — «저장 안 됨» · 칸을 떠나면 저장」
 *  핵심 규칙 ②(하위 = 이슈 한 건)                           → 「등록 자리에서 담당·우선순위·크기·종료 예정·설명」 · 「제목 없으면 막는다」 · 「차례 위·아래」 · 「하위의 하위는 없다」
 *  핵심 규칙 ③(AI로 쪼개기 = 에픽과 같은 절차)              → 「시킬 말이 필요하면 비활성」 · 「후보만 → 고친 대로 → 10초 되돌리기」(후보 응답 고정) · 「호출 실패 사유」
 *                                                              + 「후보 0건에 «아직 만들어지지 않았습니다»를 말하지 않는다」
 *  §3.5 «크기 추정»                                          → 「추정값을 크기에 넣는다 · 추정 불가 사유」(응답 고정 — 과거 이슈 데이터에 따라 갈린다)
 *  §3.5 상태(A-11 · A-13)                                    → 「옆 칸 상태 = 판과 같은 전이」 · 「머리의 전이 단추」 · 「막히면 막은 규칙 전부 + 이동 + 예외(사유 필수)」
 *  §3.5 담당·상위 에픽·우선순위·크기·스프린트·라벨·예정일      → 「나에게」 · 「상위 에픽이 계층에 뜬다」 · 「나머지 칸」
 *  §3.5 첨부 링크 · 링크                                     → 「파일을 붙이고 지운다」 · 「이슈를 찾아 잇고 끊는다」
 *  코멘트 · 활동                                             → 「Enter 로 남기고 고친다 · @멘션」 · 「목록 전 멘션도 서버가 읽는다」 · 「활동이 사람 말로」 + 우선순위 이름표 · 생성 기록 «만듦»
 *  «AI로 짓기»(→ code-session) · 알림·투표·복제·보관·삭제·키 복사 → 각 하나
 *  에픽 한 장(level epic)                                    → 「에픽은 에픽 화면으로 보낸다 — 하위·상태·AI 칸이 없다」
 *  오류 · 실시간                                             → 「처음부터 못 받으면 이유 + 다시 시도」 · 「남이 고치면 따라간다」
 *  권한(전체)                                                → 「팀장·관리자도 같은 한 장」
 *
 * ── 자동화하지 않은 것 ─────────────────────────────────────────────────
 *  AI 관여 요약(F-12.5)의 숫자 — 옆 칸이 처음 한 번만 읽고(`/ai-summary`) 다시 읽지 않는다. 실행 기록은 다른 시험의 실행과
 *    섞이지 않지만, 「초안 N건 반영」은 worker 가 도는 순서에 따라 늦게 찬다 — 블록이 뜨는 것까지만 본다.
 *  첨부 요약(worker) 결과 — 다른 표면(첨부 요약) 책임이다. 올리고 지우는 것만 본다.
 *  붙여넣기·끌어 놓기 첨부 — 같은 `upload` 로 간다. 파일 고르기로 대신한다.
 *  사용자 정의 칸 — 이 프로젝트에 정의된 칸이 없다(프로젝트 설정 표면이 만든다 — 만들면 다른 시험이 보는 상태가 바뀐다).
 */

const sec = (page: Page, id: 'body' | 'children' | 'links' | 'attachments' | 'comments' | 'activity'): Locator =>
  // 절(테두리 상자)에 역할·이름이 없다(보고) — 이정표가 쓰는 `data-section` 으로 찾는다.
  page.locator(`[data-section="${id}"]`)
const side = (page: Page) => page.getByRole('complementary')
const titleBox = (page: Page) => page.getByRole('textbox', { name: '제목', exact: true })

async function open(page: Page, key: string) {
  await gotoSurface(page, 'issue', { key })
  await expect(titleBox(page)).toBeVisible()
}

test.describe('이슈 한 장 — 들어가기 · 한 장', () => {
  test('딥링크로 열면 키·타입·제목이 머리에 있고, 본문·하위·링크·첨부·코멘트·활동이 탭이 아니라 한 장에 다 있다 (핵심 규칙 ①)', async ({ page, api, tag }) => {
    const it = await api.member.createIssue({ type: 'bug', title: `한 장 ${tag}` })
    await open(page, it.key)
    await expectSurface(page, 'issue')
    await expect(page.getByText(it.key, { exact: true }).first()).toBeVisible()
    await expect(titleBox(page)).toHaveValue(`한 장 ${tag}`)

    const nav = page.getByRole('navigation', { name: '이슈 내용' })
    const labels = ['본문', '하위 이슈', '링크', '첨부', '코멘트', '활동']
    for (const label of labels) {
      await expect(nav.getByRole('button', { name: new RegExp(`^${label}`) })).toBeVisible()
      // 절 머리 이름은 이정표 이름과 글자 그대로 같고, 누르지 않아도 이미 그려져 있다
      await expect(page.getByRole('heading', { level: 2, name: label, exact: true })).toBeAttached()
    }
  })

  test('이정표를 누르면 그 절로 데려가고 그 이정표가 «지금»이 된다 — Enter 로도 (핵심 규칙 ①)', async ({ page, api, tag }) => {
    const it = await api.member.createIssue({ type: 'task', title: `이정표 ${tag}` })
    await open(page, it.key)
    const nav = page.getByRole('navigation', { name: '이슈 내용' })
    await expect(nav.getByRole('button', { name: '본문' })).toHaveAttribute('aria-current', 'true')

    await nav.getByRole('button', { name: /^링크/ }).click()
    await expect(nav.getByRole('button', { name: /^링크/ })).toHaveAttribute('aria-current', 'true')
    await expect(page.getByRole('heading', { level: 2, name: '링크', exact: true })).toBeInViewport()

    await nav.getByRole('button', { name: /^하위 이슈/ }).focus()
    await page.keyboard.press('Enter')
    await expect(nav.getByRole('button', { name: /^하위 이슈/ })).toHaveAttribute('aria-current', 'true')
  })

  /*
   * 절이 짧은 이슈에서 «코멘트»를 누르면 화면이 바닥에 닿는다. 예전에는 스크롤 감시의 «바닥이면 마지막 절»이 덮어써
   * «활동»이 켜졌다. 지금은 방금 누른 절이 화면 안에 있으면 그것이 «지금»이다(`issue.tsx` pinned).
   */
  test('짧은 이슈에서도 «코멘트»를 누르면 «코멘트»가 켜진다 — 바닥에 닿았다고 «활동»으로 바뀌지 않는다', async ({ page, api, tag }) => {
    const it = await api.member.createIssue({ type: 'task', title: `짧은 이슈 ${tag}` })
    await open(page, it.key)
    const nav = page.getByRole('navigation', { name: '이슈 내용' })
    await nav.getByRole('button', { name: /^코멘트/ }).click()
    await expect(page.getByRole('heading', { level: 2, name: '코멘트', exact: true })).toBeInViewport()
    await expect(nav.getByRole('button', { name: /^코멘트/ })).toHaveAttribute('aria-current', 'true')
  })

  test('없는 키로 열면 서버가 준 이유와 «다시 시도»', async ({ page, tag }) => {
    await gotoSurface(page, 'issue', { key: `NOPE-${tag}` })
    await expect(page.getByText('대상이 사라졌습니다.')).toBeVisible()
    await expect(page.getByRole('button', { name: '다시 시도' })).toBeVisible()
  })

  test('처음부터 서버에 닿지 못하면 «서버에 연결할 수 없습니다» — «다시 시도»로 다시 받는다', async ({ page, api, tag }) => {
    const it = await api.member.createIssue({ type: 'task', title: `끊김 ${tag}` })
    await cutOff(page, 'GET', `/api/issues/${it.key}`)
    await gotoSurface(page, 'issue', { key: it.key })
    await expect(page.getByText('서버에 연결할 수 없습니다')).toBeVisible()
    await page.unrouteAll({ behavior: 'ignoreErrors' })
    await page.getByRole('button', { name: '다시 시도' }).click()
    await expect(titleBox(page)).toHaveValue(`끊김 ${tag}`)
  })
})

test.describe('이슈 한 장 — 위로 가는 길', () => {
  test('하위 이슈는 «에픽 › 부모 이슈 › 하위 이슈»를 적고, 부모를 누르면 부모 한 장으로 간다 (핵심 규칙 ④)', async ({ page, api, tag }) => {
    const epic = await api.member.createEpic({ title: `계층 에픽 ${tag}` })
    const parent = await api.member.createIssue({ type: 'story', title: `계층 부모 ${tag}`, epicId: epic.id })
    const child = await api.member.createSubtask({ parentId: parent.id, title: `계층 하위 ${tag}` })
    await open(page, child.key)

    const crumbs = page.getByRole('navigation', { name: '계층' })
    await expect(crumbs.getByRole('link', { name: `에픽: 계층 에픽 ${tag}` })).toBeVisible()
    await expect(crumbs.getByRole('link', { name: new RegExp(`${parent.key}.*계층 부모 ${tag}`) })).toBeVisible()
    await expect(crumbs.getByText('하위 이슈', { exact: true })).toBeVisible()

    await crumbs.getByRole('link', { name: new RegExp(parent.key) }).click()
    await expect(page).toHaveURL(new RegExp(`key=${parent.key}$`))
    await expect(titleBox(page)).toHaveValue(`계층 부모 ${tag}`)
    await expect(page.getByRole('navigation', { name: '계층' }).getByText('이슈', { exact: true })).toBeVisible()
  })

  test('에픽에 안 붙은 이슈는 «에픽 없음»을 적지 않고 지금 단계(«이슈»)만 적는다 (핵심 규칙 ④)', async ({ page, api, tag }) => {
    const it = await api.member.createIssue({ type: 'task', title: `에픽 없는 ${tag}` })
    await open(page, it.key)
    const crumbs = page.getByRole('navigation', { name: '계층' })
    await expect(crumbs).toHaveText('이슈')
    await expect(crumbs.getByRole('link')).toHaveCount(0)
  })

  /* 계층의 에픽 링크는 `#/epics?epic=<id>` — 에픽 화면이 그 에픽을 골라 연다(예전에는 `#/epics` 첫머리에 떨어졌다). */
  test('계층의 에픽 링크를 누르면 그 에픽의 상세가 열린다 (epics §2 도달 «이슈 한 장의 상위 에픽 링크»)', async ({ page, api, tag }) => {
    const epic = await api.member.createEpic({ title: `링크 에픽 ${tag}` })
    const it = await api.member.createIssue({ type: 'task', title: `링크 이슈 ${tag}`, epicId: epic.id })
    await open(page, it.key)
    await page.getByRole('navigation', { name: '계층' }).getByRole('link', { name: `에픽: 링크 에픽 ${tag}` }).click()
    await expectSurface(page, 'epics')
    await expect(page.getByRole('dialog', { name: `에픽 링크 에픽 ${tag}` })).toBeVisible()
  })
})

test.describe('이슈 한 장 — 본문', () => {
  test('제목을 고치고 Enter 를 치면 저장된다', async ({ page, api, tag }) => {
    const it = await api.member.createIssue({ type: 'task', title: `제목 ${tag}` })
    await open(page, it.key)
    await titleBox(page).fill(`고친 제목 ${tag}`)
    const saved = waitForApi(page, 'PATCH', `/api/issues/${it.id}`)
    await titleBox(page).press('Enter')
    expect((await saved).ok()).toBe(true)
    expect((await getIssue(api.member, it.key)).title).toBe(`고친 제목 ${tag}`)
  })

  /* 예전에는 Escape 뒤 `blur()` 의 `onBlur` 가 아직 안 바뀐 `draft`(친 글)로 저장했다 — 지금은 버린다는 표시를 따로 든다. */
  test('제목 칸에서 Escape 로 되돌린 글은 저장되지 않는다', async ({ page, api, tag }) => {
    const it = await api.member.createIssue({ type: 'task', title: `되돌림 ${tag}` })
    await open(page, it.key)
    await recordRequests(page)
    await titleBox(page).fill(`버릴 제목 ${tag}`)
    await titleBox(page).press('Escape')
    await expect(titleBox(page)).toHaveValue(`되돌림 ${tag}`)
    const patches = (await sentRequests(page)).filter((r) => r.method === 'PATCH' && r.path === `/api/issues/${it.id}`)
    expect(patches.map((r) => r.body)).toEqual([])
  })

  test('설명은 칸을 떠나면 저장된다', async ({ page, api, tag }) => {
    const it = await api.member.createIssue({ type: 'task', title: `설명 ${tag}` })
    await open(page, it.key)
    const desc = page.getByRole('textbox', { name: '설명', exact: true })
    await desc.fill(`재현: 버튼을 두 번 누른다 ${tag}`)
    const saved = waitForApi(page, 'PATCH', `/api/issues/${it.id}`)
    await titleBox(page).focus()
    expect((await saved).ok()).toBe(true)
    expect((await getIssue(api.member, it.key)).description).toBe(`재현: 버튼을 두 번 누른다 ${tag}`)
  })

  test('«AI로 채우기»는 설명 칸에 초안을 넣고 «저장 안 됨»을 말한다 — 칸을 떠나면 저장된다 (§3.5 · A-11 · 추가분 I-1)', async ({ page, api, tag }) => {
    // 이 초안의 근거는 상위 에픽·형제 이슈다(`issue.service.ts` draft) — 에픽에 붙여야 근거가 선다.
    const epic = await api.member.createEpic({ title: `AI 설명 에픽 ${tag}` })
    const it = await api.member.createIssue({ type: 'task', title: `AI 설명 ${tag}`, epicId: epic.id })
    await open(page, it.key)
    const asked = waitForApi(page, 'POST', `/api/issues/${it.id}/draft`)
    await sec(page, 'body').getByRole('button', { name: 'AI로 채우기' }).click()
    expect((await asked).ok()).toBe(true)
    const desc = page.getByRole('textbox', { name: '설명', exact: true })
    // 스텁은 받은 프롬프트를 되돌려 준다 — 이 이슈의 제목이 실렸는지가 곧 «이 이슈를 읽었다»다.
    await expect(desc).toHaveValue(new RegExp(`이슈 제목: AI 설명 ${tag}`))
    expect((await getIssue(api.member, it.key)).description).toBe('')

    // 초안을 받자마자 저장하지 않는다(A-11) — 대신 «저장 안 됨»을 말하고, 읽고 고칠 자리(칸)로 포커스를 옮긴다.
    const unsaved = sec(page, 'body').getByText('저장 안 됨', { exact: true })
    await expect(unsaved).toBeVisible()
    await expect(desc).toBeFocused()
    const saved = waitForApi(page, 'PATCH', `/api/issues/${it.id}`)
    await titleBox(page).focus()
    expect((await saved).ok()).toBe(true)
    await expect(unsaved).toHaveCount(0)
    expect((await getIssue(api.member, it.key)).description).toContain(`AI 설명 ${tag}`)
  })

  test('«AI로 채우기» 초안을 건드리지 않고 화면을 떠나도 저장된다 — 말없이 사라지지 않는다 (추가분 I-1)', async ({ page, api, tag }) => {
    const epic = await api.member.createEpic({ title: `떠나도 에픽 ${tag}` })
    const it = await api.member.createIssue({ type: 'task', title: `떠나도 저장 ${tag}`, epicId: epic.id })
    await open(page, it.key)
    await sec(page, 'body').getByRole('button', { name: 'AI로 채우기' }).click()
    await expect(sec(page, 'body').getByText('저장 안 됨', { exact: true })).toBeVisible()
    // 레일로 떠난다(같은 페이지 안의 이동 — 새로 고침은 화면을 거두는 순서를 거치지 않는다)
    await openFromRail(page, 'issues')
    await expect.poll(async () => (await getIssue(api.member, it.key)).description).toContain(`떠나도 저장 ${tag}`)
  })

  test('근거(상위 에픽·형제 이슈)가 없으면 «근거 없음 —»으로 말하고 설명 칸을 비워 둔다 (A-12)', async ({ page, api, tag }) => {
    const it = await api.member.createIssue({ type: 'task', title: `근거 없는 ${tag}` })
    await open(page, it.key)
    await sec(page, 'body').getByRole('button', { name: 'AI로 채우기' }).click()
    // 이 초안의 근거는 팀 문서가 아니라 상위 에픽·같은 에픽의 이슈다 — 사유도 그것을 말한다(추가분 §7)
    await expect(sec(page, 'body').getByText('근거가 없습니다. 이 이슈가 에픽에 들어 있지 않아 읽을 것이 없습니다.')).toBeVisible()
    await expect(page.getByRole('textbox', { name: '설명', exact: true })).toHaveValue('')
  })

  test('완료 조건 — 추가(Enter)·체크·삭제, 개수는 «체크 / 전체»', async ({ page, api, tag }) => {
    const it = await api.member.createIssue({ type: 'task', title: `완료 조건 ${tag}` })
    await open(page, it.key)
    const body = sec(page, 'body')
    await expect(body.getByText('완료 조건이 없습니다.')).toBeVisible()

    let saved = waitForApi(page, 'PATCH', `/api/issues/${it.id}`)
    await body.getByRole('textbox', { name: '완료 조건 추가' }).fill(`두 번 눌러도 한 번만 저장 ${tag}`)
    await body.getByRole('textbox', { name: '완료 조건 추가' }).press('Enter')
    await saved
    await expect(body.getByText('0 / 1')).toBeVisible()

    // 체크 표시는 저장 응답이 온 뒤에 바뀐다(화면이 먼저 바꾸지 않는다) — 누르고 저장을 기다린다.
    saved = waitForApi(page, 'PATCH', `/api/issues/${it.id}`)
    await body.getByRole('checkbox', { name: `두 번 눌러도 한 번만 저장 ${tag}` }).click()
    await saved
    await expect(body.getByRole('checkbox', { name: `두 번 눌러도 한 번만 저장 ${tag}` })).toBeChecked()
    await expect(body.getByText('1 / 1')).toBeVisible()

    saved = waitForApi(page, 'PATCH', `/api/issues/${it.id}`)
    await body.getByRole('button', { name: `'두 번 눌러도 한 번만 저장 ${tag}' 삭제` }).click()
    await saved
    await expect(body.getByText('완료 조건이 없습니다.')).toBeVisible()
    expect((await getIssue(api.member, it.key)).dod).toEqual([])
  })
})

test.describe('이슈 한 장 — 하위 이슈', () => {
  test('하위 이슈 등록 자리에서 담당·우선순위·크기·종료 예정·설명까지 받는다 — 서버는 타입·부모·에픽만 고정한다 (핵심 규칙 ②)', async ({ page, api, me, tag }) => {
    const epic = await api.member.createEpic({ title: `하위 에픽 ${tag}` })
    const parent = await api.member.createIssue({ type: 'story', title: `하위 부모 ${tag}`, epicId: epic.id })
    await open(page, parent.key)
    const box = sec(page, 'children')
    await expect(box.getByText('하위 이슈가 없습니다.')).toBeVisible()

    await box.getByRole('button', { name: '하위 이슈 등록' }).click()
    await expect(box.getByRole('textbox', { name: '하위 이슈 제목' })).toBeFocused()
    await box.getByRole('textbox', { name: '하위 이슈 제목' }).fill(`하위 하나 ${tag}`)
    await box.getByRole('combobox', { name: '하위 이슈 담당' }).selectOption({ label: me!.user.name })
    await box.getByRole('combobox', { name: '하위 이슈 우선순위' }).selectOption({ label: '높음' })
    await box.getByRole('combobox', { name: '하위 이슈 크기' }).selectOption({ label: '3' })
    await box.getByLabel('하위 이슈 종료 예정').fill(day(7))
    await box.getByRole('textbox', { name: '하위 이슈 설명' }).fill('하위 설명')
    await expect(box.getByText('하위 이슈로 만들어집니다. 상태, 에픽은 이 이슈를 따라갑니다.')).toBeVisible()

    const made = waitForApi(page, 'POST', '/api/issues')
    await box.getByRole('button', { name: '등록', exact: true }).click()
    const child = await (await made).json()

    const row = box.getByRole('row').filter({ hasText: child.key })
    await expect(row).toContainText(`하위 하나 ${tag}`)
    await expect(row).toContainText(me!.user.name)
    await expect(row).toContainText('높음')
    await expect(row).toContainText('3')
    await expect(row).toContainText(day(7))
    await expect(box.getByText('0 / 1')).toBeVisible()

    const saved = await getIssue(api.member, child.key)
    expect(saved).toMatchObject({ level: 'subtask', parentId: parent.id, epicId: epic.id, priority: 'high', size: 3, description: '하위 설명' })
  })

  test('제목 없이 «등록»하면 «제목을 입력하세요.» · «취소»로 닫는다', async ({ page, api, tag }) => {
    const parent = await api.member.createIssue({ type: 'story', title: `빈 하위 ${tag}` })
    await open(page, parent.key)
    const box = sec(page, 'children')
    await box.getByRole('button', { name: '하위 이슈 등록' }).click()
    await box.getByRole('button', { name: '등록', exact: true }).click()
    await expect(box.getByText('제목을 입력하세요.')).toBeVisible()
    await box.getByRole('button', { name: '취소', exact: true }).click()
    await expect(box.getByRole('textbox', { name: '하위 이슈 제목' })).toHaveCount(0)
  })

  test('하위 이슈의 차례를 위·아래로 바꾸고, 다시 열어도 그 차례다', async ({ page, api, tag }) => {
    const parent = await api.member.createIssue({ type: 'story', title: `차례 부모 ${tag}` })
    const a = await api.member.createSubtask({ parentId: parent.id, title: `차례 가 ${tag}` })
    const b = await api.member.createSubtask({ parentId: parent.id, title: `차례 나 ${tag}` })
    await open(page, parent.key)
    const box = sec(page, 'children')
    await expect(box.getByRole('button', { name: `${a.key} 위로` })).toBeDisabled()
    await expect(box.getByRole('button', { name: `${b.key} 아래로` })).toBeDisabled()

    const saved = waitForApi(page, 'POST', `/api/issues/${parent.id}/reorder-children`)
    await box.getByRole('button', { name: `${a.key} 아래로` }).click()
    expect((await saved).ok()).toBe(true)
    const rowA = box.getByRole('row').filter({ hasText: a.key })
    const rowB = box.getByRole('row').filter({ hasText: b.key })
    await expect.poll(async () => (await topOf(rowB)) < (await topOf(rowA))).toBe(true)

    await page.reload()
    await expect(titleBox(page)).toBeVisible()
    expect(await topOf(sec(page, 'children').getByRole('row').filter({ hasText: b.key })))
      .toBeLessThan(await topOf(sec(page, 'children').getByRole('row').filter({ hasText: a.key })))
  })

  test('하위 이슈 한 장에는 더 아래를 다는 자리가 없다 — «하위 이슈는 더 아래를 갖지 않습니다.» (R-38)', async ({ page, api, tag }) => {
    const parent = await api.member.createIssue({ type: 'story', title: `2단 부모 ${tag}` })
    const child = await api.member.createSubtask({ parentId: parent.id, title: `2단 하위 ${tag}` })
    await open(page, child.key)
    const box = sec(page, 'children')
    await expect(box.getByText('하위 이슈는 더 아래를 갖지 않습니다.')).toBeVisible()
    await expect(box.getByRole('button', { name: '하위 이슈 등록' })).toHaveCount(0)
    await expect(box.getByRole('button', { name: 'AI로 쪼개기' })).toHaveCount(0)
  })
})

test.describe('이슈 한 장 — AI로 쪼개기', () => {
  const SPLIT = /^\/api\/issues\/[^/]+\/split$/

  test('이슈에 읽을 내용이 없으면 시킬 말을 적어야 «하위 이슈 후보 만들기»가 켜진다 (핵심 규칙 ③)', async ({ page, api, tag }) => {
    const it = await api.member.createIssue({ type: 'story', title: `시킬 말 ${tag}` })
    await fulfillJson(page, 'GET', /^\/api\/issues\/[^/]+\/split\/eligibility$/, { ok: true, needsInstruction: true })
    await open(page, it.key)
    const box = sec(page, 'children')
    await box.getByRole('button', { name: 'AI로 쪼개기' }).click()
    await expect(box.getByText('이 이슈에 읽을 내용이 없어 이 칸이 필요합니다')).toBeVisible()
    await expect(box.getByRole('button', { name: '하위 이슈 후보 만들기' })).toBeDisabled()
    await box.getByLabel(/^AI에게 시킬 말/).fill('서버와 화면으로 나눠 주세요.')
    await expect(box.getByRole('button', { name: '하위 이슈 후보 만들기' })).toBeEnabled()
  })

  test('모델 호출이 실패하면 후보 창이 그 이유를 말한다 — 만들 것이 없다', async ({ page, api, tag }) => {
    const it = await api.member.createIssue({ type: 'story', title: `쪼개기 실패 ${tag}` })
    await open(page, it.key)
    const box = sec(page, 'children')
    await box.getByRole('button', { name: 'AI로 쪼개기' }).click()
    await box.getByLabel(/^AI에게 시킬 말/).fill(`나눠 주세요 ${STUB.fail(500)}`)
    await box.getByRole('button', { name: '하위 이슈 후보 만들기' }).click()
    const split = page.getByRole('dialog', { name: '하위 이슈 후보' })
    await expect(split.getByText('AI 호출이 실패했습니다. 잠시 뒤 다시 시도하세요.')).toBeVisible()
    await expect(split.getByRole('button', { name: '선택한 0건 만들기' })).toBeDisabled()
  })

  /* 에픽 화면과 같은 절차 — 후보 0건이면 머리가 «아직»이 아니라 왜 비었는지를 말한다(추가분 I-5). */
  test('후보가 0건이면 머리가 «아직 만들어지지 않았습니다»라고 하지 않는다 (핵심 규칙 ③ — 에픽과 같은 절차)', async ({ page, api, tag }) => {
    const it = await api.member.createIssue({ type: 'story', title: `0건 머리 ${tag}` })
    await open(page, it.key)
    const box = sec(page, 'children')
    await box.getByRole('button', { name: 'AI로 쪼개기' }).click()
    await box.getByLabel(/^AI에게 시킬 말/).fill(`나눠 주세요 ${STUB.fail(500)}`)
    await box.getByRole('button', { name: '하위 이슈 후보 만들기' }).click()
    const split = page.getByRole('dialog', { name: '하위 이슈 후보' })
    await expect(split.getByText('AI 호출이 실패했습니다. 잠시 뒤 다시 시도하세요.')).toBeVisible()
    await expect(split.getByText(/아직 만들어지지 않았습니다/)).toHaveCount(0)
  })

  test('후보만 받고, 고친 대로 고른 것만 만들어진다 — 10초 «되돌리기»로 거둔다 (핵심 규칙 ③ · R-87)', async ({ page, api, tag }) => {
    const parent = await api.member.createIssue({ type: 'story', title: `쪼갤 부모 ${tag}` })
    const existing = await api.member.createSubtask({ parentId: parent.id, title: `이미 있는 하위 ${tag}` })
    const cand = (title: string, extra: Record<string, unknown> = {}) => ({
      title, description: `${title} 설명`, size: 2, grounds: [{ id: `g-${title}`, kind: 'issue', refId: parent.id, quote: '부모' }],
      dod: [{ id: `d-${title}`, text: `${title} 끝`, checked: false }], ...extra,
    })
    await rewriteJson(page, 'POST', SPLIT, (real) => ({
      runId: real.runId,
      candidates: [cand(`서버 ${tag}`), cand(`화면 ${tag}`), cand(`이미 있는 하위 ${tag}`, { duplicateOf: existing.key })],
    }))
    await open(page, parent.key)
    const box = sec(page, 'children')
    await box.getByRole('button', { name: 'AI로 쪼개기' }).click()
    await box.getByLabel(/^AI에게 시킬 말/).fill('서버와 화면으로')
    await box.getByRole('button', { name: '하위 이슈 후보 만들기' }).click()

    const split = page.getByRole('dialog', { name: '하위 이슈 후보' })
    await expect(split.getByText('후보 3건: 아직 만들어지지 않았습니다.')).toBeVisible()
    await expect(split.getByText('고른 것만 만들어집니다. 10초 안에 되돌릴 수 있습니다.')).toBeVisible()
    expect(await findIssues(api.member, `서버 ${tag}`)).toHaveLength(0)
    await expect(split.getByRole('checkbox', { name: `이미 있는 하위 ${tag} 선택` })).not.toBeChecked()
    await expect(split.getByRole('checkbox', { name: `이미 있는 하위 ${tag} 선택` })).toBeDisabled()

    await split.getByRole('textbox', { name: '후보 1 제목' }).fill(`고친 서버 ${tag}`)
    await split.getByRole('checkbox', { name: `화면 ${tag} 선택` }).uncheck()
    const made = waitForApi(page, 'POST', `/api/issues/${parent.id}/split/create`)
    await split.getByRole('button', { name: '선택한 1건 만들기' }).click()
    expect((await made).ok()).toBe(true)
    await expect(split).toHaveCount(0)

    const toast = page.getByRole('status').filter({ hasText: '하위 이슈를 만들었습니다.' })
    await expect(toast).toBeVisible()
    await expect(box.getByRole('link', { name: `고친 서버 ${tag}` })).toBeVisible()
    await expect(box.getByRole('link', { name: `화면 ${tag}` })).toHaveCount(0)
    const made1 = (await findIssues(api.member, `고친 서버 ${tag}`))[0]
    expect(made1).toMatchObject({ level: 'subtask', parentId: parent.id })

    const undone = waitForApi(page, 'POST', '/api/issues/split/undo')
    await toast.getByRole('button', { name: '되돌리기' }).click()
    expect((await undone).ok()).toBe(true)
    await expect(box.getByRole('link', { name: `고친 서버 ${tag}` })).toHaveCount(0)
  })
})

test.describe('이슈 한 장 — 크기 추정', () => {
  const ESTIMATE = /^\/api\/issues\/[^/]+\/estimate$/

  test('«추정»이 낸 크기가 크기 칸에 들어간다 (§3.5 «크기 추정»)', async ({ page, api, tag }) => {
    const it = await api.member.createIssue({ type: 'task', title: `추정 ${tag}` })
    // 추정은 프로젝트의 과거 완료 이슈에 따라 답이 갈린다(남의 데이터) — 응답을 고정하고, 넣는 것은 진짜 PATCH 다.
    await fulfillJson(page, 'POST', ESTIMATE, { size: 5, grounds: 3 })
    await open(page, it.key)
    const saved = waitForApi(page, 'PATCH', `/api/issues/${it.id}`)
    await side(page).getByRole('button', { name: '추정' }).click()
    expect((await saved).ok()).toBe(true)
    await expect(side(page).getByRole('combobox', { name: '크기', exact: true })).toHaveValue('5')
    expect((await getIssue(api.member, it.key)).size).toBe(5)
  })

  test('비교할 과거 이슈가 없으면 «추정 불가 — 비교할 과거 이슈가 없습니다.» — 크기는 그대로다', async ({ page, api, tag }) => {
    const it = await api.member.createIssue({ type: 'task', title: `추정 불가 ${tag}` })
    await fulfillJson(page, 'POST', ESTIMATE, { size: null, reason: 'no_grounds' })
    await open(page, it.key)
    await side(page).getByRole('button', { name: '추정' }).click()
    await expect(side(page).getByText('추정할 수 없습니다. 비교할 과거 이슈가 없습니다.')).toBeVisible()
    await expect(side(page).getByRole('combobox', { name: '크기', exact: true })).toHaveValue('')
  })
})

test.describe('이슈 한 장 — 상태', () => {
  test('옆 칸 «상태»로 바꾸면 판과 같은 전이를 탄다 — 활동에 «상태: A → B»가 남는다 (A-13)', async ({ page, api, tag }) => {
    const [first] = await statusesOf(api.member)
    const free = await freeTransition(api.member, first.id)
    const it = await api.member.createIssue({ type: 'task', title: `상태 ${tag}`, statusId: first.id })
    await open(page, it.key)

    const moved = waitForApi(page, 'POST', `/api/issues/${it.id}/transition`)
    await side(page).getByRole('combobox', { name: '상태', exact: true }).selectOption({ label: free.to.name })
    expect((await moved).ok()).toBe(true)
    await expect(side(page).getByRole('combobox', { name: '상태', exact: true })).toHaveValue(free.to.id)
    expect((await getIssue(api.member, it.key)).statusId).toBe(free.to.id)
    await expect(sec(page, 'activity')).toContainText(`상태: ${first.name} → ${free.to.name}`)
  })

  test('머리의 전이 단추는 워크플로의 전이 이름이다 — 누르면 옮겨진다', async ({ page, api, tag }) => {
    const [first] = await statusesOf(api.member)
    const free = await freeTransition(api.member, first.id)
    const it = await api.member.createIssue({ type: 'task', title: `전이 단추 ${tag}`, statusId: first.id })
    await open(page, it.key)
    const moved = waitForApi(page, 'POST', `/api/issues/${it.id}/transition`)
    await page.getByRole('button', { name: free.name, exact: true }).click()
    expect((await moved).ok()).toBe(true)
    await expect.poll(async () => (await getIssue(api.member, it.key)).statusId).toBe(free.to.id)
  })

  test('검증에 막히면 막은 규칙을 전부 보이고 «이동»이 그 칸으로 데려간다 · 예외는 사유가 있어야 옮겨진다 (A-6 · R-15)', async ({ page, api, tag }) => {
    const guard = await dodGuarded(api.member)
    const it = await api.member.createIssue({ type: 'task', title: `막힘 ${tag}`, statusId: guard.from.id })
    await patchIssue(api.member, it.key, { dod: [{ id: `d-${tag}`, text: `아직 안 된 조건 ${tag}`, checked: false }] })
    await open(page, it.key)

    const denied = waitForApi(page, 'POST', `/api/issues/${it.id}/transition`)
    await side(page).getByRole('combobox', { name: '상태', exact: true }).selectOption({ label: guard.to.name })
    expect((await denied).status()).toBe(422)

    const panel = page.getByRole('alert').filter({ hasText: '옮길 수 없습니다' })
    await expect(panel).toContainText(new RegExp(`'${guard.to.name}'(으로|로) 옮길 수 없습니다`))
    await expect(panel).toContainText(`전이 '${guard.from.name} → ${guard.to.name}'의 검증 1건 중 1건이 충족되지 않았습니다`)
    await expect(panel.getByRole('listitem')).toHaveCount(1)
    await expect(panel.getByRole('listitem')).toContainText('1항목 중 1항목 미체크')
    await panel.getByRole('button', { name: '이동' }).click()
    await expect(sec(page, 'body').getByRole('textbox', { name: '완료 조건 추가' })).toBeInViewport()
    expect((await getIssue(api.member, it.key)).statusId).toBe(guard.from.id)

    await panel.getByRole('button', { name: '이번은 예외로' }).click()
    await panel.getByRole('button', { name: '예외로 옮기기' }).click()
    await expect(panel.getByText('예외 사유를 입력하세요.')).toBeVisible()
    await panel.getByRole('textbox', { name: '예외 사유' }).fill(`급한 배포 ${tag}`)
    const moved = waitForApi(page, 'POST', `/api/issues/${it.id}/transition`)
    await panel.getByRole('button', { name: '예외로 옮기기' }).click()
    expect((await moved).ok()).toBe(true)
    await expect(panel).toHaveCount(0)
    await expect.poll(async () => (await getIssue(api.member, it.key)).statusId).toBe(guard.to.id)
    await expect(sec(page, 'activity')).toContainText(`예외 전이, 사유: 급한 배포 ${tag}`)
  })

  test('거절 패널은 «닫기»로 닫힌다 — 상태는 그대로다', async ({ page, api, tag }) => {
    const guard = await dodGuarded(api.member)
    const it = await api.member.createIssue({ type: 'task', title: `거절 닫기 ${tag}`, statusId: guard.from.id })
    await patchIssue(api.member, it.key, { dod: [{ id: `d-${tag}`, text: '남은 일', checked: false }] })
    await open(page, it.key)
    await side(page).getByRole('combobox', { name: '상태', exact: true }).selectOption({ label: guard.to.name })
    const panel = page.getByRole('alert').filter({ hasText: '옮길 수 없습니다' })
    await expect(panel).toBeVisible()
    await panel.getByRole('button', { name: '닫기' }).click()
    await expect(panel).toHaveCount(0)
  })
})

test.describe('이슈 한 장 — 옆 칸', () => {
  test('«나에게»를 누르면 담당이 나로 바뀌고 단추가 사라진다 · «담당 없음»으로 비운다', async ({ page, api, me, tag }) => {
    const it = await api.member.createIssue({ type: 'task', title: `담당 ${tag}` })
    await open(page, it.key)
    let saved = waitForApi(page, 'PATCH', `/api/issues/${it.id}`)
    await side(page).getByRole('button', { name: '나에게' }).click()
    await saved
    await expect(side(page).getByRole('combobox', { name: '담당', exact: true })).toHaveValue(me!.user.id)
    await expect(side(page).getByRole('button', { name: '나에게' })).toHaveCount(0)

    saved = waitForApi(page, 'PATCH', `/api/issues/${it.id}`)
    await side(page).getByRole('combobox', { name: '담당', exact: true }).selectOption({ label: '담당 없음' })
    await saved
    expect((await getIssue(api.member, it.key)).assigneeId).toBeNull()
  })

  test('«상위 에픽»을 고르면 저장되고, 없을 때 뜨던 «AI 맥락 없음» 안내가 사라진다', async ({ page, api, tag }) => {
    const epic = await api.member.createEpic({ title: `옆 칸 에픽 ${tag}` })
    const it = await api.member.createIssue({ type: 'task', title: `상위 에픽 ${tag}` })
    await open(page, it.key)
    await expect(side(page).getByText('에픽이 있어야 AI 가 무엇을 읽을지 정할 수 있습니다.')).toBeVisible()

    const saved = waitForApi(page, 'PATCH', `/api/issues/${it.id}`)
    await side(page).getByRole('combobox', { name: '상위 에픽' }).selectOption({ label: `옆 칸 에픽 ${tag}` })
    expect((await saved).ok()).toBe(true)
    await expect(side(page).getByText('에픽이 있어야 AI 가 무엇을 읽을지 정할 수 있습니다.')).toHaveCount(0)
    expect((await getIssue(api.member, it.key)).epicId).toBe(epic.id)
  })

  /* 예전에는 PATCH 응답에 계층용 `epic`·`parent` 가 없어 계층이 옛 값에 머물렀다 — 지금은 고치기 응답이 계층을 함께 준다. */
  test('«상위 에픽»을 바꾸면 계층(위로 가는 길)에 그 에픽이 바로 뜬다 (핵심 규칙 ④)', async ({ page, api, tag }) => {
    await api.member.createEpic({ title: `계층 갱신 에픽 ${tag}` })
    const it = await api.member.createIssue({ type: 'task', title: `계층 갱신 ${tag}` })
    // 남의 시험이 낸 아무 `issue` 이벤트에도 이 화면은 통째로 다시 읽는다 — 그 우연을 빼려고 스트림을 끊고 본다(실제로 한 번 우연히 통과했다).
    await cutOff(page, 'GET', '/api/stream')
    await open(page, it.key)
    const saved = waitForApi(page, 'PATCH', `/api/issues/${it.id}`)
    await side(page).getByRole('combobox', { name: '상위 에픽' }).selectOption({ label: `계층 갱신 에픽 ${tag}` })
    await saved
    await expect(page.getByRole('navigation', { name: '계층' }).getByRole('link', { name: `에픽: 계층 갱신 에픽 ${tag}` })).toBeVisible()
  })

  test('우선순위·크기·라벨·종료 예정을 옆 칸에서 바꾼다', async ({ page, api, tag }) => {
    const it = await api.member.createIssue({ type: 'task', title: `옆 칸 ${tag}` })
    await open(page, it.key)
    const s = side(page)
    const step = async (act: () => Promise<void>) => {
      const saved = waitForApi(page, 'PATCH', `/api/issues/${it.id}`)
      await act()
      expect((await saved).ok()).toBe(true)
    }
    await step(() => s.getByRole('combobox', { name: '우선순위', exact: true }).selectOption({ label: '높음' }).then(() => {}))
    await step(() => s.getByRole('combobox', { name: '크기', exact: true }).selectOption({ label: '8' }).then(() => {}))
    await step(async () => {
      await s.getByRole('textbox', { name: '라벨 추가' }).fill(`긴급-${tag}`)
      await s.getByRole('textbox', { name: '라벨 추가' }).press('Enter')
    })
    await expect(s.getByRole('button', { name: `긴급-${tag} 라벨 빼기` })).toBeVisible()
    await step(() => s.getByLabel('종료 예정', { exact: true }).fill(day(5)))

    const saved = await getIssue(api.member, it.key)
    expect(saved).toMatchObject({ priority: 'high', size: 8, labels: [`긴급-${tag}`], dueOn: day(5) })

    await step(() => s.getByRole('button', { name: `긴급-${tag} 라벨 빼기` }).click())
    expect((await getIssue(api.member, it.key)).labels).toEqual([])
  })
})

test.describe('이슈 한 장 — 링크 · 첨부', () => {
  test('«이슈 검색»으로 찾아 «이것을 막음»으로 잇고, «삭제»로 끊는다', async ({ page, api, tag }) => {
    const a = await api.member.createIssue({ type: 'task', title: `막는 쪽 ${tag}` })
    const b = await api.member.createIssue({ type: 'task', title: `막히는 쪽 ${tag}` })
    await open(page, a.key)
    const box = sec(page, 'links')
    await expect(box.getByText('이어 놓은 이슈가 없습니다.')).toBeVisible()
    await expect(box.getByRole('combobox', { name: '관계 유형' })).toHaveValue('blocks')

    await box.getByRole('textbox', { name: '이슈 검색' }).fill(`막히는 쪽 ${tag}`)
    const linked = waitForApi(page, 'POST', `/api/issues/${a.id}/links`)
    await box.getByRole('button', { name: new RegExp(`${b.key}.*막히는 쪽 ${tag}`) }).click()
    expect((await linked).ok()).toBe(true)
    const row = box.getByRole('row').filter({ hasText: b.key })
    await expect(row).toContainText('이것을 막음')
    await expect(row).toContainText(`막히는 쪽 ${tag}`)
    await expect(page.getByRole('navigation', { name: '이슈 내용' }).getByRole('button', { name: /^링크/ })).toContainText('1')

    await row.getByRole('button', { name: '삭제' }).click()
    await expect(box.getByText('이어 놓은 이슈가 없습니다.')).toBeVisible()
  })

  test('파일을 골라 붙이면 첨부에 서고, «삭제»로 지운다', async ({ page, api, tag }) => {
    const it = await api.member.createIssue({ type: 'task', title: `첨부 ${tag}` })
    await open(page, it.key)
    const box = sec(page, 'attachments')
    await expect(box.getByText('첨부가 없습니다.')).toBeVisible()

    const up = waitForApi(page, 'POST', `/api/issues/${it.id}/attachments`)
    await box.locator('input[type=file]').setInputFiles({
      name: `log-${tag}.txt`, mimeType: 'text/plain', buffer: Buffer.from(`오류 로그 ${tag}\n`),
    })
    expect((await up).ok()).toBe(true)
    await expect(box.getByRole('link', { name: `log-${tag}.txt` })).toBeVisible()
    await expect(box).toContainText('1KB')

    const gone = waitForApi(page, 'DELETE', /^\/api\/attachments\/[^/]+$/)
    await box.getByRole('listitem').filter({ hasText: `log-${tag}.txt` }).getByRole('button', { name: '삭제' }).click()
    expect((await gone).ok()).toBe(true)
    await expect(box.getByText('첨부가 없습니다.')).toBeVisible()
  })
})

test.describe('이슈 한 장 — 코멘트 · 활동', () => {
  test('코멘트는 Enter 로 남기고(줄바꿈은 Shift+Enter), «고치기»로 고치면 «수정됨» · @멘션은 표시된다', async ({ page, api, me, sessions, tag }) => {
    const it = await api.member.createIssue({ type: 'task', title: `코멘트 ${tag}` })
    await open(page, it.key)
    const box = sec(page, 'comments')
    await expect(box.getByText('아직 코멘트가 없습니다.')).toBeVisible()
    const input = box.getByRole('textbox', { name: '코멘트 작성' })
    await expect(box.getByRole('button', { name: '남기기' })).toBeDisabled()

    const lead = sessions.lead.user.name
    // 화면의 강조(mark)는 팀원 목록으로 그린다 — 목록이 온 뒤에 친다(목록 전에 남기는 경우는 아래 시험).
    await expect(side(page).getByRole('combobox', { name: '담당', exact: true }).locator('option', { hasText: lead })).toBeAttached()
    await input.fill(`@${lead} 확인 부탁 ${tag}`)
    await input.press('Shift+Enter')
    await input.pressSequentially('둘째 줄')
    const posted = waitForApi(page, 'POST', `/api/issues/${it.id}/comments`)
    await input.press('Enter')
    const req = (await posted).request().postDataJSON()
    expect(req.body).toBe(`@${lead} 확인 부탁 ${tag}\n둘째 줄`)
    expect(req.mentions).toEqual([sessions.lead.user.id])

    const item = box.getByRole('listitem').filter({ hasText: `확인 부탁 ${tag}` })
    await expect(item).toContainText(me!.user.name)
    await expect(item.locator('mark', { hasText: `@${lead}` })).toBeVisible()
    await expect(input).toHaveValue('')

    await item.getByRole('button', { name: '고치기' }).click()
    await box.getByRole('textbox', { name: '코멘트 고치기' }).fill(`고친 코멘트 ${tag}`)
    await box.getByRole('button', { name: '저장', exact: true }).click()
    const edited = box.getByRole('listitem').filter({ hasText: `고친 코멘트 ${tag}` })
    await expect(edited).toContainText('수정됨')
  })

  test('팀원 목록이 오기 전에 남긴 코멘트도 @멘션이 빠지지 않는다 — 서버가 본문에서 다시 읽는다', async ({ page, api, sessions, tag }) => {
    const it = await api.member.createIssue({ type: 'task', title: `이른 멘션 ${tag}` })
    // 팀원 목록 응답을 붙잡아 둔다 — 화면은 아직 누가 팀원인지 모른다
    const release = await hold(page, 'GET', '/api/members', () => true)
    await open(page, it.key)
    const input = sec(page, 'comments').getByRole('textbox', { name: '코멘트 작성' })
    await input.fill(`@${sessions.lead.user.name} 먼저 봐 주세요 ${tag}`)
    const posted = waitForApi(page, 'POST', `/api/issues/${it.id}/comments`)
    await input.press('Enter')
    const saved = await (await posted).json()
    release()
    expect(saved.mentions).toEqual([sessions.lead.user.id])
  })

  test('활동은 바뀐 값을 이름으로 적고, 주체·필드로 거른다', async ({ page, api, tag }) => {
    const epic = await api.member.createEpic({ title: `활동 에픽 ${tag}` })
    const it = await api.member.createIssue({ type: 'task', title: `활동 ${tag}` })
    await patchIssue(api.member, it.key, { epicId: epic.id })
    await open(page, it.key)
    const box = sec(page, 'activity')
    // 에픽은 id 로 기록되지만 화면은 이름으로 되찾아 적는다
    await expect(box).toContainText(`에픽: 비어 있음 → 활동 에픽 ${tag}`)
    await expect(box).not.toContainText(epic.id)

    await box.getByRole('combobox', { name: '주체' }).selectOption({ label: 'AI 실행' })
    await expect(box.getByText('해당하는 활동이 없습니다.')).toBeVisible()
    await box.getByRole('combobox', { name: '주체' }).selectOption({ label: '주체 전체' })
    await box.getByRole('combobox', { name: '필드' }).selectOption({ label: '에픽' })
    await expect(box.getByRole('row')).toHaveCount(2) // 머리 + 에픽 한 줄
  })

  /* 우선순위는 저장 값(`normal`·`high`)이다 — 활동도 화면 다른 곳과 같은 이름표(`PRIORITY_LABEL`)로 적는다. */
  test('활동의 우선순위 변경이 «우선순위: 보통 → 높음»처럼 사람 말로 적힌다', async ({ page, api, tag }) => {
    const it = await api.member.createIssue({ type: 'task', title: `우선순위 활동 ${tag}` })
    await patchIssue(api.member, it.key, { priority: 'high' })
    await open(page, it.key)
    await expect(sec(page, 'activity')).toContainText('우선순위: 보통 → 높음')
  })

  /* 서버는 만들 때 `field: 'created'`, `after: { key, title }` 를 남긴다 — 예전에는 «created: 비어 있음 → 변경» 이 찍혔다. */
  test('활동의 «만듦» 기록이 원문 칸 이름(created)으로 찍히지 않는다', async ({ page, api, tag }) => {
    const it = await api.member.createIssue({ type: 'task', title: `생성 활동 ${tag}` })
    await open(page, it.key)
    // 만듦 한 줄이 그려진 것을 먼저 보고(머리 + 한 줄), 그때의 글을 한 번 읽어 잰다 — «없음»을 빈 화면에서 재지 않게.
    await expect(sec(page, 'activity').getByRole('row')).toHaveCount(2)
    const text = await sec(page, 'activity').getByRole('row').nth(1).innerText()
    expect(text).not.toContain('created')
    expect(text).toContain('만듦')
    expect(text).not.toContain('변경')
  })
})

test.describe('이슈 한 장 — 이슈 다루기', () => {
  test('«알림 받기»를 누르면 «알림 받는 중»이 되고 다시 열어도 그대로다 · 다시 누르면 끈다', async ({ page, api, tag }) => {
    const it = await api.member.createIssue({ type: 'task', title: `알림 ${tag}` })
    await open(page, it.key)
    const watch = side(page).getByRole('button', { name: /^알림 받/ })
    await expect(watch).toHaveText('알림 받기')
    await watch.click()
    await expect(watch).toHaveText('알림 받는 중')
    await expect(watch).toHaveAttribute('aria-pressed', 'true')
    await page.reload()
    await expect(side(page).getByRole('button', { name: '알림 받는 중' })).toBeVisible()
    await side(page).getByRole('button', { name: '알림 받는 중' }).click()
    await expect(side(page).getByRole('button', { name: '알림 받기' })).toBeVisible()
  })

  test('«투표»를 누르면 표 수가 붙는다', async ({ page, api, tag }) => {
    const it = await api.member.createIssue({ type: 'task', title: `투표 ${tag}` })
    await open(page, it.key)
    await side(page).getByRole('button', { name: /^투표/ }).click()
    await expect(side(page).getByRole('button', { name: /^투표/ })).toHaveText('투표 1')
  })

  test('«복제»하면 새 이슈 한 장으로 옮겨 간다', async ({ page, api, tag }) => {
    const it = await api.member.createIssue({ type: 'bug', title: `복제 원본 ${tag}` })
    await open(page, it.key)
    const cloned = waitForApi(page, 'POST', `/api/issues/${it.id}/clone`)
    await side(page).getByRole('button', { name: '복제' }).click()
    const body = await (await cloned).json()
    await expect(page).toHaveURL(new RegExp(`key=${body.key}$`))
    expect(body.key).not.toBe(it.key)
    await expect(titleBox(page)).toHaveValue(new RegExp(`복제 원본 ${tag}`))
  })

  test('«보관»하면 목록으로 돌아가고 목록에서 빠진다', async ({ page, api, tag }) => {
    const it = await api.member.createIssue({ type: 'task', title: `보관 ${tag}` })
    await open(page, it.key)
    await side(page).getByRole('button', { name: '보관' }).click()
    await expectSurface(page, 'issues')
    await expect.poll(async () => (await findIssues(api.member, `보관 ${tag}`)).length).toBe(0)
  })

  test('«삭제»는 DELETE 를 쳐야 켜진다 — 지우면 목록으로 돌아간다', async ({ page, api, tag }) => {
    const it = await api.member.createIssue({ type: 'task', title: `삭제 ${tag}` })
    await open(page, it.key)
    const s = side(page)
    await s.getByRole('button', { name: '삭제', exact: true }).click()
    await expect(s).toContainText(`${it.key}`)
    await expect(s).toContainText('확인을 위해 DELETE를 입력하세요.')
    const confirm = s.getByRole('button', { name: '삭제', exact: true }).last()
    await expect(confirm).toBeDisabled()
    await s.getByRole('textbox', { name: '삭제 확인' }).fill('delete')
    await expect(confirm).toBeDisabled()
    await s.getByRole('textbox', { name: '삭제 확인' }).fill('DELETE')
    await confirm.click()
    await expectSurface(page, 'issues')
    expect(await findIssues(api.member, `삭제 ${tag}`)).toHaveLength(0)
  })

  test('«키 복사»는 키를 클립보드에 넣고 «복사했습니다»로 알린다', async ({ page, api, tag }) => {
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
    const it = await api.member.createIssue({ type: 'task', title: `키 복사 ${tag}` })
    await open(page, it.key)
    await page.getByRole('button', { name: '키 복사' }).click()
    await expect(page.getByRole('button', { name: '복사했습니다' })).toBeVisible()
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(it.key)
  })

  test('«AI로 짓기»는 이 이슈의 코딩 세션을 열고 그 세션으로 데려간다 (§3.5 → code-session)', async ({ page, api, tag }) => {
    const it = await api.member.createIssue({ type: 'task', title: `짓기 ${tag}` })
    await open(page, it.key)
    const made = waitForApi(page, 'POST', '/api/sessions')
    await page.getByRole('button', { name: 'AI로 짓기' }).click()
    const s = await (await made).json()
    expect((await made).request().postDataJSON()).toEqual({ issueId: it.id })
    await expect(page).toHaveURL(new RegExp(`#/code-session\\?session=${s.id}$`))
  })
})

test.describe('이슈 한 장 — 에픽 · 실시간 · 권한', () => {
  test('에픽 한 장은 에픽 화면으로 보낸다 — 하위 이슈 절·상태·AI 칸을 그리지 않는다 (R-38)', async ({ page, api, tag }) => {
    const epic = await api.member.createEpic({ title: `에픽 한 장 ${tag}` })
    await open(page, epic.key)
    await expect(page.getByRole('link', { name: '에픽 화면에서 열기: 기간, AI, 하위 이슈는 거기서' })).toHaveAttribute('href', `#/epics?epic=${epic.id}`)
    await expect(page.getByRole('navigation', { name: '이슈 내용' }).getByRole('button', { name: /^하위 이슈/ })).toHaveCount(0)
    await expect(side(page).getByRole('combobox', { name: '상태', exact: true })).toHaveCount(0)
    await expect(side(page).getByRole('combobox', { name: '상위 에픽' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'AI로 짓기' })).toHaveCount(0)
    await expect(sec(page, 'body').getByRole('button', { name: 'AI로 채우기' })).toHaveCount(0)
    await expect(page.getByRole('navigation', { name: '계층' })).toHaveText('에픽')
  })

  test('남이 이 이슈의 상태를 옮기면 새로 고치지 않아도 따라간다 (이벤트 스트림)', async ({ page, api, tag }) => {
    const [first] = await statusesOf(api.member)
    const free = await freeTransition(api.member, first.id)
    const it = await api.member.createIssue({ type: 'task', title: `실시간 상태 ${tag}`, statusId: first.id })
    await open(page, it.key)
    await api.lead.ok('POST', `/api/issues/${it.id}/transition`, { to: free.to.id, version: (await getIssue(api.lead, it.key)).version })
    await expect(side(page).getByRole('combobox', { name: '상태', exact: true })).toHaveValue(free.to.id, { timeout: 15_000 })
  })

  /*
   * 예전에는 서버가 `issue` 를 상태 전이에서만 냈다 — 남이 고친 제목은 새로 고칠 때까지 안 보이고 그 위에서 고치면 409 였다.
   * 지금은 이슈 쓰기 경로 전부가 같은 모양(`{ id, statusId }`)으로 낸다(`issue.service.ts` changed). 화면만 보면 남의 시험이
   * 낸 아무 이벤트에 우연히 통과하므로, 서버가 이 이슈의 이벤트를 내보내는지를 스트림에서 직접 본다.
   */
  test('남이 이 이슈의 제목을 고치면 이 이슈의 `issue` 이벤트가 나간다 — 한 장이 따라갈 수 있게 (이벤트 스트림)', async ({ api, sessions, tag }) => {
    const [first] = await statusesOf(api.member)
    const free = await freeTransition(api.member, first.id)
    const control = await api.member.createIssue({ type: 'task', title: `대조 ${tag}`, statusId: first.id })
    const it = await api.member.createIssue({ type: 'task', title: `실시간 ${tag}` })
    const stream = await openStream(API_DIRECT, sessions.member.token)
    try {
      // 대조: 전이는 이벤트를 낸다 — 스트림이 살아 있고 이 사람에게 닿는다는 것을 먼저 본다
      await api.lead.ok('POST', `/api/issues/${control.id}/transition`, { to: free.to.id, version: (await getIssue(api.lead, control.key)).version })
      await expect.poll(() => stream.chunks.some((c) => c.includes(control.id)), { timeout: 15_000 }).toBe(true)

      await patchIssue(api.lead, it.key, { title: `팀장이 고친 ${tag}` })
      await expect.poll(() => stream.chunks.some((c) => c.includes(it.id)), { timeout: 10_000 }).toBe(true)
    } finally {
      stream.close()
    }
  })

  const OTHERS: Role[] = ['lead', 'admin']
  for (const role of OTHERS) {
    test(`«${role}»도 같은 한 장이다 (SURFACES §2 권한: 전체)`, async ({ pageAs, api, tag }) => {
      const it = await api.member.createIssue({ type: 'task', title: `${role} 한 장 ${tag}` })
      const page = await pageAs(role)
      await open(page, it.key)
      await expect(side(page).getByRole('combobox', { name: '상태', exact: true })).toBeEnabled()
      await expect(side(page).getByRole('button', { name: '삭제', exact: true })).toBeVisible()
      await expect(sec(page, 'children').getByRole('button', { name: '하위 이슈 등록' })).toBeVisible()
    })
  }
})
