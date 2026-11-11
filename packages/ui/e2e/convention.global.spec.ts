import { request, type Locator, type Page } from '@playwright/test'
import { expect, expectAnnounced, gotoSurface, test, WaggleApi } from './fixtures.ts'
import { openSession, pane, runCodeTurn } from './helpers/g4.ts'

/**
 * 팀 컨벤션 (R-144) — 프로젝트 설정 «팀 컨벤션» 탭 · 내 설정 «컨벤션 후보» · 코딩 세션 정보 판.
 * 기획서 `docs-v2/06-screens/project-settings.md` §10 · `my-settings.md` §10 · `code-session.md` §11.
 * 서버 계약은 `apps/server/test/convention.e2e.mjs`.
 *
 * **전역 시험이다** — 컨벤션은 프로젝트 하나가 함께 갖는 목록이라(50개까지), 다른 시험과 나란히 돌면 서로의 줄을 본다.
 * 시험이 적은 컨벤션은 `e2e ` 로 시작하고 끝나면 지운다.
 *
 * 화면의 사람은 팀장이다 — 프로젝트 설정은 팀장 이상만 본다. 그래서 되풀이한 정정도 팀장의 세션에서 만든다
 * (팀원이 제안한 것을 팀장이 받는 길은 서버 시험이 본다 — 여기서는 화면의 세 자리가 이어지는지를 본다).
 *
 * ── 수용 기준 → 시험 ────────────────────────────────────────────
 *  project-settings §10: 탭이 서고 · 적고 · 고치고 · 삭제한다            → 「팀장이 컨벤션을 적고 …」
 *  my-settings §10: 되풀이한 말이 후보로 서고 · 한 말을 펴 보고 · 다듬어 제안한다 → 「여러 세션에서 되풀이한 정정이 …」
 *  project-settings §10: 제안된 컨벤션을 고쳐서 받아들인다                  → 같은 시험
 *  code-session §11: 정보 판에서 지금 따르는 컨벤션을 펴 본다               → 같은 시험
 *  my-settings §10: 넘기면 목록에서 빠진다                                → 「후보를 넘기면 …」
 */

test.use({ role: 'lead' })

const MARK = 'e2e '

async function sweep(lead: WaggleApi) {
  const all = await lead.ok<{ rules: Array<{ id: string; rule: string }> }>('GET', `/api/projects/${lead.session!.projectId}/conventions`)
  for (const r of all.rules) if (r.rule.startsWith(MARK)) await lead.call('DELETE', `/api/conventions/${r.id}`)
}

test.beforeEach(async ({ api }) => { await sweep(api.lead) })

test.afterAll(async ({ sessions }, info) => {
  const req = await request.newContext({ baseURL: info.project.use.baseURL })
  try { await sweep(new WaggleApi(req, sessions.lead)) } finally { await req.dispose() }
})

async function openTab(page: Page) {
  await gotoSurface(page, 'project-settings', { tab: 'conventions' })
  await expect(page.getByRole('tab', { name: '팀 컨벤션', exact: true })).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('팀 컨벤션')
}

const rules = (page: Page) => page.getByRole('list', { name: '지금 따르는 컨벤션' })
const proposed = (page: Page) => page.getByRole('list', { name: '제안된 컨벤션' })
const candidates = (page: Page) => page.getByRole('list', { name: '컨벤션 후보' })

/**
 * 칸에 그 문장이 든 줄 — **자리(몇 번째)로 잡는다.** 문장이 글자가 아니라 입력 칸의 값이라 글자로는 못 찾고,
 * 값으로 찾은 locator 는 칸을 고치는 순간 그 줄을 놓친다.
 */
async function rowHolding(list: Locator, value: string): Promise<Locator> {
  const items = list.getByRole('listitem')
  await expect(list.locator(`input[value="${value}"]`)).toBeVisible()
  const at = await items.evaluateAll((els, v) => els.findIndex((el) => el.querySelector('input')?.value === v), value)
  expect(at).toBeGreaterThanOrEqual(0)
  return items.nth(at)
}

/** 서로 다른 세션 둘에서 같은 정정을 한다 — 후보가 설 때까지 기다려 돌려준다. */
async function repeat(lead: WaggleApi, tag: string, word: string) {
  const epic = await lead.createEpic({ title: `컨벤션 에픽 ${word} ${tag}` })
  const a = await lead.createCodeSession({ epicId: epic.id, title: `컨벤션 하나 ${word} ${tag}` })
  const b = await lead.createCodeSession({ epicId: epic.id, title: `컨벤션 둘 ${word} ${tag}` })
  const topic = `${tag}${word} ${tag}형식`
  await runCodeTurn(lead, a.id, `${topic} 은 쓰지 마`)
  const latest = `${topic} 말고 다른 것으로 해`
  await runCodeTurn(lead, b.id, latest)
  let found: { id: string } | undefined
  await expect.poll(async () => {
    const mine = await lead.ok<Array<{ id: string; rule: string }>>('GET', '/api/me/convention-candidates')
    found = mine.find((c) => c.rule === latest)
    return !!found
  }, { timeout: 10_000 }).toBe(true)
  return { a, b, latest, id: found!.id }
}

test.describe('팀 컨벤션', () => {
  test('팀장이 컨벤션을 적고 · 고치고 · 삭제한다 — 주소의 ?tab= 으로 그 탭이 열리고, 같은 문장은 서버 사유와 함께 막힌다 (project-settings §10)', async ({ page, tag }) => {
    await openTab(page)
    await expect(page.getByText('이 프로젝트의 코딩 세션이 늘 따르는 규칙입니다. 한 줄씩 적습니다.', { exact: true })).toBeVisible()

    const rule = `${MARK}${tag} 에러 메시지는 한국어로 쓴다`
    const field = page.getByLabel('새 컨벤션', { exact: true })
    const add = page.getByRole('button', { name: '더하기', exact: true })
    await expect(add).toBeDisabled()
    await field.fill(rule)
    // Enter 로 더한다 — 한 줄짜리 칸이다
    await field.press('Enter')
    await expectAnnounced(page, '컨벤션을 더했습니다.')
    await expect(field).toHaveValue('')
    const row = rules(page).getByRole('listitem').filter({ hasText: rule })
    await expect(row).toBeVisible()

    // 같은 문장은 두 번 적지 못한다 — 사유가 빨강 줄로
    await field.fill(rule)
    await add.click()
    await expect(page.getByRole('alert').filter({ hasText: '같은 컨벤션이 이미 있습니다.' })).toBeVisible()
    await field.fill('')

    // 고치기 — 칸이 열리고 포커스가 선다. 안 바꾸면 «저장» 이 눌리지 않는다
    await row.getByRole('button', { name: `고치기: ${rule}`, exact: true }).click()
    // 고치는 동안 그 줄의 문장은 칸 안에 있다 — 목록에서 하나뿐인 그 칸으로 잡는다
    const edit = rules(page).getByRole('textbox', { name: '컨벤션 고치기' })
    await expect(edit).toBeFocused()
    await expect(rules(page).getByRole('button', { name: '저장', exact: true })).toBeDisabled()
    const next = `${rule}: 로그도`
    await edit.fill(next)
    await edit.press('Enter')
    await expectAnnounced(page, '고쳤습니다.')
    const changed = rules(page).getByRole('listitem').filter({ hasText: next })
    await expect(changed).toBeVisible()

    // 삭제 — 무슨 일이 생기는지 말하고 한 번 더 묻는다. «취소» 는 그대로 둔다
    await changed.getByRole('button', { name: `삭제: ${next}`, exact: true }).click()
    await expect(changed.getByText('삭제하면 다음 턴부터 코딩 세션이 이 컨벤션을 따르지 않습니다.', { exact: true })).toBeVisible()
    await changed.getByRole('button', { name: '취소', exact: true }).click()
    await expect(changed).toBeVisible()
    await changed.getByRole('button', { name: `삭제: ${next}`, exact: true }).click()
    await changed.getByRole('button', { name: '삭제', exact: true }).click()
    await expectAnnounced(page, '삭제했습니다.')
    await expect(rules(page).getByRole('listitem').filter({ hasText: next })).toHaveCount(0)
  })

  test('여러 세션에서 되풀이한 정정이 내 설정 «컨벤션 후보» 에 서고, 다듬어 제안하면 프로젝트 설정 «제안된 컨벤션» 에 선다 — 고쳐서 받아들이면 코딩 세션의 정보 판에 보인다 (my-settings §10 · project-settings §10 · code-session §11)', async ({ page, api, tag }) => {
    const made = await repeat(api.lead, tag, '반환')

    // 내 설정 — 주소의 ?section= 으로 그 절이 보이는 자리로 온다
    await gotoSurface(page, 'my-settings', { section: 'conventions' })
    await expect(page.getByText('여러 코딩 세션에서 되풀이한 말입니다. 팀 컨벤션으로 제안하면 팀장이 받아들인 뒤부터 모든 세션의 AI 가 따릅니다. 제안하기 전에는 나만 봅니다.', { exact: true })).toBeInViewport()
    const mine = await rowHolding(candidates(page), made.latest)
    const sentence = mine.getByRole('textbox', { name: '제안할 문장 (세션 2개에서)' })
    await expect(sentence).toHaveValue(made.latest)

    // 한 말 보기 — 그 말을 한 세션과 그 말. 세션 제목은 그 세션으로 가는 링크다
    await mine.getByRole('button', { name: '한 말 보기' }).click()
    await expect(mine.getByRole('link', { name: made.a.title, exact: true })).toHaveAttribute('href', `#/code-session?session=${made.a.id}`)
    await expect(mine.getByRole('link', { name: made.b.title, exact: true })).toBeVisible()

    // 다듬어 제안한다
    const polished = `${MARK}${tag} 반환 형식은 팀이 정한 것을 쓴다`
    await sentence.fill(polished)
    await mine.getByRole('button', { name: '팀 컨벤션으로 제안', exact: true }).click()
    await expectAnnounced(page, '팀 컨벤션으로 제안했습니다.')
    const sent = candidates(page).getByRole('listitem').filter({ hasText: polished })
    await expect(sent.getByText('제안했습니다. 팀장이 보고 있습니다 (세션 2개에서)', { exact: true })).toBeVisible()
    await expect(sent.getByRole('button', { name: '팀 컨벤션으로 제안' })).toHaveCount(0)

    // 프로젝트 설정 — 제안된 컨벤션에 다듬은 문장과 세션 수가 보인다. 고쳐서 받아들인다
    await openTab(page)
    const offer = await rowHolding(proposed(page), polished)
    await expect(offer.getByText(/님이 제안, 세션 2개에서 되풀이/)).toBeVisible()
    const final = `${polished}: 예외 없이`
    await offer.getByRole('textbox').fill(final)
    await offer.getByRole('button', { name: '받아들이기', exact: true }).click()
    await expectAnnounced(page, '컨벤션으로 받아들였습니다.')
    const accepted = rules(page).getByRole('listitem').filter({ hasText: final })
    await expect(accepted).toBeVisible()
    await expect(accepted.getByText(/^제안에서, /)).toBeVisible()
    // 받아들인 제안은 제안 목록에서 빠진다(끊긴 실행이 남긴 다른 제안이 있을 수 있어 그 줄만 본다)
    await expect(page.locator(`input[value="${polished}"]`)).toHaveCount(0)

    // 코딩 세션 — 정보 판 «AI 가 읽는 것» 에서 펴 본다(이미 열려 있던 세션이다)
    await openSession(page, 'code-session', made.a.id, made.a.title)
    // 정보 판은 세션을 열면 열려 있다
    const info = pane(page, '정보')
    const group = info.getByRole('button', { name: /^팀 컨벤션 \d+/ })
    await group.click()
    await expect(info.getByRole('list', { name: '팀 컨벤션' }).getByText(final, { exact: true })).toBeVisible()

    // 내 설정 — 어떻게 됐는지가 글자로 남는다
    await gotoSurface(page, 'my-settings', { section: 'conventions' })
    await expect(candidates(page).getByRole('listitem').filter({ hasText: polished }).getByText('팀 컨벤션이 됐습니다 (세션 2개에서)', { exact: true })).toBeVisible()
  })

  test('후보를 넘기면 목록에서 빠진다 — 팀장의 «제안된 컨벤션» 에는 간 적이 없다 (my-settings §10)', async ({ page, api, tag }) => {
    const made = await repeat(api.lead, tag, '주석')
    await gotoSurface(page, 'my-settings', { section: 'conventions' })
    const mine = await rowHolding(candidates(page), made.latest)
    await mine.getByRole('button', { name: '넘기기', exact: true }).click()
    await expectAnnounced(page, '넘겼습니다.')
    await expect(page.locator(`input[value="${made.latest}"]`)).toHaveCount(0)

    await openTab(page)
    await expect(page.locator(`input[value="${made.latest}"]`)).toHaveCount(0)
  })
})
