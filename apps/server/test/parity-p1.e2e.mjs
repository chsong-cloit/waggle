/**
 * Jira 패리티 P1 E2E — 반쪽 배선되어 있던 기능의 서버 라우트.
 *
 * 저장 필터 삭제(FR-29)와 릴리스 아이템 배정/해제(FR-35)는 UI 훅이 엔드포인트를 이미
 * 가정하고 있었지만 서버 라우트가 없었다. 여기서 그 라우트가 실제로 동작하는지 확인한다.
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
  const jihoon = await userToken('jihoon')
  const key = `P1${Math.random().toString(36).slice(2, 8).toUpperCase().padEnd(6, '0')}`
  const proj = await call(jihoon, 'POST', '/api/projects', { key, name: 'P1 검증' })
  const projectId = proj.body.id
  check(!!projectId, `프로젝트 생성 (${proj.status})`)

  console.log('\n▶ 저장 필터 삭제 (FR-29)')
  const created = await call(jihoon, 'POST', `/api/projects/${projectId}/saved-filters`, {
    projectId,
    name: '보통 우선순위',
    conditions: [{ field: 'priority', operator: 'eq', value: 'normal' }],
    shared: false,
  })
  check(created.status === 201 || created.status === 200, `저장 필터 생성 (${created.status})`)
  const filterId = created.body.id
  const before = await call(jihoon, 'GET', `/api/projects/${projectId}/saved-filters`)
  check(
    (before.body ?? []).some((f) => f.id === filterId),
    '목록에 저장 필터가 있다',
  )
  const del = await call(jihoon, 'POST', `/api/projects/${projectId}/saved-filters/${filterId}/delete`, {})
  check(del.status === 200 || del.status === 201, `저장 필터 삭제 (${del.status})`)
  check(del.body?.ok === true, '삭제 응답 ok')
  const after = await call(jihoon, 'GET', `/api/projects/${projectId}/saved-filters`)
  check(
    !(after.body ?? []).some((f) => f.id === filterId),
    '삭제 후 목록에서 사라진다',
  )
  const delAgain = await call(jihoon, 'POST', `/api/projects/${projectId}/saved-filters/${filterId}/delete`, {})
  check(delAgain.status === 404, '없는 필터 삭제는 404')

  console.log('\n▶ 릴리스 아이템 배정/해제 (FR-35)')
  const release = await call(jihoon, 'POST', `/api/projects/${projectId}/releases`, {
    projectId,
    name: 'v1.0',
    description: '',
  })
  check(release.status === 201 || release.status === 200, `릴리스 생성 (${release.status})`)
  const releaseId = release.body.id
  check(Array.isArray(release.body.itemIds) && release.body.itemIds.length === 0, '새 릴리스는 아이템이 없다')

  const item = await call(jihoon, 'POST', '/api/work-items', {
    projectId,
    kind: 'task',
    title: '릴리스 대상 태스크',
  })
  const itemId = item.body.id

  const assigned = await call(jihoon, 'POST', `/api/projects/${projectId}/releases/${releaseId}/items`, {
    itemId,
  })
  check(assigned.status === 201 || assigned.status === 200, `아이템 배정 (${assigned.status})`)
  check(assigned.body.itemIds.includes(itemId), '릴리스 itemIds 에 배정한 아이템이 들어간다')

  const assignedAgain = await call(jihoon, 'POST', `/api/projects/${projectId}/releases/${releaseId}/items`, {
    itemId,
  })
  check(
    assignedAgain.body.itemIds.filter((id) => id === itemId).length === 1,
    '중복 배정은 멱등 — 두 번 넣어도 한 번만 들어간다',
  )

  // 다른 프로젝트의 아이템은 못 넣는다.
  const otherKey = `P1O${Math.random().toString(36).slice(2, 7).toUpperCase().padEnd(5, '0')}`
  const otherProj = await call(jihoon, 'POST', '/api/projects', { key: otherKey, name: '남 프로젝트' })
  const otherItem = await call(jihoon, 'POST', '/api/work-items', {
    projectId: otherProj.body.id,
    kind: 'task',
    title: '남의 태스크',
  })
  const crossAssign = await call(jihoon, 'POST', `/api/projects/${projectId}/releases/${releaseId}/items`, {
    itemId: otherItem.body.id,
  })
  check(crossAssign.status === 400, '다른 프로젝트의 아이템 배정은 거부 (400)')

  const removed = await call(
    jihoon,
    'POST',
    `/api/projects/${projectId}/releases/${releaseId}/items/${itemId}/delete`,
    {},
  )
  check(removed.status === 200 || removed.status === 201, `아이템 해제 (${removed.status})`)
  check(!removed.body.itemIds.includes(itemId), '해제 후 릴리스 itemIds 에서 빠진다')

  console.log('\n━━━ 패리티 P1 E2E 완료 ━━━')
} finally {
  await setDirectGrant(admin, false)
}
