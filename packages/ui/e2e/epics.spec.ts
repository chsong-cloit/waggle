import type { Page } from '@playwright/test'
import {
  test,
  expect,
  STUB,
  expectAnnounced,
  expectSurface,
  gotoSurface,
  openFromRail,
  waitForApi,
  type Role,
} from './fixtures.ts'
import {
  cutOff,
  day,
  escapeRe,
  failWith,
  findIssues,
  fulfillJson,
  patchEpic,
  recordRequests,
  rewriteJson,
  sentRequests,
  statusIn,
  topOf,
  transitionIssue,
} from './helpers/g2.ts'

/**
 * `epics` — 에픽. 기획서 `docs-v2/06-screens/epics.md`, 화면 `src/screens/epics.tsx`.
 *
 * ── 출처 → 시험 ─────────────────────────────────────────────────────────
 *  §2 도달 레일 · `g e` · 딥링크 `?epic=`       → «들어가기» 셋
 *  §5 empty · §9-1                              → 「에픽이 0개면 화면 중앙 CTA 하나」 + 보조 문구
 *  §4-1 · §7 생성 다이얼로그 · §9-2             → 「제목만으로 만들면 기간 미정 트레이에」 · 「하나 더 만들기」 · 실패 · 취소
 *  §9-3                                          → 「담당자·우선순위 칸이 없다」
 *  §4-2 기간 범위 전환                           → 「분기·반기·연」
 *  §4-3 막대 Tab·Enter · §8                      → 「막대는 버튼 — Enter 로 상세, Escape 로 닫힘」
 *  §4-6 · §9-5 날짜 입력만으로 기간              → 「날짜 두 칸으로 시간축에 올린다」 · 「이번 분기로 잡기」
 *  §7 종료일 오류                                → 「종료일이 시작일보다 앞서면 막는다」(화면 · 서버는 v2-core.e2e)
 *  §9-4 겹침 자동 배치                           → 「겹치는 두 에픽은 다른 행」
 *  §4-8 · §9-14 · §9-16 진척                     → 「숫자와 함께」 · 「하위 0건은 하위 이슈 없음」
 *  §4-9 · §9-15 진척 기준                        → 「건수/크기 전환」(응답 고정) + 「크기 미입력 N건」(진짜 서버 — 재빌드 뒤)
 *  §4-10 진척 → issues                          → 「상세의 진척을 누르면 그 에픽 거르개로 이슈 목록」
 *  §4-13 릴리스 마커                             → 「릴리스 예정일이 축에 파선 마커」(응답 고정)
 *  §4-14 이슈 드롭                               → 「이슈 링크를 막대에 놓으면 그 에픽에 들어간다」 · 「키가 없으면 못 읽었다고 말한다」
 *  §4-11 · §9-17 지연                            → 「지연 표식」
 *  §4-12 의존 · §9-18                            → 「선행 에픽 걸고 끊기」 · 순환 거절 문구 · 밀림 경고(지연 · 날짜 겹침)
 *  §4-15 인라인 편집                             → 「제목·목표 고치기(저장 안내)」 · 「Escape 는 되돌린다」 · 완료 조건 체크·삭제
 *  §4-15.5 · §5 팀 문서 0건 · §9-6               → 「근거 3칸이 필요하면 비활성 + 사유, 한 칸 채우면 켜짐」
 *  §5 AI 미연결                                  → 「AI 버튼 비활성 + 사유」
 *  §4-16 «AI로 채우기» (스텁 [[FAIL]] · [[SLOW]]) → 「호출 실패는 칸마다 사유 + 근거 없음」 · 「도는 동안 라벨과 안내」
 *  §4-17·20 · §9-7·8·9 초안 넣기/버리기          → 「넣기·버리기 · 근거 인용 · 근거 없음 · 완료 조건은 덧붙인다」 (초안 응답만 고정)
 *  §4-21 · §9-10 «전부 넣기» 잠금                → 「다 펼치기 전에는 꺼짐 · 펼치면 한 번에 넣는다」
 *  §4-22 · §7 폐기 되돌리기 토스트               → 「버렸습니다. 되돌리기」
 *  §4-18·19 근거 패널 «원문 열기»·«이 값을 만든 실행» → 「실행으로 가는 링크」 · 「문서 근거는 원문 열기」(근거 되짚기 고정)
 *  §4-23~29 · §9-11·12·13 쪼개기                 → 「후보만 나열 · 중복 자동 해제 · 고친 대로 N건 · 되돌리기」 (후보 응답만 고정)
 *                                                  + 스텁 [[FAIL]] 실패 사유 · [결함] 중복 배지 문구·키(공용 카드) · 고쳐서 겹치면 체크 해제 · 생성 완료 문구
 *  §4-31 «이 에픽의 문서»                       → 「제목이 있다」 · 「이 에픽 · 전체 공통, 누르면 문서로」(응답 고정)
 *  §5 오류 · 저하                                → 「불러오지 못했습니다 + 다시 시도」 · 「받은 뒤 끊기면 오프라인 + 편집·AI 잠금」 · 첫 로드부터 끊김
 *  §8 진입 낭독 · 대화상자 이름                  → 「에픽, N개. 기간 미정 M개」 · 「새 에픽 창은 dialog」
 *  §5 권한 없음(전원)                            → 「팀장·관리자도 같은 화면」
 *  §9-19 마우스 없이 완주                        → 「키보드만으로 만들기 → 기간 → AI → 쪼개기」
 *
 * ── 자동화하지 않은 것 ─────────────────────────────────────────────────
 *  §4-4·5 막대 끝·본체 드래그        — 대체 경로(날짜 입력)로 시험한다. 드래그 자체는 코드에 없다(보고).
 *  §4-10 · §4-19 받는 쪽              — issues 는 `?epic=`, trace 는 `?run=` 을 아직 읽지 않는다(그 표면 담당 — 보고).
 *                                        여기서는 링크가 그 주소로 가는 데까지만 본다.
 *  AI 성공 경로의 «진짜» 모델 답        — 스텁이 중첩 형식(`{"goal":{"text":…}}`)을 못 채워 늘 `llm_format`·`unparsable` 이다.
 *                                        초안·후보 응답만 고정(`rewriteJson` — 실행 id 는 진짜)하고 넣기·만들기·되돌리기는 진짜 서버로 간다.
 */

const createForm = (page: Page) =>
  page.locator('form').filter({ has: page.getByRole('heading', { name: '새 에픽', exact: true }) })
const epicDialog = (page: Page, title: string) => page.getByRole('dialog', { name: `에픽 ${title}` })
/** 기간 미정 트레이의 칩 — 이름이 제목 그대로다(시간축 막대는 진척 글자가 뒤에 붙는다). */
const trayChip = (page: Page, title: string) => page.getByRole('button', { name: title, exact: true })
/** 시간축 막대 — 눌림 상태(aria-pressed)를 갖는 단추. */
const epicBar = (page: Page, title: string) =>
  page.locator('button[aria-pressed]').filter({ hasText: new RegExp(`^${escapeRe(title)}`) })
/** 상세의 «목표»·«범위» 칸 — 라벨로 이름을 갖는다(§8). */
const labelled = (scope: ReturnType<typeof epicDialog>, label: string) => scope.getByLabel(label, { exact: true })

/**
 * 날짜 칸에 키보드로 친다 — 연 · → · 월 · → · 일, 그리고 Tab 으로 칸을 떠난다(그때 저장된다).
 * Chrome 의 날짜 칸은 연·월·일 사이를 → 로 옮기고, Tab 은 칸 안의 달력 단추를 한 번 거친 뒤에야
 * 밖으로 나간다(직접 재 봤다) — 그래서 칸을 떠날 때까지 Tab 을 누른다(최대 세 번).
 */
async function typeDate(page: Page, iso: string) {
  const [y, m, d] = iso.split('-')
  const host = await page.evaluateHandle(() => document.activeElement)
  await page.keyboard.type(y)
  await page.keyboard.press('ArrowRight')
  await page.keyboard.type(m)
  await page.keyboard.press('ArrowRight')
  await page.keyboard.type(d)
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press('Tab')
    if (await page.evaluate((el) => document.activeElement !== el, host)) break
  }
  await host.dispose()
}

/**
 * 글자를 끌어다 놓는다 — 다른 창의 이슈 링크를 막대에 놓는 것과 같은 사건(`dragover` → `drop`)을 그 요소에 쏜다.
 * Playwright 의 `dragTo` 는 페이지 안의 요소끼리만 끈다 — 바깥에서 온 링크는 이렇게 흉내 낸다.
 */
async function dropText(page: Page, target: ReturnType<Page['locator']>, text: string) {
  const dt = await page.evaluateHandle((t) => {
    const d = new DataTransfer()
    d.setData('text/plain', t)
    return d
  }, text)
  await target.dispatchEvent('dragover', { dataTransfer: dt })
  await target.dispatchEvent('drop', { dataTransfer: dt })
  await dt.dispose()
}

const DRAFT_PATH = /^\/api\/epics\/[^/]+\/draft$/
const SPLIT_PATH = /^\/api\/epics\/[^/]+\/split$/
const ELIGIBILITY_PATH = /^\/api\/epics\/[^/]+\/draft\/eligibility$/

/** 에픽 하나를 만들고 기간을 준다(시간축에 오르게). */
async function datedEpic(api: any, title: string, startsOn = day(0), endsOn = day(6)) {
  const epic = await api.createEpic({ title })
  await patchEpic(api, epic.id, { startsOn, endsOn })
  return epic
}

test.describe('에픽 — 들어가기', () => {
  test('레일 «에픽»으로 들어가면 머리에 «에픽»과 건수, 기간 범위·새 에픽이 있다 (§2 · §3)', async ({ page }) => {
    await gotoSurface(page, 'today')
    await openFromRail(page, 'epics')
    await expect(page.getByRole('heading', { level: 1, name: '에픽', exact: true })).toBeVisible()
    await expect(page.getByText(/^\d+건$/)).toBeVisible()
    await expect(page.getByRole('group', { name: '기간 범위' })).toBeVisible()
    await expect(page.getByRole('button', { name: '새 에픽', exact: true })).toBeVisible()
  })

  test('들어가면 «에픽, N개. 기간 미정 M개»를 낭독한다 (§8 화면 진입 낭독)', async ({ page }) => {
    await gotoSurface(page, 'epics')
    await expect(page.getByRole('status').filter({ hasText: /^에픽, \d+개\. 기간 미정 \d+개$/ })).toHaveCount(1)
  })

  test('«새 에픽» 창은 이름이 «새 에픽»인 대화상자다 (§8)', async ({ page }) => {
    await gotoSurface(page, 'epics')
    await page.getByRole('button', { name: '새 에픽', exact: true }).click()
    await expect(page.getByRole('dialog', { name: '새 에픽' })).toBeVisible()
  })

  test('키보드 `g` `e` 로 닿는다 (X-5)', async ({ page }) => {
    await gotoSurface(page, 'today')
    await page.keyboard.press('g')
    await page.keyboard.press('e')
    await expectSurface(page, 'epics')
  })

  test('딥링크 `#/epics?epic=` 로 들어오면 그 에픽의 상세가 이미 열려 있다', async ({ page, api, tag }) => {
    const title = `딥링크 에픽 ${tag}`
    const epic = await api.member.createEpic({ title })
    await gotoSurface(page, 'epics', { epic: epic.id })
    await expect(epicDialog(page, title)).toBeVisible()
    await expect(epicDialog(page, title).getByRole('textbox', { name: '에픽 제목' })).toHaveValue(title)
  })
})

test.describe('에픽 — 빈 상태', () => {
  test('에픽이 0개면 빈 표가 아니라 화면 가운데 큰 CTA 하나다 (§5 empty · §9-1)', async ({ page }) => {
    await fulfillJson(page, 'GET', '/api/epics', [])
    await gotoSurface(page, 'epics')

    await expect(page.getByRole('heading', { level: 1, name: '첫 에픽을 세우세요.' })).toBeVisible()
    const cta = page.getByRole('button', { name: '첫 에픽 세우기', exact: true })
    await expect(cta).toBeVisible()
    // 축·머리 단추를 그리지 않는다 — 할 일은 하나다.
    await expect(page.getByRole('group', { name: '기간 범위' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: '새 에픽', exact: true })).toHaveCount(0)

    await cta.click()
    await expect(createForm(page)).toBeVisible()
  })

  test('빈 상태 보조 문구가 기획서 §7 그대로다 — «에픽은 AI가 볼 맥락의 단위입니다.»', async ({ page }) => {
    await fulfillJson(page, 'GET', '/api/epics', [])
    await gotoSurface(page, 'epics')
    await expect(page.getByText('에픽은 AI가 볼 맥락의 단위입니다. 에픽이 없으면 AI를 켤 수 없습니다.')).toBeVisible()
  })
})

test.describe('에픽 — 만들기', () => {
  test('«새 에픽» — 제목을 채워야 «만들기»가 켜지고, Enter 로 만들면 «기간 미정» 트레이에 선다 (§4-1 · §7 · §9-2)', async ({ page, tag }) => {
    const title = `새 에픽 ${tag}`
    await gotoSurface(page, 'epics')
    await page.getByRole('button', { name: '새 에픽', exact: true }).click()

    const form = createForm(page)
    await expect(form.getByLabel('제목', { exact: true })).toBeFocused()
    await expect(form.getByRole('button', { name: '만들기', exact: true })).toBeDisabled()
    await form.getByLabel('제목', { exact: true }).fill(title)
    await expect(form.getByRole('button', { name: '만들기', exact: true })).toBeEnabled()

    const made = waitForApi(page, 'POST', '/api/epics')
    await page.keyboard.press('Enter')
    expect((await made).ok()).toBe(true)

    await expect(form).toHaveCount(0)
    await expect(trayChip(page, title)).toBeVisible()
    await expect(page.getByText(/^기간 미정 \d+$/)).toBeVisible()
  })

  test('«하나 더 만들기»를 켜면 닫지 않고 칸만 비운다 — 만든 키를 알려 주고 «취소»가 «닫기»가 된다', async ({ page, tag }) => {
    await gotoSurface(page, 'epics')
    await page.getByRole('button', { name: '새 에픽', exact: true }).click()
    const form = createForm(page)
    await form.getByRole('checkbox', { name: '하나 더 만들기' }).check()
    await form.getByLabel('제목', { exact: true }).fill(`몰아서 1 ${tag}`)
    await form.getByLabel('설명', { exact: true }).fill('한 문단')

    const made = waitForApi(page, 'POST', '/api/epics')
    await form.getByRole('button', { name: '만들기', exact: true }).click()
    const body = await (await made).json()

    await expect(form.getByText(`${body.key} 만들었습니다.`)).toBeVisible()
    await expect(form.getByLabel('제목', { exact: true })).toHaveValue('')
    await expect(form.getByLabel('설명', { exact: true })).toHaveValue('')
    await form.getByRole('button', { name: '닫기', exact: true }).click()
    await expect(form).toHaveCount(0)
    await expect(trayChip(page, `몰아서 1 ${tag}`)).toBeVisible()
  })

  test('만들기가 실패하면 닫지 않고 서버가 준 이유를 말한다', async ({ page, tag }) => {
    await gotoSurface(page, 'epics')
    await failWith(page, 'POST', '/api/epics', 422, '제목이 너무 깁니다.')
    await page.getByRole('button', { name: '새 에픽', exact: true }).click()
    const form = createForm(page)
    await form.getByLabel('제목', { exact: true }).fill(`실패 ${tag}`)
    await form.getByRole('button', { name: '만들기', exact: true }).click()
    await expect(form.getByText('제목이 너무 깁니다.')).toBeVisible()
    await expect(form.getByLabel('제목', { exact: true })).toHaveValue(`실패 ${tag}`)
  })

  test('«취소»로 닫으면 아무것도 만들지 않는다', async ({ page, api, tag }) => {
    await gotoSurface(page, 'epics')
    await page.getByRole('button', { name: '새 에픽', exact: true }).click()
    const form = createForm(page)
    await form.getByLabel('제목', { exact: true }).fill(`취소 ${tag}`)
    await form.getByRole('button', { name: '취소', exact: true }).click()
    await expect(form).toHaveCount(0)
    const all = await api.member.ok<Array<{ title: string }>>('GET', '/api/epics')
    expect(all.some((e) => e.title === `취소 ${tag}`)).toBe(false)
  })

  test('에픽에는 담당자·우선순위 칸이 없다 — 만들 때도, 상세에서도 (§9-3)', async ({ page, api, tag }) => {
    const title = `칸 없음 ${tag}`
    await api.member.createEpic({ title })
    await gotoSurface(page, 'epics')

    await page.getByRole('button', { name: '새 에픽', exact: true }).click()
    await expect(createForm(page).getByText(/담당|우선순위/)).toHaveCount(0)
    await createForm(page).getByRole('button', { name: '취소', exact: true }).click()

    await trayChip(page, title).click()
    const dlg = epicDialog(page, title)
    await expect(dlg).toBeVisible()
    await expect(dlg.getByText(/^(담당|담당자|우선순위)$/)).toHaveCount(0)
    await expect(dlg.getByRole('combobox', { name: /담당|우선순위/ })).toHaveCount(0)
  })
})

test.describe('에픽 — 시간축', () => {
  test('기간 범위 «분기·반기·연»을 누르면 그 단추가 눌림이 되고 축의 달 수가 3·6·12 로 바뀐다 (§4-2)', async ({ page, api, tag }) => {
    await datedEpic(api.member, `축 ${tag}`)
    await gotoSurface(page, 'epics')
    const group = page.getByRole('group', { name: '기간 범위' })
    const months = page.getByText(/^\d{1,2}월$/)

    await expect(group.getByRole('button', { name: '분기' })).toHaveAttribute('aria-pressed', 'true')
    await expect(months).toHaveCount(3)
    await group.getByRole('button', { name: '반기' }).click()
    await expect(group.getByRole('button', { name: '반기' })).toHaveAttribute('aria-pressed', 'true')
    await expect(group.getByRole('button', { name: '분기' })).toHaveAttribute('aria-pressed', 'false')
    await expect(months).toHaveCount(6)
    await group.getByRole('button', { name: '연' }).click()
    await expect(months).toHaveCount(12)
    await group.getByRole('button', { name: '분기' }).click()
    await expect(months).toHaveCount(3)
  })

  test('막대는 버튼이다 — 포커스를 주고 Enter 로 상세가 열리고, Escape 로 닫힌다 (§4-3 · §8)', async ({ page, api, tag }) => {
    const title = `막대 ${tag}`
    await datedEpic(api.member, title)
    await gotoSurface(page, 'epics')

    const bar = epicBar(page, title)
    await bar.focus()
    await page.keyboard.press('Enter')
    await expect(epicDialog(page, title)).toBeVisible()
    await expect(bar).toHaveAttribute('aria-pressed', 'true')

    await page.keyboard.press('Escape')
    await expect(epicDialog(page, title)).toHaveCount(0)
  })

  test('겹치는 두 에픽은 아래 행으로 자동 배치된다 (§3 · §9-4)', async ({ page, api, tag }) => {
    await datedEpic(api.member, `겹침 앞 ${tag}`, day(0), day(6))
    await datedEpic(api.member, `겹침 뒤 ${tag}`, day(2), day(8))
    await gotoSurface(page, 'epics')
    const a = epicBar(page, `겹침 앞 ${tag}`)
    const b = epicBar(page, `겹침 뒤 ${tag}`)
    await expect(a).toBeVisible()
    await expect(b).toBeVisible()
    expect(await topOf(a)).not.toBe(await topOf(b))
  })

  test('진척은 채움만이 아니라 숫자 «완료/전체 (N%)»로 적는다 (§4-8 · §8 · §9-14)', async ({ page, api, tag }) => {
    const title = `진척 ${tag}`
    const epic = await datedEpic(api.member, title)
    const done = await statusIn(api.member, 'done')
    const a = await api.member.createIssue({ type: 'task', title: `진척 하위 1 ${tag}`, epicId: epic.id })
    await api.member.createIssue({ type: 'task', title: `진척 하위 2 ${tag}`, epicId: epic.id })
    // 완료 조건이 없는 이슈라 완료 조건 대조를 지난다.
    await transitionIssue(api.member, a.key, done.id)

    await gotoSurface(page, 'epics')
    await expect(epicBar(page, title)).toContainText('1/2 (50%)')
    await epicBar(page, title).click()
    await expect(epicDialog(page, title)).toContainText('하위 이슈 2 (완료 1)')
  })

  test('하위 이슈가 0건이면 0% 로 그리지 않고 «하위 이슈 없음» (§6 · §9-16)', async ({ page, api, tag }) => {
    const title = `하위 없음 ${tag}`
    await datedEpic(api.member, title)
    await gotoSurface(page, 'epics')
    await expect(epicBar(page, title)).toContainText('하위 이슈 없음')
    await expect(epicBar(page, title)).not.toContainText('%')
  })

  test('기간이 많이 지났는데 진척이 없으면 «지연»을 글자로 단다 (§4-11 · §8 · §9-17)', async ({ page, api, tag }) => {
    const title = `지연 ${tag}`
    // 40일 중 30일 경과(75%) · 진척 0% → 경과율 - 진척률 > 25%p
    const epic = await datedEpic(api.member, title, day(-30), day(10))
    await api.member.createIssue({ type: 'task', title: `지연 하위 ${tag}`, epicId: epic.id })
    await gotoSurface(page, 'epics')
    await expect(epicBar(page, title)).toContainText('지연')
    await epicBar(page, title).click()
    await expect(epicDialog(page, title)).toContainText('· 지연')
  })

  /*
   * 크기 미입력 건수는 서버가 센다(`epic-rules.ts` epicProgress — `unsized`). E2E 스택을 다시 빌드하기 전에는
   * 서버가 이 칸을 안 줘서 떨어진다 — 아래 응답 고정 시험이 화면 쪽을 따로 지킨다.
   */
  test('진척 기준을 «크기»로 바꾸면 다시 계산하고 «크기 미입력 N건»을 적는다 (§4-9 · §9-15)', async ({ page, api, tag }) => {
    const title = `크기 기준 ${tag}`
    const epic = await datedEpic(api.member, title)
    await api.member.createIssue({ type: 'task', title: `크기 없는 하위 ${tag}`, epicId: epic.id })
    await gotoSurface(page, 'epics')
    await page.getByRole('group', { name: '진척 기준' }).getByRole('button', { name: '크기', exact: true }).click()
    await expect(epicBar(page, title).getByText('크기 미입력 1건')).toBeVisible()
  })

  test('진척 기준 «건수/크기»는 눌림이 바뀌고 막대 숫자가 그 기준으로 다시 적힌다 (§4-9 · §6)', async ({ page, api, tag }) => {
    const title = `기준 전환 ${tag}`
    const epic = await datedEpic(api.member, title)
    await api.member.createIssue({ type: 'task', title: `기준 하위 ${tag}`, epicId: epic.id })
    // 진척 숫자만 고정한다 — 2건 중 1건 완료, 크기는 3/8, 크기 미입력 1건
    await rewriteJson(page, 'GET', '/api/epics', (list) => list.map((e: any) => (e.id === epic.id
      ? { ...e, progress: { done: 1, total: 2, size: 38, sizeDone: 3, sizeTotal: 8, unsized: 1, category: 'doing' } }
      : e)))
    await gotoSurface(page, 'epics')
    const group = page.getByRole('group', { name: '진척 기준' })
    await expect(group.getByRole('button', { name: '건수', exact: true })).toHaveAttribute('aria-pressed', 'true')
    await expect(epicBar(page, title)).toContainText('1/2 (50%)')
    await expect(epicBar(page, title)).not.toContainText('크기 미입력')

    await group.getByRole('button', { name: '크기', exact: true }).click()
    await expect(group.getByRole('button', { name: '크기', exact: true })).toHaveAttribute('aria-pressed', 'true')
    await expect(epicBar(page, title)).toContainText('3/8 (38%)')
    await expect(epicBar(page, title)).toContainText('크기 미입력 1건')

    await group.getByRole('button', { name: '건수', exact: true }).click()
    await expect(epicBar(page, title)).toContainText('1/2 (50%)')
  })

  test('릴리스 예정일이 기간 안에 있으면 축에 «릴리스 이름 · 날짜» 마커가 선다 (§4-13 · §6)', async ({ page, api, tag }) => {
    const epic = await datedEpic(api.member, `릴리스 ${tag}`)
    await rewriteJson(page, 'GET', '/api/epics', (list) => list.map((e: any) => (e.id === epic.id
      ? { ...e, releaseMarkers: [{ id: `r-${tag}`, name: `v-${tag}`, date: day(3) }] }
      : e)))
    await gotoSurface(page, 'epics')
    await expect(page.getByRole('img', { name: `릴리스 v-${tag} · ${day(3)}` })).toBeVisible()
  })

  test('이슈 링크를 막대에 놓으면 그 에픽에 들어간다 — 무엇을 넣었는지 말한다 (§4-14 · §7)', async ({ page, api, tag }) => {
    const title = `드롭 ${tag}`
    const epic = await datedEpic(api.member, title)
    const issue = await api.member.createIssue({ type: 'task', title: `떠도는 이슈 ${tag}` })
    await gotoSurface(page, 'epics')
    const moved = waitForApi(page, 'PATCH', /^\/api\/issues\/[^/]+$/)
    await dropText(page, epicBar(page, title), `http://127.0.0.1/#/issue?key=${issue.key}`)
    expect((await moved).ok()).toBe(true)
    await expectAnnounced(page, `${issue.key}를 «${title}»에 넣었습니다.`)
    await expect.poll(async () => (await findIssues(api.member, `떠도는 이슈 ${tag}`))[0]?.epicId).toBe(epic.id)
  })

  test('이슈 키가 없는 것을 막대에 놓으면 «이슈 키를 읽지 못했습니다.» — 아무것도 바꾸지 않는다 (§4-14)', async ({ page, api, tag }) => {
    const title = `드롭 실패 ${tag}`
    await datedEpic(api.member, title)
    await gotoSurface(page, 'epics')
    await recordRequests(page)
    await dropText(page, epicBar(page, title), '아무 글')
    await expectAnnounced(page, '이슈 키를 읽지 못했습니다.')
    expect((await sentRequests(page)).filter((r) => r.method === 'PATCH')).toEqual([])
  })
})

test.describe('에픽 — 기간 지정', () => {
  test('드래그 없이 날짜 두 칸만으로 기간을 정하면 트레이에서 빠져 시간축에 오른다 (§4-6 · §9-5)', async ({ page, api, tag }) => {
    const title = `날짜 ${tag}`
    const epic = await api.member.createEpic({ title })
    await gotoSurface(page, 'epics')
    await trayChip(page, title).click()
    const dlg = epicDialog(page, title)
    await expect(dlg.getByText('기간을 정해야 시간축에 오릅니다.')).toBeVisible()

    // 칸을 떠날 때 저장한다 — 판(version)이 바뀐 뒤 다음 칸을 고친다.
    await dlg.getByLabel('시작', { exact: true }).fill(day(0))
    let saved = waitForApi(page, 'PATCH', `/api/epics/${epic.id}`)
    await dlg.getByLabel('종료', { exact: true }).focus()
    expect((await saved).ok()).toBe(true)
    await dlg.getByLabel('종료', { exact: true }).fill(day(5))
    saved = waitForApi(page, 'PATCH', `/api/epics/${epic.id}`)
    await dlg.getByRole('textbox', { name: '에픽 제목' }).focus()
    expect((await saved).ok()).toBe(true)
    await expectAnnounced(page, '저장했습니다')

    await dlg.getByRole('button', { name: '닫기', exact: true }).click()
    await expect(trayChip(page, title)).toHaveCount(0)
    await expect(epicBar(page, title)).toBeVisible()
  })

  test('«이번 분기로 잡기» 한 번으로 이번 분기의 첫날·끝날이 찍힌다', async ({ page, api, tag }) => {
    const title = `분기 ${tag}`
    const epic = await api.member.createEpic({ title })
    await gotoSurface(page, 'epics')
    await trayChip(page, title).click()
    const dlg = epicDialog(page, title)

    const [y, m] = day(0).split('-').map(Number)
    const q = Math.floor((m - 1) / 3)
    const pad = (n: number) => String(n).padStart(2, '0')
    const start = `${y}-${pad(q * 3 + 1)}-01`
    const end = `${y}-${pad(q * 3 + 3)}-${pad(new Date(Date.UTC(y, q * 3 + 3, 0)).getUTCDate())}`

    const saved = waitForApi(page, 'PATCH', `/api/epics/${epic.id}`)
    await dlg.getByRole('button', { name: '이번 분기로 잡기' }).click()
    expect((await saved).ok()).toBe(true)
    await expect(dlg.getByLabel('시작', { exact: true })).toHaveValue(start)
    await expect(dlg.getByLabel('종료', { exact: true })).toHaveValue(end)
    await expect(dlg.getByRole('button', { name: '이번 분기로 잡기' })).toHaveCount(0)
  })

  /* 화면이 먼저 막고(저장 요청을 안 보낸다), 서버도 같은 문장으로 422 를 준다(`v2-core.e2e.mjs` 에픽 절). */
  test('종료일을 시작일보다 앞에 두면 «종료일이 시작일보다 앞설 수 없습니다.»로 막는다 (§7)', async ({ page, api, tag }) => {
    const title = `거꾸로 ${tag}`
    const epic = await datedEpic(api.member, title, day(0), day(6))
    await gotoSurface(page, 'epics')
    await epicBar(page, title).click()
    const dlg = epicDialog(page, title)
    await dlg.getByLabel('종료', { exact: true }).fill(day(-3))
    await dlg.getByRole('textbox', { name: '에픽 제목' }).focus()
    await expect(dlg.getByText('종료일이 시작일보다 앞설 수 없습니다.')).toBeVisible()
    const saved = (await api.member.ok<Array<{ id: string; endsOn: string | null }>>('GET', '/api/epics')).find((e) => e.id === epic.id)
    expect(saved?.endsOn).toBe(day(6))
  })
})

test.describe('에픽 — 상세 편집', () => {
  test('제목을 고치고 Enter 를 치면 저장되고 «저장했습니다»로 알린다 (§4-15)', async ({ page, api, tag }) => {
    const title = `제목 ${tag}`
    const epic = await api.member.createEpic({ title })
    await gotoSurface(page, 'epics')
    await trayChip(page, title).click()
    const box = epicDialog(page, title).getByRole('textbox', { name: '에픽 제목' })

    await box.fill(`고친 제목 ${tag}`)
    const saved = waitForApi(page, 'PATCH', `/api/epics/${epic.id}`)
    await box.press('Enter')
    expect((await saved).ok()).toBe(true)
    await expectAnnounced(page, '저장했습니다')
    await expect(page.getByRole('dialog', { name: `에픽 고친 제목 ${tag}` })).toBeVisible()
  })

  test('제목 칸에서 Escape 를 치면 칸이 원래 제목으로 돌아간다', async ({ page, api, tag }) => {
    const title = `되돌림 ${tag}`
    await api.member.createEpic({ title })
    await gotoSurface(page, 'epics')
    await trayChip(page, title).click()
    const box = epicDialog(page, title).getByRole('textbox', { name: '에픽 제목' })
    await box.fill(`버릴 제목 ${tag}`)
    await box.press('Escape')
    await expect(box).toHaveValue(title)
  })

  /* Escape 는 «되돌리기»다 — 되돌린 blur 는 저장하지 않는다(예전에는 버린 글이 PATCH 로 나갔다). */
  test('제목 칸에서 Escape 로 되돌린 글은 저장되지 않는다', async ({ page, api, tag }) => {
    const title = `되돌림 저장 ${tag}`
    const epic = await api.member.createEpic({ title })
    await gotoSurface(page, 'epics')
    await trayChip(page, title).click()
    const box = epicDialog(page, title).getByRole('textbox', { name: '에픽 제목' })
    await recordRequests(page)
    await box.fill(`버릴 제목 ${tag}`)
    await box.press('Escape')
    await expect(box).toHaveValue(title)
    // 화면이 보낸 저장 요청을 센다 — 버린 글을 실은 PATCH 가 없어야 한다.
    const patches = (await sentRequests(page)).filter((r) => r.method === 'PATCH' && r.path === `/api/epics/${epic.id}`)
    expect(patches.map((r) => JSON.parse(r.body).title)).toEqual([])
  })

  test('목표는 칸을 떠나면 저장되고, 다시 열어도 남아 있다 (§4-15)', async ({ page, api, tag }) => {
    const title = `목표 ${tag}`
    const epic = await api.member.createEpic({ title })
    await gotoSurface(page, 'epics')
    await trayChip(page, title).click()
    const dlg = epicDialog(page, title)

    await labelled(dlg, '목표').fill(`검색이 빨라진다 ${tag}`)
    const saved = waitForApi(page, 'PATCH', `/api/epics/${epic.id}`)
    await labelled(dlg, '범위').focus()
    expect((await saved).ok()).toBe(true)

    await page.reload()
    await trayChip(page, title).click()
    await expect(labelled(epicDialog(page, title), '목표')).toHaveValue(`검색이 빨라진다 ${tag}`)
  })

  test('완료 조건 — 체크하면 «1 / 1», 지우면 «아직 없습니다.»', async ({ page, api, tag }) => {
    const title = `완료 조건 ${tag}`
    const epic = await api.member.createEpic({ title })
    await patchEpic(api.member, epic.id, { dod: [{ id: `d-${tag}`, text: `판정 가능한 조건 ${tag}`, checked: false }] })
    await gotoSurface(page, 'epics')
    await trayChip(page, title).click()
    const dlg = epicDialog(page, title)

    await expect(dlg.getByText('0 / 1')).toBeVisible()
    let saved = waitForApi(page, 'PATCH', `/api/epics/${epic.id}`)
    await dlg.getByRole('checkbox', { name: `판정 가능한 조건 ${tag}` }).check()
    expect((await saved).ok()).toBe(true)
    await expect(dlg.getByText('1 / 1')).toBeVisible()

    saved = waitForApi(page, 'PATCH', `/api/epics/${epic.id}`)
    await dlg.getByRole('button', { name: `«판정 가능한 조건 ${tag}» 삭제` }).click()
    expect((await saved).ok()).toBe(true)
    await expect(dlg.getByText('아직 없습니다.')).toBeVisible()
  })

  test('선행 에픽 — 고르면 목록에 서고 «끊기»로 뗀다 (§4-12)', async ({ page, api, tag }) => {
    const after = `후행 ${tag}`
    const before = `선행 ${tag}`
    const a = await api.member.createEpic({ title: after })
    await api.member.createEpic({ title: before })
    await gotoSurface(page, 'epics')
    await trayChip(page, after).click()
    const dlg = epicDialog(page, after)

    await expect(dlg.getByText('없습니다.', { exact: true })).toBeVisible()
    const linked = waitForApi(page, 'POST', `/api/epics/${a.id}/deps`)
    await dlg.getByRole('combobox', { name: '선행 에픽 추가' }).selectOption({ label: before })
    expect((await linked).ok()).toBe(true)
    const cut = dlg.getByRole('button', { name: `«${before}» 선후 관계 끊기` })
    await expect(cut).toBeVisible()
    // 이미 건 것은 다시 고를 수 없다
    await expect(dlg.getByRole('combobox', { name: '선행 에픽 추가' }).locator('option', { hasText: before })).toHaveCount(0)

    await cut.click()
    await expect(cut).toHaveCount(0)
    await expect(dlg.getByText('없습니다.', { exact: true })).toBeVisible()
  })

  /* 순환은 서버가 422 `cycle_detected` 로 거절한다 — 사정은 `detail` 에 있고 화면은 `errorText` 로 그것을 띄운다. */
  test('순환이 되는 선행 에픽을 고르면 «순환 의존»이라고 이유를 말한다 (§4-12)', async ({ page, api, tag }) => {
    const x = await api.member.createEpic({ title: `순환 X ${tag}` })
    const y = await api.member.createEpic({ title: `순환 Y ${tag}` })
    await api.member.ok('POST', `/api/epics/${x.id}/deps`, { dependsOn: y.id })
    await gotoSurface(page, 'epics')
    await trayChip(page, `순환 Y ${tag}`).click()
    const dlg = epicDialog(page, `순환 Y ${tag}`)
    const denied = waitForApi(page, 'POST', `/api/epics/${y.id}/deps`)
    await dlg.getByRole('combobox', { name: '선행 에픽 추가' }).selectOption({ label: `순환 X ${tag}` })
    expect((await denied).status()).toBe(422)
    await expect(dlg.getByText('순환 의존이 발생합니다.')).toBeVisible()
  })

  /* 기획서 §6 「선행 밀림」 — 선행이 지연 표식이거나, 후행이 시작하는 날보다 늦게 끝난다. */
  test('선행 에픽이 밀리면(지연) 후행 에픽에 «선행 에픽이 밀렸습니다.» (§7 · §9-18)', async ({ page, api, tag }) => {
    const pre = await datedEpic(api.member, `밀린 선행 ${tag}`, day(-30), day(10))
    await api.member.createIssue({ type: 'task', title: `밀린 선행 하위 ${tag}`, epicId: pre.id })
    const post = await datedEpic(api.member, `기다리는 후행 ${tag}`, day(11), day(20))
    await api.member.ok('POST', `/api/epics/${post.id}/deps`, { dependsOn: pre.id })
    await gotoSurface(page, 'epics', { epic: post.id })
    await expect(epicDialog(page, `기다리는 후행 ${tag}`).getByText('선행 에픽이 밀렸습니다.')).toBeVisible()
  })

  test('선행이 후행 시작일보다 늦게 끝나도 밀린 것이다 · 제때 끝나면 말하지 않는다 (§6 · §9-18)', async ({ page, api, tag }) => {
    await datedEpic(api.member, `늦은 선행 ${tag}`, day(0), day(12))
    const ontime = await datedEpic(api.member, `제때 선행 ${tag}`, day(0), day(3))
    const post = await datedEpic(api.member, `겹친 후행 ${tag}`, day(5), day(20))
    await api.member.ok('POST', `/api/epics/${post.id}/deps`, { dependsOn: ontime.id })
    await gotoSurface(page, 'epics', { epic: post.id })
    const dlg = epicDialog(page, `겹친 후행 ${tag}`)
    await expect(dlg.getByRole('button', { name: `«제때 선행 ${tag}» 선후 관계 끊기` })).toBeVisible()
    await expect(dlg.getByText('선행 에픽이 밀렸습니다.')).toHaveCount(0)

    await dlg.getByRole('combobox', { name: '선행 에픽 추가' }).selectOption({ label: `늦은 선행 ${tag}` })
    await expect(dlg.getByText('선행 에픽이 밀렸습니다.')).toBeVisible()
  })

  test('상세에 «이 에픽의 문서» 목록이 있다 — 팀 문서로 가는 역방향 (§4-31)', async ({ page, api, tag }) => {
    const title = `문서 목록 ${tag}`
    const epic = await api.member.createEpic({ title })
    await gotoSurface(page, 'epics', { epic: epic.id })
    await expect(epicDialog(page, title).getByText('이 에픽의 문서', { exact: true })).toBeVisible()
  })

  test('«이 에픽의 문서»는 이 에픽 것 먼저, 전체 공통은 표시를 달고 — 누르면 그 문서로 간다 (§4-31)', async ({ page, api, tag }) => {
    const title = `문서 줄 ${tag}`
    const epic = await api.member.createEpic({ title })
    await fulfillJson(page, 'GET', `/api/epics/${epic.id}/docs`, [
      { id: `d1-${tag}`, title: `배포 절차 ${tag}`, scope: 'epic', updatedAt: new Date().toISOString() },
      { id: `d2-${tag}`, title: `팀 규칙 ${tag}`, scope: 'common', updatedAt: new Date().toISOString() },
    ])
    await gotoSurface(page, 'epics', { epic: epic.id })
    const dlg = epicDialog(page, title)
    await expect(dlg.getByRole('link', { name: `배포 절차 ${tag}` })).toHaveAttribute('href', `#/knowledge?doc=d1-${tag}`)
    await expect(dlg.getByRole('listitem').filter({ hasText: `팀 규칙 ${tag}` })).toContainText('전체 공통')
    await expect(dlg.getByRole('listitem').filter({ hasText: `배포 절차 ${tag}` })).not.toContainText('전체 공통')
    await dlg.getByRole('link', { name: `배포 절차 ${tag}` }).click()
    await expect(page).toHaveURL(new RegExp(`#/knowledge\\?doc=d1-${tag}$`))
  })

  test('상세의 «하위 이슈 N (완료 M)»을 누르면 그 에픽으로 거른 이슈 목록으로 간다 (§4-10 · §2 이탈)', async ({ page, api, tag }) => {
    const title = `진척 링크 ${tag}`
    const epic = await datedEpic(api.member, title)
    await api.member.createIssue({ type: 'task', title: `링크 하위 ${tag}`, epicId: epic.id })
    await gotoSurface(page, 'epics', { epic: epic.id })
    const link = epicDialog(page, title).getByRole('link', { name: '하위 이슈 1 (완료 0)' })
    await expect(link).toHaveAttribute('href', `#/issues?epic=${epic.id}`)
    await link.click()
    await expectSurface(page, 'issues')
  })
})

test.describe('에픽 — AI 켜짐 조건', () => {
  test('근거 3칸이 필요하면(팀 문서 0건) AI 버튼이 꺼지고 사유를 말한다 — 한 칸만 채워도 켜진다 (§4-15.5 · §5 · §9-6)', async ({ page, api, tag }) => {
    const title = `문서 없음 ${tag}`
    await api.member.createEpic({ title })
    await fulfillJson(page, 'GET', ELIGIBILITY_PATH, { ok: true, needsInstruction: true })
    await gotoSurface(page, 'epics')
    await trayChip(page, title).click()
    const dlg = epicDialog(page, title)

    await expect(dlg.getByRole('button', { name: 'AI로 채우기' })).toBeDisabled()
    await expect(dlg.getByRole('button', { name: '이슈로 쪼개기' })).toBeDisabled()
    // §5 · §7 이 한 문장으로 맞춰졌다.
    await expect(dlg.getByText('이 팀에 아직 공유된 문서가 없습니다 — 무엇을 하려는지 적으세요.')).toBeVisible()
    await expect(dlg.getByText('· 문서가 없어 이 칸들이 필요합니다')).toBeVisible()

    await dlg.getByLabel('무엇을 바꾸려는가').fill(`색인을 바꿉니다 ${tag}`)
    await expect(dlg.getByRole('button', { name: 'AI로 채우기' })).toBeEnabled()
    await expect(dlg.getByRole('button', { name: '이슈로 쪼개기' })).toBeEnabled()
  })

  test('AI 가 연결되지 않았으면 두 AI 버튼이 꺼지고 «AI가 연결되지 않았습니다. 관리자에게 문의하세요.» (§5 AI 미연결)', async ({ page, api, tag }) => {
    const title = `미연결 ${tag}`
    await api.member.createEpic({ title })
    await rewriteJson(page, 'GET', '/api/me', (me) => ({ ...me, aiConnected: false }))
    await gotoSurface(page, 'epics')
    await trayChip(page, title).click()
    const dlg = epicDialog(page, title)
    await dlg.getByLabel('지금 무엇이 문제인가').fill('느립니다')
    await expect(dlg.getByRole('button', { name: 'AI로 채우기' })).toBeDisabled()
    await expect(dlg.getByRole('button', { name: '이슈로 쪼개기' })).toBeDisabled()
    await expect(dlg.getByText('AI가 연결되지 않았습니다. 관리자에게 문의하세요.')).toBeVisible()
  })
})

test.describe('에픽 — AI로 채우기', () => {
  test('AI 가 도는 동안 버튼이 «AI가 읽는 중»이 되고 기다릴 시간을 말한다 (§8 실행 진행)', async ({ page, api, tag }) => {
    const title = `도는 중 ${tag}`
    await api.member.createEpic({ title })
    await gotoSurface(page, 'epics')
    await trayChip(page, title).click()
    const dlg = epicDialog(page, title)
    await dlg.getByLabel('지금 무엇이 문제인가').fill(`느립니다 ${STUB.slow(2500)}`)
    await dlg.getByRole('button', { name: 'AI로 채우기' }).click()
    await expect(dlg.getByRole('button', { name: 'AI가 읽는 중' })).toBeDisabled()
    await expectAnnounced(page, '1~3분 걸립니다. 다른 화면으로 가도 계속 돕니다.')
    await expect(page.getByRole('dialog', { name: 'AI 초안' })).toBeVisible({ timeout: 20_000 })
  })

  test('모델 호출이 실패하면 칸마다 사유를 적고 «근거 없음»을 생략하지 않는다 — 넣을 것이 없으니 «넣기»도 없다 (§5 · §9-9)', async ({ page, api, tag }) => {
    const title = `호출 실패 ${tag}`
    await api.member.createEpic({ title })
    await gotoSurface(page, 'epics')
    await trayChip(page, title).click()
    const dlg = epicDialog(page, title)
    await dlg.getByLabel('지금 무엇이 문제인가').fill(`느립니다 ${STUB.fail(500)}`)
    await dlg.getByRole('button', { name: 'AI로 채우기' }).click()

    const draft = page.getByRole('dialog', { name: 'AI 초안' })
    await expect(draft).toBeVisible()
    await expect(draft.getByText('AI 초안 · 사람 확정 전')).toBeVisible()
    await expect(draft.getByText('AI 호출이 실패했습니다. 관리자에게 문의하세요.')).toHaveCount(3)
    await expect(draft.getByText('근거 없음', { exact: true })).toHaveCount(3)
    await expect(draft.getByRole('button', { name: '넣기' })).toHaveCount(0)
  })

  /** 초안 응답만 고정한다 — 실행 id 는 서버가 준 진짜다. «넣기»는 진짜 PATCH 로 간다. */
  async function openDraft(page: Page, api: any, tag: string, title: string) {
    const epic = await api.member.createEpic({ title })
    await patchEpic(api.member, epic.id, { dod: [{ id: `old-${tag}`, text: `있던 조건 ${tag}`, checked: false }] })
    await rewriteJson(page, 'POST', DRAFT_PATH, (real) => ({
      runId: real.runId,
      drafts: [
        {
          field: 'goal', text: `검색 대기 0.5초 ${tag}`,
          grounds: [{ id: `g-${tag}`, kind: 'user_input', refId: 'u', quote: `검색이 3초 걸립니다 ${tag}` }],
        },
        { field: 'scope', text: `색인만 바꾼다 ${tag}`, grounds: [] },
        {
          field: 'dod', text: null, items: [{ id: `new-${tag}`, text: `새 조건 ${tag}`, checked: false }],
          grounds: [{ id: `h-${tag}`, kind: 'user_input', refId: 'u', quote: '0.5초' }],
        },
      ],
    }))
    await gotoSurface(page, 'epics')
    await trayChip(page, title).click()
    const dlg = epicDialog(page, title)
    await dlg.getByLabel('지금 무엇이 문제인가').fill(`검색이 3초 걸립니다 ${tag}`)
    await dlg.getByRole('button', { name: 'AI로 채우기' }).click()
    const draft = page.getByRole('dialog', { name: 'AI 초안' })
    await expect(draft).toBeVisible()
    return { epic, dlg, draft }
  }

  /** 초안 칸 한 줄 — 칸마다 «목표 초안» 같은 묶음 이름이 있다(§8). */
  const draftRow = (draft: ReturnType<Page['getByRole']>, label: string) =>
    draft.getByRole('group', { name: `${label} 초안` })

  test('근거 칩을 누르면 문서 이름이 아니라 인용된 문장이 보인다 · 근거가 없는 칸은 «근거 없음» (§4-17 · §9-8 · §9-9)', async ({ page, api, tag }) => {
    const { draft } = await openDraft(page, api, tag, `근거 ${tag}`)
    await draft.getByRole('button', { name: '근거 · 내가 적은 내용' }).first().click()
    await expect(draft.getByText(`검색이 3초 걸립니다 ${tag}`, { exact: true })).toBeVisible()
    await expect(draftRow(draft, '범위').getByText('근거 없음')).toBeVisible()
  })

  test('칸마다 «넣기»·«버리기» — 넣은 것은 그 칸에 보이고, 완료 조건은 있던 것을 덮지 않고 덧붙인다 (§4-20 · §9-7)', async ({ page, api, tag }) => {
    const { epic, dlg, draft } = await openDraft(page, api, tag, `넣기 ${tag}`)

    let saved = waitForApi(page, 'PATCH', `/api/epics/${epic.id}`)
    await draftRow(draft, '목표').getByRole('button', { name: '넣기' }).click()
    expect((await saved).ok()).toBe(true)
    await expect(labelled(dlg, '목표')).toHaveValue(`검색 대기 0.5초 ${tag}`)

    await draftRow(draft, '범위').getByRole('button', { name: '버리기' }).click()
    await expect(draft.getByText(`색인만 바꾼다 ${tag}`)).toHaveCount(0)
    await expect(labelled(dlg, '범위')).toHaveValue('')

    saved = waitForApi(page, 'PATCH', `/api/epics/${epic.id}`)
    await draftRow(draft, '완료 조건').getByRole('button', { name: '넣기' }).click()
    expect((await saved).ok()).toBe(true)
    // 마지막 칸을 넣으면 초안 창이 닫힌다
    await expect(draft).toHaveCount(0)
    await expect(dlg.getByRole('checkbox', { name: `있던 조건 ${tag}` })).toBeVisible()
    await expect(dlg.getByRole('checkbox', { name: `새 조건 ${tag}` })).toBeVisible()
    await expect(dlg.getByText('0 / 2')).toBeVisible()
  })

  test('Escape 는 안쪽부터 닫는다 — 초안 창 먼저, 그다음 상세', async ({ page, api, tag }) => {
    const title = `안쪽부터 ${tag}`
    const { dlg, draft } = await openDraft(page, api, tag, title)
    await page.keyboard.press('Escape')
    await expect(draft).toHaveCount(0)
    await expect(dlg).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(dlg).toHaveCount(0)
  })

  test('초안 창에 «전부 넣기»가 있고, 칸을 다 펼쳐 보기 전에는 꺼져 있다 (§4-21 · §7 · §9-10)', async ({ page, api, tag }) => {
    const { draft } = await openDraft(page, api, tag, `전부 넣기 ${tag}`)
    await expect(draft.getByRole('button', { name: '전부 넣기' })).toBeDisabled()
    await expect(draft.getByText('항목을 모두 펼쳐 본 뒤에 한꺼번에 넣을 수 있습니다.')).toBeVisible()
    // 둘만 펼쳐서는 아직이다
    await draftRow(draft, '목표').getByRole('button', { name: '목표 펼치기' }).click()
    await draftRow(draft, '범위').getByRole('button', { name: '범위 펼치기' }).click()
    await expect(draft.getByRole('button', { name: '전부 넣기' })).toBeDisabled()
  })

  test('칸을 다 펼쳐 보면 «전부 넣기»가 켜지고, 한 번의 저장으로 세 칸이 다 들어간다 — 완료 조건은 덧붙인다 (§4-21 · §9-7)', async ({ page, api, tag }) => {
    const { epic, dlg, draft } = await openDraft(page, api, tag, `전부 넣음 ${tag}`)
    for (const label of ['목표', '범위', '완료 조건']) {
      const toggle = draftRow(draft, label).getByRole('button', { name: `${label} 펼치기` })
      await toggle.click()
      await expect(draftRow(draft, label).getByRole('button', { name: `${label} 접기` })).toHaveAttribute('aria-expanded', 'true')
    }
    await expect(draft.getByText('항목을 모두 펼쳐 본 뒤에 한꺼번에 넣을 수 있습니다.')).toHaveCount(0)
    await recordRequests(page)
    const saved = waitForApi(page, 'PATCH', `/api/epics/${epic.id}`)
    await draft.getByRole('button', { name: '전부 넣기' }).click()
    expect((await saved).ok()).toBe(true)
    await expect(draft).toHaveCount(0)
    expect((await sentRequests(page)).filter((r) => r.method === 'PATCH' && r.path === `/api/epics/${epic.id}`)).toHaveLength(1)
    await expect(labelled(dlg, '목표')).toHaveValue(`검색 대기 0.5초 ${tag}`)
    await expect(labelled(dlg, '범위')).toHaveValue(`색인만 바꾼다 ${tag}`)
    await expect(dlg.getByText('0 / 2')).toBeVisible()
  })

  test('«넣기»·«버리기»는 칸마다 이름이 다르다 — «목표 넣기» · «범위 버리기» (§8)', async ({ page, api, tag }) => {
    const { draft } = await openDraft(page, api, tag, `칸 이름 ${tag}`)
    await expect(draft.getByRole('button', { name: '목표 넣기', exact: true })).toHaveCount(1)
    await expect(draft.getByRole('button', { name: '범위 버리기', exact: true })).toHaveCount(1)
    await expect(draft.getByRole('button', { name: '완료 조건 넣기', exact: true })).toHaveCount(1)
  })

  test('«버리기» 뒤 10초 동안 «버렸습니다. 되돌리기»로 되살릴 수 있다 (§4-22 · §7)', async ({ page, api, tag }) => {
    const { draft } = await openDraft(page, api, tag, `버림 되돌리기 ${tag}`)
    await draftRow(draft, '범위').getByRole('button', { name: '버리기' }).click()
    const toast = page.getByRole('status').filter({ hasText: '버렸습니다.' })
    await expect(toast).toBeVisible()
    await toast.getByRole('button', { name: '되돌리기', exact: true }).click()
    await expect(toast).toHaveCount(0)
    await expect(draft.getByText(`색인만 바꾼다 ${tag}`)).toBeVisible()
  })

  /*
   * «이 값을 만든 실행» 은 `#/trace?run=` 으로 간다. trace 가 아직 `run` 을 읽지 않아(그 표면 담당 — 보고) 여기서는
   * 링크 주소까지만 본다. «내가 적은 내용»은 인용이 곧 원문이라 «원문 열기»가 없다.
   */
  test('근거를 펴면 «이 값을 만든 실행»으로 갈 수 있다 — 내가 적은 내용에는 «원문 열기»가 없다 (§4-19 · §2 이탈)', async ({ page, api, tag }) => {
    const { draft } = await openDraft(page, api, tag, `근거 패널 ${tag}`)
    await draft.getByRole('button', { name: '근거 · 내가 적은 내용' }).first().click()
    const run = draft.getByRole('link', { name: '이 값을 만든 실행' })
    await expect(run).toBeVisible()
    await expect(run).toHaveAttribute('href', /^#\/trace\?run=.+/)
    await expect(draft.getByRole('link', { name: '원문 열기' })).toHaveCount(0)
  })

  test('문서에서 온 근거를 펴면 «원문 열기»가 그 팀 문서로 간다 (§4-18 · §2 이탈)', async ({ page, api, tag }) => {
    const title = `원문 ${tag}`
    await api.member.createEpic({ title })
    await rewriteJson(page, 'POST', DRAFT_PATH, (real) => ({
      runId: real.runId,
      drafts: [{ field: 'goal', text: `문서에서 온 목표 ${tag}`, grounds: [{ id: `gd-${tag}`, kind: 'doc_section', refId: `s-${tag}#a`, quote: `배포는 화요일 ${tag}`, label: `배포 절차 §1` }] }],
    }))
    await fulfillJson(page, 'GET', `/api/grounds/gd-${tag}`, { id: `gd-${tag}`, kind: 'doc_section', refId: `s-${tag}#a`, quote: `배포는 화요일 ${tag}`, docId: `doc-${tag}`, docTitle: '배포 절차' })
    await gotoSurface(page, 'epics')
    await trayChip(page, title).click()
    const dlg = epicDialog(page, title)
    await dlg.getByLabel('지금 무엇이 문제인가').fill(`배포가 늦습니다 ${tag}`)
    await dlg.getByRole('button', { name: 'AI로 채우기' }).click()
    const draft = page.getByRole('dialog', { name: 'AI 초안' })
    await draft.getByRole('button', { name: '근거 · 배포 절차 §1' }).click()
    await expect(draft.getByText(`배포는 화요일 ${tag}`)).toBeVisible()
    await expect(draft.getByRole('link', { name: '원문 열기' })).toHaveAttribute('href', `#/knowledge?doc=doc-${tag}`)
  })
})

test.describe('에픽 — 이슈로 쪼개기', () => {
  test('모델 호출이 실패하면 «아직»이 아니라 실패했다고 말하고, 만들 것이 없다', async ({ page, api, tag }) => {
    const title = `쪼개기 실패 ${tag}`
    await api.member.createEpic({ title })
    await gotoSurface(page, 'epics')
    await trayChip(page, title).click()
    const dlg = epicDialog(page, title)
    await dlg.getByLabel('지금 무엇이 문제인가').fill(`나눠 주세요 ${STUB.fail(500)}`)
    await dlg.getByRole('button', { name: '이슈로 쪼개기' }).click()
    const split = page.getByRole('dialog', { name: '이슈 후보' })
    await expect(split.getByText('AI 호출이 실패했습니다. 잠시 뒤 다시 시도하세요.')).toBeVisible()
    await expect(split.getByText(/아직 만들어지지 않았습니다/)).toHaveCount(0)
    await expect(split.getByRole('button', { name: '선택한 0건 만들기' })).toBeDisabled()
  })

  /** 후보 응답만 고정한다(실행 id 는 진짜). 만들기·되돌리기·중복 재판정은 진짜 서버로 간다. */
  async function openSplit(page: Page, api: any, tag: string, title: string, cands: (epicId: string) => Promise<any[]>) {
    const epic = await api.member.createEpic({ title })
    const list = await cands(epic.id)
    await rewriteJson(page, 'POST', SPLIT_PATH, (real) => ({ runId: real.runId, candidates: list }))
    await gotoSurface(page, 'epics')
    await trayChip(page, title).click()
    const dlg = epicDialog(page, title)
    await dlg.getByLabel('지금 무엇이 문제인가').fill(`검색을 고칩니다 ${tag}`)
    await dlg.getByRole('button', { name: '이슈로 쪼개기' }).click()
    const split = page.getByRole('dialog', { name: '이슈 후보' })
    await expect(split).toBeVisible()
    return { epic, dlg, split }
  }

  const cand = (title: string, extra: Record<string, unknown> = {}) => ({
    title, description: `${title} 설명`, size: 3, type: 'story',
    dod: [{ id: `dod-${title}`, text: `${title} 끝`, checked: false }],
    grounds: [{ id: `g-${title}`, kind: 'user_input', refId: 'u', quote: '검색을 고칩니다' }],
    ...extra,
  })

  test('후보만 나열하고 아무것도 만들지 않는다 · 이미 있는 것과 겹치는 후보는 체크가 처음부터 풀려 있다 (§4-23·26 · §7 · §9-11 · §9-12)', async ({ page, api, tag }) => {
    let existing: any
    const { split } = await openSplit(page, api, tag, `후보 ${tag}`, async (epicId) => {
      existing = await api.member.createIssue({ type: 'task', title: `이미 있는 일 ${tag}`, epicId })
      return [cand(`새 후보 ${tag}`), cand(`이미 있는 일 ${tag}`, { duplicateOf: existing.key })]
    })
    await expect(split.getByText('AI 후보 · 사람 확정 전')).toBeVisible()
    await expect(split.getByText('후보 2건 — 아직 만들어지지 않았습니다.')).toBeVisible()
    expect(await findIssues(api.member, `새 후보 ${tag}`)).toHaveLength(0)

    await expect(split.getByRole('checkbox', { name: `새 후보 ${tag} 선택` })).toBeChecked()
    const dup = split.getByRole('checkbox', { name: `이미 있는 일 ${tag} 선택` })
    await expect(dup).not.toBeChecked()
    await expect(dup).toBeDisabled()
    await expect(split.getByRole('button', { name: '선택한 1건 만들기' })).toBeEnabled()
  })

  test('고친 제목·타입대로 고른 것만 만들어지고, 전부 그 에픽 소속이다 — 10초 «되돌리기»로 거둔다 (§4-24·27·28·29 · §9-13)', async ({ page, api, tag }) => {
    const { epic, dlg, split } = await openSplit(page, api, tag, `만들기 ${tag}`, async () => [
      cand(`후보 하나 ${tag}`), cand(`후보 둘 ${tag}`),
    ])
    await split.getByRole('textbox', { name: '후보 1 제목' }).fill(`고친 후보 ${tag}`)
    await split.getByRole('combobox', { name: '후보 1 타입' }).selectOption({ label: '버그' })
    await split.getByRole('checkbox', { name: `후보 둘 ${tag} 선택` }).uncheck()

    const made = waitForApi(page, 'POST', '/api/issues/bulk')
    await split.getByRole('button', { name: '선택한 1건 만들기' }).click()
    expect((await made).ok()).toBe(true)
    await expect(split).toHaveCount(0)
    await expect(dlg.getByRole('status')).toContainText('만들었습니다.')

    const rows = await findIssues(api.member, tag)
    const ours = rows.filter((r) => r.title === `고친 후보 ${tag}` || r.title === `후보 둘 ${tag}`)
    expect(ours).toHaveLength(1)
    expect(ours[0]).toMatchObject({ title: `고친 후보 ${tag}`, type: 'bug', epicId: epic.id })

    const undone = waitForApi(page, 'POST', '/api/issues/bulk/undo')
    await dlg.getByRole('button', { name: '되돌리기' }).click()
    expect((await undone).ok()).toBe(true)
    await expect.poll(async () => (await findIssues(api.member, `고친 후보 ${tag}`)).length).toBe(0)
  })

  test('만든 뒤 안내가 건수를 말한다 — «1건을 만들었습니다. 되돌리기» (§7)', async ({ page, api, tag }) => {
    const { dlg, split } = await openSplit(page, api, tag, `건수 ${tag}`, async () => [cand(`건수 후보 ${tag}`)])
    await split.getByRole('button', { name: '선택한 1건 만들기' }).click()
    await expect(dlg.getByRole('status')).toContainText('1건을 만들었습니다.')
  })

  /*
   * 기획서 §4-26 「"이미 있음" 배지 + 기존 이슈 링크」, §7 「중복 배지 — 이미 있음」.
   * 서버(`epic-ai.service.ts`)는 duplicateOf 에 ULID 대신 **키**를 싣고, 공용 카드(`components/split-candidate.tsx`,
   * 이슈 한 장의 하위 쪼개기와 같이 씀)가 «이미 있음» 과 그 키의 `#/issue?key=` 링크를 그린다.
   */
  test('겹치는 후보에는 «이미 있음»과 기존 이슈의 키가 링크로 붙는다 (§4-26 · §7)', async ({ page, api, tag }) => {
    let existing: any
    const { split } = await openSplit(page, api, tag, `중복 배지 ${tag}`, async (epicId) => {
      existing = await api.member.createIssue({ type: 'task', title: `겹치는 일 ${tag}`, epicId })
      return [cand(`겹치는 일 ${tag}`, { duplicateOf: existing.key })]
    })
    await expect(split.getByText('이미 있음', { exact: true })).toBeVisible()
    await expect(split.getByRole('link', { name: existing.key })).toBeVisible()
  })

  /* 제목을 고치면 화면이 중복을 다시 묻는다(`/split/dedupe` — 진짜 서버). 겹치게 되면 잠그고 체크도 푼다(§9-12). */
  test('후보 제목을 고쳐 이미 있는 것과 같아지면 그 후보의 체크가 풀린다 (§9-12)', async ({ page, api, tag }) => {
    let existing: any
    const { split } = await openSplit(page, api, tag, `고쳐서 겹침 ${tag}`, async (epicId) => {
      existing = await api.member.createIssue({ type: 'task', title: `원래 있던 일 ${tag}`, epicId })
      return [cand(`처음 후보 ${tag}`)]
    })
    const asked = waitForApi(page, 'POST', /\/api\/epics\/[^/]+\/split\/dedupe$/)
    await split.getByRole('textbox', { name: '후보 1 제목' }).fill(existing.title)
    await asked
    await expect(split.getByRole('checkbox', { name: `${existing.title} 선택` })).toBeDisabled()
    await expect(split.getByRole('checkbox', { name: `${existing.title} 선택` })).not.toBeChecked()
    await expect(split.getByRole('button', { name: '선택한 0건 만들기' })).toBeDisabled()
  })
})

test.describe('에픽 — 오류 · 저하', () => {
  test('목록을 못 받으면 «불러오지 못했습니다.»와 «다시 시도» — 누르면 다시 받는다 (§5 오류)', async ({ page, api, tag }) => {
    const title = `다시 시도 ${tag}`
    await api.member.createEpic({ title })
    await failWith(page, 'GET', '/api/epics', 500)
    await gotoSurface(page, 'epics')
    await expect(page.getByText('불러오지 못했습니다.')).toBeVisible()

    await page.unrouteAll({ behavior: 'ignoreErrors' })
    await page.getByRole('button', { name: '다시 시도' }).click()
    await expect(page.getByText('불러오지 못했습니다.')).toHaveCount(0)
    await expect(trayChip(page, title)).toBeVisible()
  })

  test('받은 뒤에 연결이 끊기면 마지막 내용 위에 «오프라인» 안내 — 편집 칸과 AI 버튼이 잠긴다 (§5 저하)', async ({ page, api, tag }) => {
    const title = `끊김 ${tag}`
    const epic = await api.member.createEpic({ title })
    await gotoSurface(page, 'epics')
    await trayChip(page, title).click()
    const dlg = epicDialog(page, title)

    // 저장은 가고, 그 뒤 다시 읽기(GET /api/epics)가 끊긴다.
    await cutOff(page, 'GET', '/api/epics')
    const saved = waitForApi(page, 'PATCH', `/api/epics/${epic.id}`)
    await dlg.getByRole('textbox', { name: '에픽 제목' }).fill(`끊김 뒤 ${tag}`)
    await dlg.getByRole('textbox', { name: '에픽 제목' }).press('Enter')
    expect((await saved).ok()).toBe(true)

    await expect(page.getByText('오프라인 — 마지막으로 받은 내용입니다.').first()).toBeVisible()
    await expect(page.getByRole('dialog', { name: /^에픽 / }).getByRole('textbox', { name: '에픽 제목' })).toBeDisabled()
    await expect(page.getByRole('button', { name: 'AI로 채우기' })).toBeDisabled()
    await expect(page.getByRole('button', { name: '이슈로 쪼개기' })).toBeDisabled()
  })

  test('첫 목록부터 서버에 닿지 못해도 «오프라인»이라고 말한다 — 골격만 남기지 않고 «다시 시도»로 받는다 (§5 저하)', async ({ page, api, tag }) => {
    const title = `첫 끊김 ${tag}`
    await api.member.createEpic({ title })
    await cutOff(page, 'GET', '/api/epics')
    await gotoSurface(page, 'epics')
    await expect(page.getByRole('alert').filter({ hasText: '오프라인 — 서버에 연결할 수 없습니다.' })).toBeVisible()
    // 받은 적이 없으니 «마지막으로 받은 내용»이라고 하지 않는다
    await expect(page.getByText('오프라인 — 마지막으로 받은 내용입니다.')).toHaveCount(0)

    await page.unrouteAll({ behavior: 'ignoreErrors' })
    await page.getByRole('button', { name: '다시 시도' }).click()
    await expect(trayChip(page, title)).toBeVisible()
  })
})

test.describe('에픽 — 권한', () => {
  const OTHERS: Role[] = ['lead', 'admin']
  for (const role of OTHERS) {
    test(`«${role}»도 같은 화면이다 — 에픽은 전원이 보고 만든다 (§5 권한 없음: 해당 없음)`, async ({ pageAs, api, tag }) => {
      const title = `${role} 에픽 ${tag}`
      await api[role].createEpic({ title })
      const page = await pageAs(role)
      await gotoSurface(page, 'epics')
      await expect(page.getByRole('button', { name: '새 에픽', exact: true })).toBeVisible()
      await trayChip(page, title).click()
      await expect(epicDialog(page, title).getByRole('button', { name: 'AI로 채우기' })).toBeVisible()
    })
  }
})

test.describe('에픽 — 권한 스킴', () => {
  /*
   * 서버는 에픽 쓰기를 스킴(`issue_create` · `issue_edit`)으로 막는다(재빌드 뒤 — `epic-permission.unit.ts` · v2-core 에픽 절).
   * 화면은 `/me` 의 `permissions` 로 단추를 감춘다 — 여기서는 `/me` 만 고쳐 화면 쪽을 본다(공유 스킴은 건드리지 않는다).
   */
  test('«이슈 만들기»·«이슈 편집»이 없으면 «새 에픽»·AI 단추·선후 고르기가 없고 칸은 읽기만 된다 (A-13.1)', async ({ page, api, tag }) => {
    const title = `권한 없음 ${tag}`
    await api.member.createEpic({ title })
    await rewriteJson(page, 'GET', '/api/me', (me) => ({ ...me, permissions: ['comment_create'] }))
    await gotoSurface(page, 'epics')
    await expect(page.getByRole('heading', { level: 1, name: '에픽', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: '새 에픽', exact: true })).toHaveCount(0)
    await trayChip(page, title).click()
    const dlg = epicDialog(page, title)
    await expect(dlg.getByRole('textbox', { name: '에픽 제목' })).toBeDisabled()
    await expect(labelled(dlg, '목표')).toBeDisabled()
    await expect(dlg.getByRole('button', { name: 'AI로 채우기' })).toHaveCount(0)
    await expect(dlg.getByRole('button', { name: '이슈로 쪼개기' })).toHaveCount(0)
    await expect(dlg.getByRole('combobox', { name: '선행 에픽 추가' })).toHaveCount(0)
  })
})

test.describe('에픽 — 키보드', () => {
  test('마우스 없이 만들기 → 기간 → AI로 채우기 → 이슈로 쪼개기까지 간다 (§9-19 · R-82)', async ({ page, tag }) => {
    const title = `키보드 ${tag}`
    await gotoSurface(page, 'epics')

    await page.getByRole('button', { name: '새 에픽', exact: true }).focus()
    await page.keyboard.press('Enter')
    await expect(createForm(page).getByLabel('제목', { exact: true })).toBeFocused()
    await page.keyboard.type(title)
    await page.keyboard.press('Enter')
    await expect(trayChip(page, title)).toBeVisible()

    await trayChip(page, title).focus()
    await page.keyboard.press('Enter')
    const dlg = epicDialog(page, title)
    await expect(dlg).toBeVisible()

    // 날짜 칸은 키보드로 친다 — 연·월·일 칸 사이도 Tab 으로 옮기고, 마지막 Tab 이 칸을 떠난다(그때 저장).
    await dlg.getByLabel('시작', { exact: true }).focus()
    let saved = waitForApi(page, 'PATCH', /^\/api\/epics\/[^/]+$/)
    await typeDate(page, day(0))
    expect((await saved).ok()).toBe(true)
    await expect(dlg.getByLabel('종료', { exact: true })).toBeFocused()
    saved = waitForApi(page, 'PATCH', /^\/api\/epics\/[^/]+$/)
    await typeDate(page, day(4))
    expect((await saved).ok()).toBe(true)
    await expect(dlg.getByLabel('시작', { exact: true })).toHaveValue(day(0))
    await expect(dlg.getByLabel('종료', { exact: true })).toHaveValue(day(4))

    await dlg.getByLabel('지금 무엇이 문제인가').focus()
    await page.keyboard.type(`느립니다 ${STUB.fail(500)}`)
    await dlg.getByRole('button', { name: 'AI로 채우기' }).focus()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('dialog', { name: 'AI 초안' })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog', { name: 'AI 초안' })).toHaveCount(0)

    await dlg.getByRole('button', { name: '이슈로 쪼개기' }).focus()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('dialog', { name: '이슈 후보' })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog', { name: '이슈 후보' })).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(dlg).toHaveCount(0)
    await expect(epicBar(page, title)).toBeVisible()
  })
})
