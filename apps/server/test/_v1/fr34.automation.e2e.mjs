/**
 * FR-34 E2E — 자동화 트리거가 **실제로 발화하고 액션을 실행**하는지.
 *
 * 이전 구현은 매칭 규칙에 pending 실행 레코드만 만들고 끝이었다(액션 없음, 이벤트 미구독).
 * 여기서는 (1) 도메인 이벤트가 규칙을 발화시키고 (2) 조건이 안 맞으면 걸러지며 (3) 액션이
 * 워크 아이템을 실제로 바꾸고 (4) 실행 이력이 done 으로 남는지 확인한다.
 *
 * bus.emit 이 핸들러를 await 하므로 생성/배정 응답이 돌아온 시점엔 자동화가 이미 실행돼 있다.
 */
const KC = process.env.WAGGLE_E2E_KC ?? 'http://localhost:8080'
const API = process.env.WAGGLE_E2E_API ?? 'http://localhost:3000'
const REALM = 'waggle'

const pass = (m) => console.log(`  ✅ ${m}`)
const fail = (m) => {
  console.log(`  ❌ ${m}`)
  process.exitCode = 1
}
const check = (c, m) => (c ? pass(m) : fail(m))

const adminToken = async () =>
  (
    await (
      await fetch(`${KC}/realms/master/protocol/openid-connect/token`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: 'admin-cli',
          grant_type: 'password',
          username: 'admin',
          password: 'admin_dev_only',
        }),
      })
    ).json()
  ).access_token

async function setDirectGrant(admin, enabled) {
  const [c] = await (
    await fetch(`${KC}/admin/realms/${REALM}/clients?clientId=waggle-spa`, {
      headers: { authorization: `Bearer ${admin}` },
    })
  ).json()
  await fetch(`${KC}/admin/realms/${REALM}/clients/${c.id}`, {
    method: 'PUT',
    headers: { authorization: `Bearer ${admin}`, 'content-type': 'application/json' },
    body: JSON.stringify({ ...c, directAccessGrantsEnabled: enabled }),
  })
}

const userToken = async (u) =>
  (
    await (
      await fetch(`${KC}/realms/${REALM}/protocol/openid-connect/token`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: 'waggle-spa',
          grant_type: 'password',
          username: u,
          password: 'waggle-dev',
          scope: 'openid profile email',
        }),
      })
    ).json()
  ).access_token

const call = async (token, method, path, body) => {
  const r = await fetch(`${API}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      ...(body ? { 'content-type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  const t = await r.text()
  return { status: r.status, body: t ? JSON.parse(t) : null }
}

const mkRule = (projectId, over) => ({
  projectId,
  name: over.name,
  trigger: over.trigger,
  conditions: over.conditions ?? [],
  action: over.action,
  actionParams: over.actionParams ?? {},
  enabled: true,
})

const admin = await adminToken()
await setDirectGrant(admin, true)

try {
  const jihoon = await userToken('jihoon')
  const sub = (t) => JSON.parse(Buffer.from(t.split('.')[1], 'base64url').toString())
  const jihoonId = sub(jihoon).sub

  const key = `AUT${Math.random().toString(36).slice(2, 7).toUpperCase().padEnd(5, '0')}`
  const proj = await call(jihoon, 'POST', '/api/projects', { key, name: '자동화 검증' })
  const projectId = proj.body.id
  check(!!projectId, `프로젝트 생성 (${proj.status})`)

  console.log('\n▶ 규칙 생성 (FR-34)')
  const r1 = await call(jihoon, 'POST', `/api/projects/${projectId}/automation-rules`,
    mkRule(projectId, { name: '생성 시 분류', trigger: 'item_created', action: 'add_label', actionParams: { label: 'triaged' } }))
  const r2 = await call(jihoon, 'POST', `/api/projects/${projectId}/automation-rules`,
    mkRule(projectId, {
      name: '긴급만 표시', trigger: 'item_created', action: 'add_label', actionParams: { label: 'urgent-auto' },
      conditions: [{ field: 'priority', operator: 'eq', value: 'urgent' }],
    }))
  const r3 = await call(jihoon, 'POST', `/api/projects/${projectId}/automation-rules`,
    mkRule(projectId, { name: '배정 시 포인트', trigger: 'item_assigned', action: 'set_points', actionParams: { points: '8' } }))
  const r4 = await call(jihoon, 'POST', `/api/projects/${projectId}/automation-rules`,
    mkRule(projectId, { name: '배정 알림', trigger: 'item_assigned', action: 'send_notification', actionParams: { message: '자동 배정 알림' } }))
  check([r1, r2, r3, r4].every((r) => r.status === 201 || r.status === 200), '규칙 4개 생성')

  console.log('\n▶ 생성 트리거 — 무조건 발화 vs 조건 필터')
  const item = await call(jihoon, 'POST', '/api/work-items', {
    projectId,
    kind: 'task',
    title: '자동화 대상',
    priority: 'normal',
  })
  const itemId = item.body.id
  const fetched = await call(jihoon, 'GET', `/api/work-items/${itemId}`)
  check(fetched.body.labels.includes('triaged'), '무조건 규칙이 라벨 triaged 를 붙였다')
  check(!fetched.body.labels.includes('urgent-auto'), '조건 불일치 규칙은 발화하지 않았다 (priority≠urgent)')

  console.log('\n▶ 실행 이력이 남는다')
  const r1exec = await call(jihoon, 'GET', `/api/automation-rules/${r1.body.id}/executions`)
  check(r1exec.body.length === 1 && r1exec.body[0].state === 'done', `무조건 규칙 실행 1건 done (${r1exec.body[0]?.state})`)
  check(r1exec.body[0]?.result?.includes('triaged'), '실행 결과에 라벨이 기록된다')
  const r2exec = await call(jihoon, 'GET', `/api/automation-rules/${r2.body.id}/executions`)
  check(r2exec.body.length === 0, '조건 불일치 규칙은 실행 이력이 없다')

  console.log('\n▶ 배정 트리거 — set_points + send_notification')
  const assign = await call(jihoon, 'POST', `/api/work-items/${itemId}`, { assigneeId: jihoonId })
  check(assign.status === 200 || assign.status === 201, `담당자 배정 (${assign.status})`)
  const afterAssign = await call(jihoon, 'GET', `/api/work-items/${itemId}`)
  check(afterAssign.body.points === 8, `배정 트리거가 포인트를 8 로 설정했다 (${afterAssign.body.points})`)
  const r3exec = await call(jihoon, 'GET', `/api/automation-rules/${r3.body.id}/executions`)
  check(r3exec.body.length === 1 && r3exec.body[0].state === 'done', '포인트 규칙 실행 done')

  const notis = await call(jihoon, 'GET', '/api/notifications')
  const autoNoti = (notis.body?.items ?? []).filter(
    (n) => n.projectId === projectId && n.body === '자동 배정 알림',
  )
  check(autoNoti.length > 0, `send_notification 액션이 담당자에게 노티를 만들었다 (${autoNoti.length}건)`)

  console.log('\n▶ 규칙 비활성화하면 발화하지 않는다')
  await call(jihoon, 'PUT', `/api/automation-rules/${r1.body.id}`, { enabled: false })
  const item2 = await call(jihoon, 'POST', '/api/work-items', {
    projectId,
    kind: 'task',
    title: '두 번째',
    priority: 'normal',
  })
  const fetched2 = await call(jihoon, 'GET', `/api/work-items/${item2.body.id}`)
  check(!fetched2.body.labels.includes('triaged'), '비활성 규칙은 발화하지 않는다')

  console.log('\n━━━ FR-34 E2E 완료 ━━━')
} finally {
  await setDirectGrant(admin, false)
}
