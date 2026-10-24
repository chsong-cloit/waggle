import { request, type Page } from '@playwright/test'
import {
  test,
  expect,
  STUB,
  WaggleApi,
  dialog,
  expectSurface,
  gotoSurface,
  uniqueTag,
  waitForApi,
  type EpicRef,
} from './fixtures.ts'
import {
  cleanupSprints,
  createSprint,
  dropSprint,
  day,
  dodGuarded,
  freeTransition,
  getIssue,
  patchIssue,
  rewriteJson,
  sprintsOf,
  statusesOf,
  type SprintRow,
  type StatusRow,
} from './helpers/g2.ts'

/**
 * `board` — 진행 중인 스프린트 위의 판. 기획서 없음 → `docs-v2/02-ux/SURFACES.md` §3.6 ·
 * `design-system/screens/board/README.md`(상태 7종) · 화면 `src/screens/board.tsx`.
 *
 * **전역 시험인 이유** — 진행 중인 스프린트는 프로젝트에 하나뿐이다(서버가 단일 활성을 강제한다). 이 파일이 스프린트를
 * 하나 시작해 그 위에서 돌고, 끝나면 닫고 지운다(`afterAll`). 시험마다 자기 카드를 그 스프린트에 담는다 —
 * 카드 수·열의 카드 수처럼 다른 시험의 카드에 따라 바뀌는 것은 단언하지 않는다.
 *
 * ── 출처 → 시험 ─────────────────────────────────────────────────────────
 *  §3.6 상태별 열(프로젝트가 정의한 상태, A-13) · 목표·기간  → 「열은 프로젝트의 상태 그대로, 그 순서」 · 「목표 · 남은 날」
 *  §3.6 카드                                                → 「카드가 에픽·담당·마감·우선순위·크기를 늘 같은 자리에」 · 「값이 없으면 «없음»」
 *  §3.6 카드 이동 3경로(드래그 + 키보드 + 카드 메뉴) · R-82   → 「카드 «옮기기» 메뉴로 옮긴다 — 키보드로도」
 *  §3.6 완료 이동 시 완료 조건 자동 대조 · README Board4·5    → 「막힌 곳은 누르기 전에 «막힘»」 · 「카드 자리에서 이유」 · 「예외는 사유가 있어야 · 카드에 «예외»」
 *  화면 빠른 조건 · README Board2                            → 「내 것 · 막힌 것 · 마감 임박」
 *  화면 묶기(에픽·담당·우선순위·없음) · README Board1·2       → 「에픽 레인 진척 · 접기 · 담당 · 없음」
 *  §3.6 공유 화면(남이 옮기면 따라간다)                     → 「남이 옮긴 카드가 따라온다」
 *  §3.6 AI 는 제안, 사람이 누른다(F-07)                     → 「AI로 스토리 짜기 — 후보만 · 고른 것만 담긴다」(후보 응답 고정) · 스텁 [[FAIL]]
 *                                                              + 「담은 뒤 10초 되돌리기는 판에 남는다」
 *  §3.6 스프린트 종료 · README Board7                       → 「미완료를 어디로 보낼지 먼저 고르고 닫는다 → 백로그로」
 *                                                              + 「팀원에게는 «스프린트 종료»가 없다 — 서버도 거절」 · 「권한이 낡았으면 서버 거절 사유를 그대로」
 *  카드 → issue · «백로그»                                  → 각 하나
 *
 * ── 자동화하지 않은 것 ─────────────────────────────────────────────────
 *  드래그 — 같은 판정(`drop`)을 타는 카드 메뉴로 시험한다(R-82 가 요구하는 대체 경로).
 *  WIP 상한(README Board3) — 상한은 프로젝트 설정의 판 구성이다(그 표면 시험의 몫 · 바꾸면 모든 판이 바뀐다).
 *  레인 진척의 정확한 숫자 — 에픽 전체(스프린트 밖 포함)를 센다. 이 시험의 에픽에만 이 시험의 카드가 있어 셀 수 있다.
 */

test.use({ role: 'lead' })

const PREFIX = 'G2 보드 '
let S: SprintRow
let N: SprintRow
let E: EpicRef
let statuses: StatusRow[]
/** 만들기 응답에는 목표가 없다 — 넣은 값을 따로 들고 있는다. */
let GOAL = ''

async function withLead<T>(sessions: any, baseURL: string | undefined, fn: (lead: WaggleApi) => Promise<T>): Promise<T> {
  const req = await request.newContext({ baseURL })
  try {
    return await fn(new WaggleApi(req, sessions.lead))
  } finally {
    await req.dispose()
  }
}

test.beforeAll(async ({ sessions }, info) => {
  await withLead(sessions, info.project.use.baseURL, async (lead) => {
    // 이 파일과 backlog.global.spec.ts 가 **끊긴 실행에서** 남긴 것만 치운다(만든 지 5분 넘은 것 — `cleanupSprints` 주석).
    await cleanupSprints(lead, PREFIX)
    await cleanupSprints(lead, 'G2 백로그 시작 ')
    const active = (await sprintsOf(lead)).find((s) => s.state === 'active')
    if (active) {
      throw new Error(
        `이미 진행 중인 스프린트 «${active.name}» 가 있습니다 — 판 시험은 자기 스프린트를 시작해야 합니다. ` +
          '다른 프로세스가 같은 전역 시험을 돌리는 중이거나(teardown 은 전역 파일을 전부 돌린다), 만든 시험이 정리하지 않았습니다.',
      )
    }
    const tag = uniqueTag()
    statuses = await statusesOf(lead)
    E = await lead.createEpic({ title: `${PREFIX}에픽 ${tag}` })
    GOAL = `결제를 붙인다 ${tag}`
    S = await createSprint(lead, { name: `${PREFIX}${tag} 진행`, goal: GOAL, startsOn: day(-1), endsOn: day(12) })
    N = await createSprint(lead, { name: `${PREFIX}${tag} 다음`, startsOn: day(13), endsOn: day(26) })
    await lead.createIssue({ type: 'task', title: `${PREFIX}씨앗 ${tag}`, sprintId: S.id })
    await lead.ok('POST', `/api/sprints/${S.id}/start`)
  })
})

test.afterAll(async ({ sessions }, info) => {
  // 이 워커가 만든 것만, id 로 치운다 — 다른 프로세스가 돌리는 같은 시험의 스프린트를 건드리지 않게.
  await withLead(sessions, info.project.use.baseURL, async (lead) => {
    if (S) await dropSprint(lead, S.id)
    if (N) await dropSprint(lead, N.id)
  })
})

/** 이 시험의 카드 — 진행 중인 스프린트에 담아 만든다. */
function card(api: any, input: Record<string, unknown>) {
  return api.lead.createIssue({ type: 'task', ...input, sprintId: S.id })
}

const cardOf = (page: Page, key: string) =>
  page.getByRole('article').filter({ has: page.getByRole('link', { name: key, exact: true }) })
/** 카드의 «옮기기» 메뉴 — 역할·이름이 없다(보고). 메뉴의 «옮기기» 머리글의 부모로 찾는다. */
const moveMenu = (page: Page, key: string) => cardOf(page, key).locator('..').getByText('옮기기', { exact: true }).locator('..')

async function openBoard(page: Page) {
  await gotoSurface(page, 'board')
  await expect(page.getByText(`· ${S.name}`)).toBeVisible()
}

/** 카드가 지금 어느 열인가 — 메뉴는 «지금 열을 뺀» 열을 늘어놓는다. 빠진 하나가 지금 열이다. */
async function columnOf(page: Page, key: string): Promise<string> {
  await cardOf(page, key).getByRole('button', { name: `${key} 옮기기` }).click()
  const names = (await moveMenu(page, key).getByRole('button').allInnerTexts()).map((t) => t.replace(/막힘$/, '').trim())
  await cardOf(page, key).getByRole('button', { name: `${key} 옮기기` }).click()
  const missing = statuses.filter((s) => !names.includes(s.name))
  expect(missing, `메뉴에 빠진 열이 하나여야 합니다: ${names.join(', ')}`).toHaveLength(1)
  return missing[0].name
}

test.describe('보드 — 판', () => {
  test('열은 프로젝트가 정한 상태 그대로, 그 순서로 선다 · 머리에 스프린트 이름·목표·남은 날 (§3.6 · A-13)', async ({ page }) => {
    await openBoard(page)
    await expect(page.getByRole('heading', { level: 1, name: '보드', exact: true })).toBeVisible()
    await expect(page.getByText(new RegExp(`^목표: ${GOAL} · 남은 \\d+일$`))).toBeVisible()
    const xs: number[] = []
    for (const s of statuses) {
      const head = page.getByText(s.name, { exact: true }).first()
      await expect(head).toBeVisible()
      xs.push((await head.boundingBox())!.x)
    }
    expect([...xs].sort((a, b) => a - b)).toEqual(xs)
    await expect(page.getByRole('button', { name: '스프린트 종료' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'AI로 스토리 짜기' })).toBeVisible()
  })

  test('카드는 키·타입·제목과 에픽·담당·마감·우선순위·크기를 늘 같은 자리에 — 값이 없으면 «없음» (§3.6)', async ({ page, api, sessions, tag }) => {
    const full = await card(api, { title: `꽉 찬 카드 ${tag}`, epicId: E.id, assigneeId: sessions.lead.user.id })
    await patchIssue(api.lead, full.key, { priority: 'high', size: 3, dueOn: day(20) })
    const bare = await card(api, { title: `빈 카드 ${tag}` })
    await openBoard(page)

    const f = cardOf(page, full.key)
    await expect(f.getByRole('link', { name: `꽉 찬 카드 ${tag}` })).toHaveAttribute('href', `#/issue?key=${full.key}`)
    await expect(f).toContainText('태스크')
    await expect(f).toContainText(`에픽${E.title}`)
    await expect(f).toContainText(`담당${sessions.lead.user.name.slice(0, 1)}${sessions.lead.user.name}`)
    await expect(f).toContainText('높음')
    await expect(f).toContainText('크기 3')

    const b = cardOf(page, bare.key)
    await expect(b).toContainText('에픽없음')
    await expect(b).toContainText('담당없음')
    await expect(b).toContainText('마감없음')
    await expect(b).toContainText('크기 —')
  })

  test('카드 «옮기기» 메뉴로 옮긴다 — 지금 열은 메뉴에 없고, 옮기면 그 열로 간다 · 키보드로도 (§3.6 3경로 · R-82)', async ({ page, api, tag }) => {
    const [first] = statuses
    const free = await freeTransition(api.lead, first.id)
    const c = await card(api, { title: `옮길 카드 ${tag}`, statusId: first.id })
    await openBoard(page)
    expect(await columnOf(page, c.key)).toBe(first.name)

    // 키보드: 옮기기 단추에 포커스 → Enter 로 열고 → Tab 으로 그 열까지 → Enter
    await cardOf(page, c.key).getByRole('button', { name: `${c.key} 옮기기` }).focus()
    await page.keyboard.press('Enter')
    const target = moveMenu(page, c.key).getByRole('button', { name: new RegExp(`^${free.to.name}`) })
    await target.focus()
    const moved = waitForApi(page, 'POST', `/api/issues/${c.id}/transition`)
    await page.keyboard.press('Enter')
    expect((await moved).ok()).toBe(true)
    await expect.poll(() => columnOf(page, c.key)).toBe(free.to.name)
    expect((await getIssue(api.lead, c.key)).statusId).toBe(free.to.id)
  })

  test('완료 조건이 덜 찬 카드는 메뉴에서 막힌 열에 «막힘»이 먼저 뜨고, 누르면 카드 자리에서 이유를 말한다 (§3.6 · Board4)', async ({ page, api, tag }) => {
    const guard = await dodGuarded(api.lead)
    const c = await card(api, { title: `막힐 카드 ${tag}`, statusId: guard.from.id })
    await patchIssue(api.lead, c.key, { dod: [{ id: `d-${tag}`, text: '남은 일', checked: false }] })
    await openBoard(page)

    await cardOf(page, c.key).getByRole('button', { name: `${c.key} 옮기기` }).click()
    const target = moveMenu(page, c.key).getByRole('button', { name: new RegExp(`^${guard.to.name}`) })
    const probed = waitForApi(page, 'POST', `/api/issues/${c.id}/transition/check`)
    await target.hover()
    await probed
    await expect(target).toContainText('막힘')

    const denied = waitForApi(page, 'POST', `/api/issues/${c.id}/transition`)
    await target.click()
    expect((await denied).status()).toBe(422)
    const alert = cardOf(page, c.key).locator('..').getByRole('alert')
    await expect(alert).toContainText(new RegExp(`${c.key}(을|를) «${guard.to.name}»(으로|로) 옮길 수 없습니다`))
    await expect(alert).toContainText('검증 1건이 충족되지 않았습니다')
    await expect(alert).toContainText('1항목 중 1항목 미체크')
    await expect(alert.getByRole('link', { name: '이슈에서 고치기' })).toHaveAttribute('href', `#/issue?key=${c.key}`)
    await alert.getByRole('button', { name: '닫기' }).click()
    await expect(alert).toHaveCount(0)
    expect((await getIssue(api.lead, c.key)).statusId).toBe(guard.from.id)
  })

  test('«이번은 예외로» — 사유를 적어야 옮겨지고, 카드에 «예외» 표식이 남는다 (README Board5 · R-15)', async ({ page, api, tag }) => {
    const guard = await dodGuarded(api.lead)
    const c = await card(api, { title: `예외 카드 ${tag}`, statusId: guard.from.id })
    await patchIssue(api.lead, c.key, { dod: [{ id: `d-${tag}`, text: '남은 일', checked: false }] })
    await openBoard(page)
    await cardOf(page, c.key).getByRole('button', { name: `${c.key} 옮기기` }).click()
    await moveMenu(page, c.key).getByRole('button', { name: new RegExp(`^${guard.to.name}`) }).click()
    await cardOf(page, c.key).locator('..').getByRole('alert').getByRole('button', { name: '이번은 예외로' }).click()

    const dlg = dialog(page, '이번은 예외로')
    await expect(dlg).toContainText(new RegExp(`${c.key}(을|를) 검증 미충족 상태로 «${guard.to.name}»(으로|로) 옮깁니다\\.`))
    await expect(dlg).toContainText('충족되지 않은 항목 — 완료 조건 대조')
    await expect(dlg.getByRole('button', { name: '예외로 옮기기' })).toBeDisabled()
    await dlg.getByLabel('사유 (필수)').fill(`고객 시연 ${tag}`)
    const moved = waitForApi(page, 'POST', `/api/issues/${c.id}/transition`)
    await dlg.getByRole('button', { name: '예외로 옮기기' }).click()
    expect((await moved).request().postDataJSON()).toMatchObject({ to: guard.to.id, override: { reason: `고객 시연 ${tag}` } })
    await expect(dlg).toHaveCount(0)
    await expect(cardOf(page, c.key)).toContainText('예외')
    expect((await getIssue(api.lead, c.key)).statusId).toBe(guard.to.id)
  })
})

test.describe('보드 — 빠른 조건 · 묶기', () => {
  test('빠른 조건 «내 것»·«막힌 것»·«마감 임박»은 판을 그 자리에서 거른다 (README Board2)', async ({ page, api, sessions, tag }) => {
    const mine = await card(api, { title: `내 카드 ${tag}`, assigneeId: sessions.lead.user.id })
    const other = await card(api, { title: `남 카드 ${tag}` })
    const blocker = await api.lead.createIssue({ type: 'task', title: `막는 일 ${tag}` })
    const blocked = await card(api, { title: `막힌 카드 ${tag}` })
    await api.lead.ok('POST', `/api/issues/${blocker.id}/links`, { type: 'blocks', targetId: blocked.id })
    const due = await card(api, { title: `급한 카드 ${tag}` })
    await patchIssue(api.lead, due.key, { dueOn: day(1) })
    await openBoard(page)
    await expect(cardOf(page, blocked.key)).toContainText('막힘')

    const btn = (name: string) => page.getByRole('button', { name, exact: true })
    await btn('내 것').click()
    await expect(btn('내 것')).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByText(/^필터 적용 중 — 전체 \d+건 중 \d+건$/)).toBeVisible()
    await expect(cardOf(page, mine.key)).toBeVisible()
    await expect(cardOf(page, other.key)).toHaveCount(0)
    await btn('내 것').click()

    await btn('막힌 것').click()
    await expect(cardOf(page, blocked.key)).toBeVisible()
    await expect(cardOf(page, other.key)).toHaveCount(0)
    await btn('막힌 것').click()

    await btn('마감 임박').click()
    await expect(cardOf(page, due.key)).toBeVisible()
    await expect(cardOf(page, other.key)).toHaveCount(0)
    await btn('마감 임박').click()
    await expect(cardOf(page, other.key)).toBeVisible()
    await expect(page.getByText(/^필터 적용 중/)).toHaveCount(0)
  })

  test('묶기 «에픽» — 레인 머리가 에픽 전체 진척을 숫자로 말하고, 누르면 접힌다 · «담당»·«없음»으로 바꾼다', async ({ page, api, sessions, tag }) => {
    const epic = await api.lead.createEpic({ title: `${PREFIX}레인 ${tag}` })
    const done = statuses.find((s) => s.category === 'done')!
    const a = await card(api, { title: `레인 가 ${tag}`, epicId: epic.id, assigneeId: sessions.lead.user.id })
    const b = await card(api, { title: `레인 나 ${tag}`, epicId: epic.id })
    await api.lead.ok('POST', `/api/issues/${b.id}/transition`, { to: done.id, version: (await getIssue(api.lead, b.key)).version })
    await openBoard(page)

    // 레인 머리 단추만 접힘 상태(aria-expanded)를 갖는다 — 위쪽 계정 단추 같은 같은 이름과 가른다.
    const laneHead = (name: string) =>
      page.getByRole('button', { name, exact: true, expanded: true }).or(page.getByRole('button', { name, exact: true, expanded: false }))
    const lane = laneHead(epic.title)
    await expect(lane).toHaveAttribute('aria-expanded', 'true')
    await expect(lane.locator('..')).toContainText('1/2 (50%)')
    await lane.click()
    await expect(lane).toHaveAttribute('aria-expanded', 'false')
    await expect(cardOf(page, a.key)).toHaveCount(0)
    await lane.click()
    await expect(cardOf(page, a.key)).toBeVisible()

    await page.getByRole('combobox', { name: /^묶기/ }).selectOption({ label: '담당' })
    await expect(laneHead(sessions.lead.user.name)).toBeVisible()
    await expect(laneHead(epic.title)).toHaveCount(0)
    await page.getByRole('combobox', { name: /^묶기/ }).selectOption({ label: '없음' })
    await expect(laneHead(sessions.lead.user.name)).toHaveCount(0)
    await expect(cardOf(page, a.key)).toBeVisible()
  })
})

test.describe('보드 — 공유 화면 · 길', () => {
  test('남이 카드를 옮기면 새로 고치지 않아도 판이 따라간다 (§3.6 «팀이 함께 보는 화면»)', async ({ page, api, tag }) => {
    const [first] = statuses
    const free = await freeTransition(api.lead, first.id)
    const c = await card(api, { title: `남이 옮길 카드 ${tag}`, statusId: first.id })
    await openBoard(page)
    expect(await columnOf(page, c.key)).toBe(first.name)
    await api.member.ok('POST', `/api/issues/${c.id}/transition`, { to: free.to.id, version: (await getIssue(api.member, c.key)).version })
    await expect.poll(() => columnOf(page, c.key), { timeout: 15_000 }).toBe(free.to.name)
  })

  test('카드 제목은 이슈 한 장으로 가는 링크다 · «백로그»는 백로그로 (SURFACES §2)', async ({ page, api, tag }) => {
    const c = await card(api, { title: `열어 볼 카드 ${tag}` })
    await openBoard(page)
    await cardOf(page, c.key).getByRole('link', { name: `열어 볼 카드 ${tag}` }).click()
    await expectSurface(page, 'issue')
    await expect(page).toHaveURL(new RegExp(`key=${c.key}$`))
    await openBoard(page)
    await page.getByRole('link', { name: '백로그', exact: true }).click()
    await expectSurface(page, 'backlog')
  })
})

test.describe('보드 — AI로 스토리 짜기', () => {
  const PLAN = /^\/api\/sprints\/[^/]+\/plan$/

  test('적어야 «스토리로 쪼개기»가 켜지고, 모델이 실패하면 그 이유를 말한다', async ({ page }) => {
    await openBoard(page)
    await page.getByRole('button', { name: 'AI로 스토리 짜기' }).click()
    const dlg = dialog(page, 'AI로 스토리 짜기')
    await expect(dlg.getByRole('button', { name: '스토리로 쪼개기' })).toBeDisabled()
    await dlg.getByLabel('이번 스프린트에 누가 무엇을 할지 적으세요').fill(`결제를 붙인다 ${STUB.fail(500)}`)
    await dlg.getByRole('button', { name: '스토리로 쪼개기' }).click()
    await expect(dlg.getByText('AI 호출이 실패했습니다. 잠시 뒤 다시 시도하세요.')).toBeVisible()
    await dlg.getByRole('button', { name: '닫기' }).click()
    await expect(dlg).toHaveCount(0)
  })

  /** 후보 응답만 고정한다(실행 id 는 진짜). 담기는 진짜 서버(`/plan/commit`)로 간다. */
  async function planWith(page: Page, api: any, sessions: any, tag: string) {
    const existing = await card(api, { title: `이미 담긴 일 ${tag}` })
    await rewriteJson(page, 'POST', PLAN, (real) => ({
      runId: real.runId,
      candidates: [
        {
          title: `카드 결제 ${tag}`, description: '카드 결제를 붙인다', size: 3, type: 'story',
          dod: [{ id: `p-${tag}`, text: '결제가 된다', checked: false }],
          assigneeId: sessions.member.user.id, assigneeName: sessions.member.user.name, epicId: E.id,
        },
        {
          title: `이미 담긴 일 ${tag}`, description: '', size: null, type: 'task', dod: [],
          assigneeId: null, assigneeName: null, epicId: null, duplicateOf: existing.key,
        },
      ],
    }))
    await openBoard(page)
    await page.getByRole('button', { name: 'AI로 스토리 짜기' }).click()
    const dlg = dialog(page, 'AI로 스토리 짜기')
    await dlg.getByLabel('이번 스프린트에 누가 무엇을 할지 적으세요').fill(`도현이 카드 결제 ${tag}`)
    await dlg.getByRole('button', { name: '스토리로 쪼개기' }).click()
    await expect(dlg.getByText('AI 후보 · 사람 확정 전')).toBeVisible()
    return { dlg, existing }
  }

  test('후보는 아직 이슈가 아니다 — 고치고, 고른 것만 이 스프린트에 담긴다 · 이미 있는 것은 꺼져 있다 (F-07 · R-87)', async ({ page, api, sessions, tag }) => {
    const { dlg, existing } = await planWith(page, api, sessions, tag)
    await expect(dlg).toContainText('2건 — 아직 만들어지지 않았습니다. 고칠 수 있습니다.')
    await expect(dlg.getByRole('checkbox', { name: `이미 담긴 일 ${tag} 선택` })).not.toBeChecked()
    await expect(dlg.getByText(`이미 있음 · ${existing.key}`)).toBeVisible()
    await expect(dlg.getByRole('combobox', { name: '후보 1 담당' })).toHaveValue(sessions.member.user.id)

    await dlg.getByRole('textbox', { name: '후보 1 제목' }).fill(`고친 카드 결제 ${tag}`)
    await dlg.getByRole('combobox', { name: '후보 1 타입' }).selectOption({ label: '버그' })
    const made = waitForApi(page, 'POST', `/api/sprints/${S.id}/plan/commit`)
    await dlg.getByRole('button', { name: '선택한 1건 만들기' }).click()
    const body = await (await made).json()
    await expect(dlg).toHaveCount(0)

    const key = body.items[0].key as string
    await expect(cardOf(page, key)).toContainText(`고친 카드 결제 ${tag}`)
    expect(await getIssue(api.lead, key)).toMatchObject({ sprintId: S.id, type: 'bug', assigneeId: sessions.member.user.id })
  })

  /*
   * 예전에는 «담았습니다. 되돌리기»(10초)가 창 안에 그려져, 담기가 끝나 창이 내려갈 때 같이 사라졌다.
   * 지금은 판이 들고 띄운다(`board.tsx` planUndo) — 에픽·하위 쪼개기와 같은 10초 되돌리기(R-108).
   */
  test('담은 뒤 10초 동안 «담았습니다. 되돌리기»가 판에 남고, 누르면 담은 것이 거둬진다 (R-108)', async ({ page, api, sessions, tag }) => {
    const { dlg } = await planWith(page, api, sessions, tag)
    const made = waitForApi(page, 'POST', `/api/sprints/${S.id}/plan/commit`)
    await dlg.getByRole('button', { name: '선택한 1건 만들기' }).click()
    const key = (await (await made).json()).items[0].key as string
    await expect(dlg).toHaveCount(0)
    const toast = page.getByRole('status').filter({ hasText: '담았습니다.' })
    await expect(toast).toBeVisible()
    await expect(cardOf(page, key)).toBeVisible()
    const undone = waitForApi(page, 'POST', '/api/sprints/plan/undo')
    await toast.getByRole('button', { name: '되돌리기' }).click()
    expect((await undone).ok()).toBe(true)
    await expect(toast).toHaveCount(0)
    await expect(cardOf(page, key)).toHaveCount(0)
  })
})

test.describe('보드 — 스프린트 종료', () => {
  test('팀원에게는 «스프린트 종료»가 없다 — 주소로 불러도 서버가 거절하고 스프린트는 진행 중으로 남는다 (A-13.1 · 권한 스킴 sprint_manage)', async ({ pageAs, api }) => {
    const page = await pageAs('member')
    await openBoard(page)
    await expect(page.getByRole('button', { name: 'AI로 스토리 짜기' })).toBeVisible()
    await expect(page.getByRole('button', { name: '스프린트 종료' })).toHaveCount(0)
    // 백로그의 «스프린트 종료»(`#/board?close=1`)로 와도 창이 열리지 않는다
    await gotoSurface(page, 'board', 'close=1')
    await expect(page.getByText(`· ${S.name}`)).toBeVisible()
    await expect(page.getByRole('dialog', { name: `${S.name} 종료` })).toHaveCount(0)
    const denied = await api.member.call('POST', `/api/sprints/${S.id}/close`, { carryOver: 'backlog' })
    expect(denied.status).toBe(403)
    expect(denied.body?.detail).toBe('스프린트는 팀장·관리자만 관리할 수 있습니다.')
    expect((await sprintsOf(api.lead)).find((s) => s.id === S.id)?.state).toBe('active')
  })

  /*
   * 화면이 받은 권한이 낡았을 때(창을 연 뒤 팀장이 권한 탭을 바꿨다) — 서버 거절의 사유를 그대로 말한다.
   * 예전에는 `ApiError.message`(403 의 카탈로그 문구 «이 화면을 볼 권한이 없습니다.»)를 띄웠다. 낡은 권한은 `/me` 응답을 고쳐 흉내 낸다.
   */
  test('권한이 낡아 단추가 보였어도, 닫으려 하면 «스프린트는 팀장·관리자만 관리할 수 있습니다.»라고 이유를 말한다', async ({ pageAs }) => {
    const page = await pageAs('member')
    await rewriteJson(page, 'GET', '/api/me', (me) => ({ ...me, permissions: [...(me.permissions ?? []), 'sprint_manage'] }))
    await openBoard(page)
    await page.getByRole('button', { name: '스프린트 종료' }).click()
    const dlg = dialog(page, `${S.name} 종료`)
    const denied = waitForApi(page, 'POST', `/api/sprints/${S.id}/close`)
    await dlg.getByRole('button', { name: '종료', exact: true }).click()
    expect((await denied).status()).toBe(403)
    await expect(dlg.getByText('스프린트는 팀장·관리자만 관리할 수 있습니다.')).toBeVisible()
    await expect(dlg).toBeVisible()
  })

  // 이 파일의 마지막 시험이다 — 닫고 나면 판이 비고 백로그로 간다.
  test('미완료를 어디로 보낼지 먼저 고르고 닫으면 백로그로 간다 — 고른 대로 옮겨진다 (§3.6 · README Board7)', async ({ page, api, tag }) => {
    const done = statuses.find((s) => s.category === 'done')!
    const toNext = await card(api, { title: `다음으로 ${tag}` })
    const toBack = await card(api, { title: `백로그로 ${tag}` })
    const finished = await card(api, { title: `끝낸 일 ${tag}` })
    await api.lead.ok('POST', `/api/issues/${finished.id}/transition`, { to: done.id, version: (await getIssue(api.lead, finished.key)).version })
    await openBoard(page)

    await page.getByRole('button', { name: '스프린트 종료' }).click()
    const dlg = dialog(page, `${S.name} 종료`)
    await expect(dlg.getByText(/^미완료 \d+건을 어디로 보낼지 먼저 고르세요\.$/)).toBeVisible()
    await expect(dlg.getByRole('combobox', { name: `${finished.key} 보낼 곳` })).toHaveCount(0)
    // 다음 스프린트가 있으면 기본은 그리로 간다
    await expect(dlg.getByRole('combobox', { name: `${toNext.key} 보낼 곳` })).toHaveValue('sprint')
    await dlg.getByRole('button', { name: '전부 백로그로' }).click()
    await expect(dlg.getByRole('combobox', { name: `${toNext.key} 보낼 곳` })).toHaveValue('backlog')
    await dlg.getByRole('combobox', { name: `${toNext.key} 보낼 곳` }).selectOption({ label: `다음 스프린트 (${N.name})` })
    await expect(dlg.getByText('종료하면 리포트에 남습니다.')).toBeVisible()

    const closed = waitForApi(page, 'POST', `/api/sprints/${S.id}/close`)
    await dlg.getByRole('button', { name: '종료', exact: true }).click()
    expect((await closed).ok()).toBe(true)
    await expectSurface(page, 'backlog')

    expect((await sprintsOf(api.lead)).find((s) => s.id === S.id)?.state).toBe('closed')
    expect((await getIssue(api.lead, toNext.key)).sprintId).toBe(N.id)
    expect((await getIssue(api.lead, toBack.key)).sprintId).toBeNull()
    expect((await getIssue(api.lead, finished.key)).sprintId).toBe(S.id)
  })
})
