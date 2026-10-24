import type { Page } from '@playwright/test'
import { expectSurface, gotoSurface, openFromRail, waitForApi, type WaggleApi } from './fixtures.ts'
import { test, expect, expectBothThemesRender, failWith, goOffline, moveToCategory, patchJson, statusName, tabUntil } from './helpers/g1.ts'

/**
 * `releases` — 릴리스(옛 이름 «내보내기»). 기획서는 추가분만 있다(`docs-v2/06-screens/releases.md` — R-1~R-3).
 * 출처는 그 추가분과 SURFACES §3.12(이번에 끝난 이슈로 목록 구성 · «설명 초안»(완료 이슈를 근거로) · 사람이 고쳐 확정 ·
 * 지난 내보내기 이력) · `design-system/screens/releases/README.md`(Rel1~3) · 화면 `src/screens/releases.tsx` ·
 * 권한 스킴 contracts `permission.ts`(`release_manage: ['admin', 'lead']`).
 *
 * 릴리스를 지우는 길이 없다(서버에 DELETE 가 없다) — 이름에 난수 접미사를 붙여 남긴다.
 * 이 파일의 기본 페이지는 **팀장**이다(릴리스 관리는 팀장·관리자 권한).
 *
 * ── 출처 → 시험 ────────────────────────────────────────────────────────
 *  레일 도달 · 단축키 `g v`                         → 「레일 «릴리스» 로 들어오고 …」
 *  빈 상태                                          → 「릴리스가 하나도 없으면 …」
 *  Rel1 목록·상세 · 릴리스 만들기                     → 「«새 릴리스» — …」 · 「같은 이름이면 …」 · 서버 E2E ⑰
 *  Rel2 이슈 담기 — 이번에 끝난 이슈로 목록 구성      → 「이슈 담기 — «완료만» 이 기본이고 …」 · 「끝나지 않은 이슈를 담으면 …」
 *  Rel3 설명 초안 — 완료 이슈를 근거로, 근거 없으면 막는다 → 「담긴 이슈가 없으면 «설명 초안» 을 누를 수 없다 …」 · 「설명 초안 — …」
 *  사람이 고쳐 확정 · R-3                             → 「설명을 고치고 칸을 벗어나면 저장된다 …」 · 「«확정» 한 설명은 저장된다 …」
 *  지난 내보내기 이력(릴리스됨)                        → 「«릴리스» 하면 «릴리스됨» 이 되고 …」
 *  권한 스킴 release_manage · A-13.1(권한 없는 컨트롤은 부재) · R-1 → 「팀원에게는 «새 릴리스» 가 없다 …」 · 서버 E2E ⑰
 *  오류 · 저하                                         → 「불러오지 못하면 …」 · 「연결이 끊기면 …」
 *  키보드(R-82)                                        → 「마우스 없이 릴리스를 만든다」
 *  라이트/다크                                         → 「라이트·다크 둘 다에서 릴리스가 그려진다」
 *
 * ── 자동화하지 않은 것 ────────────────────────────────────────────────
 *  배포 실행 — SURFACES §3.12 비책임(범위 밖).
 *  릴리스 이름·예정일 고치기 — 화면에 고치는 칸이 없다(서버 `PATCH /api/releases/:id` 는 받는다).
 */

test.use({ role: 'lead' })

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const list = (page: Page) => page.getByRole('navigation', { name: '릴리스' })
/** 목록의 그 릴리스 — 단추 이름이 «이름 + 상태 · 날짜» 라 이름으로 시작하는 것을 찾는다. */
const entry = (page: Page, name: string) => list(page).getByRole('button', { name: new RegExp(`^${escapeRe(name)}`) })
const titleOf = (page: Page, name: string) => page.getByRole('heading', { level: 1, name, exact: true })
/** 열린 릴리스의 머리(제목·상태·예정일·단추) — 머리 묶음의 이름은 릴리스 이름이다. */
const detailHead = (page: Page, name: string) => page.getByRole('group', { name, exact: true })

/** 화면이 날짜를 그리는 꼴(`toLocaleDateString('ko-KR', { month: 'numeric', day: 'numeric' })`) — 브라우저에서 만든다. */
const md = (page: Page, iso: string) =>
  page.evaluate((at) => new Date(at).toLocaleDateString('ko-KR', { month: 'numeric', day: 'numeric' }), iso)

async function openRelease(page: Page, name: string): Promise<void> {
  await gotoSurface(page, 'releases')
  await entry(page, name).click()
  await expect(titleOf(page, name)).toBeVisible()
}

/** 완료 이슈 하나 — 상태 이름을 박지 않는다(범주로 옮긴다). */
async function doneIssue(api: WaggleApi, title: string) {
  const issue = await api.createIssue({ type: 'task', title })
  await moveToCategory(api, issue.id, 'done')
  return issue
}

test.describe('릴리스 — 들어오기와 만들기', () => {
  test('레일 «릴리스» 로 들어오고 `g v` 로도 온다 — 왼쪽 목록과 «새 릴리스»', async ({ page }) => {
    await gotoSurface(page, 'today')
    await openFromRail(page, 'releases')
    await expect(list(page)).toBeVisible()
    await expect(list(page).getByRole('button', { name: '새 릴리스', exact: true })).toBeVisible()

    await gotoSurface(page, 'today')
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    await page.keyboard.press('g')
    await page.keyboard.press('v')
    await expectSurface(page, 'releases')
  })

  test('릴리스가 하나도 없으면 «아직 릴리스가 없습니다.» 와 «릴리스를 고르거나 새로 만드세요.»', async ({ page }) => {
    await patchJson(page, /^\/api\/projects\/[^/]+\/releases$/, () => [])
    await gotoSurface(page, 'releases')
    await expect(list(page)).toContainText('아직 릴리스가 없습니다.')
    await expect(page.getByText('릴리스를 고르거나 새로 만드세요.', { exact: true })).toBeVisible()
    await expect(page.getByText('무엇을 언제 내보냈는지 여기 남습니다.', { exact: true })).toBeVisible()
  })

  test('«새 릴리스» — 이름이 있어야 만들고, 만들면 그 릴리스가 «계획» 으로 열리며 목록에 예정일과 함께 선다 (Rel1)', async ({ page, tag }) => {
    await gotoSurface(page, 'releases')
    const name = `v-${tag}`
    await list(page).getByRole('button', { name: '새 릴리스', exact: true }).click()
    const dlg = page.getByRole('dialog', { name: '새 릴리스' })
    await expect(dlg.getByRole('button', { name: '만들기', exact: true })).toBeDisabled()
    const nameInput = dlg.getByLabel('이름', { exact: true })
    await expect(nameInput).toBeFocused()
    await nameInput.fill(name)
    await dlg.getByLabel('예정일', { exact: true }).fill('2031-05-20')
    const made = waitForApi(page, 'POST', /^\/api\/projects\/[^/]+\/releases$/)
    await dlg.getByRole('button', { name: '만들기', exact: true }).click()
    expect((await made).ok()).toBe(true)

    await expect(dlg).toHaveCount(0)
    await expect(titleOf(page, name)).toBeVisible()
    const due = await md(page, '2031-05-20T00:00:00.000Z')
    await expect(detailHead(page, name).getByText('계획', { exact: true })).toBeVisible()
    await expect(detailHead(page, name).getByText(`예정 ${due}`, { exact: true })).toBeVisible()
    await expect(entry(page, name)).toHaveAttribute('aria-current', 'page')
    await expect(entry(page, name)).toContainText(`계획 · ${due} 예정`)
    await expect(page.getByText('아직 담긴 이슈가 없습니다.', { exact: true })).toBeVisible()
  })

  /*
   * 서버는 같은 이름을 409 `conflict` + detail «같은 이름의 릴리스가 있습니다.» 로 거절한다. 화면은 서버가 적은 사정(detail)을
   * 그대로 보인다 — `conflict` 의 카탈로그 문구(«다른 사람이 먼저 수정했습니다…»)는 이 거절에는 거짓말이다.
   */
  test('같은 이름이면 «같은 이름의 릴리스가 있습니다.» 라고 말한다 — «다른 사람이 먼저 수정했습니다» 가 아니다', async ({ page, api, me, tag }) => {
    const name = `겹침-${tag}`
    await api.lead.ok('POST', `/api/projects/${me!.projectId}/releases`, { name })
    await gotoSurface(page, 'releases')
    await list(page).getByRole('button', { name: '새 릴리스', exact: true }).click()
    const dlg = page.getByRole('dialog', { name: '새 릴리스' })
    await dlg.getByLabel('이름', { exact: true }).fill(name)
    await dlg.getByRole('button', { name: '만들기', exact: true }).click()
    await expect(dlg).toContainText('같은 이름의 릴리스가 있습니다.')
    await expect(dlg).not.toContainText('다른 사람이 먼저 수정했습니다')
  })

  test('마우스 없이 릴리스를 만든다 — Tab 으로 «새 릴리스», 이름은 바로 입력, Tab 으로 «만들기» (R-82)', async ({ page, tag }) => {
    await gotoSurface(page, 'releases')
    const name = `kbd-${tag}`
    await tabUntil(page, list(page).getByRole('button', { name: '새 릴리스', exact: true }))
    await page.keyboard.press('Enter')
    const dlg = page.getByRole('dialog', { name: '새 릴리스' })
    await expect(dlg.getByLabel('이름', { exact: true })).toBeFocused()
    await page.keyboard.type(name)
    await tabUntil(page, dlg.getByRole('button', { name: '만들기', exact: true }), 10)
    await page.keyboard.press('Enter')
    await expect(titleOf(page, name)).toBeVisible()
  })
})

test.describe('릴리스 — 이슈 담기 · 설명', () => {
  test('이슈 담기 — «완료만» 이 기본이고, 고른 완료 이슈가 «담긴 이슈» 표에 상태와 함께 선다 — «빼기» 로 뺀다 (Rel2)', async ({ page, api, me, tag }) => {
    const rel = await api.lead.ok('POST', `/api/projects/${me!.projectId}/releases`, { name: `담기-${tag}` })
    const done = await doneIssue(api.lead, `릴리스 완료 이슈 ${tag}`)
    const open = await api.lead.createIssue({ type: 'task', title: `릴리스 안 끝난 이슈 ${tag}` })
    const doneName = await statusName(api.lead, 'done')
    await openRelease(page, rel.name)

    await page.getByRole('button', { name: '이슈 담기', exact: true }).click()
    const dlg = page.getByRole('dialog', { name: '이슈 담기' })
    await expect(dlg.getByRole('checkbox', { name: '완료만', exact: true })).toBeChecked()
    await expect(dlg.getByRole('checkbox', { name: `${done.key} 고르기`, exact: true })).toBeVisible()
    await expect(dlg.getByRole('checkbox', { name: `${open.key} 고르기`, exact: true })).toHaveCount(0)
    await expect(dlg.getByRole('button', { name: '선택한 0건 담기', exact: true })).toBeDisabled()

    await dlg.getByRole('checkbox', { name: `${done.key} 고르기`, exact: true }).check()
    await dlg.getByRole('button', { name: '선택한 1건 담기', exact: true }).click()
    await expect(dlg).toHaveCount(0)

    const row = page.getByRole('row', { name: new RegExp(escapeRe(done.title)) })
    await expect(row.getByRole('cell')).toHaveText([done.key, done.title, doneName, '빼기'])
    await expect(row.getByRole('link', { name: done.key, exact: true })).toHaveAttribute('href', `#/issue?key=${done.key}`)
    await expect(page.getByText(/아직 끝나지 않은 이슈가/)).toHaveCount(0)

    await row.getByRole('button', { name: '빼기', exact: true }).click()
    await expect(row).toHaveCount(0)
    await expect(page.getByText('아직 담긴 이슈가 없습니다.', { exact: true })).toBeVisible()
  })

  test('끝나지 않은 이슈를 담으면 «아직 끝나지 않은 이슈가 1건 담겨 있습니다.» 로 알린다', async ({ page, api, me, tag }) => {
    const rel = await api.lead.ok('POST', `/api/projects/${me!.projectId}/releases`, { name: `미완-${tag}` })
    const open = await api.lead.createIssue({ type: 'task', title: `릴리스 미완 이슈 ${tag}` })
    await openRelease(page, rel.name)

    await page.getByRole('button', { name: '이슈 담기', exact: true }).click()
    const dlg = page.getByRole('dialog', { name: '이슈 담기' })
    await dlg.getByRole('checkbox', { name: '완료만', exact: true }).uncheck()
    await dlg.getByRole('checkbox', { name: `${open.key} 고르기`, exact: true }).check()
    await dlg.getByRole('button', { name: '선택한 1건 담기', exact: true }).click()
    await expect(page.getByText('아직 끝나지 않은 이슈가 1건 담겨 있습니다.', { exact: true })).toBeVisible()
  })

  test('담긴 이슈가 없으면 «설명 초안» 을 누를 수 없다 — 근거가 없다고 말한다 (Rel3)', async ({ page, api, me, tag }) => {
    const rel = await api.lead.ok('POST', `/api/projects/${me!.projectId}/releases`, { name: `빈-${tag}` })
    await openRelease(page, rel.name)
    const draft = page.getByRole('button', { name: '설명 초안', exact: true })
    await expect(draft).toBeDisabled()
    await expect(draft).toHaveAttribute('title', '담긴 이슈가 없어 초안을 만들 수 없습니다.')
  })

  test('설명 초안 — 담긴 완료 이슈마다 한 줄(«키: 제목»), «확정» 하면 설명 칸에 들어간다 (Rel3 · 근거 있는 초안)', async ({ page, api, me, tag }) => {
    const rel = await api.lead.ok('POST', `/api/projects/${me!.projectId}/releases`, { name: `초안-${tag}` })
    const done = await doneIssue(api.lead, `초안 근거 이슈 ${tag}`)
    await api.lead.ok('POST', `/api/releases/${rel.id}/issues/${done.id}`, {})
    await openRelease(page, rel.name)

    const drafted = waitForApi(page, 'POST', `/api/releases/${rel.id}/notes-draft`)
    await page.getByRole('button', { name: '설명 초안', exact: true }).click()
    expect((await drafted).ok()).toBe(true)
    const box = page.locator('section').filter({ hasText: '이슈 1건에서' })
    await expect(box).toContainText('설명 초안')
    await expect(box).toContainText(`- ${done.key}: ${done.title}`)

    await box.getByRole('button', { name: '확정', exact: true }).click()
    await expect(box).toHaveCount(0)
    await expect(page.getByLabel('릴리스 설명', { exact: true })).toHaveValue(`- ${done.key}: ${done.title}`)
  })

  /*
   * «확정» 은 **누르는 즉시 저장한다**(추가분 R-3 · SURFACES §3.12 «사람이 고쳐 확정»). 예전에는 설명 칸에 옮겨 적기만 하고
   * 저장은 칸의 `onBlur` 에서만 일어나서, 확정하고 다른 릴리스를 누르거나 새로 열면 사라졌다.
   */
  test('«확정» 한 설명은 누르는 즉시 저장된다 — 다시 열어도 남는다 (§3.12 사람이 고쳐 확정 · R-3)', async ({ page, api, me, tag }) => {
    const rel = await api.lead.ok('POST', `/api/projects/${me!.projectId}/releases`, { name: `확정-${tag}` })
    const done = await doneIssue(api.lead, `확정 근거 이슈 ${tag}`)
    await api.lead.ok('POST', `/api/releases/${rel.id}/issues/${done.id}`, {})
    await openRelease(page, rel.name)

    await page.getByRole('button', { name: '설명 초안', exact: true }).click()
    const saved = waitForApi(page, 'PATCH', `/api/releases/${rel.id}`)
    await page.getByRole('button', { name: '확정', exact: true }).click()
    expect((await saved).ok()).toBe(true)
    await expect(page.getByLabel('릴리스 설명', { exact: true })).toHaveValue(`- ${done.key}: ${done.title}`)

    await page.reload()
    await entry(page, rel.name).click()
    await expect(titleOf(page, rel.name)).toBeVisible()
    await expect(page.getByLabel('릴리스 설명', { exact: true })).toHaveValue(`- ${done.key}: ${done.title}`)
  })

  test('설명을 고치고 칸을 벗어나면 저장된다 — 다시 열어도 남는다 (§3.12 사람이 고쳐 확정)', async ({ page, api, me, tag }) => {
    const rel = await api.lead.ok('POST', `/api/projects/${me!.projectId}/releases`, { name: `설명-${tag}` })
    await openRelease(page, rel.name)
    const notes = page.getByLabel('릴리스 설명', { exact: true })
    const text = `이번 판에서 달라진 것 ${tag}`

    await notes.fill(text)
    const saved = waitForApi(page, 'PATCH', `/api/releases/${rel.id}`)
    await notes.blur()
    expect((await saved).ok()).toBe(true)

    await page.reload()
    await entry(page, rel.name).click()
    await expect(notes).toHaveValue(text)
  })

  test('«릴리스» 하면 «릴리스됨» 이 되고 담기·초안·빼기·설명 고치기가 사라진다 — 목록에 내보낸 날이 남는다 (§3.12 지난 내보내기 이력)', async ({ page, api, me, tag }) => {
    const rel = await api.lead.ok('POST', `/api/projects/${me!.projectId}/releases`, { name: `출시-${tag}` })
    const done = await doneIssue(api.lead, `출시 이슈 ${tag}`)
    await api.lead.ok('POST', `/api/releases/${rel.id}/issues/${done.id}`, {})
    await openRelease(page, rel.name)

    const released = waitForApi(page, 'POST', `/api/releases/${rel.id}/release`)
    await detailHead(page, rel.name).getByRole('button', { name: '릴리스', exact: true }).click()
    const body = await (await released).json()

    await expect(detailHead(page, rel.name).getByText('릴리스됨', { exact: true })).toBeVisible()
    for (const name of ['이슈 담기', '설명 초안', '빼기']) {
      await expect(page.getByRole('button', { name, exact: true })).toHaveCount(0)
    }
    await expect(detailHead(page, rel.name).getByRole('button', { name: '릴리스', exact: true })).toHaveCount(0)
    await expect(page.getByLabel('릴리스 설명', { exact: true })).toBeDisabled()
    await expect(entry(page, rel.name)).toContainText(`릴리스됨 · ${await md(page, body.releasedAt)}`)
    // 담긴 것은 그대로 남는다 — 무엇을 내보냈는지가 이력이다.
    await expect(page.getByRole('row', { name: new RegExp(escapeRe(done.title)) })).toBeVisible()
  })
})

test.describe('릴리스 — 권한 · 오류 · 테마', () => {
  /*
   * 권한 스킴의 `release_manage` 는 기본 «관리자·팀장»이다(contracts `permission.ts` DEFAULT_PERMISSION_GRANTS).
   * 권한이 없으면 만들기·담기·빼기·초안·«릴리스» 를 그리지 않고(A-13.1 «부재» · 추가분 R-1), 서버도 403 으로 막는다.
   * 읽기(목록 · 담긴 이슈 · 설명)는 누구나다.
   */
  test('팀원에게는 «새 릴리스» 도 고치는 단추도 없고, 주소로 만들어도 403 이다 — 읽기는 된다 (권한 스킴 release_manage · A-13.1)', async ({ pageAs, api, me, tag }) => {
    const mine = await api.member.me()
    expect(mine.permissions).not.toContain('release_manage')
    const rel = await api.lead.ok('POST', `/api/projects/${me!.projectId}/releases`, { name: `읽기-${tag}` })
    const done = await doneIssue(api.lead, `읽기 근거 이슈 ${tag}`)
    await api.lead.ok('POST', `/api/releases/${rel.id}/issues/${done.id}`, {})

    const page = await pageAs('member')
    await openRelease(page, rel.name)
    await expect(list(page).getByRole('button', { name: '새 릴리스', exact: true })).toHaveCount(0)
    // 상세 머리(레일의 «릴리스» 단추와 헷갈리지 않게 머리 안에서 찾는다)와 담긴 이슈 줄.
    for (const name of ['이슈 담기', '설명 초안', '릴리스']) {
      await expect(detailHead(page, rel.name).getByRole('button', { name, exact: true })).toHaveCount(0)
    }
    const row = page.getByRole('row', { name: new RegExp(escapeRe(done.title)) })
    await expect(row).toBeVisible()
    await expect(row.getByRole('button', { name: '빼기', exact: true })).toHaveCount(0)
    await expect(page.getByLabel('릴리스 설명', { exact: true })).toHaveAttribute('readonly', '')

    const made = await api.member.call('POST', `/api/projects/${me!.projectId}/releases`, { name: `팀원-${tag}` })
    expect(made.status).toBe(403)
    expect(made.body?.detail).toBe('릴리스는 팀장·관리자만 관리할 수 있습니다.')
  })

  test('불러오지 못하면 그 이유를 가운데에 말한다 — 목록은 계속 쓸 수 있다', async ({ page }) => {
    await failWith(page, /^\/api\/projects\/[^/]+\/releases$/, 500, { code: 'unreachable', message: '서버에 연결할 수 없습니다. 잠시 후 다시 시도하세요.' })
    await gotoSurface(page, 'releases')
    await expect(page.getByText('서버에 연결할 수 없습니다. 잠시 후 다시 시도하세요.', { exact: true })).toBeVisible()
    await expect(list(page).getByRole('button', { name: '새 릴리스', exact: true })).toBeEnabled()
  })

  test('연결이 끊기면 «새 릴리스» 를 막는다', async ({ page }) => {
    await goOffline(page, /^\/api\/projects\/[^/]+\/releases$/)
    await gotoSurface(page, 'releases')
    await expect(list(page).getByRole('button', { name: '새 릴리스', exact: true })).toBeDisabled()
  })

  test('라이트·다크 둘 다에서 릴리스가 그려진다', async ({ account, pageAs }) => {
    const acc = await account('lead')
    const page = await pageAs(acc.session)
    await expectBothThemesRender(page, () => gotoSurface(page, 'releases'), list(page).getByText('릴리스', { exact: true }))
  })
})
