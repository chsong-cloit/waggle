import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { dialog, gotoSurface, liveRegions, openFromRail, waitForApi, type WaggleApi } from './fixtures.ts'
import {
  test,
  expect,
  apiSettled,
  deleteSkill,
  makeSkill,
  ownedSkillsNamed,
  trackApi,
} from './helpers/g3.ts'

/**
 * `skills` — 스킬. 화면 `src/screens/skills.tsx` · `src/screens/skill-import.tsx`.
 *
 * 출처 → 시험 (기획서 `06-screens/skills.md` 는 «추가분»만 — 단계 칸 넷 S-1 · 그 밖은 SURFACES 와 화면 코드가 출처다)
 *  - `docs-v2/02-ux/SURFACES.md` §3.10
 *      목록(내 것 / 공통)                                  → 「목록」 1 · 2
 *      새 스킬 만들기                                       → 「만들기」 1 · 2 · 3
 *      단계 편집(입력·근거·되묻는 지점·검사)                → 「단계」 1 · 「단계」 4(skills.md S-1)
 *      «검사»(어느 줄이 왜 틀렸는지)                        → 「단계」 2 · 「단계」 3 · 「단계」 4
 *      «한 번 돌려보기»(결과는 저장되지 않음)               → 「단계」 5
 *      저장(개인) — 새 버전 · 지난 버전                    → 「단계」 1
 *      관리자의 «전원에게 배포»                             → 「권한」 3(보이기만) · `skills.global.spec.ts`(실제 배포)
 *  - 시안 `design-system/screens/skills/` (목록 · 단계 편집기 · 검사 결과 · 한 번 돌려보기)
 *  - 묶음 가져오기(AGENTS.md 「작업 시 주의사항」3 · `skill-package.ts`) — 붙여넣기 · .md 파일 · 폴더 · 같은 이름 새 버전 → 「가져오기」
 *  - 권한 — 팀원은 공통 스킬을 «실행만» 한다: 편집 컨트롤을 그리지 않고 «복제해서 내 것으로» 만 있다(A-13.1) · 서버도 막는다 → 「권한」
 *
 * 데이터 — 스킬 이름에 `tag` 를 넣고, 시험이 만든 스킬은 끝에 지운다(`deleteSkill`). 공통(배포된) 스킬은 시드의
 * 「Waggle」 묶음 하나를 열어 보기만 한다(복제본은 지운다).
 *
 * 자동화하지 못한 것
 *  - «지난 산출물 2~3개 추천 → 공통 구조 추출 → 단계 초안»(SURFACES §3.10) — 화면에 그 길이 없다(서버 `draft-from-artifacts` 만 있다). 보고함.
 *  - 세션에서 `/이름` 으로 부르기 — 문서 세션 표면 시험의 몫.
 */

const navList = (page: Page) => page.getByRole('navigation', { name: '스킬' })

/**
 * 스킬 한 장을 주소로 열고 처음 읽기가 다 끝날 때까지 기다린다 — 상세는 받은 응답으로 단계·본문을 통째로 다시 채우고
 * «고치기» 를 닫는다(StrictMode 의 두 번째 응답이 늦게 오면 고치던 것이 사라진다).
 */
async function openSkill(page: Page, skill: { id: string; name: string }) {
  trackApi(page)
  await page.goto(`/#/skills?skill=${skill.id}`)
  await expect(page.getByRole('heading', { level: 1, name: skill.name, exact: true })).toBeVisible()
  await apiSettled(page)
}
/** 누른 뒤 안내 줄 — 낭독 영역(되면 `status`, 안 되면 `alert`) 안의 그 글. */
const note = (page: Page, text: string) => liveRegions(page).getByText(text, { exact: true })

/** 시드의 «Waggle» 묶음(함께 실려 오는 공통 스킬) 하나 — 이름을 박지 않고 목록에서 고른다. */
async function seedSkill(who: WaggleApi): Promise<{ id: string; name: string }> {
  const all = await who.ok<Array<{ id: string; name: string; origin: string | null; published: boolean }>>('GET', '/api/skills')
  const s = all.find((x) => x.published && (x.origin === 'waggle' || x.origin?.startsWith('waggle/')))
  if (!s) throw new Error('시드의 공통(Waggle) 스킬이 없습니다 — E2E 스택 시드를 확인하세요')
  return s
}

test.describe('스킬 — 목록', () => {
  test('레일 «스킬» — 공통(관리자 배포)과 내 것이 출처 묶음으로 나뉘고, 묶음은 접혀 있다가 눌러 편다', async ({ page, api, tag }) => {
    const mine = await makeSkill(api.member, { name: `목록 시험 ${tag}` })
    try {
      await page.goto(`/#/skills?skill=${mine.id}`)
      await expect(navList(page)).toBeVisible()
      await expect(page.getByRole('heading', { level: 1, name: mine.name, exact: true })).toBeVisible()
      await expect(navList(page).getByText('공통 (관리자 배포)', { exact: true })).toBeVisible()
      await expect(navList(page).getByText('내 것', { exact: true })).toBeVisible()
      // 지금 연 스킬의 묶음은 펴져 있고, 나머지는 접혀 있다.
      await expect(navList(page).getByRole('button', { name: mine.name, exact: true })).toHaveAttribute('aria-current', 'page')
      const waggle = navList(page).getByRole('button', { name: /^Waggle/ })
      await expect(waggle).toHaveAttribute('aria-expanded', 'false')
      const seed = await seedSkill(api.member)
      await expect(navList(page).getByRole('button', { name: seed.name, exact: true })).toHaveCount(0)
      await waggle.click()
      await expect(waggle).toHaveAttribute('aria-expanded', 'true')
      await expect(navList(page).getByRole('button', { name: seed.name, exact: true })).toBeVisible()
    } finally {
      await deleteSkill(api.member, mine.id)
    }
  })

  test('찾기 — 이름·설명으로 거르고, 맞는 것이 없으면 «…» 에 맞는 스킬이 없습니다.', async ({ page, api, tag }) => {
    const mine = await makeSkill(api.member, { name: `찾기 스킬 ${tag}`, descript: `설명표식${tag}` })
    try {
      await gotoSurface(page, 'skills')
      const search = page.getByRole('textbox', { name: '스킬 찾기' })
      await search.fill(`설명표식${tag}`)
      await expect(navList(page).getByRole('button', { name: mine.name, exact: true })).toBeVisible()
      await search.fill(`없는스킬${tag}`)
      await expect(navList(page).getByText(`«없는스킬${tag}» 에 맞는 스킬이 없습니다.`, { exact: true })).toBeVisible()
    } finally {
      await deleteSkill(api.member, mine.id)
    }
  })

  test('목록을 못 받으면 사유를 말하고, 서버가 끊기면 «가져오기» · «새 스킬» 이 잠긴다', async ({ page }) => {
    await page.route('**/api/skills', (route) => (route.request().method() === 'GET'
      ? route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ code: 'internal', message: '알 수 없는 오류입니다.' }) })
      : route.fallback()))
    await gotoSurface(page, 'skills')
    await expect(page.getByText('알 수 없는 오류입니다.', { exact: true })).toBeVisible()
    await expect(navList(page).getByText('아직 스킬이 없습니다.', { exact: true })).toBeVisible()

    await page.unroute('**/api/skills')
    await page.route('**/api/skills', (route) => route.abort('connectionrefused'))
    await page.reload()
    await expect(navList(page).getByRole('button', { name: '가져오기', exact: true })).toBeDisabled()
    await expect(navList(page).getByRole('button', { name: '새 스킬', exact: true })).toBeDisabled()
  })
})

test.describe('스킬 — 만들기', () => {
  test('«새 스킬» → 이름 · 설명 → «만들기» 하면 내 것에 생기고 바로 열린다 — 주인에게는 검사 · 시험 실행 · 저장이 있다', async ({ page, api, tag }) => {
    const name = `주간 보고 ${tag}`
    await page.goto('/')
    await openFromRail(page, 'skills')
    await navList(page).getByRole('button', { name: '새 스킬', exact: true }).click()
    const d = dialog(page, '새 스킬')
    const make = d.getByRole('button', { name: '만들기', exact: true })
    await expect(make).toBeDisabled()
    await d.getByLabel('이름', { exact: true }).fill(name)
    const created = waitForApi(page, 'POST', '/api/skills')
    await make.click()
    const res = await created
    expect(res.ok()).toBe(true)
    const { id } = await res.json()
    try {
      await expect(page.getByRole('heading', { level: 1, name, exact: true })).toBeVisible()
      for (const b of ['검사', '시험 실행', '저장']) await expect(page.getByRole('button', { name: b, exact: true })).toBeVisible()
      await expect(page.getByRole('button', { name: '복제해서 내 것으로', exact: true })).toHaveCount(0)
      await expect(page.getByRole('button', { name: '공통으로 배포', exact: true })).toHaveCount(0)
      await expect(page.getByText('아직 단계가 없습니다.', { exact: true })).toBeVisible()
      await expect(page.getByText('저장하면 새 버전이 됩니다.', { exact: true })).toBeVisible()
      await expect(navList(page).getByRole('button', { name, exact: true })).toHaveAttribute('aria-current', 'page')
    } finally {
      await deleteSkill(api.member, id)
    }
  })

  test('같은 이름이면 «같은 이름의 스킬이 이미 있습니다», 빗금이 든 이름이면 왜 안 되는지 대화상자에서 말한다', async ({ page, api, tag }) => {
    const mine = await makeSkill(api.member, { name: `겹칠 이름 ${tag}` })
    try {
      await gotoSurface(page, 'skills')
      await navList(page).getByRole('button', { name: '새 스킬', exact: true }).click()
      const d = dialog(page, '새 스킬')
      await d.getByLabel('이름', { exact: true }).fill(mine.name)
      await d.getByRole('button', { name: '만들기', exact: true }).click()
      await expect(d.getByRole('alert').getByText(`같은 이름의 스킬이 이미 있습니다 — ${mine.name}`, { exact: true })).toBeVisible()

      await d.getByLabel('이름', { exact: true }).fill(`빗금/이름 ${tag}`)
      await d.getByRole('button', { name: '만들기', exact: true }).click()
      await expect(d.getByRole('alert').getByText('name: 이름은 64자 이하로, 줄바꿈·빗금 없이 적습니다.', { exact: true })).toBeVisible()
      await d.getByRole('button', { name: '취소', exact: true }).click()
      await expect(d).toHaveCount(0)
    } finally {
      await deleteSkill(api.member, mine.id)
    }
  })

  test('마우스 없이 — «새 스킬» 에서 Enter, 이름 · Tab · 설명 · Tab 두 번으로 «만들기» 에 닿아 Enter', async ({ page, api, tag }) => {
    const name = `키보드 스킬 ${tag}`
    await gotoSurface(page, 'skills')
    await navList(page).getByRole('button', { name: '새 스킬', exact: true }).focus()
    await page.keyboard.press('Enter')
    const d = dialog(page, '새 스킬')
    await expect(d.getByLabel('이름', { exact: true })).toBeFocused()
    await page.keyboard.type(name)
    await page.keyboard.press('Tab')
    await expect(d.getByLabel('설명', { exact: true })).toBeFocused()
    await page.keyboard.type('키보드로 만든 스킬')
    await page.keyboard.press('Tab') // 취소
    await page.keyboard.press('Tab') // 만들기
    await expect(d.getByRole('button', { name: '만들기', exact: true })).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('heading', { level: 1, name, exact: true })).toBeVisible()
    for (const s of await ownedSkillsNamed(api.member, name)) await deleteSkill(api.member, s.id)
  })
})

test.describe('스킬 — 단계 · 검사 · 시험 실행 · 버전', () => {
  test('단계를 더하고 순서를 바꾸고 지운 뒤 «저장» — 새 버전이 되고, 두 판이 되면 «지난 버전» 에서 그때 단계를 편다', async ({ page, api, tag }) => {
    const mine = await makeSkill(api.member, { name: `단계 편집 ${tag}` })
    try {
      await openSkill(page, mine)
      const add = page.getByRole('button', { name: '단계 추가', exact: true })
      await add.click()
      await add.click()
      await add.click()
      await page.getByRole('textbox', { name: '1단계 제목' }).fill('이슈를 모은다')
      await page.getByRole('textbox', { name: '2단계 제목' }).fill('묶어서 정리한다')
      await page.getByRole('textbox', { name: '3단계 제목' }).fill('지울 단계')
      // 드래그가 아니라 «위로/아래로» 로 순서를 바꾼다(R-82).
      await page.getByRole('button', { name: '2단계 위로', exact: true }).click()
      await expect(page.getByRole('textbox', { name: '1단계 제목' })).toHaveValue('묶어서 정리한다')
      await expect(page.getByRole('textbox', { name: '2단계 제목' })).toHaveValue('이슈를 모은다')
      await expect(page.getByRole('button', { name: '1단계 위로', exact: true })).toBeDisabled()
      await expect(page.getByRole('button', { name: '3단계 아래로', exact: true })).toBeDisabled()
      await page.getByRole('button', { name: '3단계 삭제', exact: true }).click()
      await expect(page.getByRole('textbox', { name: '3단계 제목' })).toHaveCount(0)

      const saved = waitForApi(page, 'POST', `/api/skills/${mine.id}/versions`)
      await page.getByRole('button', { name: '저장', exact: true }).click()
      expect((await saved).ok()).toBe(true)
      await expect(note(page, '새 버전으로 저장했습니다.')).toBeVisible()
      const v1 = await api.member.ok('GET', `/api/skills/${mine.id}`)
      expect(v1.currentSteps.map((s: { title: string }) => s.title)).toEqual(['묶어서 정리한다', '이슈를 모은다'])

      await page.getByRole('textbox', { name: '2단계 제목' }).fill(`이슈를 모은다 ${tag}`)
      await page.getByRole('button', { name: '저장', exact: true }).click()
      await expect(page.getByRole('heading', { level: 2, name: '지난 버전', exact: true })).toBeVisible()
      const first = page.getByRole('button', { name: 'v1', exact: true })
      await expect(page.getByRole('button', { name: 'v2', exact: true })).toBeVisible()
      await first.click()
      await expect(first).toHaveAttribute('aria-pressed', 'true')
      const older = page.locator('section').filter({ has: page.getByRole('heading', { name: '지난 버전' }) })
      await expect(older.getByText('이슈를 모은다', { exact: true })).toBeVisible()
      await expect(older.getByText(`이슈를 모은다 ${tag}`, { exact: true })).toHaveCount(0)
    } finally {
      await deleteSkill(api.member, mine.id)
    }
  })

  test('«검사» 는 어느 단계가 왜 틀렸는지 지목하고 «그 줄로 이동» 을 단다 — 다 갖춘 스킬은 «문제 없음»', async ({ page, api, tag }) => {
    const broken = await makeSkill(api.member, { name: `틀린 스킬 ${tag}`, steps: [{ title: '모으기' }] })
    const good = await makeSkill(api.member, {
      name: `맞는 스킬 ${tag}`,
      steps: [{ title: '모으기', grounds: ['issue'], ask: '', check: '목록이 비지 않았다' }],
    })
    try {
      await openSkill(page, broken)
      await page.getByRole('button', { name: '검사', exact: true }).click()
      await expect(page.getByText('검사 결과 — 2건', { exact: true })).toBeVisible()
      await expect(page.getByText('1단계 — 근거 선언이 비어 있습니다.', { exact: true })).toBeVisible()
      await expect(page.getByText('근거 없는 단계는 «근거 없음»만 반환하게 됩니다.', { exact: true })).toBeVisible()
      await expect(page.getByText('1단계 — 검사 규칙이 없습니다.', { exact: true })).toBeVisible()
      await expect(page.getByText('산출물이 형식을 지켰는지 판정할 방법이 없습니다.', { exact: true })).toBeVisible()
      const jumps = page.getByRole('link', { name: '그 줄로 이동', exact: true })
      await expect(jumps).toHaveCount(2)
      await expect(jumps.first()).toHaveAttribute('href', '#step-1')

      await openSkill(page, good)
      await page.getByRole('button', { name: '검사', exact: true }).click()
      await expect(page.getByText('검사 결과 — 문제 없음', { exact: true })).toBeVisible()
    } finally {
      await deleteSkill(api.member, broken.id)
      await deleteSkill(api.member, good.id)
    }
  })

  /*
   * 판이 하나도 없는 스킬의 검사는 서버가 422 `no_version` 에 detail «배포된 버전이 없습니다.» 로 거절한다.
   * `no_version` 은 오류 카탈로그(`contracts/src/common.ts` ERROR_MESSAGE)에 없는 코드라 message 가 «알 수 없는 오류입니다.» 다 —
   * 화면은 서버 사정(`detail`)을 그대로 띄운다(`errorText`, skills.md §7). 2026-10-24 이 시험이 잡았고 고쳤다.
   */
  test('한 번도 저장하지 않은 스킬의 «검사» 는 왜 안 되는지 말한다 — «알 수 없는 오류입니다.» 가 아니다', async ({ page, api, tag }) => {
    const mine = await makeSkill(api.member, { name: `저장 전 검사 ${tag}` })
    try {
      await openSkill(page, mine)
      const checked = waitForApi(page, 'POST', `/api/skills/${mine.id}/validate`)
      await page.getByRole('button', { name: '검사', exact: true }).click()
      expect((await checked).status()).toBe(422)
      await expect(note(page, '알 수 없는 오류입니다.')).toHaveCount(0)
      await expect(note(page, '배포된 버전이 없습니다.')).toBeVisible()
    } finally {
      await deleteSkill(api.member, mine.id)
    }
  })

  /*
   * SURFACES §3.10 «단계 편집(입력·근거·되묻는 지점·검사)» · skills.md S-1. 예전 화면은 단계의 **제목만** 고치게 해서
   * 화면에서 만든 스킬은 «검사» 를 절대 통과하지 못했다(2026-10-24 이 시험이 잡았고 고쳤다).
   * 입력·근거는 쉼표로 나눠 여러 개 — 저장하면 목록으로 실린다.
   */
  test('단계마다 입력 · 근거 · 되묻기 · 검사를 화면에서 적고 저장하면, 화면에서 만든 스킬이 «검사» 를 통과한다 (SURFACES §3.10 · skills.md S-1)', async ({ page, api, tag }) => {
    const mine = await makeSkill(api.member, { name: `단계 칸 ${tag}` })
    try {
      await openSkill(page, mine)
      await page.getByRole('button', { name: '단계 추가', exact: true }).click()
      await page.getByRole('textbox', { name: '1단계 제목' }).fill('지난 주 완료 이슈 수집')
      await page.getByRole('textbox', { name: '1단계 입력', exact: true }).fill('대상 독자')
      // 쉼표를 치는 순간 칸이 그 쉼표를 지우지 않는다 — 다음 이름을 이어 친다.
      const grounds = page.getByRole('textbox', { name: '1단계 근거', exact: true })
      await grounds.pressSequentially('이슈 목록, 팀 문서')
      await expect(grounds).toHaveValue('이슈 목록, 팀 문서')
      await page.getByRole('textbox', { name: '1단계 되묻기', exact: true }).fill('초안 확인')
      await page.getByRole('textbox', { name: '1단계 검사', exact: true }).fill('0건이면 중단')
      await expect(page.getByText('입력·근거는 쉼표로 나눠 여러 개를 적습니다.', { exact: true })).toBeVisible()
      // 보이는 라벨을 누르면 그 칸으로 간다.
      await page.getByText('근거', { exact: true }).click()
      await expect(grounds).toBeFocused()

      const saved = waitForApi(page, 'POST', `/api/skills/${mine.id}/versions`)
      await page.getByRole('button', { name: '저장', exact: true }).click()
      expect((await saved).ok()).toBe(true)
      await expect(note(page, '새 버전으로 저장했습니다.')).toBeVisible()
      const v = await api.member.ok('GET', `/api/skills/${mine.id}`)
      expect(v.currentSteps).toEqual([{ title: '지난 주 완료 이슈 수집', inputs: ['대상 독자'], grounds: ['이슈 목록', '팀 문서'], ask: '초안 확인', check: '0건이면 중단' }])
      // 다시 그린 칸 — 목록은 쉼표로 이어 보인다
      await expect(grounds).toHaveValue('이슈 목록, 팀 문서')

      await page.getByRole('button', { name: '검사', exact: true }).click()
      await expect(page.getByText('검사 결과 — 문제 없음', { exact: true })).toBeVisible()
    } finally {
      await deleteSkill(api.member, mine.id)
    }
  })

  test('«시험 실행» 은 단계를 펼쳐 보여 주고 «저장되지 않음» — 새 판이 생기지 않는다, «닫기» 로 닫힌다', async ({ page, api, tag }) => {
    const mine = await makeSkill(api.member, {
      name: `시험 실행 ${tag}`,
      steps: [{ title: '모으기', grounds: ['issue'], check: '비지 않음' }, { title: '되묻기', ask: '어느 스프린트인가요?', check: '골랐음' }],
    })
    try {
      await openSkill(page, mine)
      const ran = waitForApi(page, 'POST', `/api/skills/${mine.id}/test`)
      await page.getByRole('button', { name: '시험 실행', exact: true }).click()
      expect((await ran).ok()).toBe(true)
      // 시험 실행 칸에는 이름이 없다 — «저장되지 않음» 꼬리표와 단계 목록을 함께 가진 가장 안쪽 칸으로 찾는다.
      const panel = page.locator('div')
        .filter({ has: page.getByText('저장되지 않음', { exact: true }) })
        .filter({ has: page.getByRole('list') })
        .last()
      await expect(panel).toContainText('모으기')
      await expect(panel).toContainText('되묻기')
      const before = await api.member.ok('GET', `/api/skills/${mine.id}`)
      expect(before.versions).toHaveLength(1)
      await panel.getByRole('button', { name: '닫기', exact: true }).click()
      await expect(page.getByText('저장되지 않음', { exact: true })).toHaveCount(0)
    } finally {
      await deleteSkill(api.member, mine.id)
    }
  })

  test('본문은 «고치기» 로 md 를 쓰고 «미리 보기» 로 그려 본다 — 저장하면 본문이 판에 실린다', async ({ page, api, tag }) => {
    const mine = await makeSkill(api.member, { name: `본문 스킬 ${tag}` })
    try {
      await openSkill(page, mine)
      await expect(page.getByText('본문이 없습니다.', { exact: true })).toBeVisible()
      await page.getByRole('button', { name: '고치기', exact: true }).click()
      const text = `# 절차\n\n1. 이번 주 이슈를 모은다 ${tag}`
      await page.getByRole('textbox', { name: '스킬 본문' }).fill(text)
      await expect(page.getByText(`${text.length.toLocaleString('ko-KR')}자`, { exact: true })).toBeVisible()
      await page.getByRole('button', { name: '미리 보기', exact: true }).click()
      await expect(page.getByRole('textbox', { name: '스킬 본문' })).toHaveCount(0)
      await expect(page.getByText(`이번 주 이슈를 모은다 ${tag}`, { exact: true })).toBeVisible()
      // 단계는 비었지만 본문이 있다 — 「아직 단계가 없습니다」 가 아니라 본문을 가리킨다.
      await expect(page.getByText('본문에 절차가 있습니다.', { exact: true })).toBeVisible()

      await page.getByRole('button', { name: '저장', exact: true }).click()
      await expect(note(page, '새 버전으로 저장했습니다.')).toBeVisible()
      expect((await api.member.ok('GET', `/api/skills/${mine.id}`)).currentBody).toBe(text)
    } finally {
      await deleteSkill(api.member, mine.id)
    }
  })
})

test.describe('스킬 — 권한 (팀원은 실행만)', () => {
  test('공통 스킬을 열면 편집 컨트롤이 그려지지 않고 «복제해서 내 것으로» 만 있다 — 복제하면 내 것에 생긴다', async ({ page, api }) => {
    const seed = await seedSkill(api.member)
    const cloneName = `${seed.name} (내 것)`
    for (const s of await ownedSkillsNamed(api.member, cloneName)) await deleteSkill(api.member, s.id)
    try {
      await openSkill(page, seed)
      await expect(page.getByRole('main').getByText('공통', { exact: true })).toBeVisible()
      for (const b of ['검사', '시험 실행', '저장', '단계 추가', '고치기', '공통으로 배포']) {
        await expect(page.getByRole('button', { name: b, exact: true })).toHaveCount(0)
      }
      await expect(page.getByRole('textbox', { name: '1단계 제목' })).toHaveCount(0)
      await expect(page.getByText('고치려면 복제해서 내 것으로 가져가세요.', { exact: true })).toBeVisible()

      const cloned = waitForApi(page, 'POST', `/api/skills/${seed.id}/clone`)
      await page.getByRole('button', { name: '복제해서 내 것으로', exact: true }).click()
      expect((await cloned).ok()).toBe(true)
      await expect(note(page, '내 것으로 복제했습니다.')).toBeVisible()
      await page.getByRole('textbox', { name: '스킬 찾기' }).fill(cloneName)
      await expect(navList(page).getByRole('button', { name: cloneName, exact: true })).toBeVisible()
    } finally {
      for (const s of await ownedSkillsNamed(api.member, cloneName)) await deleteSkill(api.member, s.id)
    }
  })

  test('서버도 막는다 — 팀원은 공통 스킬에 새 판을 올리지도, 배포하지도 못한다', async ({ api, tag }) => {
    const seed = await seedSkill(api.member)
    const version = await api.member.call('POST', `/api/skills/${seed.id}/versions`, { steps: [], body: `시험 ${tag}` })
    expect(version.status).toBe(403)
    expect(version.body.detail).toBe('소유자만 버전을 등록할 수 있습니다.')
    const mine = await makeSkill(api.member, { name: `배포 시도 ${tag}` })
    try {
      const publish = await api.member.call('POST', `/api/skills/${mine.id}/publish`, {})
      expect(publish.status).toBe(403)
      expect(publish.body.detail).toBe('관리자만 배포할 수 있습니다.')
    } finally {
      await deleteSkill(api.member, mine.id)
    }
  })

  test('관리자에게만 «공통으로 배포» 와 가져오기의 «공통으로 (전원에게 배포)» 가 보인다', async ({ page, pageAs, api, tag }) => {
    const adminSkill = await makeSkill(api.admin, { name: `관리자 스킬 ${tag}` })
    try {
      const admin = await pageAs('admin')
      await admin.goto(`/#/skills?skill=${adminSkill.id}`)
      await expect(admin.getByRole('heading', { level: 1, name: adminSkill.name, exact: true })).toBeVisible()
      await expect(admin.getByRole('button', { name: '공통으로 배포', exact: true })).toBeVisible()
      await admin.getByRole('navigation', { name: '스킬' }).getByRole('button', { name: '가져오기', exact: true }).click()
      const d = dialog(admin, '스킬 가져오기')
      await expect(d.getByRole('radio', { name: '내 것으로', exact: true })).toBeChecked()
      await expect(d.getByRole('radio', { name: '공통으로 (전원에게 배포)', exact: true })).toBeVisible()

      // 팀원에게는 고를 자리 자체가 없다.
      await gotoSurface(page, 'skills')
      await navList(page).getByRole('button', { name: '가져오기', exact: true }).click()
      const md = dialog(page, '스킬 가져오기')
      await expect(md.getByRole('checkbox', { name: '같은 이름이 있으면 새 버전으로 얹기', exact: true })).toBeVisible()
      await expect(md.getByRole('radio')).toHaveCount(0)
    } finally {
      await deleteSkill(api.admin, adminSkill.id)
    }
  })
})

test.describe('스킬 — 가져오기', () => {
  const pasted = (name: string, extra = '') => `---\nname: ${name}\ndescription: 이번 주 한 일을 이슈에서 모아 정리한다\n---\n\n# 절차\n1. 이슈를 모은다\n${extra}`

  test('붙여넣기 → «미리 보기» 가 무엇이 생기는지 먼저 말하고 → «가져오기» 하면 «가져오기: 붙여넣기» 출처로 내 것에 생긴다', async ({ page, api, tag }) => {
    const name = `붙여넣은 스킬 ${tag}`
    try {
      await gotoSurface(page, 'skills')
      await navList(page).getByRole('button', { name: '가져오기', exact: true }).click()
      const d = dialog(page, '스킬 가져오기')
      await expect(d).toContainText('SKILL.md 가 있는 폴더 하나가 스킬 하나입니다.')
      const preview = d.getByRole('button', { name: '미리 보기', exact: true })
      await expect(preview).toBeDisabled()
      await d.getByLabel('붙여넣기', { exact: true }).fill(pasted(name))
      const dry = waitForApi(page, 'POST', '/api/skills/import')
      await preview.click()
      expect((await dry).ok()).toBe(true)
      await expect(d.getByText('붙여넣기 — 새로 1개 · 새 버전 0개 · 건너뜀 0개', { exact: true })).toBeVisible()
      await expect(d.getByRole('row').filter({ hasText: name })).toContainText('새로')
      // 미리 보기는 아무것도 만들지 않는다.
      expect(await ownedSkillsNamed(api.member, name)).toHaveLength(0)

      await d.getByRole('button', { name: '가져오기', exact: true }).click()
      await expect(d.getByText('새로 1개 · 새 버전 0개를 가져왔습니다. 건너뛴 것 0개.', { exact: true })).toBeVisible()
      await d.getByRole('button', { name: '닫기', exact: true }).last().click()
      await expect(d).toHaveCount(0)
      await expect(page.getByRole('heading', { level: 1, name, exact: true })).toBeVisible()
      // 머리줄의 출처 꼬리표(목록의 출처 묶음 이름과 같은 글자다).
      await expect(page.getByRole('main').locator('header').getByText('가져오기: 붙여넣기', { exact: true })).toBeVisible()
      await expect(page.getByText('본문에 절차가 있습니다.', { exact: true })).toBeVisible()
    } finally {
      for (const s of await ownedSkillsNamed(api.member, name)) await deleteSkill(api.member, s.id)
    }
  })

  test('같은 이름이 있으면 «건너뜀» 이고 «가져오기» 가 잠긴다 — «같은 이름이 있으면 새 버전으로 얹기» 를 켜고 미리 보면 새 버전이 된다', async ({ page, api, tag }) => {
    const name = `다시 가져올 스킬 ${tag}`
    await api.member.ok('POST', '/api/skills/import', {
      files: [{ path: 'SKILL.md', content: pasted(name) }], source: '붙여넣기', scope: 'mine', onConflict: 'skip', dryRun: false,
    })
    try {
      await gotoSurface(page, 'skills')
      await navList(page).getByRole('button', { name: '가져오기', exact: true }).click()
      const d = dialog(page, '스킬 가져오기')
      // 내용이 달라야 새 판 거리가 된다 — 같은 내용이면 서버가 «내용이 같습니다.» 로 건너뛴다.
      await d.getByLabel('붙여넣기', { exact: true }).fill(pasted(name, `2. 고친 줄 ${tag}\n`))
      await d.getByRole('button', { name: '미리 보기', exact: true }).click()
      await expect(d.getByText('붙여넣기 — 새로 0개 · 새 버전 0개 · 건너뜀 1개', { exact: true })).toBeVisible()
      await expect(d.getByRole('row').filter({ hasText: name })).toContainText('건너뜀')
      await expect(d.getByRole('button', { name: '가져오기', exact: true })).toBeDisabled()

      // 고르는 화면으로 돌아가 옵션을 켠 뒤 다시 미리 본다(미리 보기 중에 켜는 길은 아래 「미리 보기 중에 …」 시험).
      await d.getByRole('button', { name: '다시 고르기', exact: true }).click()
      await d.getByRole('checkbox', { name: '같은 이름이 있으면 새 버전으로 얹기', exact: true }).check()
      await d.getByRole('button', { name: '미리 보기', exact: true }).click()
      await expect(d.getByText('붙여넣기 — 새로 0개 · 새 버전 1개 · 건너뜀 0개', { exact: true })).toBeVisible()
      await d.getByRole('button', { name: '가져오기', exact: true }).click()
      await expect(d.getByText('새로 0개 · 새 버전 1개를 가져왔습니다. 건너뛴 것 0개.', { exact: true })).toBeVisible()

      const [skill] = await ownedSkillsNamed(api.member, name)
      expect((await api.member.ok('GET', `/api/skills/${skill.id}`)).versions).toHaveLength(2)
    } finally {
      for (const s of await ownedSkillsNamed(api.member, name)) await deleteSkill(api.member, s.id)
    }
  })

  /*
   * 예전에는 옵션을 바꾼 뒤 다시 물을 때 `run` 이 **바꾸기 전 렌더의** `replace`·`scope` 를 쥐고 있어서 옛 옵션(«건너뜀»)으로
   * 물었다(2026-10-24 이 시험이 잡았다). 이제 옵션 칸이 바뀐 값을 그대로 넘긴다(`skill-import.tsx` Options onChange).
   */
  test('미리 보기 중에 «같은 이름이 있으면 새 버전으로 얹기» 를 켜면 바뀐 옵션으로 다시 물어 «새 버전 1개» 가 된다 — 끄면 다시 «건너뜀»', async ({ page, api, tag }) => {
    const name = `옵션 다시 묻기 ${tag}`
    await api.member.ok('POST', '/api/skills/import', {
      files: [{ path: 'SKILL.md', content: pasted(name) }], source: '붙여넣기', scope: 'mine', onConflict: 'skip', dryRun: false,
    })
    try {
      await gotoSurface(page, 'skills')
      await navList(page).getByRole('button', { name: '가져오기', exact: true }).click()
      const d = dialog(page, '스킬 가져오기')
      // 내용이 달라야 새 판 거리가 된다 — 같은 내용이면 서버가 «내용이 같습니다.» 로 건너뛴다.
      await d.getByLabel('붙여넣기', { exact: true }).fill(pasted(name, `2. 고친 줄 ${tag}\n`))
      await d.getByRole('button', { name: '미리 보기', exact: true }).click()
      await expect(d.getByText('붙여넣기 — 새로 0개 · 새 버전 0개 · 건너뜀 1개', { exact: true })).toBeVisible()

      const again = page.waitForRequest((r) => r.method() === 'POST' && new URL(r.url()).pathname === '/api/skills/import')
      await d.getByRole('checkbox', { name: '같은 이름이 있으면 새 버전으로 얹기', exact: true }).check()
      expect((await again).postDataJSON().onConflict).toBe('replace')
      await expect(d.getByText('붙여넣기 — 새로 0개 · 새 버전 1개 · 건너뜀 0개', { exact: true })).toBeVisible()
      await expect(d.getByRole('button', { name: '가져오기', exact: true })).toBeEnabled()

      const back = page.waitForRequest((r) => r.method() === 'POST' && new URL(r.url()).pathname === '/api/skills/import')
      await d.getByRole('checkbox', { name: '같은 이름이 있으면 새 버전으로 얹기', exact: true }).uncheck()
      expect((await back).postDataJSON().onConflict).toBe('skip')
      await expect(d.getByText('붙여넣기 — 새로 0개 · 새 버전 0개 · 건너뜀 1개', { exact: true })).toBeVisible()
      await expect(d.getByRole('button', { name: '가져오기', exact: true })).toBeDisabled()
    } finally {
      for (const s of await ownedSkillsNamed(api.member, name)) await deleteSkill(api.member, s.id)
    }
  })

  test('«폴더 고르기» — 팩 폴더째 고르면 스킬 폴더마다 하나씩, 딸린 파일과 함께 들어온다', async ({ page, api, tag }, testInfo) => {
    const name = `폴더 스킬 ${tag}`
    const root = testInfo.outputPath(`g3-pack-${tag}`)
    const skillDir = join(root, 'weekly')
    mkdirSync(skillDir, { recursive: true })
    writeFileSync(join(skillDir, 'SKILL.md'), `---\nname: ${name}\ndescription: 폴더째 가져오기 시험\n---\n\n# 절차\n1. ref.md 를 읽는다\n`)
    writeFileSync(join(skillDir, 'ref.md'), `참고 자료 ${tag}\n`)
    try {
      await gotoSurface(page, 'skills')
      await navList(page).getByRole('button', { name: '가져오기', exact: true }).click()
      const d = dialog(page, '스킬 가져오기')
      const chooser = page.waitForEvent('filechooser')
      await d.getByRole('button', { name: '폴더 고르기', exact: true }).click()
      await (await chooser).setFiles(root)
      await expect(d.getByText(`g3-pack-${tag} — 새로 1개 · 새 버전 0개 · 건너뜀 0개`, { exact: true })).toBeVisible()
      const row = d.getByRole('row').filter({ hasText: name })
      await expect(row).toContainText('새로')
      await expect(row).toContainText('2')
      await d.getByRole('button', { name: '가져오기', exact: true }).click()
      await expect(d.getByText('새로 1개 · 새 버전 0개를 가져왔습니다. 건너뛴 것 0개.', { exact: true })).toBeVisible()
      await d.getByRole('button', { name: '닫기', exact: true }).last().click()

      await expect(page.getByRole('heading', { level: 1, name, exact: true })).toBeVisible()
      await expect(page.getByRole('heading', { level: 2, name: '파일', exact: true })).toBeVisible()
      const file = page.getByRole('button', { name: /ref\.md/ })
      await file.click()
      await expect(file).toHaveAttribute('aria-expanded', 'true')
      await expect(page.getByText(`참고 자료 ${tag}`)).toBeVisible()
    } finally {
      for (const s of await ownedSkillsNamed(api.member, name)) await deleteSkill(api.member, s.id)
    }
  })

  test('«.md 파일 고르기» — 한 장짜리 스킬 파일을 골라 미리 본다', async ({ page, api, tag }, testInfo) => {
    const name = `한 장 스킬 ${tag}`
    const file = testInfo.outputPath(`weekly-${tag}.md`)
    mkdirSync(testInfo.outputPath(), { recursive: true })
    writeFileSync(file, pasted(name))
    try {
      await gotoSurface(page, 'skills')
      await navList(page).getByRole('button', { name: '가져오기', exact: true }).click()
      const d = dialog(page, '스킬 가져오기')
      const chooser = page.waitForEvent('filechooser')
      await d.getByRole('button', { name: '.md 파일 고르기', exact: true }).click()
      await (await chooser).setFiles(file)
      await expect(d.getByText(`weekly-${tag}.md — 새로 1개 · 새 버전 0개 · 건너뜀 0개`, { exact: true })).toBeVisible()
      await expect(d.getByRole('row').filter({ hasText: name })).toContainText('새로')
      // 고르기 화면으로 돌아가면 아무것도 들어가지 않았다.
      await d.getByRole('button', { name: '다시 고르기', exact: true }).click()
      await expect(d.getByRole('button', { name: '폴더 고르기', exact: true })).toBeVisible()
      expect(await ownedSkillsNamed(api.member, name)).toHaveLength(0)
    } finally {
      for (const s of await ownedSkillsNamed(api.member, name)) await deleteSkill(api.member, s.id)
    }
  })
})
