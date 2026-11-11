import { josa } from '@waggle/contracts'
import type { Page } from '@playwright/test'
import { gotoSurface, waitForApi, WaggleApi } from './fixtures.ts'
import {
  testGlobal as test,
  expect,
  auditRowWith,
  createTestMember,
  deleteSkill,
  makeSkill,
  openAudit,
  TEST_PASSWORD,
} from './helpers/g3.ts'

/**
 * `admin` — 조직 설정에서 **다른 시험이 보는 것을 바꾸는** 시험(하나씩 돈다). 보기만 하는 시험은 `admin.spec.ts`.
 *
 * 출처 → 시험
 *  - 기획서 `docs-v2/06-screens/admin.md`
 *      §9-1 «배포하면 전원 목록에 나타난다»                         → 「배포」 1
 *      §9-2 «팀원이 공통 항목을 열면 편집 컨트롤이 없고 복제만»       → 「배포」 1
 *      §9-3 «내리면 목록에서 사라진다»                              → 「배포」 1
 *      §4-5 · §7 «배포 확인» · §4-2 · §7 «내리기 확인» 대화상자 · §8 포커스 트랩 · Esc 취소 → 「배포」 2 · 3
 *  - `docs-v2/06-screens/trace.md` §7 — 그 행위의 감사 이름표(«스킬 배포» · «스킬 배포 내림» · «팀원 추가» · «초대 수락» ·
 *    «팀원 정보 바꿈» · «초대 다시 만듦»)                           → 「배포」 1 · 「계정」 1 · 2 · 3
 *  - 기획서 §4 #7 ~ #10 · §9-6 «사람» 칸(2026-10-24 개정 — 지금 화면이 기준):
 *    팀원 추가 → 초대 링크(한 번만 보임) · 역할 바꾸기 · 정지/다시 사용 · 초대 다시 만들기 → 「계정」
 *
 * 2026-10-24 — 배포·내리기가 확인 대화상자를 먼저 연다(예전 [결함] 「배포」 2 · 3). 「배포」 1 은 대화상자의 버튼으로 확정한다.
 * 배포 후보는 관리자 전용 배포 목록(`GET /api/skills/distribution`)에서 온다 — **서버 재빌드 뒤** 초록.
 *
 * 되돌리기 — 시험이 만든 스킬은 내리고 지운다. 계정은 지울 수 없다(«계정은 삭제할 수 없습니다») — 시험이 만든 계정은
 * 끝에 **정지**해 둔다(담당자 고르기 같은 활성 목록에 남지 않게). 시드 계정 셋은 건드리지 않는다.
 *
 * 자동화하지 못한 것
 *  - §9-3 «산출물의 근거는 남는다» — 배포된 스킬로 세션을 돌려 산출물을 만들어야 한다(문서 세션 `/이름` — 그 표면 시험의 몫).
 *  - 초대 링크로 **화면에서** 비밀번호 정하기 — 관문(entry) 표면 시험의 몫. 여기서는 그 링크의 토큰이 실제로 쓰이는지만 API 로 본다.
 *  - 「복사」 — 클립보드 권한이 브라우저마다 달라 단언하지 않는다.
 */

// 같은 설정 시험이 다른 실행과 겹치면 잠금을 기다린다(`testGlobal`) — 그 시간까지 넉넉히.
test.describe.configure({ timeout: 120_000 })

const section = (page: Page, name: string) => page.locator('section').filter({ has: page.getByRole('heading', { level: 2, name, exact: true }) })
const note = (page: Page, text: string) => page.getByText(text, { exact: true })
const rowWith = (page: Page, where: string, cell: string) =>
  section(page, where).getByRole('row').filter({ has: page.getByRole('cell', { name: cell, exact: true }) })
/** 배포·내리기 확인 대화상자 — 제목(접근성 이름)이 그 스킬 이름이다. */
const confirmDialog = (page: Page, skillName: string) => page.getByRole('dialog', { name: skillName, exact: true })

test.describe('조직 설정 — 배포 · 내리기', () => {
  test.use({ role: 'admin' })

  test('«전원에게 배포» 하면 배포됨으로 옮겨지고 팀원 목록의 «공통» 에 나타난다 — 팀원은 고치지 못하고, «내리기» 하면 사라진다 (§9-1 · §9-2 · §9-3)', async ({ page, pageAs, api, tag }) => {
    const skill = await makeSkill(api.admin, { name: `전원 배포 ${tag}`, steps: [{ title: '모으기' }] })
    try {
      await gotoSurface(page, 'admin')
      await rowWith(page, '배포 후보', skill.name).getByRole('button', { name: '전원에게 배포', exact: true }).click()
      const published = waitForApi(page, 'POST', `/api/skills/${skill.id}/publish`)
      await confirmDialog(page, skill.name).getByRole('button', { name: '전원에게 배포', exact: true }).click()
      expect((await published).ok()).toBe(true)
      await expect(page.getByRole('dialog')).toHaveCount(0)
      await expect(note(page, `'${skill.name}'${josa(skill.name, '을/를')} 전원에게 배포했습니다.`)).toBeVisible()
      await expect(rowWith(page, '배포됨', skill.name).getByRole('button', { name: '내리기', exact: true })).toBeVisible()
      await expect(rowWith(page, '배포 후보', skill.name)).toHaveCount(0)

      // 팀원 쪽 — 공통에 있고, 열면 편집 컨트롤이 없고 복제만 있다.
      const member = await pageAs('member')
      await member.goto(`/#/skills?skill=${skill.id}`)
      await expect(member.getByRole('heading', { level: 1, name: skill.name, exact: true })).toBeVisible()
      await expect(member.getByRole('main').getByText('공통', { exact: true })).toBeVisible()
      for (const b of ['저장', '검사', '단계 추가']) await expect(member.getByRole('button', { name: b, exact: true })).toHaveCount(0)
      await expect(member.getByRole('button', { name: '복제해서 내 것으로', exact: true })).toBeVisible()
      await member.getByRole('textbox', { name: '스킬 찾기' }).fill(skill.name)
      await expect(member.getByRole('navigation', { name: '스킬' }).getByRole('button', { name: skill.name, exact: true })).toBeVisible()

      await rowWith(page, '배포됨', skill.name).getByRole('button', { name: '내리기', exact: true }).click()
      const unpublished = waitForApi(page, 'DELETE', `/api/skills/${skill.id}/publish`)
      await confirmDialog(page, skill.name).getByRole('button', { name: '내리기', exact: true }).click()
      expect((await unpublished).ok()).toBe(true)
      await expect(note(page, `'${skill.name}'${josa(skill.name, '을/를')} 내렸습니다.`)).toBeVisible()
      await expect(rowWith(page, '배포 후보', skill.name)).toBeVisible()

      await member.reload()
      await member.getByRole('textbox', { name: '스킬 찾기' }).fill(skill.name)
      await expect(member.getByRole('navigation', { name: '스킬' }).getByText(`'${skill.name}'에 맞는 스킬이 없습니다.`, { exact: true })).toBeVisible()

      // 감사 — trace.md §7 이름표 그대로.
      await openAudit(page)
      await expect(auditRowWith(page, 'skill', skill.id, '스킬 배포')).toHaveCount(1)
      await expect(auditRowWith(page, 'skill', skill.id, '스킬 배포 내림')).toHaveCount(1)
    } finally {
      await deleteSkill(api.admin, skill.id, api.admin)
    }
  })

  test('«전원에게 배포» 는 먼저 확인을 받는다 — 포커스는 «취소», Tab 은 대화상자 안에서 돌고, Esc 면 아무것도 바뀌지 않는다 (§4-5 · §7 · §8)', async ({ page, api, tag }) => {
    const skill = await makeSkill(api.admin, { name: `배포 확인 ${tag}`, steps: [{ title: '모으기' }] })
    let posted = false
    page.on('request', (r) => { if (r.method() === 'POST' && new URL(r.url()).pathname === `/api/skills/${skill.id}/publish`) posted = true })
    try {
      await gotoSurface(page, 'admin')
      await rowWith(page, '배포 후보', skill.name).getByRole('button', { name: '전원에게 배포', exact: true }).click()
      const box = confirmDialog(page, skill.name)
      await expect(box).toBeVisible()
      await expect(box).toHaveAccessibleDescription('전원 목록에 나타납니다. 팀원은 실행만 할 수 있습니다.')
      await expect(box.getByRole('button', { name: '취소', exact: true })).toBeFocused()
      await page.keyboard.press('Tab')
      await expect(box.getByRole('button', { name: '전원에게 배포', exact: true })).toBeFocused()
      await page.keyboard.press('Tab')
      await expect(box.getByRole('button', { name: '취소', exact: true })).toBeFocused()
      await page.keyboard.press('Escape')
      await expect(page.getByRole('dialog')).toHaveCount(0)
      expect(posted).toBe(false)
      await expect(rowWith(page, '배포 후보', skill.name)).toBeVisible()
      expect((await api.admin.ok<Array<{ id: string; published: boolean }>>('GET', '/api/skills/distribution')).find((s) => s.id === skill.id)?.published).toBe(false)
    } finally {
      await deleteSkill(api.admin, skill.id, api.admin)
    }
  })

  test('«내리기» 는 먼저 확인을 받는다 — «목록에서 사라집니다. 이미 이 절차로 만든 산출물의 근거는 그대로 남습니다.» · «취소» 면 그대로 (§4-2 · §7)', async ({ page, api, tag }) => {
    const skill = await makeSkill(api.admin, { name: `내리기 확인 ${tag}`, steps: [{ title: '모으기' }] })
    await api.admin.ok('POST', `/api/skills/${skill.id}/publish`, {})
    try {
      await gotoSurface(page, 'admin')
      await rowWith(page, '배포됨', skill.name).getByRole('button', { name: '내리기', exact: true }).click()
      const box = confirmDialog(page, skill.name)
      await expect(box).toBeVisible()
      await expect(box.getByText('목록에서 사라집니다. 이미 이 절차로 만든 산출물의 근거는 그대로 남습니다.', { exact: true })).toBeVisible()
      await box.getByRole('button', { name: '취소', exact: true }).click()
      await expect(page.getByRole('dialog')).toHaveCount(0)
      await expect(rowWith(page, '배포됨', skill.name)).toBeVisible()
    } finally {
      await deleteSkill(api.admin, skill.id, api.admin)
    }
  })
})

test.describe('조직 설정 — 계정 («사람» 칸 · §4 #7 ~ #10)', () => {
  test.use({ role: 'admin' })

  test('«팀원 추가» 는 비밀번호 대신 초대 링크를 이 화면에 한 번만 보여 준다 — 그 링크의 토큰으로 본인이 비밀번호를 정한다', async ({ page, api, request, tag }) => {
    const loginId = `g3-add-${tag}`
    const name = `추가 ${tag}`
    let memberId: string | null = null
    try {
      await gotoSurface(page, 'admin')
      const people = section(page, '사람')
      // 칸마다 이름이 있다 — «아이디» · «이름» · «역할»(§8).
      await people.getByRole('textbox', { name: '아이디', exact: true }).fill(loginId)
      await people.getByRole('textbox', { name: '이름', exact: true }).fill(name)
      await expect(people.getByRole('combobox', { name: '역할', exact: true })).toHaveValue('member')
      await expect(people.getByText('초대 링크가 만들어집니다. 비밀번호는 본인이 정합니다.', { exact: true })).toBeVisible()
      const added = waitForApi(page, 'POST', '/api/members')
      await people.getByRole('button', { name: '팀원 추가', exact: true }).click()
      const res = await added
      expect(res.status()).toBe(201)
      memberId = (await res.json()).member.id

      await expect(people).toContainText(`${name}(${loginId})의 초대 링크입니다.`)
      await expect(people).toContainText('이 화면에만 보입니다')
      await expect(people).toContainText('한 번 쓰면 끝납니다.')
      const link = await people.locator('code').filter({ hasText: '#/entry?invite=' }).innerText()
      const token = decodeURIComponent(link.split('invite=')[1])
      const row = rowWith(page, '사람', loginId)
      await expect(row.getByRole('cell', { name: '활성', exact: true })).toBeVisible()
      await expect(people.getByRole('combobox', { name: `${name} 역할`, exact: true })).toHaveValue('member')
      // 입력 칸은 비워진다 — 같은 사람을 두 번 넣지 않게.
      await expect(people.getByRole('textbox', { name: '아이디', exact: true })).toHaveValue('')

      // 링크의 토큰이 실제로 쓰인다 — 한 번 쓰면 끝난다.
      const anon = new WaggleApi(request, null)
      const accepted = await anon.call('POST', '/api/auth/accept-invite', { token, password: TEST_PASSWORD })
      expect(accepted.status).toBe(200)
      const twice = await anon.call('POST', '/api/auth/accept-invite', { token, password: TEST_PASSWORD })
      expect(twice.status).toBe(401)
      expect(twice.body.detail).toBe('이 초대는 쓸 수 없습니다. 관리자에게 새 링크를 요청하세요.')
      await new WaggleApi(request, { role: 'member', token: accepted.body.token, user: accepted.body.user, projectId: '' }).call('POST', '/api/auth/logout')

      await people.getByRole('button', { name: '닫기', exact: true }).click()
      await expect(people.locator('code')).toHaveCount(0)

      await openAudit(page)
      await expect(auditRowWith(page, 'user', memberId!, '팀원 추가')).toHaveCount(1)
      await expect(auditRowWith(page, 'user', memberId!, '초대 수락')).toHaveCount(1)
    } finally {
      if (memberId) await api.admin.call('PATCH', `/api/members/${memberId}`, { active: false })
    }
  })

  test('아이디 규칙을 어기면 서버가 말한 이유를 띄우고 계정을 만들지 않는다', async ({ page, api, tag }) => {
    await gotoSurface(page, 'admin')
    const people = section(page, '사람')
    await people.getByRole('textbox', { name: '아이디', exact: true }).fill(`한글아이디${tag}`)
    await people.getByRole('textbox', { name: '이름', exact: true }).fill(`거절 ${tag}`)
    const added = waitForApi(page, 'POST', '/api/members')
    await people.getByRole('button', { name: '팀원 추가', exact: true }).click()
    expect((await added).status()).toBe(400)
    await expect(page.getByText('loginId: 아이디는 영소문자, 숫자, . _ - 만 쓸 수 있습니다.', { exact: true })).toBeVisible()
    const members = await api.admin.ok<Array<{ name: string }>>('GET', '/api/members')
    expect(members.some((m) => m.name === `거절 ${tag}`)).toBe(false)
  })

  test('새로 만든 계정의 역할을 바꾸고, 정지하면 그 사람의 세션이 끊기고, «다시 사용» 하면 돌아온다', async ({ page, api, request, tag }) => {
    const made = await createTestMember(api.admin, request, tag)
    const theirs = new WaggleApi(request, made.session)
    try {
      expect((await theirs.call('GET', '/api/me')).status).toBe(200)
      await gotoSurface(page, 'admin')
      const row = rowWith(page, '사람', made.loginId)

      const pick = page.getByRole('combobox', { name: `${made.name} 역할`, exact: true })
      const changed = waitForApi(page, 'PATCH', `/api/members/${made.id}`)
      await pick.selectOption({ label: '팀장' })
      expect((await changed).ok()).toBe(true)
      await expect(pick).toHaveValue('lead')
      const listed = await api.admin.ok<Array<{ id: string; role: string; active: boolean }>>('GET', '/api/members')
      expect(listed.find((m) => m.id === made.id)?.role).toBe('lead')

      await row.getByRole('button', { name: '정지', exact: true }).click()
      await expect(row.getByText('정지됨', { exact: true })).toBeVisible()
      await expect(row.getByRole('button', { name: '다시 사용', exact: true })).toBeVisible()
      expect((await theirs.call('GET', '/api/me')).status).toBe(401)

      await row.getByRole('button', { name: '다시 사용', exact: true }).click()
      await expect(row.getByRole('cell', { name: '활성', exact: true })).toBeVisible()
      expect((await theirs.call('GET', '/api/me')).status).toBe(200)

      await openAudit(page)
      await expect(auditRowWith(page, 'user', made.id, '팀원 정보 바꿈')).not.toHaveCount(0)
    } finally {
      await theirs.call('POST', '/api/auth/logout')
      await api.admin.call('PATCH', `/api/members/${made.id}`, { active: false })
    }
  })

  test('«초대 링크 다시 만들기» — 비밀번호를 잊은 사람에게 새 링크를 준다, 새 링크로 다시 정할 수 있다', async ({ page, api, request, tag }) => {
    const made = await createTestMember(api.admin, request, tag)
    try {
      await gotoSurface(page, 'admin')
      const people = section(page, '사람')
      const reissued = waitForApi(page, 'POST', `/api/members/${made.id}/invite`)
      await rowWith(page, '사람', made.loginId).getByRole('button', { name: '초대 링크 다시 만들기', exact: true }).click()
      expect((await reissued).ok()).toBe(true)
      await expect(people).toContainText(`${made.name}(${made.loginId})의 초대 링크입니다.`)
      const link = await people.locator('code').filter({ hasText: '#/entry?invite=' }).innerText()
      const token = decodeURIComponent(link.split('invite=')[1])
      const accepted = await new WaggleApi(request, null).call('POST', '/api/auth/accept-invite', { token, password: `${TEST_PASSWORD}-새로` })
      expect(accepted.status).toBe(200)
      await new WaggleApi(request, { role: 'member', token: accepted.body.token, user: accepted.body.user, projectId: '' }).call('POST', '/api/auth/logout')

      await openAudit(page)
      await expect(auditRowWith(page, 'user', made.id, '초대 다시 만듦')).toHaveCount(1)
    } finally {
      await new WaggleApi(request, made.session).call('POST', '/api/auth/logout')
      await api.admin.call('PATCH', `/api/members/${made.id}`, { active: false })
    }
  })
})
