import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { request, type Page } from '@playwright/test'
import { expect, gotoSurface, test, WaggleApi } from './fixtures.ts'

/**
 * 이슈를 AI에게 맡기기 (F-20 · R-148 · T-20) — `issue` 「개발」 절의 「AI에게 맡기기」(`src/components/delegation-panel.tsx`) ·
 * `project-settings` 「코드 저장소」 탭의 쓰기 토큰(`src/screens/code-repos.tsx`) · `code-session` 의 「서버 작업 공간」.
 *
 * **전역 시험이다.** 저장소를 연결하고 쓰기 토큰을 넣으면 그 프로젝트의 모든 이슈 한 장에 자리가 선다 — 다른 시험이 보는
 * 화면이 바뀐다. 그래서 하나씩 돌고, 끝에 연결을 전부 해제한다(맡김은 연결과 함께 지워진다).
 *
 * 출처 → 시험
 *  - `code-repo.md` §11 쓰기 토큰 — 없음 → 넣기(거절되면 칸이 닫히지 않는다) → 들어 있음 → 삭제          → 「쓰기 토큰」
 *  - `issue.md` §11 맡기기 전 → 「AI에게 맡기기」 → 준비 중 · 작업 중 → PR 열림 · PR 링크 · 「세션 열기」  → 「맡기기」 1
 *  - `issue.md` §11 「세션 열기」 → 코딩 세션의 작업 폴더 자리에 「서버 작업 공간」                         → 「맡기기」 1
 *  - `issue.md` §11 다른 사람에게는 누가 맡겼는지만 · 「세션 열기」 없음                                    → 「맡기기」 2
 *  - `issue.md` §11 「그만두기」 → 그만둠 → 「다시 맡기기」                                                 → 「그만두기」
 *  - `issue.md` §11 쓰기 토큰이 든 저장소가 없으면 자리가 없다 · 끝난 이슈에는 사유                         → 「자리」
 *
 * 가짜 호스트는 이 시험이 띄운다(서버 E2E `apps/server/test/delegation.e2e.mjs` 와 같은 방식) — 소스의 보관 파일을 내주고,
 * 올라온 커밋과 PR 을 받는다. 턴은 스텁 모델이 돈다: 이슈 설명의 `[[TOOL:propose_edit]]` 이 파일 하나를 쓰게 한다.
 *
 * 자동화하지 못한 것
 *  - **실제 GitHub · GitLab 에 올라가는 것** — 가짜 호스트가 받은 것만 본다.
 *  - 호스트의 PR 화면으로 실제로 나가는 것 — 링크의 주소와 새 창 속성만 본다.
 */

test.use({ role: 'lead' })

const fake = { read: '', write: '', repo: '', pulls: [] as Array<Record<string, unknown>>, n: 0 }
let host: Server
let hostBase = ''
let scratch = ''
let archive: Buffer

test.beforeAll(async () => {
  // 받을 소스 — 보관 파일 하나
  scratch = mkdtempSync(join(tmpdir(), 'waggle-delegation-ui-'))
  mkdirSync(join(scratch, 'acme-app-abc', 'src'), { recursive: true })
  writeFileSync(join(scratch, 'acme-app-abc', 'README.md'), '# app\n')
  writeFileSync(join(scratch, 'acme-app-abc', 'src', 'a.ts'), 'export const a = 1\n')
  execFileSync('tar', ['-czf', 'source.tar.gz', 'acme-app-abc'], { cwd: scratch })
  archive = readFileSync(join(scratch, 'source.tar.gz'))

  host = createServer((req, res) => {
    const path = (req.url ?? '').split('?')[0]!
    const token = String(req.headers.authorization ?? '').replace(/^Bearer /, '')
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => chunks.push(c))
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8')
      let body: Record<string, any> = {}
      try { body = raw ? JSON.parse(raw) : {} } catch { /* JSON 이 아닐 수 있다 */ }
      const send = (status: number, payload: unknown) => {
        res.writeHead(status, { 'content-type': 'application/json' })
        res.end(JSON.stringify(payload))
      }
      if (token !== fake.read && token !== fake.write) return send(401, { message: 'Bad credentials' })
      const gh = `/gh/repos/${fake.repo}`
      const writes = req.method !== 'GET'
      if (writes && token !== fake.write) return send(403, { message: 'Resource not accessible by personal access token' })

      if (path === gh && !writes) return send(200, { full_name: fake.repo, default_branch: 'main', permissions: { push: token === fake.write } })
      if (path === `${gh}/pulls` && !writes) return send(200, fake.pulls)
      if ((path === `${gh}/branches` || path === `${gh}/commits`) && !writes) return send(200, [])
      if (path === `${gh}/branches/main` && !writes) return send(200, { commit: { sha: 'base1' } })
      if (path === `${gh}/tarball/base1` && !writes) {
        res.writeHead(200, { 'content-type': 'application/gzip' })
        return res.end(archive)
      }
      if (path.startsWith(`${gh}/git/commits/`) && !writes) return send(200, { tree: { sha: 'tree0' } })
      if (path === `${gh}/git/blobs` || path === `${gh}/git/trees` || path === `${gh}/git/commits`) return send(201, { sha: `sha${++fake.n}` })
      if (path === `${gh}/git/refs` || path.startsWith(`${gh}/git/refs/heads/`)) return send(200, { ref: body.ref ?? '' })
      if (path === `${gh}/pulls` && req.method === 'POST') {
        const number = 100 + fake.pulls.length + 1
        const pr = {
          number, title: body.title, body: body.body, html_url: `https://github.example/${fake.repo}/pull/${number}`,
          state: 'open', draft: false, merged_at: null, updated_at: new Date().toISOString(),
          user: { login: 'waggle' }, head: { ref: body.head, sha: `sha${fake.n}` },
        }
        fake.pulls.push(pr)
        return send(201, pr)
      }
      return send(404, { message: 'Not Found' })
    })
  })
  await new Promise<void>((resolve) => host.listen(0, '0.0.0.0', resolve))
  hostBase = `http://${process.env.WAGGLE_E2E_HOST_FROM_STACK ?? 'host.docker.internal'}:${(host.address() as AddressInfo).port}`
})

test.afterAll(async ({ sessions }, info) => {
  // 남겨 두면 다른 시험의 이슈 화면에 자리가 서고, worker 가 죽은 포트를 주기적으로 두드린다
  const req = await request.newContext({ baseURL: info.project.use.baseURL })
  try {
    const lead = new WaggleApi(req, sessions.lead)
    for (const r of await lead.ok<Array<{ id: string }>>('GET', `/api/projects/${sessions.lead.projectId}/repos`)) {
      await lead.call('DELETE', `/api/repos/${r.id}`)
    }
  } finally {
    await req.dispose()
    await new Promise<void>((resolve) => host.close(() => resolve()))
    rmSync(scratch, { recursive: true, force: true })
  }
})

// 시험마다 빈 자리에서 시작한다 — 앞 시험이 연결한 저장소가 남아 있으면 「자리가 없다」 를 볼 수 없다
test.beforeEach(async ({ api, sessions }) => {
  for (const r of await api.lead.ok<Array<{ id: string }>>('GET', `/api/projects/${sessions.lead.projectId}/repos`)) {
    await api.lead.call('DELETE', `/api/repos/${r.id}`)
  }
})

/** 가짜 호스트에 저장소 하나를 세운다 — 이름과 토큰은 시험마다 다르다. */
function stage(tag: string) {
  fake.repo = `acme/app-${tag}`
  fake.read = `read-${tag}`
  fake.write = `write-${tag}`
  fake.pulls = []
  return { repo: fake.repo, baseUrl: `${hostBase}/gh`, read: fake.read, write: fake.write }
}

interface Conn { id: string; repo: string }

async function connect(lead: WaggleApi, s: ReturnType<typeof stage>, withWrite: boolean): Promise<Conn> {
  const conn = await lead.ok<Conn>('POST', `/api/projects/${lead.session!.projectId}/repos`, {
    provider: 'github', baseUrl: s.baseUrl, repo: s.repo, token: s.read,
  })
  if (withWrite) await lead.ok('PATCH', `/api/repos/${conn.id}`, { writeToken: s.write })
  return conn
}

/** 스텁 모델이 파일 하나를 쓰게 하는 설명 — 도구 인자는 여기 적힌 값에서 채워진다. */
const editing = (path: string, content: string) => `[[TOOL:propose_edit]] 아래 파일을 만든다.\n"path":"${path}"\n"content":"${content}"`

const open = (page: Page, key: string) => gotoSurface(page, 'issue', { key })
const panel = (page: Page) => page.getByRole('region', { name: 'AI에게 맡기기', exact: true })

async function openTab(page: Page) {
  await gotoSurface(page, 'project-settings')
  await page.getByRole('tablist', { name: '설정 탭' }).getByRole('tab', { name: '코드 저장소', exact: true }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('코드 저장소')
}

test.describe('AI에게 맡기기 — 쓰기 토큰', () => {
  test('없음 → 넣기(못 올리는 토큰은 거절 · 칸은 그대로) → 들어 있음 → 삭제', async ({ page, api, tag }) => {
    const s = stage(tag)
    await connect(api.lead, s, false)
    await openTab(page)

    const box = page.getByRole('region', { name: `${s.repo} AI에게 맡기기`, exact: true })
    await expect(box).toContainText('쓰기 토큰을 넣으면 이 저장소의 이슈를 AI에게 맡길 수 있습니다.')
    await expect(box).toContainText('기본 브랜치에 쓰거나 머지하지 않습니다.')
    await expect(box).toContainText('쓰기 토큰이 없습니다.')
    await expect(box.getByRole('button', { name: '삭제', exact: true })).toHaveCount(0)

    // 읽기만 되는 토큰 — 저장되지 않고 사유가 탭 위에 뜬다. 적던 칸은 닫히지 않는다
    await box.getByRole('button', { name: '넣기', exact: true }).click()
    const input = box.getByLabel('쓰기 토큰', { exact: true })
    await expect(input).toHaveAttribute('type', 'password')
    await expect(box).toContainText('브랜치를 올리고 PR 을 열 권한만 있는 토큰을 따로 만들어 넣으세요. 읽기 토큰과 다른 칸입니다.')
    await input.fill(s.read)
    await box.getByRole('button', { name: '넣기', exact: true }).click()
    await expect(page.getByRole('alert')).toContainText('이 토큰으로는 이 저장소에 브랜치를 올릴 수 없습니다.')
    await expect(input).toBeVisible()
    await expect(box).toContainText('쓰기 토큰이 없습니다.')

    // 키보드로 넣는다 — 칸에서 Tab 두 번이면 「넣기」 다(취소 다음)
    await input.fill(s.write)
    await input.press('Tab')
    await page.keyboard.press('Tab')
    await expect(box.getByRole('button', { name: '넣기', exact: true })).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('status')).toContainText('쓰기 토큰을 넣었습니다.')
    await expect(box).toContainText('쓰기 토큰이 들어 있습니다.')
    await expect(input).toHaveCount(0)
    // 넣은 값은 화면 어디에도 다시 나오지 않는다
    await expect(page.locator('body')).not.toContainText(s.write)
    await expect(box.getByRole('button', { name: '바꾸기', exact: true })).toBeVisible()

    await box.getByRole('button', { name: '삭제', exact: true }).click()
    await expect(page.getByRole('status')).toContainText('쓰기 토큰을 삭제했습니다.')
    await expect(box).toContainText('쓰기 토큰이 없습니다.')
  })
})

test.describe('AI에게 맡기기 — 맡기기', () => {
  test('누르면 준비 중이 서고, 앱 없이 PR 열림 으로 바뀐다 — 세션은 서버 작업 공간에서 돈다', async ({ page, api, me, tag }) => {
    test.setTimeout(180_000)
    const s = stage(tag)
    await connect(api.lead, s, true)
    const it = await api.lead.createIssue({ type: 'task', title: `맡길 이슈 ${tag}`, description: editing('NOTES.md', `맡긴 일 ${tag}`) })

    await open(page, it.key)
    const box = panel(page)
    await expect(box).toContainText('이 이슈를 AI에게 맡기면 서버 작업 공간에서 코드를 고치고 PR 을 엽니다. 내 앱이 켜져 있지 않아도 됩니다.')
    // 저장소가 하나면 고르기 대신 이름만 보인다
    await expect(box).toContainText(s.repo)
    await expect(box.getByRole('combobox')).toHaveCount(0)

    // 키보드로 누른다
    const start = box.getByRole('button', { name: 'AI에게 맡기기', exact: true })
    await start.focus()
    await page.keyboard.press('Enter')

    // 상태는 글자가 말한다 — 준비 중이나 작업 중이 먼저 선다(빠르면 곧바로 다음으로 넘어간다)
    await expect(box).toContainText(/준비 중|작업 중|PR 열림/)
    await expect(box).toContainText(`${me!.user.name} 님이 맡겼습니다.`)
    await expect(box).toContainText(new RegExp(`브랜치 waggle/${it.key}-[0-9a-z]{6}`))

    // 열어 둔 화면이 따라온다(SSE) — 못 따라오면 다시 연다
    const published = box.getByText('PR 열림', { exact: true })
    await expect(published).toBeVisible({ timeout: 90_000 }).catch(() => open(page, it.key))
    await expect(published).toBeVisible({ timeout: 60_000 })
    await expect(box).toContainText('바뀐 것을 브랜치에 올렸습니다.')

    const link = box.getByRole('link', { name: 'PR #101', exact: true })
    await expect(link).toHaveAttribute('href', `https://github.example/${s.repo}/pull/101`)
    await expect(link).toHaveAttribute('target', '_blank')
    await expect(link).toHaveAttribute('rel', 'noreferrer')
    // PR 이 열려 있으면 다시 맡기지 않는다 — 세션에서 이어 간다
    await expect(box.getByRole('button', { name: /맡기기/ })).toHaveCount(0)
    await expect(box.getByRole('button', { name: '그만두기', exact: true })).toHaveCount(0)

    // 가짜 호스트가 받은 PR — 제목에 이슈 키
    expect(fake.pulls).toHaveLength(1)
    expect(fake.pulls[0]!.title).toBe(`${it.key} 맡길 이슈 ${tag}`)

    // 맡긴 사람에게는 세션으로 가는 길이 있다 — 그 세션의 작업 폴더 자리에는 경로가 아니라 이름이 뜬다
    await box.getByRole('link', { name: '세션 열기', exact: true }).click()
    await expect(page).toHaveURL(/#\/code-session\?session=/)
    await expect(page.getByRole('button', { name: /서버 작업 공간/ }).first()).toBeVisible()
    await expect(page.locator('body')).not.toContainText('/waggle-workspace/')
    await expect(page.getByText('작업 폴더 없음')).toHaveCount(0)
    await expect(page.getByText('데스크탑 앱을 켜야 파일을 읽을 수 있습니다.')).toHaveCount(0)
  })

  test('다른 사람에게는 누가 맡겼는지만 보인다 — 「세션 열기」 가 없다', async ({ api, pageAs, sessions, tag }) => {
    test.setTimeout(120_000)
    const s = stage(tag)
    const conn = await connect(api.lead, s, true)
    // 느린 턴 — 도는 동안 팀원이 본다
    const it = await api.lead.createIssue({ type: 'task', title: `남이 맡긴 이슈 ${tag}`, description: `[[SLOW:20000]] ${editing('SLOW.md', '느린 일')}` })
    await api.lead.ok('POST', `/api/issues/${it.id}/delegation`, { connectionId: conn.id })

    const page = await pageAs('member')
    await open(page, it.key)
    const box = panel(page)
    await expect(box).toContainText(`${sessions.lead.user.name} 님이 맡겼습니다.`)
    await expect(box).toContainText(/준비 중|작업 중/)
    await expect(box.getByRole('link', { name: '세션 열기', exact: true })).toHaveCount(0)
    // 팀원은 남이 맡긴 것을 그만두지 못한다
    await expect(box.getByRole('button', { name: '그만두기', exact: true })).toHaveCount(0)
    // 한 이슈에 하나 — 도는 동안에는 맡기는 단추도 없다
    await expect(box.getByRole('button', { name: /맡기기/ })).toHaveCount(0)

    await api.lead.ok('POST', `/api/issues/${it.id}/delegation/stop`)
  })
})

test.describe('AI에게 맡기기 — 그만두기', () => {
  test('도는 동안 「그만두기」 → 그만둠 → 「다시 맡기기」 가 선다', async ({ page, api, tag }) => {
    test.setTimeout(120_000)
    const s = stage(tag)
    const conn = await connect(api.lead, s, true)
    const it = await api.lead.createIssue({ type: 'task', title: `그만둘 이슈 ${tag}`, description: `[[SLOW:20000]] ${editing('SLOW.md', '느린 일')}` })
    await api.lead.ok('POST', `/api/issues/${it.id}/delegation`, { connectionId: conn.id })

    await open(page, it.key)
    const box = panel(page)
    await expect(box).toContainText(/준비 중|작업 중/)
    const stop = box.getByRole('button', { name: '그만두기', exact: true })
    await stop.focus()
    await page.keyboard.press('Enter')

    await expect(box.getByText('그만둠', { exact: true })).toBeVisible()
    await expect(box).toContainText('그만뒀습니다. 올라간 브랜치와 PR 은 그대로 있습니다.')
    await expect(box.getByRole('button', { name: '그만두기', exact: true })).toHaveCount(0)
    await expect(box.getByRole('button', { name: '다시 맡기기', exact: true })).toBeVisible()
    // 그만둔 것은 아무것도 올리지 않는다
    expect(fake.pulls).toHaveLength(0)
  })
})

test.describe('AI에게 맡기기 — 자리', () => {
  test('쓰기 토큰이 든 저장소가 없으면 자리가 없다 — 넣으면 선다', async ({ page, api, tag }) => {
    const s = stage(tag)
    const conn = await connect(api.lead, s, false)
    const it = await api.lead.createIssue({ type: 'task', title: `자리 ${tag}` })

    await open(page, it.key)
    await expect(page.getByRole('heading', { level: 2, name: '개발', exact: true })).toBeAttached()
    await expect(panel(page)).toHaveCount(0)

    await api.lead.ok('PATCH', `/api/repos/${conn.id}`, { writeToken: s.write })
    // 같은 주소라 다시 여는 것으로는 다시 읽지 않는다 — 새로 고친다
    await page.reload()
    await expect(panel(page).getByRole('button', { name: 'AI에게 맡기기', exact: true })).toBeVisible()
  })

  test('끝난 이슈에는 단추 대신 사유가 보인다', async ({ page, api, sessions, tag }) => {
    const s = stage(tag)
    await connect(api.lead, s, true)
    const statuses = await api.lead.ok<Array<{ id: string; category: string }>>('GET', `/api/projects/${sessions.lead.projectId}/statuses`)
    const done = statuses.find((x) => x.category === 'done')!
    const it = await api.lead.createIssue({ type: 'task', title: `끝난 이슈 ${tag}`, statusId: done.id })

    await open(page, it.key)
    const box = panel(page)
    await expect(box).toContainText('끝난 이슈는 맡길 수 없습니다.')
    await expect(box.getByRole('button', { name: /맡기기/ })).toHaveCount(0)
  })
})
