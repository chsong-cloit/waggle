import { WAITING_KIND_LABEL } from '@waggle/contracts'
import type { Page } from '@playwright/test'
import { expectSurface, gotoSurface, openFromRail, waitForApi } from './fixtures.ts'
import {
  test,
  expect,
  expectBothThemesRender,
  failWith,
  goOffline,
  moveToCategory,
  patchIssue,
  patchJson,
  sectionByHeading,
  localDay,
  statusName,
  testTimeZone,
} from './helpers/g1.ts'

/**
 * `today` — 홈. 기획서 `docs-v2/06-screens/today.md`, 화면 `src/screens/today.tsx`.
 *
 * 공유 계정의 홈은 남의 시험이 넣는 이슈·일정으로 늘 바뀐다. 그래서 «빈 상태»와 «내 이슈»는
 * 이 시험만의 새 계정(`account`)으로 보고, 팀 전체가 같이 보는 것(오늘 일정·진행 중 스프린트·
 * 섹션 오류·AI 미연결·오프라인)은 그 페이지의 `/api/home`·`/api/me` 응답만 바꿔 끼워 본다.
 *
 * ── 출처 → 시험 ────────────────────────────────────────────────────────
 *  §2 도달(레일 · 단축키)                  → 「레일 «홈» 으로 들어온다…」
 *  §3 레이아웃 · §9-3 섹션 순서(R-132 로 고침) → 「기본 차례는 … 이고 «나를 기다리는 것» 이 맨 위다…」 · 「순서 바꾸기 — …」
 *  §9-1 로그인하면 홈                       → entry.spec.ts 「맞는 비밀번호로 들어가면 … 홈에 닿는다」(중복하지 않음)
 *  §9-8-2 · §9-10 · §2 이탈 처리 지점        → 「알림 줄에는 승인·반려가 없고 «→» 와 줄 제목이 그 문서(처리 지점)로 데려다준다」(홈 응답만 채운다)
 *  §9-4 · §5 내 이슈 빈 상태                → 「맡은 이슈가 없으면 …」
 *  §9-5 · §5 전부 빈 상태                   → 「세 섹션이 다 비면 …」 · 「전부 빈 상태의 … «이슈 목록» 링크」
 *  §4-6 · R-77 내 이슈 행                   → 「내게 맡긴 이슈가 키·제목·상태·에픽·마감과 함께 뜨고…」
 *  §4-7 · §7 · §8 마감 지남                 → 「마감이 지난 이슈는 «마감 지남» …」
 *  §4-9 · §9-11 오늘 일정(팀 한 겹)         → 「오늘 일정 — 팀 일정이 시각·«팀» 출처와 함께…」
 *  §9-12-1 «오늘»은 보는 사람의 하루         → 「오늘 일정 — …」(요청에 시간대가 실린다) · 서버 E2E ⑰(시간대마다 하루가 다르게 잘린다)
 *  SURFACES §3.2 일정에서 이슈 만들기       → 「일정에서 «이슈로» 를 누르면…」
 *  §4-11 · R-10 스프린트 요약(«보드로» 로 고침) → 「진행 중 스프린트가 있으면 …」 · 「… «보드로» 다 — 버린 말 «판으로» 가 아니다」
 *  §5 스프린트 없음(권한 있는 사람만 링크)  → 「세 섹션이 다 비면 …」(같이 본다) · 「진행 중인 스프린트가 없으면 … «스프린트 시작»」
 *  §5 오류 · §9-12 섹션 독립                → 「한 섹션이 실패해도 나머지는 그려지고…」 · 「홈 응답이 통째로 실패해도 …」
 *  §5 · §7 저하(오프라인)                   → 「연결이 끊기면 마지막으로 받은 내용을 그대로 두고 «오프라인» 을 알린다」 · 「오프라인 안내는 …」
 *  §4-13 · §5 · §9-14 AI 미연결             → 「AI 미연결이면 배너만 뜨고…」 · 「AI 미연결 배너는 «나머지 기능은 …»」
 *  SURFACES §3.2 대시보드 위젯 구성(R-132)  → 「순서 바꾸기 — …」
 *  SURFACES §3.2 «이 팀 문서 N건» 카드(R-11) → 「팀 문서 수 카드는 …」
 *  라이트/다크                              → 「라이트·다크 둘 다에서 홈이 그려진다」
 *
 * ── 자동화하지 않은 것 ────────────────────────────────────────────────
 *  §4-1~4 · §9-2·6·8·8-1·9·13 · §7 인라인 승인·반려 — **문서 승인 절차가 없어졌다(2026-11).** 문서는 올릴 때 개인 문서 / 팀 문서를
 *    고르고, 서버는 승인 요청(`promotion`)도 결과 알림(«팀 문서가 되었습니다» · «반려되었습니다»)도 더는 만들지 않는다
 *    (`InboxService.create` 를 부르는 곳이 없다). 그 줄에 기대던 시험 — 승인 · 반려 사유 · 사유 문구 · 키보드 승인 · 처리 뒤 포커스 ·
 *    이미 처리된 요청 · 오프라인에서 단추 잠금 — 은 지웠다. 화면의 «승인» · «반려» 자리(`today.tsx` 의 `inlineApprovable`)는
 *    남아 있지만 그 줄을 세울 길이 없다. 줄이 그려지는 모양만 홈 응답을 채워 본다(「알림 줄에는 …」).
 *  §4-5 · §9-7 되묻기 고지 — 서버에 `question` 항목을 만드는 코드가 없다(`home.service.ts` getWaiting 주석).
 *  §4-10 일정의 스프린트 이벤트(계획·회고) → 보드·흐름 — 홈의 일정은 `calendarEvent` 만 싣는다(서버가 스프린트 일정을 안 준다).
 *  §4-12 상단 대기 건수 배지 → 홈 — 상단(셸)의 일이라 이 표면 시험에서 다루지 않는다.
 *  §5 로딩 골격 «기다리는 것부터» — 섹션이 한 응답으로 함께 오므로 순서를 관찰할 수 없다.
 *  §8 화면 진입 낭독(«오늘 — 나를 기다리는 것 3건…») · 섹션 건수 낭독 — 낭독 문구를 내는 요소가 없다(접근성 보고).
 *  §8 딥링크 «이동 후 대상 지점에 포커스» — 대상 화면(팀 문서·이슈) 쪽의 일이다.
 */

const homeHeading = (page: Page) => page.getByRole('heading', { level: 1, name: '홈', exact: true })

/**
 * 화면이 그리는 오늘 날짜·일정 시각 — **브라우저에서** 같은 식으로 만든다.
 * Node 의 ICU 는 `ko-KR` 시각을 «PM 06:01» 로 내서(브라우저는 «오후 06:01») 시험 쪽에서 지으면 어긋난다.
 */
const todayKo = (page: Page) =>
  page.evaluate(() => new Date().toLocaleDateString('ko-KR', { year: 'numeric', month: 'long', day: 'numeric' }))
const timeKo = (page: Page, iso: string) =>
  page.evaluate((at) => new Date(at).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' }), iso)

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * «나를 기다리는 것»의 한 줄. 줄 자체에는 역할·이름이 없어(보고함) 그 줄의 링크(제목)에서 부모로 올라간다.
 * 링크 이름은 제목 + 고지 한 줄이다.
 */
function waitingRow(page: Page, title: string) {
  return sectionByHeading(page, '나를 기다리는 것')
    .getByRole('link', { name: new RegExp(escapeRe(title)) })
    .locator('xpath=..')
}

/** 주 열의 섹션 제목 차례(h2). «이번 스프린트»는 옆 칸(aside)이라 뺀다. */
async function columnOrder(page: Page): Promise<string[]> {
  const names = await page.getByRole('heading', { level: 2 }).allTextContents()
  return names.filter((n) => ['나를 기다리는 것', '내 이슈', '오늘 일정'].includes(n))
}

test.describe('홈 — 들어오기와 골격', () => {
  test('레일 «홈» 으로 들어온다 — 다른 표면에서 눌러도, `g h` 로도 (§2 도달 · R-82)', async ({ page }) => {
    await gotoSurface(page, 'issues')
    await openFromRail(page, 'today')
    await expect(homeHeading(page)).toBeVisible()
    await expect(page.getByText(await todayKo(page), { exact: true })).toBeVisible()

    await gotoSurface(page, 'issues')
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    await page.keyboard.press('g')
    await page.keyboard.press('h')
    await expectSurface(page, 'today')
    await expect(homeHeading(page)).toBeVisible()
  })

  /* 기획서 §3·§9-3 은 R-132 에 맞춰 «나를 기다리는 것만 맨 위 고정 · 나머지는 사람이 바꿈» 으로 고쳤다 — 새 계정의 기본 차례를 본다. */
  test('기본 차례는 «나를 기다리는 것 → 내 이슈 → 오늘 일정» 이고 «나를 기다리는 것» 이 맨 위다 — «이번 스프린트» 는 옆 칸에 따로 선다 (§3 · §9-3)', async ({ account, pageAs }) => {
    const me = await account('member')
    const page = await pageAs(me.session)
    await gotoSurface(page, 'today')
    await expect(homeHeading(page)).toBeVisible()

    await expect.poll(() => columnOrder(page)).toEqual(['나를 기다리는 것', '내 이슈', '오늘 일정'])
    await expect(page.getByRole('complementary').getByRole('heading', { level: 2, name: '이번 스프린트', exact: true })).toBeVisible()
  })
})

test.describe('홈 — 빈 상태', () => {
  test('맡은 이슈가 없으면 «지금 맡은 이슈가 없습니다.» 와 «이슈 목록» 으로 간다 (§5 · §9-4)', async ({ account, pageAs }) => {
    const me = await account('member')
    const page = await pageAs(me.session)
    await gotoSurface(page, 'today')

    const mine = sectionByHeading(page, '내 이슈')
    await expect(mine).toContainText('지금 맡은 이슈가 없습니다.')
    await mine.getByRole('link', { name: '이슈 목록', exact: true }).click()
    await expectSurface(page, 'issues')
  })

  test('세 섹션이 다 비면 «오늘 처리할 것이 없습니다.» — 일정·스프린트도 제 빈 문구를 말한다 (§5 · §9-5)', async ({ account, pageAs }) => {
    const me = await account('member')
    const page = await pageAs(me.session)
    // 오늘 일정·진행 중 스프린트는 팀 전체가 같이 본다 — 이 페이지의 응답만 비운다.
    await patchJson(page, '/api/home', (b) => ({ ...b, waiting: [], myIssues: [], schedule: [], sprint: null }))
    await gotoSurface(page, 'today')

    // 문장 뒤에 «이슈 목록» 링크가 붙는다(아래 시험) — 앞머리로 찾는다.
    await expect(page.getByText(/^오늘 처리할 것이 없습니다\./)).toBeVisible()
    await expect(sectionByHeading(page, '내 이슈')).toContainText('지금 맡은 이슈가 없습니다.')
    await expect(sectionByHeading(page, '오늘 일정')).toContainText('오늘 일정이 없습니다.')
    await expect(sectionByHeading(page, '이번 스프린트')).toContainText('진행 중인 스프린트가 없습니다.')
  })

  /* 기획서 §5 empty: 「"오늘 처리할 것이 없습니다." + «이슈 목록» 링크」. */
  test('전부 빈 상태의 «오늘 처리할 것이 없습니다.» 에 «이슈 목록» 링크가 붙고, 누르면 이슈 목록으로 간다 (§5 empty)', async ({ account, pageAs }) => {
    const me = await account('member')
    const page = await pageAs(me.session)
    await patchJson(page, '/api/home', (b) => ({ ...b, waiting: [], myIssues: [], schedule: [], sprint: null }))
    await gotoSurface(page, 'today')

    const allEmpty = page.getByText(/^오늘 처리할 것이 없습니다\./)
    await expect(allEmpty).toBeVisible()
    await allEmpty.getByRole('link', { name: '이슈 목록', exact: true }).click()
    await expectSurface(page, 'issues')
  })

  /*
   * 기획서 §5: 「"진행 중인 스프린트가 없습니다." + «스프린트 시작» 링크」 — 스프린트를 시작할 수 있는 사람
   * (권한 스킴 `sprint_manage`, 기본 팀장·관리자)에게만 건넨다. 권한 밖 컨트롤은 부재(A-13.1) — 기획서 §5 에 적었다.
   */
  test('진행 중인 스프린트가 없으면 팀장에게는 «스프린트 시작» 링크가 붙어 백로그로 가고, 팀원에게는 문장만 선다 (§5 스프린트 없음 · A-13.1)', async ({ account, pageAs }) => {
    const lead = await account('lead')
    expect(lead.session.role).toBe('lead')
    const page = await pageAs(lead.session)
    await patchJson(page, '/api/home', (b) => ({ ...b, sprint: null }))
    await gotoSurface(page, 'today')
    const sprint = sectionByHeading(page, '이번 스프린트')
    await expect(sprint).toContainText('진행 중인 스프린트가 없습니다.')
    await sprint.getByRole('link', { name: '스프린트 시작', exact: true }).click()
    await expectSurface(page, 'backlog')

    const member = await account('member')
    const mine = await pageAs(member.session)
    await patchJson(mine, '/api/home', (b) => ({ ...b, sprint: null }))
    await gotoSurface(mine, 'today')
    const theirs = sectionByHeading(mine, '이번 스프린트')
    await expect(theirs).toContainText('진행 중인 스프린트가 없습니다.')
    await expect(theirs.getByRole('link', { name: '스프린트 시작', exact: true })).toHaveCount(0)
  })
})

test.describe('홈 — 내 이슈', () => {
  test('내게 맡긴 이슈가 키·제목·상태·에픽·마감과 함께 뜨고, 제목을 누르면 그 이슈로 간다 (§4-6 · R-77)', async ({ account, pageAs, api, tag }) => {
    const me = await account('member')
    const epic = await api.lead.createEpic({ title: `홈 에픽 ${tag}` })
    const issue = await api.lead.createIssue({ type: 'story', title: `홈 내 이슈 ${tag}`, epicId: epic.id, assigneeId: me.id })
    const due = localDay(30)
    await patchIssue(api.lead, issue.id, { dueOn: due })
    const todo = await statusName(api.lead, 'todo')

    const page = await pageAs(me.session)
    await gotoSurface(page, 'today')
    const row = sectionByHeading(page, '내 이슈').getByRole('row', { name: new RegExp(escapeRe(issue.title)) })
    await expect(row).toContainText(issue.key)
    await expect(row).toContainText(todo)
    await expect(row).toContainText(epic.title)
    await expect(row).toContainText(due)
    await expect(row).not.toContainText('마감 지남')
    await expect(sectionByHeading(page, '내 이슈').getByText('지금 맡은 이슈가 없습니다.')).toHaveCount(0)

    await row.getByRole('link', { name: issue.title, exact: true }).click()
    await expectSurface(page, 'issue')
    await expect(page).toHaveURL(new RegExp(`key=${issue.key}$`))
    await expect(page.getByLabel('제목', { exact: true })).toHaveValue(issue.title)
  })

  test('마감이 지난 이슈는 «마감 지남» 을 아이콘과 글자로 표시한다 (§4-7 · §7 · §8)', async ({ account, pageAs, api, tag }) => {
    const me = await account('member')
    const late = await api.lead.createIssue({ type: 'task', title: `홈 늦은 이슈 ${tag}`, assigneeId: me.id })
    await patchIssue(api.lead, late.id, { dueOn: localDay(-3) })

    const page = await pageAs(me.session)
    await gotoSurface(page, 'today')
    const row = sectionByHeading(page, '내 이슈').getByRole('row', { name: new RegExp(escapeRe(late.title)) })
    await expect(row).toContainText('마감 지남')
    // 색만이 아니다 — 아이콘(svg)과 글자가 함께 있다.
    await expect(row.getByText('마감 지남').locator('svg')).toHaveCount(1)
  })
})

test.describe('홈 — 스탠드업', () => {
  test('스탠드업 초안 — 진행 중인 내 이슈가 «오늘 할 일» 에, 기한을 넘긴 내 이슈가 «막힌 것» 에 서고, 비어 있는 묶음은 «없음» 이라고 말한다. «글로 고치기» 로 펴서 고친다 — 스탠드업을 받는 채팅방이 없으면 보내는 단추가 없다 (today §10 · R-147)', async ({ account, pageAs, api, tag }) => {
    const me = await account('member')
    const doing = await api.lead.createIssue({ type: 'task', title: `스탠드업 진행 ${tag}`, assigneeId: me.id })
    await moveToCategory(api.lead, doing.id, 'doing')
    const late = await api.lead.createIssue({ type: 'task', title: `스탠드업 늦은 ${tag}`, assigneeId: me.id })
    await patchIssue(api.lead, late.id, { dueOn: localDay(-3) })
    const doingName = await statusName(api.lead, 'doing')

    const page = await pageAs(me.session)
    await gotoSurface(page, 'today')
    const card = sectionByHeading(page, '스탠드업')
    await expect(card.getByText('기록에서 뽑은 초안입니다. 나만 봅니다. 고쳐서 쓰세요.', { exact: true })).toBeVisible()

    // 새 계정이라 어제 한 일이 없다 — 빠뜨린 것이 아니라 없는 것이라고 말한다
    await expect(card.getByText(/^(어제|지난 .요일부터) 한 일$/)).toBeVisible()
    await expect(card.getByText('없음', { exact: true })).toHaveCount(1)

    const today = card.getByRole('list', { name: '오늘 할 일' })
    const row = today.getByRole('listitem').filter({ hasText: doing.key })
    await expect(row).toContainText(doing.title)
    await expect(row).toContainText(doingName)
    await expect(row.getByRole('link')).toHaveAttribute('href', `#/issue?key=${doing.key}`)

    const blocked = card.getByRole('list', { name: '막힌 것' })
    await expect(blocked.getByRole('listitem').filter({ hasText: late.key })).toContainText('기한이 3일 지났습니다')

    // 글로 고치기 — 같은 내용이 글로 펴진다. 고칠 수 있다
    const toggle = card.getByRole('button', { name: '글로 고치기', exact: true })
    await expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await toggle.click()
    const box = card.getByRole('textbox', { name: '보낼 글' })
    await expect(box).toHaveValue(new RegExp(`- ${doing.key} ${escapeRe(doing.title)} \\(${escapeRe(doingName)}\\)`))
    await expect(box).toHaveValue(/막힌 것\n- .+ \(기한이 3일 지났습니다\)/)
    // 글 끝에 덧붙인다 — 커서를 끝으로 옮기고 친다
    await box.focus()
    await box.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(el.value.length, el.value.length))
    await page.keyboard.type('\n- 배포 권한을 기다리는 중')
    await expect(box).toHaveValue(/배포 권한을 기다리는 중$/)
    await expect(card.getByRole('button', { name: '복사', exact: true })).toBeVisible()
    // 스탠드업을 받는 채팅방이 없다 — 보내는 단추를 세워 두지 않는다
    await expect(card.getByRole('button', { name: /에 보내기$/ })).toHaveCount(0)

    await card.getByRole('button', { name: '글 닫기', exact: true }).click()
    await expect(box).toHaveCount(0)
  })

  test('스탠드업을 못 불러와도 홈의 다른 묶음은 그대로 선다 — «다시 시도» 로 다시 받는다 (today §10 · §5 오류)', async ({ account, pageAs }) => {
    const me = await account('member')
    const page = await pageAs(me.session)
    let fail = true
    await page.route('**/api/me/standup*', async (route) => {
      if (fail) await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ code: 'unknown', message: '서버에서 처리하지 못했습니다.' }) })
      else await route.fallback()
    })
    await gotoSurface(page, 'today')
    const card = sectionByHeading(page, '스탠드업')
    await expect(card.getByText('불러오지 못했습니다.')).toBeVisible()
    await expect(sectionByHeading(page, '내 이슈')).toBeVisible()
    fail = false
    await card.getByRole('button', { name: '다시 시도', exact: true }).click()
    await expect(card.getByText('기록에서 뽑은 초안입니다. 나만 봅니다. 고쳐서 쓰세요.', { exact: true })).toBeVisible()
  })
})

test.describe('홈 — 나를 기다리는 것', () => {
  /*
   * 문서 승인 절차가 없어져 서버는 «나를 기다리는 것» 에 줄을 넣지 않는다(머리 주석 「자동화하지 않은 것」).
   * 줄이 어떻게 그려지는지만 본다 — 이 페이지의 홈 응답에 알림 한 줄을 채운다. 가리키는 문서는 실제 팀 문서다.
   */
  test('알림 줄에는 승인·반려가 없고 «→» 와 줄 제목이 그 문서(처리 지점)로 데려다준다 (§9-8-2 · §9-10 · §2 이탈)', async ({ account, pageAs, tag }) => {
    const me = await account('member')
    // 「전체 공통」 팀 문서는 남의 AI 맥락에 실린다 — 개인 문서로 둔다(작성자 본인이 연다).
    const doc = await me.api.createDoc({ title: `홈 알림 ${tag}`, content: `# 알림 ${tag}\n\n본문` })
    const title = `'${doc.title}'를 확인하세요`
    const notice = `홈 시험이 채운 알림입니다 ${tag}`

    const page = await pageAs(me.session)
    await patchJson(page, '/api/home', (b) => ({
      ...b,
      waiting: [{
        id: `g1-${tag}`, kind: 'change', title, notice, deepLink: `#/knowledge?doc=${doc.id}`,
        inlineApprovable: false, createdAt: new Date().toISOString(),
      }],
    }))
    await gotoSurface(page, 'today')
    const row = waitingRow(page, title)
    await expect(row).toContainText(WAITING_KIND_LABEL.change)
    await expect(row).toContainText(notice)
    // 그 자리에서 처리할 것이 아니다 — 단추 없이 «→» 만.
    await expect(row.getByRole('button', { name: '승인', exact: true })).toHaveCount(0)
    await expect(row.getByRole('button', { name: '반려', exact: true })).toHaveCount(0)
    await expect(row.getByRole('link', { name: '처리 지점으로 이동', exact: true })).toHaveAttribute('href', `#/knowledge?doc=${doc.id}`)

    // 줄 제목을 눌러도 목록이 아니라 그 문서로 간다.
    await row.getByRole('link', { name: new RegExp(escapeRe(title)) }).click()
    await expect(page).toHaveURL(new RegExp(`#/knowledge\\?doc=${doc.id}$`))
    await expect(page.getByRole('button', { name: doc.title, exact: true })).toBeVisible()
  })
})

test.describe('홈 — 오늘 일정과 스프린트', () => {
  test('오늘 일정 — 팀 일정이 시각·«팀» 출처와 함께 뜨고, 누르면 캘린더로 간다 — 하루는 보는 사람의 시간대로 자른다 (§4-9 · §9-11 · §9-12-1)', async ({ account, pageAs, api, cleanup, tag }) => {
    // 서버는 «지금부터 (보는 사람의) 오늘 끝까지»를 오늘 일정으로 준다(`home.service.ts` getSchedule) — 1분 뒤로 잡는다.
    const startsAt = new Date(Date.now() + 60_000).toISOString()
    // 1분 뒤가 시험 시간대로 이미 내일이면 «오늘 일정»에 없는 것이 맞다 — 자정 직전 1분은 건너뛴다.
    test.skip(localDay(0, new Date(startsAt)) !== localDay(0), '시험 시간대 자정 직전이라 1분 뒤 일정이 내일이 된다')
    const ev = await api.member.ok('POST', '/api/calendar/events', { title: `홈 일정 ${tag}`, startsAt })
    cleanup(() => api.member.call('DELETE', `/api/calendar/events/${ev.id}`))
    const me = await account('member')

    const page = await pageAs(me.session)
    const asked = waitForApi(page, 'GET', '/api/home')
    await gotoSurface(page, 'today')
    // 화면은 브라우저 시간대를 실어 보낸다 — 서버가 UTC 자정으로 자르면 한국 0~9시에 오늘 오후가 빠졌다.
    expect(new URL((await asked).url()).searchParams.get('tz')).toBe(testTimeZone())
    const row = sectionByHeading(page, '오늘 일정').getByRole('row', { name: new RegExp(escapeRe(ev.title)) })
    await expect(row).toContainText(await timeKo(page, startsAt))
    // 팀 일정 한 겹 — 출처는 «팀» 뿐이다(회사 일정 없음).
    await expect(row.getByText('팀', { exact: true })).toBeVisible()

    await row.getByRole('link', { name: ev.title, exact: true }).click()
    await expectSurface(page, 'calendar')
  })

  test('일정에서 «이슈로» 를 누르면 그 일정 제목으로 이슈가 생기고 그 이슈로 간다 (SURFACES §3.2 일정에서 이슈 만들기)', async ({ account, pageAs, api, cleanup, tag }) => {
    const startsAt = new Date(Date.now() + 60_000).toISOString()
    test.skip(localDay(0, new Date(startsAt)) !== localDay(0), '시험 시간대 자정 직전이라 1분 뒤 일정이 내일이 된다')
    const ev = await api.member.ok('POST', '/api/calendar/events', { title: `홈 회의 ${tag}`, startsAt })
    cleanup(() => api.member.call('DELETE', `/api/calendar/events/${ev.id}`))
    const me = await account('member')

    const page = await pageAs(me.session)
    await gotoSurface(page, 'today')
    const row = sectionByHeading(page, '오늘 일정').getByRole('row', { name: new RegExp(escapeRe(ev.title)) })
    const made = waitForApi(page, 'POST', '/api/issues')
    await row.getByRole('button', { name: '이슈로', exact: true }).click()
    const res = await made
    expect(res.ok()).toBe(true)
    const issue = await res.json()
    cleanup(() => api.lead.call('POST', `/api/issues/${issue.id}/archive`))

    await expectSurface(page, 'issue')
    await expect(page).toHaveURL(new RegExp(`key=${issue.key}$`))
    await expect(page.getByLabel('제목', { exact: true })).toHaveValue(ev.title)
  })

  test('진행 중 스프린트가 있으면 이름·남은 날·담긴 크기를 보이고 «보드로» 판에 간다 (§4-11 · R-10)', async ({ account, pageAs, tag }) => {
    const me = await account('member')
    const page = await pageAs(me.session)
    // 스프린트를 실제로 시작하면 모든 시험의 보드가 바뀐다 — 이 페이지의 응답만 채운다.
    await patchJson(page, '/api/home', (b) => ({
      ...b,
      sprint: { id: `g1-${tag}`, name: `스프린트 ${tag}`, endsOn: localDay(4), daysLeft: 4, sizeCommitted: 13, sizeDone: 5 },
    }))
    await gotoSurface(page, 'today')

    const sprint = sectionByHeading(page, '이번 스프린트')
    await expect(sprint).toContainText(`스프린트 ${tag}, 남은 4일`)
    await expect(sprint).toContainText('담긴 크기 13, 완료 5')
    await sprint.getByRole('link', { name: '보드로', exact: true }).click()
    await expectSurface(page, 'board')
  })

  /*
   * 기획서 §3·§4-11 은 «판으로» 였는데 그 말은 용어표에서 버린 말이다(`scripts/check-terms.mjs` RETIRED — 화면 이름은 «보드»).
   * 기획서를 «보드로» 로 고쳤다. 버린 말이 다시 화면에 나타나지 않는지 본다.
   */
  test('스프린트 요약 카드의 이동 링크는 «보드로» 다 — 버린 말 «판으로» 가 아니다 (§4-11 · 용어표)', async ({ account, pageAs, tag }) => {
    const me = await account('member')
    const page = await pageAs(me.session)
    await patchJson(page, '/api/home', (b) => ({
      ...b,
      sprint: { id: `g1-${tag}`, name: `스프린트 ${tag}`, endsOn: localDay(4), daysLeft: 4, sizeCommitted: 3, sizeDone: 1 },
    }))
    await gotoSurface(page, 'today')
    const sprint = sectionByHeading(page, '이번 스프린트')
    await expect(sprint.getByRole('link', { name: '보드로', exact: true })).toBeVisible()
    await expect(sprint.getByRole('link', { name: '판으로', exact: true })).toHaveCount(0)
  })

  test('팀 문서 수 카드는 «팀 문서 N건» 이고 «팀 문서» 로 데려간다 — 내 AI 에 이미 실린 것 (SURFACES §3.2 · R-11)', async ({ account, pageAs }) => {
    const me = await account('member')
    const page = await pageAs(me.session)
    await patchJson(page, '/api/home', (b) => ({ ...b, teamDocs: { count: 7 } }))
    await gotoSurface(page, 'today')

    const card = page.getByRole('link', { name: /^팀 문서 7건/ })
    await expect(card).toContainText('내 AI 세션에 이미 실려 있습니다.')
    // 승인 절차가 없어졌다 — 「승인된 팀 문서」 라고 하지 않는다.
    await expect(page.getByRole('link', { name: /^승인된 팀 문서/ })).toHaveCount(0)
    await card.click()
    await expectSurface(page, 'knowledge')
  })
})

test.describe('홈 — 오류 · 저하 · AI 미연결', () => {
  test('한 섹션이 실패해도 나머지는 그려지고, 실패한 섹션만 «불러오지 못했습니다. 다시 시도» (§5 오류 · §9-12)', async ({ account, pageAs }) => {
    const me = await account('member')
    const page = await pageAs(me.session)
    await patchJson(page, '/api/home', (b) => ({
      ...b,
      myIssues: null,
      errors: [{ section: 'myIssues', code: 'unreachable', message: '내 이슈를 불러오지 못했습니다.' }],
    }))
    await gotoSurface(page, 'today')

    const mine = sectionByHeading(page, '내 이슈')
    await expect(mine).toContainText('불러오지 못했습니다.')
    await expect(mine.getByRole('button', { name: '다시 시도', exact: true })).toBeVisible()
    // 나머지는 제 모양이다.
    await expect(sectionByHeading(page, '나를 기다리는 것')).not.toContainText('불러오지 못했습니다.')
    await expect(sectionByHeading(page, '오늘 일정')).not.toContainText('불러오지 못했습니다.')
    await expect(sectionByHeading(page, '이번 스프린트')).not.toContainText('불러오지 못했습니다.')

    // 다시 시도하면 그 섹션이 살아난다.
    await page.unrouteAll({ behavior: 'ignoreErrors' })
    await mine.getByRole('button', { name: '다시 시도', exact: true }).click()
    await expect(mine).toContainText('지금 맡은 이슈가 없습니다.')
  })

  /*
   * 예전에는 새 승인 요청이 들어와 화면이 다시 받으려다 끊기는 길로 봤다. 승인 요청이 없어져, 실패한 섹션의
   * «다시 시도» 로 같은 다시 받기(`today.tsx` load)를 밟는다 — 이미 받은 «내 이슈» 줄이 지워지지 않아야 한다.
   */
  test('연결이 끊기면 마지막으로 받은 내용을 그대로 두고 «오프라인» 을 알린다 (§5 저하)', async ({ account, pageAs, api, tag }) => {
    const me = await account('member')
    const issue = await api.lead.createIssue({ type: 'task', title: `홈 오프라인 ${tag}`, assigneeId: me.id })

    const page = await pageAs(me.session)
    await patchJson(page, '/api/home', (b) => ({
      ...b,
      schedule: null,
      errors: [{ section: 'schedule', code: 'unreachable', message: '오늘 일정을 불러오지 못했습니다.' }],
    }))
    await gotoSurface(page, 'today')
    const row = sectionByHeading(page, '내 이슈').getByRole('row', { name: new RegExp(escapeRe(issue.title)) })
    await expect(row).toBeVisible()
    const schedule = sectionByHeading(page, '오늘 일정')
    await expect(schedule).toContainText('불러오지 못했습니다.')

    // 이제부터 홈을 못 받는다 — 다시 받으려다 끊긴다(나중에 건 길이 먼저 잡는다).
    await goOffline(page, '/api/home')
    await schedule.getByRole('button', { name: '다시 시도', exact: true }).click()

    await expect(page.getByText(/^오프라인입니다. 마지막으로 받은 내용입니다\./)).toBeVisible()
    await expect(row).toBeVisible()
  })

  /* 기획서 §5·§7 오프라인 「… 마지막으로 받은 내용입니다. 연결되면 처리할 수 있습니다.」 — 홈만 덧붙인다(공용 띠의 `then`). */
  test('오프라인 안내는 «… 연결되면 처리할 수 있습니다.» 까지 말한다 (§5 · §7)', async ({ account, pageAs }) => {
    const me = await account('member')
    const page = await pageAs(me.session)
    await goOffline(page, '/api/home')
    await gotoSurface(page, 'today')
    await expect(page.getByText('오프라인입니다. 마지막으로 받은 내용입니다. 연결되면 처리할 수 있습니다.', { exact: true })).toBeVisible()
  })

  test('AI 미연결이면 배너만 뜨고 재연결 단추가 없다 — 나머지는 그대로 동작한다 (§4-13 · §5 · §9-14)', async ({ account, pageAs }) => {
    const me = await account('member')
    const page = await pageAs(me.session)
    await patchJson(page, '/api/me', (b) => ({ ...b, aiConnected: false }))
    await gotoSurface(page, 'today')

    await expect(page.getByText(/^AI가 연결되지 않았습니다\. 관리자에게 문의하세요\./)).toBeVisible()
    await expect(page.getByRole('button', { name: /연결/ })).toHaveCount(0)
    await expect(sectionByHeading(page, '내 이슈')).toContainText('지금 맡은 이슈가 없습니다.')
  })

  /* 기획서 §5 AI 미연결 「… 관리자에게 문의하세요. 나머지 기능은 정상 동작합니다.」 */
  test('AI 미연결 배너는 «나머지 기능은 정상 동작합니다.» 까지 말한다 (§5)', async ({ account, pageAs }) => {
    const me = await account('member')
    const page = await pageAs(me.session)
    await patchJson(page, '/api/me', (b) => ({ ...b, aiConnected: false }))
    await gotoSurface(page, 'today')
    await expect(page.getByText('AI가 연결되지 않았습니다. 관리자에게 문의하세요. 나머지 기능은 정상 동작합니다.', { exact: true })).toBeVisible()
  })

  /*
   * 기획서 §5 오류 「섹션별 인라인 재시도 — "불러오지 못했습니다. 다시 시도"」 · §9-12. 홈 응답이 통째로 실패해도(500)
   * 섹션이 아무 말 없이 빈 채로 남지 않는다 — 넷 다 오류를 말하고, «다시 시도» 로 살아난다.
   */
  test('홈 응답이 통째로 실패해도 섹션마다 «불러오지 못했습니다.» 와 «다시 시도» 가 뜨고, 다시 시도하면 살아난다 (§5 오류)', async ({ account, pageAs }) => {
    const me = await account('member')
    const page = await pageAs(me.session)
    await failWith(page, '/api/home', 500, { code: 'unreachable', message: '서버에 연결할 수 없습니다. 잠시 후 다시 시도하세요.' })
    await gotoSurface(page, 'today')
    await expect(homeHeading(page)).toBeVisible()
    for (const name of ['나를 기다리는 것', '내 이슈', '오늘 일정', '이번 스프린트']) {
      await expect(sectionByHeading(page, name)).toContainText('불러오지 못했습니다.')
    }
    const mine = sectionByHeading(page, '내 이슈')
    await expect(mine.getByRole('button', { name: '다시 시도', exact: true })).toBeVisible()

    await page.unrouteAll({ behavior: 'ignoreErrors' })
    await mine.getByRole('button', { name: '다시 시도', exact: true }).click()
    await expect(mine).toContainText('지금 맡은 이슈가 없습니다.')
  })
})

test.describe('홈 — 순서 바꾸기 · 테마', () => {
  /*
   * 기획서 §3·§9-3(R-132 로 고침) — «나를 기다리는 것»만 맨 위에 못 박고 나머지 둘의 순서는 사람이 바꾸며 서버에 남는다.
   * 새 계정으로 본다(공유 계정의 홈 순서를 바꾸면 다른 시험의 홈이 바뀐다).
   */
  test('순서 바꾸기 — «나를 기다리는 것» 은 못 옮기고, 내 이슈를 아래로 내리면 새로 열어도 그 순서다 (§3 · §9-3 · R-132)', async ({ account, pageAs }) => {
    const me = await account('member')
    const page = await pageAs(me.session)
    await gotoSurface(page, 'today')

    const toggle = page.getByRole('button', { name: '순서 바꾸기', exact: true })
    await toggle.click()
    await expect(page.getByRole('button', { name: '순서 바꾸기 끝', exact: true })).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByRole('button', { name: /^나를 기다리는 것 (위로|아래로)$/ })).toHaveCount(0)
    await expect(page.getByRole('button', { name: '내 이슈 위로', exact: true })).toBeDisabled()
    await expect(page.getByRole('button', { name: '오늘 일정 아래로', exact: true })).toBeDisabled()

    const saved = waitForApi(page, 'PUT', '/api/me/home-layout')
    await page.getByRole('button', { name: '내 이슈 아래로', exact: true }).click()
    expect((await saved).ok()).toBe(true)
    await expect.poll(() => columnOrder(page)).toEqual(['나를 기다리는 것', '오늘 일정', '내 이슈'])

    await page.reload()
    await expect(homeHeading(page)).toBeVisible()
    await expect.poll(() => columnOrder(page)).toEqual(['나를 기다리는 것', '오늘 일정', '내 이슈'])
  })

  test('라이트·다크 둘 다에서 홈이 그려진다', async ({ account, pageAs }) => {
    const me = await account('member')
    const page = await pageAs(me.session)
    await expectBothThemesRender(page, () => gotoSurface(page, 'today'), homeHeading(page))
  })
})
