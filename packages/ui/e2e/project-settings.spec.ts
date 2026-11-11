import type { Page } from '@playwright/test'
import { expectAnnounced, gotoSurface, openFromRail, railItem } from './fixtures.ts'
import { test, expect, apiSettled, trackApi } from './helpers/g3.ts'

/**
 * `project-settings` — 프로젝트 설정. 화면 `src/screens/project-settings.tsx` · `settings-tabs.tsx` · `workflow-editor.tsx` ·
 * `mcp-servers.tsx`. 이 파일은 **저장하지 않는** 시험이다(화면에서 고치기만 하고 «저장» 은 누르지 않는다, 누르면 응답을 막는다).
 * 실제로 저장하는 시험은 `project-settings.global.spec.ts`(하나씩 돌고 끝에 되돌린다).
 *
 * 출처 → 시험
 *  - 기획서 `docs-v2/06-screens/project-settings.md` (1순위 범위 상세 — 일반 · 상태)
 *      §2 · §5 권한 없음 · §9-8 «팀원 레일에 없다»              → 「권한」 1 · 4 · 서버 「권한」 2 · 3
 *      §3 · §7 탭 설명                                         → 「탭」 1 · 2 · 3
 *      §8 «탭 목록 role=tablist · ↑/↓ 이동»                   → 「탭」 4
 *      §4 일반 #1~#4 · §7 키 접두사 도움말                      → 「일반」 1
 *      §4 #2 «키 접두사 — 읽기 전용(이유)»                      → 「일반」 2
 *      §4 일반 #4-1 «되돌리기»                                  → 「일반」 3
 *      §5 오류 «저장 실패 → 배너 + 값 되돌림» · §5 · §7 저하      → 「일반」 4 · 5
 *      §4 상태 #5 · #6 · §9-6 «저장 전 영향 요약»               → 「상태」 1
 *      §9-5 «완료 범주 0 이면 저장 거부» (화면 쪽) · §7 문구     → 「상태」 2
 *      §9-7 · G-6 «드래그 없이 위로/아래로 완주»                → 「상태」 3
 *      §9-4 · §6 삭제 판정 · §7 삭제 확인 · 갈 곳 없음 문구      → 「상태」 4
 *      §4 #14 «되돌리기» · §7 범주 도움말                       → 「상태」 5 · 6
 *      §8 «줄마다 같은 버튼·칸 — 줄 이름을 붙인다» · 고르기 이름   → 나머지 탭 시험들이 그 이름으로 찾는다
 *      §9-9 «상태 문자열 하드코딩 금지» — 시험도 상태 이름을 박지 않는다(`statuses()` 로 읽는다).
 *  - `docs-v2/02-ux/SURFACES.md` §3.15 탭 묶음(워크플로 · 이슈 타입 · 필드 · 화면 배치 · 판 · 권한 · 알림 · 자동화 · 컴포넌트)
 *    + 시안 `design-system/screens/project-settings/Set3~Set12` → 탭마다 «지금 저장된 값이 그대로 보인다» · 입력 검증 문구 →
 *      「워크플로」 · 「이슈 타입」 · 「필드」 · 「화면 배치」 · 「보드」 · 「권한」 · 「알림」 2 · 「자동화」 · 「컴포넌트」 · 「MCP」
 *
 * 2026-10-24 고친 결함(예전 [결함] 시험 — 지금은 보통 시험이다)
 *  - 서버 쪽(«스택 재빌드 뒤 초록»): 「권한」 3(팀원의 타입·필드·배치·보드·컴포넌트 쓰기 403 — `work/project.controller.ts` ·
 *    `board-advanced.controller.ts` 의 `leadOnly`) · 「알림」 2(옛 이름 `assigned` 등을 서버가 읽을 때 접는다 — `operation.service.ts`)
 *  - 화면 쪽: 권한 없음 한 줄 · tablist · 일반 설명 · 저하 배너 둘째 문장 · 완료 범주 0 문구 · 되돌리기 · 범주 도움말 ·
 *    키 접두사는 기획서를 «읽기 전용» 으로 고쳤다(§4 #2)
 *  - AGENTS.md 「MCP」 — 팀 공용 등록은 `http` 만(stdio 고를 자리를 그리지 않는다) → 「MCP」 1
 *
 * 자동화하지 못한 것
 *  - §4 #9 드래그 핸들 — 키보드 대체 경로(위로/아래로)만 시험한다. 드래그는 마우스 흉내가 화면 동작을 보장하지 않는다.
 *  - §9-1 «서버 구축 직후 첫 프로젝트에 열 3개» — 공유 스택이라 «직후» 를 만들 수 없다. 새 프로젝트의 기본 상태 셋은
 *    `project-settings.global.spec.ts` 「새 프로젝트」 가 서버 응답으로 본다.
 *  - §9-10 «1순위에는 탭 2개뿐» — 이미 4·8·11순위 탭이 들어와 지난 기준이다(§3 «탭은 묶음별로 늘어난다»). 지금 탭 15개를 본다(«코드 저장소» 는 `code-repo.global.spec.ts`, «팀 컨벤션» 은 `convention.global.spec.ts`, «오류 추적» 은 `error-source.global.spec.ts` 가 본다).
 */

const tabs = (page: Page) => page.getByRole('tablist', { name: '설정 탭' })
const tab = (page: Page, label: string) => tabs(page).getByRole('tab', { name: label, exact: true })
const title = (page: Page) => page.getByRole('heading', { level: 1 })

/** 탭을 열고 받기를 마칠 때까지 — 늦게 온 응답이 고친 값을 덮지 않게(`trackApi` · `gotoSurface` 전에 건다). */
async function openTab(page: Page, label: string) {
  trackApi(page)
  await tab(page, label).click()
  await expect(title(page)).toHaveText(label)
  await apiSettled(page)
}

const TAB_LABELS = ['일반', '상태', '워크플로', '이슈 타입', '필드', '화면 배치', '보드', '권한', '알림', '자동화', '컴포넌트', 'MCP', '코드 저장소', '팀 컨벤션', '오류 추적']

test.describe('프로젝트 설정 — 권한', () => {
  test('팀원의 레일에는 «프로젝트 설정» 이 없다 (§9-8)', async ({ page }) => {
    await page.goto('/')
    await expect(railItem(page, 'my-settings')).toBeVisible()
    await expect(railItem(page, 'project-settings')).toHaveCount(0)
  })

  test('서버도 막는다 — 팀원은 일반 · 상태 · 워크플로 · 권한 · 자동화 · 팀 MCP 를 바꾸지 못한다', async ({ api, me }) => {
    const pid = me!.projectId
    const project = await api.member.project()
    const general = await api.member.call('PATCH', `/api/projects/${pid}`, { name: project.name, version: project.version })
    expect(general.status).toBe(403)
    expect(general.body.detail).toBe('프로젝트 설정은 팀장, 관리자만 바꿀 수 있습니다.')
    const statuses = await api.member.call('PUT', `/api/projects/${pid}/statuses`, { statuses: await api.member.statuses(), version: project.version })
    expect(statuses.status).toBe(403)
    // 지금 전이 그대로 보낸다 — 막히지 않았더라도 바뀌는 것이 없게.
    const wf = await api.member.ok('GET', `/api/projects/${pid}/workflow`)
    expect((await api.member.call('PUT', `/api/projects/${pid}/workflow`, { transitions: wf.transitions })).status).toBe(403)
    const perm = await api.member.call('POST', `/api/projects/${pid}/permission-scheme`, { rules: {} })
    expect(perm.status).toBe(403)
    expect(perm.body.detail).toBe('팀장 또는 관리자만 바꿀 수 있습니다.')
    const rule = await api.member.call('POST', `/api/projects/${pid}/rules`, {
      name: '팀원이 만들 수 없는 규칙', trigger: { kind: 'issue.created' }, condition: [], actions: [{ kind: 'comment', body: '거절' }], enabled: false,
    })
    if (rule.ok) await api.lead.call('DELETE', `/api/projects/${pid}/rules/${rule.body.id}`)
    expect(rule.status).toBe(403)
    const mcp = await api.member.call('POST', `/api/projects/${pid}/mcp-servers`, { name: 'g3-no', transport: 'http', url: 'https://no.invalid/mcp' })
    expect(mcp.status).toBe(403)
    expect(mcp.body.detail).toBe('팀 공용 도구는 팀장, 관리자가 등록합니다.')
    const newProject = await api.member.call('POST', '/api/projects', { name: '팀원 프로젝트', key: 'GNO' })
    expect(newProject.status).toBe(403)
  })

  /*
   * 2026-10-24 고침(서버 — 스택 재빌드 뒤 초록). 예전에는 `work/project.controller.ts` 의 «P3» 라우트(이슈 타입 · 컴포넌트 ·
   * 화면 배치 · 보드 설정)와 `work/board-advanced.controller.ts` 의 사용자 정의 필드에 `leadOnly` 가 없어 팀원 토큰으로
   * 이슈 타입이 실제로 만들어졌다. 지금은 일반·상태·워크플로와 같은 검사 · 같은 문구다.
   * 이 시험은 **막히지 않아도 바뀌는 것이 없는** 요청만 보낸다: 빈 고치기 · 없는 id · 틀린 판 · 지금 배치 그대로.
   */
  test('서버가 팀원의 이슈 타입 · 필드 · 화면 배치 · 보드 · 컴포넌트 변경도 막는다 — 같은 문구 (A-13.1 · §2 팀장 이상)', async ({ api, me }) => {
    const pid = me!.projectId
    const types = await api.member.ok<Array<{ id: string; key: string }>>('GET', `/api/projects/${pid}/issue-types`)
    const layout = await api.member.ok('GET', `/api/projects/${pid}/screens/${types[0].key}`)
    const none = '01ZZZZZZZZZZZZZZZZZZZZZZZZ'
    const probes: Array<[string, string, unknown]> = [
      ['PATCH', `/api/projects/${pid}/issue-types/${types[0].id}`, {}],
      ['PUT', `/api/projects/${pid}/screens/${types[0].key}`, { layout: layout.layout ?? [] }],
      ['PUT', `/api/projects/${pid}/board-config`, { swimlaneBy: 'epic', wipLimits: {}, quickFilters: [], cardFields: [], version: -1 }],
      ['PATCH', `/api/projects/${pid}/components/${none}`, { name: '거절' }],
      ['DELETE', `/api/projects/${pid}/components/${none}`, undefined],
      ['PATCH', `/api/projects/${pid}/custom-fields/${none}`, { name: '거절' }],
      ['DELETE', `/api/projects/${pid}/custom-fields/${none}`, undefined],
    ]
    const got: string[] = []
    for (const [method, path, body] of probes) {
      const r = await api.member.call(method, path, body)
      const ok = r.status === 403 && r.body?.detail === '프로젝트 설정은 팀장, 관리자만 바꿀 수 있습니다.'
      got.push(`${method} ${path.replace(pid, ':id')} → ${r.status}${ok ? '' : ' ✗'}`)
    }
    expect(got.filter((g) => g.endsWith('✗')), '팀원에게 열려 있는 쓰기').toEqual([])
  })

  /* 2026-10-24 고침 — 예전에는 역할을 보지 않고 탭 12개를 그대로 그려, 팀원이 누를 때마다 서버의 403 을 받았다(«있는데 못 쓴다»). */
  test('팀원이 주소로 열면 «이 화면은 팀장 이상만 볼 수 있습니다.» 만 보인다 — 편집 컨트롤이 그려지지 않는다 (§5)', async ({ page }) => {
    await gotoSurface(page, 'project-settings')
    await expect(page.getByText('이 화면은 팀장 이상만 볼 수 있습니다.', { exact: true })).toBeVisible()
    await expect(tabs(page)).toHaveCount(0)
    for (const b of ['저장', '되돌리기', '새 프로젝트 만들기']) await expect(page.getByRole('button', { name: b, exact: true })).toHaveCount(0)
    // 셸의 찾기 칸은 남는다 — 설정 칸(이름 · 키 접두사)이 없는지만 본다.
    await expect(page.getByLabel('키 접두사', { exact: true })).toHaveCount(0)
    await expect(page.getByRole('tabpanel')).toHaveCount(0)
  })
})

test.describe('프로젝트 설정 — 탭', () => {
  test.use({ role: 'lead' })

  test('레일로 들어가면 탭 15개가 왼쪽에 서고 «일반» 에서 시작한다 — 설명은 §7 문구 그대로 (§3 · §7)', async ({ page }) => {
    await page.goto('/')
    await openFromRail(page, 'project-settings')
    await expect(tabs(page).getByRole('tab')).toHaveText(TAB_LABELS)
    await expect(tab(page, '일반')).toHaveAttribute('aria-selected', 'true')
    await expect(title(page)).toHaveText('일반')
    // 탭 본문은 고른 탭의 이름을 단다.
    await expect(page.getByRole('tabpanel', { name: '일반' })).toBeVisible()
  })

  test('탭 «일반» 설명은 «프로젝트의 이름과 이슈 키 형식을 정합니다.» (§7)', async ({ page }) => {
    await gotoSurface(page, 'project-settings')
    await expect(page.getByText('프로젝트의 이름과 이슈 키 형식을 정합니다.', { exact: true })).toBeVisible()
  })

  test('탭마다 제목과 한 줄 설명이 바뀌고, 어느 탭도 터지지 않는다 — Tab · Enter 로도 옮겨 간다', async ({ page }) => {
    const desc: Record<string, string> = {
      워크플로: '어느 상태에서 어느 상태로 옮길 수 있는지 정합니다.',
      '이슈 타입': '스토리, 태스크, 버그 같은 이슈 종류를 정합니다.',
      필드: '팀이 직접 만드는 입력 칸입니다.',
      '화면 배치': '이슈 타입마다 어떤 칸을 어느 순서로 보일지 정합니다.',
      보드: '보드의 묶음 기준, 상한, 카드에 보일 값을 정합니다.',
      권한: '역할마다 무엇을 할 수 있는지 정합니다.',
      알림: '어떤 일이 누구에게 가는지 정합니다.',
      자동화: '어떤 일이 생겼을 때 자동으로 할 것을 정합니다.',
      컴포넌트: '프로젝트를 나누는 이름표입니다.',
      MCP: '팀의 코딩 세션이 함께 쓰는 바깥 도구입니다.',
      '코드 저장소': '이 프로젝트의 코드가 있는 저장소입니다. 브랜치, 커밋, PR 이 이슈에 붙습니다.',
    }
    await gotoSurface(page, 'project-settings')
    for (const [label, text] of Object.entries(desc)) {
      await openTab(page, label)
      await expect(tab(page, label)).toHaveAttribute('aria-selected', 'true')
      await expect(page.getByText(text, { exact: true })).toBeVisible()
    }
  })

  /* 2026-10-24 고침 — 예전에는 `<nav>` 안의 버튼(aria-current)이라 화살표 키를 받지 않았고, Tab 으로 열두 탭을 다 지나야 본문에 닿았다. */
  test('탭 목록은 tablist — ↓/↑ 로 옮기면 그 탭이 열리고 끝에서 처음으로 돈다, Home/End, Tab 은 고른 탭에서 본문으로 (§8)', async ({ page }) => {
    await gotoSurface(page, 'project-settings')
    await expect(tabs(page)).toHaveAttribute('aria-orientation', 'vertical')
    await tab(page, '일반').focus()
    await page.keyboard.press('ArrowDown')
    await expect(tab(page, '상태')).toBeFocused()
    await expect(tab(page, '상태')).toHaveAttribute('aria-selected', 'true')
    await expect(title(page)).toHaveText('상태')
    await page.keyboard.press('ArrowUp')
    await expect(tab(page, '일반')).toBeFocused()
    await page.keyboard.press('ArrowUp')
    await expect(tab(page, TAB_LABELS[TAB_LABELS.length - 1])).toBeFocused()
    await page.keyboard.press('Home')
    await expect(tab(page, '일반')).toBeFocused()
    await page.keyboard.press('End')
    await expect(tab(page, TAB_LABELS[TAB_LABELS.length - 1])).toBeFocused()
    await page.keyboard.press('Home')
    // 고르지 않은 탭은 Tab 순서에서 빠진다 — Tab 한 번이면 본문(일반 탭의 «이름» 칸)으로 간다.
    // 탭을 옮기면 본문이 새로 받는다 — 칸이 선 뒤에 Tab 을 누른다.
    await expect(page.getByLabel('이름', { exact: true })).toBeVisible()
    await expect(tab(page, '일반')).toBeFocused()
    await expect(tab(page, '상태')).toHaveAttribute('tabindex', '-1')
    await page.keyboard.press('Tab')
    await expect(page.getByLabel('이름', { exact: true })).toBeFocused()
  })
})

test.describe('프로젝트 설정 — 일반', () => {
  test.use({ role: 'lead' })

  test('이름 · 키 접두사 · 설명이 지금 값으로 차 있고, 키 접두사 도움말이 이슈 키 형식을 보여 준다 (§4 #1~#3 · §7)', async ({ page, api }) => {
    const project = await api.lead.project()
    await gotoSurface(page, 'project-settings')
    await expect(page.getByLabel('이름', { exact: true })).toHaveValue(project.name)
    await expect(page.getByLabel('키 접두사', { exact: true })).toHaveValue(project.key)
    await expect(page.getByLabel('설명', { exact: true })).toHaveValue(project.description)
    await expect(page.getByText(`이슈에 ${project.key}-142 형식의 이름이 붙습니다.`, { exact: true })).toBeVisible()
    // 이름을 비우면 저장할 수 없다.
    await page.getByLabel('이름', { exact: true }).fill('')
    await expect(page.getByRole('button', { name: '저장', exact: true })).toBeDisabled()
  })

  /*
   * 2026-10-24 판단 — 기획서 §4 #2 를 «읽기 전용» 으로 고쳤다. 키를 바꾸면 이미 붙은 이슈 키가 전부 바뀌어
   * 커밋 메시지·문서·대화에 적힌 키가 한꺼번에 끊긴다. 서버(`PATCH /projects/:id`)도 `key` 를 받지 않는다.
   */
  test('키 접두사는 읽기 전용이다 — 고칠 수 없고, 이슈 키 형식만 보여 준다 (§4 #2)', async ({ page, api }) => {
    const project = await api.lead.project()
    await gotoSurface(page, 'project-settings')
    const key = page.getByLabel('키 접두사', { exact: true })
    await expect(key).toHaveValue(project.key)
    await expect(key).not.toBeEditable()
    await expect(key).toHaveAccessibleDescription(`이슈에 ${project.key}-142 형식의 이름이 붙습니다.`)
  })

  test('«되돌리기» 는 저장하지 않은 이름 · 설명을 저장된 값으로 돌린다 — 고친 것이 없으면 눌리지 않는다 (§3 · §4 #4-1)', async ({ page, api, tag }) => {
    const project = await api.lead.project()
    let patched = false
    page.on('request', (r) => { if (r.method() === 'PATCH' && new URL(r.url()).pathname === `/api/projects/${project.id}`) patched = true })
    await gotoSurface(page, 'project-settings')
    const revert = page.getByRole('button', { name: '되돌리기', exact: true })
    await expect(revert).toBeDisabled()
    await page.getByLabel('이름', { exact: true }).fill(`되돌릴 이름 ${tag}`)
    await page.getByLabel('설명', { exact: true }).fill(`되돌릴 설명 ${tag}`)
    await revert.click()
    await expect(page.getByLabel('이름', { exact: true })).toHaveValue(project.name)
    await expect(page.getByLabel('설명', { exact: true })).toHaveValue(project.description)
    await expect(revert).toBeDisabled()
    expect(patched, '되돌리기는 서버에 아무것도 보내지 않는다').toBe(false)
  })

  test('저장이 실패하면 «저장하지 못했습니다. 다시 시도하세요.» 를 띄우고 칸을 저장된 값으로 되돌린다 (§5 오류)', async ({ page, api, tag }) => {
    const project = await api.lead.project()
    await page.route(`**/api/projects/${project.id}`, (route) => (route.request().method() === 'PATCH'
      ? route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ code: 'internal', message: '알 수 없는 오류입니다.' }) })
      : route.fallback()))
    await gotoSurface(page, 'project-settings')
    await page.getByLabel('이름', { exact: true }).fill(`저장 안 될 이름 ${tag}`)
    await page.getByRole('button', { name: '저장', exact: true }).click()
    await expectAnnounced(page, '저장하지 못했습니다. 다시 시도하세요.')
    await expect(page.getByRole('alert').filter({ hasText: '저장하지 못했습니다. 다시 시도하세요.' })).toBeVisible()
    await expect(page.getByLabel('이름', { exact: true })).toHaveValue(project.name)
    expect((await api.lead.project()).name).toBe(project.name)
  })

  test('서버가 끊기면 편집을 잠그고 왜인지 말한다 — fail-closed (§5 저하)', async ({ page }) => {
    await page.route('**/api/projects/**', (route) => route.abort('connectionrefused'))
    await gotoSurface(page, 'project-settings')
    await expect(page.getByText('서버에 연결할 수 없어 설정을 바꿀 수 없습니다.')).toBeVisible()
    await expect(page.getByRole('button', { name: '저장', exact: true })).toHaveCount(0)
  })

  test('저하 배너는 «서버에 연결할 수 없어 설정을 바꿀 수 없습니다. 지금 값은 마지막으로 저장된 내용입니다.» (§5 · §7)', async ({ page }) => {
    await page.route('**/api/projects/**', (route) => route.abort('connectionrefused'))
    await gotoSurface(page, 'project-settings')
    await expect(page.getByText('서버에 연결할 수 없어 설정을 바꿀 수 없습니다. 지금 값은 마지막으로 저장된 내용입니다.', { exact: true })).toBeVisible()
  })

  test('«새 프로젝트 만들기» 는 이름과 키를 다 적어야 «만들기» 가 눌리고, 키는 대문자로 받는다 — 키는 나중에 못 바꾼다고 말한다 (§4 #0)', async ({ page }) => {
    await gotoSurface(page, 'project-settings')
    await page.getByRole('button', { name: '새 프로젝트 만들기', exact: true }).click()
    const make = page.getByRole('button', { name: '만들기', exact: true })
    await expect(make).toBeDisabled()
    await page.getByPlaceholder('프로젝트 이름').fill('만들지 않을 프로젝트')
    await expect(make).toBeDisabled()
    const key = page.getByRole('textbox', { name: '키 접두사' }).last()
    await key.fill('abc')
    await expect(key).toHaveValue('ABC')
    await expect(make).toBeEnabled()
    await expect(page.getByText('키는 나중에 바꿀 수 없습니다.', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: '닫기', exact: true }).click()
    await expect(page.getByRole('button', { name: '새 프로젝트 만들기', exact: true })).toBeVisible()
  })
})

test.describe('프로젝트 설정 — 상태 (저장하지 않는다)', () => {
  test.use({ role: 'lead' })

  test('상태 목록이 지금 집합 그대로 서고, «상태 추가» 하면 저장 전에 «저장하면 보드의 열이 N → N+1개가 됩니다.» (§4 #5 #6 · §9-6)', async ({ page, api }) => {
    const statuses = await api.lead.statuses()
    await gotoSurface(page, 'project-settings')
    await openTab(page, '상태')
    await expect(page.getByText('이슈가 놓일 자리를 정합니다. 여기서 정한 것이 보드의 열이 됩니다.', { exact: true })).toBeVisible()
    for (let i = 0; i < statuses.length; i++) {
      await expect(page.getByRole('textbox', { name: `상태 ${i + 1} 이름` })).toHaveValue(statuses[i].name)
      await expect(page.getByRole('combobox', { name: `상태 ${i + 1} 범주` })).toHaveValue(statuses[i].category)
    }
    await expect(page.getByRole('textbox', { name: `상태 ${statuses.length + 1} 이름` })).toHaveCount(0)
    const save = page.getByRole('button', { name: '저장', exact: true })
    await expect(save).toBeDisabled()

    await page.getByRole('button', { name: '상태 추가', exact: true }).click()
    await expect(page.getByRole('textbox', { name: `상태 ${statuses.length + 1} 이름` })).toHaveValue('새 상태')
    const impact = page.locator('[aria-live="polite"]').filter({ hasText: '저장하면 보드의 열이' })
    await expect(impact).toHaveText(`저장하면 보드의 열이 ${statuses.length} → ${statuses.length + 1}개가 됩니다.`)
    await expect(save).toBeEnabled()
    // 범주 라벨 셋 — 색이 아니라 글자로 말한다.
    await expect(page.getByRole('combobox', { name: '상태 1 범주' }).getByRole('option')).toHaveText(['할 일', '진행 중', '완료'])
  })

  test('완료 범주인 상태가 하나도 없으면 경고가 뜨고 «저장» 이 잠긴다 (§9-5 · 화면 쪽)', async ({ page, api }) => {
    const statuses = await api.lead.statuses()
    await gotoSurface(page, 'project-settings')
    await openTab(page, '상태')
    for (let i = 0; i < statuses.length; i++) {
      if (statuses[i].category === 'done') await page.getByRole('combobox', { name: `상태 ${i + 1} 범주` }).selectOption('todo')
    }
    // §7 «완료 범주 0» 문구 — 서버의 거절 문구와 같다(global 「상태」 2).
    await expect(page.getByText('완료 범주인 상태가 최소 하나 있어야 합니다.', { exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: '저장', exact: true })).toBeDisabled()
  })

  test('드래그 없이 «위로 / 아래로» 만으로 순서를 바꾼다 — 키보드 Enter 로도 된다 (§9-7 · G-6)', async ({ page, api }) => {
    const statuses = await api.lead.statuses()
    expect(statuses.length).toBeGreaterThan(1)
    const [first, second] = statuses
    await gotoSurface(page, 'project-settings')
    await openTab(page, '상태')
    await expect(page.getByRole('button', { name: `${first.name} 위로`, exact: true })).toBeDisabled()

    await page.getByRole('button', { name: `${second.name} 위로`, exact: true }).focus()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('textbox', { name: '상태 1 이름' })).toHaveValue(second.name)
    await expect(page.getByRole('textbox', { name: '상태 2 이름' })).toHaveValue(first.name)
    await expect(page.getByRole('button', { name: '저장', exact: true })).toBeEnabled()

    await page.getByRole('button', { name: `${second.name} 아래로`, exact: true }).click()
    await expect(page.getByRole('textbox', { name: '상태 1 이름' })).toHaveValue(first.name)
    // 원래 순서로 돌아오면 바뀐 것이 없다.
    await expect(page.getByRole('button', { name: '저장', exact: true })).toBeDisabled()
  })

  test('이슈가 남은 상태를 지우면 옮길 곳부터 고르게 한다 — 고르기 전에는 «갈 곳이 없어집니다» 와 함께 저장이 잠긴다 (§9-4 · §6 · §7)', async ({ page, api, tag }) => {
    const statuses = await api.lead.statuses()
    const [doomed, target] = statuses
    const issue = await api.lead.createIssue({ type: 'task', title: `지울 상태의 이슈 ${tag}`, statusId: doomed.id })
    try {
      await gotoSurface(page, 'project-settings')
      await openTab(page, '상태')
      // 줄마다 «삭제» 가 있다 — 이름에 그 줄의 상태 이름이 붙는다(§8).
      await page.getByRole('button', { name: `${doomed.name} 삭제`, exact: true }).click()

      const warn = page.getByText(/^이 상태에 이슈 \d+건이 있습니다\. 어디로 옮길지 먼저 고르세요\.$/)
      await expect(warn).toBeVisible()
      await expect(page.getByText(/^이슈 \d+건이 갈 곳이 없어집니다\.$/)).toBeVisible()
      await expect(page.getByRole('button', { name: '저장', exact: true })).toBeDisabled()

      const moveTo = page.getByRole('combobox', { name: /어디로 옮길지 먼저 고르세요/ })
      await expect(moveTo.getByRole('option', { name: doomed.name, exact: true })).toHaveCount(0)
      await moveTo.selectOption({ label: target.name })
      await expect(page.getByText(/^이슈 \d+건이 갈 곳이 없어집니다\.$/)).toHaveCount(0)
      await expect(page.getByRole('button', { name: '저장', exact: true })).toBeEnabled()
      await expect(page.locator('[aria-live="polite"]').filter({ hasText: '저장하면 보드의 열이' }))
        .toHaveText(`저장하면 보드의 열이 ${statuses.length} → ${statuses.length - 1}개가 됩니다.`)
    } finally {
      await api.lead.call('DELETE', `/api/issues/${issue.id}`)
    }
  })

  test('고치던 상태를 «되돌리기» 로 저장된 값으로 돌린다 — 영향 요약도 사라지고 «저장» 이 잠긴다 (§4 #14)', async ({ page, api }) => {
    const statuses = await api.lead.statuses()
    await gotoSurface(page, 'project-settings')
    await openTab(page, '상태')
    const revert = page.getByRole('button', { name: '되돌리기', exact: true })
    await expect(revert).toBeDisabled()
    await page.getByRole('button', { name: '상태 추가', exact: true }).click()
    await page.getByRole('textbox', { name: '상태 1 이름' }).fill(`${statuses[0].name} 고침`)
    await expect(page.locator('[aria-live="polite"]').filter({ hasText: '저장하면 보드의 열이' })).toBeVisible()
    await revert.click()
    await expect(page.getByRole('textbox', { name: `상태 ${statuses.length + 1} 이름` })).toHaveCount(0)
    await expect(page.getByRole('textbox', { name: '상태 1 이름' })).toHaveValue(statuses[0].name)
    await expect(page.locator('[aria-live="polite"]').filter({ hasText: '저장하면 보드의 열이' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: '저장', exact: true })).toBeDisabled()
    await expect(revert).toBeDisabled()
  })

  test('범주 도움말은 «완료 판정은 상태 이름이 아니라 범주로 합니다.» (§7)', async ({ page }) => {
    await gotoSurface(page, 'project-settings')
    await openTab(page, '상태')
    await expect(page.getByText('완료 판정은 상태 이름이 아니라 범주로 합니다.', { exact: true })).toBeVisible()
  })
})

test.describe('프로젝트 설정 — 나머지 탭 (저장된 값이 그대로 보인다)', () => {
  test.use({ role: 'lead' })

  test('워크플로 — 전이 수 · 표 · 전이 상세(시작/도착 · 세 칸)가 서고, «전이 추가» 뒤 «저장» 은 먼저 영향을 보여 준다(취소하면 그대로)', async ({ page, api, me }) => {
    const wf = await api.lead.ok('GET', `/api/projects/${me!.projectId}/workflow`)
    const names = new Map<string, string>(wf.statuses.map((s: { id: string; name: string }) => [s.id, s.name]))
    await gotoSurface(page, 'project-settings')
    await openTab(page, '워크플로')
    await expect(page.getByText(`전이 ${wf.transitions.length}개`, { exact: true })).toBeVisible()
    for (const h of ['이름', '시작', '도착', '옮길 수 있는 사람', '채워져야 하는 것', '옮긴 뒤 할 일']) {
      await expect(page.getByRole('columnheader', { name: h, exact: true })).toBeVisible()
    }
    const t0 = wf.transitions[0]
    await expect(page.getByRole('textbox', { name: '전이 1 이름' })).toHaveValue(t0.name)
    await page.getByRole('row').filter({ has: page.getByRole('textbox', { name: '전이 1 이름' }) }).getByRole('cell').nth(1).click()
    await expect(page.getByRole('heading', { level: 3, name: `'${t0.name}' 상세` })).toBeVisible()
    await expect(page.getByLabel('시작 상태').locator('option:checked')).toHaveText(names.get(t0.fromStatusId)!)
    await expect(page.getByLabel('도착 상태').locator('option:checked')).toHaveText(names.get(t0.toStatusId)!)
    const detail = page.getByRole('group', { name: '전이 상세' })
    await expect(detail.getByRole('button', { name: '옮길 수 있는 사람', exact: true })).toHaveAttribute('aria-pressed', 'true')
    await detail.getByRole('button', { name: '채워져야 하는 것', exact: true }).click()
    await expect(page.getByText('채워지지 않으면 옮기기가 막힙니다.', { exact: true })).toBeVisible()
    await detail.getByRole('button', { name: '옮긴 뒤 할 일', exact: true }).click()
    await expect(page.getByText('실패하면 상태도 옮겨지지 않습니다.', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: '닫기', exact: true }).click()

    const save = page.getByRole('button', { name: '저장', exact: true })
    await expect(save).toBeDisabled()
    await page.getByRole('button', { name: '전이 추가', exact: true }).click()
    await expect(page.getByText(`전이 ${wf.transitions.length + 1}개`, { exact: true })).toBeVisible()
    await save.click()
    const impact = page.getByRole('dialog', { name: '저장 전 영향' })
    await expect(impact.getByRole('heading', { name: '저장하면 이렇게 됩니다' })).toBeVisible()
    await impact.getByRole('button', { name: '취소', exact: true }).click()
    await expect(impact).toHaveCount(0)
    expect((await api.lead.ok('GET', `/api/projects/${me!.projectId}/workflow`)).transitions).toHaveLength(wf.transitions.length)
  })

  test('이슈 타입 — 타입마다 이름 · 레벨 · 끄기가 있고, «타입 추가» 에 키나 이름이 없으면 «키와 이름을 모두 적어야 합니다.»', async ({ page, api, me }) => {
    const types = await api.lead.ok<Array<{ key: string; name: string; active: boolean }>>('GET', `/api/projects/${me!.projectId}/issue-types`)
    await gotoSurface(page, 'project-settings')
    await openTab(page, '이슈 타입')
    for (const t of types) {
      await expect(page.getByRole('textbox', { name: `${t.key} 이름`, exact: true })).toHaveValue(t.name)
      await expect(page.getByRole('button', { name: `${t.name} ${t.active ? '끄기' : '켜기'}`, exact: true })).toBeVisible()
    }
    await page.getByRole('button', { name: '타입 추가', exact: true }).click()
    await page.getByLabel('이름', { exact: true }).fill('키 없는 타입')
    await page.getByRole('button', { name: '만들기', exact: true }).click()
    await expect(page.getByText('키와 이름을 모두 적어야 합니다.', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: '취소', exact: true }).click()
    await expect(page.getByRole('button', { name: '타입 추가', exact: true })).toBeVisible()
  })

  test('필드 — «필드 추가» 에 이름이 없으면 «필드 이름을 적어야 합니다.», 선택 · 다중 선택이면 선택지 칸이 생긴다', async ({ page, api, me }) => {
    const types = await api.lead.ok<Array<{ name: string }>>('GET', `/api/projects/${me!.projectId}/issue-types`)
    await gotoSurface(page, 'project-settings')
    await openTab(page, '필드')
    await page.getByRole('button', { name: '필드 추가', exact: true }).click()
    await expect(page.getByLabel('선택지 (쉼표로 구분)')).toHaveCount(0)
    // 고르기의 이름은 «타입» 하나다 — 고른 값이 이름에 붙지 않는다(§8).
    await page.getByRole('combobox', { name: '타입', exact: true }).selectOption({ label: '선택' })
    await expect(page.getByRole('combobox', { name: '타입', exact: true })).toHaveValue('select')
    await expect(page.getByLabel('선택지 (쉼표로 구분)')).toBeVisible()
    for (const t of types) await expect(page.getByRole('checkbox', { name: t.name, exact: true })).toBeVisible()
    await page.getByRole('button', { name: '만들기', exact: true }).click()
    await expect(page.getByText('필드 이름을 적어야 합니다.', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: '취소', exact: true }).click()
  })

  test('화면 배치 — 타입마다 칸 목록, 제목 · 설명은 «항상 보임», 나머지는 숨김 칸과 위로/아래로', async ({ page, api, me }) => {
    const types = await api.lead.ok<Array<{ key: string; name: string }>>('GET', `/api/projects/${me!.projectId}/issue-types`)
    await gotoSurface(page, 'project-settings')
    await openTab(page, '화면 배치')
    const group = page.getByRole('group', { name: '이슈 타입' })
    await expect(group.getByRole('button')).toHaveText(types.map((t) => t.name))
    await expect(group.getByRole('button', { name: types[0].name, exact: true })).toHaveAttribute('aria-pressed', 'true')
    for (const label of ['제목', '설명']) {
      await expect(page.getByRole('listitem').filter({ has: page.getByRole('button', { name: `${label} 위로`, exact: true }) })).toContainText('항상 보임')
    }
    // 줄마다 «숨김» 이 있다 — 이름에 그 칸의 이름이 붙는다(§8).
    await expect(page.getByRole('checkbox', { name: '크기 숨김', exact: true })).toBeVisible()
    await expect(page.getByRole('checkbox', { name: '숨김', exact: true })).toHaveCount(0)
    await group.getByRole('button', { name: types[1].name, exact: true }).click()
    await expect(group.getByRole('button', { name: types[1].name, exact: true })).toHaveAttribute('aria-pressed', 'true')
  })

  test('보드 — 묶는 기준 · 상태별 상한 · 카드 표시 필드가 저장된 보드 설정 그대로다', async ({ page, api, me }) => {
    const cfg = await api.lead.ok('GET', `/api/projects/${me!.projectId}/board-config`)
    const statuses = await api.lead.statuses()
    const LANE: Record<string, string> = { epic: '에픽', assignee: '담당', priority: '우선순위', none: '없음' }
    const CARD: Record<string, string> = { type: '타입', assignee: '담당', size: '크기', priority: '우선순위', labels: '라벨', due: '마감', epic: '에픽 칩', component: '컴포넌트' }
    await gotoSurface(page, 'project-settings')
    await openTab(page, '보드')
    await expect(page.getByRole('group', { name: '카드를 묶는 기준' }).getByRole('button', { name: LANE[cfg.swimlaneBy], exact: true }))
      .toHaveAttribute('aria-pressed', 'true')
    for (const s of statuses) {
      await expect(page.getByRole('spinbutton', { name: `${s.name} WIP 상한` })).toHaveValue(cfg.wipLimits[s.id] ? String(cfg.wipLimits[s.id]) : '')
    }
    for (const [id, label] of Object.entries(CARD)) {
      const box = page.getByRole('checkbox', { name: label, exact: true })
      if (cfg.cardFields.includes(id)) await expect(box).toBeChecked()
      else await expect(box).not.toBeChecked()
    }
    await expect(page.getByText('비우면 제한이 없습니다. 넘겨도 경고만 합니다.', { exact: true })).toBeVisible()
    await expect(page.getByText('제목과 키는 항상 보입니다.', { exact: true })).toBeVisible()
  })

  test('권한 — 행위 × 역할 표가 지금 스킴 그대로이고, 관리자 칸은 «잠김», 회색 세 줄은 모든 역할이 «우회 불가»', async ({ page, api, me }) => {
    const { grants } = await api.lead.ok('GET', `/api/projects/${me!.projectId}/permission-scheme`)
    const rows: Array<[string, string[]]> = [
      ['이슈 생성, 편집', ['issue_create', 'issue_edit']], ['이슈 삭제', ['issue_delete']], ['상태 전이', ['issue_transition']],
      ['코멘트', ['comment_create']], ['스프린트 생성, 닫기', ['sprint_manage']], ['프로젝트 설정 변경', ['workflow_edit']],
      ['팀 문서 승격 승인', ['doc_approve']],
    ]
    await gotoSurface(page, 'project-settings')
    await openTab(page, '권한')
    for (const [label, keys] of rows) {
      const row = page.getByRole('row').filter({ has: page.getByRole('cell', { name: label, exact: true }) })
      await expect(row.getByText('잠김', { exact: true })).toBeVisible()
      for (const [role, roleLabel] of [['lead', '팀장'], ['member', '팀원']] as const) {
        const box = page.getByRole('checkbox', { name: `${roleLabel}: ${label}`, exact: true })
        const on = keys.every((k) => (grants[k] ?? []).includes(role))
        if (on) await expect(box).toBeChecked()
        else await expect(box).not.toBeChecked()
      }
    }
    for (const label of ['계획 승인', '되돌릴 수 없는 명령', 'AI 의 공유 상태 변경']) {
      const row = page.getByRole('row').filter({ has: page.getByRole('cell', { name: label, exact: true }) })
      await expect(row.getByRole('cell', { name: '우회 불가', exact: true })).toHaveCount(3)
      await expect(row.getByRole('checkbox')).toHaveCount(0)
    }
    await expect(page.getByText('회색 세 줄은 역할과 상관없이 늘 사람이 눌러야 합니다.', { exact: true })).toBeVisible()
  })

  test('알림 — 이벤트 × 수신자 표의 칸은 화면이 아는 이벤트 이름으로 저장된 값을 그린다', async ({ page, api, me }) => {
    const { routes } = await api.lead.ok('GET', `/api/projects/${me!.projectId}/notification-scheme`)
    await gotoSurface(page, 'project-settings')
    await openTab(page, '알림')
    const events: Array<[string, string]> = [['issue.created', '이슈 생성'], ['issue.transitioned', '상태 전이'], ['issue.commented', '코멘트'], ['issue.assigned', '담당 변경']]
    for (const [id, label] of events) {
      for (const [who, whoLabel] of [['assignee', '담당자'], ['watchers', '지켜보는 사람']] as const) {
        const box = page.getByRole('checkbox', { name: `${label}: ${whoLabel}`, exact: true })
        if ((routes[id] ?? []).includes(who)) await expect(box).toBeChecked()
        else await expect(box).not.toBeChecked()
      }
    }
    await expect(page.getByText(`여기서 정한 것이 '나를 기다리는 것'에 뜹니다.`, { exact: true })).toBeVisible()
  })

  /*
   * 2026-10-24 고침(서버 — 스택 재빌드 뒤 초록). 예전에는 프로젝트 생성·시드가 `assigned` · `transitioned` · `comment_added` ·
   * `mentioned` 를 넣고 화면 표는 `issue.assigned` … 를 읽어, 시드 프로젝트의 «담당 변경 — 담당자» 가 꺼져 보였다.
   * 이벤트 이름은 contracts `NOTIFICATION_EVENTS` 한 벌이고, 옛 이름은 서버가 읽을 때 접어 고쳐 적는다(`operation.service.ts`).
   */
  test('저장된 알림 스킴이 표에 그대로 보인다 — 서버가 «담당이 바뀌면 담당자» 로 두었으면 그 칸이 켜져 있다 · 옛 이름은 오지 않는다', async ({ page, api, me }) => {
    const { routes } = await api.lead.ok('GET', `/api/projects/${me!.projectId}/notification-scheme`)
    for (const legacy of ['assigned', 'transitioned', 'comment_added', 'mentioned']) expect(Object.keys(routes)).not.toContain(legacy)
    const assigned: string[] = routes['issue.assigned'] ?? []
    await gotoSurface(page, 'project-settings')
    await openTab(page, '알림')
    for (const [who, whoLabel] of [['assignee', '담당자'], ['reporter', '보고자'], ['watchers', '지켜보는 사람']] as const) {
      const box = page.getByRole('checkbox', { name: `담당 변경: ${whoLabel}`, exact: true })
      if (assigned.includes(who)) await expect(box).toBeChecked()
      else await expect(box).not.toBeChecked()
    }
  })

  test('자동화 — «규칙 추가» 는 이름 · 코멘트가 비면 무엇이 빠졌는지 말하고, 꺼진 채로 만들어진다고 미리 말한다', async ({ page }) => {
    await gotoSurface(page, 'project-settings')
    await openTab(page, '자동화')
    await expect(page.getByText('이슈가 생기거나 상태가 바뀔 때')).toBeVisible()
    await page.getByRole('button', { name: '규칙 추가', exact: true }).click()
    await expect(page.getByLabel('언제').getByRole('option')).toHaveText(['이슈가 생겼을 때', '상태가 바뀌었을 때'])
    await expect(page.getByLabel('무엇을').getByRole('option')).toHaveText(['필드 값 바꾸기', '코멘트 남기기'])
    await expect(page.getByText(`꺼진 채로 만들어집니다. '시험 실행'으로 영향을 본 뒤 켜세요.`, { exact: true })).toBeVisible()
    await page.getByRole('button', { name: '만들기', exact: true }).click()
    await expect(page.getByText('규칙 이름을 적으세요.', { exact: true })).toBeVisible()
    await page.getByLabel('이름', { exact: true }).fill('만들지 않을 규칙')
    await page.getByLabel('무엇을').selectOption({ label: '코멘트 남기기' })
    await expect(page.getByLabel('어느 필드')).toHaveCount(0)
    await page.getByRole('button', { name: '만들기', exact: true }).click()
    await expect(page.getByText('남길 코멘트를 적으세요.', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: '취소', exact: true }).click()
    await expect(page.getByLabel('언제')).toHaveCount(0)
  })

  test('컴포넌트 — «컴포넌트 추가» 에 이름이 없으면 «컴포넌트 이름을 적어야 합니다.»', async ({ page }) => {
    await gotoSurface(page, 'project-settings')
    await openTab(page, '컴포넌트')
    await page.getByRole('button', { name: '컴포넌트 추가', exact: true }).click()
    // 새 컴포넌트의 고르기 이름은 «기본 담당» 하나다 — 줄마다의 고르기는 «<이름> 기본 담당».
    await expect(page.getByRole('combobox', { name: '기본 담당', exact: true }).getByRole('option', { name: '없음', exact: true })).toHaveCount(1)
    await page.getByRole('button', { name: '만들기', exact: true }).click()
    await expect(page.getByText('컴포넌트 이름을 적어야 합니다.', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: '취소', exact: true }).click()
  })

  test('MCP — 팀 공용 등록은 http 만 고를 수 있고, 이름 · 주소가 있어야 «등록» 이 눌리며, 헤더 모양이 틀리면 보내기 전에 막는다 (AGENTS.md MCP)', async ({ page }) => {
    let posted = false
    page.on('request', (r) => { if (r.method() === 'POST' && /\/mcp-servers$/.test(new URL(r.url()).pathname)) posted = true })
    await gotoSurface(page, 'project-settings')
    await openTab(page, 'MCP')
    await page.getByRole('button', { name: '서버 추가', exact: true }).click()
    await expect(page.getByLabel('연결 방식').getByRole('option')).toHaveText(['http'])
    const register = page.getByRole('button', { name: '등록', exact: true })
    await expect(register).toBeDisabled()
    await page.getByLabel('이름', { exact: true }).fill('g3-shape')
    await expect(register).toBeDisabled()
    await page.getByLabel('주소', { exact: true }).fill('https://mcp-shape.invalid/mcp')
    await expect(register).toBeEnabled()
    await page.getByLabel(/^헤더/).fill('모양이 틀린 줄')
    await register.click()
    await expect(page.getByText(`'모양이 틀린 줄'은 '이름=값' 모양이 아닙니다.`, { exact: true })).toBeVisible()
    expect(posted).toBe(false)
    await page.getByRole('button', { name: '취소', exact: true }).click()
  })
})
