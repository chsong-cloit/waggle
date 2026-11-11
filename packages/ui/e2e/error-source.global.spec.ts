import { createHmac } from 'node:crypto'
import { request, type Page } from '@playwright/test'
import { API_DIRECT, expect, expectAnnounced, gotoSurface, test, WaggleApi } from './fixtures.ts'

/**
 * 오류 추적 연동 (R-146) — 프로젝트 설정 «오류 추적» 탭 · 이슈 한 장의 «오류» 절.
 * 기획서 `docs-v2/06-screens/project-settings.md` §12 · `issue.md` «오류» 절. 서버 계약은 `apps/server/test/error-source.e2e.mjs`.
 *
 * **전역 시험이다** — 연결은 프로젝트 하나가 함께 갖는다(세 개까지). 끝나면 연결을 치운다.
 * 도구는 이 시험이 흉내 낸다(서명한 본문을 웹훅에 보낸다) — 실제 Sentry 가 아니다.
 *
 * ── 수용 기준 → 시험 ────────────────────────────────────────────
 *  Sentry 를 건다(Client Secret 을 넣는다 · 주소만 안내) · 받을 수준 · 멈춤 · 비밀 값 바꾸기 · 해제 → 「Sentry 를 걸고 …」
 *  오류가 오면 이슈가 서고, 이슈 한 장에 «오류» 절이 선다                                        → 같은 시험
 *  직접 보내기는 비밀 값을 한 번 보여 준다 · 새로 받기                                          → 「직접 보내기는 …」
 */

test.use({ role: 'lead' })

async function sweep(lead: WaggleApi) {
  for (const s of await lead.ok<Array<{ id: string }>>('GET', `/api/projects/${lead.session!.projectId}/error-sources`)) {
    await lead.call('DELETE', `/api/error-sources/${s.id}`)
  }
}

test.beforeEach(async ({ api }) => { await sweep(api.lead) })

test.afterAll(async ({ sessions }, info) => {
  const req = await request.newContext({ baseURL: info.project.use.baseURL })
  try { await sweep(new WaggleApi(req, sessions.lead)) } finally { await req.dispose() }
})

async function openTab(page: Page) {
  await gotoSurface(page, 'project-settings', { tab: 'errors' })
  await expect(page.getByRole('tab', { name: '오류 추적', exact: true })).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('오류 추적')
}

const sources = (page: Page) => page.getByRole('list', { name: '연결된 오류 추적 도구' })

/** Sentry 가 보내는 것처럼 — 받은 글자 그대로에 서명해서. */
async function sentryHook(hookUrl: string, secret: string, payload: unknown): Promise<{ status: number; body: any }> {
  const raw = JSON.stringify(payload)
  const res = await fetch(`${API_DIRECT}${new URL(hookUrl).pathname}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json', 'sentry-hook-resource': 'issue',
      'sentry-hook-signature': createHmac('sha256', secret).update(raw).digest('hex'),
    },
    body: raw,
  })
  return { status: res.status, body: await res.json().catch(() => null) }
}

test.describe('오류 추적', () => {
  test('Sentry 를 걸고(Client Secret 을 넣는다) 오류가 오면 버그 이슈가 선다 — 이슈 한 장에 «오류» 절이 서고, 받을 수준 · 멈춤 · 비밀 값 바꾸기 · 연결 해제가 된다 (project-settings §12 · issue «오류» 절)', async ({ page, tag }) => {
    await openTab(page)
    await expect(page.getByText('오류 추적 도구가 알린 오류가 버그 이슈가 됩니다. 같은 오류는 이슈 하나입니다.', { exact: true })).toBeVisible()
    await expect(page.getByText('연결된 오류 추적 도구가 없습니다.', { exact: true })).toBeVisible()

    // 연결 — Sentry 는 비밀 값을 Sentry 가 만든다. 그 값을 넣어야 «연결» 이 눌린다
    await page.getByRole('button', { name: '도구 연결', exact: true }).click()
    const form = page.getByRole('form', { name: '도구 연결' })
    await expect(form.getByLabel('도구', { exact: true })).toHaveValue('sentry')
    const name = `운영 Sentry ${tag}`
    await form.getByLabel('이름', { exact: true }).fill(name)
    const connect = form.getByRole('button', { name: '연결', exact: true })
    await expect(connect).toBeDisabled()
    const secret = `client-secret-${tag}`
    const secretField = form.getByLabel('Client Secret', { exact: true })
    await expect(secretField).toHaveAttribute('type', 'password')
    await secretField.fill(secret)
    await connect.click()
    await expectAnnounced(page, `«${name}» 을 연결했습니다. 아래 주소를 도구의 웹훅 설정에 넣으세요.`)

    // 안내 — 주소만 보인다(비밀 값은 사람이 넣은 것이라 되돌려주지 않는다)
    const guide = page.getByRole('region', { name: '웹훅' })
    await expect(guide.getByText('Sentry 내부 통합의 Webhook URL 에 이 주소를 넣고, Issue · Error 사건을 고르세요.', { exact: true })).toBeVisible()
    await expect(guide.getByText('비밀 값', { exact: true })).toHaveCount(0)
    await expect(page.getByText(secret)).toHaveCount(0)
    const hookUrl = (await guide.locator('dd').first().textContent())!.trim()
    expect(hookUrl).toMatch(/\/api\/hooks\/errors\/[\w-]+$/)
    await guide.getByRole('button', { name: '닫기', exact: true }).click()
    await expect(guide).toHaveCount(0)

    const row = sources(page).getByRole('listitem').filter({ hasText: name })
    await expect(row).toContainText('Sentry')
    await expect(row).toContainText(hookUrl)
    await expect(row.getByText('아직 받은 것이 없습니다.', { exact: true })).toBeVisible()
    await expect(row.getByText('이슈가 된 오류 0건', { exact: true })).toBeVisible()

    // 오류가 온다 → 버그 이슈가 선다
    const title = `TypeError ${tag}: quote is undefined`
    const sent = await sentryHook(hookUrl, secret, {
      action: 'created',
      data: { issue: { id: `g-${tag}`, title, culprit: `ContextPanel(${tag}.tsx)`, level: 'error', web_url: `https://sentry.example/issues/g-${tag}/` } },
    })
    expect(sent.status).toBe(200)
    expect(sent.body?.ignored).toBe(false)
    const issueKey = String(sent.body?.issueKey)

    // 이슈 한 장 — «오류» 절: 수준은 글자로, 도구로 가는 링크, 알림 수
    await gotoSurface(page, 'issue', { key: issueKey })
    await expect(page.getByRole('textbox', { name: '제목', exact: true })).toHaveValue(title)
    const errors = page.getByRole('list', { name: '오류' })
    const item = errors.getByRole('listitem')
    await expect(item).toHaveCount(1)
    await expect(item.getByText('오류', { exact: true })).toBeVisible()
    await expect(item.getByText(title, { exact: true })).toBeVisible()
    await expect(item.getByText(`ContextPanel(${tag}.tsx)`, { exact: true })).toBeVisible()
    await expect(item.getByText('알림 1번', { exact: true })).toBeVisible()
    await expect(item.getByRole('link', { name: `${name} 에서 열기`, exact: true })).toHaveAttribute('href', `https://sentry.example/issues/g-${tag}/`)
    await expect(item.getByText(/끝난 뒤 다시 발생했습니다/)).toHaveCount(0)

    // 설정으로 돌아오면 줄에 받은 때와 이슈 수가 보인다
    await openTab(page)
    await expect(row.getByText(/^마지막으로 받은 때 \d{4}-\d{2}-\d{2} \d{2}:\d{2}$/)).toBeVisible()
    await expect(row.getByText('이슈가 된 오류 1건', { exact: true })).toBeVisible()

    // 받을 수준 — 고르면 바로 저장된다
    await row.getByLabel('받을 수준', { exact: true }).selectOption('fatal')
    await expectAnnounced(page, '저장했습니다.')
    await expect(row.getByLabel('받을 수준', { exact: true })).toHaveValue('fatal')

    // 멈춤 — 줄에 «멈춤» 이 글자로 선다. 그동안 온 오류는 이슈가 되지 않는다
    await row.getByRole('button', { name: '멈춤', exact: true }).click()
    await expectAnnounced(page, '받기를 멈췄습니다.')
    await expect(row.getByText('멈춤', { exact: true })).toBeVisible()
    const muted = await sentryHook(hookUrl, secret, { action: 'created', data: { issue: { id: `m-${tag}`, title: `멈춘 동안 ${tag}`, level: 'fatal' } } })
    expect(muted.body?.ignored).toBe(true)
    await row.getByRole('button', { name: '다시 받기', exact: true }).click()
    await expectAnnounced(page, '다시 받습니다.')

    // 비밀 값 바꾸기 — Sentry 는 새 값을 «받는» 것이 아니라 넣는다. 옛 값으로 서명한 것은 거절된다
    await expect(row.getByRole('button', { name: '비밀 값 새로 받기' })).toHaveCount(0)
    await row.getByRole('button', { name: '비밀 값 바꾸기', exact: true }).click()
    const next = `client-secret-next-${tag}`
    await row.getByLabel('새 Client Secret', { exact: true }).fill(next)
    await row.getByRole('button', { name: '바꾸기', exact: true }).click()
    await expectAnnounced(page, '비밀 값을 바꿨습니다.')
    expect((await sentryHook(hookUrl, secret, { action: 'created', data: { issue: { id: `o-${tag}`, title: 't', level: 'fatal' } } })).status).toBe(401)

    // 연결 해제 — 무슨 일이 생기는지 말하고 한 번 더 묻는다. 이슈는 남는다
    await row.getByRole('button', { name: '연결 해제', exact: true }).click()
    await expect(row.getByText('연결을 해제하면 이 도구의 오류를 더는 받지 않습니다. 이미 만든 이슈는 그대로 남습니다.', { exact: true })).toBeVisible()
    await row.getByRole('button', { name: '해제', exact: true }).click()
    await expectAnnounced(page, `«${name}» 연결을 해제했습니다.`)
    await expect(page.getByText('연결된 오류 추적 도구가 없습니다.', { exact: true })).toBeVisible()
    await gotoSurface(page, 'issue', { key: issueKey })
    await expect(page.getByRole('textbox', { name: '제목', exact: true })).toHaveValue(title)
    // 연결이 없어지면 «오류» 절도 없다 — 빈 절을 세워 두지 않는다
    await expect(page.getByRole('list', { name: '오류' })).toHaveCount(0)
  })

  test('직접 보내기는 Waggle 이 만든 비밀 값을 한 번만 보여 준다 — 닫으면 다시 볼 수 없고, «비밀 값 새로 받기» 로 새 값을 받는다 (project-settings §12)', async ({ page, tag }) => {
    await openTab(page)
    await page.getByRole('button', { name: '도구 연결', exact: true }).click()
    const form = page.getByRole('form', { name: '도구 연결' })
    await form.getByLabel('도구', { exact: true }).selectOption('generic')
    // 직접 보내기는 넣을 비밀 값이 없다 — 연결하면 나온다
    await expect(form.getByLabel('Client Secret', { exact: true })).toHaveCount(0)
    await expect(form.getByText('연결하면 웹훅 주소와 비밀 값이 나옵니다. 그 둘로 오류를 보냅니다.', { exact: true })).toBeVisible()
    const name = `배치 ${tag}`
    await form.getByLabel('이름', { exact: true }).fill(name)
    await form.getByLabel('받을 수준', { exact: true }).selectOption('warning')
    await form.getByRole('button', { name: '연결', exact: true }).click()
    await expectAnnounced(page, `«${name}» 을 연결했습니다. 아래 주소를 도구의 웹훅 설정에 넣으세요.`)

    const guide = page.getByRole('region', { name: '웹훅' })
    await expect(guide.getByText('비밀 값은 지금만 보입니다.', { exact: true })).toBeVisible()
    const first = (await guide.locator('dd').nth(1).textContent())!.trim()
    expect(first.length).toBeGreaterThanOrEqual(24)
    await guide.getByRole('button', { name: '닫기', exact: true }).click()
    await expect(page.getByText(first)).toHaveCount(0)

    const row = sources(page).getByRole('listitem').filter({ hasText: name })
    await expect(row).toContainText('직접 보내기')
    await expect(row.getByLabel('받을 수준', { exact: true })).toHaveValue('warning')
    await expect(row.getByRole('button', { name: '비밀 값 바꾸기' })).toHaveCount(0)
    await row.getByRole('button', { name: '비밀 값 새로 받기', exact: true }).click()
    await expectAnnounced(page, '비밀 값을 새로 받았습니다. 도구의 웹훅 설정을 새 값으로 바꾸세요.')
    const second = (await page.getByRole('region', { name: '웹훅' }).locator('dd').nth(1).textContent())!.trim()
    expect(second).not.toBe(first)
  })
})
