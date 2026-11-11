import { GROUND_KIND_LABEL, RUN_KIND_LABEL } from '@waggle/contracts'
import type { Page } from '@playwright/test'
import { gotoSurface, openFromRail, publishTeamDoc } from './fixtures.ts'
import {
  test,
  expect,
  auditRowWith,
  auditRows,
  editDocBody,
  moveDoc,
  openAudit,
  openRunWithInput,
  runDocTurn,
  runSection,
} from './helpers/g3.ts'

/**
 * `trace` — 실행 이력. 화면 `src/screens/trace.tsx`.
 *
 * 출처 → 시험
 *  - 기획서 `docs-v2/06-screens/trace.md` (추가분 — 감사 행위 이름표)
 *      §7 이름표 전수               → 「전체 기록」 2 (만들 수 있는 행위 13종을 글자 그대로)
 *      §9-1 «행위 칸에 영문 기록 이름이 하나도 없다» → 「전체 기록」 3
 *      §6 «주체는 주체 칸이 말한다»  → 「전체 기록」 2 (사람 이름)
 *  - 기획서 §7-2 (추가분 2026-10-24 — 실행 상세 · 거르개)
 *      기간 선택지 · 시안 순서(기간 · 사람 · 행위)                            → 「AI 실행」 1 · 「팀장」 3
 *      목록 줄 · 상세 머리 «종류 · 대상»                                     → 「AI 실행」 3 · 「끝난 까닭」 · 「팀장」 1
 *      승인 당시 / 지금 · «{시각} 승인본» · 지금 판이 없는 까닭 둘              → 「AI 실행」 5·6
 *        (문서 승인 절차는 없어졌지만 이 판의 말은 그대로다 — 「승인본」 은 이제 팀 문서를 저장할 때마다 서는 게시본이다)
 *      끝난 까닭 이름표(기록 이름 → 사람 말, 그 밖은 원문)                     → 「AI 실행」 「끝난 까닭」
 *  - `docs-v2/02-ux/SURFACES.md` §3.13
 *      실행 상세(그때 실린 근거 · 그때의 스킬 · 입력값 · 도구 호출)            → 「AI 실행」 3
 *      «그때 것 보기»(당시 원문 재현)                                         → 「AI 실행」 4·5·6
 *      팀장·관리자의 전체 조회(기간·사람·행위)                                → 「팀장」 1·2 · 「전체 기록」 4·5 · 「AI 실행」 「기간」
 *      «행위» 거르개 = 서버의 `run.kind` 표(`RUN_KIND_LABEL`)                → 「AI 실행」 1
 *      «반영됨 / 반영 안 됨»                                                 → 「AI 실행」 3
 *  - 권한 — 팀원에게 사람 거르개·전체 기록이 그려지지 않고, 서버도 남의 실행·감사를 내주지 않는다 → 「AI 실행」 2
 *  - 빈 · 오류 · 오프라인 상태 → 응답을 비우거나 끊어 본다(화면 코드의 문구 그대로).
 *
 * 데이터 — 실행은 G3 에픽의 문서 세션에서 턴을 하나 돌려 만든다(근거로 문서 절이 실린다). 목록 줄의 이름은
 * «종류 · 대상 시각 · 상태» 다 — 세션 제목에 내 꼬리표를 넣어 그 줄을 이름으로 연다(`openRun`). 같은 에픽에 여러 시험이
 * 실행을 남기는 «에픽 채우기» 만 입력값으로 찾는다(`openRunWithInput`). 감사 줄은 «대상 종류 · id 끝 6자리» 로 내가 만든 대상만 본다.
 *
 * 자동화하지 못한 것
 *  - §9-2 «contracts 에 행위를 더하고 이름표를 빼먹으면 UI 타입 검사가 실패한다» — 화면이 아니라 빌드의 일이다.
 *    `pnpm --filter @waggle/ui typecheck` 가 지킨다(`Record<AuditAction, string>`).
 *  - §7 이름표 가운데 공유 설정을 바꿔야 생기는 것(스킬 배포·권한 스킴·상태·워크플로·계정 등)은 이 파일(병렬)에서 만들지 않는다 —
 *    `admin.global.spec.ts` · `project-settings.global.spec.ts` 가 그 행위를 한 뒤 이름표까지 본다.
 *    코딩 세션 행위(`coding.*`)·로컬 폴더 승인(`grant.*`)·격리 실행은 데스크탑 앱 전용이라 브라우저 시험에서 만들 수 없다.
 *  - 문서의 옛 이름표(«검토 요청» · «검토 요청 취소» · «문서 승인» · «문서 반려 — 사유 있음» · «수정본 버림») — 승인 절차가 없어져
 *    그 행위를 더는 만들 수 없다(contracts `LEGACY_AUDIT_ACTIONS`). 이름표는 옛 기록을 위해 남아 있다 — «행위» 거르개에 있는 것까지만 본다.
 *  - 주체 칸의 «AI» · «자동화» 꼬리표 — 바깥 도구(MCP)나 자동화 규칙이 기록을 남겨야 생긴다. 각 표면 시험의 몫.
 *  - «기간» 의 끝(`to`) — 화면의 기간은 «오늘부터 거슬러» 라 끝을 보내지 않는다(§6-2). 날짜를 골라 끝을 정하는 칸은 없다.
 */

/** 이 시험이 만든 실행의 입력 — 문서 세션 턴. 근거로 G3 에픽의 문서 절이 실린다. */
async function makeRun(api: any, g3Epic: { id: string }, tag: string) {
  // 팀 문서로 올리는 순간 게시본이 서고 AI 맥락에 실린다 — 승인을 기다리지 않는다.
  const doc = await publishTeamDoc(api.member, {
    title: `실행 근거 문서 ${tag}`,
    content: `# 개요\n개요 문장\n\n# 배포표식${tag}\n롤백은 오류율 5% 넘으면 한다 ${tag}\n`,
    epicId: g3Epic.id,
  })
  const session = await api.member.createDocSession({ epicId: g3Epic.id, title: `실행 이력 시험 ${tag}` })
  const prompt = `배포표식${tag} 절을 알려 줘`
  const { runId, state } = await runDocTurn(api.member, session.id, prompt)
  expect(state).toBe('done')
  const run = await api.member.ok('GET', `/api/runs/${runId}`)
  /** 목록 줄 · 상세 머리의 이름 — «종류 · 대상»(§7-2). 대상은 세션 제목이다. */
  const name = `${RUN_KIND_LABEL.session_turn} · ${session.title}`
  return { doc, prompt, runId, run, name }
}

const escapeRe = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** 이름이 «{name} …» 인 실행 줄을 눌러 연다 — 줄 이름은 «종류 · 대상 시각 · 상태» 다. */
async function openRun(page: Page, name: string) {
  const row = page.getByRole('main').getByRole('listitem')
    .getByRole('button', { name: new RegExp(`^${escapeRe(name)} `) })
  await expect(row).toHaveCount(1)
  await row.click()
  await expect(row).toHaveAttribute('aria-current', 'page')
  await expect(page.getByRole('heading', { level: 2, name, exact: true })).toBeVisible()
}

/** 문서 근거 한 줄의 «승인 당시 원문» 을 누르고 대조 판을 돌려준다. */
async function openCompare(page: Page, text: string) {
  const docGround = runSection(page, '그때 실린 근거').getByRole('listitem').filter({ hasText: text })
  await docGround.getByRole('button', { name: '승인 당시 원문', exact: true }).click()
  const panel = page.getByRole('region', { name: '이 실행이 읽은 내용' })
  await expect(panel).toBeVisible()
  return {
    panel,
    then: panel.getByRole('figure', { name: '승인 당시', exact: true }),
    now: panel.getByRole('figure', { name: '지금', exact: true }),
  }
}

/**
 * 실행 목록 응답 가운데 **그 질의가 실린 것** — 화면을 막 연 직후에는 처음 목록 요청이 아직 오는 중이라
 * 아무 `/api/runs` 응답이나 기다리면 그것을 잡는다.
 */
function runsListed(page: Page, param: string, value: string) {
  return page.waitForResponse((r) => {
    const u = new URL(r.url())
    return r.request().method() === 'GET' && u.pathname === '/api/runs' && u.searchParams.get(param) === value
  })
}

/** «행위» 거르개로 한 종류만 남긴다 — 그 질의가 실린 응답을 기다린다. */
async function filterKind(page: Page, label: string, kind: string) {
  const listed = runsListed(page, 'kind', kind)
  await page.getByRole('combobox', { name: '행위', exact: true }).selectOption({ label })
  expect((await listed).ok()).toBe(true)
}

test.describe('실행 이력 — AI 실행 (팀원)', () => {
  test('레일로 들어가면 «행위» 거르개가 서버의 실행 종류 표 그대로다 — 팀원에게는 «사람» 거르개와 «전체 기록» 이 없다 (SURFACES §3.13)', async ({ page }) => {
    await page.goto('/')
    await openFromRail(page, 'trace')
    await expect(page.getByRole('heading', { level: 1, name: '실행 이력', exact: true })).toBeVisible()

    const kind = page.getByRole('combobox', { name: '행위', exact: true })
    await expect(kind.getByRole('option')).toHaveText(['행위 전체', ...Object.values(RUN_KIND_LABEL)])
    await expect(page.getByRole('combobox', { name: '기간', exact: true }).getByRole('option'))
      .toHaveText(['기간 전체', '오늘', '최근 7일', '최근 30일'])
    await expect(page.getByRole('combobox', { name: '사람', exact: true })).toHaveCount(0)
    await expect(page.getByRole('group', { name: '보기' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: '전체 기록', exact: true })).toHaveCount(0)
  })

  test('서버도 팀원에게 남의 실행 목록과 전체 기록을 내주지 않는다', async ({ api, sessions }) => {
    const audit = await api.member.call('GET', '/api/audit')
    expect(audit.status).toBe(403)
    expect(audit.body.detail).toBe('팀장 이상만 조회할 수 있습니다.')
    const others = await api.member.call('GET', `/api/runs?actorId=${sessions.lead.user.id}`)
    expect(others.status).toBe(403)
    expect(others.body.detail).toBe('다른 사람의 실행 이력은 팀장 이상만 볼 수 있습니다.')
  })

  test('실행 한 건을 열면 그때 실린 근거 · 그때의 스킬 · 입력값 · 도구 호출 · 산출물을 함께 보여 준다 — 목록 줄과 머리는 «종류 · 대상»', async ({ page, api, me, tag, g3Epic }) => {
    const { prompt, run, name } = await makeRun(api, g3Epic, tag)
    await gotoSurface(page, 'trace')
    await filterKind(page, RUN_KIND_LABEL.session_turn, 'session_turn')
    await openRun(page, name)

    await expect(page.getByText(new RegExp(` · ${me!.user.name} · [\\d.]+초$`))).toBeVisible()
    // 절마다 이름이 있다(머리 글자) — 화면 읽기 도구가 절 사이를 건너뛸 수 있다.
    for (const title of ['그때 실린 근거', '그때의 스킬', '입력값', `도구 호출 ${run.steps.length}건`, '산출물']) {
      await expect(page.getByRole('region', { name: title, exact: true })).toBeVisible()
    }

    const grounds = runSection(page, '그때 실린 근거')
    const docGround = grounds.getByRole('listitem').filter({ hasText: `롤백은 오류율 5% 넘으면 한다 ${tag}` })
    await expect(docGround).toContainText(GROUND_KIND_LABEL.doc_section)
    await expect(docGround.getByRole('button', { name: '승인 당시 원문', exact: true })).toBeVisible()
    await expect(grounds.getByRole('listitem').filter({ hasText: prompt })).toContainText(GROUND_KIND_LABEL.user_input)

    await expect(runSection(page, '그때의 스킬')).toContainText('스킬을 거치지 않은 실행입니다.')
    await expect(runSection(page, '입력값')).toContainText(`"prompt": "${prompt}"`)

    const steps = runSection(page, `도구 호출 ${run.steps.length}건`)
    await expect(steps).toBeVisible()
    const first = run.steps[0]
    const expand = steps.getByRole('listitem').filter({ hasText: first.label }).getByRole('button', { name: '입출력 펼치기', exact: true })
    await expect(expand).toHaveAttribute('aria-expanded', 'false')
    await expand.click()
    await expect(expand).toHaveAttribute('aria-expanded', 'true')
    await expect(steps).toContainText('"scope"')

    const outputs = runSection(page, '산출물')
    await expect(outputs).toContainText('답')
    await expect(outputs).toContainText('반영 안 됨')
  })

  test('«승인 당시 원문» 을 누르면 «이 실행이 읽은 내용» 이 «승인 당시 / 지금» 두 칸으로 열리고 «닫기» 로 닫힌다 — 버튼은 문서 근거에만', async ({ page, api, tag, g3Epic }) => {
    const { prompt, name } = await makeRun(api, g3Epic, tag)
    await gotoSurface(page, 'trace')
    await filterKind(page, RUN_KIND_LABEL.session_turn, 'session_turn')
    await openRun(page, name)

    // 직접 입력에는 대조할 판이 없다 — 버튼이 서지 않는다(§7-2).
    const typed = runSection(page, '그때 실린 근거').getByRole('listitem').filter({ hasText: prompt })
    await expect(typed.getByRole('button', { name: '승인 당시 원문', exact: true })).toHaveCount(0)

    const { panel, then, now } = await openCompare(page, `롤백은 오류율 5% 넘으면 한다 ${tag}`)
    await expect(panel).toContainText(`실행 근거 문서 ${tag} · 배포표식${tag}`)
    await expect(then).toBeVisible()
    await expect(now).toBeVisible()
    await panel.getByRole('button', { name: '닫기', exact: true }).click()
    await expect(page.getByRole('region', { name: '이 실행이 읽은 내용' })).toHaveCount(0)
  })

  test('«승인 당시» 칸에 그 실행이 읽은 판의 원문이 뜨고, 문서가 그 뒤에 다시 저장됐으면 «지금» 칸에 지금 판이 뜬다 — 칸마다 «{시각} 승인본»', async ({ page, api, tag, g3Epic }) => {
    const { doc, name } = await makeRun(api, g3Epic, tag)
    // 실행 뒤에 문서가 바뀐다 — «그때» 와 «지금» 이 달라야 대조가 의미 있다. 팀 문서는 저장하면 바로 새 판이 선다.
    await editDocBody(api.member, doc.id, `# 개요\n개요 문장\n\n# 배포표식${tag}\n롤백 기준을 3% 로 낮췄다 ${tag}\n`)

    await gotoSurface(page, 'trace')
    await filterKind(page, RUN_KIND_LABEL.session_turn, 'session_turn')
    await openRun(page, name)
    const { then, now } = await openCompare(page, `롤백은 오류율 5% 넘으면 한다 ${tag}`)

    await expect(then).toContainText(`롤백은 오류율 5% 넘으면 한다 ${tag}`)
    await expect(then).not.toContainText('롤백 기준을 3% 로 낮췄다')
    await expect(now).toContainText(`롤백 기준을 3% 로 낮췄다 ${tag}`)
    await expect(now).not.toContainText('롤백은 오류율 5%')
    for (const box of [then, now]) await expect(box).toContainText(/\d+\. \d+\. .+ 승인본/)
  })

  test('지금 판에서 그 절의 제목이 바뀌었으면 «지금» 칸은 «지금 승인본에는 이 절이 없습니다.» — 같은 자리의 다른 절을 대신 보이지 않는다', async ({ page, api, tag, g3Epic }) => {
    const { doc, name } = await makeRun(api, g3Epic, tag)
    // 절 제목을 바꾸고 앞에 절 하나를 끼운다 — 앵커(`s1`)로 맞추면 엉뚱한 절이 «지금» 에 뜬다.
    await editDocBody(api.member, doc.id, `# 개요\n개요 문장\n\n# 끼운 절\n끼운 문장 ${tag}\n\n# 바꾼 제목${tag}\n롤백 기준을 3% 로 낮췄다 ${tag}\n`)

    await gotoSurface(page, 'trace')
    await filterKind(page, RUN_KIND_LABEL.session_turn, 'session_turn')
    await openRun(page, name)
    const { then, now } = await openCompare(page, `롤백은 오류율 5% 넘으면 한다 ${tag}`)
    await expect(then).toContainText(`롤백은 오류율 5% 넘으면 한다 ${tag}`)
    await expect(now).toContainText('지금 승인본에는 이 절이 없습니다.')
    await expect(now).not.toContainText(`끼운 문장 ${tag}`)
  })

  test('문서가 삭제돼 지금 판이 없으면 «지금» 칸은 «지금은 승인본이 없습니다.» — 그때 판은 그대로 (§7-2)', async ({ page, me }) => {
    // 화면만 본다 — 팀 문서를 지우면 게시본까지 함께 지워져 실제 데이터로는 «그때» 만 남는 모양을 만들 수 없다.
    const at = '2026-10-20T01:00:00.000Z'
    const run = {
      id: 'FAKERUNGONE', kind: 'session_turn', state: 'done', terminalReason: null, actorId: me!.user.id,
      input: { prompt: '가짜' }, startedAt: at, endedAt: at, steps: [], skillVersion: null,
      artifacts: [{ id: 'FAKEART', kind: 'note', payload: { text: '답' }, accepted: false,
        grounds: [{ id: 'FAKEGROUND', kind: 'doc_section', refId: 'SNAP#s1', quote: '그때 읽은 절' }] }],
    }
    const grounds = {
      artifactId: 'FAKEART', kind: 'note',
      grounds: [{
        id: 'FAKEGROUND', kind: 'doc_section', refId: 'SNAP#s1', quote: '그때 읽은 절', docId: 'DOC', docTitle: '배포 절차',
        then: { snapshotId: 'SNAP', approvedAt: at, heading: '롤백', body: '오류율 5% 넘으면 되돌린다' },
        now: null, nowMissing: 'doc',
      }],
    }
    await page.route('**/api/runs*', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([
      { id: run.id, kind: run.kind, state: run.state, actorId: run.actorId, startedAt: at, endedAt: at, terminalReason: null, originTitle: '가짜 세션' },
    ]) }))
    await page.route(`**/api/runs/${run.id}`, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(run) }))
    await page.route(`**/api/runs/${run.id}/grounds/FAKEART`, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(grounds) }))
    await gotoSurface(page, 'trace')
    await openRun(page, `${RUN_KIND_LABEL.session_turn} · 가짜 세션`)

    const { panel, then, now } = await openCompare(page, '그때 읽은 절')
    await expect(panel).toContainText('배포 절차 · 롤백')
    await expect(then).toContainText('오류율 5% 넘으면 되돌린다')
    await expect(then).toContainText(/\d+\. \d+\. .+ 승인본/)
    await expect(now).toContainText('지금은 승인본이 없습니다.')
  })

  test('끝난 까닭은 사람 말이다 — 기록 이름(llm_format)은 옮기고, 이미 사람 말인 사유는 그대로 (§7-2)', async ({ page, me }) => {
    // 화면만 본다 — 스텁 모델로는 사유를 골라 만들 수 없어 응답을 바꿔 끼운다.
    const at = new Date().toISOString()
    const rows = [
      { id: 'FAKERUNFORMAT', kind: 'epic_draft', state: 'failed', actorId: me!.user.id, startedAt: at, endedAt: at, terminalReason: 'llm_format', originTitle: '온보딩 개선' },
      { id: 'FAKERUNLOST', kind: 'sprint_plan', state: 'failed', actorId: me!.user.id, startedAt: at, endedAt: at, terminalReason: '서버가 다시 시작되어 멈췄습니다', originTitle: null },
    ]
    const detail = (r: (typeof rows)[number]) => ({
      id: r.id, kind: r.kind, state: r.state, terminalReason: r.terminalReason, actorId: r.actorId, input: null,
      startedAt: at, endedAt: at, steps: [], artifacts: [], skillVersion: null,
    })
    await page.route('**/api/runs*', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(rows) }))
    for (const r of rows) {
      await page.route(`**/api/runs/${r.id}`, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(detail(r)) }))
    }
    await gotoSurface(page, 'trace')

    await openRun(page, `${RUN_KIND_LABEL.epic_draft} · 온보딩 개선`)
    await expect(page.getByText('AI 답을 읽지 못했습니다. 다시 시도하세요.', { exact: true })).toBeVisible()
    await expect(page.getByText('llm_format')).toHaveCount(0)

    // 대상을 모르면 종류만 — 지어내지 않는다.
    await openRun(page, RUN_KIND_LABEL.sprint_plan)
    await expect(page.getByText('서버가 다시 시작되어 멈췄습니다', { exact: true })).toBeVisible()
  })

  test('«기간» 에서 «오늘» 을 고르면 오늘 0시부터의 실행을 서버에 묻는다', async ({ page }) => {
    await gotoSurface(page, 'trace')
    const listed = page.waitForResponse((r) => {
      const u = new URL(r.url())
      return r.request().method() === 'GET' && u.pathname === '/api/runs' && u.searchParams.has('from')
    })
    await page.getByRole('combobox', { name: '기간', exact: true }).selectOption({ label: '오늘' })
    const res = await listed
    expect(res.ok()).toBe(true)
    // 화면의 시간대는 Asia/Seoul(설정) — 오늘 0시(한국 시각)를 여기서 따로 센다.
    const kst = new Date(Date.now() + 9 * 3600_000)
    kst.setUTCHours(0, 0, 0, 0)
    expect(new URL(res.url()).searchParams.get('from')).toBe(new Date(kst.getTime() - 9 * 3600_000).toISOString())
  })

  test('실행이 하나도 없으면 «실행 기록이 없습니다.» 와 «실행을 고르세요.»', async ({ page }) => {
    await page.route('**/api/runs*', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }))
    await gotoSurface(page, 'trace')
    await expect(page.getByText('실행 기록이 없습니다.', { exact: true })).toBeVisible()
    await expect(page.getByText('실행을 고르세요.', { exact: true })).toBeVisible()
  })

  test('목록을 못 받으면 사유 띠가 뜨고, 서버가 끊기면 «오프라인» 띠가 뜬다', async ({ page }) => {
    await page.route('**/api/runs*', (route) => route.fulfill({
      status: 500, contentType: 'application/json', body: JSON.stringify({ code: 'internal', message: '알 수 없는 오류입니다.' }),
    }))
    await gotoSurface(page, 'trace')
    await expect(page.getByText('알 수 없는 오류입니다.', { exact: true })).toBeVisible()

    await page.unroute('**/api/runs*')
    await page.route('**/api/runs*', (route) => route.abort('connectionrefused'))
    await page.reload()
    await expect(page.getByText('오프라인 — 마지막으로 받은 내용입니다.', { exact: true })).toBeVisible()
  })
})

test.describe('실행 이력 — 팀장 · 관리자의 전체 조회', () => {
  test.use({ role: 'lead' })

  test('«사람» 거르개에 팀 사람이 있고, 고르면 그 사람의 실행만 서버에 묻는다 — 팀 일(에픽 채우기)의 실행이 열린다 (SURFACES §3.13 사람)', async ({ page, api, sessions, tag, g3Epic }) => {
    // 팀 일의 실행 — 팀원이 G3 에픽에 «AI로 채우기» 를 한 번 부른다(스텁 답이라 실패로 끝나도 실행은 남는다).
    const instruction = `사람 거르개 시험 ${tag}`
    const drafted = await api.member.ok<{ runId: string }>('POST', `/api/epics/${g3Epic.id}/draft`, { fields: ['goal'], instruction })
    expect(drafted.runId).toBeTruthy()

    await gotoSurface(page, 'trace')
    const person = page.getByRole('combobox', { name: '사람', exact: true })
    await expect(person.getByRole('option', { name: '사람 전체', exact: true })).toHaveCount(1)
    await expect(person.getByRole('option', { name: sessions.member.user.name, exact: true })).toHaveCount(1)

    const listed = runsListed(page, 'actorId', sessions.member.user.id)
    await person.selectOption({ label: sessions.member.user.name })
    expect((await listed).ok()).toBe(true)
    await filterKind(page, RUN_KIND_LABEL.epic_draft, 'epic_draft')
    await openRunWithInput(page, instruction)
    // 머리는 «종류 · 대상» — 대상은 에픽 제목이다(§7-2).
    await expect(page.getByRole('heading', { level: 2, name: `${RUN_KIND_LABEL.epic_draft} · ${g3Epic.title}`, exact: true })).toBeVisible()
    await expect(page.getByText(new RegExp(` · ${sessions.member.user.name}( · [\\d.]+초)?$`))).toBeVisible()
  })

  test('팀원의 개인 대화(문서 세션) 실행은 팀장의 목록에도 없다 — 세션은 개인 소유다 (A-10)', async ({ api, sessions, tag, g3Epic }) => {
    const { runId } = await makeRun(api, g3Epic, tag)
    const listed = await api.lead.ok<Array<{ id: string }>>('GET', `/api/runs?actorId=${sessions.member.user.id}&kind=session_turn`)
    expect(listed.map((r) => r.id)).not.toContain(runId)
    expect((await api.lead.call('GET', `/api/runs/${runId}`)).status).toBe(404)
  })

  test('«보기» 는 «AI 실행» 에서 시작하고, 마우스 없이 Tab · Enter 로 «전체 기록» 에 닿는다 — 거르개는 시안 순서(기간 · 사람 · 행위)', async ({ page }) => {
    await gotoSurface(page, 'trace')
    const views = page.getByRole('group', { name: '보기' })
    await expect(views.getByRole('button', { name: 'AI 실행', exact: true })).toHaveAttribute('aria-pressed', 'true')

    await page.getByRole('combobox', { name: '기간', exact: true }).focus()
    await page.keyboard.press('Tab')
    await expect(page.getByRole('combobox', { name: '사람', exact: true })).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(page.getByRole('combobox', { name: '행위', exact: true })).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(views.getByRole('button', { name: 'AI 실행', exact: true })).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(views.getByRole('button', { name: '전체 기록', exact: true })).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(views.getByRole('button', { name: '전체 기록', exact: true })).toHaveAttribute('aria-pressed', 'true')
    for (const h of ['시각', '주체', '행위', '대상']) {
      await expect(page.getByRole('columnheader', { name: h, exact: true })).toBeVisible()
    }
  })
})

test.describe('실행 이력 — 전체 기록(감사)', () => {
  test.use({ role: 'lead' })

  test('기록이 없으면 «기록된 행위가 없습니다.», 서버가 거절하면 «전체 기록은 팀장 이상만 볼 수 있습니다.»', async ({ page }) => {
    await page.route('**/api/audit*', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }))
    await gotoSurface(page, 'trace')
    await page.getByRole('button', { name: '전체 기록', exact: true }).click()
    await expect(page.getByText('기록된 행위가 없습니다.', { exact: true })).toBeVisible()

    await page.unroute('**/api/audit*')
    await page.route('**/api/audit*', (route) => route.fulfill({
      status: 403, contentType: 'application/json',
      body: JSON.stringify({ code: 'forbidden', message: '이 화면을 볼 권한이 없습니다.', detail: '팀장 이상만 조회할 수 있습니다.' }),
    }))
    await page.reload()
    await page.getByRole('button', { name: '전체 기록', exact: true }).click()
    await expect(page.getByText('전체 기록은 팀장 이상만 볼 수 있습니다.', { exact: true })).toBeVisible()
  })

  test('행위 칸은 기획서 §7 이름표 글자 그대로다 — 문서 · 스킬 · 접근 토큰 · MCP 서버의 13종, 주체 칸은 사람 이름 (§7 · §6)', async ({ page, api, sessions, tag, g3Epic }) => {
    const m = api.member
    // 문서 — 팀 문서로 올림(만듦) · 고침(팀장이) · 개인 문서로 돌림 · 다시 팀 문서로 올림 · 지움. 검토 · 승인은 없어졌다.
    const doc = await publishTeamDoc(m, { title: `감사 이름표 ${tag}`, content: '첫 판', epicId: g3Epic.id })
    await editDocBody(api.lead, doc.id, `팀장이 고친 둘째 판 ${tag}`)
    await moveDoc(m, doc.id, 'personal')
    await moveDoc(m, doc.id, 'team')
    const gone = await m.createDoc({ title: `지울 문서 ${tag}`, content: '곧 지운다', epicId: g3Epic.id })
    await m.ok('DELETE', `/api/docs/${gone.id}`)
    // 스킬 — 새 판 · 가져옴 · 지움
    const skill = await m.ok('POST', '/api/skills', { name: `감사 스킬 ${tag}` })
    await m.ok('POST', `/api/skills/${skill.id}/versions`, { steps: [{ title: '하나' }], body: '' })
    const imported = await m.ok('POST', '/api/skills/import', {
      files: [{ path: 'SKILL.md', content: `---\nname: 감사 가져온 ${tag}\ndescription: 시험\n---\n\n# 절차\n1. 하나\n` }],
      source: '붙여넣기', scope: 'mine', onConflict: 'skip', dryRun: false,
    })
    const importedId = imported.skills[0].id as string
    await m.ok('DELETE', `/api/skills/${skill.id}`)
    // 접근 토큰 — 만듦 · 끊음
    const token = await m.ok('POST', '/api/me/access-tokens', { name: `감사 토큰 ${tag}`, scope: 'read' })
    await m.ok('DELETE', `/api/me/access-tokens/${token.id}`)
    // 내 MCP 서버 — 등록 · 고침 · 지움 (`.invalid` 는 풀리지 않는 이름이라 어디로도 나가지 않는다)
    const mcp = await m.ok('POST', '/api/me/mcp-servers', { name: `g3-audit-${tag}`, transport: 'http', url: `https://mcp-${tag}.invalid/mcp` })
    await m.ok('PATCH', `/api/mcp-servers/${mcp.id}`, { enabled: false })
    await m.ok('DELETE', `/api/mcp-servers/${mcp.id}`)

    try {
      await openAudit(page)
      const expected: Array<[string, string, string]> = [
        ['doc', doc.id, '문서 만듦'],
        ['doc', doc.id, '문서 고침'],
        ['doc', doc.id, '개인 문서로 돌림'],
        ['doc', doc.id, '팀 문서로 올림'],
        ['doc', gone.id, '문서 지움'],
        ['skill', skill.id, '스킬 새 판'],
        ['skill', skill.id, '스킬 지움'],
        ['skill', importedId, '스킬 가져옴'],
        ['access_token', token.id, '접근 토큰 만듦'],
        ['access_token', token.id, '접근 토큰 끊음'],
        ['mcp_server', mcp.id, 'MCP 서버 등록'],
        ['mcp_server', mcp.id, 'MCP 서버 고침'],
        ['mcp_server', mcp.id, 'MCP 서버 지움'],
      ]
      for (const [kind, id, label] of expected) {
        await expect(auditRowWith(page, kind, id, label), `${kind} · ${id.slice(-6)} 에 «${label}»`).not.toHaveCount(0)
      }
      // 주체 칸 — 팀원이 한 일은 팀원 이름, 팀장이 한 저장은 팀장 이름.
      await expect(auditRowWith(page, 'doc', doc.id, '팀 문서로 올림')).toContainText(sessions.member.user.name)
      await expect(auditRowWith(page, 'doc', doc.id, '문서 고침')).toContainText(sessions.lead.user.name)
      // 승인 절차가 있던 때의 행위는 새로 적히지 않는다 — 이 문서의 줄에 없다. 「문서 승격 승인」(doc.promoted) 은 버린 이름표다.
      for (const label of ['검토 요청', '문서 승인', '문서 승격 승인']) {
        await expect(auditRows(page, 'doc', doc.id).getByRole('cell', { name: label, exact: true })).toHaveCount(0)
      }
    } finally {
      await m.call('DELETE', `/api/skills/${importedId}`)
    }
  })

  test('행위 칸에 기록 이름(영문)이 하나도 보이지 않는다 (§9-1)', async ({ page, api, tag, g3Epic }) => {
    // 적어도 한 줄은 내가 만든다 — 표가 비어 있으면 이 단언은 아무것도 확인하지 않는다.
    const doc = await publishTeamDoc(api.member, { title: `영문 없음 ${tag}`, content: '본문', epicId: g3Epic.id })
    await openAudit(page)
    await expect(auditRowWith(page, 'doc', doc.id, '문서 만듦')).toHaveCount(1)

    const cells = await page.getByRole('cell').allInnerTexts()
    const raw = cells.map((c) => c.trim()).filter((c) => /^[a-z][a-z_]*\.[a-z_]+$/.test(c))
    expect(raw, `기록 이름이 그대로 뜬 칸: ${raw.join(', ')}`).toEqual([])
  })

  test('«전체 기록» 에서 «사람» 을 고르면 그 사람이 한 행위만 남는다 (SURFACES §3.13)', async ({ page, api, sessions, tag, g3Epic }) => {
    // 팀원이 올리고 팀장이 고친다 — 한 문서에 두 사람의 줄이 남는다.
    const doc = await publishTeamDoc(api.member, { title: `사람 거르개 ${tag}`, content: '본문', epicId: g3Epic.id })
    await editDocBody(api.lead, doc.id, `팀장이 고친 본문 ${tag}`)
    await openAudit(page)
    await expect(auditRowWith(page, 'doc', doc.id, '문서 고침')).toHaveCount(1)

    const listed = auditListed(page, 'actor', sessions.member.user.id)
    await page.getByRole('combobox', { name: '사람', exact: true }).selectOption({ label: sessions.member.user.name })
    expect((await listed).ok()).toBe(true)
    await expect(auditRowWith(page, 'doc', doc.id, '문서 만듦')).toHaveCount(1)
    // 팀장이 한 저장은 빠져야 한다.
    await expect(auditRowWith(page, 'doc', doc.id, '문서 고침')).toHaveCount(0)
  })

  test('«전체 기록» 의 «행위» 는 감사 행위 이름표이고, 고르면 그 행위만 남는다', async ({ page, api, tag, g3Epic }) => {
    const doc = await publishTeamDoc(api.member, { title: `행위 거르개 ${tag}`, content: '본문', epicId: g3Epic.id })
    await editDocBody(api.member, doc.id, `고친 본문 ${tag}`)
    await openAudit(page)
    await expect(auditRowWith(page, 'doc', doc.id, '문서 만듦')).toHaveCount(1)

    const action = page.getByRole('combobox', { name: '행위', exact: true })
    // AI 실행의 종류 표가 아니라 감사 행위 이름표다(§7-2).
    for (const label of ['문서 고침', '팀 문서로 올림', '개인 문서로 돌림']) {
      await expect(action.getByRole('option', { name: label, exact: true })).toHaveCount(1)
    }
    // 옛 기록을 읽을 수 있게 승인 절차의 이름표도 거르개에 남아 있다.
    await expect(action.getByRole('option', { name: '문서 승인', exact: true })).toHaveCount(1)
    await expect(action.getByRole('option', { name: RUN_KIND_LABEL.epic_draft, exact: true })).toHaveCount(0)

    const listed = auditListed(page, 'action', 'doc.updated')
    await action.selectOption({ label: '문서 고침' })
    expect((await listed).ok()).toBe(true)
    await expect(auditRowWith(page, 'doc', doc.id, '문서 고침')).toHaveCount(1)
    await expect(auditRowWith(page, 'doc', doc.id, '문서 만듦')).toHaveCount(0)
  })
})

/** 전체 기록 응답 가운데 그 질의가 실린 것. */
function auditListed(page: Page, param: string, value: string) {
  return page.waitForResponse((r) => {
    const u = new URL(r.url())
    return r.request().method() === 'GET' && u.pathname === '/api/audit' && u.searchParams.get(param) === value
  })
}
