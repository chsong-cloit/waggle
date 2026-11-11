import type { Locator, Page } from '@playwright/test'
import {
  test,
  expect,
  expectSurface,
  gotoSurface,
  publishTeamDoc,
  rail,
  railItem,
  waitForApi,
  type WaggleApi,
} from './fixtures.ts'
import {
  composer,
  escapeRegExp,
  newSessionButton,
  pane,
  pickEpic,
  runCodeTurn,
  sessionIdFromUrl,
  sessionList,
  sessionRow,
  tabTo,
  titleButton,
  turnItem,
  openSession,
} from './helpers/g4.ts'

/**
 * `code-session` — 코딩 세션. 기획서 `docs-v2/06-screens/code-session.md`, 화면 `src/screens/code-session.tsx`
 * (뼈대 `src/components/session-frame.tsx`), 시안 `design-system/screens/code-session/design/`.
 * 서버 계약은 기획서 §6 과 `apps/server/test/v2-core.e2e.mjs` ⑭ 의 코딩 세션 절(⑥~⑧).
 *
 * **브라우저라 데스크톱 브로커가 없다.** 턴은 worker 에서 곧바로 실패로 끝난다 — 편집 폴더가 있으면
 * «로컬 브로커에 연결할 수 없습니다…»(`agent.service.ts` 의 그 자리). 이 시험은 그 사실을 화면이 그대로 말하는지까지
 * 본다. 폴더 승인·제외 규칙·이름·승인 방식·지금 이 이슈·이어가기 메모는 DB 에만 닿으므로 브라우저에서도 끝까지 돈다.
 *
 * **폴더를 먼저 고른다(2026-11).** 시작 화면에 «작업 폴더» 자리가 생겼고, 세션 화면도 편집 폴더가 없으면 입력 위 띠 ·
 * 머리줄 «작업 폴더 없음» 칩으로 먼저 고르게 한다 — 그동안 «보내기» 는 비활성이고 Enter 로도 나가지 않는다. 그래서
 * 예전에 턴이 «승인된 폴더가 없습니다…» · «승인된 폴더가 읽기 전용입니다…» 로 끝나던 길은 **화면으로는 들어갈 수 없다**
 * (worker 의 그 문구는 그대로 있다 — API 로 보낸 턴만 닿는다). 이 시험은 그 상황이 «보내기 전에» 막히는지를 본다.
 * 브라우저에는 OS 의 폴더 고르기 창이 없어 경로를 적는다(`FolderField`) — 앱의 «폴더 선택» 창은 자동화 못 함.
 *
 * ── 기획서 §9 수용 기준 → 시험 ────────────────────────────────────────────
 *  1  «새 세션» → 에픽·작업 폴더·첫 말 → 세션이 생기고 턴이 돈다(모달 없이) → 「«새 세션» → 에픽과 작업 폴더를 고르고 첫 말을 보내면 …」
 *  2  목록에 도는 중 · 승인 대기 · 닫힘이 글자와 함께            → 「세션 메뉴 → «세션 닫기» …」(닫힘) · 「목록은 에픽별로 묶인다 …」
 *       ⚠ 도는 중 · 승인 대기 — **자동화 못 함**(아래).
 *  3  머리줄에 에픽·폴더·브랜치, 이름 고치기                    → 「머리줄 에픽 칩 …」 · 「로컬 접근 관리에서 폴더를 승인하면 …」(폴더 칩) ·
 *                                                                  「세션 이름을 눌러 고친다 …」  ⚠ 브랜치 칩 — 자동화 못 함.
 *  4  판 토글 다섯 — 열고, 다시 누르면 닫힘, 대화는 남음          → 「판 토글 다섯 …」
 *  5  살펴본 것이 접혀 있고 펴면 단계                            → ⚠ 자동화 못 함
 *  6  편집 카드 «반영» · «건너뛰기» · «변경 판에서 보기»          → ⚠ 자동화 못 함(변경 판의 빈 상태만 「판 토글 다섯」에서)
 *  7  명령 카드 «실행» / «건너뛰기» · 실행 뒤 종료 코드와 출력     → ⚠ 자동화 못 함
 *  8  모드 고르기 — 계획 모드 띠가 뜨고, 자동 승인이면 사라진다   → 「입력 줄의 승인 방식 …」 · 「시작 화면에서 승인 방식을 …」
 *  9  지금 이 이슈 — 고르고 «가리키지 않기» 로 비운다            → 「지금 이 이슈 …」 · 「이슈의 «AI로 짓기» …」
 * 10  도는 턴이 있으면 «지시 추가»·«멈춤»                        → ⚠ 자동화 못 함
 * 11  터미널 판에 실행 중인 명령·출력·«중지»                     → ⚠ 자동화 못 함(빈 상태만 「판 토글 다섯」에서)
 * 12  정보 판 «로컬 접근 관리» → 폴더 승인·제외 규칙·차단 기록, «뒤로» → 「정보 판의 «로컬 접근 관리» …」 · 「로컬 접근 관리에서 폴더를 …」 ·
 *                                                                  「제외 규칙을 …」
 * 13  안내(이어받음·끼어들기)는 중립 줄, 오류는 빨강 줄로 따로   → 「앞 세션의 폴더를 이어받으면 …」 · 「물려받은 폴더와 다른 폴더를 고르면 …」
 *                                                                  ⚠ 끼어들기 — 자동화 못 함
 * 14  note 산출물이 JSON 이 아니라 글로                          → ⚠ 자동화 못 함
 * 15  키보드만으로 새 세션 → 보내기 → 반영                      → 「키보드만으로 …」(보내기까지)  ⚠ «반영» — 자동화 못 함
 *
 * 그 밖에 §4 컨트롤(세션 행 ↑↓ #2 · 에픽 칩 #6 · 폴더 칩 #7 · 세션 닫기 #10 · 참조 문서 고정 #37 · 실린 이슈 펼침 #38 ·
 * 다시 색인 #39 · 이어가기 메모 #42), §5 상태(권한 없음 · 저하 «앱 전용» · «공유 브라우저는 데스크탑 앱에서만»), §8 을 따로 본다.
 * 폴더 먼저 고르기는 「편집 폴더가 없는 세션은 …」 · 「읽기 전용으로 승인해 둔 폴더를 …」 · 「로컬 접근 관리에서 폴더를 승인하면 …」 이 본다.
 *
 * ── 결함 (2026-10-24 이 시험들이 잡았고 고쳤다) ─────────────────────────
 *  - 「서버가 막으면 오류 줄에 서버 사정이 그대로 …」 — 오류 줄이 `detail` 대신 카탈로그 문구(«입력을 확인해 주세요.»)를 보이던 것.
 *  - 「«다시 색인» 이 안 되면 …」 — 서버가 준 이유(`reason`)를 못 읽고 «색인 실패 — 원인 미상» 이던 것.
 *  - 목록의 에픽 묶음 · 머리줄 · 판 토글 묶음에 이름이 없던 것, «지금 이 이슈» 링크 이름이 키·제목이 붙어 읽히던 것,
 *    시작 화면 에픽 고르기가 «에픽 에픽 · …» 으로 두 번 읽히던 것.
 *
 * ── 자동화 못 한 것과 이유 ─────────────────────────────────────────────
 * 사람이 누를 카드(편집 · 명령 · MCP · 프로세스 · 계획 · 코멘트 · 상태 이동 · 완료 조건 · 검증)와 «살펴본 것» 단계,
 * 도는 중 · 승인 대기 · 지시 추가(끼어들기) · 멈춤 · 탐색 중지 · 터미널의 실행 중 명령 · note 산출물 · 브랜치 칩 · 이어가기 카드는
 * **모두 데스크톱 브로커가 붙은 턴에서만 생긴다.** 카드가 서지 않으니 카드에 새로 생긴 것도 볼 수 없다 — 편집 · 프로세스 카드의
 * «건너뛰기»(「건너뛰었습니다 — 반영하지 않았습니다.」 · 「건너뛰었습니다 — 띄우지 않았습니다.」), 명령 카드의 「실행했습니다. 종료 코드 N」과 출력,
 * 카드를 눌렀다 막힌 사유가 그 카드 바로 아래(`role="alert"`)에 뜨는 것, 승인 뒤 AI 가 이어 가는 것. 브로커가 없으면 턴은 첫 도구 호출 전에
 * (`agent.service.ts` 의 승인 폴더 검사 · `broker.available()` 검사) 실패로 끝나 단계도 산출물도 남기지 않는다. 산출물을 만드는 서버 API 는
 * 따로 없다 — v2-core ⑭-⑦ 도 「데스크톱 앱이 없어 턴이 카드를 세우지 못한다 — 칸이 있고 0 인 것까지만 본다」고 적었다.
 * 가짜 브로커나 응답 바꿔치기로 만들지 않았다. 빈 상태 «에픽으로»(에픽이 하나도 없을 때)는 공유 프로젝트라 만들 수 없다.
 */

/** 이 시험만의 에픽 — 폴더 승인은 «같은 주인 · 같은 에픽» 으로 이어받으므로, 에픽을 나눠야 남의 승인이 안 따라온다. */
async function freshEpic(api: WaggleApi, tag: string, what = '코딩 세션') {
  return api.createEpic({ title: `${what} 에픽 ${tag}` })
}

/**
 * 에픽과 코딩 세션 하나(턴 없음). `folder` 를 주면 그 경로를 편집 폴더로 승인해 둔다 —
 * 편집 폴더가 없는 세션은 화면이 보내기 전에 폴더부터 고르게 한다(띠 · «작업 폴더 없음» 칩 · «보내기» 비활성).
 */
async function freshCodeSession(api: WaggleApi, tag: string, title = `코딩 세션 ${tag}`, opts: { folder?: string } = {}) {
  const epic = await freshEpic(api, tag)
  const session = await api.createCodeSession({ epicId: epic.id, title })
  if (opts.folder) await grantFolder(api, session.id, opts.folder)
  return { epic, session }
}

/** 편집 폴더 하나를 승인한다 — 화면의 폴더 고르기가 보내는 것과 같은 요청. */
function grantFolder(api: WaggleApi, sessionId: string, path: string): Promise<{ id: string }> {
  return api.ok('POST', `/api/sessions/${sessionId}/grants`, { path, mode: 'write', tier: 'work' })
}

const NO_BROKER = '로컬 브로커에 연결할 수 없습니다. 데스크탑 앱이 켜져 있고 폴더가 승인되어 있어야 합니다.'
const WEB_BROKER = '데스크탑 앱을 켜야 파일을 읽을 수 있습니다.'
const PLAN_BAND = '계획 모드: 읽기만 합니다. 고치거나 실행하지 않습니다.'
const MODE_NOTE = `이 세션에만 적용됩니다. '권한 무시'가 아니면 계획 승인과 되돌릴 수 없는 명령은 직접 누릅니다. ` +
  `'권한 무시'는 파일 쓰기, 명령, MCP 호출, 프로세스를 묻지 않고 실행합니다. 프로젝트가 막아 둔 것(deny 규칙, 제외 경로)은 그대로 막힙니다.`
/** 편집 폴더가 없을 때의 안내 — 시작 화면에서는 입력 아래 한 줄, 세션 화면에서는 입력 위 띠. */
const NEED_FOLDER = 'AI가 읽고 고칠 작업 폴더를 먼저 선택하세요.'
const SEND_HINT = '엔터로 보냅니다. 줄바꿈은 Shift+Enter'
const FOLDER_PLACEHOLDER = '/Users/me/work/project'

const startRegion = (page: Page) => page.getByRole('region', { name: '새 코딩 세션' })
/** 승인 방식 고르기 — 이름은 sr-only «승인 방식 » + 지금 고른 것. 세션 이름이 «승인 방식…» 이어도 겹치지 않게 끝까지 맞춘다. */
const modePicker = (page: Page) => page.getByRole('button', { name: /^승인 방식 (매번 묻기|자동 승인: 파일 쓰기|권한 무시: 묻지 않고 전부 실행|계획 모드: 쓰기 도구 제외)$/ })
const issuePicker = (page: Page) => page.getByRole('button', { name: /^지금 이 이슈: \S+$/ })
const sendButton = (page: Page) => page.getByRole('button', { name: '보내기', exact: true })
/** 작업 폴더 적는 칸 — 브라우저에는 OS 의 폴더 고르기 창이 없어 경로를 적는다. 세션 화면의 띠에서는 이름표가 sr-only 다. */
const folderInput = (scope: Page | Locator) => scope.getByRole('textbox', { name: '작업 폴더', exact: true })
const pickFolderButton = (scope: Page | Locator) => scope.getByRole('button', { name: '폴더 선택', exact: true })
const changeFolderButton = (scope: Page | Locator) => scope.getByRole('button', { name: '폴더 변경', exact: true })
/** 머리줄의 폴더 칩 — 편집 폴더가 있으면 그 경로, 없으면 «작업 폴더 없음»(둘 다 누르면 로컬 접근 관리). */
const folderChip = (page: Page, folder: string) => page.getByRole('button', { name: folder, exact: true })
const noFolderChip = (page: Page) => page.getByRole('button', { name: '작업 폴더 없음', exact: true })
const needFolderBand = (page: Page) => page.getByText(NEED_FOLDER, { exact: true })

/**
 * 시작 화면의 작업 폴더 — 경로를 적고 «폴더 선택». 고르면 경로가 글로 서고 단추가 «폴더 변경» 이 된다.
 * **에픽을 고른 뒤에** 부른다 — 에픽을 바꾸면 그 에픽에서 앞서 쓰던 폴더로 자리가 다시 채워진다(사람이 고른 뒤에는 안 바뀐다).
 */
async function pickStartFolder(start: Locator, folder: string) {
  await folderInput(start).fill(folder)
  await pickFolderButton(start).click()
  await expect(start.getByText(folder, { exact: true })).toBeVisible()
  await expect(changeFolderButton(start)).toBeVisible()
}

/** 이 탭에서 나간 폴더 승인 쓰기(만들기 · 고치기 · 거두기)를 차례로 적는다 — 조작 **전에** 건다. */
function trackGrantWrites(page: Page): string[] {
  const writes: string[] = []
  page.on('request', (r) => {
    const path = new URL(r.url()).pathname
    if (r.method() !== 'GET' && /^\/api\/(sessions\/[^/]+\/grants|grants\/[^/]+)$/.test(path) && !path.endsWith('/exclusions')) writes.push(r.method())
  })
  return writes
}

/** 정보 판 → «로컬 접근 관리». 정보 판은 기본으로 열려 있다. */
async function openAccess(page: Page) {
  const info = pane(page, '정보')
  await expect(info).toBeVisible()
  await info.getByRole('button', { name: '로컬 접근 관리', exact: true }).click()
  await expect(info.getByRole('heading', { name: '로컬 접근 관리', exact: true })).toBeVisible()
  return info
}

/** 지금 열린 세션에 말을 보내고, 그 턴이 끝날 때까지(실패 포함) 기다린다. */
async function send(page: Page, input: string) {
  await composer(page).fill(input)
  const turned = waitForApi(page, 'POST', /^\/api\/sessions\/[^/]+\/turns$/)
  await composer(page).press('Enter')
  expect((await turned).ok()).toBe(true)
  const turn = turnItem(page, input)
  await expect(turn).toBeVisible()
  return turn
}

test.describe('코딩 세션 — 들어오기와 시작 화면', () => {
  test('레일 «코딩 세션» 에는 «앱 전용» 이 붙고, 눌러 들어가면 세션 목록이 선다 — 막지는 않는다 (§2 도달 · §5 저하 «웹»)', async ({ page }) => {
    await gotoSurface(page, 'today')
    const item = railItem(page, 'code-session')
    await expect(item).toContainText('앱 전용')
    await item.click()
    await expectSurface(page, 'code-session')
    await expect(sessionList(page).getByRole('heading', { name: '내 세션', exact: true })).toBeVisible()
    await expect(newSessionButton(page)).toBeEnabled()
  })

  test('«새 세션» → 에픽과 작업 폴더를 고르고 첫 말을 보내면 모달 없이 세션이 생기고, 폴더가 먼저 걸린 뒤 턴이 돈다 — 폴더가 없으면 보낼 수 없다. 브라우저에는 앱이 없어 «로컬 브로커에 연결할 수 없습니다» 로 끝난다 (§9-1 · §3 시작 자리 · §7)', async ({ page, api, tag }) => {
    const epic = await freshEpic(api.member, tag, '시작')
    await gotoSurface(page, 'code-session')
    await newSessionButton(page).click()

    const start = startRegion(page)
    await expect(start.getByRole('heading', { name: '새 코딩 세션', exact: true })).toBeVisible()
    await expect(start.getByText('바로 시작하세요. 이슈와 에픽은 첫 요청에서 자동으로 정해집니다.', { exact: true })).toBeVisible()
    // 에픽은 고르지 않아도 된다 — 기본은 «자동»(첫 요청에서 이슈·에픽을 정한다). 이 시험은 에픽을 못 박아 고른다.
    await expect(start.getByRole('button', { name: '에픽: 자동', exact: true })).toBeVisible()
    await expect(composer(page)).toHaveAttribute('placeholder', '무엇을 할지 입력하세요. / 로 스킬')
    await expect(composer(page)).toBeFocused()
    await expect(modePicker(page)).toContainText('매번 묻기')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    // 에픽 고르기의 낭독 이름은 보이는 글 그대로 — «에픽 에픽 · …» 으로 두 번 읽히지 않는다
    await expect(start.getByRole('button', { name: /^에픽: / })).toBeVisible()
    await expect(start.getByRole('button', { name: /^에픽 에픽/ })).toHaveCount(0)

    await pickEpic(page, start, epic.title)
    // 새 에픽이라 앞서 쓰던 폴더가 없다 — 작업 폴더 자리가 비어 있고, 무엇을 먼저 할지 말한다
    await expect(folderInput(start)).toHaveValue('')
    await expect(folderInput(start)).toHaveAttribute('placeholder', FOLDER_PLACEHOLDER)
    await expect(pickFolderButton(start)).toBeDisabled()
    await expect(start.getByText(NEED_FOLDER, { exact: true })).toBeVisible()
    await expect(start.getByText(SEND_HINT, { exact: true })).toHaveCount(0)

    // 폴더가 없으면 말을 적어도 «보내기» 가 꺼져 있고, Enter 는 세션을 만들지 않고 사유를 말한다
    const input = `착지 화면을 역할별로 나눠 줘 ${tag}`
    await composer(page).fill(input)
    await expect(sendButton(page)).toBeDisabled()
    const order: string[] = []
    page.on('request', (r) => {
      if (r.method() !== 'POST') return
      const path = new URL(r.url()).pathname
      if (path === '/api/sessions') order.push('세션')
      else if (/^\/api\/sessions\/[^/]+\/grants$/.test(path)) order.push('폴더')
      else if (/^\/api\/sessions\/[^/]+\/turns$/.test(path)) order.push('턴')
    })
    await composer(page).press('Enter')
    await expect(page.getByRole('alert').filter({ hasText: '작업 폴더를 선택하세요.' })).toBeVisible()
    expect(order).toEqual([])

    // 경로를 적고 «폴더 선택» — 경로가 글로 서고 단추가 «폴더 변경» 이 된다. 사유 줄은 걷힌다
    const first = `/tmp/waggle-g4-시작-처음-${tag}`
    const folder = `/tmp/waggle-g4-시작-${tag}`
    await pickStartFolder(start, first)
    await expect(page.getByRole('alert').filter({ hasText: '작업 폴더를 선택하세요.' })).toHaveCount(0)
    await expect(folderInput(start)).toHaveCount(0)
    await expect(start.getByText(SEND_HINT, { exact: true })).toBeVisible()
    await expect(start.getByText(NEED_FOLDER, { exact: true })).toHaveCount(0)
    await expect(sendButton(page)).toBeEnabled()

    // «폴더 변경» — 적는 칸이 고른 경로를 든 채 다시 서고, Enter 로도 정한다
    await changeFolderButton(start).click()
    await expect(folderInput(start)).toHaveValue(first)
    await folderInput(start).fill(folder)
    await folderInput(start).press('Enter')
    await expect(start.getByText(folder, { exact: true })).toBeVisible()
    await expect(start.getByText(first, { exact: true })).toHaveCount(0)
    expect(order).toEqual([])

    const made = waitForApi(page, 'POST', '/api/sessions')
    const granted = waitForApi(page, 'POST', /^\/api\/sessions\/[^/]+\/grants$/)
    const turned = waitForApi(page, 'POST', /^\/api\/sessions\/[^/]+\/turns$/)
    await composer(page).press('Enter')
    const created = await (await made).json()
    expect((await made).request().postDataJSON()).toMatchObject({ epicId: epic.id, title: input })
    // 고른 폴더가 편집 폴더로 걸린다 — 턴보다 먼저
    expect((await granted).ok()).toBe(true)
    expect((await granted).request().postDataJSON()).toEqual({ path: folder, mode: 'write', tier: 'work' })
    expect(new URL((await granted).url()).pathname).toBe(`/api/sessions/${created.id}/grants`)
    expect((await turned).ok()).toBe(true)
    expect(order).toEqual(['세션', '폴더', '턴'])

    // 그 세션이 열린다 — 이름은 첫 말, 머리줄에 에픽 칩과 폴더 칩
    await expect.poll(() => sessionIdFromUrl(page)).toBe(created.id)
    await expect(titleButton(page, input)).toBeVisible()
    await expect(page.getByRole('link', { name: epic.title, exact: true })).toHaveAttribute('href', `#/epics?epic=${epic.id}`)
    await expect(folderChip(page, folder)).toBeVisible()
    await expect(noFolderChip(page)).toHaveCount(0)
    await expect(needFolderBand(page)).toHaveCount(0)
    await expect(sessionRow(page, input)).toHaveAttribute('aria-current', 'page')
    await expect(startRegion(page)).toHaveCount(0)
    await expect(page.getByRole('dialog')).toHaveCount(0)

    // 턴은 돌았다가 앱이 없어 실패한다 — 폴더는 있으니 «앱이 켜져 있어야» 라고 말한다(예전의 «승인된 폴더가 없습니다» 가 아니다)
    const turn = turnItem(page, input)
    await expect(turn.getByText('실패', { exact: true })).toBeVisible({ timeout: 30_000 })
    await expect(turn.getByText(`${NO_BROKER}`, { exact: true })).toBeVisible()
    await expect(turn.getByText(/승인된 폴더가 없습니다/)).toHaveCount(0)
    // 키보드로 바로 이어 가게 — 입력에 커서가 남는다
    await expect(composer(page)).toBeFocused()
  })

  test('시작 화면에서 승인 방식을 «계획 모드» 로 고르고 보내면 그 세션은 계획 모드로 열리고 띠가 뜬다 (§4-31 · §9-8)', async ({ page, api, tag }) => {
    const epic = await freshEpic(api.member, tag, '계획 시작')
    await gotoSurface(page, 'code-session')
    await newSessionButton(page).click()
    const start = startRegion(page)
    await pickEpic(page, start, epic.title)
    await pickStartFolder(start, `/tmp/waggle-g4-계획-${tag}`)

    await modePicker(page).click()
    const modes = page.getByRole('listbox', { name: '승인 방식' })
    await expect(page.getByText(MODE_NOTE, { exact: true })).toBeVisible()
    await modes.getByRole('option', { name: '계획 모드: 쓰기 도구 제외', exact: true }).click()
    await expect(modePicker(page)).toContainText('계획 모드: 쓰기 도구 제외')

    const input = `읽기만 해 줘 ${tag}`
    await composer(page).fill(input)
    const patched = waitForApi(page, 'PATCH', /^\/api\/sessions\/[^/]+$/)
    await composer(page).press('Enter')
    expect((await patched).request().postDataJSON()).toEqual({ autoApprove: false, planMode: true, bypassPermissions: false })

    await expect(titleButton(page, input)).toBeVisible()
    /*
     * 세션 화면이 서자마자 나간 첫 읽기(StrictMode 로 두 번)가 PATCH 뒤에 늦게 돌아와도 띠가 사라지지 않는다 —
     * 화면은 가장 나중에 건 읽기의 답만 그린다(`code-session.tsx` loadSeq, 2026-10-24 고침). 새로 열어도 같다.
     */
    await expect(page.getByText(PLAN_BAND, { exact: true })).toBeVisible()
    await expect(modePicker(page)).toContainText('계획 모드: 쓰기 도구 제외')
    await page.reload()
    await expect(titleButton(page, input)).toBeVisible()
    await expect(page.getByText(PLAN_BAND, { exact: true })).toBeVisible()
    await expect(modePicker(page)).toContainText('계획 모드: 쓰기 도구 제외')
  })

  test('주소의 ?session= 으로 그 세션이 열리고, 남의 세션 id 로 들어오면 「세션을 찾을 수 없습니다.」 (§2 도달 · §5 권한 없음 · A-10)', async ({ page, api, tag }) => {
    const { session } = await freshCodeSession(api.member, tag, `딥링크 ${tag}`)
    await openSession(page, 'code-session', session.id, session.title)
    await expect(titleButton(page, session.title)).toBeVisible()
    await expect(sessionRow(page, session.title)).toHaveAttribute('aria-current', 'page')
    await expect(page.getByText('무엇을 할지 입력하세요.', { exact: true })).toBeVisible()

    const epic = await api.lead.createEpic({ title: `남의 코딩 에픽 ${tag}` })
    const others = await api.lead.createCodeSession({ epicId: epic.id, title: `팀장의 코딩 세션 ${tag}` })
    await gotoSurface(page, 'code-session', { session: others.id })
    await expect(page.getByText('세션을 찾을 수 없습니다.', { exact: true })).toBeVisible()
    await expect(page.getByText(others.title)).toHaveCount(0)
  })

  test('이슈의 «AI로 짓기» 로 열면 그 이슈를 가리킨 세션이 열린다 — 에픽에 안 묶인 이슈면 목록의 «에픽 없음» 아래에 선다 (§2 도달 · §3 세션 목록 · §9-9)', async ({ page, api, tag }) => {
    const issue = await api.member.createIssue({ type: 'task', title: `에픽 없는 버그 ${tag}` })
    await gotoSurface(page, 'issue', { key: issue.key })
    const opened = waitForApi(page, 'POST', '/api/sessions')
    await page.getByRole('button', { name: 'AI로 짓기', exact: true }).click()
    const created = await (await opened).json()

    await expectSurface(page, 'code-session')
    await expect.poll(() => sessionIdFromUrl(page)).toBe(created.id)
    const title = `${issue.key} ${issue.title}`
    await expect(titleButton(page, title)).toBeVisible()
    await expect(issuePicker(page)).toHaveAccessibleName(`지금 이 이슈: ${issue.key}`)
    await expect(pane(page, '정보').getByRole('link', { name: `${issue.key} ${issue.title}`, exact: true })).toHaveAttribute('href', `#/issue?key=${issue.key}`)

    // 묶음은 이름을 가진 무리다(role=group · 에픽 이름) — «에픽 없음» 묶음 안에 그 세션이 선다.
    const group = sessionList(page).getByRole('group', { name: '에픽 없음', exact: true })
    await expect(group).toBeVisible()
    await expect(group.getByRole('button', { name: new RegExp(escapeRegExp(title)) })).toBeVisible()
  })
})

test.describe('코딩 세션 — 목록과 머리줄', () => {
  test('목록은 에픽별로 묶인다(머리에 에픽 이름과 세션 수) — 세션 메뉴 → «세션 닫기» 를 누르면 행과 머리줄에 «닫힘» 이 글자로 서고 입력이 막힌다 (§9-2 · §4-10 · §8)', async ({ page, api, tag }) => {
    const { epic, session } = await freshCodeSession(api.member, tag, `닫을 세션 ${tag}`)
    await openSession(page, 'code-session', session.id, session.title)

    const group = sessionList(page).getByRole('group', { name: epic.title, exact: true })
    // 머리에 에픽 이름과 세션 수
    await expect(group.getByText(epic.title, { exact: true }).locator('xpath=..')).toHaveText(`${epic.title}1`)
    const row = group.getByRole('button', { name: new RegExp(escapeRegExp(session.title)) })
    await expect(row).toHaveAttribute('aria-current', 'page')
    await expect(row).not.toContainText('닫힘')
    // 편집 폴더가 없는 열린 세션이다 — 폴더부터 고르라는 띠와 칩이 서 있다
    await expect(needFolderBand(page)).toBeVisible()
    await expect(noFolderChip(page)).toBeVisible()

    const menu = page.getByRole('button', { name: '세션 메뉴', exact: true })
    await menu.click()
    const closed = waitForApi(page, 'POST', `/api/sessions/${session.id}/close`)
    await page.getByRole('menu', { name: '세션 메뉴' }).getByRole('menuitem', { name: '세션 닫기', exact: true }).click()
    expect((await closed).ok()).toBe(true)

    await expect(row).toContainText('닫힘')
    // 머리줄은 이름을 가진 영역이다(§7 «세션 머리줄»)
    await expect(page.getByRole('region', { name: '세션 머리줄' }).getByText('닫힘', { exact: true })).toBeVisible()
    await expect(composer(page)).toBeDisabled()
    await expect(composer(page)).toHaveAttribute('placeholder', '닫힌 세션입니다.')
    await expect(sendButton(page)).toBeDisabled()
    await expect(modePicker(page)).toBeDisabled()
    await expect(issuePicker(page)).toBeDisabled()
    // 닫힌 세션에도 세션 메뉴는 남는다 — «인계 남기기» 만 있고 «세션 닫기» 는 빠진다 (§10-2 · R-143)
    await menu.click()
    const closedMenu = page.getByRole('menu', { name: '세션 메뉴' })
    await expect(closedMenu.getByRole('menuitem')).toHaveText(['인계 남기기'])
    await page.keyboard.press('Escape')
    await expect(closedMenu).toHaveCount(0)
    // 닫힌 세션에는 보낼 일이 없다 — 폴더를 고르라는 띠와 칩도 거둔다
    await expect(needFolderBand(page)).toHaveCount(0)
    await expect(noFolderChip(page)).toHaveCount(0)
  })

  test('세션 메뉴 → «인계 남기기» — 기록에서 지은 초안이 글 상자에 서고, 닫으면 아무것도 안 나간다. 고쳐서 «이슈에 남기기» 를 누르면 그 글이 이슈의 코멘트가 되고 안내 줄이 선다 — 키보드만으로 (§10 · R-143)', async ({ page, api, tag }) => {
    const epic = await freshEpic(api.member, tag, '인계')
    const issue = await api.member.createIssue({ type: 'task', title: `인계할 이슈 ${tag}`, epicId: epic.id })
    // 요청은 이슈를 가리키기 전에 보낸다 — 이슈를 가리킨 턴은 스프린트를 열어(코딩이 먼저다) 판 시험의 전제를 깬다
    const session = await api.member.createCodeSession({ epicId: epic.id, title: `인계할 세션 ${tag}` })
    const ask = `오류 문구를 고쳐 줘 ${tag}`
    await runCodeTurn(api.member, session.id, ask)
    await api.member.ok('PATCH', `/api/sessions/${session.id}`, { currentIssueId: issue.id })
    const comments = () => api.member.ok<Array<{ id: string; body: string }>>('GET', `/api/issues/${issue.id}/comments`)
    const before = (await comments()).length
    await openSession(page, 'code-session', session.id, session.title)

    // 키보드로 연다 — 메뉴 단추에서 Enter, 첫 항목이 «인계 남기기» 다
    const menu = page.getByRole('button', { name: '세션 메뉴', exact: true })
    await menu.focus()
    const drafted = waitForApi(page, 'GET', `/api/sessions/${session.id}/handoff`)
    await page.keyboard.press('Enter')
    await expect(page.getByRole('menuitem', { name: '인계 남기기', exact: true })).toBeFocused()
    await page.keyboard.press('Enter')
    expect((await drafted).ok()).toBe(true)

    const dialog = page.getByRole('dialog', { name: '인계 남기기' })
    await expect(dialog.getByText('이 세션에서 있었던 일을 이슈의 코멘트로 남깁니다. 세션의 대화는 나가지 않습니다. 아래 글만 나갑니다.', { exact: true })).toBeVisible()
    await expect(dialog.getByText(`남길 곳 ${issue.key} ${issue.title}`, { exact: true })).toBeVisible()
    const box = dialog.getByRole('textbox', { name: '남길 글: 왜 그렇게 했는지, 다음에 무엇을 할지를 덧붙이세요' })
    await expect(box).toBeFocused()
    await expect(box).toHaveValue(new RegExp(`^## 인계: ${escapeRegExp(session.title)}`))
    await expect(box).toHaveValue(new RegExp(escapeRegExp(ask)))

    // Esc 로 닫으면 아무것도 나가지 않는다
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    expect((await comments()).length).toBe(before)

    // 다시 열어 덧붙이고 남긴다 — 글 상자에서 Tab 두 번이면 «이슈에 남기기» 다(«취소» 다음)
    await menu.click()
    await page.getByRole('menuitem', { name: '인계 남기기', exact: true }).click()
    await expect(box).toBeFocused()
    const why = `문구는 용어집 표기에 맞췄다 ${tag}`
    await box.press('ControlOrMeta+End')
    await page.keyboard.type(`\n\n${why}`)
    await page.keyboard.press('Tab')
    await expect(dialog.getByRole('button', { name: '취소', exact: true })).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(dialog.getByRole('button', { name: '이슈에 남기기', exact: true })).toBeFocused()
    const posted = waitForApi(page, 'POST', `/api/sessions/${session.id}/handoff`)
    await page.keyboard.press('Enter')
    const res = await posted
    expect(res.ok()).toBe(true)
    expect(String((res.request().postDataJSON() as { text: string }).text)).toContain(why)

    await expect(dialog).toHaveCount(0)
    await expect(page.getByRole('status').filter({ hasText: `${issue.key} 에 인계를 남겼습니다.` })).toBeVisible()
    const after = await comments()
    expect(after.length).toBe(before + 1)
    expect(after.at(-1)!.body).toContain(ask)
    expect(after.at(-1)!.body).toContain(why)
    expect(after.at(-1)!.body).toContain(`코딩 세션 '${session.title}'의 인계입니다.`)
  })

  test('가리키는 이슈가 없는 세션은 인계 창이 사유를 말하고 «이슈에 남기기» 가 눌리지 않는다 — 요청이 없던 세션은 초안이 비어 있다고 말한다 (§10-4 · R-143)', async ({ page, api, tag }) => {
    const { session } = await freshCodeSession(api.member, tag, `갈 곳 없는 세션 ${tag}`)
    await openSession(page, 'code-session', session.id, session.title)

    await page.getByRole('button', { name: '세션 메뉴', exact: true }).click()
    await page.getByRole('menuitem', { name: '인계 남기기', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: '인계 남기기' })
    await expect(dialog.getByText(`이 세션이 가리키는 이슈가 없습니다. 입력 아래 '지금 이 이슈'를 고른 뒤 남기세요.`, { exact: true })).toBeVisible()
    await expect(dialog.getByText('아직 요청한 것이 없어 초안이 비어 있습니다.', { exact: true })).toBeVisible()
    const box = dialog.getByRole('textbox')
    await box.fill('직접 적은 글')
    await expect(dialog.getByRole('button', { name: '이슈에 남기기', exact: true })).toBeDisabled()
    await dialog.getByRole('button', { name: '취소', exact: true }).click()
    await expect(dialog).toHaveCount(0)
  })

  test('세션 이름을 눌러 고친다 — Enter 는 저장(PATCH {title}), Esc 는 취소 (§9-3 · §4-5 · §6 · §7 「세션 이름 바꾸기」)', async ({ page, api, tag }) => {
    const { session } = await freshCodeSession(api.member, tag, `옛 이름 ${tag}`)
    await openSession(page, 'code-session', session.id, session.title)

    const renamed = `새 이름 ${tag}`
    await titleButton(page, session.title).click()
    const field = page.getByRole('textbox', { name: '세션 이름 바꾸기', exact: true })
    await expect(field).toBeFocused()
    await field.fill(renamed)
    const patched = waitForApi(page, 'PATCH', `/api/sessions/${session.id}`)
    await field.press('Enter')
    const res = await patched
    expect(res.ok()).toBe(true)
    expect(res.request().postDataJSON()).toEqual({ title: renamed })
    await expect(titleButton(page, renamed)).toBeFocused()
    await expect(sessionRow(page, renamed)).toBeVisible()

    let again = false
    page.on('request', (r) => { if (r.method() === 'PATCH' && r.url().includes(`/api/sessions/${session.id}`)) again = true })
    await titleButton(page, renamed).click()
    await field.fill(`버릴 이름 ${tag}`)
    await field.press('Escape')
    await expect(titleButton(page, renamed)).toBeFocused()
    expect(again).toBe(false)
  })

  /*
   * 서버는 `400 { code: 'validation_failed', message: '입력을 확인해 주세요.', detail: '세션 이름은 200자까지입니다.' }` 를 준다.
   * 예전 코딩 세션은 `.message`(카탈로그 문구)를 써 «입력을 확인해 주세요.» 만 띄웠다 — 무엇을 고쳐야 하는지 모른다(2026-10-24 이 시험이 잡았다).
   * 이제 오류 줄은 전부 `errorText`(detail 이 있으면 detail)다 — 문서 세션과 같다. 기획서 §5 오류 「서버 사정 그대로」.
   */
  test('서버가 막으면 오류 줄에 서버 사정이 그대로 보인다 — 너무 긴 이름은 «세션 이름은 200자까지입니다.» (§5 오류)', async ({ page, api, tag }) => {
    const { session } = await freshCodeSession(api.member, tag, `긴 이름 ${tag}`)
    await openSession(page, 'code-session', session.id, session.title)

    await titleButton(page, session.title).click()
    const field = page.getByRole('textbox', { name: '세션 이름 바꾸기', exact: true })
    await field.fill('ㄱ'.repeat(201))
    const patched = waitForApi(page, 'PATCH', `/api/sessions/${session.id}`)
    await field.press('Enter')
    expect(await (await patched).json()).toMatchObject({ detail: '세션 이름은 200자까지입니다.' })
    await expect(page.getByRole('alert').filter({ hasText: '세션 이름은 200자까지입니다.' })).toBeVisible()
    await expect(page.getByRole('alert').filter({ hasText: '입력을 확인해 주세요.' })).toHaveCount(0)
    await expect(titleButton(page, session.title)).toBeVisible()
  })

  test('머리줄 에픽 칩을 누르면 에픽 화면의 그 에픽으로 간다 (§2 이탈 · §4-6)', async ({ page, api, tag }) => {
    const { epic, session } = await freshCodeSession(api.member, tag, `에픽 칩 ${tag}`)
    await openSession(page, 'code-session', session.id, session.title)
    const chip = page.getByRole('link', { name: epic.title, exact: true })
    await expect(chip).toHaveAttribute('href', `#/epics?epic=${epic.id}`)
    await chip.click()
    await expectSurface(page, 'epics')
    await expect(page).toHaveURL(new RegExp(`#/epics\\?epic=${epic.id}`))
  })

  test('앞 세션의 폴더를 이어받으면 중립 안내 줄(status)이, 서버가 막으면 빨강 오류 줄(alert)이 따로 선다 — «바꾸기» 는 로컬 접근 관리로 (§9-13 · §4-11 · §8)', async ({ page, api, tag }) => {
    const epic = await freshEpic(api.member, tag, '이어받기')
    const before = await api.member.createCodeSession({ epicId: epic.id, title: `앞 세션 ${tag}` })
    const folder = `/tmp/waggle-g4-이어받기-${tag}`
    await api.member.ok('POST', `/api/sessions/${before.id}/grants`, { path: folder, mode: 'write', tier: 'work' })

    await gotoSurface(page, 'code-session')
    await newSessionButton(page).click()
    const start = startRegion(page)
    await pickEpic(page, start, epic.title)
    // 이 에픽에서 앞서 쓰던 폴더가 미리 채워진다 — 다시 찾아 들어가지 않는다
    await expect(start.getByText(folder, { exact: true })).toBeVisible()
    await expect(changeFolderButton(start)).toBeVisible()
    await expect(folderInput(start)).toHaveCount(0)
    await expect(start.getByText(SEND_HINT, { exact: true })).toBeVisible()

    const grantWrites = trackGrantWrites(page)
    const input = `이어서 해 줘 ${tag}`
    const turn = await (async () => {
      await composer(page).fill(input)
      await composer(page).press('Enter')
      return turnItem(page, input)
    })()

    const notice = page.getByRole('status').filter({ hasText: '앞 세션의 폴더를 그대로 이어받았습니다.' })
    await expect(notice).toBeVisible()
    await expect(notice).toContainText(folder)
    // 물려받은 폴더와 같은 폴더다 — 화면이 폴더를 다시 걸거나 거두지 않는다
    expect(grantWrites).toEqual([])
    await expect(folderChip(page, folder)).toBeVisible()
    // 폴더가 있으니 이번엔 «앱이 없다» 로 끝난다(무엇이 문제인지 말한다)
    await expect(turn.getByText(`${NO_BROKER}`, { exact: true })).toBeVisible({ timeout: 30_000 })

    // 서버가 막는 일 — 너무 긴 이름 → 오류 줄(빨강, role=alert). 안내 줄과 섞이지 않는다.
    await titleButton(page, input).click()
    const field = page.getByRole('textbox', { name: '세션 이름 바꾸기', exact: true })
    await field.fill('ㄱ'.repeat(201))
    await field.press('Enter')
    const error = page.getByRole('alert').filter({ hasText: '세션 이름은 200자까지입니다.' })
    await expect(error).toBeVisible()
    await expect(notice).toBeVisible()
    await expect(error).not.toContainText('이어받았습니다')
    await expect(notice).not.toContainText('200자')

    await error.getByRole('button', { name: '닫기', exact: true }).click()
    await expect(error).toHaveCount(0)
    await expect(notice).toBeVisible()

    await notice.getByRole('button', { name: '바꾸기', exact: true }).click()
    await expect(notice).toHaveCount(0)
    const info = pane(page, '정보')
    await expect(info.getByRole('heading', { name: '로컬 접근 관리', exact: true })).toBeVisible()
    await expect(info.getByText(folder, { exact: true })).toBeVisible()
  })

  /* 고칠 폴더는 하나다 — 물려받은 것과 다른 곳을 골랐으면 물려받은 것을 거두고 건다(`code-session.tsx` start). */
  test('물려받은 폴더와 다른 폴더를 고르면 물려받은 것을 거두고 새 폴더를 건다 — 이어받았다는 안내 줄은 뜨지 않는다 (§9-13 · §4-11)', async ({ page, api, tag }) => {
    const epic = await freshEpic(api.member, tag, '폴더 바꿔 시작')
    const before = await api.member.createCodeSession({ epicId: epic.id, title: `앞 세션 ${tag}` })
    const old = `/tmp/waggle-g4-옛폴더-${tag}`
    const folder = `/tmp/waggle-g4-새폴더-${tag}`
    await grantFolder(api.member, before.id, old)

    await gotoSurface(page, 'code-session')
    await newSessionButton(page).click()
    const start = startRegion(page)
    await pickEpic(page, start, epic.title)
    await expect(start.getByText(old, { exact: true })).toBeVisible()
    await changeFolderButton(start).click()
    await expect(folderInput(start)).toHaveValue(old)
    await pickStartFolder(start, folder)
    await expect(start.getByText(old, { exact: true })).toHaveCount(0)

    const grantWrites = trackGrantWrites(page)
    const made = waitForApi(page, 'POST', '/api/sessions')
    const granted = waitForApi(page, 'POST', /^\/api\/sessions\/[^/]+\/grants$/)
    const input = `다른 폴더에서 해 줘 ${tag}`
    await composer(page).fill(input)
    await composer(page).press('Enter')
    const created = await (await made).json()
    expect((await granted).request().postDataJSON()).toEqual({ path: folder, mode: 'write', tier: 'work' })
    // 물려받은 편집 폴더를 먼저 거두고(DELETE) 새 폴더를 건다(POST)
    expect(grantWrites).toEqual(['DELETE', 'POST'])

    await expect(titleButton(page, input)).toBeVisible()
    await expect(folderChip(page, folder)).toBeVisible()
    await expect(page.getByRole('status').filter({ hasText: '앞 세션의 폴더를 그대로 이어받았습니다.' })).toHaveCount(0)
    const grants = await api.member.ok<Array<{ path: string; tier: string }>>('GET', `/api/sessions/${created.id}/grants`)
    expect(grants.filter((g) => g.tier === 'work').map((g) => g.path)).toEqual([folder])
    // 앞 세션의 폴더는 그대로다 — 새 세션에 딸려 온 것만 거뒀다
    const kept = await api.member.ok<Array<{ path: string; tier: string }>>('GET', `/api/sessions/${before.id}/grants`)
    expect(kept.filter((g) => g.tier === 'work').map((g) => g.path)).toEqual([old])
  })
})

test.describe('코딩 세션 — 판', () => {
  test('판 토글 다섯 — 누르면 오른쪽 판이 열리고(aria-pressed · region) 다시 누르면 닫힌다. 판이 열려도 대화는 그대로이고, 웹에서 안 되는 판은 그렇다고 말한다 (§9-4 · §7 · §8 · §5 저하)', async ({ page, api, tag }) => {
    const { session } = await freshCodeSession(api.member, tag, `판 ${tag}`)
    const input = `판을 열어도 남는 말 ${tag}`
    await runCodeTurn(api.member, session.id, input)
    await openSession(page, 'code-session', session.id, session.title)
    const bubble = page.getByText(input, { exact: true })
    await expect(bubble).toBeVisible()

    // 판 토글은 «판» 이라는 이름의 묶음이다(§7) — 다섯
    await expect(page.getByRole('group', { name: '판', exact: true }).getByRole('button')).toHaveCount(5)
    // 처음에는 정보 판이 열려 있다
    await expect(page.getByRole('button', { name: '정보 판 닫기', exact: true })).toHaveAttribute('aria-pressed', 'true')
    for (const label of ['변경', '파일', '브라우저', '터미널']) {
      await expect(page.getByRole('button', { name: `${label} 판 열기`, exact: true })).toHaveAttribute('aria-pressed', 'false')
    }

    const checks: Record<string, (p: ReturnType<typeof pane>) => Promise<void>> = {
      변경: async (p) => {
        for (const h of ['반영을 기다리는 편집', '복원 지점', 'git']) await expect(p.getByRole('heading', { name: h, exact: true })).toBeVisible()
        await expect(p.getByText('반영을 기다리는 편집이 없습니다.', { exact: true })).toBeVisible()
        await expect(p.getByText('변경을 반영하기 직전 상태가 자동으로 저장됩니다.', { exact: true })).toBeVisible()
        await expect(p.getByText('git 상태를 읽지 못했습니다.', { exact: true })).toBeVisible()
      },
      파일: async (p) => {
        await expect(p.getByRole('textbox', { name: '파일 좁히기', exact: true })).toBeVisible()
        await expect(p.getByText('앱이 붙어 있지 않거나 승인된 폴더가 없습니다.', { exact: true })).toBeVisible()
        await expect(p.getByText('왼쪽에서 파일을 고르면 여기 펼쳐집니다. 읽기 전용입니다.', { exact: true })).toBeVisible()
      },
      브라우저: async (p) => {
        await expect(p.getByText('공유 브라우저는 데스크탑 앱에서만 열립니다.', { exact: true })).toBeVisible()
        await expect(p.getByText('브라우저는 이 컴퓨터에서 뜹니다.', { exact: true })).toBeVisible()
        // 연동이 없으면 컨트롤을 그리지 않는다(비활성 버튼도 없다)
        await expect(p.getByRole('textbox', { name: '주소' })).toHaveCount(0)
        await expect(p.getByRole('button', { name: 'AI에 넘기기' })).toHaveCount(0)
      },
      터미널: async (p) => {
        await expect(p.getByRole('heading', { name: '실행 중', exact: true })).toBeVisible()
        await expect(p.getByText('실행 중인 명령이 없습니다.', { exact: true })).toBeVisible()
        await expect(p.getByText('오래 도는 명령은 대화를 막지 않습니다.', { exact: true })).toBeVisible()
      },
      정보: async (p) => {
        for (const h of ['지금 이 이슈', 'AI 가 읽는 것', '코드 색인', '로컬 접근']) await expect(p.getByRole('heading', { name: h, exact: true })).toBeVisible()
        await expect(p.getByRole('textbox', { name: '이어가기 메모', exact: true })).toBeVisible()
        await expect(p.getByText('아직 없습니다. 고르면 그 이슈를 먼저 읽습니다.', { exact: true })).toBeVisible()
        await expect(p.getByText('승인된 폴더가 없습니다.', { exact: true })).toBeVisible()
        await expect(p.getByText(WEB_BROKER, { exact: true })).toBeVisible()
        await expect(p.getByText('아직 만들지 않음', { exact: true })).toBeVisible()
      },
    }

    for (const label of ['변경', '파일', '브라우저', '터미널', '정보']) {
      // 정보 판은 이미 열려 있다 — 먼저 닫았다가 다시 연다
      if (label === '정보') {
        await expect(page.getByRole('region', { name: /판$/ })).toHaveCount(0)
      }
      await page.getByRole('button', { name: `${label} 판 열기`, exact: true }).click()
      const p = pane(page, label)
      await expect(p).toBeVisible()
      await expect(p.getByRole('heading', { name: label, exact: true, level: 2 })).toBeVisible()
      await expect(page.getByRole('button', { name: `${label} 판 닫기`, exact: true })).toHaveAttribute('aria-pressed', 'true')
      await expect(page.getByRole('region', { name: /판$/ })).toHaveCount(1)
      await checks[label](p)
      // 대화는 판에 덮이지 않는다
      await expect(bubble).toBeVisible()
      await expect(composer(page)).toBeVisible()

      await page.getByRole('button', { name: `${label} 판 닫기`, exact: true }).click()
      await expect(p).toHaveCount(0)
      await expect(page.getByRole('button', { name: `${label} 판 열기`, exact: true })).toHaveAttribute('aria-pressed', 'false')
      await expect(bubble).toBeVisible()
    }
  })

  test('정보 판의 «로컬 접근 관리» → 승인된 폴더 · 제외 규칙 · 차단 기록이 서고, «뒤로» 로 정보로 돌아온다 (§9-12 · §4-40)', async ({ page, api, tag }) => {
    const { session } = await freshCodeSession(api.member, tag, `로컬 접근 ${tag}`)
    await openSession(page, 'code-session', session.id, session.title)

    const info = await openAccess(page)
    await expect(info.getByText('승인된 폴더 밖은 읽지도 고치지도 못합니다.', { exact: true })).toBeVisible()
    for (const h of ['승인된 폴더', '제외 규칙', '차단 기록']) await expect(info.getByRole('heading', { name: h, exact: true })).toBeVisible()
    await expect(info.getByText('승인된 폴더가 없습니다.', { exact: true })).toBeVisible()
    await expect(info.getByText('차단된 접근이 없습니다.', { exact: true })).toBeVisible()
    await expect(info.getByText('막힌 접근은 여기 남습니다.', { exact: true })).toBeVisible()
    // 브라우저에는 OS 의 폴더 고르기 창이 없다 — 경로를 적는 칸만 서고 «폴더 선택» 단추는 그리지 않는다(데스크탑 전용)
    await expect(info.getByRole('textbox', { name: '폴더 경로', exact: true })).toHaveAttribute('placeholder', FOLDER_PLACEHOLDER)
    await expect(pickFolderButton(info)).toHaveCount(0)
    // 기본 제외 규칙은 «기본» 으로 서고 뺄 수 없다
    await expect(info.getByText('기본', { exact: true }).first()).toBeVisible()
    await expect(info.getByRole('button', { name: '*.pem 제외 해제' })).toHaveCount(0)

    await info.getByRole('button', { name: '뒤로', exact: true }).click()
    await expect(info.getByRole('heading', { name: '로컬 접근 관리', exact: true })).toHaveCount(0)
    await expect(info.getByRole('heading', { name: '지금 이 이슈', exact: true })).toBeVisible()
    await expect(info.getByRole('button', { name: '로컬 접근 관리', exact: true })).toBeVisible()
  })

  test('폴더가 없으면 머리줄 «작업 폴더 없음» 칩이 로컬 접근 관리로 데려간다 — 거기서 폴더를 승인하면 폴더 칩이 경고와 함께 서고(앱이 없다) 띠가 걷힌다. 읽기 전용으로 · 편집 허용 · 해제 (§9-3 · §4-7·41 · §5 저하 «앱 끊김»)', async ({ page, api, tag }) => {
    const { session } = await freshCodeSession(api.member, tag, `폴더 승인 ${tag}`)
    const folder = `/tmp/waggle-g4-${tag}`
    await openSession(page, 'code-session', session.id, session.title)

    // 편집 폴더가 없다 — 칩이 없으면 정보 판을 열고 한 번 더 눌러야 했다. 경고 칩이 바로 데려간다
    await expect(needFolderBand(page)).toBeVisible()
    await noFolderChip(page).click()
    const info = pane(page, '정보')
    await expect(info.getByRole('heading', { name: '로컬 접근 관리', exact: true })).toBeVisible()

    await info.getByRole('textbox', { name: '폴더 경로', exact: true }).fill(folder)
    await expect(info.getByRole('combobox', { name: /^권한/ })).toHaveValue('work')
    const granted = waitForApi(page, 'POST', `/api/sessions/${session.id}/grants`)
    await info.getByRole('button', { name: '폴더 승인', exact: true }).click()
    expect((await granted).request().postDataJSON()).toEqual({ path: folder, mode: 'write', tier: 'work' })

    const grantRow = info.getByRole('listitem').filter({ hasText: folder })
    await expect(grantRow).toBeVisible()
    await expect(grantRow.getByText('편집 가능', { exact: true })).toBeVisible()

    // 머리줄 폴더 칩 — 앱이 없으니 경고, 사유는 칩의 제목(title)에. 고칠 폴더가 생겼으니 «작업 폴더 없음» 과 띠는 걷힌다
    const chip = folderChip(page, folder)
    await expect(chip).toBeVisible()
    await expect(chip).toHaveAttribute('title', WEB_BROKER)
    await expect(noFolderChip(page)).toHaveCount(0)
    await expect(needFolderBand(page)).toHaveCount(0)

    // 읽기 전용으로 → 칩이 사라지고(고칠 폴더가 없다) 띠와 «작업 폴더 없음» 이 돌아온다. 정보에 «읽기 전용입니다…»
    const patched = waitForApi(page, 'PATCH', /^\/api\/grants\/[^/]+$/)
    await grantRow.getByRole('button', { name: '읽기 전용으로', exact: true }).click()
    expect((await patched).request().postDataJSON()).toEqual({ mode: 'read' })
    await expect(grantRow.getByText('읽기 전용', { exact: true })).toBeVisible()
    await expect(grantRow.getByRole('button', { name: '편집 허용', exact: true })).toBeVisible()
    await expect(chip).toHaveCount(0)
    await expect(noFolderChip(page)).toBeVisible()
    await expect(needFolderBand(page)).toBeVisible()
    await info.getByRole('button', { name: '뒤로', exact: true }).click()
    await expect(info.getByText(`읽기 전용입니다. 정보 판의 '로컬 접근 관리'에서 편집을 허용하세요.`, { exact: true })).toBeVisible()
    await expect(info.getByText('읽기 전용 1개', { exact: true })).toBeVisible()

    // 편집 허용 → 칩이 돌아온다. 칩을 누르면 로컬 접근 관리로
    await openAccess(page)
    await grantRow.getByRole('button', { name: '편집 허용', exact: true }).click()
    await expect(chip).toBeVisible()
    await expect(needFolderBand(page)).toHaveCount(0)
    await info.getByRole('button', { name: '뒤로', exact: true }).click()
    await expect(info.getByText(folder, { exact: true })).toBeVisible() // 요약의 편집 폴더 줄
    await chip.click()
    await expect(info.getByRole('heading', { name: '로컬 접근 관리', exact: true })).toBeVisible()

    // 해제
    const revoked = waitForApi(page, 'DELETE', /^\/api\/grants\/[^/]+$/)
    await grantRow.getByRole('button', { name: '해제', exact: true }).click()
    expect((await revoked).ok()).toBe(true)
    await expect(info.getByText('승인된 폴더가 없습니다.', { exact: true })).toBeVisible()
    await expect(chip).toHaveCount(0)
    await expect(noFolderChip(page)).toBeVisible()
  })

  /*
   * 예전에는 폴더 없는 세션에 말을 보내면 턴이 «승인된 폴더가 없습니다…» 로 실패한 뒤에야 폴더를 정할 수 있었다.
   * 이제 보내기 전에 막는다 — 입력 위 띠에서 폴더를 고르면 편집 폴더로 걸리고(POST …/grants) 그때부터 보낼 수 있다.
   */
  test('편집 폴더가 없는 세션은 보내기 전에 막는다 — 띠 · «작업 폴더 없음» 칩이 서고 «보내기» 는 비활성, Enter 로도 나가지 않는다. 띠에서 폴더를 고르면 걸리고 띠가 사라진다 (§5 오류 · §4-7)', async ({ page, api, tag }) => {
    const { session } = await freshCodeSession(api.member, tag, `폴더 없음 ${tag}`)
    const folder = `/tmp/waggle-g4-띠-${tag}`
    await openSession(page, 'code-session', session.id, session.title)

    await expect(noFolderChip(page)).toBeVisible()
    await expect(needFolderBand(page)).toBeVisible()
    await expect(folderInput(page)).toHaveAttribute('placeholder', FOLDER_PLACEHOLDER)
    await expect(pickFolderButton(page)).toBeDisabled()

    // 말을 적어도 보낼 수 없다 — 단추는 꺼져 있고 Enter 도 턴을 만들지 않는다
    const input = `폴더 없이 고쳐 줘 ${tag}`
    let turns = 0
    page.on('request', (r) => { if (r.method() === 'POST' && new URL(r.url()).pathname === `/api/sessions/${session.id}/turns`) turns += 1 })
    await composer(page).fill(input)
    await expect(sendButton(page)).toBeDisabled()
    await composer(page).press('Enter')

    // 띠에서 경로를 적고 Enter — 편집 폴더로 걸린다
    const granted = waitForApi(page, 'POST', `/api/sessions/${session.id}/grants`)
    await folderInput(page).fill(folder)
    await expect(pickFolderButton(page)).toBeEnabled()
    await folderInput(page).press('Enter')
    const res = await granted
    expect(res.ok()).toBe(true)
    expect(res.request().postDataJSON()).toEqual({ path: folder, mode: 'write', tier: 'work' })

    await expect(needFolderBand(page)).toHaveCount(0)
    await expect(noFolderChip(page)).toHaveCount(0)
    await expect(folderInput(page)).toHaveCount(0)
    await expect(folderChip(page, folder)).toBeVisible()
    // 아까 누른 Enter 는 아무것도 보내지 않았다 — 적은 말이 칸에 그대로 있고, 이제 보낼 수 있다
    expect(turns).toBe(0)
    await expect(composer(page)).toHaveValue(input)
    await expect(sendButton(page)).toBeEnabled()

    const turn = await send(page, input)
    await expect(turn.getByText('실패', { exact: true })).toBeVisible({ timeout: 30_000 })
    await expect(turn.getByText(`${NO_BROKER}`, { exact: true })).toBeVisible()
    expect(turns).toBe(1)
  })

  /*
   * 예전 「턴이 실패하면 무엇이 문제인지 말한다」 는 읽기 전용 폴더뿐인 세션에 보내 «승인된 폴더가 읽기 전용입니다…» 로 끝나는 턴을 봤다.
   * 그 길은 이제 화면에서 막힌다(고칠 폴더가 없다 → 띠). 띠에서 같은 폴더를 고르면 새로 걸지 않고 편집 가능으로 올린다(PATCH).
   */
  test('읽기 전용으로 승인해 둔 폴더뿐이어도 보내기 전에 막는다 — 띠에서 그 폴더를 고르면 편집 가능으로 올리고(PATCH), 그 뒤 턴은 «앱이 켜져 있어야» 로 끝난다 (§5 오류 · 턴 이유 줄)', async ({ page, api, tag }) => {
    const { session } = await freshCodeSession(api.member, tag, `읽기 전용뿐 ${tag}`)
    const folder = `/tmp/waggle-g4-읽기-${tag}`
    const grant = await api.member.ok<{ id: string }>('POST', `/api/sessions/${session.id}/grants`, { path: folder, mode: 'read', tier: 'reference' })
    await openSession(page, 'code-session', session.id, session.title)

    // 읽기 전용 폴더는 고칠 폴더가 아니다 — 머리줄에 폴더 칩 대신 «작업 폴더 없음», 입력 위에 띠
    await expect(noFolderChip(page)).toBeVisible()
    await expect(folderChip(page, folder)).toHaveCount(0)
    await expect(needFolderBand(page)).toBeVisible()
    await expect(pane(page, '정보').getByText(`읽기 전용입니다. 정보 판의 '로컬 접근 관리'에서 편집을 허용하세요.`, { exact: true })).toBeVisible()
    const input = `읽기 전용에서 고쳐 줘 ${tag}`
    await composer(page).fill(input)
    await expect(sendButton(page)).toBeDisabled()

    const grantWrites = trackGrantWrites(page)
    const patched = waitForApi(page, 'PATCH', `/api/grants/${grant.id}`)
    await folderInput(page).fill(folder)
    await pickFolderButton(page).click()
    const res = await patched
    expect(res.ok()).toBe(true)
    expect(res.request().postDataJSON()).toEqual({ mode: 'write' })
    // 같은 폴더를 하나 더 걸지 않는다
    expect(grantWrites).toEqual(['PATCH'])

    await expect(needFolderBand(page)).toHaveCount(0)
    await expect(noFolderChip(page)).toHaveCount(0)
    await expect(folderChip(page, folder)).toBeVisible()
    const grants = await api.member.ok<Array<{ id: string; path: string; mode: string; tier: string }>>('GET', `/api/sessions/${session.id}/grants`)
    expect(grants).toHaveLength(1)
    expect(grants[0]).toMatchObject({ id: grant.id, path: folder, mode: 'write', tier: 'work' })

    const turn = await send(page, input)
    await expect(turn.getByText('실패', { exact: true })).toBeVisible({ timeout: 30_000 })
    await expect(turn.getByText(`${NO_BROKER}`, { exact: true })).toBeVisible()
    await expect(turn.getByText(/승인된 폴더가 읽기 전용입니다/)).toHaveCount(0)
  })

  test('제외 규칙을 더하면 칩으로 서고, × 로 뺀다 — 이미 있는 규칙이면 그렇게 말한다 (§4-41)', async ({ page, api, tag }) => {
    const { session } = await freshCodeSession(api.member, tag, `제외 규칙 ${tag}`)
    await openSession(page, 'code-session', session.id, session.title)
    const info = await openAccess(page)

    const pattern = `g4-${tag}/**`
    await info.getByRole('textbox', { name: '제외 규칙 추가', exact: true }).fill(pattern)
    const added = waitForApi(page, 'POST', '/api/grants/exclusions')
    await info.getByRole('button', { name: '추가', exact: true }).click()
    expect((await added).request().postDataJSON()).toEqual({ sessionId: session.id, pattern })
    const remove = info.getByRole('button', { name: `${pattern} 제외 해제`, exact: true })
    await expect(remove).toBeVisible()
    await expect(info.getByRole('textbox', { name: '제외 규칙 추가', exact: true })).toHaveValue('')

    // 같은 규칙을 Enter 로 한 번 더 — 조용히 넘기지 않는다
    await info.getByRole('textbox', { name: '제외 규칙 추가', exact: true }).fill(pattern)
    await info.getByRole('textbox', { name: '제외 규칙 추가', exact: true }).press('Enter')
    await expect(info.getByText(`${pattern}: 이미 등록된 규칙입니다.`, { exact: true })).toBeVisible()

    const removed = waitForApi(page, 'DELETE', '/api/grants/exclusions')
    await remove.click()
    expect((await removed).ok()).toBe(true)
    await expect(remove).toHaveCount(0)
  })

  test('정보 판 «AI 가 읽는 것» — 실린 이슈를 펴 원문으로 가고, 참조 문서를 고정·해제한다. 맥락 크기는 숫자로 (§4-37·38 · AGENTS 팀 문서 맥락)', async ({ page, api, tag }) => {
    const epic = await freshEpic(api.member, tag, '읽는 것')
    const a = await api.member.createIssue({ type: 'task', title: `실린 이슈 가 ${tag}`, epicId: epic.id })
    await api.member.createIssue({ type: 'task', title: `실린 이슈 나 ${tag}`, epicId: epic.id })
    // 팀 문서는 올리는 순간 AI 가 읽는다 — 승인을 기다리지 않는다
    const doc = await publishTeamDoc(api.member, { title: `코딩 참조 문서 ${tag}`, content: `# 규칙\n코딩 세션 시험 ${tag}`, epicId: epic.id })
    // 세션을 열 때 에픽의 이슈가 맥락에 실린다 — 이슈를 먼저 만든다
    const session = await api.member.createCodeSession({ epicId: epic.id, title: `읽는 것 ${tag}` })
    await openSession(page, 'code-session', session.id, session.title)

    const info = pane(page, '정보')
    await expect(info.getByText('이 에픽과 전체 공통의 팀 문서만 읽습니다.', { exact: true })).toBeVisible()
    await expect(info.getByText(/^팀 문서 \d+$/)).toBeVisible()
    await expect(info.getByText(/토큰 \(어림\)$/)).toBeVisible()

    const issues = info.getByRole('button', { name: '이슈 2', exact: true })
    await expect(issues).toHaveAttribute('aria-expanded', 'false')
    await issues.click()
    await expect(issues).toHaveAttribute('aria-expanded', 'true')
    const link = info.getByRole('link', { name: `${a.key} ${a.title}`, exact: true })
    await expect(link).toHaveAttribute('href', `#/issue?key=${a.key}`)

    // 참조 문서 고정 — 문서 세션과 같은 조각
    await info.getByRole('button', { name: '고정', exact: true }).click()
    const box = info.getByRole('checkbox', { name: new RegExp(escapeRegExp(doc.title)) })
    const put = waitForApi(page, 'PUT', `/api/sessions/${session.id}/docs`)
    await box.click()
    expect((await put).ok()).toBe(true)
    await expect(info.getByText('고정 1건, 나머지는 요청에 맞는 것', { exact: true })).toBeVisible()
    await expect(box).toBeChecked()
    await info.getByRole('button', { name: '고정 해제', exact: true }).click()
    await expect(info.getByText(/^\d+건 중 요청에 맞는 것$/)).toBeVisible()

    await link.click()
    await expectSurface(page, 'issue')
  })

  test('이어가기 메모 — 적고 칸을 떠나면 저장되고, 다시 열어도 남아 있다 (§4-42)', async ({ page, api, tag }) => {
    const { session } = await freshCodeSession(api.member, tag, `메모 ${tag}`)
    await openSession(page, 'code-session', session.id, session.title)

    const note = pane(page, '정보').getByRole('textbox', { name: '이어가기 메모', exact: true })
    await note.fill(`다음엔 착지 분기부터 ${tag}`)
    const saved = waitForApi(page, 'POST', `/api/sessions/${session.id}/resume-note`)
    await note.press('Tab')
    expect((await saved).request().postDataJSON()).toEqual({ note: `다음엔 착지 분기부터 ${tag}` })

    await page.reload()
    await expect(pane(page, '정보').getByRole('textbox', { name: '이어가기 메모', exact: true })).toHaveValue(`다음엔 착지 분기부터 ${tag}`)
    await expect(pane(page, '정보').getByText('다음 세션에서 이어갈 지점을 적어 둡니다.', { exact: true })).toBeVisible()
  })

  /*
   * 앱이 없으면 서버의 «다시 색인» 은 `{ state: 'none', reason: '데스크탑 앱이 연결되어 있어야 색인을 만들 수 있습니다.' }` 를
   * 돌려준다(`code-index.service.ts` offline()). 예전 화면은 `error` 칸만 읽어 «색인 실패 — 원인 미상» 을 띄웠다(2026-10-24 이 시험이 잡았다).
   * 이제 `reason` 을 그대로 옮긴다 — 기획서 §5 «서버 사정 그대로».
   */
  test('«다시 색인» 이 안 되면 서버가 준 이유를 그대로 보인다 — «원인 미상» 이 아니다 (§4-39 · §5 저하)', async ({ page, api, tag }) => {
    const { session } = await freshCodeSession(api.member, tag, `색인 ${tag}`)
    await openSession(page, 'code-session', session.id, session.title)

    const info = pane(page, '정보')
    const rebuilt = waitForApi(page, 'POST', `/api/sessions/${session.id}/index/rebuild`)
    await info.getByRole('button', { name: '다시 색인', exact: true }).click()
    expect(await (await rebuilt).json()).toMatchObject({ reason: '데스크탑 앱이 연결되어 있어야 색인을 만들 수 있습니다.' })
    await expect(info.getByRole('button', { name: '다시 색인', exact: true })).toBeEnabled()
    await expect(info.getByText('색인 실패: 데스크탑 앱이 연결되어 있어야 색인을 만들 수 있습니다.', { exact: true })).toBeVisible()
    await expect(info.getByText(/원인 미상/)).toHaveCount(0)
  })
})

test.describe('코딩 세션 — 입력 줄', () => {
  test('입력 줄의 승인 방식 — 계획 모드를 켜면 띠가 뜨고, 자동 승인으로 바꾸면 띠가 사라진다. 목록(listbox)은 ↑↓ · Enter · Esc 로 다룬다 (§9-8 · §4-31 · §8)', async ({ page, api, tag }) => {
    const { session } = await freshCodeSession(api.member, tag, `모드 고르기 ${tag}`)
    await openSession(page, 'code-session', session.id, session.title)
    await expect(page.getByText(PLAN_BAND, { exact: true })).toHaveCount(0)

    // 마우스로 계획 모드
    await modePicker(page).click()
    const modes = page.getByRole('listbox', { name: '승인 방식' })
    // 고른 것 앞의 ✓ 는 낭독에서 빠지는 장식이라 글자 비교는 끝을 맞춘다
    await expect(modes.getByRole('option')).toHaveText([/매번 묻기$/, /자동 승인: 파일 쓰기$/, /권한 무시: 묻지 않고 전부 실행$/, /계획 모드: 쓰기 도구 제외$/])
    await expect(modes.getByRole('option', { name: '매번 묻기', exact: true })).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByText(MODE_NOTE, { exact: true })).toBeVisible()
    let patched = waitForApi(page, 'PATCH', `/api/sessions/${session.id}`)
    await modes.getByRole('option', { name: '계획 모드: 쓰기 도구 제외', exact: true }).click()
    expect((await patched).request().postDataJSON()).toEqual({ autoApprove: false, planMode: true, bypassPermissions: false })
    await expect(page.getByText(PLAN_BAND, { exact: true })).toBeVisible()
    await expect(modePicker(page)).toContainText('계획 모드: 쓰기 도구 제외')
    await expect(modePicker(page)).toBeFocused()

    // Esc 는 고르지 않고 닫는다
    await page.keyboard.press('ArrowDown')
    await expect(modes).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(modes).toHaveCount(0)
    await expect(modePicker(page)).toBeFocused()
    await expect(modePicker(page)).toContainText('계획 모드')

    // 키보드로 자동 승인 — ↓ 로 펴면 지금 것(계획 모드)에 서 있다. ↑ 두 번이 자동 승인(사이에 «권한 무시» 가 있다 — 지나가기만 한다)
    await page.keyboard.press('ArrowDown')
    // 목록이 포커스를 받은 뒤에 옮긴다 — 그 전에 누른 ↑ 는 버튼이 받는다(사람 손보다 빠른 시험만의 경합)
    await expect(modes).toBeFocused()
    await expect(modes.getByRole('option', { name: '계획 모드: 쓰기 도구 제외', exact: true })).toHaveAttribute('aria-selected', 'true')
    await page.keyboard.press('ArrowUp')
    await expect(modes).toHaveAttribute('aria-activedescendant', /-2$/)
    await page.keyboard.press('ArrowUp')
    await expect(modes).toHaveAttribute('aria-activedescendant', /-1$/)
    patched = waitForApi(page, 'PATCH', `/api/sessions/${session.id}`)
    await page.keyboard.press('Enter')
    expect((await patched).request().postDataJSON()).toEqual({ autoApprove: true, planMode: false, bypassPermissions: false })
    await expect(page.getByText(PLAN_BAND, { exact: true })).toHaveCount(0)
    await expect(modePicker(page)).toContainText('자동 승인: 파일 쓰기')
  })

  test('지금 이 이슈 — 고르면 칩과 정보 판에 그 이슈가 서고, «가리키지 않기» 로 비운다. 후보는 이 에픽의 이슈다 (§9-9 · §4-32 · §7)', async ({ page, api, tag }) => {
    const epic = await freshEpic(api.member, tag, '지금 이 이슈')
    const issue = await api.member.createIssue({ type: 'task', title: `가리킬 이슈 ${tag}`, epicId: epic.id })
    const session = await api.member.createCodeSession({ epicId: epic.id, title: `지금 이 이슈 ${tag}` })
    await openSession(page, 'code-session', session.id, session.title)

    const picker = issuePicker(page)
    await expect(picker).toHaveAccessibleName('지금 이 이슈: 고르기')
    await picker.click()
    const list = page.getByRole('listbox', { name: '지금 이 이슈' })
    const option = list.getByRole('option', { name: `${issue.key} ${issue.title}`, exact: true })
    await expect(option).toBeVisible()
    // 아직 가리키는 것이 없으면 «가리키지 않기» 는 없다
    await expect(list.getByRole('option', { name: '가리키지 않기' })).toHaveCount(0)
    let patched = waitForApi(page, 'PATCH', `/api/sessions/${session.id}`)
    await option.click()
    expect((await patched).request().postDataJSON()).toEqual({ currentIssueId: issue.id })
    await expect(picker).toHaveAccessibleName(`지금 이 이슈: ${issue.key}`)
    const info = pane(page, '정보')
    // 링크 이름은 «키 제목» — 둘 사이가 띄워져 읽힌다(예전엔 «WGL-1제목» 으로 붙었다)
    await expect(info.getByRole('link', { name: `${issue.key} ${issue.title}`, exact: true })).toHaveAttribute('href', `#/issue?key=${issue.key}`)

    // «닫기» 는 고르지 않고 닫는다
    await picker.click()
    await expect(list.getByRole('option', { name: `${issue.key} ${issue.title}`, exact: true })).toHaveAttribute('aria-selected', 'true')
    await page.getByRole('button', { name: '닫기', exact: true }).click()
    await expect(list).toHaveCount(0)
    await expect(picker).toHaveAccessibleName(`지금 이 이슈: ${issue.key}`)

    await picker.click()
    patched = waitForApi(page, 'PATCH', `/api/sessions/${session.id}`)
    await list.getByRole('option', { name: '가리키지 않기', exact: true }).click()
    expect((await patched).request().postDataJSON()).toEqual({ currentIssueId: null })
    await expect(picker).toHaveAccessibleName('지금 이 이슈: 고르기')
    await expect(info.getByText('아직 없습니다. 고르면 그 이슈를 먼저 읽습니다.', { exact: true })).toBeVisible()
  })

  test('키보드만으로 g → a · «새 세션» → 에픽 고르기 → 작업 폴더 → 보내기 → 판 토글까지 간다 — 세션 행은 ↑↓ 로 옮긴다 (§9-15 · §8 · §4-2)', async ({ page, api, tag }) => {
    const epic = await freshEpic(api.member, tag, '키보드')
    await gotoSurface(page, 'today')
    await page.keyboard.press('g')
    await page.keyboard.press('a')
    await expectSurface(page, 'code-session')

    await tabTo(page, newSessionButton(page), { max: 120 })
    await page.keyboard.press('Enter')
    const start = startRegion(page)
    await expect(composer(page)).toBeFocused()

    const epicButton = start.getByRole('button', { name: /^에픽/ })
    await page.keyboard.press('Shift+Tab')
    await expect(epicButton).toBeFocused()
    await page.keyboard.press('ArrowDown')
    const list = page.getByRole('listbox', { name: '에픽' })
    await expect(list).toBeFocused()
    const labels = await list.getByRole('option').allTextContents()
    const target = labels.findIndex((l) => l.includes(epic.title))
    expect(target).toBeGreaterThanOrEqual(0)
    const active = Number((await list.getAttribute('aria-activedescendant'))?.split('-').pop())
    for (let i = 0; i < Math.abs(target - active); i++) await page.keyboard.press(target > active ? 'ArrowDown' : 'ArrowUp')
    await page.keyboard.press('Enter')
    await expect(epicButton).toContainText(`에픽: ${epic.title}`)

    // 작업 폴더 — 에픽 고르기 바로 앞 칸이다(빈 칸의 «폴더 선택» 은 꺼져 있어 건너뛴다). 경로를 치고 Enter 로 정한다
    const folder = `/tmp/waggle-g4-키보드-${tag}`
    await expect(folderInput(start)).toHaveValue('')
    await page.keyboard.press('Shift+Tab')
    await expect(folderInput(start)).toBeFocused()
    await page.keyboard.type(folder)
    await page.keyboard.press('Enter')
    await expect(start.getByText(folder, { exact: true })).toBeVisible()
    await expect(changeFolderButton(start)).toBeVisible()

    // 적는 칸이 사라진 자리에서 Tab 으로 입력까지 — «폴더 변경» · 에픽 고르기를 지난다
    await tabTo(page, composer(page), { max: 120 })
    const input = `키보드로 연 코딩 세션 ${tag}`
    await page.keyboard.type(input)
    await page.keyboard.press('Enter')
    const turn = turnItem(page, input)
    await expect(turn.getByText(`${NO_BROKER}`, { exact: true })).toBeVisible({ timeout: 30_000 })
    await expect(composer(page)).toBeFocused()

    // 판 토글 — Tab 으로 닿아 Enter 로 닫고 다시 연다
    const infoToggle = page.getByRole('button', { name: '정보 판 닫기', exact: true })
    await tabTo(page, infoToggle, { back: true, max: 40 })
    await page.keyboard.press('Enter')
    await expect(pane(page, '정보')).toHaveCount(0)
    await expect(page.getByRole('button', { name: '정보 판 열기', exact: true })).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(pane(page, '정보')).toBeVisible()

    // 세션 행 ↑↓ — 처음부터 Tab 으로 지금 연 세션 행에 닿아, 아래로 갔다가 돌아온다
    await page.reload()
    const row = sessionRow(page, input)
    await tabTo(page, row, { max: 120 })
    await page.keyboard.press('ArrowDown')
    await expect(row).not.toBeFocused()
    expect(await page.evaluate(() => document.activeElement?.hasAttribute('data-session-row'))).toBe(true)
    await page.keyboard.press('ArrowUp')
    await expect(row).toBeFocused()
    await expect(rail(page)).toBeVisible()
  })
})
