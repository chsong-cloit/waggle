/**
 * Epic 7 E2E — AI 분해·추정 (FR-7·8, AD-6/7/14).
 *
 * 이 스위트가 지키는 불변식:
 *  ① 초안은 승인 전 **보드(정본 컬렉션)에 없다** — 있으면 "AI 가 백로그를 직접 채운" 것이다.
 *  ② 초안에는 **근거가 붙어 있다** — 근거 없이 만들려는 호출은 스키마가 거부한다.
 *  ③ 추정 제안은 `points` 를 덮지 않는다 — 사람이 수락해야 정본이 바뀐다.
 *  ④ 승인·폐기·수락·거절 모두 **감사에 남는다**.
 */
const KC = process.env.WAGGLE_E2E_KC ?? 'http://localhost:8080'
const API = process.env.WAGGLE_E2E_API ?? 'http://localhost:3000'
const REALM = 'waggle'

const pass = (m) => console.log(`  ✅ ${m}`)
const fail = (m) => { console.log(`  ❌ ${m}`); process.exitCode = 1 }
const check = (c, m) => (c ? pass(m) : fail(m))
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const adminToken = async () => (await (await fetch(`${KC}/realms/master/protocol/openid-connect/token`, {
  method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({ client_id: 'admin-cli', grant_type: 'password', username: 'admin', password: 'admin_dev_only' }),
})).json()).access_token

async function setDirectGrant(admin, enabled) {
  const [c] = await (await fetch(`${KC}/admin/realms/${REALM}/clients?clientId=waggle-spa`, { headers: { authorization: `Bearer ${admin}` } })).json()
  await fetch(`${KC}/admin/realms/${REALM}/clients/${c.id}`, {
    method: 'PUT', headers: { authorization: `Bearer ${admin}`, 'content-type': 'application/json' },
    body: JSON.stringify({ ...c, directAccessGrantsEnabled: enabled }),
  })
}

const userToken = async (u) => (await (await fetch(`${KC}/realms/${REALM}/protocol/openid-connect/token`, {
  method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({ client_id: 'waggle-spa', grant_type: 'password', username: u, password: 'waggle-dev', scope: 'openid profile email' }),
})).json()).access_token

const call = async (token, method, path, body) => {
  const r = await fetch(`${API}${path}`, {
    method, headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  const t = await r.text()
  try { return { status: r.status, body: t ? JSON.parse(t) : null } } catch { return { status: r.status, body: t } }
}

const waitUntil = async (fn, predicate, timeoutMs = 40000) => {
  const started = Date.now()
  let last = null
  while (Date.now() - started < timeoutMs) {
    last = await fn()
    if (predicate(last)) return last
    await sleep(600)
  }
  return last
}

const admin = await adminToken()
await setDirectGrant(admin, true)

try {
  const jihoon = await userToken('jihoon')
  const sujin = await userToken('sujin')
  const me = await call(jihoon, 'GET', '/api/me')
  const key = `DEC${Math.random().toString(36).slice(2, 7).toUpperCase().padEnd(5, '0')}`
  const proj = await call(jihoon, 'POST', '/api/projects', { key, name: 'AI 분해 검증' })
  const projectId = proj.body.id
  const epic = await call(jihoon, 'POST', '/api/work-items', {
    projectId, kind: 'epic', title: '결제 리팩터링',
  })
  const epicId = epic.body.id

  console.log('\n▶ 분해 런 → 초안 생성 (FR-7)')
  const run = await call(jihoon, 'POST', '/api/runs', {
    projectId, skillName: 'epic-decompose',
    params: {
      epicId, targetRoles: ['backend', 'frontend'],
      scenario: '[[TOOL:create_draft_story]]',
    },
    originKind: 'work_item', originId: epicId,
  })
  check(run.status === 201, `분해 런 생성 (${run.status})`)

  const drafts = await waitUntil(
    async () => (await call(jihoon, 'GET', `/api/work-item-drafts?projectId=${projectId}`)).body ?? [],
    (d) => d.length >= 2,
  )
  check(drafts.length >= 2, `초안 ${drafts.length}건 생성 — 역할별 팬아웃 산출`)

  console.log('\n▶ 초안은 보드에 없다 (FR-7 핵심)')
  const board = await call(jihoon, 'GET', `/api/board?projectId=${projectId}`)
  const draftIds = new Set(drafts.map((d) => d.id))
  check(
    !board.body.some((i) => draftIds.has(i.id)),
    '**미승인 초안이 보드 응답에 없음** — AI 가 백로그를 직접 채우지 않는다',
  )
  check(board.body.some((i) => i.id === epicId), '정본 에픽은 보드에 그대로 있음 (필터가 과하지 않음)')

  console.log('\n▶ 근거 영속 (AD-14)')
  check(
    drafts.every((d) => Array.isArray(d.provenance) && d.provenance.length >= 1),
    '**모든 초안에 근거가 저장되어 있음** — 승인 화면이 근거를 보여줄 수 있다',
  )
  check(
    drafts.every((d) => d.provenance.every((p) => ['doc_anchor', 'work_item', 'code_path'].includes(p.kind) && p.ref)),
    '근거는 출처 3형 중 하나 + 비어 있지 않은 ref',
  )
  check(drafts.every((d) => !!d.originRunId), '초안 → 생성 런 역참조 가능')
  check(drafts.every((d) => d.epic?.id === epicId), '초안이 대상 에픽 아래에 붙음')

  console.log('\n▶ 권한 (AD-1)')
  const outsider = await call(sujin, 'GET', `/api/work-item-drafts?projectId=${projectId}`)
  check(outsider.status === 403, '**비구성원은 초안 큐를 볼 수 없음** (403)')
  const outsiderResolve = await call(sujin, 'POST', '/api/work-item-drafts/resolve', {
    ids: [drafts[0].id], decision: 'approve',
  })
  check(outsiderResolve.status === 403, '비구성원은 초안을 승인할 수 없음 (403)')

  console.log('\n▶ 개별 승인 · 폐기 (FR-7)')
  const [first, ...rest] = drafts
  const approved = await call(jihoon, 'POST', '/api/work-item-drafts/resolve', {
    ids: [first.id], decision: 'approve',
  })
  check(approved.status === 201 && approved.body.count === 1, '개별 승인 성공')
  const boardAfter = await call(jihoon, 'GET', `/api/board?projectId=${projectId}`)
  check(boardAfter.body.some((i) => i.id === first.id), '승인된 초안이 **보드에 진입**')
  check(
    boardAfter.body.find((i) => i.id === first.id)?.status === 'backlog',
    '진입 위치는 백로그 — 사람이 옮기기 전까지 진행 중이 아니다',
  )

  const reapprove = await call(jihoon, 'POST', '/api/work-item-drafts/resolve', {
    ids: [first.id], decision: 'approve',
  })
  check(reapprove.status === 400, '이미 확정된 항목 재승인 거부 (400) — 멱등 착시 방지')

  console.log('\n▶ 일괄 처리는 원자적')
  const mixed = await call(jihoon, 'POST', '/api/work-item-drafts/resolve', {
    ids: [rest[0].id, first.id], decision: 'approve',
  })
  check(mixed.status === 400, '확정 항목이 섞이면 **전체 거부** (400)')
  const stillDraft = await call(jihoon, 'GET', `/api/work-item-drafts?projectId=${projectId}`)
  check(
    stillDraft.body.some((d) => d.id === rest[0].id),
    '거부된 일괄 요청은 **부분 적용을 남기지 않음** — 나머지 초안이 그대로 대기',
  )

  const discarded = await call(jihoon, 'POST', '/api/work-item-drafts/resolve', {
    ids: rest.map((d) => d.id), decision: 'discard',
  })
  check(discarded.status === 201, `일괄 폐기 ${discarded.body.count}건`)
  const emptied = await call(jihoon, 'GET', `/api/work-item-drafts?projectId=${projectId}`)
  check(emptied.body.length === 0, '폐기 후 검토 큐 비워짐')

  console.log('\n▶ 추정 제안은 정본을 덮지 않는다 (FR-8)')
  const story = await call(jihoon, 'POST', '/api/work-items', {
    projectId, kind: 'story', title: '토큰 갱신 처리', points: 3,
  })
  const estRun = await call(jihoon, 'POST', '/api/runs', {
    projectId, skillName: 'story-estimate',
    params: { workItemId: story.body.id, scenario: '[[TOOL:propose_estimate]]' },
  })
  check(estRun.status === 201, '추정 런 생성')

  const proposals = await waitUntil(
    async () => (await call(jihoon, 'GET', `/api/estimate-proposals?projectId=${projectId}`)).body ?? [],
    (p) => p.length >= 1,
  )
  check(proposals.length >= 1, `추정 제안 ${proposals.length}건`)
  const proposal = proposals.find((p) => p.id === story.body.id)
  check(!!proposal, '대상 스토리에 제안이 붙음')
  check(proposal?.points === 3, '**정본 points 는 그대로 3** — 제안이 덮어쓰지 않았다')
  check(typeof proposal?.proposedPoints === 'number', `제안값은 별도 칸에 (${proposal?.proposedPoints}pt)`)
  check(
    Array.isArray(proposal?.proposalProvenance) && proposal.proposalProvenance.length >= 1,
    '추정 근거 저장됨 — "왜 그 숫자인가"에 답할 수 있다',
  )

  const accepted = await call(jihoon, 'POST', `/api/work-items/${story.body.id}/estimate`, { decision: 'accept' })
  check(accepted.status === 201, '제안 수락')
  check(accepted.body.points === proposal.proposedPoints, '수락해야 **정본 points 가 바뀐다**')
  check(accepted.body.proposedPoints === null, '수락 후 제안 비워짐 — 같은 제안이 다시 뜨지 않는다')
  const reaccept = await call(jihoon, 'POST', `/api/work-items/${story.body.id}/estimate`, { decision: 'accept' })
  check(reaccept.status === 400, '대기 중인 제안이 없으면 거부 (400)')

  console.log('\n▶ 감사 (AD-7)')
  const audit = await call(jihoon, 'GET', `/api/audit?projectId=${projectId}&limit=200`)
  const rows = audit.body?.items ?? []
  const approveRow = rows.find((a) => a.action?.startsWith('AI 초안 승인'))
  const discardRow = rows.find((a) => a.action?.startsWith('AI 초안 폐기'))
  const estimateRow = rows.find((a) => a.action?.startsWith('AI 추정 수락'))
  check(!!approveRow, '초안 승인 기록')
  check(!!discardRow, '초안 폐기 기록 — **폐기도 결정이다**')
  check(!!estimateRow, '추정 수락 기록')
  check(approveRow?.actorUserId === me.body.id, '승인 주체가 사람으로 귀속')
  check(
    Array.isArray(approveRow?.evidence?.provenance) && approveRow.evidence.provenance.length >= 1,
    '**무엇을 근거로 승인했는지가 감사에 남음**',
  )
  check(estimateRow?.evidence?.proposedPoints !== undefined, '수락한 제안값이 감사에 남음')
} finally {
  await setDirectGrant(admin, false)
}
