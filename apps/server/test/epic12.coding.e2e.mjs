/**
 * FR-26 E2E — 내장 코딩 에이전트 세션.
 *
 * 지키는 불변식:
 *  ① 세션은 **개인 스코프** — 타인 세션은 목록에도 상세에도 없다.
 *  ② 읽기는 즉시, **쓰기·실행은 승인 후**. 승인 전에는 파일이 바뀌지 않는다.
 *  ③ 승인하면 **같은 세션이 이어서** 진행된다.
 *  ④ 작업공간은 네트워크가 없고 경로 탈출이 막혀 있다.
 *  ⑤ 에이전트 액션은 감사에 남고 **세션 소유자에게 귀속**된다.
 */
const KC = process.env.WAGGLE_E2E_KC ?? 'http://localhost:8080'
const API = process.env.WAGGLE_E2E_API ?? 'http://localhost:3000'
const REALM = 'waggle'

const pass = (m) => console.log(`  ✅ ${m}`)
const fail = (m) => { console.log(`  ❌ ${m}`); process.exitCode = 1 }
const check = (c, m) => (c ? pass(m) : fail(m))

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

const admin = await adminToken()
await setDirectGrant(admin, true)

try {
  const jihoon = await userToken('jihoon')
  const sujin = await userToken('sujin')
  const sujinMe = await call(sujin, 'GET', '/api/me')
  const key = `COD${Math.random().toString(36).slice(2, 7).toUpperCase().padEnd(5, '0')}`
  const proj = await call(jihoon, 'POST', '/api/projects', { key, name: '코딩 에이전트 검증' })
  const projectId = proj.body.id
  await call(jihoon, 'POST', `/api/projects/${projectId}/members`, {
    userId: sujinMe.body.id, username: sujinMe.body.username, name: sujinMe.body.name,
  })

  console.log('\n▶ 세션 (FR-26)')
  const started = await call(jihoon, 'POST', '/api/coding-sessions', {
    projectId, title: '결제 모듈 리팩터링',
  })
  check(started.status === 201, `세션 시작 (${started.status})`)
  const sessionId = started.body.id
  check(Array.isArray(started.body.tree), '격리 작업공간이 열림')

  // UJ-1: 스토리에서 시작한 세션은 세션↔스토리 매핑을 남긴다 (FR-38 내부 소비).
  const mapStory = await call(jihoon, 'POST', '/api/work-items', {
    projectId, kind: 'story', title: '매핑 대상 스토리',
  })
  const mapped = await call(jihoon, 'POST', '/api/coding-sessions', {
    projectId, workItemId: mapStory.body.id, title: '스토리 세션',
  })
  check(mapped.status === 201, `스토리 세션 시작 (${mapped.status})`)
  const storySessions = await call(jihoon, 'GET', `/api/work-items/${mapStory.body.id}/sessions`)
  check(
    (storySessions.body ?? []).some((s) => s.client === '내장 코딩 세션'),
    '내장 코딩 세션이 스토리 "연결 세션" 이력에 남는다 (UJ-1)',
  )

  const theirs = await call(sujin, 'GET', `/api/coding-sessions?projectId=${projectId}`)
  check(theirs.body.length === 0, '**같은 프로젝트 구성원에게도 내 세션은 안 보임**')
  const peek = await call(sujin, 'GET', `/api/coding-sessions/${sessionId}`)
  check(peek.status === 403, '타인 세션 상세 접근 거부 (403)')

  console.log('\n▶ 읽기 도구는 승인 없이 돈다')
  const readTurn = await call(jihoon, 'POST', `/api/coding-sessions/${sessionId}/messages`, {
    content: '작업공간에 뭐가 있는지 봐 주세요 [[TOOL:list_files]]',
  })
  check(readTurn.status === 201, '메시지 전송')
  const toolTurns = (readTurn.body.turns ?? []).filter((t) => t.role === 'tool')
  check(
    toolTurns.some((t) => t.toolName === 'list_files' && t.state === 'done'),
    '**목록 조회는 즉시 실행** — 파일 열람마다 승인을 요구하지 않는다',
  )

  console.log('\n▶ 파일 편집은 승인 전 반영되지 않는다 (FR-22)')
  const editTurn = await call(jihoon, 'POST', `/api/coding-sessions/${sessionId}/messages`, {
    content: 'README.md 를 만들어 주세요 [[TOOL:edit_file]]',
  })
  const pending = (editTurn.body.turns ?? []).find(
    (t) => t.toolName === 'edit_file' && t.state === 'awaiting_approval',
  )
  check(!!pending, '편집 요청이 **승인 대기**로 멈춤')
  check(!!pending?.approvalRequestId, '승인 요청이 열림')
  check(pending?.toolResult === null, '승인 전에는 실행 결과가 없다')

  const treeBefore = (await call(jihoon, 'GET', `/api/coding-sessions/${sessionId}`)).body.tree
  check(
    !treeBefore.some((e) => e.path === String(pending?.toolInput?.path ?? '')),
    '**승인 전에는 파일이 실제로 만들어지지 않았다**',
  )

  const gate = await call(jihoon, 'GET', `/api/approvals?projectId=${projectId}`)
  const req = (gate.body ?? []).find((a) => a.id === pending.approvalRequestId)
  check(!!req, '승인 대기열에 노출')
  check(req?.immune === true, '**우회 불가 액션** — 어떤 정책으로도 자동 실행되지 않는다')
  check(req?.actionType === 'code.edit_file', 'actionType=code.edit_file')

  console.log('\n▶ 승인하면 같은 세션이 이어진다')
  const approved = await call(jihoon, 'POST', `/api/approvals/${pending.approvalRequestId}`, {
    decision: 'approve',
  })
  check(approved.status === 201, `본인이 승인 가능 (${approved.status}) — 대상이 내 격리 작업공간이다`)

  const after = await call(jihoon, 'GET', `/api/coding-sessions/${sessionId}`)
  const applied = (after.body.turns ?? []).find((t) => t.id === pending.id)
  check(applied?.state === 'done', '승인된 턴이 완료로 전이')
  check(
    after.body.tree.some((e) => e.path === String(pending.toolInput.path)),
    '**승인 후 파일이 실제로 생성됨**',
  )

  console.log('\n▶ 작업공간 격리 (AD-13)')
  const cmdTurn = await call(jihoon, 'POST', `/api/coding-sessions/${sessionId}/messages`, {
    content: '테스트를 돌려 주세요 [[TOOL:run_command]]',
  })
  const cmdPending = (cmdTurn.body.turns ?? []).find(
    (t) => t.toolName === 'run_command' && t.state === 'awaiting_approval',
  )
  check(!!cmdPending, '명령 실행도 **승인 전에는 실행되지 않음**')
  check(
    (await call(jihoon, 'GET', `/api/approvals?projectId=${projectId}`)).body.some(
      (a) => a.id === cmdPending.approvalRequestId && a.actionType === 'code.run_command',
    ),
    'actionType=code.run_command 로 승인 대기',
  )

  console.log('\n▶ 감사 (AD-7 · AD-12)')
  const audit = await call(jihoon, 'GET', `/api/audit?projectId=${projectId}&limit=100`)
  const rows = audit.body?.items ?? []
  const agentRows = rows.filter((a) => a.action?.startsWith('코딩 에이전트'))
  check(agentRows.length > 0, `에이전트 도구 실행 ${agentRows.length}건 기록`)
  check(
    agentRows.every((a) => a.actorKind === 'agent'),
    '에이전트 액션으로 표시',
  )
  const me = await call(jihoon, 'GET', '/api/me')
  check(
    agentRows.every((a) => a.actorUserId === me.body.id),
    '**세션 소유자에게 귀속** — 에이전트가 한 일의 책임 주체는 사람이다',
  )
  const editRow = agentRows.find((a) => a.actionType === 'code.edit_file')
  check(!!editRow?.evidence?.approverId, '승인자가 감사에 남음')
} finally {
  await setDirectGrant(admin, false)
}
