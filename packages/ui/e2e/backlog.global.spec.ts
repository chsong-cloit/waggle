import type { Locator, Page } from '@playwright/test'
import { test, expect, dialog, expectSurface, gotoSurface, waitForApi } from './fixtures.ts'
import { cleanupSprints, createSprint, dropSprint, getIssue, sprintsOf, type SprintRow } from './helpers/g2.ts'

/**
 * `backlog` — 스프린트 **시작**과, 백로그에서 여는 **종료** 진입점. 기획서 없음 → `docs-v2/02-ux/SURFACES.md` §3.17 ·
 * 화면 `src/screens/backlog.tsx` · 종료 창은 `src/screens/board.tsx`(`#/board?close=1`).
 *
 * **전역 시험인 이유** — 시작하면 그 스프린트가 프로젝트의 «진행 중»이 된다(하나뿐). 판·홈·다른 계획 스프린트의
 * «시작» 단추가 모두 그걸 본다. 시험 안에서 시작하고, 같은 시험 안에서 닫고, 끝나면 지운다.
 *
 * ── 출처 → 시험 ─────────────────────────────────────────────────────────
 *  §3.17 스프린트 시작 · 단일 활성                           → 「시작하면 «진행 중»이 되고 다른 계획 스프린트는 시작이 잠긴다」
 *  §3.17 종료는 판이 한다 — 목록은 진입점만                 → 「«스프린트 종료»는 판의 종료 창을 곧바로 열고, 닫으면 백로그로 돌아온다」
 *  SURFACES §2 보드의 «백로그» · 백로그의 «보드로»           → 「«보드로»는 판으로」
 */

test.use({ role: 'lead' })

const PREFIX = 'G2 백로그 시작 '

function group(page: Page, name: string): Locator {
  return page.locator('section').filter({
    has: page.getByRole('button', { name, exact: true, expanded: true })
      .or(page.getByRole('button', { name, exact: true, expanded: false })),
  })
}

/** 이 파일과 board.global.spec.ts 가 **끊긴 실행에서** 남긴 것만 치운다(만든 지 5분 넘은 것 — `cleanupSprints` 주석). */
async function tidy(api: any) {
  await cleanupSprints(api.lead, PREFIX)
  await cleanupSprints(api.lead, 'G2 보드 ')
}

/** 이 시험이 만든 스프린트 — 끝나면 id 로 지운다(같은 시험을 도는 다른 프로세스의 것을 건드리지 않게). */
let made: SprintRow[] = []
async function sprint(api: any, name: string) {
  const s = await createSprint(api.lead, { name })
  made.push(s)
  return s
}

test.afterEach(async ({ api }) => {
  for (const s of made) await dropSprint(api.lead, s.id)
  made = []
})

test('«시작»하면 «진행 중»이 되고 «보드로»·«스프린트 종료»가 서며, 다른 계획 스프린트는 시작이 잠긴다 — 종료 창을 거쳐 닫으면 백로그로 돌아온다 (§3.17)', async ({ page, api, tag }) => {
  await tidy(api)
  const active = (await sprintsOf(api.lead)).find((s) => s.state === 'active')
  expect(active, `이미 진행 중인 스프린트 «${active?.name}» 가 있습니다 — 시작을 시험할 수 없습니다(만든 시험이 정리하지 않았습니다).`).toBeUndefined()

  // 이름 끝이 받침 있는 글자 — 시작 안내는 «을»(조사는 `josa()` 가 이름을 따른다).
  const a = await sprint(api, `${PREFIX}${tag} 1반`)
  const b = await sprint(api, `${PREFIX}${tag} 2반`)
  const it = await api.lead.createIssue({ type: 'task', title: `시작할 일 ${tag}`, sprintId: a.id })
  await gotoSurface(page, 'backlog')

  const ga = group(page, a.name)
  const gb = group(page, b.name)
  await expect(gb.getByText('담긴 이슈가 없습니다')).toBeVisible()
  const started = waitForApi(page, 'POST', `/api/sprints/${a.id}/start`)
  await ga.getByRole('button', { name: '시작', exact: true }).click()
  expect((await started).ok()).toBe(true)
  await expect(page.locator('p[aria-live="polite"]')).toContainText(`«${a.name}»을 시작했습니다.`)

  await expect(ga).toContainText('진행 중')
  await expect(ga.getByRole('link', { name: '보드로', exact: true })).toHaveAttribute('href', '#/board')
  await expect(ga.getByRole('link', { name: '스프린트 종료' })).toHaveAttribute('href', '#/board?close=1')
  await expect(ga.getByRole('button', { name: '시작', exact: true })).toHaveCount(0)
  await expect(gb.getByText('진행 중인 스프린트를 먼저 종료하세요')).toBeVisible()
  await expect(gb.getByRole('button', { name: '시작', exact: true })).toBeDisabled()
  // 진행 중인 것이 맨 위다
  expect((await ga.boundingBox())!.y).toBeLessThan((await gb.boundingBox())!.y)

  // 종료는 판이 한다 — 목록의 «스프린트 종료»는 판의 종료 창을 곧바로 연다
  await ga.getByRole('link', { name: '스프린트 종료' }).click()
  const dlg = dialog(page, `${a.name} 종료`)
  await expect(dlg).toBeVisible()
  // 주소의 표식은 한 번 쓰고 지운다 — 새로 고칠 때마다 창이 다시 뜨지 않게
  await expect(page).toHaveURL(/#\/board$/)
  await expect(dlg.getByRole('combobox', { name: `${it.key} 보낼 곳` })).toBeVisible()
  await dlg.getByRole('button', { name: '전부 백로그로' }).click()
  const closed = waitForApi(page, 'POST', `/api/sprints/${a.id}/close`)
  await dlg.getByRole('button', { name: '종료', exact: true }).click()
  expect((await closed).ok()).toBe(true)

  await expectSurface(page, 'backlog')
  await expect(group(page, a.name)).toHaveCount(0)
  await expect(group(page, '백로그').getByRole('checkbox', { name: `${it.key} 고르기` })).toBeVisible()
  expect((await getIssue(api.lead, it.key)).sprintId).toBeNull()
  await expect(group(page, b.name).getByRole('button', { name: '시작', exact: true })).toBeDisabled() // 비어 있어서
  await expect(group(page, b.name).getByText('담긴 이슈가 없습니다')).toBeVisible()
})

test('진행 중 스프린트의 «보드로»는 판으로 간다 (SURFACES §2)', async ({ page, api, tag }) => {
  await tidy(api)
  const active = (await sprintsOf(api.lead)).find((s) => s.state === 'active')
  expect(active, `이미 진행 중인 스프린트 «${active?.name}» 가 있습니다.`).toBeUndefined()
  const a = await sprint(api, `${PREFIX}${tag} 보드로`)
  await api.lead.createIssue({ type: 'task', title: `보드로 갈 일 ${tag}`, sprintId: a.id })
  await api.lead.ok('POST', `/api/sprints/${a.id}/start`)

  await gotoSurface(page, 'backlog')
  await group(page, a.name).getByRole('link', { name: '보드로', exact: true }).click()
  await expectSurface(page, 'board')
  await expect(page.getByText(`· ${a.name}`)).toBeVisible()
})
