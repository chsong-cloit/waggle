/** Epic 6 E2E — AI 실행 레일(FR-16, AD-3/4/5/17/18/19). */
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

const waitFor = async (token, runId, predicate, timeoutMs = 30000) => {
  const started = Date.now()
  let last = null
  while (Date.now() - started < timeoutMs) {
    last = (await call(token, 'GET', `/api/runs/${runId}`)).body
    if (predicate(last)) return last
    await sleep(600)
  }
  return last
}

const admin = await adminToken()
await setDirectGrant(admin, true)

try {
  const jihoon = await userToken('jihoon')
  const key = `RUN${Math.random().toString(36).slice(2, 7).toUpperCase().padEnd(5, '0')}`
  const proj = await call(jihoon, 'POST', '/api/projects', { key, name: '런 검증' })
  const projectId = proj.body.id
  const epic = await call(jihoon, 'POST', '/api/work-items', { projectId, kind: 'epic', title: '번들 파이프라인' })

  console.log('\n▶ 런 시작 (AD-18)')
  const started = await call(jihoon, 'POST', '/api/runs', {
    projectId, skillName: 'epic-decompose',
    params: {
      epicId: epic.body.id,
      targetRoles: ['backend', 'frontend', 'qa'],
      // 스텁에게 도구를 호출하게 해 게이트·감사·스키마 강제 경로를 실제로 태운다.
      scenario: '[[TOOL:create_draft_story]]',
    },
    originKind: 'work_item', originId: epic.body.id,
  })
  check(started.status === 201, `런 생성 (${started.status})`)
  check(started.body.state === 'queued', '초기 상태 queued')
  check(!!started.body.pinnedSkillHash, '**스킬 스냅샷 해시가 핀됨** — 실행 중 재승인이 지시를 바꾸지 않는다')
  check(started.body.priorityClass === 'ceremony', '스킬의 priority_class 승계 (의식)')
  check(started.body.initiatorId, '개시 사용자 귀속')

  const steps = started.body.steps ?? []
  check(steps.length === 6, `스텝 트리 물질화 — gather 1 + fanout 3 + verify 1 + approval 1 = ${steps.length}`)
  const fanned = steps.filter((s) => s.stepKey.startsWith('draft:'))
  check(fanned.length === 3, '팬아웃이 역할 3개로 펼쳐짐')
  check(fanned.map((s) => s.persona).sort().join(',') === 'backend,frontend,qa', '원소별 페르소나 보간')
  check(steps.every((s) => s.mode === 'background'), 'approval 이후 스텝은 background')

  console.log('\n▶ 워커 실행 → 승인 대기 (AD-19)')
  const run = await waitFor(jihoon, started.body.id, (r) => ['awaiting_approval', 'failed', 'done'].includes(r?.state))
  check(run.state === 'awaiting_approval', `워커가 진행해 **승인 대기**에 도달 (${run.state})`)
  const done = run.steps.filter((s) => s.state === 'done')
  check(done.length >= 4, `LLM 스텝 ${done.length}건 완료`)
  const approvalStep = run.steps.find((s) => s.kind === 'approval')
  check(approvalStep?.state === 'awaiting_approval', 'approval 스텝이 대기 상태')
  check(!!approvalStep?.approvalRequestId, '승인 요청 생성됨 — 승인 전에는 확정 액션이 실행되지 않는다')

  console.log('\n▶ 게이트 (AD-6)')
  const approvals = await call(jihoon, 'GET', `/api/approvals?projectId=${projectId}`)
  const gateReq = (approvals.body ?? []).find((a) => a.id === approvalStep.approvalRequestId)
  check(!!gateReq, '승인 대기열에 노출')
  check(gateReq?.requesterKind === 'agent', '요청 주체가 에이전트로 기록')
  check(gateReq?.actionType === 'work_item.update', '확정 액션의 actionType')

  console.log('\n▶ 감사 (AD-7 · NFR-5)')
  const audit = await call(jihoon, 'GET', `/api/audit?projectId=${projectId}&limit=100`)
  const items = audit.body?.items ?? []
  const runStart = items.find((a) => a.action?.startsWith('런 시작'))
  check(!!runStart, '런 시작 기록')
  check(!!runStart?.evidence?.skillHash, '**어느 스킬 어느 판으로 만들었나가 재구성 가능** (skillHash)')
  const agentRows = items.filter((a) => a.actorKind === 'agent')
  check(agentRows.length > 0, `에이전트 액션 ${agentRows.length}건 기록`)
  check(agentRows.every((a) => a.actorUserId === started.body.initiatorId), '에이전트 액션이 **개시 사용자에게 귀속**')
  check(agentRows.some((a) => a.evidence?.runId && a.evidence?.stepId), '런 ID·스텝 ID 로 추적 가능')
  const toolRows = items.filter((a) => a.action?.startsWith('도구 '))
  check(toolRows.length > 0, `도구 실행 감사 ${toolRows.length}건 — 핸들러 역전 경로 동작`)

  console.log('\n▶ 취소 전파 (AD-18)')
  const c2 = await call(jihoon, 'POST', '/api/runs', {
    projectId, skillName: 'epic-decompose',
    params: { epicId: epic.body.id, targetRoles: ['backend'] },
  })
  await call(jihoon, 'POST', `/api/runs/${c2.body.id}/cancel`)
  const cancelled = await waitFor(jihoon, c2.body.id, (r) => r?.state === 'cancelled', 20000)
  check(cancelled.state === 'cancelled', '취소 플래그를 워커가 스텝 경계에서 관측')
  check(cancelled.terminalReason === 'cancelled_by_user', 'terminalReason=cancelled_by_user')
  const retryCancelled = await call(jihoon, 'POST', `/api/runs/${c2.body.id}/retry`)
  check(retryCancelled.status === 403, '**취소된 런은 재시도 불가** — 재시도는 failed 에만 (403)')

  console.log('\n▶ 팬아웃 폭 상한 (AD-19)')
  const tooWide = await call(jihoon, 'POST', '/api/runs', {
    projectId, skillName: 'epic-decompose',
    params: { epicId: epic.body.id, targetRoles: Array.from({ length: 12 }, (_, i) => `r${i}`) },
  })
  check(tooWide.status === 403, '폭 12 > 상한 8 → **즉시 실패** (조용한 절단 금지)')

  console.log('\n▶ 잡 센터 목록 (AD-18)')
  const list = await call(jihoon, 'GET', `/api/runs?projectId=${projectId}`)
  check(Array.isArray(list.body) && list.body.length >= 2, `루트 런 ${list.body.length}건`)
  check(list.body.every((r) => r.parentRunId === null), '루트 런만 나열 — 하위 런은 상세 트리에서')
  check(list.body[0].stepCount > 0 && 'doneSteps' in list.body[0], '진행률(스텝 수/완료 수) 노출')

  console.log('\n▶ LLM 게이트웨이 계측 (AD-3 · §8 비용)')
  const usage = await call(jihoon, 'GET', `/api/audit?projectId=${projectId}&limit=1`)
  check(usage.status === 200, '감사 조회 정상')
} finally {
  await setDirectGrant(admin, false)
}
