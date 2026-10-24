import type { APIRequestContext, Page } from '@playwright/test'
import { ROLE_LABEL, ROLES, expectSurface, gotoSurface, openFromRail, rail, waitForApi } from './fixtures.ts'
import { test, expect, expectBothThemesRender, failWith, sectionByHeading, tabUntil } from './helpers/g1.ts'

/**
 * `my-settings` — 내 설정. 기획서는 추가분만 있다(`docs-v2/06-screens/my-settings.md` — M-1~M-5 · SURFACES §2 의 17종 밖).
 * 출처는 그 추가분과 화면 코드 `src/screens/my-settings.tsx` · `access-tokens.tsx` · `mcp-servers.tsx` 와
 * AGENTS.md 「MCP」(등록 두 자리 · 루프백 거절 · 비밀은 이름만) · 「반대 방향 — 바깥 도구가 Waggle 을 부른다」.
 *
 * **바꾸는 시험은 전부 새 계정으로 한다**(`account`). 공유 계정의 이름·테마·AI 키·비밀번호·MCP 를
 * 바꾸면 같은 시간에 도는 남의 시험이 흔들린다(레일 아래칸 이름을 보는 `entry.spec.ts` 등).
 * 공유 계정으로는 읽기만 한다. 그래서 `.global.spec.ts` 가 필요 없다.
 *
 * ── 출처 → 시험 ────────────────────────────────────────────────────────
 *  레일 도달 · 권한 없음(screens.ts «내 설정은 권한이 없다»)  → 「레일 «내 설정» 으로 들어오고…」 · 「«…» 누구나 같은 내 설정을 본다」
 *  내 AI 키 — 기본값은 가리지 않는다(my-settings.tsx 머리)    → 「내 AI 키 — 기본값은 …」
 *  내 AI 키 — 직접 넣은 키만 가린다 · 되돌리기                 → 「키를 등록하면 …」 · 「공백이 든 키는 …」 · 「키 입력은 키보드로 끝난다…」
 *  비밀번호 — 두 칸 대조 · 틀린 지금 비밀번호 · 바꾸면 모든 세션 끊김 → 「비밀번호 — 두 칸이 다르면…」 · 「지금 비밀번호가 틀리면…」 · 「비밀번호를 바꾸면…」
 *  프로필 — 이름은 어디서나 사람을 가리킨다(레일·상단 갱신)  → 「프로필 — 이름을 바꾸면 …」 · 「메일 형식이 아니면 …」
 *  테마 — 저장 즉시 적용 · 상단 스위치와 같은 값·같은 이름(M-2) · 서버에 남음 → 「테마 — 고르면 곧바로 칠하고…」
 *  보고 있는 중 표시 끄기                                      → 「«내가 보고 있는 이슈를 팀에 알리지 않기» …」
 *  알림 — 읽기 전용                                            → 「알림 — 다섯 사건이 사람 말로…」
 *  버전 — 앱·서버·서버 주소                                    → 「버전 — 앱은 «웹 브라우저» …」
 *  외부 도구 연결 — 토큰 한 번만 · 붙이는 줄 · 끊기(MCP 반대 방향) → 「외부 도구 연결 — …」 · 「만든 토큰으로 …」 · 「«복사» …」 · 「토큰 이름을 비우면 …」
 *  내 MCP 서버 — http·stdio 둘 다(개인 자리) · 비밀은 이름만    → 「내 MCP 서버 — http 서버를 등록하면 …」 · 「stdio 는 …」
 *  MCP 루프백 거절(AGENTS.md) · M-5 칸 유지                     → 「루프백 주소는 등록 때 거절하고…」 · 「등록이 거절돼도 적던 칸이 남는다…」
 *  MCP «이름=값» 검사 · 연결 확인 · M-4 고르기 이름              → 「«이름=값» 모양이 아닌 …」 · 「«연결 확인» 은 …」 · 「stdio 는 …」
 *  비밀번호 칸 이름표(M-3)                                      → 「비밀번호 — …」(이름표로 찾는다)
 *  오류 표시 · M-1                                              → 「불러오지 못하면 그 이유를 위에 한 줄로 알린다…」 · 「키를 못 불러오면 …«다시 시도»」
 *  라이트/다크                                                  → 「라이트·다크 둘 다에서 내 설정이 그려진다」
 *
 * ── 자동화하지 않은 것 ────────────────────────────────────────────────
 *  stdio 서버의 «연결 확인» — 데스크탑 브로커가 그 사람 컴퓨터에서 띄운다. 브라우저에는 브로커가 없다.
 *  배포 설정(`MCP_SERVERS`)에서 온 «고정» 줄 — E2E 스택이 배포 설정 서버를 두지 않는다(서버 설정은 시험이 못 바꾼다).
 *  틀린 비밀번호로 «옛 비밀번호로는 안 들어간다» — 로그인 실패 셈이 프록시 주소 하나로 쌓인다(README 함정). 새 비밀번호로 들어가는 것까지만 본다.
 */

const heading = (page: Page) => page.getByRole('heading', { level: 1, name: '내 설정', exact: true })

const SECTIONS = ['내 AI 키', '비밀번호', '내 MCP 서버', '외부 도구 연결', '프로필', '테마와 표시', '알림', '버전']

/** 바깥 도구가 붙는 첫 요청(`initialize`) — 토큰이 살아 있으면 401 이 아니다. */
async function mcpInitialize(request: APIRequestContext, token: string): Promise<number> {
  const res = await request.post('/api/mcp', {
    headers: { authorization: `Bearer ${token}`, accept: 'application/json, text/event-stream', 'content-type': 'application/json' },
    data: {
      jsonrpc: '2.0', id: 1, method: 'initialize',
      params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'waggle-ui-e2e', version: '0' } },
    },
  })
  return res.status()
}

test.describe('내 설정 — 들어오기', () => {
  test('레일 «내 설정» 으로 들어오고, 여덟 절이 다 보인다 — 키·비밀번호·MCP·외부 도구·프로필·테마·알림·버전', async ({ page }) => {
    await gotoSurface(page, 'today')
    await openFromRail(page, 'my-settings')
    await expect(heading(page)).toBeVisible()
    for (const name of SECTIONS) {
      await expect(page.getByRole('heading', { level: 2, name, exact: true })).toBeVisible()
    }
  })

  for (const role of ROLES) {
    test(`«${ROLE_LABEL[role]}» 누구나 같은 내 설정을 본다 — 권한이 걸린 화면이 아니다`, async ({ pageAs, sessions }) => {
      const page = await pageAs(role)
      await gotoSurface(page, 'my-settings')
      await expectSurface(page, 'my-settings')
      await expect(heading(page)).toBeVisible()
      await expect(sectionByHeading(page, '프로필')).toContainText(sessions[role].user.loginId)
      await expect(page.getByRole('heading', { level: 2, name: '내 MCP 서버', exact: true })).toBeVisible()
    })
  }
})

test.describe('내 설정 — 내 AI 키', () => {
  test('내 AI 키 — 기본값은 가리지 않고 «로그인아이디-waggle» 을 그대로 보인다', async ({ account, pageAs }) => {
    const me = await account('member')
    const page = await pageAs(me.session)
    await gotoSurface(page, 'my-settings')

    const key = sectionByHeading(page, '내 AI 키')
    await expect(key.getByText('기본값', { exact: true })).toBeVisible()
    await expect(key.getByText(`${me.loginId}-waggle`, { exact: true })).toBeVisible()
    await expect(key).toContainText('따로 발급받은 키가 있으면 바꾸세요.')
    await expect(key.getByRole('button', { name: '키 등록', exact: true })).toBeVisible()
    await expect(key.getByRole('button', { name: '기본값으로 되돌리기', exact: true })).toHaveCount(0)
  })

  test('키를 등록하면 원문 대신 끝 네 글자만 보이고, 새로 열어도 «직접 등록» 이며, «기본값으로 되돌리기» 로 돌아간다', async ({ account, pageAs, tag }) => {
    const me = await account('member')
    const page = await pageAs(me.session)
    await gotoSurface(page, 'my-settings')
    const key = sectionByHeading(page, '내 AI 키')
    const raw = `sk-g1-${tag}-abcd`

    await key.getByRole('button', { name: '키 등록', exact: true }).click()
    const input = key.getByLabel('새 키', { exact: true })
    await expect(input).toBeFocused()
    await expect(key.getByRole('button', { name: '저장', exact: true })).toBeDisabled()
    await input.fill(raw)
    const saved = waitForApi(page, 'PATCH', '/api/me/llm-key')
    await key.getByRole('button', { name: '저장', exact: true }).click()
    expect((await saved).ok()).toBe(true)

    await expect(page.getByText('내 AI 키를 저장했습니다.', { exact: true })).toBeVisible()
    await expect(key.getByText('직접 등록', { exact: true })).toBeVisible()
    await expect(key.getByText(/^•+abcd$/)).toBeVisible()
    await expect(page.getByText(raw)).toHaveCount(0)

    await page.reload()
    await expect(key.getByText('직접 등록', { exact: true })).toBeVisible()
    await expect(key.getByRole('button', { name: '키 바꾸기', exact: true })).toBeVisible()

    await key.getByRole('button', { name: '기본값으로 되돌리기', exact: true }).click()
    await expect(page.getByText('기본 키로 되돌렸습니다.', { exact: true })).toBeVisible()
    await expect(key.getByText('기본값', { exact: true })).toBeVisible()
    await expect(key.getByText(`${me.loginId}-waggle`, { exact: true })).toBeVisible()
  })

  test('공백이 든 키는 서버가 거절하고 그 이유를 그대로 보인다', async ({ account, pageAs }) => {
    const me = await account('member')
    const page = await pageAs(me.session)
    await gotoSurface(page, 'my-settings')
    const key = sectionByHeading(page, '내 AI 키')

    await key.getByRole('button', { name: '키 등록', exact: true }).click()
    await key.getByLabel('새 키', { exact: true }).fill('공백 있는 키')
    await key.getByRole('button', { name: '저장', exact: true }).click()
    await expect(page.getByText('AI 키는 공백 없는 1~200자여야 합니다.', { exact: true })).toBeVisible()
    await expect(key.getByText('기본값', { exact: true })).toBeVisible()
  })

  test('키 입력은 키보드로 끝난다 — Tab 으로 «키 등록», Esc 는 취소, Enter 는 저장 (R-82)', async ({ account, pageAs, tag }) => {
    const me = await account('member')
    const page = await pageAs(me.session)
    await gotoSurface(page, 'my-settings')
    const key = sectionByHeading(page, '내 AI 키')
    const register = key.getByRole('button', { name: '키 등록', exact: true })

    await tabUntil(page, register)
    await page.keyboard.press('Enter')
    const input = key.getByLabel('새 키', { exact: true })
    await expect(input).toBeFocused()
    await page.keyboard.type('지울-값')
    await page.keyboard.press('Escape')
    await expect(input).toHaveCount(0)
    await expect(key.getByText('기본값', { exact: true })).toBeVisible()

    await register.focus()
    await page.keyboard.press('Enter')
    await expect(input).toBeFocused()
    await page.keyboard.type(`sk-kbd-${tag}`)
    await page.keyboard.press('Enter')
    await expect(page.getByText('내 AI 키를 저장했습니다.', { exact: true })).toBeVisible()
    await expect(key.getByText('직접 등록', { exact: true })).toBeVisible()
  })
})

test.describe('내 설정 — 비밀번호', () => {
  /* 비밀번호 칸 셋은 이름표로 찾는다(M-3 — 이름은 예전 자리 표시 글 그대로). */
  const current = (page: Page) => page.getByLabel('지금 비밀번호', { exact: true })
  const next = (page: Page) => page.getByLabel('새 비밀번호 (8자 이상)', { exact: true })
  const again = (page: Page) => page.getByLabel('새 비밀번호 다시', { exact: true })
  const change = (page: Page) => page.getByRole('button', { name: '비밀번호 바꾸기', exact: true })

  test('비밀번호 — 새 비밀번호가 8자 미만이면 누를 수 없고, 두 칸이 다르면 보내기 전에 막는다', async ({ page }) => {
    await gotoSurface(page, 'my-settings')
    await expect(sectionByHeading(page, '비밀번호')).toContainText('이 창을 포함해 모든 기기에서 로그아웃됩니다.')
    const sent: string[] = []
    page.on('request', (r) => { if (new URL(r.url()).pathname === '/api/me/password') sent.push(r.method()) })

    await current(page).fill('아무거나-지금')
    await next(page).fill('짧음')
    await again(page).fill('짧음')
    await expect(change(page)).toBeDisabled()

    await next(page).fill('새-비밀번호-하나')
    await again(page).fill('새-비밀번호-둘')
    await expect(change(page)).toBeEnabled()
    await change(page).click()
    await expect(page.getByText('새 비밀번호 두 칸이 서로 다릅니다.', { exact: true })).toBeVisible()
    expect(sent, '두 칸이 다른데 서버로 보냈습니다').toHaveLength(0)
  })

  test('지금 비밀번호가 틀리면 «지금 비밀번호가 올바르지 않습니다.» 이고 로그아웃되지 않는다', async ({ account, pageAs, tag }) => {
    const me = await account('member')
    const page = await pageAs(me.session)
    await gotoSurface(page, 'my-settings')

    await current(page).fill(`틀린-${tag}`)
    await next(page).fill(`새로운-${tag}`)
    await again(page).fill(`새로운-${tag}`)
    await change(page).click()
    await expect(page.getByText('지금 비밀번호가 올바르지 않습니다.', { exact: true })).toBeVisible()
    await expect(heading(page)).toBeVisible()
    expect((await me.api.call('GET', '/api/me')).status).toBe(200)
  })

  test('비밀번호를 바꾸면 이 창도 로그인 화면으로 돌아가고, 새 비밀번호로 들어간다 — 쓰던 세션은 끝난다', async ({ account, pageAs, request, tag }) => {
    const me = await account('member')
    const page = await pageAs(me.session)
    await gotoSurface(page, 'my-settings')
    const fresh = `g1-새-${tag}-비밀번호`

    await current(page).fill(me.password)
    await next(page).fill(fresh)
    await again(page).fill(fresh)
    const changed = waitForApi(page, 'POST', '/api/me/password')
    await change(page).click()
    expect((await changed).ok()).toBe(true)

    await expect(page.getByRole('heading', { level: 1, name: '로그인', exact: true })).toBeVisible()
    await expect(rail(page)).toHaveCount(0)
    expect((await me.api.call('GET', '/api/me')).status).toBe(401)

    const login = await request.post('/api/auth/login', { data: { loginId: me.loginId, password: fresh } })
    expect(login.ok()).toBe(true)
    const { token } = await login.json()
    await request.post('/api/auth/logout', { headers: { authorization: `Bearer ${token}` } })
  })
})

test.describe('내 설정 — 프로필 · 테마 · 표시', () => {
  test('프로필 — 이름을 바꾸면 레일 아래칸과 상단에도 곧바로 새 이름이 뜨고, 로그인 아이디는 고칠 칸이 없다', async ({ account, pageAs, tag }) => {
    const me = await account('member')
    const page = await pageAs(me.session)
    await gotoSurface(page, 'my-settings')
    const profile = sectionByHeading(page, '프로필')
    const name = profile.getByLabel('이름', { exact: true })
    const save = profile.getByRole('button', { name: '프로필 저장', exact: true })

    await expect(name).toHaveValue(me.name)
    await expect(profile).toContainText('로그인 아이디는 바꿀 수 없습니다.')
    await expect(profile).toContainText(me.loginId)
    await expect(save).toBeDisabled()

    const renamed = `새이름${tag.slice(0, 4)}`
    await name.fill(renamed)
    await expect(save).toBeEnabled()
    await save.click()
    await expect(page.getByText('프로필을 저장했습니다.', { exact: true })).toBeVisible()
    await expect(rail(page).getByText(`${renamed} · 팀원`, { exact: true })).toBeVisible()
    await expect(page.getByRole('banner').getByText(renamed, { exact: true })).toBeVisible()

    await page.reload()
    await expect(name).toHaveValue(renamed)
  })

  test('메일 형식이 아니면 «메일 주소 형식이 아닙니다.» — 이름을 비우면 저장할 수 없다', async ({ account, pageAs }) => {
    const me = await account('member')
    const page = await pageAs(me.session)
    await gotoSurface(page, 'my-settings')
    const profile = sectionByHeading(page, '프로필')
    const save = profile.getByRole('button', { name: '프로필 저장', exact: true })

    await profile.getByLabel('메일 주소', { exact: true }).fill('메일-아님')
    await save.click()
    await expect(page.getByText('메일 주소 형식이 아닙니다.', { exact: true })).toBeVisible()

    await profile.getByLabel('이름', { exact: true }).fill('   ')
    await expect(save).toBeDisabled()
  })

  /* 두 «테마» 묶음(상단 · 내 설정)은 같은 목록에서 같은 이름을 쓴다(M-2 — «시스템 설정 따름 · 라이트 · 다크»). */
  test('테마 — 고르면 곧바로 칠하고, 상단 스위치와 같은 값·같은 이름이며, 다른 창에서 열어도 남는다', async ({ account, pageAs }) => {
    const me = await account('member')
    const page = await pageAs(me.session)
    await page.emulateMedia({ colorScheme: 'light' })
    await gotoSurface(page, 'my-settings')
    const mine = page.getByRole('main').getByRole('group', { name: '테마' })
    const top = page.getByRole('banner').getByRole('group', { name: '테마' })
    const isDark = () => page.locator('html').evaluate((e) => e.classList.contains('dark'))

    const names = (g: typeof mine) => g.getByRole('button').evaluateAll((els) => els.map((e) => (e.textContent ?? '').trim()))
    expect(await names(mine)).toEqual(await names(top))
    await expect(mine.getByRole('button', { name: '시스템 설정 따름', exact: true })).toHaveAttribute('aria-pressed', 'true')
    expect(await isDark()).toBe(false)

    const saved = waitForApi(page, 'PATCH', '/api/me/preferences')
    await mine.getByRole('button', { name: '다크', exact: true }).click()
    await expect.poll(isDark).toBe(true)
    await expect(mine.getByRole('button', { name: '다크', exact: true })).toHaveAttribute('aria-pressed', 'true')
    await expect(top.getByRole('button', { name: '다크', exact: true })).toHaveAttribute('aria-pressed', 'true')
    expect((await saved).ok()).toBe(true)

    // 이 브라우저의 저장소가 아니라 서버에 남았다 — 저장소가 빈 새 창에서도 어둡게 뜬다.
    const other = await pageAs(me.session)
    await other.emulateMedia({ colorScheme: 'light' })
    await gotoSurface(other, 'my-settings')
    await expect.poll(() => other.locator('html').evaluate((e) => e.classList.contains('dark'))).toBe(true)

    await mine.getByRole('button', { name: '라이트', exact: true }).click()
    await expect.poll(isDark).toBe(false)
    await expect(top.getByRole('button', { name: '라이트', exact: true })).toHaveAttribute('aria-pressed', 'true')
  })

  test('«내가 보고 있는 이슈를 팀에 알리지 않기» 를 켜면 저장되고 새로 열어도 켜져 있다', async ({ account, pageAs }) => {
    const me = await account('member')
    const page = await pageAs(me.session)
    await gotoSurface(page, 'my-settings')
    const box = page.getByRole('checkbox', { name: /내가 보고 있는 이슈를 팀에 알리지 않기/ })

    await expect(box).not.toBeChecked()
    await box.check()
    await expect(page.getByText('설정을 저장했습니다.', { exact: true })).toBeVisible()
    await page.reload()
    await expect(box).toBeChecked()
  })

  test('알림 — 다섯 사건이 사람 말로 보이고, 각 줄은 «받음» 또는 «팀 규칙에서 꺼짐» 이며 고칠 칸이 없다 (읽기 전용)', async ({ page }) => {
    await gotoSurface(page, 'my-settings')
    const notify = sectionByHeading(page, '알림')
    await expect(notify).toContainText('팀의 알림 규칙이 정합니다. 확인만 됩니다.')
    const labels = ['나에게 이슈가 배정될 때', '내 이슈의 상태가 바뀔 때', '내 이슈에 코멘트가 달릴 때', '문서가 팀 문서로 승격될 때', '내 승인이 필요할 때']
    for (const label of labels) {
      const row = notify.getByRole('listitem').filter({ hasText: label })
      await expect(row).toHaveCount(1)
      await expect(row).toContainText(/받음|팀 규칙에서 꺼짐/)
    }
    await expect(notify.getByRole('checkbox')).toHaveCount(0)
    await expect(notify.getByRole('button')).toHaveCount(0)
  })

  test('버전 — 앱은 «웹 브라우저», 서버는 실제 빌드 이름, 서버 주소는 «이 페이지와 같은 곳»', async ({ page, request }) => {
    const health = await (await request.get('/api/health')).json()
    await gotoSurface(page, 'my-settings')
    const version = sectionByHeading(page, '버전')
    await expect(version.getByText('웹 브라우저', { exact: true })).toBeVisible()
    await expect(version.getByText(String(health.build), { exact: true })).toBeVisible()
    await expect(version.getByText('이 페이지와 같은 곳', { exact: true })).toBeVisible()
    await expect(version).toContainText('문제를 알릴 때 함께 적으세요.')
  })
})

test.describe('내 설정 — 외부 도구 연결(접근 토큰)', () => {
  const tokenText = /^wgl_pat_[A-Za-z0-9_-]+$/

  test('외부 도구 연결 — 토큰을 만들면 원문과 붙이는 줄(Claude Code · 설정 파일)이 한 번만 보이고, 닫으면 다시 볼 수 없다', async ({ account, pageAs, baseURL, tag }) => {
    const me = await account('member')
    const page = await pageAs(me.session)
    await gotoSurface(page, 'my-settings')
    const box = sectionByHeading(page, '외부 도구 연결')
    const name = `노트북 ${tag}`

    await expect(box).toContainText('만든 토큰이 없습니다.')
    await box.getByLabel('토큰 이름', { exact: true }).fill(name)
    await box.getByLabel('권한', { exact: true }).selectOption({ label: '읽고 쓰기' })
    await box.getByRole('button', { name: '토큰 만들기', exact: true }).click()

    await expect(box).toContainText(`«${name}» 토큰 · 읽고 쓰기`)
    await expect(box).toContainText('이 토큰은 지금만 보입니다. 복사해 두세요.')
    const token = (await box.getByText(tokenText).textContent())!.trim()
    const url = `${baseURL}/api/mcp`
    await expect(box.getByText(/^claude mcp add /)).toHaveText(
      `claude mcp add --scope user --transport http waggle ${url} --header "Authorization: Bearer ${token}"`,
    )
    const json = JSON.parse((await box.getByText(/"mcpServers"/).textContent())!)
    expect(json).toEqual({ mcpServers: { waggle: { type: 'http', url, headers: { Authorization: `Bearer ${token}` } } } })

    const row = box.getByRole('listitem').filter({ hasText: name })
    await expect(row).toContainText('읽고 쓰기')
    await expect(row).toContainText(`${token.slice(0, 'wgl_pat_'.length + 4)}…`)
    await expect(row).toContainText('마지막 사용 —')

    await box.getByRole('button', { name: '닫기', exact: true }).click()
    await expect(page.getByText(token)).toHaveCount(0)
    await page.reload()
    await expect(row).toBeVisible()
    await expect(page.getByText(token)).toHaveCount(0)
  })

  test('만든 토큰으로 바깥 도구가 붙고, «끊기» 는 한 번 더 묻고 끊으면 더는 못 붙는다', async ({ account, pageAs, request, tag }) => {
    const me = await account('member')
    const page = await pageAs(me.session)
    await gotoSurface(page, 'my-settings')
    const box = sectionByHeading(page, '외부 도구 연결')
    const name = `끊을 토큰 ${tag}`

    await box.getByLabel('토큰 이름', { exact: true }).fill(name)
    await box.getByRole('button', { name: '토큰 만들기', exact: true }).click()
    await expect(box).toContainText(`«${name}» 토큰 · 읽기만`)
    const token = (await box.getByText(tokenText).textContent())!.trim()
    expect(await mcpInitialize(request, token)).not.toBe(401)

    const row = box.getByRole('listitem').filter({ hasText: name })
    await row.getByRole('button', { name: '끊기', exact: true }).click()
    await row.getByRole('button', { name: '취소', exact: true }).click()
    await expect(row).toBeVisible()

    await row.getByRole('button', { name: '끊기', exact: true }).click()
    const revoked = waitForApi(page, 'DELETE', /^\/api\/me\/access-tokens\/[^/]+$/)
    await row.getByRole('button', { name: '끊기', exact: true }).click()
    expect((await revoked).ok()).toBe(true)
    await expect(row).toHaveCount(0)
    await expect(box).toContainText('만든 토큰이 없습니다.')
    expect(await mcpInitialize(request, token)).toBe(401)
  })

  test('«복사» 를 누르면 토큰이 클립보드에 들어가고 «복사했습니다» 로 답한다', async ({ account, pageAs, baseURL, tag }) => {
    const me = await account('member')
    const page = await pageAs(me.session)
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: baseURL })
    await gotoSurface(page, 'my-settings')
    const box = sectionByHeading(page, '외부 도구 연결')

    await box.getByLabel('토큰 이름', { exact: true }).fill(`복사 ${tag}`)
    await box.getByRole('button', { name: '토큰 만들기', exact: true }).click()
    const token = (await box.getByText(tokenText).textContent())!.trim()
    await box.getByRole('button', { name: '복사', exact: true }).first().click()
    await expect(box.getByRole('button', { name: '복사했습니다', exact: true })).toBeVisible()
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(token)
  })

  test('토큰 이름을 비우면 만들 수 없고, 이름을 치고 Enter 로도 만든다 — 권한 기본값은 «읽기만» (R-82)', async ({ account, pageAs, tag }) => {
    const me = await account('member')
    const page = await pageAs(me.session)
    await gotoSurface(page, 'my-settings')
    const box = sectionByHeading(page, '외부 도구 연결')

    await expect(box.getByRole('button', { name: '토큰 만들기', exact: true })).toBeDisabled()
    await expect(box.getByLabel('권한', { exact: true })).toHaveValue('read')
    const input = box.getByLabel('토큰 이름', { exact: true })
    await tabUntil(page, input)
    await page.keyboard.type(`키보드 ${tag}`)
    await page.keyboard.press('Enter')
    await expect(box).toContainText(`«키보드 ${tag}» 토큰 · 읽기만`)
  })
})

test.describe('내 설정 — 내 MCP 서버', () => {
  test('내 MCP 서버 — http 서버를 등록하면 헤더 값은 숨기고 이름만 보이며, 끄기·켜기·삭제가 된다', async ({ account, pageAs, tag }) => {
    const me = await account('member')
    const page = await pageAs(me.session)
    await gotoSurface(page, 'my-settings')
    const box = sectionByHeading(page, '내 MCP 서버')
    const name = `wiki-${tag}`
    const url = `https://mcp-${tag}.invalid/mcp`
    const secret = `Bearer secret-${tag}`

    await expect(box).toContainText('팀 공용은 프로젝트 설정에서 등록합니다.')
    await expect(box).toContainText('등록된 MCP 서버가 없습니다.')
    await box.getByRole('button', { name: '서버 추가', exact: true }).click()
    const save = box.getByRole('button', { name: '등록', exact: true })
    await expect(save).toBeDisabled()
    await box.getByLabel('이름', { exact: true }).fill(name)
    await box.getByLabel('주소', { exact: true }).fill(url)
    await box.getByLabel(/^헤더/).fill(`authorization=${secret}`)
    await save.click()

    await expect(box.getByText(`«${name}» 을 등록했습니다.`, { exact: true })).toBeVisible()
    const row = box.getByRole('listitem').filter({ hasText: name })
    await expect(row).toContainText('http')
    await expect(row).toContainText(url)
    await expect(row).toContainText('헤더 authorization')
    await expect(page.getByText(secret)).toHaveCount(0)

    await row.getByRole('button', { name: '끄기', exact: true }).click()
    await expect(box.getByText(`«${name}» 을 껐습니다.`, { exact: true })).toBeVisible()
    await expect(row.getByText('꺼짐', { exact: true })).toBeVisible()
    await row.getByRole('button', { name: '켜기', exact: true }).click()
    await expect(box.getByText(`«${name}» 을 켰습니다.`, { exact: true })).toBeVisible()
    await expect(row.getByText('꺼짐', { exact: true })).toHaveCount(0)

    await row.getByRole('button', { name: '삭제', exact: true }).click()
    await expect(box.getByText(`«${name}» 등록을 지웠습니다.`, { exact: true })).toBeVisible()
    await expect(row).toHaveCount(0)
    await expect(box).toContainText('등록된 MCP 서버가 없습니다.')
  })

  test('«연결 확인» 은 붙지 못한 이유를 그 줄 아래에 보인다', async ({ account, pageAs, tag }) => {
    const me = await account('member')
    const name = `nowhere-${tag}`
    await me.api.ok('POST', '/api/me/mcp-servers', { name, transport: 'http', url: `https://mcp-${tag}.invalid/mcp`, enabled: true, autoApprove: false })
    const page = await pageAs(me.session)
    await gotoSurface(page, 'my-settings')
    const row = sectionByHeading(page, '내 MCP 서버').getByRole('listitem').filter({ hasText: name })

    const probed = waitForApi(page, 'POST', /^\/api\/mcp-servers\/[^/]+\/probe$/)
    await row.getByRole('button', { name: '연결 확인', exact: true }).click()
    const body = await (await probed).json()
    expect(body.ok).toBe(false)
    await expect(row.getByText(body.error, { exact: true })).toBeVisible()
  })

  test('stdio 는 내 설정에만 있다 — 명령·인자 칸으로 바뀌고 «환경값» 을 받는다', async ({ account, pageAs, tag }) => {
    const me = await account('member')
    const page = await pageAs(me.session)
    await gotoSurface(page, 'my-settings')
    const box = sectionByHeading(page, '내 MCP 서버')
    const name = `fs-${tag}`

    await box.getByRole('button', { name: '서버 추가', exact: true }).click()
    await box.getByLabel('이름', { exact: true }).fill(name)
    // 고르기 이름은 «연결 방식» 하나다 — 고른 값이 이름에 붙지 않는다(M-4).
    const transport = box.getByRole('combobox', { name: '연결 방식', exact: true })
    await transport.selectOption('stdio')
    await expect(transport).toHaveAccessibleName('연결 방식')
    await expect(box.getByLabel('주소', { exact: true })).toHaveCount(0)
    await box.getByLabel('명령', { exact: true }).fill('npx')
    await box.getByLabel('인자', { exact: true }).fill('-y @modelcontextprotocol/server-filesystem "/tmp/g1 시험"')
    await box.getByLabel(/^환경값/).fill(`G1_TAG=${tag}`)
    await box.getByRole('button', { name: '등록', exact: true }).click()

    const row = box.getByRole('listitem').filter({ hasText: name })
    await expect(row).toContainText('stdio')
    // 따옴표로 묶은 인자는 한 덩어리다(공백이 든 경로).
    await expect(row).toContainText('npx -y @modelcontextprotocol/server-filesystem /tmp/g1 시험')
    await expect(row).toContainText('환경값 G1_TAG')
  })

  test('루프백 주소는 등록 때 거절하고 그 이유(«… stdio 로 등록하세요»)를 보인다', async ({ account, pageAs, tag }) => {
    const me = await account('member')
    const page = await pageAs(me.session)
    await gotoSurface(page, 'my-settings')
    const box = sectionByHeading(page, '내 MCP 서버')

    await box.getByRole('button', { name: '서버 추가', exact: true }).click()
    await box.getByLabel('이름', { exact: true }).fill(`local-${tag}`)
    await box.getByLabel('주소', { exact: true }).fill('http://localhost:9100/mcp')
    await box.getByRole('button', { name: '등록', exact: true }).click()
    await expect(box).toContainText('루프백 주소(localhost)로는 나가지 않습니다.')
    await expect(box).toContainText('내 컴퓨터의 MCP 서버는 내 설정 «내 MCP 서버»에 stdio 로 등록하세요.')
    await expect(box.getByRole('listitem').filter({ hasText: `local-${tag}` })).toHaveCount(0)
  })

  /*
   * 등록이 거절되면 칸과 입력을 그대로 두고 사유를 보인다(M-5) — 거절 이유는 «주소를 고쳐 다시 내라»다.
   * 주소만 고쳐 다시 내면 등록되고, 그때 칸이 닫힌다.
   */
  test('등록이 거절돼도 적던 칸이 남는다 — 주소만 고쳐 다시 내면 등록된다 (M-5)', async ({ account, pageAs, tag }) => {
    const me = await account('member')
    const page = await pageAs(me.session)
    await gotoSurface(page, 'my-settings')
    const box = sectionByHeading(page, '내 MCP 서버')
    const name = `keep-${tag}`

    await box.getByRole('button', { name: '서버 추가', exact: true }).click()
    await box.getByLabel('이름', { exact: true }).fill(name)
    await box.getByLabel('주소', { exact: true }).fill('http://127.0.0.1:9100/mcp')
    await box.getByRole('button', { name: '등록', exact: true }).click()
    await expect(box).toContainText('루프백 주소(localhost)로는 나가지 않습니다.')
    await expect(box.getByLabel('주소', { exact: true })).toHaveValue('http://127.0.0.1:9100/mcp')
    await expect(box.getByLabel('이름', { exact: true })).toHaveValue(name)

    await box.getByLabel('주소', { exact: true }).fill(`https://mcp-${tag}.invalid/mcp`)
    await box.getByRole('button', { name: '등록', exact: true }).click()
    await expect(box.getByText(`«${name}» 을 등록했습니다.`, { exact: true })).toBeVisible()
    await expect(box.getByLabel('주소', { exact: true })).toHaveCount(0)
    await expect(box.getByRole('listitem').filter({ hasText: name })).toHaveCount(1)
  })

  test('«이름=값» 모양이 아닌 헤더 줄은 보내기 전에 막고, 적던 칸은 그대로 둔다', async ({ account, pageAs, tag }) => {
    const me = await account('member')
    const page = await pageAs(me.session)
    await gotoSurface(page, 'my-settings')
    const box = sectionByHeading(page, '내 MCP 서버')
    const sent: string[] = []
    page.on('request', (r) => { if (r.method() === 'POST' && new URL(r.url()).pathname === '/api/me/mcp-servers') sent.push(r.url()) })

    await box.getByRole('button', { name: '서버 추가', exact: true }).click()
    await box.getByLabel('이름', { exact: true }).fill(`bad-${tag}`)
    await box.getByLabel('주소', { exact: true }).fill(`https://mcp-${tag}.invalid/mcp`)
    await box.getByLabel(/^헤더/).fill('이름만있음')
    await box.getByRole('button', { name: '등록', exact: true }).click()
    await expect(box.getByText('«이름만있음» 은 «이름=값» 모양이 아닙니다.', { exact: true })).toBeVisible()
    await expect(box.getByLabel('이름', { exact: true })).toHaveValue(`bad-${tag}`)
    expect(sent).toHaveLength(0)
  })
})

test.describe('내 설정 — 오류 · 테마', () => {
  test('불러오지 못하면 그 이유를 위에 한 줄로 알린다 — 나머지 절은 그대로 쓴다', async ({ page }) => {
    await failWith(page, '/api/me/llm-key', 500, {
      code: 'unreachable', message: '서버에 연결할 수 없습니다. 잠시 후 다시 시도하세요.', detail: '서버에서 처리하지 못했습니다.',
    })
    await gotoSurface(page, 'my-settings')
    await expect(page.getByText('서버에서 처리하지 못했습니다.', { exact: true })).toBeVisible()
    await expect(sectionByHeading(page, '외부 도구 연결').getByLabel('토큰 이름', { exact: true })).toBeVisible()
    await expect(sectionByHeading(page, '비밀번호').getByRole('button', { name: '비밀번호 바꾸기', exact: true })).toBeVisible()
  })

  /*
   * 키를 못 받으면 키 절이 «불러오는 중입니다.» 에 머물지 않는다 — «불러오지 못했습니다.» 와 «다시 시도»(M-1).
   * 다시 시도해서 받으면 키가 그려지고 위의 실패 줄도 걷힌다.
   */
  test('키를 못 불러오면 «불러오는 중입니다.» 에 머물지 않고 «다시 시도» 로 다시 받는다 (M-1)', async ({ page }) => {
    await failWith(page, '/api/me/llm-key', 500, {
      code: 'unreachable', message: '서버에 연결할 수 없습니다. 잠시 후 다시 시도하세요.', detail: '서버에서 처리하지 못했습니다.',
    })
    await gotoSurface(page, 'my-settings')
    await expect(page.getByText('서버에서 처리하지 못했습니다.', { exact: true })).toBeVisible()
    const key = sectionByHeading(page, '내 AI 키')
    await expect(key).not.toContainText('불러오는 중입니다.')
    await expect(key).toContainText('불러오지 못했습니다.')

    await page.unrouteAll({ behavior: 'ignoreErrors' })
    await key.getByRole('button', { name: '다시 시도', exact: true }).click()
    await expect(key.getByText(/^(기본값|직접 등록)$/)).toBeVisible()
    await expect(key).not.toContainText('불러오지 못했습니다.')
    await expect(page.getByText('서버에서 처리하지 못했습니다.', { exact: true })).toHaveCount(0)
  })

  test('라이트·다크 둘 다에서 내 설정이 그려진다', async ({ account, pageAs }) => {
    const me = await account('member')
    const page = await pageAs(me.session)
    await expectBothThemesRender(page, () => gotoSurface(page, 'my-settings'), heading(page))
  })
})
