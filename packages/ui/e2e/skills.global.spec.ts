import { dialog, waitForApi } from './fixtures.ts'
import { testGlobal as test, expect, deleteSkill, makeSkill, ownedSkillsNamed } from './helpers/g3.ts'

/**
 * `skills` — 전원에게 보이는 것을 바꾸는 시험(공통 배포). 하나씩 돌고, 끝에 내리고 지운다.
 * 나머지 스킬 시험은 `skills.spec.ts`.
 *
 * 출처 → 시험
 *  - `docs-v2/02-ux/SURFACES.md` §3.10 «관리자의 "전원에게 배포"» · 설계 결정 «공통 배포는 관리자만»   → 1
 *  - 기획서 `06-screens/admin.md` §9-1 · §9-2 (배포하면 전원 목록 · 팀원은 복제만) — 스킬 화면 쪽 입구  → 1
 *  - 묶음 가져오기의 «공통으로 (전원에게 배포)» — 관리자만, 들어오면서 바로 배포                        → 2
 *
 * 자동화하지 못한 것 — 없음(배포를 내리는 쪽은 `admin.global.spec.ts` 가 본다).
 */

test.describe.configure({ timeout: 120_000 })
test.use({ role: 'admin' })

test('관리자가 자기 스킬 머리의 «공통으로 배포» 를 누르면 «공통» 이 되고 — 팀원 목록의 공통 묶음에서 열리지만 고칠 수 없다', async ({ page, pageAs, api, tag }) => {
  const skill = await makeSkill(api.admin, { name: `공통 배포 ${tag}`, steps: [{ title: '모으기' }] })
  try {
    await page.goto(`/#/skills?skill=${skill.id}`)
    await expect(page.getByRole('heading', { level: 1, name: skill.name, exact: true })).toBeVisible()
    const published = waitForApi(page, 'POST', `/api/skills/${skill.id}/publish`)
    await page.getByRole('button', { name: '공통으로 배포', exact: true }).click()
    expect((await published).ok()).toBe(true)
    await expect(page.getByRole('main').locator('header').getByText('공통', { exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: '공통으로 배포', exact: true })).toHaveCount(0)
    // 주인은 그대로 고칠 수 있다.
    await expect(page.getByRole('button', { name: '저장', exact: true })).toBeVisible()

    const member = await pageAs('member')
    await member.goto('/#/skills')
    await member.getByRole('textbox', { name: '스킬 찾기' }).fill(skill.name)
    const list = member.getByRole('navigation', { name: '스킬' })
    await expect(list.getByText('공통 (관리자 배포)', { exact: true })).toBeVisible()
    await list.getByRole('button', { name: skill.name, exact: true }).click()
    await expect(member.getByRole('heading', { level: 1, name: skill.name, exact: true })).toBeVisible()
    await expect(member.getByRole('button', { name: '저장', exact: true })).toHaveCount(0)
    await expect(member.getByRole('button', { name: '복제해서 내 것으로', exact: true })).toBeVisible()
  } finally {
    await deleteSkill(api.admin, skill.id, api.admin)
  }
})

test('가져오기에서 «공통으로 (전원에게 배포)» 를 고르면 들어오면서 바로 공통이 된다', async ({ page, api, tag }) => {
  const name = `공통 가져오기 ${tag}`
  try {
    await page.goto('/#/skills')
    await page.getByRole('navigation', { name: '스킬' }).getByRole('button', { name: '가져오기', exact: true }).click()
    const d = dialog(page, '스킬 가져오기')
    await d.getByLabel('붙여넣기', { exact: true }).fill(`---\nname: ${name}\ndescription: 전원이 쓰는 절차\n---\n\n# 절차\n1. 모은다\n`)
    await d.getByRole('radio', { name: '공통으로 (전원에게 배포)', exact: true }).check()
    const dry = page.waitForRequest((r) => r.method() === 'POST' && new URL(r.url()).pathname === '/api/skills/import')
    await d.getByRole('button', { name: '미리 보기', exact: true }).click()
    expect((await dry).postDataJSON().scope).toBe('common')
    await expect(d.getByText('붙여넣기 — 새로 1개 · 새 버전 0개 · 건너뜀 0개', { exact: true })).toBeVisible()
    await d.getByRole('button', { name: '가져오기', exact: true }).click()
    await expect(d.getByText('새로 1개 · 새 버전 0개를 가져왔습니다. 건너뛴 것 0개.', { exact: true })).toBeVisible()

    const [made] = await ownedSkillsNamed(api.admin, name)
    expect(made).toBeTruthy()
    const all = await api.member.ok<Array<{ id: string; published: boolean }>>('GET', '/api/skills')
    expect(all.find((s) => s.id === made.id)?.published).toBe(true)
  } finally {
    for (const s of await ownedSkillsNamed(api.admin, name)) await deleteSkill(api.admin, s.id, api.admin)
  }
})
