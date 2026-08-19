/**
 * FR-37 E2E — 이슈별 AI 관여 매트릭스 (Epic 16).
 *
 * 매트릭스는 명세·노출 계약이다 — 새 실행 경로가 아니다. 여기서는 (1) 프로젝트 매트릭스가
 * 카탈로그+정책으로 해석되고 (2) 관리자가 수준을 조정하며 (3) 이슈별 관여 뷰가 현재 단계와
 * 역량 상태(가능/했음)를 이슈 신호에서 유추하는지 확인한다.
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

const rowById = (rows, id) => rows.find((r) => r.id === id)

const admin = await adminToken()
await setDirectGrant(admin, true)

try {
  const jihoon = await userToken('jihoon')
  const key = `INV${Math.random().toString(36).slice(2, 7).toUpperCase().padEnd(5, '0')}`
  const proj = await call(jihoon, 'POST', '/api/projects', { key, name: '관여 매트릭스 검증' })
  const projectId = proj.body.id
  const story = await call(jihoon, 'POST', '/api/work-items', {
    projectId,
    kind: 'story',
    title: 'AI 관여 대상',
  })
  const storyId = story.body.id

  console.log('\n▶ 프로젝트 관여 매트릭스 (FR-37)')
  const matrix = await call(jihoon, 'GET', `/api/projects/${projectId}/involvement`)
  check(matrix.status === 200, `매트릭스 조회 (${matrix.status})`)
  check(matrix.body.rows.length === 10, `카탈로그 10개 역량 (${matrix.body.rows.length})`)
  check(rowById(matrix.body.rows, 'dod')?.fr === 'FR-9', 'DoD 역량은 리뷰 단계 FR-9')
  check(
    matrix.body.rows.every((r) => r.level === 'suggest'),
    '기본 수준은 전부 제안(suggest)',
  )

  console.log('\n▶ 관여 수준 조정')
  const upd = await call(jihoon, 'PUT', `/api/projects/${projectId}/involvement`, {
    levels: { estimate: 'auto', decompose: 'off' },
  })
  check(upd.status === 200, `수준 갱신 (${upd.status})`)
  check(rowById(upd.body.rows, 'estimate')?.level === 'auto', 'estimate 를 자동으로')
  check(rowById(upd.body.rows, 'decompose')?.level === 'off', 'decompose 를 끄기로')
  check(rowById(upd.body.rows, 'bundle')?.level === 'suggest', '건드리지 않은 역량은 기본값 유지')

  const bad = await call(jihoon, 'PUT', `/api/projects/${projectId}/involvement`, {
    levels: { nonexistent: 'auto' },
  })
  check(bad.status === 400, '알 수 없는 역량은 거부 (400)')

  console.log('\n▶ 이슈별 관여 뷰 — 현재 단계·상태 유추')
  const before = await call(jihoon, 'GET', `/api/work-items/${storyId}/involvement`)
  check(before.status === 200, `이슈 관여 조회 (${before.status})`)
  check(before.body.currentStage === 'backlog', `새 이슈 현재 단계는 백로그 (${before.body.currentStage})`)
  check(rowById(before.body.rows, 'estimate')?.level === 'auto', '이슈 뷰도 프로젝트 정책을 반영한다')
  check(rowById(before.body.rows, 'estimate')?.state === 'available', '추정 전 상태는 가능')
  check(rowById(before.body.rows, 'bundle')?.state === 'available', '번들 전 상태는 가능')

  // 신호를 만들어 상태가 '했음'으로 바뀌는지 — 포인트 설정·번들 생성.
  await call(jihoon, 'POST', `/api/work-items/${storyId}`, { points: 5 })
  await call(jihoon, 'POST', `/api/work-items/${storyId}/bundle/build`)
  const after = await call(jihoon, 'GET', `/api/work-items/${storyId}/involvement`)
  check(rowById(after.body.rows, 'estimate')?.state === 'done', '포인트가 있으면 추정은 했음')
  check(rowById(after.body.rows, 'bundle')?.state === 'done', '번들이 있으면 번들은 했음')

  console.log('\n━━━ FR-37 E2E 완료 ━━━')
} finally {
  await setDirectGrant(admin, false)
}
