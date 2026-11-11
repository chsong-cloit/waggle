import type { Page } from '@playwright/test'
import {
  test,
  expect,
  STUB,
  expectSurface,
  gotoSurface,
  publishTeamDoc,
  railItem,
  waitForApi,
  type WaggleApi,
} from './fixtures.ts'
import {
  composer,
  csvFile,
  escapeRegExp,
  newSessionButton,
  pane,
  paneToggle,
  pickEpic,
  runDocTurn,
  sessionIdFromUrl,
  sessionList,
  sessionRow,
  tabTo,
  titleButton,
  turnItem,
  openSession,
} from './helpers/g4.ts'

/**
 * `doc-session` — 문서 세션. 기획서 `docs-v2/06-screens/doc-session.md`, 화면 `src/screens/doc-session.tsx`
 * (뼈대 `src/components/session-frame.tsx`), 시안 `design-system/screens/craft-session/design/`.
 * 서버 계약은 기획서 §6 과 `apps/server/test/v2-core.e2e.mjs` ⑬·⑭ 의 문서 세션 절.
 *
 * 스텁 모델은 「[stub] + 모델이 받은 글 앞 300자」를 답한다 — 답 첫머리는 근거 규칙 문장이고, 그 뒤 «요청:» 에
 * 내가 친 말이 그대로 실린다(그래서 친 말에 ```python 블록을 넣으면 답에도 들어가 «격리 실행» 이 선다).
 * 진행 판·멈춤은 `STUB.slow`, 실패 이유는 `STUB.fail` 로 결정적으로 만든다.
 *
 * ── 기획서 §9 수용 기준 → 시험 ────────────────────────────────────────────
 *  1  스킬이 수십 개여도 첫 화면에 내 세션(스킬 행 없음)   → 「왼쪽 목록에는 세션만 있다 …」
 *  2  «새 세션» → 무엇을 만들까요 · 에픽 · 바로가기(≤6) · 스킬 전체 보기 → 「«새 세션» 을 누르면 …」
 *  3  바로가기 → 입력에 들어가고, 보내면 세션·턴             → 「바로가기 «/이름» 을 누르면 …」
 *  4  도는 동안 진행 판에 단계가 늘고, 답이 쓰이는 대로       → 「도는 동안 진행 판에 …」
 *       ⚠ «답이 쓰이는 대로»(draft)는 **자동화 못 함** — 스텁은 늦추기(`SLOW`)를 답을 흘리기 **전에** 한 번 걸고,
 *         조각은 10ms 간격으로 끝난다. 쓰이는 중인 답을 화면이 잡는 순간이 결정적이지 않다(v2-core ⑬ 도 같은 이유로
 *         «보였다»를 단언하지 않는다). 조각 사이를 늦추는 지시자가 생기면 붙인다.
 *  5  실패한 턴은 진행 판·턴 상태 줄에 이유                    → 「모델이 실패하면 …」
 *  6  개인 문서로 저장 → 저장했습니다 · 문서 열기 → 그 문서    → 「답 아래 «개인 문서로 저장» …」
 *  7  결과물 판에 답·격리 결과, 누르면 그 자리로               → 「결과물 판에 답과 격리 실행 결과가 모이고 …」
 *  8  맥락 판 — 참조 이슈 좁히기 · 참조 문서 고정 · 데이터 올리기 → 「맥락 판에서 …」
 *  9  입력의 + 로 파일 올리기                                   → 「입력의 + 로 파일을 올리면 …」
 * 10  도는 턴이 있으면 «멈춤» · 보내기 안내                     → 「도는 동안 진행 판에 …」(안내·버튼) · 「«멈춤» 을 누르면 …」
 * 11  `#/doc-session?session=` 로 그 세션이 열린다              → 「주소의 ?session= 으로 …」
 * 12  키보드만으로 새 세션 → 보내기 → 저장                      → 「키보드만으로 …」
 *
 * 그 밖에 §4 컨트롤(이름 바꾸기 #6 · 에픽 칩 #7 · 판 토글 #8 · 세션 닫기 #9 · 답 복사 #11 · 격리 실행 #12 · `/` 메뉴 #17 ·
 * 줄바꿈 #16 · 세션 행 ↑↓ #2), §5 상태(empty · 오류 줄 · 권한 없음), §8(aria-pressed · region · aria-live) ·
 * 좁은 창(뼈대 머리말 «판이 열린 동안 세션 목록을 접는다»)을 따로 본다.
 *
 * ── 결함 ─────────────────────────────────────────────────────────────
 *  - 「멈춘 턴은 «취소됨» 으로만 보이고 …」 — 멈춘 턴 아래 서버 코드값 `cancelled` 가 이유처럼 붙던 것(2026-10-24 잡았고 고쳤다).
 *  - 격리 실행 결과가 답 **위에** 서곤 하던 것 — 실행 상세의 산출물에 순서가 없었다. 서버가 이제 만든 순서(`createdAt`)로 준다
 *    (`run.service.ts` getRun, 2026-10-24). 「결과물 판에 …」 시험이 순서를 단언한다 — ⚠ E2E 스택을 다시 빌드한 뒤에야 결정적이다.
 *
 * ── 자동화 못 한 것 ────────────────────────────────────────────────────
 *  - §9-4 «답이 쓰이는 대로» — 위 ⚠.
 *  - §4 #13 되묻기(고르기·답하기) — 문서 세션 턴은 `ask` 단계를 세우지 않는다(`doc-session.service.ts` runTurn 에
 *    되묻기 길이 없다). 스텁 지시자로도 만들 수 없다.
 *  - §5 저하 «오프라인 줄» · «AI 미연결» — 스택을 내려야 한다(공유 스택이라 하지 않는다).
 *  - §4 #23 «더 보기» · «다시 읽기» — 요약이 판 너비를 넘칠 때만 / 읽기가 끝난 뒤에만 선다. 요약 잡은 한 줄
 *    (`attachment.digest` concurrency 1)로 모든 시험이 같이 서서, 언제 끝나는지가 남의 시험에 달린다.
 *  - §2 도달 «홈의 되묻기» — 되묻기 단계가 생기지 않는다(위 #13).
 */

const STEP = /^팀 문서/ // 진행 판의 첫 단계 — 「팀 문서 N건 중 실린 …」 또는 「팀 문서 — 범위 안에 팀 문서가 없습니다」

/** 이 시험만의 에픽과 문서 세션 하나(턴 없음). */
async function freshDocSession(api: WaggleApi, tag: string, title = `문서 세션 ${tag}`) {
  const epic = await api.createEpic({ title: `문서 세션 에픽 ${tag}` })
  const session = await api.createDocSession({ epicId: epic.id, title })
  return { epic, session }
}

/** 시작 화면 — 모달이 아니라 대화 자리의 영역(«새 문서 세션»). */
const startRegion = (page: Page) => page.getByRole('region', { name: '새 문서 세션' })
const sendButton = (page: Page) => page.getByRole('button', { name: '보내기', exact: true })
const stopButton = (page: Page) => page.getByRole('button', { name: '멈춤', exact: true })

test.describe('문서 세션 — 목록과 시작 화면', () => {
  test('왼쪽 목록에는 세션만 있다 — 스킬이 수십 개여도 내 세션이 첫 화면에 보이고, 스킬 행·«공통»·«내 것» 머리가 없다 (§9-1 · §3)', async ({ page, api, tag }) => {
    const { epic, session } = await freshDocSession(api.member, tag, `목록 ${tag}`)
    const skills = await api.member.ok<Array<{ name: string }>>('GET', '/api/skills')
    // 전제 — 스킬이 «수십 개» 다(시드 BMAD 묶음). 적으면 이 시험은 아무것도 증명하지 않는다.
    expect(skills.length).toBeGreaterThanOrEqual(20)

    await gotoSurface(page, 'doc-session')
    const list = sessionList(page)
    await expect(list.getByRole('heading', { name: '내 세션', exact: true })).toBeVisible()

    // 세션 행이 «새 세션» 바로 밑, 첫 화면에서 시작한다 — 어느 세션이 첫 줄인지는 남의 시험에 달려 있어 묻지 않는다
    // (목록의 첫 버튼은 «새 세션», 둘째가 첫 세션 행)
    await expect(sessionList(page).getByRole('button').nth(1)).toBeInViewport()
    const row = sessionRow(page, session.title)
    await expect(row).toBeVisible()
    // 행마다 에픽 이름이 붙는다(§3 세션 목록)
    await expect(row).toContainText(epic.title)

    // 스킬은 목록에 없다 — 시작 화면 바로가기와 `/` 메뉴가 부른다
    for (const s of skills.slice(0, 12)) {
      await expect(list.getByText(s.name, { exact: true })).toHaveCount(0)
      await expect(list.getByText(`/${s.name}`, { exact: true })).toHaveCount(0)
    }
    // 버리는 문구(§7) — 왼쪽 목록 머리 「공통」·「내 것」
    await expect(list.getByText('공통', { exact: true })).toHaveCount(0)
    await expect(list.getByText('내 것', { exact: true })).toHaveCount(0)
  })

  test('«새 세션» 을 누르면 대화 자리에 「무엇을 만들까요?」 · 에픽 고르기 · 스킬 바로가기(최대 6, 내 것 먼저) · «스킬 전체 보기» 가 선다 (§9-2 · §3 시작 화면 · §7)', async ({ page, api, tag }) => {
    // 「내 것 먼저」를 보려면 내 스킬이 하나는 있어야 한다. 이름순 목록 앞에 서게 `00-` 로 시작한다.
    const mine = await api.member.ok<{ id: string; name: string }>('POST', '/api/skills', { name: `00-g4-바로가기-${tag}`, descript: 'UI 시험이 만든 내 스킬' })
    try {
      await gotoSurface(page, 'doc-session')
      await newSessionButton(page).click()

      const start = startRegion(page)
      await expect(start.getByRole('heading', { name: '무엇을 만들까요?', exact: true })).toBeVisible()
      await expect(start.getByText('세션은 에픽 하나를 맥락으로 씁니다.', { exact: true })).toBeVisible()
      // 모달이 아니다
      await expect(page.getByRole('dialog')).toHaveCount(0)
      await expect(start.getByRole('button', { name: /^에픽/ })).toContainText('에픽 · ')
      // 낭독 이름은 보이는 글 그대로 — «에픽 에픽 · …» 으로 두 번 읽히지 않는다
      await expect(start.getByRole('button', { name: /^에픽 · / })).toBeVisible()
      await expect(start.getByRole('button', { name: /^에픽 에픽/ })).toHaveCount(0)
      await expect(composer(page)).toHaveAttribute('placeholder', '무엇을 만들지 입력하세요 · / 로 스킬')
      // 키보드로 바로 이어 치게 — «새 세션» 을 누르면 입력에 커서가 선다
      await expect(composer(page)).toBeFocused()
      await expect(start.getByText('엔터로 보냅니다 · 줄바꿈은 Shift+Enter', { exact: true })).toBeVisible()
      await expect(newSessionButton(page)).toBeVisible()

      const shortcuts = start.getByRole('button', { name: /^\// })
      await expect(shortcuts.first()).toBeVisible()
      const names = (await shortcuts.allTextContents()).map((t) => t.trim().replace(/^\//, ''))
      const all = await api.member.ok<Array<{ name: string; published: boolean }>>('GET', '/api/skills')
      expect(names.length).toBe(Math.min(6, all.length))
      expect(names).toContain(mine.name)
      // 내 것 먼저, 그다음 공통 — 공통 스킬 뒤에 내 스킬이 오지 않는다
      const published = names.map((n) => all.find((s) => s.name === n)?.published)
      expect(published).toEqual([...published].sort((a, b) => Number(a) - Number(b)))

      // 쓰던 글이 있으면 지우지 않고 다음 줄로 내린다(`/이름` 다음 줄부터가 요청이다)
      await composer(page).fill(`쓰던 글 ${tag}`)
      await start.getByRole('button', { name: `/${mine.name}`, exact: true }).click()
      await expect(composer(page)).toHaveValue(`/${mine.name}\n쓰던 글 ${tag}`)

      await start.getByRole('link', { name: '스킬 전체 보기', exact: true }).click()
      await expectSurface(page, 'skills')
    } finally {
      await api.member.call('DELETE', `/api/skills/${mine.id}`)
    }
  })

  test('바로가기 «/이름» 을 누르면 입력에 들어가고, 보내면 그 에픽으로 세션이 생기고 턴이 돈다 — 이름은 첫 말 (§9-3 · §4-3·4·5)', async ({ page, api, tag }) => {
    const epic = await api.member.createEpic({ title: `바로가기 에픽 ${tag}` })
    const skill = await api.member.ok<{ id: string; name: string }>('POST', '/api/skills', { name: `00-g4-보내기-${tag}` })
    try {
      await gotoSurface(page, 'doc-session')
      await newSessionButton(page).click()
      const start = startRegion(page)
      await pickEpic(page, start, epic.title)

      await start.getByRole('button', { name: `/${skill.name}`, exact: true }).click()
      await expect(composer(page)).toHaveValue(`/${skill.name} `)
      await expect(composer(page)).toBeFocused()
      await page.keyboard.type(`주간 보고 정리 ${tag}`)
      const input = `/${skill.name} 주간 보고 정리 ${tag}`

      const made = waitForApi(page, 'POST', '/api/doc-sessions')
      const turned = waitForApi(page, 'POST', /^\/api\/doc-sessions\/[^/]+\/turns$/)
      await page.keyboard.press('Enter')
      const created = await (await made).json()
      expect((await turned).ok()).toBe(true)

      // 세션이 생기고 그 세션이 열린다 — 이름은 첫 말, 에픽은 고른 것
      expect(created.title).toBe(input)
      await expect(titleButton(page, input)).toBeVisible()
      await expect(page.getByRole('link', { name: epic.title, exact: true })).toHaveAttribute('href', `#/epics?epic=${epic.id}`)
      await expect.poll(() => sessionIdFromUrl(page)).toBe(created.id)
      await expect(sessionRow(page, input)).toHaveAttribute('aria-current', 'page')
      await expect(startRegion(page)).toHaveCount(0)

      // 턴이 돌아 끝난다
      const turn = turnItem(page, input)
      await expect(turn.getByText('완료', { exact: true })).toBeVisible({ timeout: 30_000 })
      await expect(turn.getByRole('button', { name: '개인 문서로 저장', exact: true })).toBeVisible()
    } finally {
      await api.member.call('DELETE', `/api/skills/${skill.id}`)
    }
  })

  test('주소의 ?session= 으로 그 세션이 열린다 — 턴이 없으면 판마다 비어 있다고 말한다 (§9-11 · §5 empty · §7)', async ({ page, api, tag }) => {
    const { session } = await freshDocSession(api.member, tag, `딥링크 ${tag}`)
    await openSession(page, 'doc-session', session.id, session.title)

    await expect(titleButton(page, session.title)).toBeVisible()
    await expect(sessionRow(page, session.title)).toHaveAttribute('aria-current', 'page')
    await expect(page.getByText('무엇을 만들지 입력하세요.', { exact: true })).toBeVisible()
    await expect(composer(page)).toHaveAttribute('placeholder', '무엇을 만들지 입력하세요 · / 로 스킬')

    // 진행 판은 기본으로 열려 있다
    await expect(pane(page, '진행').getByText('아직 돌린 턴이 없습니다.', { exact: true })).toBeVisible()
    await paneToggle(page, '결과물').click()
    await expect(pane(page, '결과물').getByText('아직 나온 결과물이 없습니다.', { exact: true })).toBeVisible()
    await paneToggle(page, '맥락').click()
    await expect(pane(page, '맥락').getByText('올리면 «정리해 줘» 라고 시킬 수 있습니다.', { exact: true })).toBeVisible()
  })

  test('남의 세션 id 로 직접 들어오면 「세션을 찾을 수 없습니다.」 — 있는지 없는지를 가르지 않는다 (§5 권한 없음 · A-10)', async ({ page, api, tag }) => {
    const epic = await api.lead.createEpic({ title: `남의 세션 에픽 ${tag}` })
    const others = await api.lead.createDocSession({ epicId: epic.id, title: `팀장의 세션 ${tag}` })

    await gotoSurface(page, 'doc-session', { session: others.id })
    await expect(page.getByText('세션을 찾을 수 없습니다.', { exact: true })).toBeVisible()
    await expect(page.getByText(others.title)).toHaveCount(0)
    await expect(sessionRow(page, others.title)).toHaveCount(0)
  })
})

test.describe('문서 세션 — 턴', () => {
  test('도는 동안 진행 판에 단계와 «쓰는 중» 이 서고, 목록 행에 «도는 중» 이 글자로 뜨며, 입력 줄은 «멈춤» 과 안내를 보인다 — 끝나면 «완료» 와 걸린 시간 (§9-4 · §9-10 · §8)', async ({ page, api, tag }) => {
    const { session } = await freshDocSession(api.member, tag, `진행 ${tag}`)
    await openSession(page, 'doc-session', session.id, session.title)

    const input = `진행을 보여 줘 ${tag} ${STUB.slow(6000)}`
    await composer(page).fill(input)
    const turned = waitForApi(page, 'POST', `/api/doc-sessions/${session.id}/turns`)
    await composer(page).press('Enter')
    expect((await turned).ok()).toBe(true)

    const progress = pane(page, '진행')
    await expect(progress).toHaveAttribute('aria-live', 'polite')
    await expect(progress.getByText(STEP).first()).toBeVisible()
    await expect(progress.getByText('쓰는 중', { exact: true })).toBeVisible()
    await expect(turnItem(page, input).getByText('실행 중', { exact: true })).toBeVisible()
    // 도는 중은 색만이 아니라 글자로(§8) — 목록 행의 낭독 글자. 코딩 세션과 같은 말이다(§7 «도는 중 — »).
    await expect(sessionRow(page, session.title)).toContainText('도는 중 —')

    // 도는 턴이 있으면 보내지 않는다 — «멈춤» 과 그 이유가 입력 줄에
    await expect(stopButton(page)).toBeVisible()
    await expect(page.getByText('도는 턴이 끝나거나 멈춘 뒤에 보낼 수 있습니다.', { exact: true })).toBeVisible()
    await expect(sendButton(page)).toHaveCount(0)

    // 끝 — 진행 판에 끝 줄과 걸린 시간, 턴 상태 줄은 «완료»
    await expect(progress.getByText(/이 턴에 걸린 시간 — /).first()).toBeVisible({ timeout: 30_000 })
    await expect(progress.getByText('쓰는 중', { exact: true })).toHaveCount(0)
    await expect(turnItem(page, input).getByText('완료', { exact: true })).toBeVisible()
    await expect(sendButton(page)).toBeVisible()
    await expect(stopButton(page)).toHaveCount(0)
    await expect(sessionRow(page, session.title)).not.toContainText('도는 중 —')
  })

  test('«멈춤» 을 누르면 도는 턴이 멈추고 «취소됨» 으로 남으며, 다시 보낼 수 있다 (§9-10 · §4-19)', async ({ page, api, tag }) => {
    const { session } = await freshDocSession(api.member, tag, `멈춤 ${tag}`)
    await openSession(page, 'doc-session', session.id, session.title)

    const input = `오래 걸리는 일 ${tag} ${STUB.slow(20000)}`
    await composer(page).fill(input)
    await composer(page).press('Enter')
    await expect(stopButton(page)).toBeVisible()

    const cancelled = waitForApi(page, 'POST', /^\/api\/doc-sessions\/[^/]+\/turns\/[^/]+\/cancel$/)
    await stopButton(page).click()
    expect((await cancelled).ok()).toBe(true)

    await expect(turnItem(page, input).getByText('취소됨', { exact: true })).toBeVisible()
    await expect(pane(page, '진행').getByText(/^취소됨/).first()).toBeVisible()
    await expect(sendButton(page)).toBeVisible()
    await expect(stopButton(page)).toHaveCount(0)
    await expect(page.getByText('엔터로 보냅니다 · 줄바꿈은 Shift+Enter', { exact: true })).toBeVisible()
  })

  /*
   * 멈춘 턴의 서버 사유는 코드값 `cancelled` 다(`doc-session.service.ts` cancelTurn → `failRun(turn.runId, 'cancelled')`).
   * 예전 화면은 그것을 이유처럼 붙여 «취소됨 — cancelled» 를 띄웠다(2026-10-24 이 시험이 잡았다). 이제 이유는 실패에만 붙는다 —
   * 사람이 멈춘 것은 실패가 아니고, 영어 코드값은 사람이 읽는 이유가 아니다([render-not-dump] · 기획서 §5 「{상태} — {이유}」).
   */
  test('멈춘 턴은 «취소됨» 으로만 보이고, 서버의 코드값(cancelled)을 이유처럼 붙이지 않는다 (§5 · §7 실행 상태)', async ({ page, api, tag }) => {
    const { session } = await freshDocSession(api.member, tag, `멈춘 턴 ${tag}`)
    const input = `멈출 턴 ${tag} ${STUB.slow(20000)}`
    const t = await api.member.ok<{ turnId: string }>('POST', `/api/doc-sessions/${session.id}/turns`, { input })
    await api.member.ok('POST', `/api/doc-sessions/${session.id}/turns/${t.turnId}/cancel`)

    await openSession(page, 'doc-session', session.id, session.title)
    const turn = turnItem(page, input)
    await expect(turn.getByText('취소됨', { exact: true })).toBeVisible()
    // 실행(이유가 든 쪽)까지 받은 뒤에 본다 — 진행 판의 끝 줄은 실행을 받아야 선다. 그 전에 보면 이유가 아직 없어 그냥 지나간다.
    await expect(pane(page, '진행').getByText(/이 턴에 걸린 시간 — /).first()).toBeVisible()
    await expect(pane(page, '진행').getByText(/^취소됨/).first()).toBeVisible()
    await expect(turn).not.toContainText('cancelled')
    await expect(pane(page, '진행')).not.toContainText('cancelled')
  })

  test('모델이 실패하면 턴 상태 줄과 진행 판에 «실패 — 이유» 가 서버 사정 그대로 보인다 (§9-5 · §5 오류)', async ({ page, api, tag }) => {
    const { session } = await freshDocSession(api.member, tag, `실패 ${tag}`)
    await openSession(page, 'doc-session', session.id, session.title)

    const input = `실패할 요청 ${tag} ${STUB.fail(503)}`
    await composer(page).fill(input)
    await composer(page).press('Enter')

    const turn = turnItem(page, input)
    await expect(turn.getByText('실패', { exact: true })).toBeVisible({ timeout: 30_000 })
    await expect(turn.getByText(/^— LLM 호출 실패 503/)).toBeVisible()
    await expect(pane(page, '진행').getByText(/^실패 — LLM 호출 실패 503/).first()).toBeVisible()
    // 실패한 턴 뒤에도 세션은 산다 — 다시 보낼 수 있다
    await composer(page).fill(`다시 ${tag}`)
    await expect(sendButton(page)).toBeEnabled()
  })

  test('답 아래 «개인 문서로 저장» → 「개인 문서로 저장했습니다.」 · «문서 열기» 는 그 문서로 간다 — 결과물 판에 «개인 문서로 저장함», «답 복사» 는 답을 복사한다 (§9-6 · §4-10·11 · §7)', async ({ page, context, api, tag }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    const { session } = await freshDocSession(api.member, tag, `저장 ${tag}`)
    const input = `저장할 답 ${tag}`
    await runDocTurn(api.member, session.id, input)

    await openSession(page, 'doc-session', session.id, session.title)
    const turn = turnItem(page, input)
    await expect(turn.getByText('완료', { exact: true })).toBeVisible()
    // 승인 절차가 없어졌다 — 팀 문서로 올리는 길을 말한다.
    await expect(turn.getByText('팀 문서로 올리려면 문서를 열어 «팀 문서로 올리기» 를 누르세요.', { exact: true })).toBeVisible()
    await expect(turn.getByText('팀 문서가 되려면 팀장 승인이 필요합니다.', { exact: true })).toHaveCount(0)

    // 답 복사
    await turn.getByRole('button', { name: '답 복사', exact: true }).click()
    await expect(turn.getByRole('button', { name: '복사했습니다', exact: true })).toBeVisible()
    expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('[stub]')

    // 개인 문서로 저장
    const saved = waitForApi(page, 'POST', '/api/docs')
    await turn.getByRole('button', { name: '개인 문서로 저장', exact: true }).click()
    const doc = await (await saved).json()
    await expect(turn.getByText('개인 문서로 저장했습니다.')).toBeVisible()
    const openDoc = turn.getByRole('link', { name: '문서 열기', exact: true })
    await expect(openDoc).toHaveAttribute('href', `#/knowledge?doc=${doc.id}`)

    await paneToggle(page, '결과물').click()
    await expect(pane(page, '결과물').getByText('개인 문서로 저장함', { exact: true })).toBeVisible()

    await openDoc.click()
    await expectSurface(page, 'knowledge')
    await expect(page.getByRole('heading', { level: 1, name: session.title, exact: true })).toBeVisible()
  })

  test('결과물 판에 답과 격리 실행 결과가 모이고, 누르면 대화의 그 자리로 간다 — «격리 실행» · «쓴 코드 보기» (§9-7 · §4-12·20 · §7)', async ({ page, api, tag }) => {
    const { session } = await freshDocSession(api.member, tag, `결과물 ${tag}`)
    // 친 말이 답에 실리므로(머리 주석) 답에 파이썬 블록이 생긴다 — «격리 실행» 이 선다
    const input = `표로 정리 ${tag}\n\`\`\`python\nprint("g4-" + "${tag}")\n\`\`\``
    await runDocTurn(api.member, session.id, input)

    await openSession(page, 'doc-session', session.id, session.title)
    const turn = turnItem(page, input)
    await expect(turn.getByText('완료', { exact: true })).toBeVisible()

    const sandboxed = waitForApi(page, 'POST', /^\/api\/runs\/[^/]+\/sandbox$/)
    await turn.getByRole('button', { name: '격리 실행', exact: true }).click()
    expect((await sandboxed).ok()).toBe(true)

    // 대화의 격리 실행 결과 덩어리 — 바깥 `section`(대화 전체)도 같은 머리를 품으므로 가장 안쪽 것
    const result = page.locator('section').filter({ has: page.getByRole('heading', { name: '격리 실행 결과', exact: true }) }).last()
    await expect(result).toBeVisible()
    await expect(result.getByText(`g4-${tag}`, { exact: true })).toBeVisible()
    await result.getByRole('button', { name: '쓴 코드 보기', exact: true }).click()
    await expect(result.getByText(`print("g4-" + "${tag}")`)).toBeVisible()
    await expect(result.getByText('바깥과 끊긴 곳에서 실행한 코드입니다.', { exact: true })).toBeVisible()
    await result.getByRole('button', { name: '코드 닫기', exact: true }).click()
    await expect(result.getByText('바깥과 끊긴 곳에서 실행한 코드입니다.', { exact: true })).toHaveCount(0)

    await paneToggle(page, '결과물').click()
    const results = pane(page, '결과물')
    /*
     * 답 행은 답의 첫 줄(마크다운 머리표 없이), 격리 행은 «격리 실행 결과». **만든 순서대로 선다** — 답이 먼저, 격리 결과가 뒤.
     * 예전에는 실행 상세의 산출물에 순서가 없어(`run.service.ts` getRun 에 orderBy 없음) 격리 결과가 답 위에 서곤 했다
     * (2026-10-24 API 로 4번 중 3번 · 12번 중 3~10번). 서버가 이제 `createdAt` 순으로 준다.
     * ⚠ 이 순서 단언은 E2E 스택을 다시 빌드한 뒤에야 결정적이다 — 옛 이미지에서는 가끔 빨갛다(스택 재빌드 뒤 확인 필요).
     */
    const rows = results.getByRole('button')
    await expect(rows).toHaveCount(2)
    await expect(rows.nth(0)).toHaveAccessibleName(/^\[stub\]/)
    await expect(rows.nth(1)).toHaveAccessibleName('격리 실행 결과')
    const answerRow = results.getByRole('button', { name: /^\[stub\]/ })
    await expect(answerRow).toBeVisible()

    await results.getByRole('button', { name: '격리 실행 결과', exact: true }).click()
    await expect(page.locator(':focus')).toContainText(`g4-${tag}`)
    await expect(page.locator(':focus').getByRole('heading', { name: '격리 실행 결과' })).toBeVisible()

    await answerRow.click()
    await expect(page.locator(':focus')).toContainText('[stub]')
    await expect(page.locator(':focus').getByRole('button', { name: '개인 문서로 저장' })).toBeVisible()
  })

  test('입력의 + 로 파일을 올리면 맥락 판이 열리고 그 파일이 데이터에 선다 (§9-9 · §4-15)', async ({ page, api, tag }) => {
    const { session } = await freshDocSession(api.member, tag, `올리기 ${tag}`)
    await openSession(page, 'doc-session', session.id, session.title)
    await expect(titleButton(page, session.title)).toBeVisible()

    const file = csvFile(`입력-${tag}.csv`, tag)
    const chooser = page.waitForEvent('filechooser')
    const uploaded = waitForApi(page, 'POST', `/api/doc-sessions/${session.id}/data`)
    // 맥락 판이 닫혀 있을 때는 입력 왼쪽의 `+` 하나뿐이다
    await page.getByRole('button', { name: '파일 올리기', exact: true }).click()
    await (await chooser).setFiles(file)
    expect((await uploaded).ok()).toBe(true)

    const context = pane(page, '맥락')
    await expect(context).toBeVisible()
    await expect(paneToggle(page, '맥락')).toHaveAttribute('aria-pressed', 'true')
    await expect(context.getByRole('button', { name: file.name, exact: true })).toBeVisible()
    await expect(context.getByText('1KB', { exact: true })).toBeVisible()
  })
})

test.describe('문서 세션 — 판', () => {
  test('판 토글 셋 — 누르면 그 판이 열리고(aria-pressed · region) 다시 누르면 닫힌다. 판은 하나씩, 연 판은 다시 열어도 남는다 (§4-8 · §7 · §8)', async ({ page, api, tag }) => {
    const { session } = await freshDocSession(api.member, tag, `판 ${tag}`)
    await openSession(page, 'doc-session', session.id, session.title)

    // 판 토글은 «판» 이라는 이름의 묶음이다(§7)
    await expect(page.getByRole('group', { name: '판', exact: true }).getByRole('button')).toHaveCount(3)
    // 처음에는 진행 판이 열려 있다
    await expect(page.getByRole('button', { name: '진행 판 닫기', exact: true })).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByRole('button', { name: '결과물 판 열기', exact: true })).toHaveAttribute('aria-pressed', 'false')
    await expect(page.getByRole('button', { name: '맥락 판 열기', exact: true })).toHaveAttribute('aria-pressed', 'false')
    await expect(pane(page, '진행')).toBeVisible()
    await expect(pane(page, '진행').getByRole('heading', { name: '진행', exact: true })).toBeVisible()

    for (const label of ['결과물', '맥락', '진행'] as const) {
      await page.getByRole('button', { name: `${label} 판 열기`, exact: true }).click()
      await expect(pane(page, label)).toBeVisible()
      await expect(page.getByRole('button', { name: `${label} 판 닫기`, exact: true })).toHaveAttribute('aria-pressed', 'true')
      // 판은 하나만 선다
      await expect(page.getByRole('region', { name: /판$/ })).toHaveCount(1)
      // 진행 판만 바뀌는 대로 읽힌다
      if (label === '진행') await expect(pane(page, label)).toHaveAttribute('aria-live', 'polite')
      else expect(await pane(page, label).getAttribute('aria-live')).toBeNull()
    }

    await page.getByRole('button', { name: '진행 판 닫기', exact: true }).click()
    await expect(page.getByRole('region', { name: /판$/ })).toHaveCount(0)
    await expect(page.getByRole('button', { name: '진행 판 열기', exact: true })).toHaveAttribute('aria-pressed', 'false')
    // 판을 닫아도 대화·입력은 그대로
    await expect(composer(page)).toBeVisible()

    // 열어 둔 판은 이 기계에 남는다 — 새로 열어도 같은 판
    await page.getByRole('button', { name: '맥락 판 열기', exact: true }).click()
    await page.reload()
    await expect(pane(page, '맥락')).toBeVisible()
  })

  test('좁은 창(1024)에서는 판이 열린 동안 세션 목록을 접고, 판을 닫으면 돌아온다 — 대화는 그 자리에 남는다 (뼈대 SessionFrame · §3)', async ({ page, api, tag }) => {
    const { session } = await freshDocSession(api.member, tag, `좁은 창 ${tag}`)
    const input = `좁은 창의 대화 ${tag}`
    await runDocTurn(api.member, session.id, input)

    await page.setViewportSize({ width: 1024, height: 768 })
    await openSession(page, 'doc-session', session.id, session.title)
    const bubble = page.getByText(input, { exact: true })
    await expect(bubble).toBeVisible()

    // 진행 판이 열려 있다 → 목록이 접힌다
    await expect(pane(page, '진행')).toBeVisible()
    await expect(sessionList(page)).toBeHidden()
    await expect(bubble).toBeVisible()

    await paneToggle(page, '진행').click()
    await expect(pane(page, '진행')).toHaveCount(0)
    await expect(sessionList(page)).toBeVisible()
    await expect(bubble).toBeVisible()

    await paneToggle(page, '결과물').click()
    await expect(sessionList(page)).toBeHidden()
    await expect(bubble).toBeVisible()
  })

  test('맥락 판에서 참조 이슈를 좁히고(«전체로»로 되돌리고), 참조 문서를 고정하고, 데이터 파일을 올려 펴 보고 뺀다 (§9-8 · §4-21·22·23)', async ({ page, api, tag }) => {
    const epic = await api.member.createEpic({ title: `맥락 에픽 ${tag}` })
    const a = await api.member.createIssue({ type: 'task', title: `참조 이슈 가 ${tag}`, epicId: epic.id })
    await api.member.createIssue({ type: 'task', title: `참조 이슈 나 ${tag}`, epicId: epic.id })
    const doc = await publishTeamDoc(api.member, { title: `맥락 팀 문서 ${tag}`, content: `# 개요\n맥락 판 시험 ${tag}`, epicId: epic.id })
    const session = await api.member.createDocSession({ epicId: epic.id, title: `맥락 ${tag}` })

    await openSession(page, 'doc-session', session.id, session.title)
    await paneToggle(page, '맥락').click()
    const ctx = pane(page, '맥락')

    // 에픽
    await expect(ctx.getByRole('link', { name: epic.title, exact: true })).toHaveAttribute('href', `#/epics?epic=${epic.id}`)

    // 참조 이슈 — 기본은 에픽 전체, 좁히면 고른 것만
    await expect(ctx.getByText('에픽 전체 2건', { exact: true })).toBeVisible()
    const narrow = ctx.getByRole('button', { name: '좁히기', exact: true })
    await expect(narrow).toHaveAttribute('aria-expanded', 'false')
    await narrow.click()
    const issueBox = ctx.getByRole('checkbox', { name: new RegExp(escapeRegExp(a.title)) })
    await expect(issueBox).toBeVisible()
    // 체크는 서버가 받은 뒤에 켜진다(제어 칸) — `check()` 는 누른 즉시 바뀌기를 기대하므로 누르고 기다린다
    let put = waitForApi(page, 'PUT', `/api/doc-sessions/${session.id}/issues`)
    await issueBox.click()
    expect((await put).ok()).toBe(true)
    await expect(ctx.getByText('고른 1건', { exact: true })).toBeVisible()
    await expect(issueBox).toBeChecked()
    put = waitForApi(page, 'PUT', `/api/doc-sessions/${session.id}/issues`)
    await ctx.getByRole('button', { name: '전체로', exact: true }).click()
    expect((await put).ok()).toBe(true)
    await expect(ctx.getByText('에픽 전체 2건', { exact: true })).toBeVisible()

    // 참조 문서 — 고정하면 요청과 안 맞아도 싣는다
    await expect(ctx.getByText('참조 문서', { exact: true })).toBeVisible()
    await ctx.getByRole('button', { name: '고정', exact: true }).click()
    const docBox = ctx.getByRole('checkbox', { name: new RegExp(escapeRegExp(doc.title)) })
    put = waitForApi(page, 'PUT', `/api/doc-sessions/${session.id}/docs`)
    await docBox.click()
    expect((await put).ok()).toBe(true)
    await expect(ctx.getByText('고정 1건 · 나머지는 요청에 맞는 것', { exact: true })).toBeVisible()
    await expect(docBox).toBeChecked()
    put = waitForApi(page, 'PUT', `/api/doc-sessions/${session.id}/docs`)
    await ctx.getByRole('button', { name: '고정 해제', exact: true }).click()
    expect((await put).ok()).toBe(true)
    await expect(ctx.getByText(/^\d+건 중 요청에 맞는 것$/)).toBeVisible()

    // 데이터 — 올리고, 이름을 눌러 요약을 펴고, × 로 뺀다
    await expect(ctx.getByText('올리면 «정리해 줘» 라고 시킬 수 있습니다.', { exact: true })).toBeVisible()
    const file = csvFile(`맥락-${tag}.csv`, tag)
    const chooser = page.waitForEvent('filechooser')
    await ctx.getByRole('button', { name: '파일 올리기', exact: true }).click()
    await (await chooser).setFiles(file)
    const fileButton = ctx.getByRole('button', { name: file.name, exact: true })
    await expect(fileButton).toBeVisible()
    await expect(ctx.getByText(/^(읽는 중|AI 가 읽음|AI 가 못 읽음|읽다 실패)$/)).toBeVisible()
    await expect(ctx.getByText('올리면 «정리해 줘» 라고 시킬 수 있습니다.', { exact: true })).toHaveCount(0)

    await expect(fileButton).toHaveAttribute('aria-expanded', 'false')
    await fileButton.click()
    await expect(fileButton).toHaveAttribute('aria-expanded', 'true')
    // 펼친 자리 — 파일 이름 머리 + 요약(또는 «읽는 중» 사유)
    await expect(ctx.getByText(file.name, { exact: true })).toHaveCount(2)

    const removed = waitForApi(page, 'DELETE', /^\/api\/doc-sessions\/[^/]+\/data\/[^/]+$/)
    await ctx.getByRole('button', { name: `${file.name} 빼기`, exact: true }).click()
    expect((await removed).ok()).toBe(true)
    await expect(fileButton).toHaveCount(0)
    await expect(ctx.getByText('올리면 «정리해 줘» 라고 시킬 수 있습니다.', { exact: true })).toBeVisible()
  })
})

test.describe('문서 세션 — 머리줄', () => {
  test('세션 이름을 눌러 고친다 — Enter 는 저장(PATCH), Esc 는 취소, 너무 긴 이름은 오류 줄에 서버 사정 그대로 (§4-6 · §6 · §5 오류 · §7 「세션 이름 바꾸기」)', async ({ page, api, tag }) => {
    const { session } = await freshDocSession(api.member, tag, `옛 이름 ${tag}`)
    await openSession(page, 'doc-session', session.id, session.title)

    const renamed = `새 이름 ${tag}`
    await titleButton(page, session.title).click()
    const field = page.getByRole('textbox', { name: '세션 이름 바꾸기', exact: true })
    await expect(field).toBeFocused()
    await expect(field).toHaveValue(session.title)
    await field.fill(renamed)
    const patched = waitForApi(page, 'PATCH', `/api/doc-sessions/${session.id}`)
    await field.press('Enter')
    const res = await patched
    expect(res.ok()).toBe(true)
    expect(res.request().postDataJSON()).toEqual({ title: renamed })
    await expect(titleButton(page, renamed)).toBeVisible()
    await expect(titleButton(page, renamed)).toBeFocused()
    await expect(sessionRow(page, renamed)).toBeVisible()

    // Esc 는 아무것도 보내지 않고 되돌린다
    let patchedAgain = false
    page.on('request', (r) => { if (r.method() === 'PATCH' && r.url().includes(`/api/doc-sessions/${session.id}`)) patchedAgain = true })
    await titleButton(page, renamed).click()
    await field.fill(`버릴 이름 ${tag}`)
    await field.press('Escape')
    await expect(titleButton(page, renamed)).toBeVisible()
    expect(patchedAgain).toBe(false)

    // 서버가 막으면 그 사정을 머리줄 아래 오류 줄에
    await titleButton(page, renamed).click()
    await field.fill('ㄱ'.repeat(201))
    await field.press('Enter')
    await expect(page.getByRole('alert').filter({ hasText: '세션 이름은 200자까지입니다.' })).toBeVisible()
    await expect(titleButton(page, renamed)).toBeVisible()
  })

  test('세션 메뉴 → «세션 닫기» — 머리줄과 목록 행에 «닫힘» 이 글자로 서고, 입력은 「닫힌 세션입니다.」 로 막힌다 (§4-9 · §7 · §8)', async ({ page, api, tag }) => {
    const { session } = await freshDocSession(api.member, tag, `닫을 세션 ${tag}`)
    await openSession(page, 'doc-session', session.id, session.title)

    const menu = page.getByRole('button', { name: '세션 메뉴', exact: true })
    await expect(menu).toHaveAttribute('aria-haspopup', 'menu')
    await menu.click()
    const closed = waitForApi(page, 'POST', `/api/doc-sessions/${session.id}/close`)
    await page.getByRole('menu', { name: '세션 메뉴' }).getByRole('menuitem', { name: '세션 닫기', exact: true }).click()
    expect((await closed).ok()).toBe(true)

    await expect(sessionRow(page, session.title)).toContainText('닫힘')
    await expect(composer(page)).toBeDisabled()
    await expect(composer(page)).toHaveAttribute('placeholder', '닫힌 세션입니다.')
    await expect(sendButton(page)).toBeDisabled()
    // 닫힌 세션에는 닫을 메뉴가 없다
    await expect(menu).toHaveCount(0)
    // 머리줄의 «닫힘»(제목 옆) — 머리줄은 이름을 가진 영역이다(§7 «세션 머리줄»)
    await expect(page.getByRole('region', { name: '세션 머리줄' }).getByText('닫힘', { exact: true })).toBeVisible()
  })

  test('머리줄 에픽 칩을 누르면 에픽 화면의 그 에픽으로 간다 (§2 이탈 · §4-7)', async ({ page, api, tag }) => {
    const { epic, session } = await freshDocSession(api.member, tag, `에픽 칩 ${tag}`)
    await openSession(page, 'doc-session', session.id, session.title)

    const chip = page.getByRole('link', { name: epic.title, exact: true })
    await expect(chip).toHaveAttribute('href', `#/epics?epic=${epic.id}`)
    await chip.click()
    await expectSurface(page, 'epics')
    await expect(page).toHaveURL(new RegExp(`#/epics\\?epic=${epic.id}`))
  })
})

test.describe('문서 세션 — 입력과 키보드', () => {
  test('입력의 «/» 는 스킬 메뉴를 연다 — ↓ · Enter 로 넣고 Esc 로 닫는다. Shift+Enter 는 줄바꿈이고 보내지 않는다 (§4-16·17)', async ({ page, api, tag }) => {
    const { session } = await freshDocSession(api.member, tag, `슬래시 ${tag}`)
    let turned = false
    page.on('request', (r) => { if (r.method() === 'POST' && r.url().endsWith(`/api/doc-sessions/${session.id}/turns`)) turned = true })
    await openSession(page, 'doc-session', session.id, session.title)

    const box = composer(page)
    await box.click()
    await page.keyboard.type('/')
    const menu = page.getByRole('listbox', { name: '쓸 수 있는 스킬' })
    await expect(menu).toBeVisible()
    await expect(box).toHaveAttribute('aria-expanded', 'true')
    // ↓ 로 둘째 줄에 서고 Enter 로 넣는다 — 들어간 이름은 그 줄의 이름이다
    await page.keyboard.press('ArrowDown')
    const second = menu.getByRole('option').nth(1)
    await expect(second).toHaveAttribute('aria-selected', 'true')
    const secondText = (await second.textContent()) ?? ''
    await page.keyboard.press('Enter')
    await expect(menu).toHaveCount(0)
    const value = await box.inputValue()
    expect(value).toMatch(/^\/\S+ $/)
    expect(secondText.startsWith(value.trim())).toBe(true)

    await box.fill('')
    await page.keyboard.type('/')
    await expect(menu).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(menu).toHaveCount(0)
    await expect(box).toHaveValue('/')

    await box.fill(`첫 줄 ${tag}`)
    await box.press('Shift+Enter')
    await page.keyboard.type('둘째 줄')
    await expect(box).toHaveValue(`첫 줄 ${tag}\n둘째 줄`)
    await expect(page.getByText('무엇을 만들지 입력하세요.', { exact: true })).toBeVisible()
    expect(turned).toBe(false)
  })

  test('키보드만으로 «새 세션» → 에픽 고르기 → 보내기 → «개인 문서로 저장» → «문서 열기» 까지 간다 (§9-12 · §8)', async ({ page, api, tag }) => {
    const epic = await api.member.createEpic({ title: `키보드 에픽 ${tag}` })
    await gotoSurface(page, 'doc-session')

    // 새 세션
    await tabTo(page, newSessionButton(page))
    await page.keyboard.press('Enter')
    const start = startRegion(page)
    await expect(composer(page)).toBeFocused()

    // 에픽 고르기 — 입력 위의 고르기로 Shift+Tab, ↓ 로 펴고 ↑↓ 로 옮겨 Enter
    const epicButton = start.getByRole('button', { name: /^에픽/ })
    await page.keyboard.press('Shift+Tab')
    await expect(epicButton).toBeFocused()
    await page.keyboard.press('ArrowDown')
    const list = page.getByRole('listbox', { name: '에픽' })
    await expect(list).toBeFocused()
    const labels = await list.getByRole('option').allTextContents()
    const target = labels.findIndex((l) => l.includes(epic.title))
    expect(target).toBeGreaterThanOrEqual(0)
    const active = Number((await list.getAttribute('aria-activedescendant'))?.split('-').pop())
    const steps = target - active
    for (let i = 0; i < Math.abs(steps); i++) await page.keyboard.press(steps > 0 ? 'ArrowDown' : 'ArrowUp')
    await page.keyboard.press('Enter')
    await expect(epicButton).toContainText(`에픽 · ${epic.title}`)
    await expect(epicButton).toBeFocused()

    // 입력 → Enter
    await page.keyboard.press('Tab')
    await expect(composer(page)).toBeFocused()
    const input = `키보드로 만든 세션 ${tag}`
    await page.keyboard.type(input)
    await page.keyboard.press('Enter')
    const turn = turnItem(page, input)
    await expect(turn.getByText('완료', { exact: true })).toBeVisible({ timeout: 30_000 })
    await expect(composer(page)).toBeFocused()

    // 답 동작 — 입력에서 Shift+Tab 으로 거슬러 «개인 문서로 저장»
    const save = turn.getByRole('button', { name: '개인 문서로 저장', exact: true })
    await tabTo(page, save, { back: true, max: 15 })
    await page.keyboard.press('Enter')
    await expect(turn.getByText('개인 문서로 저장했습니다.')).toBeVisible()

    // 저장한 자리에서 몇 번 안에 닿는다 — 저장 중 버튼이 잠겨도 Tab 의 출발점이 문서 맨 앞으로 튀지 않는다
    const openDoc = turn.getByRole('link', { name: '문서 열기', exact: true })
    await tabTo(page, openDoc, { max: 6 })
    await page.keyboard.press('Enter')
    await expectSurface(page, 'knowledge')
    await expect(page.getByRole('heading', { level: 1, name: input, exact: true })).toBeVisible()
  })

  test('키보드로 표면과 세션을 오간다 — g → w 로 문서 세션, 세션 목록은 ↑↓ 로 옮기고 Enter 로 연다 (§2 도달 · §4-2)', async ({ page, api, tag }) => {
    const { epic } = await freshDocSession(api.member, tag, `행 둘 ${tag}`)
    const top = await api.member.createDocSession({ epicId: epic.id, title: `행 하나 ${tag}` })

    await gotoSurface(page, 'today')
    await page.keyboard.press('g')
    await page.keyboard.press('w')
    await expectSurface(page, 'doc-session')
    await expect(railItem(page, 'doc-session')).toHaveAttribute('aria-current', 'page')

    const row = sessionRow(page, top.title)
    await tabTo(page, row, { max: 120 })
    // ↓ — 다음 행으로(어느 행인지는 남의 세션에 달려 있다 — 「다른 세션 행」 인 것만 본다)
    await page.keyboard.press('ArrowDown')
    await expect(row).not.toBeFocused()
    expect(await page.evaluate(() => document.activeElement?.hasAttribute('data-session-row'))).toBe(true)
    await page.keyboard.press('Enter')
    await expect(page.locator(':focus')).toHaveAttribute('aria-current', 'page')
    await expect(row).not.toHaveAttribute('aria-current', 'page')
    // ↑ — 돌아와서 Enter 로 연다
    await page.keyboard.press('ArrowUp')
    await expect(row).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(row).toHaveAttribute('aria-current', 'page')
    await expect(titleButton(page, top.title)).toBeVisible()
  })
})
