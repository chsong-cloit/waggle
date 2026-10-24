import type { Page } from '@playwright/test'
import { gotoSurface, waitForApi, type WaggleApi } from './fixtures.ts'
import { testGlobal as test, expect, apiSettled, auditRowWith, openAudit, restoreStatuses, trackApi } from './helpers/g3.ts'

/**
 * `project-settings` — **실제로 저장하는** 시험(하나씩 돈다 · 다른 실행과도 잠금으로 겹치지 않는다).
 * 시험마다 시작할 때 지금 값을 API 로 받아 두고, 끝나면(실패해도) 그 값으로 되돌린다.
 * 저장하지 않는 시험(보이기 · 입력 검증 · 권한 · [결함])은 `project-settings.spec.ts`.
 *
 * 출처 → 시험
 *  - 기획서 `docs-v2/06-screens/project-settings.md`
 *      §1 · §3.15 핵심 수용 규칙 «저장은 그 설정이 바꾸는 화면의 변화로 끝난다» — 아래 시험마다 «바뀐 화면» 을 같이 본다
 *      §4 일반 #1 #3 #4 · §7 저장 성공                         → 「일반」
 *      §9-2 «상태를 추가하면 보드의 열이 즉시 늘어난다» · §7 «저장했습니다. 보드에서 확인» · §4 #15 → 「상태」 1
 *      §9-3 «상태 이름을 바꾸면 보드 · 이슈 한 장이 함께 바뀐다»   → 「상태」 1
 *      §9-4 «이슈가 남은 상태 삭제 → 이동 대상을 먼저» (저장까지) → 「상태」 1
 *      §9-5 «완료 범주 0 이면 저장 거부» (서버 쪽)               → 「상태」 2
 *  - SURFACES §3.15 탭 — 워크플로 · 이슈 타입 · 필드 · 화면 배치 · 보드 · 권한 · 알림 · 자동화 · 컴포넌트 · MCP 의 저장과 그 결과
 *  - `trace.md` §7 — 그 저장이 남긴 감사 이름표(«프로젝트 설정 바꿈» · «상태 저장» · «워크플로 저장» · «권한 스킴 저장» ·
 *    «알림 스킴 저장» · «자동화 규칙 만듦/고침/지움» · «MCP 서버 등록/고침/지움» · «프로젝트 만듦»)
 *  - AGENTS.md 「MCP」 — 화면 등록 주소가 루프백이면 거절 · 헤더는 이름만 보인다
 *
 * 되돌리기 — 일반(이름·설명) · 상태 집합 · 전이 · 타입 이름/켜짐 · 화면 배치 · 보드 설정 · 권한 스킴 · 알림 스킴은 시작 때 값으로
 * 다시 쓴다. 필드 · 규칙 · 컴포넌트 · MCP 서버는 시험이 만든 것을 지운다. 시험용 이슈는 지운다.
 *
 * 되돌릴 수 없어 남는 것(보고함)
 *  - 「새 프로젝트」 — 프로젝트는 지울 길이 없다. 화면은 가장 먼저 만든 프로젝트만 보므로(`current-project.ts`) 다른 시험에 보이지 않는다.
 *  - 「이슈 타입」 — 타입은 지울 길이 없어 «타입 추가» 로 만들지 않는다. 대신 시험용 타입 하나(`g3no`)를 꺼 둔 채 두고
 *    켜기 · 끄기 · 이름 바꾸기만 그 타입에 한다(없으면 처음 한 번 만든다).
 *
 * 자동화하지 못한 것
 *  - §9-2 · §9-3 의 «보드 화면» — 보드는 **진행 중인 스프린트가 있어야** 열을 그린다(«진행 중인 스프린트가 없습니다.»).
 *    스프린트는 보드·백로그 시험이 보는 공유 상태라 여기서 열지 않는다. 보드가 받는 열(`GET /api/board`)로 보고,
 *    «보드에서 확인» 이 보드로 데려가는 것까지만 화면에서 본다. 이슈 한 장의 상태 이름은 화면에서 본다.
 *  - 전이 «추가» 의 저장 — 상태 셋 사이 여섯 쌍이 이미 다 있어 새 쌍을 만들 수 없다(같은 쌍은 서버가 조용히 하나로 합친다 — 보고함).
 *    이름 바꾸기 저장으로 «저장 → 영향 → 저장» 길을 본다.
 *  - 화면 배치 · 보드 «카드 표시 필드» 가 이슈 한 장 · 보드 카드에 실제로 반영되는지 — 그 표면 시험의 몫. 여기서는 저장된 값까지.
 */

test.describe.configure({ timeout: 120_000 })
test.use({ role: 'lead' })

const tab = (page: Page, label: string) => page.getByRole('tablist', { name: '설정 탭' }).getByRole('tab', { name: label, exact: true })
/** 탭을 열고 그 탭이 받기를 마칠 때까지 기다린다 — 늦게 온 응답이 고친 값을 덮지 않게(`trackApi`). */
async function openTab(page: Page, label: string) {
  trackApi(page)
  await gotoSurface(page, 'project-settings')
  await tab(page, label).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(label)
  await apiSettled(page)
}
/** 상태 탭의 저장 성공 줄 — «저장했습니다.» 와 «보드에서 확인» 링크가 한 줄이다(§7 «저장했습니다. 보드에서 확인»). */
const statusSaved = (page: Page) => page.getByText(/^저장했습니다\.\s*보드에서 확인$/)
const saveButton = (page: Page) => page.getByRole('button', { name: '저장', exact: true })

/** 보드가 받는 열 이름(진행 중 스프린트가 없어도 열은 온다). */
async function boardColumns(lead: WaggleApi, projectId: string): Promise<string[]> {
  const board = await lead.ok<{ columns: Array<{ name: string }> }>('GET', `/api/board?projectId=${projectId}`)
  return board.columns.map((c) => c.name)
}

/** 시험용 이슈 타입 하나 — 지울 수 없어서 하나만 두고 계속 쓴다(꺼 둔 채). */
async function testType(lead: WaggleApi): Promise<{ id: string; key: string; name: string }> {
  const pid = lead.session!.projectId
  const types = await lead.ok<Array<{ id: string; key: string; name: string; active: boolean }>>('GET', `/api/projects/${pid}/issue-types`)
  let t = types.find((x) => x.key === 'g3no')
  if (!t) t = await lead.ok('POST', `/api/projects/${pid}/issue-types`, { key: 'g3no', name: 'G3 시험 타입', level: 'standard' })
  await lead.ok('PATCH', `/api/projects/${pid}/issue-types/${t!.id}`, { name: 'G3 시험 타입', active: false })
  return { id: t!.id, key: t!.key, name: 'G3 시험 타입' }
}

test.describe('프로젝트 설정 저장 — 일반 · 상태 · 워크플로', () => {
  test('일반 — 이름 · 설명을 고쳐 «저장» 하면 «저장했습니다.» 이고 서버에 남는다 (§4 #1 #3 #4)', async ({ page, api, me, tag }) => {
    const before = await api.lead.project()
    try {
      await openTab(page, '일반')
      await page.getByLabel('이름', { exact: true }).fill(`${before.name} ${tag}`)
      await page.getByLabel('설명', { exact: true }).fill(`G3 설명 ${tag}`)
      const saved = waitForApi(page, 'PATCH', `/api/projects/${me!.projectId}`)
      await saveButton(page).click()
      expect((await saved).ok()).toBe(true)
      await expect(page.getByText('저장했습니다.', { exact: true })).toBeVisible()
      const after = await api.lead.project()
      expect(after.name).toBe(`${before.name} ${tag}`)
      expect(after.description).toBe(`G3 설명 ${tag}`)

      await openAudit(page)
      await expect(auditRowWith(page, 'project', me!.projectId, '프로젝트 설정 바꿈')).not.toHaveCount(0)
    } finally {
      const now = await api.lead.project()
      await api.lead.ok('PATCH', `/api/projects/${me!.projectId}`, { name: before.name, description: before.description, version: now.version })
    }
  })

  test('상태 — 더하면 보드 열이 늘고(§9-2 · 보드 API), 이름을 바꾸면 보드와 이슈 한 장이 함께 바뀌고(§9-3), 이슈가 남은 채 지우면 옮길 곳을 골라 저장한다(§9-4)', async ({ page, api, me, tag }) => {
    const original = await api.lead.statuses()
    let issueId: string | null = null
    try {
      // ① 더하기 → 저장 → «보드에서 확인»
      await openTab(page, '상태')
      await page.getByRole('button', { name: '상태 추가', exact: true }).click()
      const n = original.length + 1
      const name = `G3 상태 ${tag}`
      await page.getByRole('textbox', { name: `상태 ${n} 이름` }).fill(name)
      await page.getByRole('combobox', { name: `상태 ${n} 범주` }).selectOption('doing')
      await expect(page.locator('[aria-live="polite"]').filter({ hasText: '저장하면 보드의 열이' }))
        .toHaveText(`저장하면 보드의 열이 ${original.length} → ${n}개가 됩니다.`)
      const saved = waitForApi(page, 'PUT', `/api/projects/${me!.projectId}/statuses`)
      await saveButton(page).click()
      expect((await saved).ok()).toBe(true)
      await expect(statusSaved(page)).toBeVisible()
      await page.getByRole('link', { name: '보드에서 확인', exact: true }).click()
      await expect(page).toHaveURL(/#\/board/)
      // 보드 화면은 진행 중인 스프린트가 있어야 열을 그린다 — 스프린트는 다른 시험이 보는 공유 상태라 열지 않고,
      // 보드가 받는 열 목록(`GET /api/board`)으로 본다. 보고함.
      expect(await boardColumns(api.lead, me!.projectId)).toContain(name)

      // ② 이름 바꾸기 → 보드 · 이슈 한 장
      const added = (await api.lead.statuses()).find((s: { name: string }) => s.name === name)!
      const issue = await api.lead.createIssue({ type: 'task', title: `G3 상태 이슈 ${tag}`, statusId: added.id })
      issueId = issue.id
      const renamed = `G3 바뀐 상태 ${tag}`
      await openTab(page, '상태')
      await page.getByRole('textbox', { name: `상태 ${n} 이름` }).fill(renamed)
      await saveButton(page).click()
      await expect(statusSaved(page)).toBeVisible()
      const cols = await boardColumns(api.lead, me!.projectId)
      expect(cols).toContain(renamed)
      expect(cols).not.toContain(name)
      await gotoSurface(page, 'issue', { key: issue.key })
      await expect(page.getByRole('combobox', { name: '상태', exact: true }).locator('option:checked')).toHaveText(renamed)

      // ③ 이슈가 남은 상태를 지운다 — 옮길 곳을 골라야 저장된다.
      await openTab(page, '상태')
      await page.getByRole('button', { name: `${renamed} 삭제`, exact: true }).click()
      await expect(saveButton(page)).toBeDisabled()
      await page.getByRole('combobox', { name: /어디로 옮길지 먼저 고르세요/ }).selectOption({ label: original[0].name })
      await saveButton(page).click()
      await expect(statusSaved(page)).toBeVisible()
      expect((await api.lead.ok<{ statusId: string }>('GET', `/api/issues/${issue.id}`)).statusId).toBe(original[0].id)
      expect((await api.lead.statuses()).map((s: { id: string }) => s.id)).toEqual(original.map((s: { id: string }) => s.id))

      await openAudit(page)
      await expect(auditRowWith(page, 'project', me!.projectId, '상태 저장')).not.toHaveCount(0)
    } finally {
      if (issueId) await api.lead.call('DELETE', `/api/issues/${issueId}`)
      await restoreStatuses(api.lead, original)
    }
  })

  test('상태 — 완료 범주가 하나도 없는 저장은 서버도 거절한다 (§9-5 · 서버 쪽)', async ({ api, me }) => {
    const statuses = await api.lead.statuses()
    const project = await api.lead.project()
    const r = await api.lead.call('PUT', `/api/projects/${me!.projectId}/statuses`, {
      statuses: statuses.map((s: { id: string; name: string; order: number }) => ({ ...s, category: 'todo' })),
      version: project.version,
    })
    expect(r.status).toBe(422)
    expect(r.body.detail).toBe('완료 범주인 상태가 최소 하나 있어야 합니다.')
    expect(await api.lead.statuses()).toEqual(statuses)
  })

  test('워크플로 — 전이 이름을 고쳐 «저장» 하면 먼저 영향을 보여 주고, 다시 «저장» 하면 남는다', async ({ page, api, me, tag }) => {
    const before = await api.lead.ok('GET', `/api/projects/${me!.projectId}/workflow`)
    try {
      await openTab(page, '워크플로')
      const first = page.getByRole('textbox', { name: '전이 1 이름' })
      const renamed = `${before.transitions[0].name} ${tag}`
      await first.fill(renamed)
      await saveButton(page).first().click()
      const impact = page.getByRole('dialog', { name: '저장 전 영향' })
      await expect(impact.getByRole('heading', { name: '저장하면 이렇게 됩니다' })).toBeVisible()
      const saved = waitForApi(page, 'PUT', `/api/projects/${me!.projectId}/workflow`)
      await impact.getByRole('button', { name: '저장', exact: true }).click()
      expect((await saved).ok()).toBe(true)
      await expect(impact).toHaveCount(0)
      await openTab(page, '워크플로')
      await expect(page.getByText(`전이 ${before.transitions.length}개`, { exact: true })).toBeVisible()
      const names = (await api.lead.ok('GET', `/api/projects/${me!.projectId}/workflow`)).transitions.map((t: { name: string }) => t.name)
      expect(names).toContain(renamed)

      await openAudit(page)
      await expect(auditRowWith(page, 'project', me!.projectId, '워크플로 저장')).not.toHaveCount(0)
    } finally {
      await api.lead.ok('PUT', `/api/projects/${me!.projectId}/workflow`, {
        transitions: before.transitions.map(({ id: _id, ...t }: { id: string }) => t),
      })
    }
  })
})

test.describe('프로젝트 설정 저장 — 타입 · 필드 · 화면 배치 · 보드', () => {
  test('이슈 타입 — «켜기 / 끄기» 와 이름 고치기가 바로 저장된다 (시험용 타입 한 개에만)', async ({ page, api, me, tag }) => {
    const t = await testType(api.lead)
    const pid = me!.projectId
    try {
      await openTab(page, '이슈 타입')
      // 켜기·끄기의 이름에는 그 타입의 (저장된) 이름이 붙는다(§8).
      const on = waitForApi(page, 'PATCH', `/api/projects/${pid}/issue-types/${t.id}`)
      await page.getByRole('button', { name: `${t.name} 켜기`, exact: true }).click()
      expect((await on).ok()).toBe(true)
      await expect(page.getByRole('button', { name: `${t.name} 끄기`, exact: true })).toBeVisible()

      const nameBox = page.getByRole('textbox', { name: `${t.key} 이름`, exact: true })
      await nameBox.fill(`G3 시험 타입 ${tag}`)
      const renamed = waitForApi(page, 'PATCH', `/api/projects/${pid}/issue-types/${t.id}`)
      await nameBox.blur()
      expect((await renamed).ok()).toBe(true)
      const types = await api.lead.ok<Array<{ id: string; name: string; active: boolean }>>('GET', `/api/projects/${pid}/issue-types`)
      expect(types.find((x) => x.id === t.id)).toMatchObject({ name: `G3 시험 타입 ${tag}`, active: true })

      await page.getByRole('button', { name: `G3 시험 타입 ${tag} 끄기`, exact: true }).click()
      await expect(page.getByRole('button', { name: `G3 시험 타입 ${tag} 켜기`, exact: true })).toBeVisible()
    } finally {
      await api.lead.ok('PATCH', `/api/projects/${pid}/issue-types/${t.id}`, { name: t.name, active: false })
    }
  })

  test('필드 — 선택형 필드를 만들면 표에 서고, «필수» 를 켜면 화면 배치에도 «필수» 로 뜨고, «삭제» 하면 사라진다', async ({ page, api, me, tag }) => {
    const pid = me!.projectId
    const name = `G3 필드 ${tag}`
    const types = await api.lead.ok<Array<{ key: string; name: string }>>('GET', `/api/projects/${pid}/issue-types`)
    const target = types[0]
    try {
      await openTab(page, '필드')
      await page.getByRole('button', { name: '필드 추가', exact: true }).click()
      await page.getByLabel('이름', { exact: true }).fill(name)
      await page.getByRole('combobox', { name: '타입', exact: true }).selectOption({ label: '선택' })
      await page.getByLabel('선택지 (쉼표로 구분)').fill('낮음, 보통, 높음')
      await page.getByRole('checkbox', { name: target.name, exact: true }).check()
      const made = waitForApi(page, 'POST', `/api/projects/${pid}/custom-fields`)
      await page.getByRole('button', { name: '만들기', exact: true }).click()
      expect((await made).ok()).toBe(true)
      await apiSettled(page)

      // 줄의 칸·버튼 이름에는 그 필드의 이름이 붙는다(§8) — «<이름> 이름» · «<이름> 필수» · «<이름> 삭제».
      await expect(page.getByRole('textbox', { name: `${name} 이름`, exact: true })).toHaveValue(name)
      const required = page.getByRole('checkbox', { name: `${name} 필수`, exact: true })
      const row = page.getByRole('row').filter({ has: required })
      await expect(row.getByRole('cell', { name: '선택', exact: true })).toBeVisible()
      await expect(row.getByRole('cell', { name: target.name, exact: true })).toBeVisible()
      // 체크는 서버에 쓴 뒤 다시 읽어서야 바뀐다(낙관적 갱신 없음) — check() 가 아니라 눌러 놓고 기다린다.
      await required.click()
      await expect(required).toBeChecked()
      const saved = (await api.lead.ok<Array<{ name: string; required: boolean; options: string[] }>>('GET', `/api/projects/${pid}/custom-fields`)).find((f) => f.name === name)
      expect(saved).toMatchObject({ required: true, options: ['낮음', '보통', '높음'] })

      await tab(page, '화면 배치').click()
      await apiSettled(page)
      await page.getByRole('group', { name: '이슈 타입' }).getByRole('button', { name: target.name, exact: true }).click()
      await expect(page.getByRole('listitem').filter({ hasText: name })).toContainText('필수')

      await tab(page, '필드').click()
      await page.getByRole('button', { name: `${name} 삭제`, exact: true }).click()
      await expect(page.getByRole('checkbox', { name: `${name} 필수`, exact: true })).toHaveCount(0)
    } finally {
      const left = await api.lead.ok<Array<{ id: string; name: string }>>('GET', `/api/projects/${pid}/custom-fields`)
      for (const f of left.filter((x) => x.name === name)) await api.lead.call('DELETE', `/api/projects/${pid}/custom-fields/${f.id}`)
    }
  })

  test('화면 배치 — 칸을 숨기고 순서를 바꿔 «저장» 하면 «저장했습니다.» 이고 그 배치가 남는다', async ({ page, api, me }) => {
    const pid = me!.projectId
    const types = await api.lead.ok<Array<{ key: string; name: string }>>('GET', `/api/projects/${pid}/issue-types`)
    const target = types[0]
    const before = await api.lead.ok<{ layout: Array<{ key: string; hidden?: boolean }> }>('GET', `/api/projects/${pid}/screens/${target.key}`)
    try {
      await openTab(page, '화면 배치')
      await page.getByRole('group', { name: '이슈 타입' }).getByRole('button', { name: target.name, exact: true }).click()
      await apiSettled(page)
      await page.getByRole('checkbox', { name: '크기 숨김', exact: true }).check()
      await page.getByRole('button', { name: '라벨 위로', exact: true }).click()
      const saved = waitForApi(page, 'PUT', `/api/projects/${pid}/screens/${target.key}`)
      await saveButton(page).click()
      expect((await saved).ok()).toBe(true)
      await expect(page.getByText('저장했습니다.', { exact: true })).toBeVisible()
      const after = await api.lead.ok<{ layout: Array<{ key: string; hidden?: boolean }> }>('GET', `/api/projects/${pid}/screens/${target.key}`)
      const keys = after.layout.map((r) => r.key)
      expect(after.layout.find((r) => r.key === 'size')?.hidden).toBe(true)
      expect(keys.indexOf('labels')).toBeLessThan(keys.indexOf('size'))
    } finally {
      await api.lead.ok('PUT', `/api/projects/${pid}/screens/${target.key}`, { layout: before.layout ?? [] })
    }
  })

  test('보드 — 묶는 기준을 바꾸면 바로 저장되고, 상태에 상한을 걸면 보드가 받는 그 열에 상한이 실린다', async ({ page, api, me }) => {
    const pid = me!.projectId
    const before = await api.lead.ok('GET', `/api/projects/${pid}/board-config`)
    const statuses = await api.lead.statuses()
    try {
      await openTab(page, '보드')
      const lanes = page.getByRole('group', { name: '카드를 묶는 기준' })
      const pick = before.swimlaneBy === 'none' ? '담당' : '없음'
      const saved = waitForApi(page, 'PUT', `/api/projects/${pid}/board-config`)
      await lanes.getByRole('button', { name: pick, exact: true }).click()
      expect((await saved).ok()).toBe(true)
      await expect(lanes.getByRole('button', { name: pick, exact: true })).toHaveAttribute('aria-pressed', 'true')
      expect((await api.lead.ok('GET', `/api/projects/${pid}/board-config`)).swimlaneBy).toBe(pick === '없음' ? 'none' : 'assignee')

      const wip = page.getByRole('spinbutton', { name: `${statuses[0].name} WIP 상한` })
      await wip.fill('99')
      const limited = waitForApi(page, 'PUT', `/api/projects/${pid}/board-config`)
      await wip.blur()
      expect((await limited).ok()).toBe(true)
      expect((await api.lead.ok('GET', `/api/projects/${pid}/board-config`)).wipLimits[statuses[0].id]).toBe(99)

      // 보드 화면은 진행 중 스프린트가 있어야 열 머리를 그린다 — 보드가 받는 열의 상한으로 본다(위 상태 시험과 같은 이유).
      const board = await api.lead.ok<{ columns: Array<{ id: string; limit: number | null }> }>('GET', `/api/board?projectId=${pid}`)
      expect(board.columns.find((c) => c.id === statuses[0].id)?.limit).toBe(99)
    } finally {
      const now = await api.lead.ok('GET', `/api/projects/${pid}/board-config`)
      await api.lead.ok('PUT', `/api/projects/${pid}/board-config`, {
        swimlaneBy: before.swimlaneBy, wipLimits: before.wipLimits, quickFilters: before.quickFilters, cardFields: before.cardFields, version: now.version,
      })
    }
  })
})

test.describe('프로젝트 설정 저장 — 권한 · 알림 · 자동화 · 컴포넌트 · MCP · 새 프로젝트', () => {
  test('권한 — «팀원 — 코멘트» 를 끄면 팀원의 권한에서 빠지고, 다시 켜면 돌아온다', async ({ page, api, me }) => {
    const pid = me!.projectId
    const { grants } = await api.lead.ok('GET', `/api/projects/${pid}/permission-scheme`)
    const box = page.getByRole('checkbox', { name: '팀원 — 코멘트', exact: true })
    try {
      await openTab(page, '권한')
      await expect(box).toBeChecked()
      const off = waitForApi(page, 'POST', `/api/projects/${pid}/permission-scheme`)
      await box.uncheck()
      expect((await off).ok()).toBe(true)
      expect((await api.member.me()).permissions).not.toContain('comment_create')
      const on = waitForApi(page, 'POST', `/api/projects/${pid}/permission-scheme`)
      await box.check()
      expect((await on).ok()).toBe(true)
      expect((await api.member.me()).permissions).toContain('comment_create')

      await openAudit(page)
      await expect(auditRowWith(page, 'project', pid, '권한 스킴 저장')).not.toHaveCount(0)
    } finally {
      await api.lead.ok('POST', `/api/projects/${pid}/permission-scheme`, { rules: { comment_create: grants.comment_create } })
    }
  })

  test('알림 — 칸을 켜면 그 이벤트의 수신자에 바로 들어가고, 끄면 빠진다', async ({ page, api, me }) => {
    const pid = me!.projectId
    const { routes } = await api.lead.ok('GET', `/api/projects/${pid}/notification-scheme`)
    // 아무도 쓰지 않는 칸 하나 — 마감 임박 → 팀장.
    const box = page.getByRole('checkbox', { name: '마감 임박 — 팀장', exact: true })
    const had = (routes['issue.due'] ?? []).includes('lead')
    try {
      await openTab(page, '알림')
      const first = waitForApi(page, 'POST', `/api/projects/${pid}/notification-scheme`)
      await box.click()
      expect((await first).ok()).toBe(true)
      expect(((await api.lead.ok('GET', `/api/projects/${pid}/notification-scheme`)).routes['issue.due'] ?? []).includes('lead')).toBe(!had)
      const second = waitForApi(page, 'POST', `/api/projects/${pid}/notification-scheme`)
      await box.click()
      expect((await second).ok()).toBe(true)
      expect(((await api.lead.ok('GET', `/api/projects/${pid}/notification-scheme`)).routes['issue.due'] ?? []).includes('lead')).toBe(had)

      await openAudit(page)
      await expect(auditRowWith(page, 'project', pid, '알림 스킴 저장')).not.toHaveCount(0)
    } finally {
      await api.lead.ok('POST', `/api/projects/${pid}/notification-scheme`, { rules: routes })
    }
  })

  test('자동화 — 규칙을 만들면 꺼진 채로 서고, «시험 실행» 은 바꾸지 않고 영향만 보여 주고, 켜고 끄고 지운다', async ({ page, api, me, tag }) => {
    const pid = me!.projectId
    const name = `G3 규칙 ${tag}`
    try {
      await openTab(page, '자동화')
      await page.getByRole('button', { name: '규칙 추가', exact: true }).click()
      await page.getByLabel('이름', { exact: true }).fill(name)
      await page.getByLabel('언제').selectOption({ label: '이슈가 생겼을 때' })
      await page.getByLabel('무엇을').selectOption({ label: '코멘트 남기기' })
      await page.getByLabel('코멘트', { exact: true }).fill(`G3 자동 코멘트 ${tag}`)
      const made = waitForApi(page, 'POST', `/api/projects/${pid}/rules`)
      await page.getByRole('button', { name: '만들기', exact: true }).click()
      const res = await made
      expect(res.ok()).toBe(true)
      const ruleId = (await res.json()).id as string

      const row = page.getByRole('row').filter({ has: page.getByRole('cell', { name, exact: true }) })
      await expect(row.getByText('꺼짐', { exact: true })).toBeVisible()
      await expect(page.getByText(/^\d+개 중 \d+개 켜짐$/)).toBeVisible()

      // 줄의 버튼 이름에는 그 규칙의 이름이 붙는다(§8).
      await page.getByRole('button', { name: `${name} 시험 실행`, exact: true }).click()
      await expect(page.getByText(`규칙 «${name}» — 시험 실행 결과`, { exact: true })).toBeVisible()
      await expect(page.getByText('실제로 바꾸지 않음', { exact: true })).toBeVisible()
      await expect(page.getByText(/^영향받을 이슈 \d+건$/)).toBeVisible()
      await page.getByRole('button', { name: '닫기', exact: true }).click()

      await page.getByRole('button', { name: `${name} 켜기`, exact: true }).click()
      await expect(row.getByText('켜짐', { exact: true })).toBeVisible()
      await page.getByRole('button', { name: `${name} 끄기`, exact: true }).click()
      await expect(row.getByText('꺼짐', { exact: true })).toBeVisible()
      await page.getByRole('button', { name: `${name} 삭제`, exact: true }).click()
      await expect(page.getByRole('cell', { name, exact: true })).toHaveCount(0)

      await openAudit(page)
      for (const label of ['자동화 규칙 만듦', '자동화 규칙 고침', '자동화 규칙 지움']) {
        await expect(auditRowWith(page, 'rule', ruleId, label)).not.toHaveCount(0)
      }
    } finally {
      const left = await api.lead.ok<Array<{ id: string; name: string }>>('GET', `/api/projects/${pid}/rules`)
      for (const r of left.filter((x) => x.name === name)) await api.lead.call('DELETE', `/api/projects/${pid}/rules/${r.id}`)
    }
  })

  test('컴포넌트 — 만들고, 이름을 고치고, 지운다', async ({ page, api, me, tag }) => {
    const pid = me!.projectId
    const name = `G3 컴포넌트 ${tag}`
    try {
      await openTab(page, '컴포넌트')
      await page.getByRole('button', { name: '컴포넌트 추가', exact: true }).click()
      await page.getByLabel('이름', { exact: true }).fill(name)
      await page.getByLabel('설명', { exact: true }).fill(`G3 설명 ${tag}`)
      const made = waitForApi(page, 'POST', `/api/projects/${pid}/components`)
      await page.getByRole('button', { name: '만들기', exact: true }).click()
      expect((await made).ok()).toBe(true)

      // 줄의 칸 셋·버튼 이름에는 그 컴포넌트의 (저장된) 이름이 붙는다(§8).
      await expect(page.getByRole('textbox', { name: `${name} 설명`, exact: true })).toHaveValue(`G3 설명 ${tag}`)
      await expect(page.getByRole('combobox', { name: `${name} 기본 담당`, exact: true })).toHaveValue('')
      const nameBox = page.getByRole('textbox', { name: `${name} 이름`, exact: true })
      await nameBox.fill(`${name} 고침`)
      const patched = waitForApi(page, 'PATCH', /\/api\/projects\/[^/]+\/components\/[^/]+$/)
      await nameBox.blur()
      expect((await patched).ok()).toBe(true)
      expect((await api.lead.ok<Array<{ name: string }>>('GET', `/api/projects/${pid}/components`)).some((c) => c.name === `${name} 고침`)).toBe(true)
      // 저장되면 줄의 이름도 새 이름을 따른다.
      await expect(page.getByRole('textbox', { name: `${name} 고침 이름`, exact: true })).toHaveValue(`${name} 고침`)

      await page.getByRole('button', { name: `${name} 고침 삭제`, exact: true }).click()
      await expect.poll(async () => (await api.lead.ok<Array<{ name: string }>>('GET', `/api/projects/${pid}/components`)).some((c) => c.name.startsWith(name))).toBe(false)
    } finally {
      const left = await api.lead.ok<Array<{ id: string; name: string }>>('GET', `/api/projects/${pid}/components`)
      for (const c of left.filter((x) => x.name.startsWith(name))) await api.lead.call('DELETE', `/api/projects/${pid}/components/${c.id}`)
    }
  })

  test('MCP — 루프백 주소는 등록 때 거절하고, 사내 주소는 등록된다 — 헤더는 이름만 보이고, 끄고 켜고 지운다 (AGENTS.md MCP)', async ({ page, api, me, tag }) => {
    const pid = me!.projectId
    const name = `g3-${tag}`
    try {
      await openTab(page, 'MCP')
      await page.getByRole('button', { name: '서버 추가', exact: true }).click()
      await page.getByLabel('이름', { exact: true }).fill(name)
      await page.getByLabel('주소', { exact: true }).fill('http://localhost:9/mcp')
      const refused = waitForApi(page, 'POST', `/api/projects/${pid}/mcp-servers`)
      await page.getByRole('button', { name: '등록', exact: true }).click()
      expect((await refused).status()).toBe(422)
      await expect(page.getByText(/^루프백 주소\(localhost\)로는 나가지 않습니다\./)).toBeVisible()

      await page.getByRole('button', { name: '서버 추가', exact: true }).click()
      await page.getByLabel('이름', { exact: true }).fill(name)
      await page.getByLabel('주소', { exact: true }).fill(`https://mcp-${tag}.invalid/mcp`)
      await page.getByLabel(/^헤더/).fill('authorization=Bearer 시험값')
      const made = waitForApi(page, 'POST', `/api/projects/${pid}/mcp-servers`)
      await page.getByRole('button', { name: '등록', exact: true }).click()
      const res = await made
      expect(res.ok()).toBe(true)
      const serverId = (await res.json()).id as string
      await expect(page.getByText(`«${name}» 을 등록했습니다.`, { exact: true })).toBeVisible()
      const item = page.getByRole('listitem').filter({ hasText: name })
      await expect(item).toContainText(`https://mcp-${tag}.invalid/mcp`)
      await expect(item).toContainText('헤더 authorization')
      await expect(item).not.toContainText('시험값')

      await item.getByRole('button', { name: '끄기', exact: true }).click()
      await expect(page.getByText(`«${name}» 을 껐습니다.`, { exact: true })).toBeVisible()
      await expect(item.getByText('꺼짐', { exact: true })).toBeVisible()
      await item.getByRole('button', { name: '켜기', exact: true }).click()
      await expect(page.getByText(`«${name}» 을 켰습니다.`, { exact: true })).toBeVisible()
      await item.getByRole('button', { name: '삭제', exact: true }).click()
      await expect(page.getByText(`«${name}» 등록을 지웠습니다.`, { exact: true })).toBeVisible()
      await expect(page.getByRole('listitem').filter({ hasText: name })).toHaveCount(0)

      await openAudit(page)
      for (const label of ['MCP 서버 등록', 'MCP 서버 고침', 'MCP 서버 지움']) {
        await expect(auditRowWith(page, 'mcp_server', serverId, label)).not.toHaveCount(0)
      }
    } finally {
      const left = await api.lead.ok<Array<{ id: string; name: string }>>('GET', `/api/projects/${pid}/mcp-servers`)
      for (const s of left.filter((x) => x.name === name)) await api.lead.call('DELETE', `/api/mcp-servers/${s.id}`)
    }
  })

  test('새 프로젝트 — 이름과 키로 만들면 «…를 만들었습니다. 바로 쓸 수 있습니다.» — 기본 상태 셋이 서 있다 (§4 #0 · F-01.7)', async ({ page, api, tag }) => {
    const name = `G3 프로젝트 ${tag}`
    const key = `G${tag.slice(0, 6).toUpperCase()}`
    await openTab(page, '일반')
    await page.getByRole('button', { name: '새 프로젝트 만들기', exact: true }).click()
    await page.getByPlaceholder('프로젝트 이름').fill(name)
    await page.getByRole('textbox', { name: '키 접두사' }).last().fill(key)
    const made = waitForApi(page, 'POST', '/api/projects')
    await page.getByRole('button', { name: '만들기', exact: true }).click()
    const res = await made
    expect(res.ok()).toBe(true)
    const project = await res.json()
    await expect(page.getByText(`«${name}» 를 만들었습니다. 바로 쓸 수 있습니다.`, { exact: true })).toBeVisible()
    const statuses = await api.lead.ok<Array<{ category: string }>>('GET', `/api/projects/${project.id}/statuses`)
    expect(statuses.map((s) => s.category)).toEqual(['todo', 'doing', 'done'])
  })
})
