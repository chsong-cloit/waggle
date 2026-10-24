import { readFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import {
  test,
  expect,
  STUB,
  dialog,
  expectSurface,
  gotoSurface,
  openFromRail,
  waitForApi,
  type Role,
} from './fixtures.ts'
import {
  cutOff,
  dodGuarded,
  failWith,
  findIssues,
  fulfillJson,
  getIssue,
  hold,
  patchIssue,
  rowOf,
  topOf,
} from './helpers/g2.ts'

/**
 * `issues` — 이슈 목록. 기획서 없음 → `docs-v2/02-ux/SURFACES.md` §3.4 · `design-system/screens/issues/README.md`(상태 5종)
 * · 화면 `src/screens/issues.tsx` 의 실제 동작.
 *
 * ── 출처 → 시험 ─────────────────────────────────────────────────────────
 *  SURFACES §2 도달(레일) · X-5 `g i`                     → 「들어가기」 둘
 *  README «결과 0건»(Issues5) · 화면 EmptyResult           → 「이슈가 하나도 없을 때」 · 「조건에 맞는 게 없을 때 — 마지막 조건 제외 · 초기화」
 *  §3.4 조건 조합 필터 · README «조건 빌더 / 질의식»(Issues2) → 「골라서 칩」 · 「칩 ↔ 조건식 양방향」 · 「조건식 오류는 글자를 지목」 · 칩 빼기
 *  §3.4 결과 목록 · 화면 열 구성·정렬                       → 「열 끄기는 기기에 남는다(키·제목은 고정)」 · 「정렬을 바꾸면 다시 묻는다」
 *                                                           + 「«우선순위» 정렬은 정의된 차례」 · 「«최근 변경»은 방금 고친 것부터」
 *  §3.4 다중 선택 · README «다중 선택 · 일괄 편집»(Issues4)  → 「전체 선택·해제」 · 「조건이 바뀌면 선택이 풀린다」 · 「일괄 우선순위」
 *                                                           · 「일괄 상태 — 막힌 건은 이유와 함께 제외」 · 「일괄 삭제 — 되돌릴 수 없다고 먼저 말한다」
 *  §3.4 «스프린트로 보내기»                                 → 「일괄 스프린트 — 고른 것이 그 스프린트에 담긴다」
 *  §3.4 목록에서 이슈 생성                                  → 「새 이슈 — 타입·제목·에픽」 · 「하나 더 만들기」 · 「실패는 닫지 않고 이유」 · 「Escape」 · 「키보드만으로」
 *  §3.4 자주 쓰는 조건 저장(개인)                           → 「저장 → 칩 → 다시 고르기」 · 「이름 바꾸기·팀 공유·삭제」 · 「남의 공유 조건은 구독·복제만」
 *  README «자연어 → 조건 초안»(Issues3)                     → 「호출 실패는 다시 쓰라고 말한다」 · 「초안을 적용하면 조건이 걸린다」 · 「못 읽는 초안은 말한다」
 *  화면 «내보내기»                                          → 「CSV 로 내려받는다(지금 조건)」
 *  행 → `issue`                                             → 「키·제목은 이슈 한 장으로 가는 링크」
 *  오류 · 저하                                              → 「목록을 못 받으면 이유 + 다시 시도」 · 「끊기면 오프라인 + 만들기·내보내기 잠금」
 *  권한(전체)                                               → 「팀장·관리자도 같은 화면」
 *
 * ── 자동화하지 않은 것 ─────────────────────────────────────────────────
 *  서버 `notices`(조건 해석 안내) — 어떤 조건이 안내를 내는지 정해진 목록이 없다(서버 compile 의 내부 판정).
 *  «키» 정렬의 순서 자체 — 서버는 발급 차례(만든 시각)로 세운다(`issue-order.ts` · 단위 시험 `issue-order.unit.ts`).
 *    요청이 `orderBy: key` 로 나가는 것까지만 본다.
 *  커서 넘기기(100건 넘는 목록) — 화면에 «더 보기»가 없다(`limit: 100` 고정, nextCursor 를 쓰지 않는다 — 보고).
 */

const heading = (page: Page) => page.getByRole('heading', { level: 1, name: '이슈', exact: true })
const modes = (page: Page) => page.getByRole('group', { name: '조건 편집 방식' })
const resultCount = (page: Page) => page.getByText(/^전체 \d+건 중 \d+건$/)

/** 목록 질의 중 **그 말이 실린** 응답을 기다린다 — 앞서 나간 다른 질의의 응답을 잘못 집지 않게. */
function queryWith(page: Page, text: string) {
  return page.waitForResponse((r) =>
    r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/issues/query' && (r.request().postData() ?? '').includes(text))
}

/** 화면을 열고 첫 목록이 올 때까지 기다린다 — 시험이 고친 조건의 응답을 첫 응답과 헷갈리지 않게. */
async function openIssues(page: Page) {
  const first = waitForApi(page, 'POST', '/api/issues/query')
  await gotoSurface(page, 'issues')
  expect((await first).ok()).toBe(true)
}

/** 조건식(«직접 써서»)으로 목록을 이 시험의 이슈만으로 좁힌다. 다른 시험이 만든 행에 기대지 않는다. */
async function narrowTo(page: Page, text: string) {
  await modes(page).getByRole('button', { name: '직접 써서' }).click()
  const asked = queryWith(page, text)
  await page.getByLabel('조건식').fill(`text ~ "${text}"`)
  expect((await asked).ok()).toBe(true)
  // 표가 정말 그 결과로 바뀌었는지 — 줄마다 그 말이 들어 있어야 한다
  await expect(page.locator('tbody').getByRole('row').filter({ hasNotText: text })).toHaveCount(0)
}

/** «골라서»로 본문 조건 하나를 건다. */
async function addTextCond(page: Page, text: string) {
  await page.getByRole('button', { name: '조건 추가' }).click()
  await page.getByRole('combobox', { name: '필드' }).selectOption({ label: '본문' })
  await page.getByRole('textbox', { name: '값' }).fill(text)
  const asked = queryWith(page, text)
  await page.getByRole('button', { name: '넣기', exact: true }).click()
  expect((await asked).ok()).toBe(true)
}

const bulkBar = (page: Page) => page.getByText(/^\d+건 선택됨$/).locator('..')

test.describe('이슈 목록 — 들어가기', () => {
  test('레일 «이슈»로 들어가면 머리에 «이슈»·«새 이슈»·«내보내기», 결과 머리에 «전체 N건 중 M건» (SURFACES §2 · §3.4)', async ({ page }) => {
    await gotoSurface(page, 'today')
    await openFromRail(page, 'issues')
    await expect(heading(page)).toBeVisible()
    await expect(page.getByRole('button', { name: '새 이슈', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: '내보내기', exact: true })).toBeVisible()
    await expect(resultCount(page)).toBeVisible()
    await expect(modes(page).getByRole('button', { name: '골라서' })).toHaveAttribute('aria-pressed', 'true')
  })

  test('키보드 `g` `i` 로 닿는다 (X-5)', async ({ page }) => {
    await gotoSurface(page, 'today')
    await page.keyboard.press('g')
    await page.keyboard.press('i')
    await expectSurface(page, 'issues')
  })

  test('행의 키와 제목은 이슈 한 장으로 가는 링크다 (SURFACES §2 «목록 행» → issue)', async ({ page, api, tag }) => {
    const it = await api.member.createIssue({ type: 'task', title: `행 링크 ${tag}` })
    await openIssues(page)
    await narrowTo(page, tag)
    await rowOf(page, it.key).getByRole('link', { name: `행 링크 ${tag}` }).click()
    await expectSurface(page, 'issue')
    await expect(page).toHaveURL(new RegExp(`#/issue\\?key=${it.key}$`))
    await expect(page.getByRole('textbox', { name: '제목', exact: true })).toHaveValue(`행 링크 ${tag}`)
  })
})

test.describe('이슈 목록 — 빈 상태', () => {
  test('이슈가 하나도 없으면 «아직 이슈가 없습니다.»와 어디서 쌓이는지를 말한다 (README Issues5)', async ({ page }) => {
    await fulfillJson(page, 'POST', '/api/issues/query', { items: [], total: 0, grandTotal: 0, nextCursor: null, notices: [] })
    await gotoSurface(page, 'issues')
    await expect(page.getByText('아직 이슈가 없습니다.')).toBeVisible()
    await expect(page.getByText('에픽을 세우고 이슈로 쪼개면 여기에 쌓입니다.')).toBeVisible()
    await expect(page.getByRole('table')).toHaveCount(0)
  })

  test('조건에 맞는 것이 없으면 «전체 N건 중 0건» — «마지막 조건 제외»가 마지막 칩만 뺀다 (README Issues5)', async ({ page, api, tag }) => {
    await api.member.createIssue({ type: 'bug', title: `빈 결과 ${tag}` })
    await openIssues(page)
    await addTextCond(page, tag)
    await addTextCond(page, `없는말-${tag}`)

    await expect(page.getByText('조건에 맞는 이슈가 없습니다.')).toBeVisible()
    await expect(page.getByText(/^전체 \d+건 중 0건$/).first()).toBeVisible()
    await page.getByRole('button', { name: '마지막 조건 제외' }).click()
    await expect(page.getByRole('button', { name: `본문 포함 없는말-${tag} 조건 빼기` })).toHaveCount(0)
    await expect(page.getByRole('button', { name: `본문 포함 ${tag} 조건 빼기` })).toBeVisible()
    await expect(page.getByRole('link', { name: `빈 결과 ${tag}` })).toBeVisible()
  })

  test('«조건 초기화»는 칩을 전부 뺀다', async ({ page, tag }) => {
    await openIssues(page)
    await addTextCond(page, `없는말-${tag}`)
    await expect(page.getByText('조건에 맞는 이슈가 없습니다.')).toBeVisible()
    await page.getByRole('button', { name: '조건 초기화' }).click()
    await expect(page.getByRole('button', { name: /조건 빼기$/ })).toHaveCount(0)
    await expect(page.getByText('조건에 맞는 이슈가 없습니다.')).toHaveCount(0)
  })
})

test.describe('이슈 목록 — 조건', () => {
  test('«골라서» — 필드·연산자·값을 고르면 칩이 서고 목록이 좁혀진다 · 칩의 ×로 뺀다 (§3.4 · Issues2)', async ({ page, api, tag }) => {
    const bug = await api.member.createIssue({ type: 'bug', title: `골라서 버그 ${tag}` })
    const task = await api.member.createIssue({ type: 'task', title: `골라서 태스크 ${tag}` })
    await openIssues(page)
    await addTextCond(page, tag)

    await page.getByRole('button', { name: '조건 추가' }).click()
    await page.getByRole('combobox', { name: '필드' }).selectOption({ label: '타입' })
    await page.getByRole('combobox', { name: '값' }).selectOption({ label: '버그' })
    const asked = waitForApi(page, 'POST', '/api/issues/query')
    await page.getByRole('button', { name: '넣기', exact: true }).click()
    await asked

    await expect(page.getByRole('button', { name: '타입 = 버그 조건 빼기' })).toBeVisible()
    await expect(rowOf(page, bug.key)).toBeVisible()
    await expect(rowOf(page, task.key)).toHaveCount(0)
    await expect(page.getByText(/^전체 \d+건 중 1건$/)).toBeVisible()

    await page.getByRole('button', { name: '타입 = 버그 조건 빼기' }).click()
    await expect(rowOf(page, task.key)).toBeVisible()
  })

  test('칩과 조건식은 같은 것의 두 표현이다 — 칩이 식으로 내려가고, 식을 고치면 칩이 따라온다 (Issues2)', async ({ page, api, tag }) => {
    await api.member.createIssue({ type: 'bug', title: `양방향 ${tag}` })
    await openIssues(page)
    await addTextCond(page, tag)

    await modes(page).getByRole('button', { name: '직접 써서' }).click()
    await expect(page.getByLabel('조건식')).toHaveValue(`text ~ ${tag}`)

    const asked = waitForApi(page, 'POST', '/api/issues/query')
    await page.getByLabel('조건식').fill(`text ~ ${tag} AND type = 버그`)
    await asked
    await modes(page).getByRole('button', { name: '골라서' }).click()
    await expect(page.getByRole('button', { name: `본문 포함 ${tag} 조건 빼기` })).toBeVisible()
    await expect(page.getByRole('button', { name: '타입 = 버그 조건 빼기' })).toBeVisible()
  })

  test('조건식이 틀리면 어느 글자가 왜 틀렸는지 지목하고, 목록은 그 전 조건 그대로다 (Issues2)', async ({ page, tag }) => {
    await openIssues(page)
    await narrowTo(page, tag)
    await page.getByLabel('조건식').fill(`없는칸-${tag} = 1`)
    await expect(page.getByText(`«없는칸-${tag}»는 알 수 없는 필드입니다.`)).toBeVisible()
    await expect(page.locator('mark', { hasText: `없는칸-${tag}` })).toBeVisible()
  })

  /*
   * 예전에는 목록 질의가 순번 없이 나가, 먼저 나간 질의가 늦게 도착하면 그 옛 결과가 새 조건의 결과를 덮었다
   * (칩은 둘인데 표는 칩 하나일 때의 결과). 지금은 판과 같은 `seq` 로 늦게 온 응답을 버린다(`issues.tsx` run).
   */
  test('조건을 연달아 바꾸면 마지막 조건의 결과가 남는다 — 늦게 온 옛 응답이 덮지 않는다', async ({ page, api, tag }) => {
    const it = await api.member.createIssue({ type: 'task', title: `늦은 응답 ${tag}` })
    await openIssues(page)
    // 칩 하나일 때의 질의만 붙잡는다(두 번째 조건의 말이 실리지 않은 것)
    const release = await hold(page, 'POST', '/api/issues/query', (b) => b.includes(tag) && !b.includes(`없는말-${tag}`))
    await page.getByRole('button', { name: '조건 추가' }).click()
    await page.getByRole('combobox', { name: '필드' }).selectOption({ label: '본문' })
    await page.getByRole('textbox', { name: '값' }).fill(tag)
    await page.getByRole('button', { name: '넣기', exact: true }).click()
    await addTextCond(page, `없는말-${tag}`)
    await expect(page.getByText('조건에 맞는 이슈가 없습니다.')).toBeVisible()

    const late = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/issues/query' && !(r.request().postData() ?? '').includes('없는말'))
    release()
    await late
    await expect(page.getByRole('button', { name: `본문 포함 없는말-${tag} 조건 빼기` })).toBeVisible()
    await expect(rowOf(page, it.key)).toHaveCount(0)
    await expect(page.getByText('조건에 맞는 이슈가 없습니다.')).toBeVisible()
  })

  /*
   * 새 결과가 오기 전(옛 줄이 아직 보일 때) «이 목록 전체 선택»을 누르면 옛 줄이 전부 골라진다. 예전에는 새 결과(2건)가 와도
   * 그 선택이 남아 «100건 선택됨»·«100건을 삭제합니다»가 찍혔다. 지금은 결과가 오면 선택을 그 결과로 좁힌다.
   * 이 시험은 확인 단추를 누르지 않는다.
   */
  test('새 결과가 오면 보이지 않게 된 줄의 선택이 풀린다 — 일괄 편집이 안 보이는 줄에 걸리지 않는다', async ({ page, api, tag }) => {
    await api.member.createIssue({ type: 'task', title: `선택 누수 1 ${tag}` })
    await api.member.createIssue({ type: 'task', title: `선택 누수 2 ${tag}` })
    await openIssues(page)
    const release = await hold(page, 'POST', '/api/issues/query', (b) => b.includes(tag))
    await modes(page).getByRole('button', { name: '직접 써서' }).click()
    await page.getByLabel('조건식').fill(`text ~ "${tag}"`)
    // 새 결과가 오기 전 — 표에는 아직 옛 줄이 있다
    await page.getByRole('checkbox', { name: '이 목록 전체 선택' }).check()
    const narrowed = queryWith(page, tag)
    release()
    await narrowed
    await expect(page.locator('tbody').getByRole('row')).toHaveCount(2)
    // 선택이 0건이면 막대가 사라진다 — 없는 요소의 글을 기다리지 않게 먼저 센다
    await expect.poll(async () => {
      const bar = page.getByText(/^\d+건 선택됨$/)
      if ((await bar.count()) === 0) return 0
      return Number(((await bar.textContent()) ?? '').replace(/\D/g, ''))
    }).toBeLessThanOrEqual(2)
  })
})

test.describe('이슈 목록 — 열 · 정렬', () => {
  test('«열 구성»에서 «담당»을 끄면 열이 사라지고, 다시 열어도 꺼져 있다 — 키·제목은 고정이라 끌 수 없다', async ({ page, api, tag }) => {
    await api.member.createIssue({ type: 'task', title: `열 ${tag}` })
    await openIssues(page)
    await narrowTo(page, tag)
    await expect(page.getByRole('columnheader', { name: '담당' })).toBeVisible()

    await page.getByRole('button', { name: '열 구성' }).click()
    await expect(page.getByRole('checkbox', { name: /^키/ })).toBeDisabled()
    await expect(page.getByRole('checkbox', { name: /^제목/ })).toBeDisabled()
    await page.getByRole('checkbox', { name: '담당', exact: true }).uncheck()
    await expect(page.getByRole('columnheader', { name: '담당' })).toHaveCount(0)

    await page.reload()
    await narrowTo(page, tag)
    await expect(page.getByRole('columnheader', { name: '제목' })).toBeVisible()
    await expect(page.getByRole('columnheader', { name: '담당' })).toHaveCount(0)
  })

  test('정렬을 바꾸면 그 기준으로 다시 묻는다', async ({ page, tag }) => {
    await openIssues(page)
    await narrowTo(page, tag)
    const asked = page.waitForRequest((r) => r.method() === 'POST' && new URL(r.url()).pathname === '/api/issues/query')
    await page.getByLabel('정렬').selectOption({ label: '키' })
    expect((await asked).postDataJSON()).toMatchObject({ orderBy: 'key' })
  })

  /*
   * 예전에는 서버가 `{ priority: 'asc' }` 로 **문자열**을 줄 세워 «높음»이 «최고» 위, «보통»이 맨 아래였다.
   * 지금은 contracts `Priority` 의 정의 순이다(`issue-order.ts`). 이름표도 «순위» → «우선순위»
   * (백로그의 «순위는 우선순위가 아니다»와 부딪혀서 — `docs-v2/06-screens/issues.md` L-1).
   */
  test('정렬 «우선순위»는 최고 → 높음 → 보통 차례로 선다', async ({ page, api, tag }) => {
    const normal = await api.member.createIssue({ type: 'task', title: `보통 ${tag}` })
    const highest = await api.member.createIssue({ type: 'task', title: `최고 ${tag}` })
    const high = await api.member.createIssue({ type: 'task', title: `높음 ${tag}` })
    await patchIssue(api.member, highest.key, { priority: 'highest' })
    await patchIssue(api.member, high.key, { priority: 'high' })
    await openIssues(page)
    await narrowTo(page, tag)
    const sorted = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/issues/query' && (r.request().postData() ?? '').includes('"orderBy":"key"'))
    // 기본이 우선순위라 한 번 다른 것으로 갔다 온다 — 정렬을 고른 «그» 응답 뒤에 잰다
    await page.getByLabel('정렬').selectOption({ label: '키' })
    await sorted
    const back = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/issues/query' && (r.request().postData() ?? '').includes('"orderBy":"priority"'))
    await page.getByLabel('정렬').selectOption({ label: '우선순위' })
    await back
    await expect(rowOf(page, normal.key)).toBeVisible()
    const y = await Promise.all([highest, high, normal].map((i) => topOf(rowOf(page, i.key))))
    expect(y[0]).toBeLessThan(y[1])
    expect(y[1]).toBeLessThan(y[2])
  })

  /* 예전에는 «최근 변경»도 `asc` 라 가장 오래전에 바뀐 것이 맨 위였다 — 지금은 방금 고친 것부터(`issue-order.ts`). */
  test('정렬 «최근 변경»은 방금 고친 이슈가 위에 선다', async ({ page, api, tag }) => {
    const older = await api.member.createIssue({ type: 'task', title: `먼저 만든 ${tag}` })
    const newer = await api.member.createIssue({ type: 'task', title: `나중 만든 ${tag}` })
    // 우선순위만 바꾼다 — 기본 정렬(우선순위)에서도 위에 서므로, 정렬을 바꾼 «그» 응답이 온 뒤에 잰다.
    await patchIssue(api.member, older.key, { priority: 'high' })
    await openIssues(page)
    await narrowTo(page, tag)
    const sorted = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/issues/query' && (r.request().postData() ?? '').includes('"orderBy":"updatedAt"'))
    await page.getByLabel('정렬').selectOption({ label: '최근 변경' })
    await sorted
    await expect.poll(async () => (await topOf(rowOf(page, older.key))) < (await topOf(rowOf(page, newer.key)))).toBe(true)
  })
})

test.describe('이슈 목록 — 선택 · 일괄 편집', () => {
  test('머리의 체크박스로 보이는 것 전부를 고르고 풀 수 있다 · «선택 해제»', async ({ page, api, tag }) => {
    await api.member.createIssue({ type: 'task', title: `전체 선택 1 ${tag}` })
    await api.member.createIssue({ type: 'task', title: `전체 선택 2 ${tag}` })
    await openIssues(page)
    await narrowTo(page, tag)

    await page.getByRole('checkbox', { name: '이 목록 전체 선택' }).check()
    await expect(page.getByText('2건 선택됨')).toBeVisible()
    await expect(page.getByRole('checkbox', { name: '전체 선택 해제' })).toBeChecked()
    await page.getByRole('button', { name: '선택 해제' }).click()
    await expect(page.getByText(/건 선택됨$/)).toHaveCount(0)
  })

  test('조건이 바뀌면 고른 것이 풀린다 — 안 보이는 행에 일괄을 걸 수 없다', async ({ page, api, tag }) => {
    const it = await api.member.createIssue({ type: 'task', title: `선택 풀림 ${tag}` })
    await openIssues(page)
    await narrowTo(page, tag)
    await page.getByRole('checkbox', { name: `${it.key} 선택` }).check()
    await expect(page.getByText('1건 선택됨')).toBeVisible()
    await page.getByLabel('조건식').fill(`text ~ "${tag}" AND type = 태스크`)
    await expect(page.getByText(/건 선택됨$/)).toHaveCount(0)
  })

  test('일괄 «우선순위» — 고른 2건이 바뀌고 «성공 2 · 제외 0»으로 결과를 말한다 (Issues4)', async ({ page, api, tag }) => {
    const a = await api.member.createIssue({ type: 'task', title: `일괄 1 ${tag}` })
    const b = await api.member.createIssue({ type: 'task', title: `일괄 2 ${tag}` })
    await openIssues(page)
    await narrowTo(page, tag)
    await page.getByRole('checkbox', { name: `${a.key} 선택` }).check()
    await page.getByRole('checkbox', { name: `${b.key} 선택` }).check()

    const bar = bulkBar(page)
    await bar.getByRole('button', { name: '우선순위', exact: true }).click()
    await expect(bar.getByRole('button', { name: '적용' })).toBeDisabled()
    await bar.getByRole('combobox', { name: '우선순위' }).selectOption({ label: '높음' })
    const done = waitForApi(page, 'POST', '/api/issues/bulk-update')
    await bar.getByRole('button', { name: '적용' }).click()
    expect((await done).ok()).toBe(true)

    const result = page.getByRole('status').filter({ hasText: '적용 결과' })
    await expect(result).toContainText('«우선순위 → 높음» 적용 결과')
    await expect(result).toContainText('성공 2 · 제외 0')
    expect((await getIssue(api.member, a.key)).priority).toBe('high')
    expect((await getIssue(api.member, b.key)).priority).toBe('high')
  })

  test('일괄 «상태» — 전이 검증에 막힌 건은 건너뛰고 그 이유와 «열기»를 남긴다 (Issues4 · A-13)', async ({ page, api, tag }) => {
    const guard = await dodGuarded(api.member)
    const ok = await api.member.createIssue({ type: 'task', title: `통과 ${tag}`, statusId: guard.from.id })
    const blocked = await api.member.createIssue({ type: 'task', title: `막힘 ${tag}`, statusId: guard.from.id })
    await patchIssue(api.member, blocked.key, { dod: [{ id: `d-${tag}`, text: '아직 안 함', checked: false }] })

    await openIssues(page)
    await narrowTo(page, tag)
    await page.getByRole('checkbox', { name: '이 목록 전체 선택' }).check()
    const bar = bulkBar(page)
    await bar.getByRole('button', { name: '상태', exact: true }).click()
    await bar.getByRole('combobox', { name: '상태' }).selectOption({ label: guard.to.name })
    const done = waitForApi(page, 'POST', '/api/issues/bulk-update')
    await bar.getByRole('button', { name: '적용' }).click()
    await done

    const result = page.getByRole('status').filter({ hasText: '적용 결과' })
    await expect(result).toContainText(`«상태 → ${guard.to.name}» 적용 결과`)
    await expect(result).toContainText('성공 1 · 제외 1')
    const skipped = result.getByRole('listitem').filter({ hasText: blocked.key })
    await expect(skipped).toContainText('(전이 검증)')
    await expect(skipped.getByRole('link', { name: '열기' })).toHaveAttribute('href', `#/issue?key=${blocked.key}`)
    expect((await getIssue(api.member, ok.key)).statusId).toBe(guard.to.id)
    expect((await getIssue(api.member, blocked.key)).statusId).toBe(guard.from.id)
  })

  test('일괄 «스프린트» — 고른 것이 그 스프린트에 담긴다 (§3.4 «스프린트로 보내기»)', async ({ page, api, tag }) => {
    const sprint = await api.lead.ok('POST', '/api/sprints', { name: `G2 목록 담기 ${tag}`, goal: '', startsOn: '2026-01-05', endsOn: '2026-01-16' })
    try {
      const it = await api.member.createIssue({ type: 'task', title: `담을 것 ${tag}` })
      await openIssues(page)
      await narrowTo(page, tag)
      await page.getByRole('checkbox', { name: `${it.key} 선택` }).check()
      const bar = bulkBar(page)
      await bar.getByRole('button', { name: '스프린트', exact: true }).click()
      await bar.getByRole('combobox', { name: '스프린트' }).selectOption({ label: `G2 목록 담기 ${tag}` })
      await bar.getByRole('button', { name: '적용' }).click()
      await expect(page.getByRole('status').filter({ hasText: '적용 결과' })).toContainText('성공 1 · 제외 0')
      expect((await getIssue(api.member, it.key)).sprintId).toBe(sprint.id)
    } finally {
      await api.lead.call('DELETE', `/api/sprints/${sprint.id}`)
    }
  })

  test('일괄 «삭제» — 되돌릴 수 없다고 먼저 말하고, 누르면 목록에서 사라진다', async ({ page, api, tag }) => {
    await api.member.createIssue({ type: 'task', title: `지울 1 ${tag}` })
    await api.member.createIssue({ type: 'task', title: `지울 2 ${tag}` })
    await openIssues(page)
    await narrowTo(page, tag)
    await page.getByRole('checkbox', { name: '이 목록 전체 선택' }).check()
    const bar = bulkBar(page)
    await bar.getByRole('button', { name: '삭제', exact: true }).click()
    await expect(bar.getByText('2건을 삭제합니다. 되돌릴 수 없습니다.')).toBeVisible()
    const done = waitForApi(page, 'POST', '/api/issues/bulk-update')
    await bar.getByRole('button', { name: '삭제', exact: true }).last().click()
    await done

    const result = page.getByRole('status').filter({ hasText: '2건 삭제' })
    await expect(result).toContainText('성공 2 · 제외 0')
    await expect(page.getByText('조건에 맞는 이슈가 없습니다.')).toBeVisible()
    expect(await findIssues(api.member, tag)).toHaveLength(0)
  })
})

test.describe('이슈 목록 — 새 이슈', () => {
  test('«새 이슈» — 타입·제목·에픽을 고르고 만들면 닫히고, 방금 만든 이슈를 «열기»로 바로 연다 (§3.4)', async ({ page, api, tag }) => {
    const epic = await api.member.createEpic({ title: `새 이슈 에픽 ${tag}` })
    await openIssues(page)
    await page.getByRole('button', { name: '새 이슈', exact: true }).click()

    const dlg = dialog(page, '새 이슈')
    await expect(dlg.getByRole('button', { name: '태스크' })).toHaveAttribute('aria-pressed', 'true')
    await expect(dlg.getByRole('button', { name: '만들기' })).toBeDisabled()
    await dlg.getByRole('button', { name: '버그' }).click()
    await expect(dlg.getByRole('button', { name: '버그' })).toHaveAttribute('aria-pressed', 'true')
    await dlg.getByLabel('제목', { exact: true }).fill(`목록에서 만든 ${tag}`)
    await dlg.getByLabel('설명', { exact: true }).fill('재현 절차')
    // <label> 안의 <select> 는 고른 값이 이름에 붙는다(«에픽 없음») — 이름 앞부분으로 찾는다.
    await dlg.getByRole('combobox', { name: /^에픽/ }).selectOption({ label: `새 이슈 에픽 ${tag}` })
    await expect(dlg.getByRole('combobox', { name: /^스프린트/ })).toHaveValue('')

    const made = waitForApi(page, 'POST', '/api/issues')
    await dlg.getByRole('button', { name: '만들기' }).click()
    const body = await (await made).json()
    await expect(dlg).toHaveCount(0)
    expect(body).toMatchObject({ type: 'bug', epicId: epic.id, sprintId: null, title: `목록에서 만든 ${tag}` })

    const note = page.locator('[aria-live]').filter({ hasText: body.key })
    await expect(note).toContainText(`목록에서 만든 ${tag}`)
    await note.getByRole('link', { name: '열기' }).click()
    await expectSurface(page, 'issue')
    await expect(page).toHaveURL(new RegExp(`key=${body.key}$`))
  })

  test('«하나 더 만들기»를 켜면 닫지 않고 제목·설명만 비운다 — 타입은 그대로다', async ({ page, tag }) => {
    await openIssues(page)
    await page.getByRole('button', { name: '새 이슈', exact: true }).click()
    const dlg = dialog(page, '새 이슈')
    await dlg.getByRole('button', { name: '스토리' }).click()
    await dlg.getByRole('checkbox', { name: '하나 더 만들기' }).check()
    await dlg.getByLabel('제목', { exact: true }).fill(`연달아 ${tag}`)
    const made = waitForApi(page, 'POST', '/api/issues')
    await dlg.getByRole('button', { name: '만들기' }).click()
    const body = await (await made).json()

    await expect(dlg.getByText(`${body.key} 만들었습니다.`)).toBeVisible()
    await expect(dlg.getByLabel('제목', { exact: true })).toHaveValue('')
    await expect(dlg.getByRole('button', { name: '스토리' })).toHaveAttribute('aria-pressed', 'true')
    await dlg.getByRole('button', { name: '닫기' }).click()
    await expect(dlg).toHaveCount(0)
  })

  test('만들기가 실패하면 닫지 않고 이유를 말한다 · 칸에서 Escape 로 닫는다', async ({ page, tag }) => {
    await openIssues(page)
    await failWith(page, 'POST', '/api/issues', 422, '제목을 확인해 주세요.')
    await page.getByRole('button', { name: '새 이슈', exact: true }).click()
    const dlg = dialog(page, '새 이슈')
    await dlg.getByLabel('제목', { exact: true }).fill(`실패 ${tag}`)
    await dlg.getByRole('button', { name: '만들기' }).click()
    await expect(dlg.getByText('제목을 확인해 주세요.')).toBeVisible()
    await expect(dlg.getByLabel('제목', { exact: true })).toHaveValue(`실패 ${tag}`)
    await dlg.getByLabel('제목', { exact: true }).press('Escape')
    await expect(dlg).toHaveCount(0)
  })

  /*
   * 보내는 동안 «만들기»가 꺼지며 포커스가 body 로 빠졌다 — 창의 Escape(창 요소의 `onKeyDown`)가 닿지 않았다.
   * 지금은 실패하면 제목 칸으로 포커스를 돌린다(`issues.tsx` NewIssue).
   */
  test('만들기가 실패한 뒤에도 포커스가 창 안에 남는다 — 곧바로 Escape 로 닫힌다 (R-82)', async ({ page, tag }) => {
    await openIssues(page)
    await failWith(page, 'POST', '/api/issues', 422, '제목을 확인해 주세요.')
    await page.getByRole('button', { name: '새 이슈', exact: true }).click()
    const dlg = dialog(page, '새 이슈')
    await dlg.getByLabel('제목', { exact: true }).fill(`실패 포커스 ${tag}`)
    await dlg.getByRole('button', { name: '만들기' }).click()
    await expect(dlg.getByText('제목을 확인해 주세요.')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(dlg).toHaveCount(0)
  })

  test('마우스 없이 — «새 이슈»에서 Enter, 제목을 치고 Enter 로 만든다 (R-82)', async ({ page, api, tag }) => {
    await openIssues(page)
    await page.getByRole('button', { name: '새 이슈', exact: true }).focus()
    await page.keyboard.press('Enter')
    const dlg = dialog(page, '새 이슈')
    await expect(dlg.getByLabel('제목', { exact: true })).toBeFocused()
    await page.keyboard.type(`키보드로 만든 ${tag}`)
    const made = waitForApi(page, 'POST', '/api/issues')
    await page.keyboard.press('Enter')
    expect((await made).ok()).toBe(true)
    await expect(dlg).toHaveCount(0)
    expect((await findIssues(api.member, `키보드로 만든 ${tag}`))).toHaveLength(1)
  })
})

test.describe('이슈 목록 — 저장한 조건', () => {
  test('조건을 저장하면 «내 조건»에 칩이 서고, 누르면 그 조건이 다시 걸린다 (§3.4 개인 저장)', async ({ page, api, tag }) => {
    // 끝나면(finally) 이 시험이 저장한 조건을 지운다 — 칩 줄이 실행마다 길어지지 않게
    const it = await api.member.createIssue({ type: 'task', title: `저장 조건 ${tag}` })
    try {
      await openIssues(page)
      await addTextCond(page, tag)
      await page.getByRole('button', { name: '조건 저장' }).click()
      await expect(page.getByRole('textbox', { name: '조건 이름' })).toBeFocused()
      await page.getByRole('textbox', { name: '조건 이름' }).fill(`내 조건 ${tag}`)
      const saved = waitForApi(page, 'POST', '/api/saved-filters')
      await page.getByRole('button', { name: '저장', exact: true }).click()
      expect((await saved).ok()).toBe(true)

      const chip = page.getByRole('button', { name: `내 조건 ${tag}`, exact: true })
      await expect(chip).toBeVisible()
      await page.getByRole('button', { name: `본문 포함 ${tag} 조건 빼기` }).click()
      await chip.click()
      await expect(page.getByRole('button', { name: `본문 포함 ${tag} 조건 빼기` })).toBeVisible()
      await expect(rowOf(page, it.key)).toBeVisible()
    } finally {
      const mine = await api.member.ok<Array<{ id: string; name: string }>>('GET', '/api/saved-filters')
      for (const f of mine.filter((x) => x.name === `내 조건 ${tag}`)) await api.member.call('DELETE', `/api/saved-filters/${f.id}`)
    }
  })

  test('이름 없이 저장하면 «조건 이름을 입력하세요.»', async ({ page, tag }) => {
    await openIssues(page)
    await addTextCond(page, tag)
    await page.getByRole('button', { name: '조건 저장' }).click()
    await page.getByRole('button', { name: '저장', exact: true }).click()
    await expect(page.getByText('조건 이름을 입력하세요.')).toBeVisible()
  })

  test('내 조건은 이름을 바꾸고, 팀에 공유하고, 지운다', async ({ page, api, tag }) => {
    await api.member.ok('POST', '/api/saved-filters', {
      name: `관리 ${tag}`, shared: false,
      where: { kind: 'group', join: 'and', nodes: [{ kind: 'cond', field: 'text', op: '~', values: [tag] }] },
    })
    try {
      await openIssues(page)

      await page.getByRole('button', { name: `관리 ${tag} 관리` }).click()
      await expect(page.getByText('내 조건', { exact: true }).last()).toBeVisible()
      await page.getByRole('button', { name: '이름 바꾸기' }).click()
      // 이름 바꾸기 칸에는 접근성 이름이 없다(보고) — 열리자마자 포커스를 받으므로 키보드로 고친다.
      await page.keyboard.press('ControlOrMeta+A')
      await page.keyboard.type(`바꾼 이름 ${tag}`)
      await page.keyboard.press('Enter')
      await expect(page.getByRole('button', { name: `바꾼 이름 ${tag}`, exact: true })).toBeVisible()

      await page.getByRole('button', { name: `바꾼 이름 ${tag} 관리` }).click()
      const shared = waitForApi(page, 'PATCH', /^\/api\/saved-filters\/[^/]+$/)
      await page.getByRole('button', { name: '팀에 공유' }).click()
      await shared
      // 저장이 끝나면 관리 창이 닫힌다 — 닫힌 뒤에 다시 연다(먼저 열면 끝난 저장이 그 창을 닫는다)
      await expect(page.getByRole('button', { name: '팀에 공유' })).toHaveCount(0)
      await page.getByRole('button', { name: `바꾼 이름 ${tag} 관리` }).click()
      await expect(page.getByRole('button', { name: '팀 공유 끄기' })).toBeVisible()

      await page.getByRole('button', { name: '삭제', exact: true }).click()
      await expect(page.getByRole('button', { name: `바꾼 이름 ${tag}`, exact: true })).toHaveCount(0)
    } finally {
      // 도중에 멈춰도 이 시험이 만든 조건은 지운다
      const mine = await api.member.ok<Array<{ id: string; name: string }>>('GET', '/api/saved-filters')
      for (const f of mine.filter((x) => x.name.includes(tag))) await api.member.call('DELETE', `/api/saved-filters/${f.id}`)
    }
  })

  test('남이 팀에 공유한 조건은 고칠 수 없고 구독·복제만 한다 — «바꿔서 쓰려면 복제하세요.»', async ({ page, api, tag }) => {
    const shared = await api.lead.ok('POST', '/api/saved-filters', {
      name: `팀장 공유 ${tag}`, shared: true,
      where: { kind: 'group', join: 'and', nodes: [{ kind: 'cond', field: 'text', op: '~', values: [tag] }] },
    })
    try {
      await openIssues(page)
      await page.getByRole('button', { name: `팀장 공유 ${tag} 관리` }).click()
      await expect(page.getByText('남이 공유한 조건')).toBeVisible()
      await expect(page.getByText('바꿔서 쓰려면 복제하세요.')).toBeVisible()
      await expect(page.getByRole('button', { name: '이름 바꾸기' })).toHaveCount(0)
      await expect(page.getByRole('button', { name: '삭제', exact: true })).toHaveCount(0)

      await page.getByRole('button', { name: '구독', exact: true }).click()
      await expect(page.getByRole('button', { name: new RegExp(`^팀장 공유 ${tag}`) }).first()).toContainText('구독 중')

      await page.getByRole('button', { name: `팀장 공유 ${tag} 관리` }).click()
      await page.getByRole('button', { name: '내 것으로 복제' }).click()
      await expect(page.getByRole('button', { name: `팀장 공유 ${tag} (복제)`, exact: true })).toBeVisible()
    } finally {
      await api.lead.call('DELETE', `/api/saved-filters/${shared.id}`)
      const mine = await api.member.ok<Array<{ id: string; name: string }>>('GET', '/api/saved-filters')
      for (const f of mine.filter((x) => x.name.includes(tag))) await api.member.call('DELETE', `/api/saved-filters/${f.id}`)
    }
  })
})

test.describe('이슈 목록 — 말로', () => {
  test('«말로» — 문장을 적어야 «조건 만들기»가 켜지고, 모델이 실패하면 문장을 바꿔 보라고 말한다 (Issues3)', async ({ page }) => {
    await openIssues(page)
    await modes(page).getByRole('button', { name: '말로' }).click()
    const ask = page.getByRole('button', { name: '조건 만들기' })
    await expect(ask).toBeDisabled()
    await page.getByRole('textbox', { name: '자연어로 조건 만들기' }).fill(`내가 맡은 버그 ${STUB.fail(500)}`)
    await ask.click()
    await expect(page.getByText('조건을 만들지 못했습니다. 문장을 바꿔 다시 시도하세요.')).toBeVisible()
  })

  /*
   * 예전 서버는 모델에게 Prisma 칸 이름으로 받아 `assigneeId = "me"` 를 지었고, 화면의 계약 파서는 그 칸을 몰라
   * «적용»이 아무 말 없이 아무것도 안 했다. 지금 서버는 계약 조건식으로 받아 같은 파서로 읽고 다시 써서 보낸다
   * (`work/query-draft.ts` · 단위 시험 `query-draft.unit.ts`). 스텁은 조건식을 채우지 못하므로 초안 응답만
   * 지금 서버가 짓는 모양으로 고정한다.
   */
  test('자연어 초안을 «적용»하면 그 조건이 칩으로 걸린다 — 서버가 지은 조건식을 화면이 읽는다 (Issues3)', async ({ page }) => {
    await fulfillJson(page, 'POST', '/api/issues/query/draft', {
      runId: 'r', q: { kind: 'group', join: 'and', nodes: [{ kind: 'cond', field: 'assignee', op: '=', values: ['나'] }] },
      text: 'assignee = 나',
      explain: [{ phrase: '내가 맡은', expr: 'assignee = 나' }],
    })
    await openIssues(page)
    await modes(page).getByRole('button', { name: '말로' }).click()
    await page.getByRole('textbox', { name: '자연어로 조건 만들기' }).fill('내가 맡은 것')
    await page.getByRole('button', { name: '조건 만들기' }).click()
    await expect(page.getByText('초안 — 사람 확정 전')).toBeVisible()
    await page.getByRole('button', { name: '적용' }).click()
    await expect(modes(page).getByRole('button', { name: '골라서' })).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByRole('button', { name: /^담당 = 나 조건 빼기$/ })).toBeVisible()
  })

  test('읽지 못하는 초안을 «적용»하면 말없이 지나가지 않고 문장을 바꿔 보라고 말한다 (Issues3)', async ({ page }) => {
    await fulfillJson(page, 'POST', '/api/issues/query/draft', { runId: 'r', text: 'assigneeId = "me"', explain: [] })
    await openIssues(page)
    await modes(page).getByRole('button', { name: '말로' }).click()
    await page.getByRole('textbox', { name: '자연어로 조건 만들기' }).fill('내가 맡은 것')
    await page.getByRole('button', { name: '조건 만들기' }).click()
    await page.getByRole('button', { name: '적용' }).click()
    await expect(page.getByText('조건을 만들지 못했습니다. 문장을 바꿔 다시 시도하세요.')).toBeVisible()
    await expect(page.getByRole('button', { name: /조건 빼기$/ })).toHaveCount(0)
  })
})

test.describe('이슈 목록 — 내보내기', () => {
  test('«내보내기»는 지금 조건의 이슈를 CSV(`issues.csv`)로 내려받게 한다', async ({ page, api, tag }) => {
    const it = await api.member.createIssue({ type: 'task', title: `내보낼 ${tag}` })
    await openIssues(page)
    await narrowTo(page, tag)
    const download = page.waitForEvent('download')
    await page.getByRole('button', { name: '내보내기', exact: true }).click()
    const file = await download
    expect(file.suggestedFilename()).toBe('issues.csv')
    const csv = readFileSync(await file.path(), 'utf8')
    expect(csv).toContain(it.key)
    expect(csv).toContain(`내보낼 ${tag}`)
  })
})

test.describe('이슈 목록 — 오류 · 저하', () => {
  test('목록을 못 받으면 서버가 준 이유와 «다시 시도» — 누르면 다시 받는다', async ({ page, api, tag }) => {
    const it = await api.member.createIssue({ type: 'task', title: `다시 받기 ${tag}` })
    await failWith(page, 'POST', '/api/issues/query', 500, '목록을 만들지 못했습니다.')
    await gotoSurface(page, 'issues')
    await expect(page.getByText('목록을 만들지 못했습니다.')).toBeVisible()

    await page.unrouteAll({ behavior: 'ignoreErrors' })
    await page.getByRole('button', { name: '다시 시도' }).click()
    await narrowTo(page, tag)
    await expect(rowOf(page, it.key)).toBeVisible()
  })

  test('연결이 끊기면 «오프라인» 안내 — «새 이슈»·«내보내기»가 잠긴다 (저하)', async ({ page }) => {
    await cutOff(page, 'POST', '/api/issues/query')
    await gotoSurface(page, 'issues')
    await expect(page.getByText('오프라인 — 마지막으로 받은 내용입니다.')).toBeVisible()
    await expect(page.getByRole('button', { name: '새 이슈', exact: true })).toBeDisabled()
    await expect(page.getByRole('button', { name: '내보내기', exact: true })).toBeDisabled()
    await modes(page).getByRole('button', { name: '말로' }).click()
    await expect(page.getByText('오프라인에서는 조건을 만들 수 없습니다.')).toBeVisible()
  })
})

test.describe('이슈 목록 — 권한', () => {
  const OTHERS: Role[] = ['lead', 'admin']
  for (const role of OTHERS) {
    test(`«${role}»도 같은 목록·같은 조작이다 (SURFACES §2 권한: 전체)`, async ({ pageAs, api, tag }) => {
      const it = await api[role].createIssue({ type: 'task', title: `${role} 목록 ${tag}` })
      const page = await pageAs(role)
      await openIssues(page)
      await narrowTo(page, tag)
      await expect(rowOf(page, it.key)).toBeVisible()
      await expect(page.getByRole('button', { name: '새 이슈', exact: true })).toBeEnabled()
      await page.getByRole('checkbox', { name: `${it.key} 선택` }).check()
      await expect(bulkBar(page).getByRole('button', { name: '삭제', exact: true })).toBeEnabled()
    })
  }
})
