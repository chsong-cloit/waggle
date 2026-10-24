import type { Page } from '@playwright/test'
import {
  test,
  expect,
  PASSWORD,
  ROLE_LABEL,
  ROLES,
  WaggleApi,
  expectSurface,
  loginByForm,
  rail,
  railItem,
  type Role,
} from './fixtures.ts'

/**
 * `entry` — 관문(로그인). 기획서 `docs-v2/06-screens/entry.md`, 화면 `src/screens/entry.tsx`.
 *
 * 문구는 기획서 §7 과 화면 코드가 **같이 말하는 것**으로 단언한다. 둘이 어긋난 자리는
 * 시험을 맞춰 덮지 않고 주석으로 표시해 보고했다(서버 무응답 문구 · 로그아웃 확인 창).
 *
 * 로그인 시도 제한(아이디마다 5분에 5번)에 걸리지 않게, 틀린 비밀번호를 넣은 시험은
 * 같은 아이디로 **맞게 한 번 더 들어가** 그 아이디의 셈을 지운다(`login-throttle.ts` 의 `settle`).
 */

test.use({ role: null })

/** 상태 영역 — 평소엔 브랜드, 오류 땐 배너가 같은 자리를 쓴다(§3). */
const statusArea = (page: Page) => page.locator('[aria-live="assertive"]')
const idInput = (page: Page) => page.getByLabel('아이디', { exact: true })
const pwInput = (page: Page) => page.getByLabel('비밀번호', { exact: true })
const loginButton = (page: Page) => page.getByRole('button', { name: '로그인', exact: true })
const homeHeading = (page: Page) => page.getByRole('heading', { level: 1, name: '홈', exact: true })

test.describe('관문 — 로그인 폼', () => {
  test('세션이 없으면 레일 없이 로그인 폼만 뜬다 — 서버 주소를 묻지 않는다 (§3 · §4 · §9-1)', async ({ page }) => {
    await page.goto('/')

    await expect(page.getByRole('heading', { level: 1, name: '로그인', exact: true })).toBeVisible()
    await expect(statusArea(page)).toHaveText('Waggle')
    // 입력은 아이디·비밀번호 두 칸뿐이다 — 서버 주소·팀·프로젝트를 묻지 않는다.
    await expect(page.locator('input')).toHaveCount(2)
    await expect(idInput(page)).toBeVisible()
    await expect(pwInput(page)).toHaveAttribute('type', 'password')
    await expect(page.getByRole('button', { name: '표시', exact: true })).toBeVisible()
    // 전역 골격(레일·상단)은 그리지 않는다.
    await expect(rail(page)).toHaveCount(0)
    await expect(page.getByRole('button', { name: '로그아웃' })).toHaveCount(0)
  })

  test('아이디 칸에 자동으로 포커스가 가고, 두 칸을 다 채워야 «로그인» 이 눌린다 (§4 · §8)', async ({ page }) => {
    await page.goto('/')
    await expect(idInput(page)).toBeFocused()
    await expect(loginButton(page)).toBeDisabled()
    await idInput(page).fill('member')
    await expect(loginButton(page)).toBeDisabled()
    await pwInput(page).fill(PASSWORD)
    await expect(loginButton(page)).toBeEnabled()
  })

  test('«표시» 를 누르면 비밀번호가 평문으로 보이고 «숨김» 으로 바뀐다 (§4-3 · §7)', async ({ page }) => {
    await page.goto('/')
    await pwInput(page).fill('보이나요')
    const toggle = page.getByRole('button', { name: '표시', exact: true })
    await expect(toggle).toHaveAttribute('aria-pressed', 'false')
    await toggle.click()

    await expect(pwInput(page)).toHaveAttribute('type', 'text')
    const hide = page.getByRole('button', { name: '숨김', exact: true })
    await expect(hide).toHaveAttribute('aria-pressed', 'true')
    await hide.click()
    await expect(pwInput(page)).toHaveAttribute('type', 'password')
    await expect(pwInput(page)).toHaveValue('보이나요')
  })
})

test.describe('관문 — 들어가기', () => {
  test('맞는 비밀번호로 들어가면 아무것도 묻지 않고 홈에 닿는다 (§2 이탈 · §9-5)', async ({ page }) => {
    await page.goto('/')
    await loginByForm(page, 'member')

    await expect(homeHeading(page)).toBeVisible()
    await expectSurface(page, 'today')
    await expect(page.getByRole('heading', { name: '로그인', exact: true })).toHaveCount(0)
  })

  test('마우스 없이 Tab · Enter 만으로 들어간다 — 아이디 → 비밀번호 → 표시 → 로그인 (§8 · §9-11)', async ({ page }) => {
    await page.goto('/')
    await expect(idInput(page)).toBeFocused()
    await page.keyboard.type('member')
    await page.keyboard.press('Tab')
    await expect(pwInput(page)).toBeFocused()
    await page.keyboard.type(PASSWORD)
    await page.keyboard.press('Tab')
    await expect(page.getByRole('button', { name: '표시', exact: true })).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(loginButton(page)).toBeFocused()

    // Enter 는 폼 어디서든 제출한다 — 비밀번호 칸으로 돌아가 Enter.
    await page.keyboard.press('Shift+Tab')
    await page.keyboard.press('Shift+Tab')
    await expect(pwInput(page)).toBeFocused()
    await page.keyboard.press('Enter')

    await expect(homeHeading(page)).toBeVisible()
  })

  /**
   * 역할마다 착지는 같다(홈) — 서버가 지금 착지를 늘 `home` 으로 준다(`auth.service.ts` startSession).
   * 다른 것은 레일이다: 권한 밖 표면은 **회색이 아니라 없다**(A-13.1 · `src/App.tsx`).
   */
  const SEES: Record<Role, { 'project-settings': boolean; admin: boolean }> = {
    member: { 'project-settings': false, admin: false },
    lead: { 'project-settings': true, admin: false },
    admin: { 'project-settings': true, admin: true },
  }

  for (const role of ROLES) {
    test(`«${ROLE_LABEL[role]}» 으로 들어가면 홈에 닿고, 레일에는 그 역할이 쓸 표면만 있다 (§9-5 · §9-6)`, async ({ page, sessions }) => {
      await page.goto('/')
      await loginByForm(page, role)

      await expect(homeHeading(page)).toBeVisible()
      await expectSurface(page, 'today')
      await expect(rail(page).getByText(`${sessions[role].user.name} · ${ROLE_LABEL[role]}`, { exact: true })).toBeVisible()

      // 내 설정은 권한이 없다 — 누구나 자기 것을 만진다.
      await expect(railItem(page, 'my-settings')).toBeVisible()
      await expect(railItem(page, 'project-settings')).toHaveCount(SEES[role]['project-settings'] ? 1 : 0)
      await expect(railItem(page, 'admin')).toHaveCount(SEES[role].admin ? 1 : 0)
    })
  }
})

test.describe('관문 — 오류는 원인별로 다르게 말한다', () => {
  test('틀린 비밀번호 — «인증 오류» 를 띄우고 비밀번호만 비운다, 아이디는 남는다 (§7 · §9-4)', async ({ page, tag }) => {
    await page.goto('/')
    await loginByForm(page, 'member', `틀린-${tag}`)

    await expect(statusArea(page)).toHaveText('인증 오류 — 아이디 또는 비밀번호가 올바르지 않습니다.')
    await expect(pwInput(page)).toHaveValue('')
    await expect(pwInput(page)).toHaveAttribute('aria-invalid', 'true')
    await expect(idInput(page)).toHaveValue('member')

    // 아이디를 다시 칠 필요가 없다 — 비밀번호만 고쳐 들어간다(이 아이디의 시도 셈도 여기서 지워진다).
    await pwInput(page).fill(PASSWORD)
    await loginButton(page).click()
    await expect(homeHeading(page)).toBeVisible()
  })

  /*
   * 기획서 §7 「자격 증명 불일치 → 비밀번호 비우고 포커스」, 화면 코드 주석도 같은 말을 한다.
   * 이 시험이 빨갛다면 제품 결함이다 — 시험을 고쳐 덮지 않는다(2026-10-24 처음 확인, 보고함).
   *   원인: `entry.tsx` onSubmit 의 catch 에서 `pwRef.current?.focus()` 를 부를 때 입력 칸이 아직
   *   `disabled={submitting}` 이다(`setSubmitting(false)` 는 finally 에서야 그려진다). 꺼진 칸은 포커스를 받지 않는다.
   * 없는 아이디로 친다 — 같은 자격 증명 오류 경로이고, 실제 계정의 시도 셈을 남기지 않는다.
   */
  test('틀린 비밀번호 뒤에는 포커스가 비밀번호 칸으로 간다 — 바로 다시 칠 수 있게 (§7 다음 행동)', async ({ page, tag }) => {
    await page.goto('/')
    await loginByForm(page, `nobody-${tag}`, `틀린-${tag}`)

    await expect(statusArea(page)).toHaveText('인증 오류 — 아이디 또는 비밀번호가 올바르지 않습니다.')
    await expect(pwInput(page)).toBeFocused()
  })

  test('없는 아이디도 같은 문구다 — 계정이 있는지 알려 주지 않는다 (§7)', async ({ page, tag }) => {
    await page.goto('/')
    await loginByForm(page, `nobody-${tag}`, `아무거나-${tag}`)
    await expect(statusArea(page)).toHaveText('인증 오류 — 아이디 또는 비밀번호가 올바르지 않습니다.')
  })

  test('서버가 답하지 않으면 «연결 실패» — 인증 오류와 다른 문구이고, 입력을 지우지 않는다 (§5 저하 · §9-3)', async ({ page }) => {
    await page.route('**/api/auth/login', (route) => route.abort('connectionrefused'))
    await page.goto('/')
    await loginByForm(page, 'member')

    /*
     * ⚠ 기획서 §5·§7 의 문구는 세 문장이다 — «… 잠시 후 다시 시도하세요. 계속되면 관리자에게 문의하세요.»
     * 화면 코드(`entry.tsx` noticeOf 'unreachable')에는 셋째 문장이 없다. 둘이 같이 말하는 앞 두 문장까지만
     * 단언하고, 어긋남은 보고했다(시험을 한쪽에 맞춰 덮지 않는다).
     */
    await expect(statusArea(page)).toContainText('연결 실패 — 서버에 연결할 수 없습니다. 잠시 후 다시 시도하세요.')
    await expect(statusArea(page)).not.toContainText('아이디 또는 비밀번호')
    // 기다리면 되는 일이다 — 다시 칠 것이 없게 두 칸을 그대로 둔다.
    await expect(idInput(page)).toHaveValue('member')
    await expect(pwInput(page)).toHaveValue(PASSWORD)
  })
})

test.describe('관문 — 세션', () => {
  test('유효한 세션으로 다시 열면 로그인 폼을 한 번도 그리지 않고 홈으로 간다 (§5 · §9-8)', async ({ pageAs }) => {
    const page = await pageAs('member')
    // 로그인 폼(아이디 칸)이 **한 순간이라도** 그려졌는지 앱보다 먼저 지켜본다.
    await page.addInitScript(() => {
      const w = window as unknown as { __sawLoginForm: boolean }
      w.__sawLoginForm = false
      new MutationObserver(() => {
        if (document.getElementById('wg-id')) w.__sawLoginForm = true
      }).observe(document, { childList: true, subtree: true })
    })
    const sawLoginForm = () => page.evaluate(() => (window as unknown as { __sawLoginForm: boolean }).__sawLoginForm)

    await page.goto('/')
    await expect(homeHeading(page)).toBeVisible()
    expect(await sawLoginForm()).toBe(false)

    await page.reload()
    await expect(homeHeading(page)).toBeVisible()
    expect(await sawLoginForm()).toBe(false)
  })

  test('로그아웃하면 이 기기의 세션을 지우고 로그인 폼으로 돌아간다 — 서버 세션도 끝난다 (§2 · §9-10)', async ({ pageAs, freshSession, request }) => {
    // 공유 세션으로 로그아웃하면 남의 시험이 끊긴다 — 이 시험만의 세션을 쓴다.
    const own = await freshSession('member')
    const page = await pageAs(own)
    await page.goto('/')
    await expect(homeHeading(page)).toBeVisible()

    /*
     * ⚠ 기획서 §7 은 확인 창(«로그아웃하면 이 기기에 저장된 내용이 지워집니다.» + «로그아웃»)을 말하지만
     * 화면 코드(`App.tsx` 상단 «로그아웃» 버튼)는 누르는 즉시 나간다. 지금 코드 동작을 단언하고 어긋남은 보고했다.
     */
    await page.getByRole('button', { name: '로그아웃', exact: true }).click()

    await expect(page.getByRole('heading', { level: 1, name: '로그인', exact: true })).toBeVisible()
    await expect(rail(page)).toHaveCount(0)
    expect(await page.evaluate(() => window.sessionStorage.getItem('waggle-token'))).toBeNull()

    // 새로고침해도 로그인 폼에 남는다.
    await page.reload()
    await expect(page.getByRole('heading', { level: 1, name: '로그인', exact: true })).toBeVisible()

    // 서버에서도 그 세션은 끝났다.
    const after = await new WaggleApi(request, own).call('GET', '/api/me')
    expect(after.status).toBe(401)
  })

  test('쓰다가 세션이 끝나면 «세션 만료» 안내가 뜨고, 다시 들어가면 가던 화면으로 돌아간다 (§2 · §7 · §9-9)', async ({ pageAs, freshSession, request }) => {
    const own = await freshSession('member')
    const page = await pageAs(own)
    await page.goto('/')
    await expect(homeHeading(page)).toBeVisible()

    // 서버에서 세션을 끝낸다 — 만료와 같은 응답(401 session_expired)이 돌아온다.
    await new WaggleApi(request, own).call('POST', '/api/auth/logout')

    // 다른 표면으로 간다 → 그 화면의 첫 요청이 401 을 받는다.
    await page.evaluate(() => { window.location.hash = '/issues' })

    await expect(statusArea(page)).toHaveText('세션 만료 — 세션이 만료되어 다시 로그인해야 합니다.')
    await expect(rail(page)).toHaveCount(0)

    await loginByForm(page, 'member')
    // 홈으로 튕기지 않는다.
    await expectSurface(page, 'issues')
  })
})
