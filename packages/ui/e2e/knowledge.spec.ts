import type { Page } from '@playwright/test'
import {
  dialog,
  gotoSurface,
  liveRegions,
  openFromRail,
  publishTeamDoc,
  waitForApi,
} from './fixtures.ts'
import {
  test,
  expect,
  docBadge,
  docFile,
  editDocBody,
  fileDoc,
  openDoc,
} from './helpers/g3.ts'

/**
 * `knowledge` — 팀 문서. 화면 `src/screens/knowledge.tsx`.
 *
 * **승인 절차가 없어졌다(2026-11).** 문서는 올릴 때 자리를 고른다 — 개인 문서 / 팀 문서. 팀 문서는 올리거나 저장하는
 * 순간 게시본이 서고 전원의 AI 세션에 들어간다. 검토 요청 · 승인 · 반려 · 검토 요청 취소 · 수정본 버리기 · 승인본과 대조는
 * 화면에도 서버에도 없다 — 그 시험들(「검토 요청 · 승인 · 반려」 · 「검토 요청 취소 (K-1)」 · 「수정본 · 대조」)은 지웠다.
 *
 * 출처 → 시험
 *  - 화면 코드 `knowledge.tsx` 의 문구(«개인 문서로 올렸습니다.» · «저장했습니다. 팀에 반영됐습니다.» · «팀 문서로 올렸습니다. 이제 …» ·
 *    «개인 문서로 돌렸습니다. 이제 나만 봅니다.» · «…문서를 삭제했습니다.» 등)를 글자 그대로 단언한다.
 *    ⚠ 기획서 `docs-v2/06-screens/knowledge.md` 는 아직 검토 요청 취소(K-1)만 적고 있다 — 새 화면의 §7 문구는 기획서에 없다(보고함).
 *  - `docs-v2/02-ux/SURFACES.md` §3.9 가운데 남은 것(목록 · 상태 배지 · md 편집 · 소속 에픽 · 파일 · 저장 이력) → 「목록」 · 「올리기」 · 「고치기」 ·
 *    「자리 바꾸기」 · 「저장 이력」 · 「삭제」 · 「파일」
 *  - 서버 `apps/server/src/modules/knowledge/doc.service.ts`
 *      올릴 때 자리를 고른다 · 팀 문서는 그 자리에서 게시본          → 「올리기」 1·2
 *      파일이 곧 문서다(제목은 파일 이름에서 · 본문은 파일에서 읽은 글) → 「올리기」 4·5·6 · 「파일」 1
 *      팀 문서는 저장하면 바로 새 게시본                            → 「고치기」 2 · 「저장 이력」 2
 *      자리 바꾸기는 작성자만(아니면 403)                           → 「자리 바꾸기」 4
 *      삭제 — 작성자, 팀 문서면 팀장·관리자도                        → 「삭제」
 *  - 권한 — 남의 개인 문서는 목록에도 상세에도 없다 / 작성자가 아니면 자리 바꾸기 단추가 그려지지 않는다.
 *
 * 데이터 — 문서는 전부 **워커마다 하나 만든 G3 에픽**에 넣는다(`helpers/g3.ts` `g3Epic`). 「전체 공통」 팀 문서는
 * 다른 시험의 AI 맥락에 실린다 — 「전체 공통」 으로 두는 것은 개인 문서뿐이다. 목록 단언은 `tag` 로 찾은 줄만 본다.
 *
 * 자동화하지 못한 것
 *  - «아직 문서가 없습니다.» 빈 상태 — 같은 프로젝트를 다른 시험이 함께 써서 문서 0건을 만들 수 없다.
 *    응답을 비워 그리는 것까지만 본다(「목록」 마지막).
 *  - AI 요약(팀 문서로 저장할 때 한 번 읽기)의 내용 — 스텁 답이라 무엇이 적혀야 맞는지 정할 수 없다. «AI 요약» 칸이 서는 것까지만.
 *  - 파일 요약(worker) 이 끝난 뒤의 모습 — 첨부 표면(attachment) 시험의 몫이다. 파일 카드 · 딸린 파일 목록에 뜨는 것까지만 본다.
 *  - pdf · docx · pptx · xlsx 에서 글 꺼내기와 «파일이 길어 앞부분만 본문으로 읽었습니다» — 격리 실행기가 꺼낸다. 글 파일과 그림으로만 본다.
 *  - 파일 이름을 눌러 원본 내려받기 — 브라우저의 내려받기 창까지는 보지 않는다. 링크의 주소(`/api/attachments/:id`)까지만.
 *  - «팀에 반영되지 않은 수정본입니다.» 띠 — 승인 절차가 있던 때 남은 수정본에만 선다. 지금 API 로는 그 상태를 만들 수 없다.
 *  - 저장 이력의 «반려» 줄 · «사유 보기» — 옛 기록(`doc.rejected`)에만 있다. 반려하는 길이 없어 새로 만들 수 없다.
 */

/** 누른 뒤 안내 줄 — 낭독 영역(되면 `status`, 안 되면 `alert`) 안의 그 글. */
const note = (page: Page, text: string) => liveRegions(page).getByText(text, { exact: true })
/** 글로 쓴 문서의 본문 칸. 파일로 올린 문서는 이름이 다르다(`fileBody`). */
const body = (page: Page) => page.getByRole('textbox', { name: '본문', exact: true })
const fileBody = (page: Page) => page.getByRole('textbox', { name: '파일에서 읽은 글', exact: true })
const aside = (page: Page) => page.getByRole('complementary')
/** 문서 한 장의 제목 — 눌러 고치는 단추다(`h1` 이 단추 안에 있다). 이름은 제목 그대로. */
const docTitle = (page: Page, title: string) => page.getByRole('button', { name: title, exact: true })
const uploadButton = (page: Page) => page.getByRole('button', { name: '문서 올리기', exact: true })
const saveButton = (page: Page) => page.getByRole('button', { name: '저장', exact: true })
const toTeam = (page: Page) => page.getByRole('button', { name: '팀 문서로 올리기', exact: true })
const toPersonal = (page: Page) => page.getByRole('button', { name: '개인 문서로 돌리기', exact: true })
const deleteButton = (page: Page) => page.getByRole('button', { name: '삭제', exact: true })
/** 목록의 한 줄 — 제목 단추가 든 줄. */
const rowOf = (page: Page, title: string) =>
  page.getByRole('row').filter({ has: page.getByRole('button', { name: title, exact: true }) })
/** 문서 한 장의 보기 탭(«본문» · «저장 이력»). */
const viewTab = (page: Page, name: string) =>
  page.getByRole('navigation', { name: '문서 보기' }).getByRole('button', { name, exact: true })

/** 1×1 PNG — 글을 꺼낼 수 없는 파일. */
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64')

test.describe('팀 문서 — 목록', () => {
  test('레일 «팀 문서» 로 들어가면 제목·설명·«문서 올리기» 와 다섯 칸 표가 있다 — 상태 거르개는 전체 · 팀 문서 · 개인 문서 셋 (SURFACES §3.9)', async ({ page, api, tag, g3Epic }) => {
    await api.member.createDoc({ title: `목록 시험 ${tag}`, content: '본문', epicId: g3Epic.id })
    await page.goto('/')
    await openFromRail(page, 'knowledge')

    await expect(page.getByRole('heading', { level: 1, name: '팀 문서', exact: true })).toBeVisible()
    await expect(page.getByText('팀 문서는 전원의 AI 세션에 들어갑니다. 개인 문서는 나만 봅니다.', { exact: true })).toBeVisible()
    await expect(uploadButton(page)).toBeEnabled()
    for (const h of ['제목', '상태', '소속 에픽', '고친 날', '작성']) {
      await expect(page.getByRole('columnheader', { name: h, exact: true })).toBeVisible()
    }
    // 상태 거르개 셋 — 「전체 N」 이 눌린 채로 시작한다.
    await expect(page.getByRole('button', { name: /^전체 \d+$/ })).toHaveAttribute('aria-pressed', 'true')
    for (const chip of [/^팀 문서 \d+$/, /^개인 문서 \d+$/]) {
      await expect(page.getByRole('button', { name: chip })).toHaveAttribute('aria-pressed', 'false')
    }
    // 「검토 중」 은 없어진 상태다 — 거르개에도 없다.
    await expect(page.getByRole('button', { name: /^검토 중/ })).toHaveCount(0)
  })

  test('찾기 — 제목·본문에 든 말로 찾고, 본문에서 맞으면 어디서 맞았는지 한 줄을 붙인다. 없는 말이면 «…» 을 찾지 못했습니다', async ({ page, api, tag, g3Epic }) => {
    const byTitle = await api.member.createDoc({ title: `찾기 제목 ${tag}`, content: '평범한 본문', epicId: g3Epic.id })
    const byBody = await api.member.createDoc({ title: '제목에는 꼬리표가 없음', content: `본문에만 있는 말 본문표식${tag}`, epicId: g3Epic.id })
    await gotoSurface(page, 'knowledge')

    const search = page.getByRole('textbox', { name: '팀 문서 찾기' })
    await search.fill(tag)
    await expect(page.getByRole('button', { name: byTitle.title, exact: true })).toBeVisible()

    await search.fill(`본문표식${tag}`)
    const row = rowOf(page, byBody.title)
    await expect(row).toHaveCount(1)
    await expect(row).toContainText(`본문 · `)
    await expect(page.getByRole('button', { name: byTitle.title, exact: true })).toHaveCount(0)

    await search.fill(`없는말${tag}`)
    await expect(page.getByText(`«없는말${tag}» 을 찾지 못했습니다.`, { exact: true })).toBeVisible()
  })

  test('상태 거르개로 거른다 — 단추의 수는 거른 결과를 세고, 배지는 글자로도 말한다 (SURFACES §3.9 상태 배지)', async ({ page, api, tag, g3Epic }) => {
    const personal = await api.member.createDoc({ title: `거르개 개인 ${tag}`, content: '하나', epicId: g3Epic.id })
    const team = await publishTeamDoc(api.member, { title: `거르개 팀 ${tag}`, content: '둘', epicId: g3Epic.id })
    await gotoSurface(page, 'knowledge')
    await page.getByRole('textbox', { name: '팀 문서 찾기' }).fill(tag)

    await expect(page.getByRole('button', { name: '전체 2', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: '개인 문서 1', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: '팀 문서 1', exact: true })).toBeVisible()

    await page.getByRole('button', { name: '팀 문서 1', exact: true }).click()
    await expect(page.getByRole('button', { name: '팀 문서 1', exact: true })).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByRole('button', { name: team.title, exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: personal.title, exact: true })).toHaveCount(0)
    // 배지는 색만이 아니라 글자로도 말한다.
    await expect(rowOf(page, team.title).getByText('팀 문서', { exact: true })).toBeVisible()

    await page.getByRole('button', { name: '개인 문서 1', exact: true }).click()
    await expect(page.getByRole('button', { name: personal.title, exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: team.title, exact: true })).toHaveCount(0)
    await expect(rowOf(page, personal.title).getByText('개인 문서', { exact: true })).toBeVisible()

    await page.getByRole('button', { name: '전체 2', exact: true }).click()
    await expect(page.getByRole('button', { name: personal.title, exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: team.title, exact: true })).toBeVisible()
  })

  test('소속 에픽으로 거른다 — 에픽 문서와 «전체 공통» 문서가 갈린다', async ({ page, api, tag, g3Epic }) => {
    const inEpic = await api.member.createDoc({ title: `에픽 안 ${tag}`, content: '가', epicId: g3Epic.id })
    // 개인 문서라 남의 AI 맥락에 실리지 않는다 — 「전체 공통」 쪽 줄로만 쓴다.
    const common = await api.member.createDoc({ title: `공통 ${tag}`, content: '나' })
    await gotoSurface(page, 'knowledge')
    await page.getByRole('textbox', { name: '팀 문서 찾기' }).fill(tag)
    await expect(page.getByRole('button', { name: inEpic.title, exact: true })).toBeVisible()

    await expect(rowOf(page, inEpic.title)).toContainText(g3Epic.title)
    await expect(rowOf(page, common.title)).toContainText('전체 공통')

    const epicSelect = page.getByRole('combobox', { name: '소속 에픽' })
    await epicSelect.selectOption({ label: g3Epic.title })
    await expect(rowOf(page, inEpic.title)).toBeVisible()
    await expect(rowOf(page, common.title)).toHaveCount(0)

    await epicSelect.selectOption({ label: '전체 공통' })
    await expect(rowOf(page, common.title)).toBeVisible()
    await expect(rowOf(page, inEpic.title)).toHaveCount(0)
  })

  test('남의 개인 문서는 목록에도 없고, 주소로 열어도 서버가 내주지 않는다', async ({ page, api, tag, g3Epic }) => {
    const leads = await api.lead.createDoc({ title: `팀장 초안 ${tag}`, content: '비공개', epicId: g3Epic.id })
    await gotoSurface(page, 'knowledge')
    await page.getByRole('textbox', { name: '팀 문서 찾기' }).fill(tag)
    await expect(page.getByText(`«${tag}» 을 찾지 못했습니다.`, { exact: true })).toBeVisible()

    const r = await api.member.call('GET', `/api/docs/${leads.id}`)
    expect(r.status).toBe(404)
  })

  /*
   * 알림의 «→» 로 지워진(볼 수 없는) 문서를 열던 길. 예전에는 사유를 적어 두고도 «불러오는 중입니다.» 에서 멈췄다
   * (2026-10-24 이 시험이 잡았고 고쳤다 — `knowledge.tsx` DocDetail 의 `!doc` 자리).
   */
  test('볼 수 없는(사라진) 문서를 주소로 열면 «대상이 사라졌습니다.» 를 말하고 «← 팀 문서» 로 돌아간다 — «불러오는 중» 에 멈추지 않는다', async ({ page, api, tag, g3Epic }) => {
    const leads = await api.lead.createDoc({ title: `안 보이는 초안 ${tag}`, content: '비공개', epicId: g3Epic.id })
    const failed = waitForApi(page, 'GET', `/api/docs/${leads.id}`)
    await gotoSurface(page, 'knowledge', { doc: leads.id })
    expect((await failed).status()).toBe(404)
    await expect(note(page, '대상이 사라졌습니다.')).toBeVisible()
    await expect(page.getByText('불러오는 중입니다.', { exact: true })).toHaveCount(0)
    await page.getByRole('button', { name: '← 팀 문서', exact: true }).click()
    await expect(page.getByRole('heading', { level: 1, name: '팀 문서', exact: true })).toBeVisible()
  })

  test('목록을 못 받으면 사유와 «다시 시도» — 누르면 다시 받는다', async ({ page }) => {
    let fail = true
    await page.route('**/api/docs', (route) => (fail && route.request().method() === 'GET'
      ? route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ code: 'internal', message: '알 수 없는 오류입니다.' }) })
      : route.fallback()))
    await gotoSurface(page, 'knowledge')
    await expect(page.getByText('알 수 없는 오류입니다.', { exact: true })).toBeVisible()

    fail = false
    const again = waitForApi(page, 'GET', '/api/docs')
    await page.getByRole('button', { name: '다시 시도', exact: true }).click()
    expect((await again).ok()).toBe(true)
    await expect(page.getByRole('columnheader', { name: '제목', exact: true })).toBeVisible()
  })

  test('서버가 끊기면 «오프라인» 띠가 뜨고 «문서 올리기» 가 잠긴다', async ({ page }) => {
    await page.route('**/api/docs', (route) => route.abort('connectionrefused'))
    await gotoSurface(page, 'knowledge')
    await expect(page.getByText('오프라인 — 마지막으로 받은 내용입니다.', { exact: true })).toBeVisible()
    await expect(uploadButton(page)).toBeDisabled()
  })

  test('문서가 하나도 없으면 «아직 문서가 없습니다.» 와 만드는 법 한 줄 — «문서 올리기» 가 빈 화면에도 하나 더 선다', async ({ page }) => {
    await page.route('**/api/docs', (route) => (route.request().method() === 'GET'
      ? route.fulfill({ status: 200, contentType: 'application/json', body: '[]' })
      : route.fallback()))
    await gotoSurface(page, 'knowledge')
    await expect(page.getByText('아직 문서가 없습니다.', { exact: true })).toBeVisible()
    await expect(page.getByText('파일을 올리거나 글로 써서 문서를 만듭니다.', { exact: true })).toBeVisible()
    // 머리줄 것 하나 + 빈 화면 것 하나 — 머리줄 단추를 찾아 올라가지 않는다.
    await expect(uploadButton(page)).toHaveCount(2)
  })
})

test.describe('팀 문서 — 올리기', () => {
  test('«문서 올리기» → 올릴 곳(기본 «개인 문서») · 제목 · 본문 · 소속 에픽 → «올리기» 하면 개인 문서가 생기고 바로 열린다', async ({ page, api, me, tag, g3Epic }) => {
    await gotoSurface(page, 'knowledge')
    await uploadButton(page).click()
    const d = dialog(page, '문서 올리기')
    await expect(d).toBeVisible()

    // 올릴 곳 — 개인 문서가 골라진 채로 선다. 자리마다 누가 보는지 한 줄.
    const place = d.getByRole('group', { name: '올릴 곳' })
    await expect(place.getByRole('radio', { name: /^개인 문서/ })).toBeChecked()
    await expect(place.getByRole('radio', { name: /^팀 문서/ })).not.toBeChecked()
    await expect(place.getByText('나만 봅니다.', { exact: true })).toBeVisible()
    await expect(place.getByText('팀 전원이 보고, 전원의 AI 세션에 들어갑니다.', { exact: true })).toBeVisible()
    await expect(d.getByText('파일을 끌어다 놓거나 눌러서 선택하세요', { exact: true })).toBeVisible()
    await expect(d.getByText('올린 파일이 곧 문서가 됩니다 · 한 건에 10MB 까지', { exact: true })).toBeVisible()

    // 파일도 제목도 없으면 올릴 것이 없다.
    const submit = d.getByRole('button', { name: '올리기', exact: true })
    await expect(submit).toBeDisabled()
    const title = `글로 쓴 문서 ${tag}`
    const content = `# 개요\n글로 쓴 본문 ${tag}`
    await d.getByLabel('제목', { exact: true }).fill(title)
    await d.getByLabel('본문', { exact: true }).fill(content)
    await d.getByLabel('소속 에픽', { exact: true }).selectOption({ label: g3Epic.title })
    await expect(d.getByText('에픽을 고르면 그 에픽의 세션에서만 씁니다.', { exact: true })).toBeVisible()

    const created = waitForApi(page, 'POST', '/api/docs')
    await submit.click()
    const res = await created
    expect(res.ok()).toBe(true)
    expect(res.request().postDataJSON()).toEqual({ title, epicId: g3Epic.id, state: 'personal', content })

    await expect(docTitle(page, title)).toBeVisible()
    await expect(note(page, '개인 문서로 올렸습니다.')).toBeVisible()
    await expect(docBadge(page).getByText('개인 문서', { exact: true })).toBeVisible()
    await expect(body(page)).toHaveValue(content)
    await expect(toTeam(page)).toBeEnabled()
    await expect(aside(page).getByRole('combobox', { name: '소속 에픽', exact: true })).toHaveValue(g3Epic.id)
    await expect(aside(page)).toContainText(me!.user.name)
    await expect(aside(page)).toContainText('마지막 저장')
    await expect(aside(page).getByText('딸린 파일이 없습니다.', { exact: true })).toBeVisible()
    // 개인 문서는 AI 가 읽지 않는다 — 게시본도 «AI 요약» 칸도 없다.
    await expect(aside(page).getByText('AI 요약', { exact: true })).toHaveCount(0)
    const made = await api.member.getDoc((await res.json()).id)
    expect(made.state).toBe('personal')
    expect(made.currentSnapshotId).toBeNull()
  })

  test('올릴 곳을 «팀 문서» 로 고르고 올리면 그 자리에서 팀 문서가 된다 — 게시본이 서고 팀장에게도 보인다. 목록을 에픽으로 걸러 두면 그 에픽이 미리 골라져 있다', async ({ page, pageAs, api, tag, g3Epic }) => {
    await gotoSurface(page, 'knowledge')
    // 「전체 공통」 팀 문서는 남의 AI 맥락에 실린다 — G3 에픽으로 걸러 두고 올린다.
    await page.getByRole('combobox', { name: '소속 에픽' }).selectOption({ label: g3Epic.title })
    await uploadButton(page).click()
    const d = dialog(page, '문서 올리기')
    await expect(d.getByLabel('소속 에픽', { exact: true })).toHaveValue(g3Epic.id)

    await d.getByRole('group', { name: '올릴 곳' }).getByRole('radio', { name: /^팀 문서/ }).check()
    const title = `바로 팀 문서 ${tag}`
    await d.getByLabel('제목', { exact: true }).fill(title)
    await d.getByLabel('본문', { exact: true }).fill(`# 개요\n팀에 바로 나가는 본문 ${tag}`)

    const created = waitForApi(page, 'POST', '/api/docs')
    await d.getByRole('button', { name: '올리기', exact: true }).click()
    const res = await created
    expect(res.ok()).toBe(true)
    expect(res.request().postDataJSON()).toMatchObject({ title, epicId: g3Epic.id, state: 'team' })
    const made = await res.json()

    await expect(docTitle(page, title)).toBeVisible()
    await expect(note(page, '팀 문서로 올렸습니다.')).toBeVisible()
    await expect(docBadge(page).getByText('팀 문서', { exact: true })).toBeVisible()
    await expect(toPersonal(page)).toBeEnabled()
    await expect(toTeam(page)).toHaveCount(0)
    await expect(page.getByText('저장하면 바로 팀에 반영됩니다.', { exact: true })).toBeVisible()
    await expect(aside(page).getByText('AI 요약', { exact: true })).toBeVisible()

    // 승인을 기다리지 않는다 — 올린 순간 게시본이 있고, 팀장이 연다.
    const now = await api.member.getDoc(made.id)
    expect(now.state).toBe('team')
    expect(now.currentSnapshotId).toBeTruthy()
    expect(now.approvedBody).toBe(now.body)
    const lead = await pageAs('lead')
    await openDoc(lead, made.id)
    await expect(docTitle(lead, title)).toBeVisible()
    await expect(docBadge(lead).getByText('팀 문서', { exact: true })).toBeVisible()
  })

  test('«문서 올리기» 의 «취소» 는 아무것도 만들지 않고 닫는다', async ({ page, api, tag }) => {
    await gotoSurface(page, 'knowledge')
    await uploadButton(page).click()
    const d = dialog(page, '문서 올리기')
    await d.getByLabel('제목', { exact: true }).fill(`취소할 문서 ${tag}`)
    await d.getByRole('button', { name: '취소', exact: true }).click()
    await expect(d).toHaveCount(0)
    const found = await api.member.ok<any[]>('GET', `/api/docs?q=${encodeURIComponent(`취소할 문서 ${tag}`)}`)
    expect(found).toHaveLength(0)
  })

  test('파일로 올리면 그 파일이 문서가 된다 — 제목은 파일 이름에서, 본문은 파일에서 읽은 글. 문서 위에 파일 카드가 서고 목록 줄에 파일 이름이 붙는다', async ({ page, api, tag, g3Epic }) => {
    const filename = `배포-절차-${tag}.md`
    const text = `# 배포 절차\n화요일에 배포한다 ${tag}\n`
    await gotoSurface(page, 'knowledge')
    await uploadButton(page).click()
    const d = dialog(page, '문서 올리기')
    const submit = d.getByRole('button', { name: '올리기', exact: true })
    await expect(submit).toBeDisabled()

    await d.getByLabel('문서로 올릴 파일', { exact: true }).setInputFiles({ name: filename, mimeType: 'text/markdown', buffer: Buffer.from(text, 'utf8') })
    await expect(d.getByText(filename, { exact: true })).toBeVisible()
    await expect(d).toContainText('· 이 파일이 문서가 됩니다')
    // 파일을 고르면 글로 쓰는 칸은 사라지고, 제목은 비워 둬도 된다(파일 이름이 제목이 된다).
    await expect(d.getByLabel('본문', { exact: true })).toHaveCount(0)
    await expect(d.getByLabel('제목', { exact: true })).toHaveAttribute('placeholder', `배포-절차-${tag}`)
    await expect(submit).toBeEnabled()
    await d.getByLabel('소속 에픽', { exact: true }).selectOption({ label: g3Epic.title })

    const created = waitForApi(page, 'POST', '/api/docs')
    await submit.click()
    const res = await created
    expect(res.ok()).toBe(true)
    const sent = res.request().postDataJSON()
    expect(sent).toMatchObject({ state: 'personal', epicId: g3Epic.id, file: { filename, mimeType: 'text/markdown', contentBase64: Buffer.from(text, 'utf8').toString('base64') } })
    expect(sent).not.toHaveProperty('content')
    const made = await res.json()
    expect(made.file).toEqual({ filename, readable: true, partial: false })

    // 제목은 파일 이름에서 확장자를 뗀 것.
    await expect(docTitle(page, `배포-절차-${tag}`)).toBeVisible()
    await expect(note(page, '개인 문서로 올렸습니다.')).toBeVisible()
    // 파일 카드 — 파일 이름은 원본으로 가는 링크다.
    const now = await api.member.getDoc(made.id)
    await expect(page.getByRole('link', { name: filename, exact: true })).toHaveAttribute('href', `/api/attachments/${now.file.id}`)
    await expect(page.getByText('이 파일이 문서입니다. 파일 이름을 누르면 원본을 엽니다.', { exact: true })).toBeVisible()
    await expect(page.getByLabel('파일 바꾸기', { exact: true })).toBeEnabled()
    // 본문은 파일에서 읽은 글이다 — 칸의 이름도 그렇게 말한다.
    await expect(body(page)).toHaveCount(0)
    await expect(fileBody(page)).toHaveValue(new RegExp(`화요일에 배포한다 ${tag}`))
    // 문서 자체인 파일은 «딸린 파일» 에 다시 서지 않는다.
    await expect(aside(page).getByText('딸린 파일이 없습니다.', { exact: true })).toBeVisible()
    expect(now.title).toBe(`배포-절차-${tag}`)
    expect(now.body).toContain(`화요일에 배포한다 ${tag}`)

    // 목록 — 제목 아래 무슨 파일인지.
    await page.getByRole('button', { name: '← 팀 문서', exact: true }).click()
    await page.getByRole('textbox', { name: '팀 문서 찾기' }).fill(tag)
    await expect(rowOf(page, `배포-절차-${tag}`)).toContainText(filename)
  })

  test('파일을 골랐다가 «파일 빼기» 를 누르면 글로 쓰는 칸이 돌아온다 — 제목이 없으면 다시 올릴 수 없다', async ({ page, tag }) => {
    await gotoSurface(page, 'knowledge')
    await uploadButton(page).click()
    const d = dialog(page, '문서 올리기')
    await d.getByLabel('문서로 올릴 파일', { exact: true }).setInputFiles({ name: `뺄-파일-${tag}.txt`, mimeType: 'text/plain', buffer: Buffer.from('뺄 파일\n', 'utf8') })
    await expect(d.getByText(`뺄-파일-${tag}.txt`, { exact: true })).toBeVisible()
    await expect(d.getByRole('button', { name: '올리기', exact: true })).toBeEnabled()

    await d.getByRole('button', { name: '파일 빼기', exact: true }).click()
    await expect(d.getByText(`뺄-파일-${tag}.txt`, { exact: true })).toHaveCount(0)
    await expect(d.getByText('파일을 끌어다 놓거나 눌러서 선택하세요', { exact: true })).toBeVisible()
    await expect(d.getByLabel('본문', { exact: true })).toBeVisible()
    await expect(d.getByRole('button', { name: '올리기', exact: true })).toBeDisabled()
  })

  test('글을 읽을 수 없는 파일(그림)도 문서가 된다 — 올린 뒤 «이 파일에서는 글을 읽지 못했습니다 — AI 는 파일 요약으로 압니다.» 를 말하고 본문은 빈다', async ({ page, tag, g3Epic }) => {
    const filename = `화면-캡처-${tag}.png`
    await gotoSurface(page, 'knowledge')
    await uploadButton(page).click()
    const d = dialog(page, '문서 올리기')
    await d.getByLabel('문서로 올릴 파일', { exact: true }).setInputFiles({ name: filename, mimeType: 'image/png', buffer: PNG })
    await d.getByLabel('소속 에픽', { exact: true }).selectOption({ label: g3Epic.title })

    const created = waitForApi(page, 'POST', '/api/docs')
    await d.getByRole('button', { name: '올리기', exact: true }).click()
    const res = await created
    expect(res.ok()).toBe(true)
    expect((await res.json()).file).toMatchObject({ filename, readable: false })

    await expect(docTitle(page, `화면-캡처-${tag}`)).toBeVisible()
    // 조용히 넘기지 않는다 — 무엇을 못 읽었는지 올린 자리에서 말한다.
    await expect(note(page, '개인 문서로 올렸습니다. 이 파일에서는 글을 읽지 못했습니다 — AI 는 파일 요약으로 압니다.')).toBeVisible()
    await expect(page.getByRole('link', { name: filename, exact: true })).toBeVisible()
    await expect(fileBody(page)).toHaveValue('')
    await expect(fileBody(page)).toHaveAttribute('placeholder', '이 파일에서는 글을 읽지 못했습니다.')
  })

  test('마우스 없이 — «문서 올리기» 에서 Enter, 제목을 치고 Tab 으로 본문 · 소속 에픽 · «취소» 를 지나 «올리기» 에서 Enter', async ({ page, tag }) => {
    await gotoSurface(page, 'knowledge')
    await uploadButton(page).focus()
    await page.keyboard.press('Enter')
    const d = dialog(page, '문서 올리기')
    await expect(d.getByLabel('제목', { exact: true })).toBeFocused()
    await page.keyboard.type(`키보드 문서 ${tag}`)
    await page.keyboard.press('Tab') // 본문
    await expect(d.getByLabel('본문', { exact: true })).toBeFocused()
    await page.keyboard.type(`키보드로 친 본문 ${tag}`)
    await page.keyboard.press('Tab') // 소속 에픽
    await expect(d.getByLabel('소속 에픽', { exact: true })).toBeFocused()
    await page.keyboard.press('Tab') // 취소
    await page.keyboard.press('Tab') // 올리기
    await expect(d.getByRole('button', { name: '올리기', exact: true })).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(docTitle(page, `키보드 문서 ${tag}`)).toBeVisible()
    await expect(body(page)).toHaveValue(`키보드로 친 본문 ${tag}`)
  })
})

test.describe('팀 문서 — 고치기', () => {
  test('개인 문서 본문을 고치면 «저장하지 않은 변경이 있습니다.» — «저장» 하면 «저장했습니다.» 이고 서버에 남는다. «되돌리기» 는 저장된 글로 돌린다', async ({ page, api, tag, g3Epic }) => {
    const doc = await api.member.createDoc({ title: `고칠 문서 ${tag}`, content: '첫 줄', epicId: g3Epic.id })
    await openDoc(page, doc.id)
    await expect(body(page)).toHaveValue('첫 줄')
    await expect(saveButton(page)).toBeDisabled()
    await expect(page.getByRole('button', { name: '되돌리기', exact: true })).toHaveCount(0)

    // 되돌리기 — 친 글을 버리고 저장된 글로.
    await body(page).fill('버릴 글')
    await expect(page.getByText('저장하지 않은 변경이 있습니다.', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: '되돌리기', exact: true }).click()
    await expect(body(page)).toHaveValue('첫 줄')
    await expect(page.getByText('저장하지 않은 변경이 있습니다.', { exact: true })).toHaveCount(0)
    await expect(saveButton(page)).toBeDisabled()

    await body(page).fill(`첫 줄\n둘째 줄 ${tag}`)
    await expect(page.getByText('저장하지 않은 변경이 있습니다.', { exact: true })).toBeVisible()
    const saved = waitForApi(page, 'PATCH', `/api/docs/${doc.id}`)
    await saveButton(page).click()
    expect((await saved).ok()).toBe(true)
    await expect(note(page, '저장했습니다.')).toBeVisible()
    await expect(page.getByText('저장하지 않은 변경이 있습니다.', { exact: true })).toHaveCount(0)
    const after = await api.member.getDoc(doc.id)
    expect(after.body).toBe(`첫 줄\n둘째 줄 ${tag}`)
    // 개인 문서는 저장해도 팀에 나가지 않는다.
    expect(after.currentSnapshotId).toBeNull()
  })

  test('팀 문서는 저장하면 바로 팀에 나간다 — «저장했습니다. 팀에 반영됐습니다.» 이고 게시본이 새 판으로 선다', async ({ page, api, tag, g3Epic }) => {
    const doc = await publishTeamDoc(api.member, { title: `바로 반영 ${tag}`, content: `# 개요\n첫 판 ${tag}`, epicId: g3Epic.id })
    const before = await api.member.getDoc(doc.id)
    await openDoc(page, doc.id)
    await expect(docBadge(page).getByText('팀 문서', { exact: true })).toBeVisible()
    await expect(page.getByText('저장하면 바로 팀에 반영됩니다.', { exact: true })).toBeVisible()
    await expect(saveButton(page)).toBeDisabled()
    // 승인 절차가 있던 때의 자리는 없다.
    for (const name of ['변경 승인 요청', '수정본 버리기', '승인본', '검토 요청 취소']) {
      await expect(page.getByRole('button', { name, exact: true })).toHaveCount(0)
    }

    const next = `# 개요\n둘째 판 ${tag}`
    await body(page).fill(next)
    const saved = waitForApi(page, 'PATCH', `/api/docs/${doc.id}`)
    await saveButton(page).click()
    expect((await saved).ok()).toBe(true)
    await expect(note(page, '저장했습니다. 팀에 반영됐습니다.')).toBeVisible()
    await expect(page.getByText('저장하지 않은 변경이 있습니다.', { exact: true })).toHaveCount(0)
    await expect(body(page)).toHaveValue(next)

    const after = await api.member.getDoc(doc.id)
    expect(after.state).toBe('team')
    expect(after.approvedBody).toBe(next)
    expect(after.currentSnapshotId).toBeTruthy()
    expect(after.currentSnapshotId).not.toBe(before.currentSnapshotId)
  })

  test('보는 사이 다른 곳에서 새 판이 저장됐으면 내 저장은 «다른 사람이 먼저 수정했습니다.» 로 막힌다 — 친 글은 칸에 그대로 남는다', async ({ page, api, tag, g3Epic }) => {
    const doc = await api.member.createDoc({ title: `겹친 저장 ${tag}`, content: '첫 줄', epicId: g3Epic.id })
    await openDoc(page, doc.id)
    const typed = `첫 줄\n내가 친 줄 ${tag}`
    await body(page).fill(typed)
    // 보는 사이 다른 곳(다른 창·바깥 도구)에서 새 판이 저장됐다 — 내 저장은 옛 판 위라 서버가 막는다.
    await editDocBody(api.member, doc.id, `다른 곳에서 고친 본문 ${tag}`)

    const saved = waitForApi(page, 'PATCH', `/api/docs/${doc.id}`)
    await saveButton(page).click()
    expect((await saved).status()).toBe(422)
    await expect(note(page, '다른 사람이 먼저 수정했습니다.')).toBeVisible()
    await expect(body(page)).toHaveValue(typed)
    expect((await api.member.getDoc(doc.id)).body).toBe(`다른 곳에서 고친 본문 ${tag}`)
  })

  test('제목을 눌러 고친다 — Enter 는 저장(«제목을 바꿨습니다.»), Esc 는 취소', async ({ page, api, tag, g3Epic }) => {
    const doc = await api.member.createDoc({ title: `옛 제목 ${tag}`, content: '본문', epicId: g3Epic.id })
    await openDoc(page, doc.id)

    const renamed = `새 제목 ${tag}`
    await docTitle(page, doc.title).click()
    const field = page.getByRole('textbox', { name: '문서 제목 바꾸기', exact: true })
    await expect(field).toBeFocused()
    await expect(field).toHaveValue(doc.title)
    await field.fill(renamed)
    const patched = waitForApi(page, 'PATCH', `/api/docs/${doc.id}`)
    await field.press('Enter')
    const res = await patched
    expect(res.ok()).toBe(true)
    expect(res.request().postDataJSON()).toMatchObject({ title: renamed })
    await expect(note(page, '제목을 바꿨습니다.')).toBeVisible()
    await expect(docTitle(page, renamed)).toBeVisible()
    expect((await api.member.getDoc(doc.id)).title).toBe(renamed)

    // Esc — 아무것도 보내지 않고 닫는다.
    let again = false
    page.on('request', (r) => { if (r.method() === 'PATCH' && new URL(r.url()).pathname === `/api/docs/${doc.id}`) again = true })
    await docTitle(page, renamed).click()
    await field.fill(`버릴 제목 ${tag}`)
    await field.press('Escape')
    await expect(field).toHaveCount(0)
    await expect(docTitle(page, renamed)).toBeVisible()
    expect(again).toBe(false)
  })

  test('옆 칸에서 소속 에픽을 바꾼다 — «전체 공통» 으로 옮겼다가 다시 에픽으로 («소속 에픽을 바꿨습니다.»)', async ({ page, api, tag, g3Epic }) => {
    // 개인 문서로 본다 — 「전체 공통」 팀 문서는 남의 AI 맥락에 실린다.
    const doc = await api.member.createDoc({ title: `에픽 옮길 문서 ${tag}`, content: '본문', epicId: g3Epic.id })
    await openDoc(page, doc.id)
    const select = aside(page).getByRole('combobox', { name: '소속 에픽', exact: true })
    await expect(select).toHaveValue(g3Epic.id)

    let patched = waitForApi(page, 'PATCH', `/api/docs/${doc.id}`)
    await select.selectOption({ label: '전체 공통' })
    let res = await patched
    expect(res.ok()).toBe(true)
    expect(res.request().postDataJSON()).toMatchObject({ epicId: null })
    await expect(note(page, '소속 에픽을 바꿨습니다.')).toBeVisible()
    await expect(select).toHaveValue('')
    expect((await api.member.getDoc(doc.id)).epicId).toBeNull()

    patched = waitForApi(page, 'PATCH', `/api/docs/${doc.id}`)
    await select.selectOption({ label: g3Epic.title })
    res = await patched
    expect(res.ok()).toBe(true)
    expect(res.request().postDataJSON()).toMatchObject({ epicId: g3Epic.id })
    await expect(select).toHaveValue(g3Epic.id)
    expect((await api.member.getDoc(doc.id)).epicId).toBe(g3Epic.id)
  })

  test('절이 둘 이상인 팀 문서는 «목차» 가 서고 — 절을 누르면 팀에 나가 있는 판의 그 절을 편다', async ({ page, api, tag, g3Epic }) => {
    const doc = await publishTeamDoc(api.member, { title: `목차 문서 ${tag}`, content: `# 개요\n원래 문장 ${tag}\n\n# 절차\n첫째 단계`, epicId: g3Epic.id })
    await openDoc(page, doc.id)
    await expect(page.getByText('목차', { exact: true })).toBeVisible()

    const section = page.getByRole('button', { name: '절차', exact: true })
    await expect(section).toHaveAttribute('aria-pressed', 'false')
    await section.click()
    await expect(section).toHaveAttribute('aria-pressed', 'true')
    // 그 절의 원문만 편다(본문 칸과 따로). 옆 칸 «AI 요약» 의 핵심어에도 같은 말이 있을 수 있어 원문 칸으로 고른다.
    await expect(page.locator('pre').filter({ hasText: /^첫째 단계$/ })).toBeVisible()
    // 다시 누르면 접는다.
    await section.click()
    await expect(section).toHaveAttribute('aria-pressed', 'false')
    await expect(page.locator('pre').filter({ hasText: /^첫째 단계$/ })).toHaveCount(0)
  })

  /*
   * 화면은 문서를 «뒤에서» 여러 번 다시 읽는다 — AI 요약 «다시 읽기», 요약이 끝날 때까지 4초마다(팀 문서로 저장한 직후 늘 돈다),
   * 파일 요약 기다리기. 예전에는 그때마다 본문 칸을 서버 값으로 덮어 저장하지 않은 수정이 사라졌다(2026-10-24 이 시험이 잡았다).
   * 이제 손대지 않은 칸만 따라간다(`knowledge.tsx` DocDetail 의 base). 이 시험은 사람이 누르는 «다시 읽기» 로 그 길을 결정적으로 밟는다.
   */
  test('고치던 본문은 화면이 뒤에서 문서를 다시 읽어도 지워지지 않는다 — AI 요약 «다시 읽기» 를 눌러도', async ({ page, api, tag, g3Epic }) => {
    const doc = await publishTeamDoc(api.member, { title: `덮이는 본문 ${tag}`, content: `# 개요\n원래 문장 ${tag}\n\n# 절차\n첫째 단계`, epicId: g3Epic.id })
    await openDoc(page, doc.id)
    // 요약이 다 읽혀야 «다시 읽기» 가 선다(읽는 중에는 4초마다 스스로 다시 읽는다 — 같은 결함의 다른 입구).
    const reread = aside(page).getByRole('button', { name: '다시 읽기', exact: true })
    await expect(reread).toBeVisible({ timeout: 45_000 })
    const typed = `${(await api.member.getDoc(doc.id)).body}\n고치는 중인 줄 ${tag}`
    await body(page).fill(typed)
    await expect(page.getByText('저장하지 않은 변경이 있습니다.', { exact: true })).toBeVisible()

    const again = waitForApi(page, 'GET', `/api/docs/${doc.id}`)
    await reread.click()
    await again
    await expect(body(page)).toHaveValue(typed)
    await expect(page.getByText('저장하지 않은 변경이 있습니다.', { exact: true })).toBeVisible()
  })
})

test.describe('팀 문서 — 자리 바꾸기 (개인 ↔ 팀)', () => {
  test('개인 문서의 «팀 문서로 올리기» — 누르면 그 자리에서 팀 문서가 되고 팀장에게 보인다 («팀 문서로 올렸습니다. 이제 전원의 AI 세션에 들어갑니다.»)', async ({ page, api, tag, g3Epic }) => {
    const doc = await api.member.createDoc({ title: `올릴 문서 ${tag}`, content: `# 개요\n팀에 올릴 본문 ${tag}`, epicId: g3Epic.id })
    expect((await api.lead.call('GET', `/api/docs/${doc.id}`)).status).toBe(404)
    await openDoc(page, doc.id)
    await expect(docBadge(page).getByText('개인 문서', { exact: true })).toBeVisible()
    await expect(page.getByText('나만 봅니다.', { exact: true })).toBeVisible()

    const moved = waitForApi(page, 'PATCH', `/api/docs/${doc.id}`)
    await toTeam(page).click()
    const res = await moved
    expect(res.ok()).toBe(true)
    const sent = res.request().postDataJSON()
    expect(sent).toMatchObject({ state: 'team' })
    // 손대지 않은 본문은 다시 보내지 않는다.
    expect(sent).not.toHaveProperty('content')

    await expect(note(page, '팀 문서로 올렸습니다. 이제 전원의 AI 세션에 들어갑니다.')).toBeVisible()
    // 확인 대화상자도, 기다리는 단계도 없다.
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(docBadge(page).getByText('팀 문서', { exact: true })).toBeVisible()
    await expect(toTeam(page)).toHaveCount(0)
    await expect(toPersonal(page)).toBeEnabled()
    await expect(aside(page).getByText('AI 요약', { exact: true })).toBeVisible()

    const after = await api.member.getDoc(doc.id)
    expect(after.state).toBe('team')
    expect(after.currentSnapshotId).toBeTruthy()
    expect((await api.lead.call('GET', `/api/docs/${doc.id}`)).status).toBe(200)
    // 팀장의 «나를 기다리는 것» 에 승인 요청이 생기지 않는다.
    expect((await api.lead.inbox()).some((i) => i.refId === doc.id)).toBe(false)
  })

  /*
   * 팀에 나가는 것은 서버에 저장된 본문이다. 저장하지 않은 채 올리면 옛 본문이 팀에 나가고 친 글이 «저장 안 한 글» 로 남는다 —
   * 그래서 자리를 바꿀 때 치던 글을 같은 요청에 함께 싣는다(`knowledge.tsx` move).
   */
  test('저장 안 한 수정이 있어도 «팀 문서로 올리기» 를 누르면 그 글까지 한 번에 올린다 — 친 글이 팀에 나간 본문이 된다', async ({ page, api, tag, g3Epic }) => {
    const doc = await api.member.createDoc({ title: `저장 전 올리기 ${tag}`, content: '첫 줄', epicId: g3Epic.id })
    await openDoc(page, doc.id)
    const typed = `첫 줄\n올리기 직전에 친 줄 ${tag}`
    await body(page).fill(typed)
    await expect(page.getByText('저장하지 않은 변경이 있습니다.', { exact: true })).toBeVisible()

    const patches: unknown[] = []
    page.on('request', (r) => { if (r.method() === 'PATCH' && new URL(r.url()).pathname === `/api/docs/${doc.id}`) patches.push(r.postDataJSON()) })
    const moved = waitForApi(page, 'PATCH', `/api/docs/${doc.id}`)
    await toTeam(page).click()
    expect((await moved).ok()).toBe(true)
    await expect(note(page, '팀 문서로 올렸습니다. 이제 전원의 AI 세션에 들어갑니다.')).toBeVisible()
    // 저장과 올리기가 한 요청이다.
    expect(patches).toHaveLength(1)
    expect(patches[0]).toMatchObject({ state: 'team', content: typed })

    await expect(docBadge(page).getByText('팀 문서', { exact: true })).toBeVisible()
    await expect(body(page)).toHaveValue(typed)
    await expect(page.getByText('저장하지 않은 변경이 있습니다.', { exact: true })).toHaveCount(0)
    const after = await api.member.getDoc(doc.id)
    expect(after.state).toBe('team')
    expect(after.body).toBe(typed)
    expect(after.approvedBody).toBe(typed)
  })

  test('팀 문서의 «개인 문서로 돌리기» — 누르면 나만 보는 문서로 돌아가고 팀장에게는 사라진다 («개인 문서로 돌렸습니다. 이제 나만 봅니다.»)', async ({ page, api, tag, g3Epic }) => {
    const doc = await publishTeamDoc(api.member, { title: `돌릴 문서 ${tag}`, content: `# 개요\n팀에서 내릴 본문 ${tag}`, epicId: g3Epic.id })
    expect((await api.lead.call('GET', `/api/docs/${doc.id}`)).status).toBe(200)
    await openDoc(page, doc.id)

    const moved = waitForApi(page, 'PATCH', `/api/docs/${doc.id}`)
    await toPersonal(page).click()
    const res = await moved
    expect(res.ok()).toBe(true)
    expect(res.request().postDataJSON()).toMatchObject({ state: 'personal' })

    await expect(note(page, '개인 문서로 돌렸습니다. 이제 나만 봅니다.')).toBeVisible()
    await expect(docBadge(page).getByText('개인 문서', { exact: true })).toBeVisible()
    await expect(toPersonal(page)).toHaveCount(0)
    await expect(toTeam(page)).toBeEnabled()
    // 팀에서 내렸다 — AI 가 읽는 게시본이 없다.
    await expect(aside(page).getByText('AI 요약', { exact: true })).toHaveCount(0)
    await expect(body(page)).toHaveValue(`# 개요\n팀에서 내릴 본문 ${tag}`)

    const after = await api.member.getDoc(doc.id)
    expect(after.state).toBe('personal')
    expect(after.currentSnapshotId).toBeNull()
    expect((await api.lead.call('GET', `/api/docs/${doc.id}`)).status).toBe(404)
  })

  test('작성자가 아니면 자리 바꾸기 단추가 없다 — 팀 문서의 본문은 고칠 수 있어도 팀에서 내리지는 못한다. 서버도 «작성자만 개인 문서와 팀 문서를 바꿀 수 있습니다.» 로 막는다', async ({ page, api, sessions, tag, g3Epic }) => {
    // 팀장이 올린 팀 문서를 팀원이 연다.
    const doc = await publishTeamDoc(api.lead, { title: `남의 팀 문서 ${tag}`, content: `# 개요\n팀장이 쓴 본문 ${tag}`, epicId: g3Epic.id })
    await openDoc(page, doc.id)
    await expect(docBadge(page).getByText('팀 문서', { exact: true })).toBeVisible()
    await expect(aside(page)).toContainText(sessions.lead.user.name)
    await expect(toPersonal(page)).toHaveCount(0)
    await expect(toTeam(page)).toHaveCount(0)
    // 팀원은 남의 팀 문서를 지우지도 못한다(작성자 · 팀장 · 관리자만).
    await expect(deleteButton(page)).toHaveCount(0)

    // 팀 문서는 팀이 고친다 — 작성자가 아니어도 본문은 저장된다.
    const next = `# 개요\n팀원이 고친 본문 ${tag}`
    await body(page).fill(next)
    const saved = waitForApi(page, 'PATCH', `/api/docs/${doc.id}`)
    await saveButton(page).click()
    expect((await saved).ok()).toBe(true)
    await expect(note(page, '저장했습니다. 팀에 반영됐습니다.')).toBeVisible()

    const now = await api.member.getDoc(doc.id)
    expect(now.approvedBody).toBe(next)
    const moved = await api.member.call('PATCH', `/api/docs/${doc.id}`, { state: 'personal', version: now.version })
    expect(moved.status).toBe(403)
    expect(moved.body.detail).toBe('작성자만 개인 문서와 팀 문서를 바꿀 수 있습니다.')
    const removed = await api.member.call('DELETE', `/api/docs/${doc.id}`)
    expect(removed.status).toBe(403)
    expect(removed.body.detail).toBe('작성자만 삭제할 수 있습니다.')
    expect((await api.member.getDoc(doc.id)).state).toBe('team')
  })

  test('없어진 검토 · 승인 길은 서버에도 없다 — 올리기 · 승인 · 반려 · 취소 · 대조 · 수정본 버리기가 전부 404', async ({ api, tag, g3Epic }) => {
    const doc = await api.member.createDoc({ title: `없어진 길 ${tag}`, content: '본문', epicId: g3Epic.id })
    for (const [method, path] of [
      ['POST', `/api/docs/${doc.id}/promote`],
      ['POST', `/api/docs/${doc.id}/approve`],
      ['POST', `/api/docs/${doc.id}/reject`],
      ['POST', `/api/docs/${doc.id}/withdraw`],
      ['GET', `/api/docs/${doc.id}/diff`],
      ['DELETE', `/api/docs/${doc.id}/revision`],
    ] as const) {
      const r = await api.lead.call(method, path, method === 'POST' ? {} : undefined)
      expect(r.status, `${method} ${path}`).toBe(404)
    }
    // 문서는 그대로 개인 문서다.
    expect((await api.member.getDoc(doc.id)).state).toBe('personal')
    // 없는 자리(«검토 중»)로는 올릴 수 없다.
    const bad = await api.member.call('POST', '/api/docs', { title: `없는 자리 ${tag}`, content: '본문', epicId: g3Epic.id, state: 'review' })
    expect(bad.status).toBe(422)
    expect(bad.body.detail).toBe('개인 문서와 팀 문서 중에서 고르세요.')
  })
})

test.describe('팀 문서 — 저장 이력', () => {
  test('개인 문서의 «저장 이력» 은 비어 있고 까닭을 말한다 — «본문» 으로 돌아오면 칸이 그대로다', async ({ page, api, tag, g3Epic }) => {
    const doc = await api.member.createDoc({ title: `이력 없는 문서 ${tag}`, content: '개인 본문', epicId: g3Epic.id })
    await openDoc(page, doc.id)
    await expect(viewTab(page, '본문')).toHaveAttribute('aria-current', 'page')

    await viewTab(page, '저장 이력').click()
    await expect(viewTab(page, '저장 이력')).toHaveAttribute('aria-current', 'page')
    await expect(page.getByText('개인 문서는 이력을 남기지 않습니다. 팀 문서로 올리면 저장할 때마다 남습니다.', { exact: true })).toBeVisible()
    await expect(body(page)).toHaveCount(0)
    // 없어진 보기 탭 — «승인본과 대조» · «승인 이력».
    for (const name of ['승인본과 대조', '승인 이력']) await expect(viewTab(page, name)).toHaveCount(0)

    await viewTab(page, '본문').click()
    await expect(body(page)).toHaveValue('개인 본문')
  })

  test('팀 문서는 저장할 때마다 «팀에 저장» 이 한 줄씩 남는다 — 누가 저장했는지와 함께', async ({ page, api, sessions, tag, g3Epic }) => {
    const doc = await publishTeamDoc(api.member, { title: `이력 남는 문서 ${tag}`, content: `# 개요\n첫 판 ${tag}`, epicId: g3Epic.id })
    // 팀 문서는 팀이 고친다 — 둘째 판은 팀장이 저장한다.
    await editDocBody(api.lead, doc.id, `# 개요\n팀장이 고친 둘째 판 ${tag}`)

    await openDoc(page, doc.id)
    await viewTab(page, '저장 이력').click()
    for (const h of ['시각', '행위', '주체', '보기']) {
      await expect(page.getByRole('columnheader', { name: h, exact: true })).toBeVisible()
    }
    const rows = page.getByRole('row').filter({ has: page.getByRole('cell', { name: '팀에 저장', exact: true }) })
    await expect(rows).toHaveCount(2)
    await expect(rows.filter({ hasText: sessions.member.user.name })).toHaveCount(1)
    await expect(rows.filter({ hasText: sessions.lead.user.name })).toHaveCount(1)
    // 승인 절차가 있던 때의 말은 새 기록에 없다.
    await expect(page.getByRole('cell', { name: '승인', exact: true })).toHaveCount(0)

    const history = await api.member.ok<Array<{ kind: string }>>('GET', `/api/docs/${doc.id}/history`)
    expect(history.map((h) => h.kind)).toEqual(['published', 'published'])
  })
})

test.describe('팀 문서 — 삭제', () => {
  test('작성자의 «삭제» 는 한 번 더 묻는다 — «취소» 하면 그대로이고, «삭제» 하면 목록으로 돌아가 «…문서를 삭제했습니다.» 를 이어 말한다', async ({ page, api, tag, g3Epic }) => {
    const doc = await api.member.createDoc({ title: `지울 문서 ${tag}`, content: '곧 삭제한다', epicId: g3Epic.id })
    await openDoc(page, doc.id)

    await deleteButton(page).click()
    const d = dialog(page, '문서 삭제')
    await expect(d.getByText(`«${doc.title}» 문서를 삭제합니다. 파일과 딸린 파일도 함께 삭제되고, 되돌릴 수 없습니다.`, { exact: true })).toBeVisible()
    // 개인 문서라 팀에 미치는 것은 말하지 않는다.
    await expect(d.getByText('팀 전원의 AI 세션에서도 빠집니다.', { exact: true })).toHaveCount(0)
    await d.getByRole('button', { name: '취소', exact: true }).click()
    await expect(d).toHaveCount(0)
    await expect(docTitle(page, doc.title)).toBeVisible()
    expect((await api.member.call('GET', `/api/docs/${doc.id}`)).status).toBe(200)

    await deleteButton(page).click()
    const removed = waitForApi(page, 'DELETE', `/api/docs/${doc.id}`)
    await d.getByRole('button', { name: '삭제', exact: true }).click()
    expect((await removed).ok()).toBe(true)

    await expect(page.getByRole('heading', { level: 1, name: '팀 문서', exact: true })).toBeVisible()
    await expect(note(page, `«${doc.title}» 문서를 삭제했습니다.`)).toBeVisible()
    await page.getByRole('textbox', { name: '팀 문서 찾기' }).fill(tag)
    await expect(page.getByText(`«${tag}» 을 찾지 못했습니다.`, { exact: true })).toBeVisible()
    expect((await api.member.call('GET', `/api/docs/${doc.id}`)).status).toBe(404)
  })

  test('팀 문서는 팀장도 삭제한다 — 확인 글이 «팀 전원의 AI 세션에서도 빠집니다.» 까지 말하고, 팀장에게 자리 바꾸기 단추는 없다', async ({ pageAs, api, tag, g3Epic }) => {
    const doc = await publishTeamDoc(api.member, { title: `팀장이 지울 문서 ${tag}`, content: `# 개요\n틀린 본문 ${tag}`, epicId: g3Epic.id })
    const lead = await pageAs('lead')
    await openDoc(lead, doc.id)
    // 남이 쓴 문서다 — 팀에서 내리는 것은 작성자만.
    await expect(toPersonal(lead)).toHaveCount(0)

    await deleteButton(lead).click()
    const d = dialog(lead, '문서 삭제')
    await expect(d.getByText(`«${doc.title}» 문서를 삭제합니다. 파일과 딸린 파일도 함께 삭제되고, 되돌릴 수 없습니다.`, { exact: true })).toBeVisible()
    await expect(d.getByText('팀 전원의 AI 세션에서도 빠집니다.', { exact: true })).toBeVisible()
    const removed = waitForApi(lead, 'DELETE', `/api/docs/${doc.id}`)
    await d.getByRole('button', { name: '삭제', exact: true }).click()
    expect((await removed).ok()).toBe(true)
    await expect(note(lead, `«${doc.title}» 문서를 삭제했습니다.`)).toBeVisible()
    // 작성자에게도 사라졌다.
    expect((await api.member.call('GET', `/api/docs/${doc.id}`)).status).toBe(404)
  })
})

test.describe('팀 문서 — 파일', () => {
  test('파일로 올린 문서의 «파일 바꾸기» — 새 파일이 문서가 되고 본문도 그 파일에서 읽은 글로 바뀐다 («파일을 바꿨습니다.»)', async ({ page, api, tag, g3Epic }) => {
    const first = `회의록-${tag}.txt`
    const second = `회의록-고침-${tag}.txt`
    const doc = await fileDoc(api.member, { filename: first, text: `첫 파일의 글 ${tag}\n`, epicId: g3Epic.id })
    await openDoc(page, doc.id)
    await expect(page.getByRole('link', { name: first, exact: true })).toBeVisible()
    await expect(fileBody(page)).toHaveValue(new RegExp(`첫 파일의 글 ${tag}`))

    const replaced = waitForApi(page, 'POST', `/api/docs/${doc.id}/file`)
    await page.getByLabel('파일 바꾸기', { exact: true }).setInputFiles({ name: second, mimeType: 'text/plain', buffer: Buffer.from(`바꾼 파일의 글 ${tag}\n`, 'utf8') })
    const res = await replaced
    expect(res.ok()).toBe(true)
    expect(res.request().postDataJSON()).toMatchObject({ filename: second })

    await expect(note(page, '파일을 바꿨습니다.')).toBeVisible()
    const now = await api.member.getDoc(doc.id)
    await expect(page.getByRole('link', { name: second, exact: true })).toHaveAttribute('href', `/api/attachments/${now.file.id}`)
    // 문서 한 장에 원본은 하나다 — 앞 파일은 남지 않는다.
    await expect(page.getByRole('link', { name: first, exact: true })).toHaveCount(0)
    await expect(fileBody(page)).toHaveValue(new RegExp(`바꾼 파일의 글 ${tag}`))
    expect(now.file.filename).toBe(second)
    expect(now.body).toContain(`바꾼 파일의 글 ${tag}`)
    // 제목은 처음 올릴 때 정해진 그대로다.
    expect(now.title).toBe(`회의록-${tag}`)
    expect(await api.member.ok('GET', `/api/docs/${doc.id}/attachments`)).toEqual([])
  })

  test('팀 문서의 파일을 바꾸면 그 자리에서 팀에 나간다 — «파일을 바꿨습니다. 팀에 반영됐습니다.»', async ({ page, api, tag, g3Epic }) => {
    const doc = await fileDoc(api.member, { filename: `규칙-${tag}.md`, text: `# 규칙\n첫 판 ${tag}\n`, epicId: g3Epic.id, state: 'team' })
    await openDoc(page, doc.id)
    await expect(docBadge(page).getByText('팀 문서', { exact: true })).toBeVisible()

    const replaced = waitForApi(page, 'POST', `/api/docs/${doc.id}/file`)
    await page.getByLabel('파일 바꾸기', { exact: true }).setInputFiles({ name: `규칙-둘째-${tag}.md`, mimeType: 'text/markdown', buffer: Buffer.from(`# 규칙\n둘째 판 ${tag}\n`, 'utf8') })
    expect((await replaced).ok()).toBe(true)
    await expect(note(page, '파일을 바꿨습니다. 팀에 반영됐습니다.')).toBeVisible()

    const now = await api.member.getDoc(doc.id)
    expect(now.approvedBody).toContain(`둘째 판 ${tag}`)
    expect(now.currentSnapshotId).not.toBe(doc.currentSnapshotId)
  })

  test('«파일 더하기» 로 딸린 파일을 더하면 이름 · 크기가 뜨고, × 로 뺀다 — 딸린 파일은 본문이 되지 않는다', async ({ page, api, tag, g3Epic }) => {
    const doc = await api.member.createDoc({ title: `딸린 파일 문서 ${tag}`, content: '본문은 그대로', epicId: g3Epic.id })
    const filename = `메모-${tag}.txt`
    await openDoc(page, doc.id)
    await expect(aside(page).getByText('딸린 파일', { exact: true })).toBeVisible()
    await expect(aside(page).getByText('딸린 파일이 없습니다.', { exact: true })).toBeVisible()
    await expect(aside(page)).toContainText('문서에 곁들이는 자료입니다. AI 가 한 번 읽어 요약을 적어 두고, 필요할 때만 원문을 펼쳐 봅니다.')

    const uploaded = waitForApi(page, 'POST', `/api/docs/${doc.id}/attachments`)
    await aside(page).getByLabel('파일 더하기', { exact: true }).setInputFiles({
      name: filename, mimeType: 'text/plain', buffer: Buffer.from(`딸린 내용 ${tag}\n`, 'utf8'),
    })
    const res = await uploaded
    expect(res.ok()).toBe(true)
    const attachment = await res.json()
    await expect(aside(page).getByRole('link', { name: filename, exact: true })).toHaveAttribute('href', `/api/attachments/${attachment.id}`)
    await expect(aside(page)).toContainText('1KB')
    await expect(aside(page).getByText('딸린 파일이 없습니다.', { exact: true })).toHaveCount(0)
    // 본문이 아니다 — 본문 칸은 그대로이고 문서 자체인 파일도 아니다.
    await expect(body(page)).toHaveValue('본문은 그대로')
    expect((await api.member.getDoc(doc.id)).file).toBeNull()

    const removed = waitForApi(page, 'DELETE', `/api/attachments/${attachment.id}`)
    await aside(page).getByRole('button', { name: `${filename} 빼기`, exact: true }).click()
    expect((await removed).ok()).toBe(true)
    await expect(aside(page).getByRole('link', { name: filename, exact: true })).toHaveCount(0)
    await expect(aside(page).getByText('딸린 파일이 없습니다.', { exact: true })).toBeVisible()
  })

  test('파일로 올린 문서에도 딸린 파일을 더한다 — 문서 자체인 파일과 딸린 파일은 다른 자리에 선다', async ({ page, api, tag, g3Epic }) => {
    const own = `본체-${tag}.txt`
    const extra = `곁들임-${tag}.txt`
    const doc = await fileDoc(api.member, { filename: own, text: `본체 글 ${tag}\n`, epicId: g3Epic.id })
    await api.member.ok('POST', `/api/docs/${doc.id}/attachments`, docFile(extra, `곁들인 글 ${tag}\n`))
    await openDoc(page, doc.id)

    // 문서 자체인 파일은 본문 위 카드에만, 딸린 파일은 옆 칸에만.
    await expect(aside(page).getByRole('link', { name: extra, exact: true })).toBeVisible()
    await expect(aside(page).getByRole('link', { name: own, exact: true })).toHaveCount(0)
    await expect(page.getByRole('link', { name: own, exact: true })).toHaveCount(1)
    const listed = await api.member.ok<Array<{ filename: string }>>('GET', `/api/docs/${doc.id}/attachments`)
    expect(listed.map((a) => a.filename)).toEqual([extra])
  })
})
