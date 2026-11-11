import { createHmac } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { request, type Page } from '@playwright/test'
import { API_DIRECT, expect, expectAnnounced, gotoSurface, test, WaggleApi } from './fixtures.ts'
import { composer, openSession, pane, paneToggle } from './helpers/g4.ts'

/**
 * 코드 저장소 연동 (F-16) — `project-settings` «코드 저장소» 탭(`src/screens/code-repos.tsx`) ·
 * `issue` «개발» 절(`src/components/code-refs.tsx`).
 *
 * **전역 시험이다.** 저장소를 연결하면 그 프로젝트의 모든 이슈 한 장에 «개발» 절이 선다 — 다른 시험이 보는 화면이
 * 바뀐다. 그래서 하나씩 돌고, 끝에 연결을 전부 해제한다.
 *
 * 출처 → 시험 (기획서 `docs-v2/06-screens/code-repo.md`)
 *  - §9 R-134 틀린 토큰 → 사유 · 칸이 닫히지 않는다 / 연결 → 목록 · 웹훅 안내 / «닫기» 뒤 비밀 값 없음   → 「연결」 1 · 2
 *  - §7 «저장소는 «조직/저장소» 모양으로 적습니다.»                                                  → 「연결」 1
 *  - §9 R-134 «비밀 값 새로 받기» · «토큰 바꾸기» · «연결 해제» → «해제»                             → 「연결」 3 · 「해제」
 *  - §9 R-137 «지금 맞추기» → «맞추는 중입니다.» → 맞춘 때 / 못 닿으면 사유                          → 「맞추기」
 *  - §9 R-136 «머지되면» 고르기 — 저장되고 다시 열어도 그 값                                         → 「옮길 상태」
 *  - §9 R-135 웹훅 → «개발» 절 → 상태·검사·링크 → «연결 끊기» · §5 empty                              → 「개발 절」 1 · 2
 *  - §5 «연결돼 있지 않으면 절을 그리지 않는다»                                                       → 「개발 절」 3
 *  - §8 키보드 — «저장소 연결» 에서 Tab · Enter 로 «연결» 까지                                        → 「연결」 2
 *
 * 가짜 호스트는 이 시험이 띄운다 — 서버가 GitHub 을 부르는 길(연결 확인 · 맞추기)을 진짜 호스트 없이 본다.
 * 스택(컨테이너)은 `host.docker.internal` 로 여기 닿는다(서버 E2E `apps/server/test/repo.e2e.mjs` 와 같은 방식).
 *
 * 자동화하지 못한 것
 *  - 호스트의 PR 화면으로 **실제로 나가는 것** — 링크의 주소와 새 창 속성만 본다(가짜 주소라 열 곳이 없다).
 *  - «복사» 가 클립보드에 넣는 것 — 단추가 있는지와 값이 보이는지만 본다(브라우저 권한 대화상자가 뜬다).
 */

test.use({ role: 'lead' })

const fake = { token: '', routes: new Map<string, unknown>() }
let host: Server
let hostBase = ''

test.beforeAll(async () => {
  host = createServer((req, res) => {
    const path = (req.url ?? '').split('?')[0]!
    const given = String(req.headers.authorization ?? '').replace(/^Bearer /, '')
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' })
      res.end(JSON.stringify(body))
    }
    if (given !== fake.token) return send(401, { message: 'Bad credentials' })
    return fake.routes.has(path) ? send(200, fake.routes.get(path)) : send(404, { message: 'Not Found' })
  })
  await new Promise<void>((resolve) => host.listen(0, '0.0.0.0', resolve))
  hostBase = `http://${process.env.WAGGLE_E2E_HOST_FROM_STACK ?? 'host.docker.internal'}:${(host.address() as AddressInfo).port}`
})

test.afterAll(async ({ sessions }, info) => {
  // 남겨 두면 다른 시험의 이슈 화면에 «개발» 절이 서고, worker 가 죽은 포트를 주기적으로 두드린다
  const req = await request.newContext({ baseURL: info.project.use.baseURL })
  try {
    const lead = new WaggleApi(req, sessions.lead)
    for (const r of await lead.ok<Array<{ id: string }>>('GET', `/api/projects/${sessions.lead.projectId}/repos`)) {
      await lead.call('DELETE', `/api/repos/${r.id}`)
    }
  } finally {
    await req.dispose()
    await new Promise<void>((resolve) => host.close(() => resolve()))
  }
})

/** 가짜 호스트에 저장소 하나를 세운다 — 이름은 시험마다 다르다. */
function stage(tag: string) {
  const repo = `acme/app-${tag}`
  fake.token = `tok-${tag}`
  fake.routes.clear()
  fake.routes.set(`/gh/repos/${repo}`, { full_name: repo, default_branch: 'main', html_url: `https://github.example/${repo}` })
  for (const list of ['pulls', 'branches', 'commits']) fake.routes.set(`/gh/repos/${repo}/${list}`, [])
  return { repo, baseUrl: `${hostBase}/gh`, token: fake.token }
}

interface Conn { id: string; repo: string; hookPath: string; hookSecret: string }

const connectByApi = (lead: WaggleApi, s: ReturnType<typeof stage>) =>
  lead.ok<Conn>('POST', `/api/projects/${lead.session!.projectId}/repos`, { provider: 'github', baseUrl: s.baseUrl, repo: s.repo, token: s.token })

/** 호스트가 보내는 것처럼 — 받은 글자 그대로에 서명해서. */
async function githubHook(conn: Conn, event: string, payload: unknown): Promise<number> {
  const raw = JSON.stringify(payload)
  const res = await fetch(`${API_DIRECT}${conn.hookPath}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json', 'x-github-event': event,
      'x-hub-signature-256': `sha256=${createHmac('sha256', conn.hookSecret).update(raw).digest('hex')}`,
    },
    body: raw,
  })
  return res.status
}

const pull = (repo: string, number: number, over: Record<string, unknown> = {}) => ({
  number, title: `PR ${number}`, body: '', html_url: `https://github.example/${repo}/pull/${number}`,
  state: 'open', draft: false, merged_at: null, updated_at: new Date().toISOString(),
  user: { login: 'kim' }, head: { ref: `branch-${number}`, sha: `sha-${number}` }, ...over,
})

async function openTab(page: Page) {
  await gotoSurface(page, 'project-settings')
  await page.getByRole('tablist', { name: '설정 탭' }).getByRole('tab', { name: '코드 저장소', exact: true }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('코드 저장소')
}

const row = (page: Page, repo: string) => page.getByRole('listitem').filter({ hasText: repo })

test.describe('코드 저장소 — 연결', () => {
  test('틀린 토큰이면 사유가 뜨고 칸이 닫히지 않는다 — 이름 모양은 보내기 전에 말한다 (R-134)', async ({ page, tag }) => {
    const s = stage(tag)
    await openTab(page)
    await page.getByRole('button', { name: '저장소 연결', exact: true }).click()

    await page.getByLabel('주소', { exact: true }).fill(s.baseUrl)
    await page.getByLabel('저장소', { exact: true }).fill('슬래시없음')
    await page.getByLabel('읽기 토큰', { exact: true }).fill('nope')
    await page.getByRole('button', { name: '연결', exact: true }).click()
    await expect(page.getByRole('alert').filter({ hasText: '저장소는 «조직/저장소» 모양으로 적습니다.' })).toBeVisible()

    await page.getByLabel('저장소', { exact: true }).fill(s.repo)
    await page.getByRole('button', { name: '연결', exact: true }).click()
    await expectAnnounced(page, /저장소가 토큰을 받아 주지 않았습니다\(401\) — 토큰을 확인하세요\./)
    // 고칠 칸이 그대로 있다 — 적은 값도
    await expect(page.getByLabel('저장소', { exact: true })).toHaveValue(s.repo)
    await expect(page.getByLabel('읽기 토큰', { exact: true })).toHaveValue('nope')
    await expect(row(page, s.repo)).toHaveCount(0)
  })

  test('키보드만으로 연결한다 — 목록에 서고, 웹훅 비밀 값은 «닫기» 뒤에 다시 보이지 않는다 (R-134 · §8)', async ({ page, tag }) => {
    const s = stage(tag)
    await openTab(page)
    await page.getByRole('button', { name: '저장소 연결', exact: true }).focus()
    await page.keyboard.press('Enter')

    // 칸을 열면 첫 칸(호스트)에 초점이 선다 — 거기서 Tab 으로 내려간다
    await expect(page.getByRole('combobox', { name: '호스트' })).toBeFocused()
    await page.keyboard.press('Tab')
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.type(s.baseUrl)
    await page.keyboard.press('Tab')
    await page.keyboard.type(s.repo)
    await page.keyboard.press('Tab')
    await page.keyboard.type(s.token)
    await page.keyboard.press('Enter')

    await expectAnnounced(page, `«${s.repo}» 를 연결했습니다.`)
    const line = row(page, s.repo)
    await expect(line).toContainText('GitHub')
    await expect(line).toContainText('기본 브랜치 main')
    // 토큰은 어디에도 없다
    await expect(page.getByText(s.token)).toHaveCount(0)

    const guide = page.getByRole('region', { name: '웹훅' })
    await expect(guide).toContainText('웹훅을 걸면 바로 반영됩니다. 걸지 않아도 주기적으로 끌어옵니다.')
    await expect(guide).toContainText('/api/hooks/repo/')
    await expect(guide).toContainText('비밀 값은 지금만 보입니다.')
    await expect(guide.getByRole('button', { name: '복사', exact: true })).toHaveCount(2)
    await guide.getByRole('button', { name: '닫기', exact: true }).click()
    await expect(guide).toHaveCount(0)

    // 다시 열어도 비밀 값은 없다 — 목록만 선다
    await openTab(page)
    await expect(row(page, s.repo)).toBeVisible()
    await expect(page.getByRole('region', { name: '웹훅' })).toHaveCount(0)
  })

  test('«연결 확인» · «비밀 값 새로 받기» · «토큰 바꾸기» (R-134 · R-137)', async ({ page, api, tag }) => {
    const s = stage(tag)
    const conn = await connectByApi(api.lead, s)
    await openTab(page)
    const line = row(page, s.repo)

    await line.getByRole('button', { name: '연결 확인', exact: true }).click()
    await expectAnnounced(page, `연결을 확인했습니다 — ${s.repo} · 기본 브랜치 main`)

    await line.getByRole('button', { name: '비밀 값 새로 받기', exact: true }).click()
    await expectAnnounced(page, '비밀 값을 새로 만들었습니다.')
    const guide = page.getByRole('region', { name: '웹훅' })
    await expect(guide).toBeVisible()
    await expect(guide).not.toContainText(conn.hookSecret)
    expect(await githubHook(conn, 'ping', {})).toBe(401) // 옛 값은 그 순간부터 거절된다

    // 닿지 않는 토큰으로는 바뀌지 않는다 — 칸이 남는다
    await line.getByRole('button', { name: '토큰 바꾸기', exact: true }).click()
    await line.getByLabel('읽기 토큰', { exact: true }).fill('still-wrong')
    await line.getByRole('button', { name: '바꾸기', exact: true }).click()
    await expectAnnounced(page, /토큰을 확인하세요/)
    await expect(line.getByLabel('읽기 토큰', { exact: true })).toBeVisible()
    await line.getByLabel('읽기 토큰', { exact: true }).fill(s.token)
    await line.getByRole('button', { name: '바꾸기', exact: true }).click()
    await expectAnnounced(page, '토큰을 바꿨습니다.')
    await expect(line.getByLabel('읽기 토큰', { exact: true })).toHaveCount(0)
  })
})

test.describe('코드 저장소 — 맞추기 · 옮길 상태', () => {
  test('«지금 맞추기» — 맞추는 중이 보이고 맞춘 때가 선다. 못 닿으면 사유가 그 줄에 뜬다 (R-137)', async ({ page, api, tag }) => {
    const s = stage(tag)
    await connectByApi(api.lead, s)
    await openTab(page)
    const line = row(page, s.repo)
    // 연결 직후의 첫 끌어오기가 끝날 때까지
    await expect(line).toContainText('마지막으로 맞춘 때', { timeout: 30_000 })

    await line.getByRole('button', { name: '지금 맞추기', exact: true }).click()
    await expectAnnounced(page, '맞추기를 시작했습니다.')
    await expect(line).toContainText('마지막으로 맞춘 때', { timeout: 30_000 })

    // 호스트가 토큰을 거절하기 시작한다
    fake.token = `rotated-${tag}`
    await line.getByRole('button', { name: '지금 맞추기', exact: true }).click()
    await expect(line).toContainText('저장소가 토큰을 받아 주지 않았습니다(401) — 토큰을 확인하세요.', { timeout: 30_000 })
    await line.getByRole('button', { name: '연결 확인', exact: true }).click()
    await expect(page.getByRole('alert').filter({ hasText: /토큰을 확인하세요/ })).toBeVisible()
  })

  test('«머지되면» 을 «옮기지 않음» 으로 — 고르면 저장되고 다시 열어도 그 값이다 (R-136)', async ({ page, api, tag }) => {
    const s = stage(tag)
    const conn = await connectByApi(api.lead, s)
    await openTab(page)
    const line = row(page, s.repo)

    const onOpen = line.getByRole('combobox', { name: 'PR 이 열리면' })
    const onMerge = line.getByRole('combobox', { name: '머지되면' })
    await expect(onOpen).toHaveValue('auto')
    // 선택지의 상태는 프로젝트가 정한 집합에서 온다 — 이름을 박지 않는다(A-13)
    const statuses: Array<{ id: string; name: string }> = await api.lead.statuses()
    for (const st of statuses) await expect(onMerge.getByRole('option', { name: st.name, exact: true })).toBeAttached()

    await onMerge.selectOption('off')
    await expectAnnounced(page, '저장했습니다.')
    await openTab(page)
    await expect(row(page, s.repo).getByRole('combobox', { name: '머지되면' })).toHaveValue('off')

    // 설정이 보드를 바꾼다 — 머지돼도 이슈는 «진행 중» 범주에 남는다
    const it = await api.member.createIssue({ type: 'task', title: `옮기지 않음 ${tag}` })
    const pr = pull(s.repo, 31, { title: `${it.key} 옮기지 않음` })
    expect(await githubHook(conn, 'pull_request', { action: 'opened', pull_request: pr })).toBe(200)
    expect(await githubHook(conn, 'pull_request', { action: 'closed', pull_request: { ...pr, state: 'closed', merged: true, merged_at: new Date().toISOString() } })).toBe(200)
    const now = await api.member.ok<{ statusId: string }>('GET', `/api/issues/${it.id}`)
    expect(statuses.find((st) => st.id === now.statusId)).toMatchObject({ category: 'doing' })
  })
})

test.describe('코드 저장소 — 이슈 한 장의 «개발» 절', () => {
  const open = (page: Page, key: string) => gotoSurface(page, 'issue', { key })
  const dev = (page: Page) => page.locator('[data-section="dev"]')
  const nav = (page: Page) => page.getByRole('navigation', { name: '이슈 내용' })

  test('붙은 것이 없으면 안내 한 줄 — 웹훅이 오면 PR · 브랜치 · 커밋이 선다 (R-135)', async ({ page, api, tag }) => {
    const s = stage(tag)
    const conn = await connectByApi(api.lead, s)
    const it = await api.member.createIssue({ type: 'task', title: `개발 절 ${tag}` })

    await open(page, it.key)
    await expect(nav(page).getByRole('button', { name: /^개발/ })).toBeVisible()
    await expect(page.getByRole('heading', { level: 2, name: '개발', exact: true })).toBeAttached()
    await expect(dev(page)).toContainText('이슈 키를 브랜치 이름이나 PR 제목에 적으면 여기 붙습니다.')

    const pr = pull(s.repo, 41, { title: `${it.key} 로그인 폼 검증`, head: { ref: `feature/${it.key.toLowerCase()}-login`, sha: `sha-41-${tag}` } })
    expect(await githubHook(conn, 'pull_request', { action: 'opened', pull_request: pr })).toBe(200)
    expect(await githubHook(conn, 'push', {
      ref: `refs/heads/feature/${it.key.toLowerCase()}-login`, after: `sha-41-${tag}`, repository: { html_url: `https://github.example/${s.repo}` },
      commits: [{ id: `c0ffee1${tag}`, message: `${it.key} 검증 규칙 정리`, url: `https://github.example/${s.repo}/commit/c0ffee1`, timestamp: new Date().toISOString(), author: { username: 'kim' } }],
    })).toBe(200)
    expect(await githubHook(conn, 'check_suite', { check_suite: { head_sha: `sha-41-${tag}`, status: 'completed', conclusion: 'failure' } })).toBe(200)

    // 열어 둔 화면이 따라온다(SSE) — 못 따라오면 다시 연다
    const line = dev(page).getByRole('listitem').filter({ hasText: 'PR #41' })
    await expect(line).toBeVisible({ timeout: 15_000 }).catch(() => open(page, it.key))
    await expect(line).toBeVisible()

    // 상태와 검사는 글자가 말한다 — 색만으로 가르지 않는다(§8)
    await expect(line).toContainText('열림')
    await expect(line).toContainText('검사 실패')
    await expect(line).toContainText('kim')
    const link = line.getByRole('link', { name: `${it.key} 로그인 폼 검증` })
    await expect(link).toHaveAttribute('href', `https://github.example/${s.repo}/pull/41`)
    await expect(link).toHaveAttribute('target', '_blank')
    await expect(link).toHaveAttribute('rel', 'noreferrer')

    await expect(dev(page).getByRole('listitem').filter({ hasText: '브랜치' })).toContainText(`feature/${it.key.toLowerCase()}-login`)
    await expect(dev(page).getByRole('listitem').filter({ hasText: '커밋' })).toContainText(`${it.key} 검증 규칙 정리`)
    await expect(nav(page).getByRole('button', { name: /^개발/ })).toContainText('3')

    // PR 이 열렸으니 이슈가 «진행 중» 범주로 갔고, 활동에는 «코드 저장소» 가 옮긴 것으로 남는다(R-136)
    await expect(page.locator('[data-section="activity"]')).toContainText('코드 저장소 · PR #41')
  })

  test('«연결 끊기» — 그 줄이 사라지고 같은 사건이 다시 와도 붙지 않는다. 못 옮긴 사유가 그 줄에 뜬다 (R-135 · R-136)', async ({ page, api, tag }) => {
    const s = stage(tag)
    const conn = await connectByApi(api.lead, s)
    const it = await api.member.createIssue({ type: 'task', title: `연결 끊기 ${tag}` })
    const first = pull(s.repo, 51, { title: `${it.key} 첫 PR` })
    const second = pull(s.repo, 52, { title: `${it.key} 둘째 PR` })
    await githubHook(conn, 'pull_request', { action: 'opened', pull_request: first })
    await githubHook(conn, 'pull_request', { action: 'opened', pull_request: second })
    // 둘째가 열려 있는 채로 첫째가 머지된다 — 옮기지 못하고 사유가 남는다
    await githubHook(conn, 'pull_request', { action: 'closed', pull_request: { ...first, state: 'closed', merged: true, merged_at: new Date().toISOString() } })

    await open(page, it.key)
    const merged = dev(page).getByRole('listitem').filter({ hasText: 'PR #51' })
    await expect(merged).toContainText('머지됨')
    await expect(merged).toContainText('옮기지 못했습니다 — 같은 이슈의 다른 PR 이 아직 열려 있습니다.')

    // 줄마다 이름이 다른 단추 — 키보드로 누른다
    await dev(page).getByRole('button', { name: 'PR #52 연결 끊기', exact: true }).focus()
    await page.keyboard.press('Enter')
    await expectAnnounced(page, '연결을 끊었습니다.')
    await expect(dev(page).getByRole('listitem').filter({ hasText: 'PR #52' })).toHaveCount(0)

    await githubHook(conn, 'pull_request', { action: 'edited', pull_request: second })
    await open(page, it.key)
    await expect(dev(page).getByRole('listitem').filter({ hasText: 'PR #51' })).toBeVisible()
    await expect(dev(page).getByRole('listitem').filter({ hasText: 'PR #52' })).toHaveCount(0)
  })
})

test.describe('코드 저장소 — 팀 문서에 비춰 보기', () => {
  /* 기획서 `code-repo.md` §10 (R-139) — PR 의 변경을 팀 문서와 견주고, 지적마다 근거를 단다. 결과는 Waggle 안에만 남는다. */
  test('PR 줄에서 누르면 지적과 근거가 그 줄 아래에 선다 — 키보드로 근거를 편다 (R-139)', async ({ page, api, tag }) => {
    const s = stage(tag)
    const conn = await connectByApi(api.lead, s)
    const it = await api.member.createIssue({ type: 'task', title: `비춰 보기 ${tag}` })
    const doc = await api.lead.createDoc({ title: `환불 계산 규칙 ${tag}`, state: 'team', content: '# 환불 계산\n\n환불 금액은 결제 금액을 넘지 않는다.' })
    const pr = pull(s.repo, 71, { title: `${it.key} 환불 계산` })
    expect(await githubHook(conn, 'pull_request', { action: 'opened', pull_request: pr })).toBe(200)
    fake.routes.set(`/gh/repos/${s.repo}/pulls/71/files`, [
      { filename: `src/pay/refund-${tag}.ts`, status: 'modified', patch: '@@ -1 +1 @@\n-  return amount\n+  return amount * rate\n' },
      { filename: 'assets/logo.png', status: 'added' },
    ])

    await gotoSurface(page, 'issue', { key: it.key })
    const dev = page.locator('[data-section="dev"]')
    const run = dev.getByRole('button', { name: 'PR #71 팀 문서에 비춰 보기', exact: true })
    await run.focus()
    await page.keyboard.press('Enter')

    const result = dev.getByRole('region', { name: 'PR #71 팀 문서에 비춰 본 결과' })
    await expect(result).toBeVisible({ timeout: 30_000 })
    // 지적은 실린 파일의 것이고, 무게는 글자가 말한다
    await expect(result).toContainText(`src/pay/refund-${tag}.ts`)
    await expect(result.getByText('살펴볼 것').first()).toBeVisible()
    // 조각이 없는 파일은 못 봤다고 말한다
    await expect(result).toContainText('변경이 커서 일부만 봤습니다')
    await expect(result).toContainText('assets/logo.png')

    // 지적마다 근거 — 누르면 그때 원문이 펴진다
    const chip = result.getByRole('button', { name: /^근거 · / }).first()
    await expect(chip).toHaveAttribute('aria-expanded', 'false')
    await chip.focus()
    await page.keyboard.press('Enter')
    await expect(chip).toHaveAttribute('aria-expanded', 'true')

    await expect(result.getByRole('link', { name: '이 결과를 만든 실행' })).toHaveAttribute('href', /#\/trace\?run=/)
    // 한 번 본 뒤에는 단추가 «다시 비춰 보기» 다
    await expect(dev.getByRole('button', { name: 'PR #71 다시 비춰 보기', exact: true })).toBeVisible()

    // 본 뒤에 새 커밋이 올라오면 그렇다고 말한다
    expect(await githubHook(conn, 'pull_request', { action: 'synchronize', pull_request: { ...pr, head: { ref: 'branch-71', sha: `sha-71b-${tag}` }, updated_at: new Date().toISOString() } })).toBe(200)
    // 같은 주소로 다시 가는 것은 새로 읽지 않는다 — 새로 고친다
    await page.reload()
    await expect(page.locator('[data-section="dev"]').getByRole('region', { name: 'PR #71 팀 문서에 비춰 본 결과' })).toContainText('본 뒤에 새 커밋이 올라왔습니다')
    await api.lead.call('DELETE', `/api/docs/${doc.id}`)
  })
})

test.describe('코드 저장소 — 코드에 묻기', () => {
  /* 기획서 `doc-session.md` «코드 저장소도 읽기» (R-140) — 문서 세션의 «맥락» 판에서 켜면 물음과 맞는 저장소의 코드가 근거로 실린다. */
  test('«맥락» 판에서 켜고 물으면 진행 판에 «저장소 코드 …» 가 남고, 답 아래에 코드 근거가 선다 (R-140)', async ({ page, api, tag }) => {
    // 저장소가 여럿이면 앞의 둘만 찾는다 — 앞 시험이 남긴 연결을 치우고 이 시험의 저장소 하나만 둔다
    const pid = api.lead.session!.projectId
    for (const r of await api.lead.ok<Array<{ id: string }>>('GET', `/api/projects/${pid}/repos`)) await api.lead.ok('DELETE', `/api/repos/${r.id}`)
    const s = stage(tag)
    await connectByApi(api.lead, s)
    const file = `src/pay/refund-${tag}.ts`
    const source = 'export function refundAmount(paid: number, rate: number) {\n  return Math.floor(paid * rate)\n}\n'
    fake.routes.set('/gh/search/code', { items: [{ path: file, html_url: `https://github.example/${s.repo}/blob/main/${file}`, text_matches: [{ fragment: 'refundAmount(' }] }] })
    fake.routes.set(`/gh/repos/${s.repo}/contents/${file}`, { encoding: 'base64', size: source.length, content: Buffer.from(source).toString('base64') })

    // 세션은 개인 소유다 — 이 화면의 사람(팀장)이 연다
    const epic = await api.lead.createEpic({ title: `코드에 묻기 에픽 ${tag}` })
    const session = await api.lead.createDocSession({ epicId: epic.id, title: `코드에 묻기 ${tag}` })
    await openSession(page, 'doc-session', session.id, session.title)

    await paneToggle(page, '맥락').click()
    const box = pane(page, '맥락').getByRole('checkbox', { name: '코드 저장소도 읽기' })
    await expect(box).not.toBeChecked()
    await expect(pane(page, '맥락')).toContainText(s.repo)
    // 키보드로 켠다
    await box.focus()
    await page.keyboard.press('Space')
    await expect(box).toBeChecked()

    await composer(page).fill('refundAmount 는 어디서 계산하나요?')
    await page.keyboard.press('Enter')

    await paneToggle(page, '진행').click()
    await expect(pane(page, '진행')).toContainText('저장소 코드 1곳 — «refundAmount» 로 찾음', { timeout: 30_000 })
    // 답 아래 근거 — 그때 읽은 코드가 인용문으로 선다
    await expect(page.getByText(/근거 · export function refundAmount/).first()).toBeVisible({ timeout: 30_000 })
  })

  test('코드 저장소가 연결돼 있지 않으면 «맥락» 판에 그 절이 없다 (§5 · A-17)', async ({ page, api, tag }) => {
    const pid = api.lead.session!.projectId
    for (const r of await api.lead.ok<Array<{ id: string }>>('GET', `/api/projects/${pid}/repos`)) await api.lead.ok('DELETE', `/api/repos/${r.id}`)
    const epic = await api.lead.createEpic({ title: `연결 없음 에픽 ${tag}` })
    const session = await api.lead.createDocSession({ epicId: epic.id, title: `연결 없음 ${tag}` })
    await openSession(page, 'doc-session', session.id, session.title)
    await paneToggle(page, '맥락').click()
    await expect(pane(page, '맥락').getByText('올리면 «정리해 줘» 라고 시킬 수 있습니다.', { exact: true })).toBeVisible()
    await expect(pane(page, '맥락').getByRole('checkbox', { name: '코드 저장소도 읽기' })).toHaveCount(0)
  })
})

test.describe('코드 저장소 — 문서 낡음 감지', () => {
  /*
    기획서 `docs-v2/06-screens/knowledge.md` «낡았을 수 있음» (F-11 · R-138) —
    팀 문서가 가리키는 코드가 기본 브랜치에서 바뀌면 표시가 서고, 읽어 보고 «확인했습니다» 로 내린다.
  */
  test('가리키는 파일이 바뀌면 목록·문서·홈에 서고, «확인했습니다» 로 내린다 (R-138)', async ({ page, api, tag }) => {
    const s = stage(tag)
    const conn = await connectByApi(api.lead, s)
    const path = `apps/server/src/modules/pay/refund-${tag}.service.ts`
    const doc = await api.lead.createDoc({ title: `환불 규칙 ${tag}`, state: 'team', content: `# 환불\n\n규칙은 \`${path}\` 에 있다.` })

    expect(await githubHook(conn, 'push', {
      ref: 'refs/heads/main', after: `m1-${tag}`, compare: `https://github.example/${s.repo}/compare/a...b`,
      repository: { html_url: `https://github.example/${s.repo}` },
      commits: [{ id: `m1-${tag}`, message: '환불 계산 고침', timestamp: new Date().toISOString(), author: { username: 'kim' }, added: [], modified: [path], removed: [] }],
    })).toBe(200)

    // 홈 — 문서를 올린 사람의 «나를 기다리는 것» 에 «변경 확인» 한 줄
    await gotoSurface(page, 'today')
    const waiting = page.locator('[data-waiting-row]').filter({ hasText: `«환불 규칙 ${tag}» 이 가리키는 코드가 바뀌었습니다` })
    await expect(waiting).toBeVisible()
    await expect(waiting).toContainText('변경 확인')

    // 목록 — 그 줄에 글자로 선다(색만으로 말하지 않는다)
    await gotoSurface(page, 'knowledge')
    await expect(page.getByRole('row').filter({ hasText: `환불 규칙 ${tag}` })).toContainText('낡았을 수 있음')

    // 문서 — 무엇이 바뀌었는지와 두 길(고쳐서 저장 · 확인)
    await gotoSurface(page, 'knowledge', { doc: doc.id })
    const notice = page.getByRole('region', { name: '낡았을 수 있음' })
    await expect(notice).toContainText('이 문서가 가리키는 코드가 바뀌었습니다.')
    await expect(notice).toContainText(s.repo)
    await expect(notice).toContainText(path)
    await expect(notice.getByRole('link', { name: '바뀐 내용 보기' })).toHaveAttribute('href', `https://github.example/${s.repo}/compare/a...b`)

    await notice.getByRole('button', { name: '확인했습니다', exact: true }).focus()
    await page.keyboard.press('Enter')
    await expectAnnounced(page, '확인했습니다. 표시를 내렸습니다.')
    await expect(notice).toHaveCount(0)

    await gotoSurface(page, 'knowledge')
    await expect(page.getByRole('row').filter({ hasText: `환불 규칙 ${tag}` })).not.toContainText('낡았을 수 있음')
    await api.lead.call('DELETE', `/api/docs/${doc.id}`)
  })
})

test.describe('코드 저장소 — 해제', () => {
  test('«연결 해제» → «해제» — 목록에서 사라지고, 연결이 하나도 없으면 이슈에 «개발» 절이 없다 (R-134 · §5)', async ({ page, api, tag }) => {
    const pid = api.lead.session!.projectId
    // 이 시험은 «연결이 하나도 없는» 상태를 본다 — 앞 시험이 남긴 것을 먼저 치운다
    for (const r of await api.lead.ok<Array<{ id: string }>>('GET', `/api/projects/${pid}/repos`)) await api.lead.ok('DELETE', `/api/repos/${r.id}`)

    const s = stage(tag)
    const conn = await connectByApi(api.lead, s)
    const it = await api.member.createIssue({ type: 'task', title: `해제 ${tag}` })
    await githubHook(conn, 'pull_request', { action: 'opened', pull_request: pull(s.repo, 61, { title: `${it.key} 해제 전` }) })

    await openTab(page)
    const line = row(page, s.repo)
    await line.getByRole('button', { name: '연결 해제', exact: true }).click()
    await expect(line).toContainText('연결을 해제하면 이슈에 붙어 있던 브랜치·커밋·PR 도 사라집니다.')
    // «취소» 는 아무것도 하지 않는다
    await line.getByRole('button', { name: '취소', exact: true }).click()
    await expect(line).toBeVisible()

    await line.getByRole('button', { name: '연결 해제', exact: true }).click()
    await line.getByRole('button', { name: '해제', exact: true }).click()
    await expectAnnounced(page, `«${s.repo}» 연결을 해제했습니다.`)
    await expect(row(page, s.repo)).toHaveCount(0)
    await expect(page.getByText('연결된 저장소가 없습니다.', { exact: true })).toBeVisible()

    // 절 자체가 없다 — 비활성이 아니라 부재(A-17)
    await gotoSurface(page, 'issue', { key: it.key })
    await expect(page.getByRole('navigation', { name: '이슈 내용' }).getByRole('button', { name: /^첨부/ })).toBeVisible()
    await expect(page.getByRole('navigation', { name: '이슈 내용' }).getByRole('button', { name: /^개발/ })).toHaveCount(0)
    await expect(page.locator('[data-section="dev"]')).toHaveCount(0)
  })
})
