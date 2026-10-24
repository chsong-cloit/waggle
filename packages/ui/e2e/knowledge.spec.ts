import type { Page } from '@playwright/test'
import {
  dialog,
  gotoSurface,
  liveRegions,
  openFromRail,
  waitForApi,
  WaggleApi,
} from './fixtures.ts'
import {
  test,
  expect,
  auditRowWith,
  docBadge,
  editDocBody,
  openAudit,
  openDoc,
  reviewDoc,
} from './helpers/g3.ts'

/**
 * `knowledge` — 팀 문서. 화면 `src/screens/knowledge.tsx`.
 *
 * 출처 → 시험
 *  - 기획서 `docs-v2/06-screens/knowledge.md` (추가분 — 검토 요청 취소 K-1)
 *      §9-1 «내가 올린 검토 중 문서에만 보인다»        → 「검토 요청 취소」 묶음 1·2·3
 *      §9-2 «안내 줄 · 본문을 고칠 수 있다»             → 「검토 요청 취소」 1
 *      §9-3 «승인본 있으면 팀 문서 · 없으면 개인 문서» → 「검토 요청 취소」 1·4
 *      §9-4 «팀장의 나를 기다리는 것에서 빠진다»        → 「검토 요청 취소」 5
 *      §9-5 «실행 이력(감사)에 한 줄»                  → 「검토 요청 취소」 6
 *      §7 서버 거절 문구 두 줄                         → 「검토 요청 취소」 2(403) · 7(422 — 화면)
 *      K-1 «팀장이 작성자면 반려·승인 옆에 함께»       → 「검토 요청 취소」 3
 *  - `docs-v2/02-ux/SURFACES.md` §3.9 (목록·상태 배지·md 편집·소속 에픽·첨부·팀에 올리기·승인/반려(사유 필수)·
 *    스냅샷 발행·수정본·«원래 것/고치는 중»·변경 대조·스냅샷 이력)              → 「목록」·「만들기」·「승인·반려」·「수정본」·「첨부」
 *  - 화면 코드의 문구(«검토를 요청했습니다.» · «승인했습니다. 이제 …» · «반려했습니다.» 등)는 `knowledge.tsx` 글자 그대로.
 *  - 권한 — 팀원에게 승인·반려가 그려지지 않고 서버도 막는다 / 남의 개인 문서는 목록에도 상세에도 없다.
 *
 * 데이터 — 문서는 전부 **워커마다 하나 만든 G3 에픽**에 넣는다(`helpers/g3.ts` `g3Epic`). 「전체 공통」 승인본은
 * 다른 시험의 AI 맥락에 실린다. 목록 단언은 `tag` 로 찾은 줄만 본다.
 *
 * 자동화하지 못한 것
 *  - «아직 문서가 없습니다.» 빈 상태 — 같은 프로젝트를 다른 시험이 함께 써서 문서 0건을 만들 수 없다.
 *    응답을 비워 그리는 것까지만 본다(「목록」 마지막).
 *  - AI 요약(승인 때 한 번 읽기)의 내용 — 스텁 답이라 무엇이 적혀야 맞는지 정할 수 없다. «AI 요약» 칸이 서는 것까지만.
 *  - 첨부 요약(worker) 이 끝난 뒤의 모습 — 첨부 표면(attachment) 시험의 몫이다. 첨부 목록에 뜨는 것까지만 본다.
 */

/** 누른 뒤 안내 줄 — 낭독 영역(되면 `status`, 안 되면 `alert`) 안의 그 글. */
const note = (page: Page, text: string) => liveRegions(page).getByText(text, { exact: true })
const body = (page: Page) => page.getByRole('textbox', { name: '본문', exact: true })
const aside = (page: Page) => page.getByRole('complementary')

/** 그 문서의 저장(PATCH)·검토 요청(POST promote)이 나간 차례를 적는다 — 조작 **전에** 건다. */
function trackSaveAndPromote(page: Page, docId: string): string[] {
  const order: string[] = []
  page.on('request', (r) => {
    const p = new URL(r.url()).pathname
    if (r.method() === 'PATCH' && p === `/api/docs/${docId}`) order.push('저장')
    if (r.method() === 'POST' && p === `/api/docs/${docId}/promote`) order.push('올리기')
  })
  return order
}

test.describe('팀 문서 — 목록', () => {
  test('레일 «팀 문서» 로 들어가면 제목·설명·«새 문서» 와 다섯 칸 표가 있다 (SURFACES §3.9)', async ({ page, api, tag, g3Epic }) => {
    await api.member.createDoc({ title: `목록 시험 ${tag}`, content: '본문', epicId: g3Epic.id })
    await page.goto('/')
    await openFromRail(page, 'knowledge')

    await expect(page.getByRole('heading', { level: 1, name: '팀 문서', exact: true })).toBeVisible()
    await expect(page.getByText('승인된 문서만 전원의 AI 세션에 들어갑니다.', { exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: '새 문서', exact: true })).toBeEnabled()
    for (const h of ['제목', '상태', '소속 에픽', '마지막 승인', '작성']) {
      await expect(page.getByRole('columnheader', { name: h, exact: true })).toBeVisible()
    }
    // 상태 칩 넷 — 「전체 N」 이 눌린 채로 시작한다.
    await expect(page.getByRole('button', { name: /^전체 \d+$/ })).toHaveAttribute('aria-pressed', 'true')
    for (const chip of [/^팀 문서 \d+$/, /^개인 문서 \d+$/, /^검토 중 \d+$/]) {
      await expect(page.getByRole('button', { name: chip })).toHaveAttribute('aria-pressed', 'false')
    }
  })

  test('찾기 — 제목·본문에 든 말로 찾고, 본문에서 맞으면 어디서 맞았는지 한 줄을 붙인다. 없는 말이면 «…» 을 찾지 못했습니다', async ({ page, api, tag, g3Epic }) => {
    const byTitle = await api.member.createDoc({ title: `찾기 제목 ${tag}`, content: '평범한 본문', epicId: g3Epic.id })
    const byBody = await api.member.createDoc({ title: '제목에는 꼬리표가 없음', content: `본문에만 있는 말 본문표식${tag}`, epicId: g3Epic.id })
    await gotoSurface(page, 'knowledge')

    const search = page.getByRole('textbox', { name: '팀 문서 찾기' })
    await search.fill(tag)
    await expect(page.getByRole('button', { name: byTitle.title, exact: true })).toBeVisible()

    await search.fill(`본문표식${tag}`)
    const row = page.getByRole('row').filter({ has: page.getByRole('button', { name: byBody.title, exact: true }) })
    await expect(row).toHaveCount(1)
    await expect(row).toContainText(`본문 · `)
    await expect(page.getByRole('button', { name: byTitle.title, exact: true })).toHaveCount(0)

    await search.fill(`없는말${tag}`)
    await expect(page.getByText(`«없는말${tag}» 을 찾지 못했습니다.`, { exact: true })).toBeVisible()
  })

  test('상태 칩으로 거른다 — 칩의 수는 거른 결과를 센다 (SURFACES §3.9 상태 배지)', async ({ page, api, tag, g3Epic }) => {
    const personal = await api.member.createDoc({ title: `칩 개인 ${tag}`, content: '하나', epicId: g3Epic.id })
    const review = await reviewDoc(api.member, { title: `칩 검토 ${tag}`, content: '둘', epicId: g3Epic.id })
    await gotoSurface(page, 'knowledge')
    await page.getByRole('textbox', { name: '팀 문서 찾기' }).fill(tag)

    await expect(page.getByRole('button', { name: '전체 2', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: '개인 문서 1', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: '검토 중 1', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: '팀 문서 0', exact: true })).toBeVisible()

    await page.getByRole('button', { name: '검토 중 1', exact: true }).click()
    await expect(page.getByRole('button', { name: '검토 중 1', exact: true })).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByRole('button', { name: review.title, exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: personal.title, exact: true })).toHaveCount(0)
    // 배지는 색만이 아니라 글자로도 말한다.
    await expect(page.getByRole('row').filter({ hasText: review.title }).getByText('검토 중', { exact: true })).toBeVisible()

    await page.getByRole('button', { name: '개인 문서 1', exact: true }).click()
    await expect(page.getByRole('button', { name: personal.title, exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: review.title, exact: true })).toHaveCount(0)

    // 팀 문서 칩 — 내 꼬리표 문서 가운데 팀 문서는 없다.
    await page.getByRole('button', { name: '팀 문서 0', exact: true }).click()
    await expect(page.getByRole('button', { name: personal.title, exact: true })).toHaveCount(0)
    await expect(page.getByRole('button', { name: review.title, exact: true })).toHaveCount(0)
  })

  test('소속 에픽으로 거른다 — 에픽 문서와 «전체 공통» 문서가 갈린다', async ({ page, api, tag, g3Epic }) => {
    const inEpic = await api.member.createDoc({ title: `에픽 안 ${tag}`, content: '가', epicId: g3Epic.id })
    // 개인 문서라 남의 AI 맥락에 실리지 않는다 — 「전체 공통」 쪽 줄로만 쓴다.
    const common = await api.member.createDoc({ title: `공통 ${tag}`, content: '나' })
    await gotoSurface(page, 'knowledge')
    await page.getByRole('textbox', { name: '팀 문서 찾기' }).fill(tag)
    await expect(page.getByRole('button', { name: inEpic.title, exact: true })).toBeVisible()

    const rowOf = (title: string) => page.getByRole('row').filter({ has: page.getByRole('button', { name: title, exact: true }) })
    await expect(rowOf(inEpic.title)).toContainText(g3Epic.title)
    await expect(rowOf(common.title)).toContainText('전체 공통')

    const epicSelect = page.getByRole('combobox', { name: '소속 에픽' })
    await epicSelect.selectOption({ label: g3Epic.title })
    await expect(rowOf(inEpic.title)).toBeVisible()
    await expect(rowOf(common.title)).toHaveCount(0)

    await epicSelect.selectOption({ label: '전체 공통' })
    await expect(rowOf(common.title)).toBeVisible()
    await expect(rowOf(inEpic.title)).toHaveCount(0)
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

  test('서버가 끊기면 «오프라인» 띠가 뜨고 «새 문서» 가 잠긴다', async ({ page }) => {
    await page.route('**/api/docs', (route) => route.abort('connectionrefused'))
    await gotoSurface(page, 'knowledge')
    await expect(page.getByText('오프라인 — 마지막으로 받은 내용입니다.', { exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: '새 문서', exact: true })).toBeDisabled()
  })

  test('문서가 하나도 없으면 «아직 문서가 없습니다.» 와 무엇이 AI 에 들어가는지 한 줄', async ({ page }) => {
    await page.route('**/api/docs', (route) => (route.request().method() === 'GET'
      ? route.fulfill({ status: 200, contentType: 'application/json', body: '[]' })
      : route.fallback()))
    await gotoSurface(page, 'knowledge')
    await expect(page.getByText('아직 문서가 없습니다.', { exact: true })).toBeVisible()
    await expect(page.getByText('승인된 문서는 팀 전체의 AI 세션에 들어갑니다.', { exact: true })).toBeVisible()
  })
})

test.describe('팀 문서 — 만들기 · 고치기', () => {
  test('«새 문서» → 제목 · 소속 에픽 → «만들기» 하면 개인 문서가 생기고 바로 열린다', async ({ page, me, tag, g3Epic }) => {
    await gotoSurface(page, 'knowledge')
    await page.getByRole('button', { name: '새 문서', exact: true }).click()
    const d = dialog(page, '새 문서')
    await expect(d).toBeVisible()
    const make = d.getByRole('button', { name: '만들기', exact: true })
    await expect(make).toBeDisabled()
    await d.getByLabel('제목', { exact: true }).fill(`새로 쓴 문서 ${tag}`)
    await d.getByLabel('소속 에픽', { exact: true }).selectOption({ label: g3Epic.title })
    await expect(d.getByText('에픽을 고르면 그 에픽의 세션에서만 씁니다.', { exact: true })).toBeVisible()

    const created = waitForApi(page, 'POST', '/api/docs')
    await make.click()
    expect((await created).ok()).toBe(true)

    await expect(page.getByRole('heading', { level: 1, name: `새로 쓴 문서 ${tag}`, exact: true })).toBeVisible()
    await expect(docBadge(page).getByText('개인 문서', { exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: '팀에 올리기', exact: true })).toBeEnabled()
    await expect(aside(page)).toContainText(g3Epic.title)
    await expect(aside(page)).toContainText(me!.user.name)
    await expect(aside(page)).toContainText('아직 없음')
    await expect(aside(page).getByText('첨부가 없습니다.', { exact: true })).toBeVisible()
  })

  test('«새 문서» 의 «취소» 는 아무것도 만들지 않고 닫는다', async ({ page, api, tag }) => {
    await gotoSurface(page, 'knowledge')
    await page.getByRole('button', { name: '새 문서', exact: true }).click()
    const d = dialog(page, '새 문서')
    await d.getByLabel('제목', { exact: true }).fill(`취소할 문서 ${tag}`)
    await d.getByRole('button', { name: '취소', exact: true }).click()
    await expect(d).toHaveCount(0)
    const found = await api.member.ok<any[]>('GET', `/api/docs?q=${encodeURIComponent(`취소할 문서 ${tag}`)}`)
    expect(found).toHaveLength(0)
  })

  test('마우스 없이 — «새 문서» 에서 Enter, 제목을 치고 Tab 으로 «만들기» 까지 가서 Enter', async ({ page, tag }) => {
    await gotoSurface(page, 'knowledge')
    await page.getByRole('button', { name: '새 문서', exact: true }).focus()
    await page.keyboard.press('Enter')
    const d = dialog(page, '새 문서')
    await expect(d.getByLabel('제목', { exact: true })).toBeFocused()
    await page.keyboard.type(`키보드 문서 ${tag}`)
    await page.keyboard.press('Tab') // 소속 에픽
    await expect(d.getByLabel('소속 에픽', { exact: true })).toBeFocused()
    await page.keyboard.press('Tab') // 취소
    await page.keyboard.press('Tab') // 만들기
    await expect(d.getByRole('button', { name: '만들기', exact: true })).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('heading', { level: 1, name: `키보드 문서 ${tag}`, exact: true })).toBeVisible()
  })

  test('본문을 고치면 «저장하지 않은 변경이 있습니다.» — «저장» 하면 «저장했습니다.» 이고 서버에 남는다', async ({ page, api, tag, g3Epic }) => {
    const doc = await api.member.createDoc({ title: `고칠 문서 ${tag}`, content: '첫 줄', epicId: g3Epic.id })
    await openDoc(page, doc.id)
    await expect(body(page)).toHaveValue('첫 줄')
    await expect(page.getByRole('button', { name: '저장', exact: true })).toBeDisabled()

    await body(page).fill(`첫 줄\n둘째 줄 ${tag}`)
    await expect(page.getByText('저장하지 않은 변경이 있습니다.', { exact: true })).toBeVisible()
    const saved = waitForApi(page, 'PATCH', `/api/docs/${doc.id}`)
    await page.getByRole('button', { name: '저장', exact: true }).click()
    expect((await saved).ok()).toBe(true)
    await expect(note(page, '저장했습니다.')).toBeVisible()
    await expect(page.getByText('저장하지 않은 변경이 있습니다.', { exact: true })).toHaveCount(0)
    expect((await api.member.getDoc(doc.id)).body).toBe(`첫 줄\n둘째 줄 ${tag}`)
  })

  test('파일을 붙이면 첨부 목록에 이름 · 크기가 뜬다 — 첨부는 본문이 아니라는 안내가 함께 있다', async ({ page, api, tag, g3Epic }) => {
    const doc = await api.member.createDoc({ title: `첨부 문서 ${tag}`, content: '본문', epicId: g3Epic.id })
    await openDoc(page, doc.id)
    await expect(aside(page)).toContainText('첨부는 본문이 아닙니다.')

    const uploaded = waitForApi(page, 'POST', `/api/docs/${doc.id}/attachments`)
    await page.getByLabel('파일 첨부').setInputFiles({
      name: `메모-${tag}.txt`, mimeType: 'text/plain', buffer: Buffer.from(`첨부 내용 ${tag}\n`, 'utf8'),
    })
    expect((await uploaded).ok()).toBe(true)
    await expect(aside(page).getByRole('link', { name: `메모-${tag}.txt`, exact: true })).toBeVisible()
    await expect(aside(page)).toContainText('1KB')
  })
})

test.describe('팀 문서 — 검토 요청 · 승인 · 반려 (두 역할)', () => {
  /*
   * 검토로 가는 것은 서버에 저장된 본문이다. 예전에는 저장하지 않은 채 올리면 옛 본문이 검토로 가고, 다시 읽기가
   * 칸을 그 값으로 덮어 친 글이 사라졌다. 이제 먼저 «저장» 과 같은 길(같은 판)로 저장하고, 되면 올린다(`knowledge.tsx` promote).
   */
  test('저장 안 한 수정이 있어도 «팀에 올리기» 를 누르면 먼저 저장하고 올린다 — 그 글이 검토 본문이 된다', async ({ page, api, tag, g3Epic }) => {
    const doc = await api.member.createDoc({ title: `저장 전 올리기 ${tag}`, content: '첫 줄', epicId: g3Epic.id })
    await openDoc(page, doc.id)
    const typed = `첫 줄\n올리기 직전에 친 줄 ${tag}`
    await body(page).fill(typed)
    await expect(page.getByText('저장하지 않은 변경이 있습니다.', { exact: true })).toBeVisible()

    const order = trackSaveAndPromote(page, doc.id)
    const promoted = waitForApi(page, 'POST', `/api/docs/${doc.id}/promote`)
    await page.getByRole('button', { name: '팀에 올리기', exact: true }).click()
    expect((await promoted).ok()).toBe(true)
    expect(order).toEqual(['저장', '올리기'])

    await expect(note(page, '검토를 요청했습니다.')).toBeVisible()
    await expect(docBadge(page).getByText('검토 중', { exact: true })).toBeVisible()
    await expect(body(page)).toHaveValue(typed)
    await expect(page.getByText('저장하지 않은 변경이 있습니다.', { exact: true })).toHaveCount(0)
    const after = await api.member.getDoc(doc.id)
    expect(after.state).toBe('review')
    expect(after.body).toBe(typed)
  })

  test('먼저 하는 저장이 안 되면 올리지 않는다 — 서버 사유를 보이고, 친 글은 칸에 그대로 남는다', async ({ page, api, tag, g3Epic }) => {
    const doc = await api.member.createDoc({ title: `저장 실패 올리기 ${tag}`, content: '첫 줄', epicId: g3Epic.id })
    await openDoc(page, doc.id)
    const typed = `첫 줄\n내가 친 줄 ${tag}`
    await body(page).fill(typed)
    // 보는 사이 다른 곳(다른 창·바깥 도구)에서 새 판이 저장됐다 — 내 저장은 옛 판 위라 서버가 막는다.
    await editDocBody(api.member, doc.id, `다른 곳에서 고친 본문 ${tag}`)

    const order = trackSaveAndPromote(page, doc.id)
    const saved = waitForApi(page, 'PATCH', `/api/docs/${doc.id}`)
    await page.getByRole('button', { name: '팀에 올리기', exact: true }).click()
    expect((await saved).status()).toBe(422)
    await expect(note(page, '다른 사람이 먼저 수정했습니다.')).toBeVisible()
    expect(order).toEqual(['저장'])
    await expect(body(page)).toHaveValue(typed)
    await expect(docBadge(page).getByText('개인 문서', { exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: '팀에 올리기', exact: true })).toBeEnabled()
    const after = await api.member.getDoc(doc.id)
    expect(after.state).toBe('personal')
    expect(after.body).toBe(`다른 곳에서 고친 본문 ${tag}`)
  })

  test('«팀에 올리기» → 검토 중 — 본문·저장·첨부가 잠기고 «팀장이 검토 중입니다.» · 팀장 홈에 승인 요청이 도착한다', async ({ page, pageAs, api, tag, g3Epic }) => {
    const doc = await api.member.createDoc({ title: `올릴 문서 ${tag}`, content: '검토 받을 본문', epicId: g3Epic.id })
    await openDoc(page, doc.id)

    const promoted = waitForApi(page, 'POST', `/api/docs/${doc.id}/promote`)
    await page.getByRole('button', { name: '팀에 올리기', exact: true }).click()
    expect((await promoted).ok()).toBe(true)
    await expect(note(page, '검토를 요청했습니다.')).toBeVisible()
    await expect(docBadge(page).getByText('검토 중', { exact: true })).toBeVisible()
    await expect(page.getByText('팀장이 검토 중입니다.', { exact: true })).toBeVisible()
    await expect(body(page)).toHaveAttribute('readonly', '')
    await expect(page.getByRole('button', { name: '저장', exact: true })).toBeDisabled()
    await expect(page.getByLabel('파일 첨부')).toBeDisabled()
    // 팀원에게는 승인·반려가 그려지지 않는다.
    await expect(page.getByRole('button', { name: '승인', exact: true })).toHaveCount(0)
    await expect(page.getByRole('button', { name: '반려', exact: true })).toHaveCount(0)

    const lead = await pageAs('lead')
    await gotoSurface(lead, 'today')
    await expect(lead.getByRole('link', { name: new RegExp(`^«올릴 문서 ${tag}» 팀 문서 승인 요청`) })).toBeVisible()
  })

  test('팀장이 열면 «승인하면» 세 줄과 «반려» · «승인» — 승인하면 팀 문서가 되고 승인 이력에 남는다', async ({ pageAs, api, sessions, tag, g3Epic }) => {
    const doc = await reviewDoc(api.member, { title: `승인할 문서 ${tag}`, content: '# 개요\n승인 본문', epicId: g3Epic.id })
    const lead = await pageAs('lead')
    await openDoc(lead, doc.id)

    await expect(lead.getByText('승인하면', { exact: true })).toBeVisible()
    for (const line of ['· 지금 내용이 그대로 굳습니다', '· 전원의 AI 세션에 바로 들어갑니다', '· 작성자에게 알림이 갑니다']) {
      await expect(lead.getByText(line, { exact: true })).toBeVisible()
    }
    // 남이 올린 문서다 — 「검토 요청 취소」 는 없다(K-1).
    await expect(lead.getByRole('button', { name: '검토 요청 취소', exact: true })).toHaveCount(0)

    const approved = waitForApi(lead, 'POST', `/api/docs/${doc.id}/approve`)
    await lead.getByRole('button', { name: '승인', exact: true }).click()
    expect((await approved).ok()).toBe(true)
    await expect(note(lead, '승인했습니다. 이제 전원의 AI 세션에 들어갑니다.')).toBeVisible()
    await expect(docBadge(lead).getByText('팀 문서', { exact: true })).toBeVisible()
    await expect(aside(lead).getByText('아직 없음', { exact: true })).toHaveCount(0)
    await expect(aside(lead).getByText('AI 요약', { exact: true })).toBeVisible()

    await lead.getByRole('navigation', { name: '문서 보기' }).getByRole('button', { name: '승인 이력', exact: true }).click()
    const row = lead.getByRole('row').filter({ has: lead.getByRole('cell', { name: '승인', exact: true }) })
    await expect(row).toHaveCount(1)
    await expect(row).toContainText(sessions.lead.user.name)

    // 작성자에게 결과가 돌아간다.
    const inbox = await api.member.inbox()
    expect(inbox.some((i) => i.refId === doc.id && i.title === `«승인할 문서 ${tag}» 팀 문서가 되었습니다`)).toBe(true)
  })

  test('«반려» 는 사유가 있어야 눌린다 — 반려하면 개인 문서로 돌아가고 사유가 이력에 남는다', async ({ page, pageAs, api, tag, g3Epic }) => {
    const doc = await reviewDoc(api.member, { title: `반려할 문서 ${tag}`, content: '고칠 데가 있는 본문', epicId: g3Epic.id })
    const lead = await pageAs('lead')
    await openDoc(lead, doc.id)

    await lead.getByRole('button', { name: '반려', exact: true }).click()
    const d = dialog(lead, '반려')
    await expect(d.getByText('«개인 문서»로 돌아가고 사유가 이력에 남습니다.', { exact: true })).toBeVisible()
    const submit = d.getByRole('button', { name: '반려', exact: true })
    await expect(submit).toBeDisabled()
    await expect(d.getByLabel('사유 (필수)')).toBeFocused()
    // 취소하면 아무 일도 없다.
    await d.getByRole('button', { name: '취소', exact: true }).click()
    await expect(d).toHaveCount(0)
    await expect(docBadge(lead).getByText('검토 중', { exact: true })).toBeVisible()

    await lead.getByRole('button', { name: '반려', exact: true }).click()
    await d.getByLabel('사유 (필수)').fill(`절차 절이 빠졌습니다 ${tag}`)
    await expect(submit).toBeEnabled()
    const rejected = waitForApi(lead, 'POST', `/api/docs/${doc.id}/reject`)
    await submit.click()
    expect((await rejected).ok()).toBe(true)
    await expect(d).toHaveCount(0)
    // 반려한 쪽 화면의 안내는 아래 「반려한 팀장에게는 …」 시험이 따로 본다.
    expect((await api.member.getDoc(doc.id)).state).toBe('personal')

    // 작성자 쪽 — 개인 문서로 돌아왔고, 이력에 «반려» 와 사유.
    await openDoc(page, doc.id)
    await expect(docBadge(page).getByText('개인 문서', { exact: true })).toBeVisible()
    await page.getByRole('navigation', { name: '문서 보기' }).getByRole('button', { name: '승인 이력', exact: true }).click()
    const row = page.getByRole('row').filter({ has: page.getByRole('cell', { name: '반려', exact: true }) })
    await expect(row).toHaveCount(1)
    await row.getByRole('button', { name: '사유 보기', exact: true }).click()
    await expect(page.getByText('반려 사유', { exact: true })).toBeVisible()
    await expect(page.getByText(`절차 절이 빠졌습니다 ${tag}`, { exact: true })).toBeVisible()
    await page.getByRole('button', { name: '닫기', exact: true }).click()
    await expect(page.getByText('반려 사유', { exact: true })).toHaveCount(0)

    const inbox = await api.member.inbox()
    expect(inbox.some((i) => i.refId === doc.id && i.title === `«반려할 문서 ${tag}» 반려되었습니다` && i.notice === `절차 절이 빠졌습니다 ${tag}`)).toBe(true)
  })

  /*
   * 반려하면 문서는 작성자만 보는 개인 문서가 된다(`llm/grounding.ts` canSeeDoc) — 다시 읽기가 404 다.
   * 예전에는 그 404 가 안내 줄을 «대상이 사라졌습니다.» 로 덮고 «검토 중»·«반려»·«승인» 이 남았다(2026-10-24 이 시험이 잡았다).
   * 이제 화면은 목록으로 돌아가 «반려했습니다.» 를 이어 말한다(`knowledge.tsx` settle → onBack).
   */
  test('반려한 팀장에게는 «반려했습니다.» 가 뜬다 — «대상이 사라졌습니다.» 로 덮이지 않고, 목록으로 돌아가 «승인» 이 남지 않는다', async ({ pageAs, api, tag, g3Epic }) => {
    const doc = await reviewDoc(api.member, { title: `반려 뒤 화면 ${tag}`, content: '본문', epicId: g3Epic.id })
    const lead = await pageAs('lead')
    await openDoc(lead, doc.id)
    await lead.getByRole('button', { name: '반려', exact: true }).click()
    const d = dialog(lead, '반려')
    await d.getByLabel('사유 (필수)').fill(`사유 ${tag}`)
    const rejected = waitForApi(lead, 'POST', `/api/docs/${doc.id}/reject`)
    // 반려 뒤 화면이 문서를 다시 읽는다 — 그 응답까지 기다린 뒤 안내 줄을 본다(한 장면 «반려했습니다.» 가 보였다 사라진다).
    const reloaded = waitForApi(lead, 'GET', `/api/docs/${doc.id}`)
    await d.getByRole('button', { name: '반려', exact: true }).click()
    expect((await rejected).ok()).toBe(true)
    await reloaded

    await expect(note(lead, '반려했습니다.')).toBeVisible()
    await expect(lead.getByText('대상이 사라졌습니다.', { exact: true })).toHaveCount(0)
    await expect(lead.getByRole('button', { name: '승인', exact: true })).toHaveCount(0)
    await expect(lead.getByRole('heading', { level: 1, name: '팀 문서', exact: true })).toBeVisible()
    // 반려한 문서는 이제 작성자만 본다 — 팀장의 목록에도 없다.
    await lead.getByRole('textbox', { name: '팀 문서 찾기' }).fill(tag)
    await expect(lead.getByText(`«${tag}» 을 찾지 못했습니다.`, { exact: true })).toBeVisible()
  })

  test('팀원은 승인 · 반려를 못 한다 — 서버도 막는다', async ({ api, tag, g3Epic }) => {
    const doc = await reviewDoc(api.member, { title: `팀원 승인 시도 ${tag}`, content: '본문', epicId: g3Epic.id })
    const approve = await api.member.call('POST', `/api/docs/${doc.id}/approve`, {})
    expect(approve.status).toBe(403)
    expect(approve.body.detail).toBe('팀장 또는 관리자만 승인할 수 있습니다.')
    const reject = await api.member.call('POST', `/api/docs/${doc.id}/reject`, { reason: '시험' })
    expect(reject.status).toBe(403)
    // 반려 사유가 없으면 팀장이어도 서버가 막는다.
    const noReason = await api.lead.call('POST', `/api/docs/${doc.id}/reject`, { reason: '  ' })
    expect(noReason.status).toBe(422)
    expect(noReason.body.detail).toBe('반려 사유는 필수입니다.')
  })
})

test.describe('팀 문서 — 검토 요청 취소 (K-1)', () => {
  test('내가 올린 검토 중 문서에 «검토 요청 취소» — 누르면 안내 줄이 뜨고, 승인본이 없던 문서는 개인 문서로 돌아가 다시 고칠 수 있다 (§9-1 · §9-2 · §9-3)', async ({ page, api, tag, g3Epic }) => {
    const doc = await reviewDoc(api.member, { title: `거둘 문서 ${tag}`, content: '오타가 있는 본문', epicId: g3Epic.id })
    await openDoc(page, doc.id)
    await expect(docBadge(page).getByText('검토 중', { exact: true })).toBeVisible()
    await expect(page.getByText('팀장이 검토 중입니다.', { exact: true })).toBeVisible()

    const withdrawn = waitForApi(page, 'POST', `/api/docs/${doc.id}/withdraw`)
    await page.getByRole('button', { name: '검토 요청 취소', exact: true }).click()
    expect((await withdrawn).ok()).toBe(true)
    await expect(note(page, '검토 요청을 취소했습니다. 다시 고칠 수 있습니다.')).toBeVisible()
    // 확인 대화상자는 두지 않는다(K-1).
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(docBadge(page).getByText('개인 문서', { exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: '검토 요청 취소', exact: true })).toHaveCount(0)
    await expect(page.getByRole('button', { name: '팀에 올리기', exact: true })).toBeVisible()

    await expect(body(page)).not.toHaveAttribute('readonly', '')
    await body(page).fill('오타를 고친 본문')
    await expect(page.getByRole('button', { name: '저장', exact: true })).toBeEnabled()
    await expect(page.getByLabel('파일 첨부')).toBeEnabled()
  })

  test('남이 올린 검토 중 문서에는 «검토 요청 취소» 가 없다 — 서버도 «검토를 요청한 사람만 취소할 수 있습니다.» 로 막는다 (§9-1 · §7)', async ({ pageAs, api, tag, g3Epic }) => {
    const doc = await reviewDoc(api.member, { title: `남의 검토 ${tag}`, content: '본문', epicId: g3Epic.id })
    const lead = await pageAs('lead')
    await openDoc(lead, doc.id)
    await expect(lead.getByRole('button', { name: '승인', exact: true })).toBeVisible()
    await expect(lead.getByRole('button', { name: '검토 요청 취소', exact: true })).toHaveCount(0)

    const r = await api.lead.call('POST', `/api/docs/${doc.id}/withdraw`)
    expect(r.status).toBe(403)
    expect(r.body.detail).toBe('검토를 요청한 사람만 취소할 수 있습니다.')
    // 검토 중이 아닌 문서는 거둘 것이 없다.
    const personal = await api.member.createDoc({ title: `개인 ${tag}`, content: '본문', epicId: g3Epic.id })
    const r2 = await api.member.call('POST', `/api/docs/${personal.id}/withdraw`)
    expect(r2.status).toBe(422)
    expect(r2.body.detail).toBe('검토 중인 문서가 아닙니다.')
  })

  test.describe('팀장이 작성자일 때', () => {
    test.use({ role: 'lead' })

    test('«검토 요청 취소» 가 «반려» · «승인» 옆에 함께 있다 (K-1)', async ({ page, api, tag, g3Epic }) => {
      const doc = await reviewDoc(api.lead, { title: `팀장이 올린 ${tag}`, content: '본문', epicId: g3Epic.id })
      await openDoc(page, doc.id)
      for (const name of ['검토 요청 취소', '반려', '승인']) {
        await expect(page.getByRole('button', { name, exact: true })).toBeVisible()
      }
      await page.getByRole('button', { name: '검토 요청 취소', exact: true }).click()
      await expect(note(page, '검토 요청을 취소했습니다. 다시 고칠 수 있습니다.')).toBeVisible()
      await expect(docBadge(page).getByText('개인 문서', { exact: true })).toBeVisible()
    })
  })

  test('승인본이 있던 문서는 취소하면 팀 문서로 돌아간다 — 고친 본문은 남고 다시 «변경 승인 요청» 을 할 수 있다 (§9-3)', async ({ page, api, tag, g3Epic }) => {
    const doc = await api.member.createDoc({ title: `개정 거둘 문서 ${tag}`, content: '승인된 첫 판', epicId: g3Epic.id })
    await api.member.requestReview(doc.id)
    await api.lead.approveDoc(doc.id)
    await editDocBody(api.member, doc.id, `승인된 첫 판\n고친 줄 ${tag}`)
    await api.member.requestReview(doc.id)

    await openDoc(page, doc.id)
    await expect(docBadge(page).getByText('검토 중', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: '검토 요청 취소', exact: true }).click()
    await expect(note(page, '검토 요청을 취소했습니다. 다시 고칠 수 있습니다.')).toBeVisible()
    await expect(docBadge(page).getByText('팀 문서', { exact: true })).toBeVisible()
    await expect(body(page)).toHaveValue(`승인된 첫 판\n고친 줄 ${tag}`)
    await expect(page.getByRole('button', { name: '변경 승인 요청', exact: true })).toBeVisible()
    expect((await api.member.getDoc(doc.id)).state).toBe('team')
  })

  test('취소하면 팀장의 «나를 기다리는 것» 에서 그 항목이 빠진다 (§9-4)', async ({ page, pageAs, api, tag, g3Epic }) => {
    const doc = await reviewDoc(api.member, { title: `기다림 빠질 문서 ${tag}`, content: '본문', epicId: g3Epic.id })
    const lead = await pageAs('lead')
    await gotoSurface(lead, 'today')
    const waiting = lead.getByRole('link', { name: new RegExp(`^«기다림 빠질 문서 ${tag}» 팀 문서 승인 요청`) })
    await expect(waiting).toBeVisible()

    await openDoc(page, doc.id)
    await page.getByRole('button', { name: '검토 요청 취소', exact: true }).click()
    await expect(note(page, '검토 요청을 취소했습니다. 다시 고칠 수 있습니다.')).toBeVisible()

    await lead.reload()
    await expect(lead.getByRole('heading', { level: 1, name: '홈', exact: true })).toBeVisible()
    await expect(waiting).toHaveCount(0)
    expect((await api.lead.inbox()).some((i) => i.refId === doc.id && i.kind === 'promotion')).toBe(false)
  })

  test('실행 이력(감사)에 «검토 요청» 과 «검토 요청 취소» 가 한 줄씩 남는다 (§9-5)', async ({ page, pageAs, api, sessions, tag, g3Epic }) => {
    const doc = await reviewDoc(api.member, { title: `감사 남을 문서 ${tag}`, content: '본문', epicId: g3Epic.id })
    await openDoc(page, doc.id)
    await page.getByRole('button', { name: '검토 요청 취소', exact: true }).click()
    await expect(note(page, '검토 요청을 취소했습니다. 다시 고칠 수 있습니다.')).toBeVisible()

    const lead = await pageAs('lead')
    await openAudit(lead)
    const withdrawn = auditRowWith(lead, 'doc', doc.id, '검토 요청 취소')
    await expect(withdrawn).toHaveCount(1)
    await expect(withdrawn).toContainText(sessions.member.user.name)
    await expect(auditRowWith(lead, 'doc', doc.id, '검토 요청')).toHaveCount(1)
  })

  test('보는 사이 팀장이 먼저 승인했으면 «검토 중인 문서가 아닙니다.» 를 띄운다 — 사유가 «알 수 없는 오류» 로 뭉개지지 않는다 (§7 서버 거절)', async ({ page, api, tag, g3Epic }) => {
    const doc = await reviewDoc(api.member, { title: `먼저 승인될 문서 ${tag}`, content: '본문', epicId: g3Epic.id })
    await openDoc(page, doc.id)
    await expect(page.getByRole('button', { name: '검토 요청 취소', exact: true })).toBeVisible()
    await api.lead.approveDoc(doc.id)

    const refused = waitForApi(page, 'POST', `/api/docs/${doc.id}/withdraw`)
    await page.getByRole('button', { name: '검토 요청 취소', exact: true }).click()
    expect((await refused).status()).toBe(422)
    await expect(note(page, '검토 중인 문서가 아닙니다.')).toBeVisible()
  })

  /*
   * 거절당하면 사유를 띄우고 **다시 읽는다**(`knowledge.tsx` settle). 예전에는 안내 줄만 바꾸고 다시 읽지 않아
   * 이미 팀 문서가 된 문서에 «검토 중» · «검토 요청 취소» 가 남았다(2026-10-24 이 시험이 잡았다).
   */
  test('거절당한 뒤에는 지금 상태로 다시 그린다 — 이미 승인된 문서에 «검토 중» · «검토 요청 취소» 가 남지 않고, 거절 사유는 남는다', async ({ page, api, tag, g3Epic }) => {
    const doc = await reviewDoc(api.member, { title: `거절 뒤 다시 그림 ${tag}`, content: '본문', epicId: g3Epic.id })
    await openDoc(page, doc.id)
    await api.lead.approveDoc(doc.id)
    const refused = waitForApi(page, 'POST', `/api/docs/${doc.id}/withdraw`)
    await page.getByRole('button', { name: '검토 요청 취소', exact: true }).click()
    expect((await refused).status()).toBe(422)

    await expect(docBadge(page).getByText('팀 문서', { exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: '검토 요청 취소', exact: true })).toHaveCount(0)
    await expect(note(page, '검토 중인 문서가 아닙니다.')).toBeVisible()
  })
})

test.describe('팀 문서 — 수정본 · 대조', () => {
  /** 팀원이 쓰고 팀장이 승인한, 절 두 개짜리 팀 문서. */
  const approvedDoc = async (api: { member: WaggleApi; lead: WaggleApi }, title: string, epicId: string, tag: string) => {
    const doc = await api.member.createDoc({ title, content: `# 개요\n원래 문장 ${tag}\n\n# 절차\n첫째 단계`, epicId })
    await api.member.requestReview(doc.id)
    await api.lead.approveDoc(doc.id)
    return doc
  }

  test('팀 문서를 고쳐 저장하면 «고치는 중 / 승인본» 이 갈리고 — 승인본은 AI 가 지금 읽는 원문, 목차로 절을 편다', async ({ page, api, tag, g3Epic }) => {
    const doc = await approvedDoc(api, `개정할 문서 ${tag}`, g3Epic.id, tag)
    await openDoc(page, doc.id)
    await expect(docBadge(page).getByText('팀 문서', { exact: true })).toBeVisible()
    // 승인본과 같을 때는 갈림 토글도 «변경 승인 요청» 도 없다.
    await expect(page.getByRole('button', { name: '승인본', exact: true })).toHaveCount(0)
    await expect(page.getByRole('button', { name: '변경 승인 요청', exact: true })).toHaveCount(0)

    await body(page).fill(`# 개요\n원래 문장 ${tag}\n\n# 절차\n첫째 단계\n둘째 단계 ${tag}`)
    await page.getByRole('button', { name: '저장', exact: true }).click()
    await expect(note(page, '저장했습니다.')).toBeVisible()

    await expect(page.getByRole('button', { name: '고치는 중', exact: true })).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByText('AI 는 아직 이걸 읽지 않습니다.', { exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: '변경 승인 요청', exact: true })).toBeVisible()

    await page.getByRole('button', { name: '승인본', exact: true }).click()
    await expect(page.getByRole('button', { name: '승인본', exact: true })).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByText('AI 가 지금 읽고 있는 것입니다.', { exact: true })).toBeVisible()
    await expect(body(page)).toHaveCount(0)
    await expect(page.getByText('승인본 목차', { exact: true })).toBeVisible()
    await expect(page.getByText(`둘째 단계 ${tag}`)).toHaveCount(0)

    const section = page.getByRole('button', { name: '절차', exact: true })
    await section.click()
    await expect(section).toHaveAttribute('aria-pressed', 'true')
    // 그 절의 원문만 편다(승인본 전체 글과 따로). 옆 칸 «AI 요약» 의 핵심어에도 같은 말이 있어 원문 칸으로 고른다.
    await expect(page.locator('pre').filter({ hasText: /^첫째 단계$/ })).toBeVisible()
  })

  test('«승인본과 대조» 는 늘어난 줄을 + 로, 승인본이 없으면 «아직 승인본이 없습니다.»', async ({ page, api, tag, g3Epic }) => {
    const doc = await approvedDoc(api, `대조할 문서 ${tag}`, g3Epic.id, tag)
    await editDocBody(api.member, doc.id, `# 개요\n원래 문장 ${tag}\n\n# 절차\n첫째 단계\n덧붙인 줄 ${tag}`)
    await openDoc(page, doc.id)
    const views = page.getByRole('navigation', { name: '문서 보기' })
    await views.getByRole('button', { name: '승인본과 대조', exact: true }).click()
    await expect(views.getByRole('button', { name: '승인본과 대조', exact: true })).toHaveAttribute('aria-current', 'page')
    await expect(page.getByText('+1', { exact: true })).toBeVisible()
    await expect(page.getByText('−0', { exact: true })).toBeVisible()
    await expect(page.getByText(`덧붙인 줄 ${tag}`, { exact: true })).toBeVisible()

    const personal = await api.member.createDoc({ title: `승인본 없는 문서 ${tag}`, content: '초안', epicId: g3Epic.id })
    await openDoc(page, personal.id)
    await page.getByRole('navigation', { name: '문서 보기' }).getByRole('button', { name: '승인본과 대조', exact: true }).click()
    await expect(page.getByText('아직 승인본이 없습니다.', { exact: true })).toBeVisible()
  })

  test('«수정본 버리기» 는 본문을 승인본으로 되돌린다', async ({ page, api, tag, g3Epic }) => {
    const doc = await approvedDoc(api, `되돌릴 문서 ${tag}`, g3Epic.id, tag)
    const approved = (await api.member.getDoc(doc.id)).approvedBody as string
    await openDoc(page, doc.id)
    await body(page).fill(`${approved}\n버릴 줄 ${tag}`)
    const discard = page.getByRole('button', { name: '수정본 버리기', exact: true })
    await expect(discard).toBeVisible()
    const gone = waitForApi(page, 'DELETE', `/api/docs/${doc.id}/revision`)
    await discard.click()
    expect((await gone).ok()).toBe(true)
    await expect(body(page)).toHaveValue(approved)
    await expect(page.getByText('저장하지 않은 변경이 있습니다.', { exact: true })).toHaveCount(0)
  })

  /*
   * 화면은 문서를 «뒤에서» 여러 번 다시 읽는다 — AI 요약 «다시 읽기», 요약이 끝날 때까지 4초마다(승인 직후 늘 돈다),
   * 첨부 요약 기다리기. 예전에는 그때마다 본문 칸을 서버 값으로 덮어 저장하지 않은 수정이 사라졌다(2026-10-24 이 시험이 잡았다).
   * 이제 손대지 않은 칸만 따라간다(`knowledge.tsx` DocDetail 의 base). 이 시험은 사람이 누르는 «다시 읽기» 로 그 길을 결정적으로 밟는다.
   */
  test('고치던 본문은 화면이 뒤에서 문서를 다시 읽어도 지워지지 않는다 — AI 요약 «다시 읽기» 를 눌러도', async ({ page, api, tag, g3Epic }) => {
    const doc = await approvedDoc(api, `덮이는 본문 ${tag}`, g3Epic.id, tag)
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

  test('팀 문서를 고치고 저장하지 않아도 «변경 승인 요청» 이 서고 — 누르면 먼저 저장하고 그 글로 요청한다', async ({ page, api, tag, g3Epic }) => {
    const doc = await approvedDoc(api, `저장 전 변경 요청 ${tag}`, g3Epic.id, tag)
    await openDoc(page, doc.id)
    await expect(page.getByRole('button', { name: '변경 승인 요청', exact: true })).toHaveCount(0)
    const typed = `# 개요\n원래 문장 ${tag}\n\n# 절차\n첫째 단계\n저장 안 한 둘째 단계 ${tag}`
    await body(page).fill(typed)

    const order = trackSaveAndPromote(page, doc.id)
    const promoted = waitForApi(page, 'POST', `/api/docs/${doc.id}/promote`)
    await page.getByRole('button', { name: '변경 승인 요청', exact: true }).click()
    expect((await promoted).ok()).toBe(true)
    expect(order).toEqual(['저장', '올리기'])
    await expect(note(page, '변경 승인을 요청했습니다.')).toBeVisible()
    await expect(docBadge(page).getByText('검토 중', { exact: true })).toBeVisible()
    await expect(body(page)).toHaveValue(typed)
    const after = await api.member.getDoc(doc.id)
    expect(after.state).toBe('review')
    expect(after.body).toBe(typed)
  })

  test('«변경 승인 요청» → 팀장이 승인하면 새 승인본이 되고, 승인 이력이 두 줄이 된다', async ({ page, api, tag, g3Epic }) => {
    const doc = await approvedDoc(api, `두 번 승인할 문서 ${tag}`, g3Epic.id, tag)
    await editDocBody(api.member, doc.id, `# 개요\n바뀐 문장 ${tag}\n\n# 절차\n첫째 단계`)
    await openDoc(page, doc.id)
    await page.getByRole('button', { name: '변경 승인 요청', exact: true }).click()
    await expect(note(page, '변경 승인을 요청했습니다.')).toBeVisible()
    await expect(docBadge(page).getByText('검토 중', { exact: true })).toBeVisible()

    await api.lead.approveDoc(doc.id)
    await page.reload()
    await expect(docBadge(page).getByText('팀 문서', { exact: true })).toBeVisible()
    await page.getByRole('navigation', { name: '문서 보기' }).getByRole('button', { name: '승인 이력', exact: true }).click()
    await expect(page.getByRole('row').filter({ has: page.getByRole('cell', { name: '승인', exact: true }) })).toHaveCount(2)
    expect((await api.member.getDoc(doc.id)).approvedBody).toContain(`바뀐 문장 ${tag}`)
  })
})
