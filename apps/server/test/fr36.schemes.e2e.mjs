/**
 * FR-36 E2E — 권한 스킴·알림 스킴이 **저장만 되는 게 아니라 실제로 적용**되는지.
 *
 * 이 스위트의 존재 이유: 이전 상태는 관리 화면에서 역할×권한 매트릭스와 이벤트→수신자
 * 매핑을 저장할 수 있었지만 런타임이 그 값을 읽지 않았다 — 화면이 실제와 다른 상태를
 * 보여줬다. 여기서는 (1) 역할이 실제 권한 검사를 좌우하고 (2) 저장된 스킴이 기본값을
 * 덮으며 (3) 배정 이벤트가 알림 스킴을 타고 담당자에게 노티를 만드는지를 확인한다.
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

const admin = await adminToken()
await setDirectGrant(admin, true)

try {
  const jihoon = await userToken('jihoon') // 프로젝트 생성자 → owner
  const sujin = await userToken('sujin') // 멤버로 추가 → member
  const sub = (t) => JSON.parse(Buffer.from(t.split('.')[1], 'base64url').toString())
  const sc = sub(sujin)
  const sujinId = sc.sub

  const key = `SCH${Math.random().toString(36).slice(2, 7).toUpperCase().padEnd(5, '0')}`
  const proj = await call(jihoon, 'POST', '/api/projects', { key, name: '스킴 검증' })
  const projectId = proj.body.id
  check(!!projectId, `프로젝트 생성 (${proj.status})`)

  console.log('\n▶ 소유자 자동 부여 (FR-36)')
  const ownerPerms = await call(jihoon, 'GET', `/api/projects/${projectId}/my-permissions`)
  check(ownerPerms.status === 200, `내 권한 조회 (${ownerPerms.status})`)
  check(ownerPerms.body?.role === 'owner', '생성자는 owner 다')
  check(ownerPerms.body?.permissions?.includes('project_admin'), 'owner 는 project_admin 을 가진다')

  console.log('\n▶ 멤버 초대 기본 역할')
  const added = await call(jihoon, 'POST', `/api/projects/${projectId}/members`, {
    userId: sujinId,
    username: sc.preferred_username,
    name: sc.given_name ?? sc.name,
  })
  check(added.status === 201 || added.status === 200, `구성원 추가 (${added.status})`)
  const memberPerms = await call(sujin, 'GET', `/api/projects/${projectId}/my-permissions`)
  check(memberPerms.body?.role === 'member', '초대 기본 역할은 member (가장 넓은 역할이 아니다)')
  check(memberPerms.body?.permissions?.includes('item_create'), 'member 는 item_create 를 가진다')
  check(!memberPerms.body?.permissions?.includes('sprint_manage'), 'member 는 sprint_manage 가 없다')

  console.log('\n▶ 권한이 실제 검사를 좌우한다')
  const denied = await call(sujin, 'POST', '/api/sprints', {
    projectId,
    name: 'S1',
    cadence: 'weekly',
  })
  check(denied.status === 403, 'member 의 스프린트 생성은 거부된다 (403)')
  const memberItem = await call(sujin, 'POST', '/api/work-items', {
    projectId,
    kind: 'task',
    title: '멤버 태스크',
  })
  check(
    memberItem.status === 201 || memberItem.status === 200,
    'member 의 아이템 생성은 허용된다 (item_create 보유)',
  )
  const ownerSprint = await call(jihoon, 'POST', '/api/sprints', {
    projectId,
    name: 'S1',
    cadence: 'weekly',
  })
  check(
    ownerSprint.status === 201 || ownerSprint.status === 200,
    'owner 의 스프린트 생성은 허용된다',
  )

  console.log('\n▶ 역할 승격이 권한을 넓힌다')
  const promote = await call(jihoon, 'POST', `/api/projects/${projectId}/members/${sujinId}/role`, {
    role: 'admin',
  })
  check(promote.status === 201 || promote.status === 200, `owner 가 member 를 admin 으로 승격 (${promote.status})`)
  const adminPerms = await call(sujin, 'GET', `/api/projects/${projectId}/my-permissions`)
  check(adminPerms.body?.role === 'admin', '승격이 반영된다')
  check(adminPerms.body?.permissions?.includes('sprint_manage'), 'admin 은 sprint_manage 를 가진다')
  const nowAllowed = await call(sujin, 'POST', '/api/sprints', {
    projectId,
    name: 'S2',
    cadence: 'weekly',
  })
  check(
    nowAllowed.status === 201 || nowAllowed.status === 200,
    '승격 후에는 스프린트 생성이 허용된다',
  )

  console.log('\n▶ 저장된 권한 스킴이 기본값을 덮는다 (핵심)')
  const scheme = await call(jihoon, 'GET', `/api/projects/${projectId}/permission-scheme`)
  const strippedAdmin = (scheme.body.rolePermissions.admin ?? []).filter((p) => p !== 'sprint_manage')
  const upd = await call(jihoon, 'PUT', `/api/projects/${projectId}/permission-scheme`, {
    rolePermissions: { ...scheme.body.rolePermissions, admin: strippedAdmin },
  })
  check(upd.status === 200, `권한 스킴 갱신 (${upd.status})`)
  const afterStrip = await call(sujin, 'POST', '/api/sprints', {
    projectId,
    name: 'S3',
    cadence: 'weekly',
  })
  check(
    afterStrip.status === 403,
    '스킴에서 sprint_manage 를 빼면 admin 도 거부된다 (403) — 저장된 스킴이 실제로 읽힌다',
  )
  const stillMakesItems = await call(sujin, 'POST', '/api/work-items', {
    projectId,
    kind: 'task',
    title: 'admin 태스크',
  })
  check(
    stillMakesItems.status === 201 || stillMakesItems.status === 200,
    '회수는 sprint_manage 에만 적용된다 — admin 은 item_create 를 유지한다',
  )

  console.log('\n▶ project_admin 이 없으면 역할을 못 바꾼다')
  const sujinTriesRole = await call(
    sujin,
    'POST',
    `/api/projects/${projectId}/members/${sujinId}/role`,
    { role: 'owner' },
  )
  check(sujinTriesRole.status === 403, 'admin 은 역할 변경(project_admin)을 못 한다 (403)')

  console.log('\n▶ 알림 스킴 발화 — 배정하면 담당자에게 노티 (FR-36)')
  const item = await call(jihoon, 'POST', '/api/work-items', {
    projectId,
    kind: 'task',
    title: '배정 대상',
  })
  const assign = await call(jihoon, 'POST', `/api/work-items/${item.body.id}`, {
    assigneeId: sujinId,
  })
  check(assign.status === 200 || assign.status === 201, `담당자 배정 (${assign.status})`)
  const sujinNotis = await call(sujin, 'GET', '/api/notifications')
  const assigned = (sujinNotis.body?.items ?? []).filter(
    (n) => n.kind === 'item_assigned' && n.projectId === projectId,
  )
  check(assigned.length > 0, `배정 시 담당자에게 item_assigned 노티가 온다 (${assigned.length}건)`)
  check(
    assigned.every((n) => n.actionRequired === false),
    '워크 그래프 노티는 정보성이다 (처리 필요 아님)',
  )
  const jihoonNotis = await call(jihoon, 'GET', '/api/notifications')
  const jihoonAssigned = (jihoonNotis.body?.items ?? []).filter(
    (n) => n.kind === 'item_assigned' && n.projectId === projectId,
  )
  check(jihoonAssigned.length === 0, '행위자 본인은 자기 배정 행동으로 노티받지 않는다')

  console.log('\n━━━ FR-36 E2E 완료 ━━━')
} finally {
  await setDirectGrant(admin, false)
}
