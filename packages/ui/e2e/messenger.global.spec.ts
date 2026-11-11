import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { request, type Page } from '@playwright/test'
import { expect, expectAnnounced, gotoSurface, test, WaggleApi } from './fixtures.ts'

/**
 * 메신저 연동 (R-145) — 프로젝트 설정 «알림» 탭의 «채팅방으로 보내기».
 * 기획서 `docs-v2/06-screens/project-settings.md` §11. 서버 계약은 `apps/server/test/messenger.e2e.mjs`.
 *
 * **전역 시험이다** — 채팅방 연결은 프로젝트 하나가 함께 갖고(다섯 개까지), 걸려 있는 동안 다른 시험이 만드는
 * 이슈마다 소식이 나간다. 그래서 한 번에 한 실행만 돌고, 끝나면 연결을 치운다.
 *
 * 가짜 채팅방은 이 시험이 띄운다 — 스택의 컨테이너가 `host.docker.internal` 로 닿는다. 실제 Slack · Teams 가 아니다.
 *
 * ── 수용 기준 → 시험 ────────────────────────────────────────────
 *  연결 — 주소는 다시 안 보인다 · 시험 메시지 · 마지막으로 보낸 때   → 「채팅방을 걸고 시험 메시지를 보낸다 …」
 *  보낼 일을 고르면 바로 저장 · 이슈가 생기면 채팅방에 올라간다       → 같은 시험
 *  멈춤 · 다시 보내기 · 연결 해제                                    → 같은 시험
 *  서버 자신의 주소는 사유와 함께 막히고 적던 칸이 남는다 · 못 받는 방의 사유 → 「걸 수 없는 주소는 …」
 */

test.use({ role: 'lead' })

const got: Array<{ path: string; body: any }> = []
let room: Server
let roomBase = ''

test.beforeAll(async () => {
  room = createServer((req, res) => {
    let raw = ''
    req.on('data', (c) => { raw += c })
    req.on('end', () => {
      const path = (req.url ?? '').split('?')[0]!
      let body: unknown = null
      try { body = JSON.parse(raw) } catch { /* JSON 이 아닌 본문 */ }
      got.push({ path, body })
      const down = path.startsWith('/down/')
      res.writeHead(down ? 404 : 200, { 'content-type': 'text/plain' })
      res.end(down ? 'no_service' : 'ok')
    })
  })
  await new Promise<void>((resolve) => room.listen(0, '0.0.0.0', resolve))
  roomBase = `http://${process.env.WAGGLE_E2E_HOST_FROM_STACK ?? 'host.docker.internal'}:${(room.address() as AddressInfo).port}`
})

async function sweep(lead: WaggleApi) {
  for (const c of await lead.ok<Array<{ id: string }>>('GET', `/api/projects/${lead.session!.projectId}/messenger-channels`)) {
    await lead.call('DELETE', `/api/messenger-channels/${c.id}`)
  }
}

test.beforeEach(async ({ api }) => { await sweep(api.lead) })

test.afterAll(async ({ sessions }, info) => {
  // 남겨 두면 다른 시험이 만드는 이슈마다 죽은 포트로 소식이 나간다
  const req = await request.newContext({ baseURL: info.project.use.baseURL })
  try { await sweep(new WaggleApi(req, sessions.lead)) } finally {
    await req.dispose()
    await new Promise<void>((resolve) => room.close(() => resolve()))
  }
})

async function openSection(page: Page) {
  await gotoSurface(page, 'project-settings', { tab: 'notifications' })
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('알림')
  const section = page.getByRole('region', { name: '채팅방으로 보내기' })
  await expect(section).toBeVisible()
  return section
}

test.describe('채팅방으로 보내기', () => {
  test('채팅방을 걸고 시험 메시지를 보낸다 — 주소는 다시 보이지 않고, 보낼 일을 고르면 바로 저장된다. 이슈가 생기면 채팅방에 올라가고, 멈추면 가지 않는다. 연결 해제는 한 번 더 묻는다 (project-settings §11)', async ({ page, api, tag }) => {
    const section = await openSection(page)
    await expect(section.getByText('Slack · Teams 채팅방의 수신 웹훅 주소를 걸면, 고른 일이 생길 때 그 방에 한 줄이 올라갑니다. 이슈의 키 · 제목 · 상태만 나갑니다.', { exact: true })).toBeVisible()
    await expect(section.getByText('연결된 채팅방이 없습니다.', { exact: true })).toBeVisible()

    // 연결 — 이름과 주소가 있어야 «연결» 이 눌린다. 보낼 일은 «생겼을 때 · 완료됐을 때» 가 미리 켜져 있다
    await section.getByRole('button', { name: '채팅방 연결', exact: true }).click()
    const form = section.getByRole('form', { name: '채팅방 연결' })
    const connect = form.getByRole('button', { name: '연결', exact: true })
    await expect(connect).toBeDisabled()
    await expect(form.getByLabel('메신저', { exact: true })).toHaveValue('slack')
    await expect(form.getByRole('checkbox', { name: '이슈가 생겼을 때' })).toBeChecked()
    await expect(form.getByRole('checkbox', { name: '이슈가 완료됐을 때' })).toBeChecked()
    await expect(form.getByRole('checkbox', { name: '이슈 상태가 바뀔 때' })).not.toBeChecked()
    const name = `#dev-${tag}`
    const path = `/slack/${tag}/tail-8421`
    await form.getByLabel('채팅방 이름', { exact: true }).fill(name)
    const urlField = form.getByLabel('수신 웹훅 주소', { exact: true })
    // 주소는 비밀이다 — 적는 동안에도 가려진다
    await expect(urlField).toHaveAttribute('type', 'password')
    await urlField.fill(`${roomBase}${path}`)
    await connect.click()
    await expectAnnounced(page, `«${name}» 을 연결했습니다. «시험 메시지 보내기» 로 확인하세요.`)
    await expect(form).toHaveCount(0)

    const row = section.getByRole('list', { name: '연결된 채팅방' }).getByRole('listitem').filter({ hasText: name })
    await expect(row).toContainText('Slack')
    await expect(row).toContainText('/****8421')
    await expect(page.getByText(`tail-8421`)).toHaveCount(0)
    await expect(row.getByText('아직 보낸 적이 없습니다.', { exact: true })).toBeVisible()

    // 시험 메시지 — 채팅방이 받는다
    await row.getByRole('button', { name: '시험 메시지 보내기', exact: true }).click()
    await expectAnnounced(page, '시험 메시지를 보냈습니다 — 채팅방을 확인하세요.')
    expect(got.some((g) => g.path === path && String(g.body?.text).includes('Waggle 연결 시험'))).toBe(true)
    await expect(row.getByText(/^마지막으로 보낸 때 \d{4}-\d{2}-\d{2} \d{2}:\d{2}$/)).toBeVisible()

    // 보낼 일 — 고르면 바로 저장된다
    await row.getByRole('checkbox', { name: '이슈 상태가 바뀔 때' }).check()
    await expectAnnounced(page, '저장했습니다.')
    await expect(row.getByRole('checkbox', { name: '이슈 상태가 바뀔 때' })).toBeChecked()

    // 이슈가 생기면 채팅방에 한 줄이 올라간다(보내는 것은 worker 다)
    const issue = await api.lead.createIssue({ type: 'task', title: `채팅방에 올라갈 이슈 ${tag}` })
    await expect.poll(() => got.some((g) => g.path === path && String(g.body?.text).startsWith('*새 이슈* ') && g.body.text.includes(issue.key)), { timeout: 15_000 }).toBe(true)

    // 멈춤 — 줄에 «멈춤» 이 글자로 서고, 그동안 만든 이슈는 가지 않는다
    await row.getByRole('button', { name: '멈춤', exact: true }).click()
    await expectAnnounced(page, '보내기를 멈췄습니다.')
    await expect(row.getByText('멈춤', { exact: true })).toBeVisible()
    const quiet = await api.lead.createIssue({ type: 'task', title: `멈춘 동안 만든 이슈 ${tag}` })
    await row.getByRole('button', { name: '다시 보내기', exact: true }).click()
    await expectAnnounced(page, '다시 보냅니다.')
    const after = await api.lead.createIssue({ type: 'task', title: `다시 보낸 뒤 만든 이슈 ${tag}` })
    await expect.poll(() => got.some((g) => String(g.body?.text).includes(after.key)), { timeout: 15_000 }).toBe(true)
    expect(got.some((g) => String(g.body?.text).includes(quiet.key))).toBe(false)

    // 연결 해제 — 무슨 일이 생기는지 말하고 한 번 더 묻는다
    await row.getByRole('button', { name: '연결 해제', exact: true }).click()
    await expect(row.getByText('연결을 해제하면 이 채팅방에 더는 올라가지 않습니다. 이미 올라간 글은 그대로 남습니다.', { exact: true })).toBeVisible()
    await row.getByRole('button', { name: '취소', exact: true }).click()
    await expect(row).toBeVisible()
    await row.getByRole('button', { name: '연결 해제', exact: true }).click()
    await row.getByRole('button', { name: '해제', exact: true }).click()
    await expectAnnounced(page, `«${name}» 연결을 해제했습니다.`)
    await expect(section.getByText('연결된 채팅방이 없습니다.', { exact: true })).toBeVisible()
  })

  test('팀장이 «팀원이 스탠드업을 보낼 때» 를 켠 채팅방이 있으면 홈의 스탠드업에 «… 에 보내기» 가 서고, 고친 글이 그 방에 올라간다 (today §10 · R-147)', async ({ page, api, tag }) => {
    const name = `#스탠드업-${tag}`
    const path = `/standup/${tag}`
    await api.lead.ok('POST', `/api/projects/${api.lead.session!.projectId}/messenger-channels`, { provider: 'slack', name, url: `${roomBase}${path}`, events: ['standup'] })

    await gotoSurface(page, 'today')
    const card = page.getByRole('region', { name: '스탠드업' })
    await card.getByRole('button', { name: '글로 고치기', exact: true }).click()
    const box = card.getByRole('textbox', { name: '보낼 글' })
    const said = `오늘은 채팅방 연동을 마무리합니다 ${tag}`
    await box.fill(said)
    // 채팅방이 하나면 그 이름이 단추에 선다 — 어디로 가는지를 누르기 전에 안다
    await card.getByRole('button', { name: `«${name}» 에 보내기`, exact: true }).click()
    await expect(card.getByRole('status').filter({ hasText: `«${name}» 에 보냈습니다.` })).toBeVisible()
    const arrived = got.find((g) => g.path === path)
    expect(String(arrived?.body?.text)).toContain(said)
    expect(String(arrived?.body?.text)).toMatch(/님의 스탠드업 — \d{4}-\d{2}-\d{2}/)

    // 빈 글은 보내지 못한다
    await box.fill('   ')
    await expect(card.getByRole('button', { name: `«${name}» 에 보내기`, exact: true })).toBeDisabled()
  })

  test('걸 수 없는 주소는 사유와 함께 막히고 적던 칸이 남는다 — 받지 않는 채팅방은 시험 메시지가 사유를 말하고 줄에 남긴다. 주소를 바꾸면 다시 보내진다 (project-settings §11 · §5 오류)', async ({ page, tag }) => {
    const section = await openSection(page)
    await section.getByRole('button', { name: '채팅방 연결', exact: true }).click()
    const form = section.getByRole('form', { name: '채팅방 연결' })
    await form.getByLabel('메신저', { exact: true }).selectOption('teams')
    await expect(form.getByText(/^Teams 채널의 «워크플로» 에서/)).toBeVisible()
    const name = `개발 ${tag}`
    await form.getByLabel('채팅방 이름', { exact: true }).fill(name)
    const urlField = form.getByLabel('수신 웹훅 주소', { exact: true })
    await urlField.fill('http://localhost:3000/hook')
    await form.getByRole('button', { name: '연결', exact: true }).click()
    await expect(section.getByRole('alert').filter({ hasText: '이 주소로는 보내지 않습니다' })).toBeVisible()
    // 적던 칸은 그대로다 — 주소만 고쳐 다시 낸다
    await expect(form.getByLabel('채팅방 이름', { exact: true })).toHaveValue(name)
    await urlField.fill(`${roomBase}/down/${tag}`)
    await form.getByRole('button', { name: '연결', exact: true }).click()
    await expectAnnounced(page, `«${name}» 을 연결했습니다. «시험 메시지 보내기» 로 확인하세요.`)

    const row = section.getByRole('list', { name: '연결된 채팅방' }).getByRole('listitem').filter({ hasText: name })
    await expect(row).toContainText('Teams')
    await row.getByRole('button', { name: '시험 메시지 보내기', exact: true }).click()
    const reason = '채팅방의 웹훅을 찾지 못했습니다 (HTTP 404) — 주소가 바뀌었거나 지워졌습니다.'
    await expect(section.getByRole('alert').filter({ hasText: reason })).toBeVisible()
    // 사유가 줄에도 남는다 — 화면을 다시 열어도 보인다
    await expect(row.getByText(reason, { exact: true })).toBeVisible()

    // 주소 바꾸기 — 새 주소로 바꾸면 사유가 걷히고 다시 보내진다. Teams 는 카드로 간다
    await row.getByRole('button', { name: '주소 바꾸기', exact: true }).click()
    const next = row.getByLabel('새 웹훅 주소', { exact: true })
    await expect(next).toHaveAttribute('type', 'password')
    const path = `/teams/${tag}/hook-5577`
    await next.fill(`${roomBase}${path}`)
    await row.getByRole('button', { name: '바꾸기', exact: true }).click()
    await expectAnnounced(page, '주소를 바꿨습니다.')
    await expect(row.getByText(reason, { exact: true })).toHaveCount(0)
    await expect(row).toContainText('/****5577')
    await row.getByRole('button', { name: '시험 메시지 보내기', exact: true }).click()
    await expectAnnounced(page, '시험 메시지를 보냈습니다 — 채팅방을 확인하세요.')
    expect(got.some((g) => g.path === path && g.body?.attachments?.[0]?.contentType === 'application/vnd.microsoft.card.adaptive')).toBe(true)
  })
})
