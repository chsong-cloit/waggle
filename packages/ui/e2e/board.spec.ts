import {
  test,
  expect,
  expectSurface,
  gotoSurface,
  openFromRail,
} from './fixtures.ts'
import { cutOff, failWith, fulfillJson } from './helpers/g2.ts'

/**
 * `board` — 스프린트 보드 중 **진행 중인 스프린트가 필요 없는 것**. 기획서 없음 → `docs-v2/02-ux/SURFACES.md` §3.6 ·
 * `design-system/screens/board/README.md` · 화면 `src/screens/board.tsx`.
 *
 * 진행 중인 스프린트 위의 시험(열·카드·옮기기·거절·예외·빠른 조건·묶기·AI 스토리·종료)은 스프린트를 시작해야 해서
 * `board.global.spec.ts` 에 있다 — 진행 중 스프린트는 프로젝트에 하나뿐이고 모든 시험이 같은 판을 본다.
 * 여기서는 판이 «진행 중 스프린트 없음»·«오류»·«오프라인»을 어떻게 말하는지를 스프린트 목록·판 응답을 고정해서 본다
 * (지금 진행 중인 스프린트가 있는지는 남의 시험에 따라 바뀌므로 실제 상태에 기대지 않는다).
 *
 * ── 출처 → 시험 ─────────────────────────────────────────────────────────
 *  SURFACES §2 도달(레일) · X-5 `g b`               → 「들어가기」 둘
 *  §3.6 · §3.17(계획은 백로그에서)                   → 「진행 중인 스프린트가 없으면 빈 열 대신 백로그로 보낸다」
 *  오류 · 저하                                       → 「판을 못 받으면 이유」 · 「끊기면 오프라인」
 */

const ACTIVE = [{ id: 'g2-fake-active', name: '고정한 진행 중', goal: '', state: 'active', startsOn: '2026-01-05', endsOn: '2026-01-16', version: 0 }]

test.describe('보드 — 들어가기', () => {
  test('레일 «보드»로 들어간다 (SURFACES §2)', async ({ page }) => {
    await gotoSurface(page, 'today')
    await openFromRail(page, 'board')
  })

  test('키보드 `g` `b` 로 닿는다 (X-5)', async ({ page }) => {
    await gotoSurface(page, 'today')
    await page.keyboard.press('g')
    await page.keyboard.press('b')
    await expectSurface(page, 'board')
  })
})

test.describe('보드 — 진행 중인 스프린트가 없을 때', () => {
  test('빈 열 넉 장 대신 «진행 중인 스프린트가 없습니다.»와 «백로그로» — 누르면 백로그로 간다 (§3.6 · §3.17)', async ({ page }) => {
    await fulfillJson(page, 'GET', '/api/sprints', [])
    await gotoSurface(page, 'board')
    await expect(page.getByText('진행 중인 스프린트가 없습니다.')).toBeVisible()
    await expect(page.getByText('백로그에서 담을 것을 고르고 시작하세요.')).toBeVisible()
    await expect(page.getByRole('button', { name: '스프린트 종료' })).toHaveCount(0)
    await page.getByRole('link', { name: '백로그로' }).click()
    await expectSurface(page, 'backlog')
  })
})

test.describe('보드 — 오류 · 저하', () => {
  test('판을 못 받으면 서버가 준 이유를 띄운다', async ({ page }) => {
    await fulfillJson(page, 'GET', '/api/sprints', ACTIVE)
    await failWith(page, 'GET', '/api/board', 500, '판을 만들지 못했습니다.')
    await gotoSurface(page, 'board')
    await expect(page.getByRole('heading', { level: 1, name: '보드', exact: true })).toBeVisible()
    await expect(page.getByText('고정한 진행 중')).toBeVisible()
    await expect(page.getByText('판을 만들지 못했습니다.')).toBeVisible()
  })

  test('연결이 끊기면 «오프라인 — 마지막으로 받은 내용입니다.» (저하)', async ({ page }) => {
    await fulfillJson(page, 'GET', '/api/sprints', ACTIVE)
    await cutOff(page, 'GET', '/api/board')
    await gotoSurface(page, 'board')
    await expect(page.getByText('오프라인입니다. 마지막으로 받은 내용입니다.')).toBeVisible()
  })
})
