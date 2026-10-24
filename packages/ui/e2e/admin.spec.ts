import type { Page, Route } from '@playwright/test'
import { gotoSurface, openFromRail, railItem } from './fixtures.ts'
import { test, expect, deleteSkill, makeSkill } from './helpers/g3.ts'

/**
 * `admin` — 조직 설정. 화면 `src/screens/admin.tsx`. 이 파일은 **보기만 하는** 시험이다 —
 * 배포·내리기·계정 추가처럼 다른 시험이 보는 것을 바꾸는 시험은 `admin.global.spec.ts`.
 *
 * 출처 → 시험
 *  - 기획서 `docs-v2/06-screens/admin.md` («조직 설정», 2026-10-24 개정 — 지금 화면이 기준)
 *      §2 · §5 권한 없음 · §9-4 «관리자가 아니면 레일에 없다»      → 「권한」 1 · 2 · 3
 *      §3 레이아웃 · §4-1 배포됨 표(이름·출처·만든 사람·배포일·실행 수) → 「관리자」 1 · 2
 *      §4-3 · §4-4 배포 후보 · «내용 보기»                         → 「관리자」 3
 *      §6 «배포 후보 = 팀원이 만든 것까지» · §9-7                   → 「관리자」 4
 *      §7 화면 제목 «조직 설정» · 설명 · 배지                       → 「관리자」 5
 *      §9-5 «AI 설정·모델 선택 UI 없음 — AI 칸은 읽기 전용»          → 「관리자」 6
 *      §4 #7 ~ #10 · §8 입력 칸 이름 · §9-6 «계정은 관리자만, 삭제 없음» → 「관리자」 7 · 8
 *      §5 empty · 오류(다시 시도) · 저하(배포·내리기 잠김)           → 「상태」 1 · 2 · 3 · 4
 *  - `docs-v2/02-ux/SURFACES.md` §3.14 (비책임: 팀·AI·모델 설정 — 없다)
 *
 * 2026-10-24 고친 결함(예전 [결함] 시험 — 지금은 보통 시험이다)
 *  - 서버 쪽(«스택 재빌드 뒤 초록»): 배포 목록 `GET /api/skills/distribution` — 팀원이 만든 스킬이 후보로(「관리자」 4),
 *    배포일 · 실행 수 칸(「관리자」 2), 그 목록을 쓰는 「관리자」 1 · 3 · 「권한」 2.
 *  - 화면 쪽: 빈 상태 · 오류 «다시 시도» · 저하 문구와 잠금(배포 목록 응답을 가로채므로 서버와 무관) · 입력 칸 이름.
 *  - 기획서 쪽: 이름 «조직 설정» · 권한 없음 문구 · 계정 관리(§9-5 → §9-6)는 지금 화면에 맞춰 기획서를 고쳤다.
 *
 * 자동화하지 못한 것
 *  - §2 «skills 의 배포 요청 알림» — 기획서 스스로 미결(S-7)이고 화면·서버에 길이 없다.
 */

const heading = (page: Page) => page.getByRole('heading', { level: 1 })
const section = (page: Page, name: string) => page.locator('section').filter({ has: page.getByRole('heading', { level: 2, name, exact: true }) })
const DIST = '**/api/skills/distribution'

/** 배포 목록 응답을 대신 준다 — 계약 `SkillDistributionRow` 모양. */
const row = (over: Record<string, unknown>) => ({
  id: '01ZZZZZZZZZZZZZZZZZZZZZZZ0', name: '가짜 스킬', descript: '', published: false, ownerId: null, origin: null,
  publishedAt: null, runCount: 0, steps: [], ...over,
})
const fulfillJson = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })

test.describe('조직 설정 — 권한', () => {
  test('팀원 · 팀장의 레일에는 «조직 설정» 이 없고, 주소로 열면 관리자만 볼 수 있다고만 말한다 (§5 권한 없음 · §9-4)', async ({ page, pageAs }) => {
    for (const p of [page, await pageAs('lead')]) {
      await p.goto('/')
      await expect(railItem(p, 'my-settings')).toBeVisible()
      await expect(railItem(p, 'admin')).toHaveCount(0)
      await gotoSurface(p, 'admin')
      await expect(p.getByText('조직 설정은 관리자만 볼 수 있습니다.', { exact: true })).toBeVisible()
      await expect(p.getByText('전원에게 배포할 스킬을 정하는 곳입니다.', { exact: true })).toBeVisible()
      // «있는데 못 쓴다» 가 아니라 아예 없다 — 표도 버튼도 그리지 않는다.
      for (const b of ['전원에게 배포', '내리기', '팀원 추가', '이 모델로 한 번 시험']) {
        await expect(p.getByRole('button', { name: b, exact: true })).toHaveCount(0)
      }
      await expect(p.getByRole('table')).toHaveCount(0)
    }
  })

  test('서버도 막는다 — 관리자가 아니면 배포 목록 · 배포 · 팀원 추가 · 팀원 정보 바꾸기 · AI 진단이 거절된다', async ({ api, tag }) => {
    const skill = await makeSkill(api.lead, { name: `팀장 배포 시도 ${tag}` })
    try {
      for (const who of [api.member, api.lead]) {
        expect((await who.call('GET', '/api/skills/distribution')).status).toBe(403)
        const publish = await who.call('POST', `/api/skills/${skill.id}/publish`, {})
        expect(publish.status).toBe(403)
        expect(publish.body.detail).toBe('관리자만 배포할 수 있습니다.')
        const add = await who.call('POST', '/api/members', { loginId: `g3-no-${tag}`, name: '거절될 사람' })
        expect(add.status).toBe(403)
        expect(add.body.detail).toBe('관리자만 팀원을 추가할 수 있습니다.')
        // 공유 계정을 겨누지 않는다 — 없는 id 로도 역할 판정이 먼저라 403 이다.
        const patch = await who.call('PATCH', '/api/members/01ZZZZZZZZZZZZZZZZZZZZZZZZ', { role: 'lead' })
        expect(patch.status).toBe(403)
        expect(patch.body.detail).toBe('관리자만 팀원 정보를 바꿀 수 있습니다.')
        expect((await who.call('GET', '/api/admin/llm-status')).status).toBe(403)
      }
    } finally {
      await deleteSkill(api.lead, skill.id)
    }
  })

  test('관리자가 아니면 배포 목록을 부르지도 않는다 — 권한 없음 두 줄만 (§5)', async ({ page }) => {
    let asked = false
    page.on('request', (r) => { if (new URL(r.url()).pathname === '/api/skills/distribution') asked = true })
    await gotoSurface(page, 'admin')
    await expect(page.getByText('조직 설정은 관리자만 볼 수 있습니다.', { exact: true })).toBeVisible()
    expect(asked).toBe(false)
  })
})

test.describe('조직 설정 — 관리자', () => {
  test.use({ role: 'admin' })

  test('레일 «조직 설정» — AI · 배포됨 · 배포 후보 · 사람 칸이 서고, 배포된 스킬에는 출처와 «내리기» 가 있다 (§3 · §4-1)', async ({ page, api }) => {
    await page.goto('/')
    await openFromRail(page, 'admin')
    await expect(heading(page)).toHaveText('조직 설정')
    for (const h of ['AI', '배포됨', '배포 후보', '사람']) {
      await expect(page.getByRole('heading', { level: 2, name: h, exact: true })).toBeVisible()
    }

    const published = section(page, '배포됨')
    for (const h of ['이름', '출처', '만든 사람', '배포일', '실행 수', '작업']) {
      await expect(published.getByRole('columnheader', { name: h, exact: true })).toBeVisible()
    }
    // 시드가 함께 실어 오는 공통 스킬 — 출처 «Waggle», 주인이 없어 «—».
    const all = await api.admin.ok<Array<{ id: string; name: string; origin: string | null; published: boolean }>>('GET', '/api/skills/distribution')
    const seed = all.find((s) => s.published && (s.origin === 'waggle' || s.origin?.startsWith('waggle/')))!
    const r = published.getByRole('row').filter({ has: page.getByRole('cell', { name: seed.name, exact: true }) })
    await expect(r.getByRole('cell', { name: 'Waggle', exact: true })).toBeVisible()
    await expect(r.getByRole('button', { name: '내리기', exact: true })).toBeVisible()
  })

  test('배포됨 표의 «배포일» · «실행 수» 는 서버가 준 값 그대로다 — 배포일을 모르면 «—» (§4-1 · §6)', async ({ page, api }) => {
    const all = await api.admin.ok<Array<{ name: string; published: boolean; publishedAt: string | null; runCount: number }>>('GET', '/api/skills/distribution')
    const pub = all.filter((s) => s.published)
    expect(pub.length).toBeGreaterThan(0)
    await gotoSurface(page, 'admin')
    const published = section(page, '배포됨')
    for (const s of pub.slice(0, 5)) {
      const r = published.getByRole('row').filter({ has: page.getByRole('cell', { name: s.name, exact: true }) })
      const cells = r.getByRole('cell')
      // 이름 · 출처 · 만든 사람 · 배포일 · 실행 수 · 작업
      if (s.publishedAt) await expect(cells.nth(3)).toHaveText(/^\d{4}\. \d{1,2}\. \d{1,2}\.$/)
      else await expect(cells.nth(3)).toHaveText('—')
      await expect(cells.nth(4)).toHaveText(String(s.runCount))
    }
  })

  test('배포 후보의 «내용 보기» 는 그 스킬의 단계를 펼치고, 단계가 없으면 배포해도 아무 일도 안 한다고 말한다 (§4-3 · §4-4)', async ({ page, api, sessions, tag }) => {
    const withSteps = await makeSkill(api.admin, {
      name: `후보 단계 있음 ${tag}`, descript: `후보 설명 ${tag}`,
      steps: [{ title: '이슈를 모은다' }, { title: '묶어서 정리한다' }],
    })
    const empty = await makeSkill(api.admin, { name: `후보 단계 없음 ${tag}` })
    try {
      await gotoSurface(page, 'admin')
      const candidates = section(page, '배포 후보')
      const r = candidates.getByRole('row').filter({ has: page.getByRole('cell', { name: withSteps.name, exact: true }) })
      await expect(r.getByRole('cell', { name: sessions.admin.user.name, exact: true })).toBeVisible()
      await expect(r.getByRole('button', { name: '전원에게 배포', exact: true })).toBeVisible()

      const open = r.getByRole('button', { name: '내용 보기', exact: true })
      await open.click()
      await expect(open).toHaveAttribute('aria-expanded', 'true')
      await expect(page.getByText(`후보 설명 ${tag}`, { exact: true })).toBeVisible()
      await expect(page.getByRole('listitem').filter({ hasText: '이슈를 모은다' })).toBeVisible()
      await expect(page.getByRole('listitem').filter({ hasText: '묶어서 정리한다' })).toBeVisible()
      await page.getByRole('button', { name: '닫기', exact: true }).click()
      await expect(page.getByText(`후보 설명 ${tag}`, { exact: true })).toHaveCount(0)

      // 마우스 없이 — «내용 보기» 에 포커스를 두고 Enter.
      const emptyRow = candidates.getByRole('row').filter({ has: page.getByRole('cell', { name: empty.name, exact: true }) })
      await emptyRow.getByRole('button', { name: '내용 보기', exact: true }).focus()
      await page.keyboard.press('Enter')
      await expect(page.getByText('단계가 없어 배포해도 아무 일도 하지 않습니다.', { exact: true })).toBeVisible()
    } finally {
      await deleteSkill(api.admin, withSteps.id)
      await deleteSkill(api.admin, empty.id)
    }
  })

  /*
   * 2026-10-24 고침(서버 — 스택 재빌드 뒤 초록). 예전에는 화면이 `GET /api/skills`(«배포된 것 + **내** 것»)를 그대로 써서
   * 관리자의 후보가 관리자 자신이 만든 스킬뿐이었다. 지금은 관리자 전용 `GET /api/skills/distribution`.
   * 남의 개인 스킬이라 «내용 보기» 는 그 목록이 실어 온 단계 제목으로 펼친다(스킬 상세는 남의 것을 안 연다).
   */
  test('팀원이 만든 스킬이 관리자의 «배포 후보» 에 올라오고, «내용 보기» 로 단계를 본다 (§6 · §5 · F-09.7)', async ({ page, api, sessions, tag }) => {
    const members = await makeSkill(api.member, { name: `팀원 절차 ${tag}`, steps: [{ title: '팀원이 적은 단계' }] })
    try {
      await gotoSurface(page, 'admin')
      const r = section(page, '배포 후보').getByRole('row').filter({ has: page.getByRole('cell', { name: members.name, exact: true }) })
      await expect(r.getByRole('cell', { name: sessions.member.user.name, exact: true })).toBeVisible()
      await r.getByRole('button', { name: '내용 보기', exact: true }).click()
      await expect(page.getByRole('listitem').filter({ hasText: '팀원이 적은 단계' })).toBeVisible()
    } finally {
      await deleteSkill(api.member, members.id)
    }
  })

  test('화면 제목은 «조직 설정», 설명은 «전원이 쓸 수 있는 스킬을 배포합니다.», 배지 «관리자만» (§7)', async ({ page }) => {
    await gotoSurface(page, 'admin')
    await expect(heading(page)).toHaveText('조직 설정')
    await expect(page.getByText('전원이 쓸 수 있는 스킬을 배포합니다.', { exact: true })).toBeVisible()
    await expect(page.getByText('관리자만', { exact: true })).toBeVisible()
  })

  test('«AI» 칸은 서버 설정을 보여 주기만 한다 — 바꾸는 칸이 없고, «이 모델로 한 번 시험» 이 답을 받아 온다 (§9-5)', async ({ page, api }) => {
    const status = await api.admin.ok('GET', '/api/admin/llm-status')
    await gotoSurface(page, 'admin')
    const ai = section(page, 'AI')
    const rows: Array<[string, string]> = [
      ['주소', status.baseUrl],
      ['키', status.hasApiKey ? '설정됨' : '없음'],
      ['코드 모델', status.modelCode],
      ['글 모델', status.modelText],
      ['출력 상한', `${status.maxTokens.toLocaleString()} 토큰`],
    ]
    for (const [k, v] of rows) {
      await expect(ai.getByRole('term').filter({ hasText: k }).first()).toBeVisible()
      await expect(ai.getByRole('definition').filter({ hasText: v }).first()).toBeVisible()
    }
    await expect(ai.getByText(/^연결됨 · \d+ms$/)).toBeVisible()
    await expect(ai).toContainText('이 값들은 서버 설정입니다.')
    await expect(ai.getByRole('textbox')).toHaveCount(0)
    await expect(ai.getByRole('combobox')).toHaveCount(0)

    await ai.getByRole('button', { name: '이 모델로 한 번 시험', exact: true }).click()
    await expect(ai.getByText(/^답했습니다 \(\d+ms\) — /)).toBeVisible()
    await ai.getByRole('button', { name: '그림을 읽는지 확인', exact: true }).click()
    await expect(ai.getByText(/^(그림을 읽습니다 — 한 번에 \d+장까지 싣습니다\.|그림을 읽지 못합니다\. 스크린샷을 붙여도 글자만 갑니다\.)$/)).toBeVisible()
  })

  test('«사람» 칸 — 시드 계정 셋이 역할과 함께 있고, 아이디 · 이름 없이 «팀원 추가» 를 누르면 무엇이 빠졌는지 말한다 (§4 #7 · #8)', async ({ page, sessions }) => {
    await gotoSurface(page, 'admin')
    const people = section(page, '사람')
    for (const h of ['이름', '아이디', '역할', '상태', '작업']) {
      await expect(people.getByRole('columnheader', { name: h, exact: true })).toBeVisible()
    }
    const label = { admin: '관리자', lead: '팀장', member: '팀원' } as const
    for (const role of ['admin', 'lead', 'member'] as const) {
      const r = people.getByRole('row').filter({ has: page.getByRole('cell', { name: sessions[role].user.loginId, exact: true }) })
      // 줄마다의 역할 고르기 — 이름에 그 사람의 이름이 붙는다(§8).
      const pick = people.getByRole('combobox', { name: `${sessions[role].user.name} 역할`, exact: true })
      await expect(pick).toHaveValue(role)
      await expect(pick.locator('option:checked')).toHaveText(label[role])
      await expect(r.getByRole('cell', { name: '활성', exact: true })).toBeVisible()
    }
    await expect(people).toContainText('계정은 삭제할 수 없습니다. 쓰지 않는 계정은 정지하세요.')

    let posted = false
    page.on('request', (r) => { if (r.method() === 'POST' && new URL(r.url()).pathname === '/api/members') posted = true })
    await people.getByRole('button', { name: '팀원 추가', exact: true }).click()
    await expect(page.getByRole('alert').filter({ hasText: '아이디와 이름을 입력하세요.' })).toBeVisible()
    expect(posted).toBe(false)
  })

  /* 2026-10-24 — 기획서 §9-5 «계정 관리 UI 가 없다» 를 지금 화면(관리자만 · 삭제 없음 · 초대 링크)에 맞춰 §9-6 으로 바꿨다. */
  test('계정은 «사람» 칸에서 관리자만 관리한다 — 추가 칸 · 역할 고르기에 이름이 있고, 삭제 버튼은 없다 (§9-6 · §8)', async ({ page }) => {
    await gotoSurface(page, 'admin')
    const people = section(page, '사람')
    await expect(people.getByRole('textbox', { name: '아이디', exact: true })).toHaveAttribute('placeholder', '아이디 (영소문자)')
    await expect(people.getByRole('textbox', { name: '이름', exact: true })).toBeVisible()
    await expect(people.getByRole('combobox', { name: '역할', exact: true }).getByRole('option')).toHaveText(['관리자', '팀장', '팀원'])
    await expect(people.getByRole('button', { name: '팀원 추가', exact: true })).toBeVisible()
    await expect(people.getByRole('button', { name: '삭제', exact: true })).toHaveCount(0)
    await expect(people.getByRole('button', { name: '정지', exact: true }).first()).toBeVisible()
  })
})

test.describe('조직 설정 — 빈 · 오류 · 저하 상태 (§5)', () => {
  test.use({ role: 'admin' })

  test('배포된 것도 후보도 없으면 «아직 배포된 스킬이 없습니다. 팀원이 만든 절차가 여기 후보로 올라옵니다.» 한 줄 (§5 empty · §7)', async ({ page }) => {
    await page.route(DIST, (route) => (route.request().method() === 'GET' ? fulfillJson(route, []) : route.fallback()))
    await gotoSurface(page, 'admin')
    await expect(page.getByText('아직 배포된 스킬이 없습니다. 팀원이 만든 절차가 여기 후보로 올라옵니다.', { exact: true })).toBeVisible()
    // 두 칸의 빈 줄을 따로 늘어놓지 않는다.
    await expect(page.getByRole('heading', { level: 2, name: '배포됨', exact: true })).toHaveCount(0)
    await expect(page.getByText('아직 후보가 없습니다.', { exact: true })).toHaveCount(0)
  })

  test('목록을 못 받으면 «불러오지 못했습니다.» 와 «다시 시도» — 누르면 다시 부른다 (§5 오류)', async ({ page }) => {
    // 개발 모드는 처음 읽기를 두 번 부른다(StrictMode) — 횟수가 아니라 «다시 시도» 를 누르기 전까지는 실패로 둔다.
    let failing = true
    let retried = 0
    await page.route(DIST, (route) => {
      if (route.request().method() !== 'GET') return route.fallback()
      if (failing) return fulfillJson(route, { code: 'unreachable', message: '서버에 연결할 수 없습니다. 잠시 후 다시 시도하세요.' }, 500)
      retried += 1
      return fulfillJson(route, [row({ name: '다시 받은 후보' })])
    })
    await gotoSurface(page, 'admin')
    const failed = page.getByRole('alert').filter({ hasText: '불러오지 못했습니다.' })
    await expect(failed).toBeVisible()
    await expect(section(page, '배포 후보')).toHaveCount(0)
    failing = false
    await failed.getByRole('button', { name: '다시 시도', exact: true }).click()
    await expect(section(page, '배포 후보').getByRole('cell', { name: '다시 받은 후보', exact: true })).toBeVisible()
    await expect(failed).toHaveCount(0)
    expect(retried).toBe(1)
  })

  test('서버가 끊기면 «서버에 연결할 수 없어 배포를 바꿀 수 없습니다.» (§5 저하)', async ({ page }) => {
    await page.route(DIST, (route) => route.abort('connectionrefused'))
    await gotoSurface(page, 'admin')
    await expect(page.getByText('서버에 연결할 수 없어 배포를 바꿀 수 없습니다.', { exact: true })).toBeVisible()
  })

  test('배포하다 끊기면 받아 둔 목록은 그대로 두고 «전원에게 배포» · «내리기» 를 잠근다 (§5 저하)', async ({ page }) => {
    await page.route(DIST, (route) => (route.request().method() === 'GET'
      ? fulfillJson(route, [row({ id: '01ZZZZZZZZZZZZZZZZZZZZZZZ1', name: '가짜 배포됨', published: true }), row({ name: '가짜 후보' })])
      : route.fallback()))
    await page.route('**/api/skills/*/publish', (route) => route.abort('connectionrefused'))
    await gotoSurface(page, 'admin')
    await section(page, '배포 후보').getByRole('button', { name: '전원에게 배포', exact: true }).click()
    await page.getByRole('dialog').getByRole('button', { name: '전원에게 배포', exact: true }).click()
    await expect(page.getByText('서버에 연결할 수 없어 배포를 바꿀 수 없습니다.', { exact: true })).toBeVisible()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(section(page, '배포 후보').getByRole('cell', { name: '가짜 후보', exact: true })).toBeVisible()
    await expect(section(page, '배포 후보').getByRole('button', { name: '전원에게 배포', exact: true })).toBeDisabled()
    await expect(section(page, '배포됨').getByRole('button', { name: '내리기', exact: true })).toBeDisabled()
  })
})
