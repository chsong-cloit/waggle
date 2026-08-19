/**
 * FR-38 E2E — 자연어 프로젝트·세션 접근과 세션 매핑 (Epic 15).
 *
 * MCP 표면에 폐쇄 열거된 행동 도구(list_projects·list_my_stories·load_bundle·map_session)가
 * 실제로 동작하고, 세션↔워크 아이템 매핑이 서버에 기록되어 스토리 상세 이력에 나타나는지 확인한다.
 * 세션 대화 내용은 저장하지 않는다 — 매핑 메타(클라이언트·세션 키·메모)만.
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

/** MCP JSON-RPC 한 방. SSE 프레이밍이면 data: 줄에서 payload 를 뽑는다. */
const mcp = async (token, method, params = {}, id = 1) => {
  const r = await fetch(`${API}/mcp`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
  })
  const text = await r.text()
  try {
    return JSON.parse(text)
  } catch {
    const line = text.split('\n').find((l) => l.startsWith('data:'))
    return line ? JSON.parse(line.slice(5).trim()) : null
  }
}

/** tools/call → 첫 텍스트 콘텐츠. */
const toolText = async (token, name, args, id) => {
  const res = await mcp(token, 'tools/call', { name, arguments: args }, id)
  return res?.result?.content?.[0]?.text ?? ''
}

const admin = await adminToken()
await setDirectGrant(admin, true)

try {
  const jihoon = await userToken('jihoon')
  const jihoonId = JSON.parse(Buffer.from(jihoon.split('.')[1], 'base64url').toString()).sub

  const key = `SES${Math.random().toString(36).slice(2, 7).toUpperCase().padEnd(5, '0')}`
  const proj = await call(jihoon, 'POST', '/api/projects', { key, name: '세션 매핑 검증' })
  const projectId = proj.body.id
  const story = await call(jihoon, 'POST', '/api/work-items', {
    projectId,
    kind: 'story',
    title: '내보내기 파이프라인',
  })
  const storyId = story.body.id
  await call(jihoon, 'POST', `/api/work-items/${storyId}`, { assigneeId: jihoonId })
  await call(jihoon, 'POST', `/api/work-items/${storyId}/bundle/build`)

  console.log('\n▶ 행동 도구 노출 (FR-38)')
  const tools = await mcp(jihoon, 'tools/list', {}, 1)
  const names = (tools?.result?.tools ?? []).map((t) => t.name).sort()
  check(
    JSON.stringify(names) ===
      JSON.stringify(['list_my_stories', 'list_projects', 'load_bundle', 'map_session']),
    `폐쇄 열거 도구 4종 (${names.join(', ')})`,
  )

  console.log('\n▶ list_projects')
  const projText = await toolText(jihoon, 'list_projects', {}, 2)
  check(projText.includes(projectId) && projText.includes(key), '내 프로젝트가 목록에 나온다')

  console.log('\n▶ list_my_stories')
  const storiesText = await toolText(jihoon, 'list_my_stories', { projectId }, 3)
  check(storiesText.includes(storyId), '내게 배정된 스토리가 나온다')
  check(storiesText.includes('내보내기 파이프라인'), '스토리 제목이 실려온다')

  console.log('\n▶ load_bundle')
  const bundleText = await toolText(jihoon, 'load_bundle', { workItemId: storyId }, 4)
  check(bundleText.includes('컨텍스트 번들'), '번들 마크다운이 로드된다')

  console.log('\n▶ map_session — 매핑 기록')
  const mapText = await toolText(jihoon, 'map_session', { workItemId: storyId, note: 'FR-38 검증' }, 5)
  check(mapText.includes('매핑'), '세션 매핑 성공 응답')

  console.log('\n▶ 세션 이력 (스토리 상세)')
  const sessions = await call(jihoon, 'GET', `/api/work-items/${storyId}/sessions`)
  check(sessions.status === 200, `세션 이력 조회 (${sessions.status})`)
  check(sessions.body.length >= 1, `매핑이 이력에 남는다 (${sessions.body.length}건)`)
  const latest = sessions.body[0]
  check(latest.client === 'Claude Desktop', '클라이언트 라벨이 기록된다')
  check(latest.note === 'FR-38 검증', '메모가 기록된다')
  check(!('content' in latest) && !('transcript' in latest), '대화 내용은 저장되지 않는다 (매핑 메타뿐)')

  console.log('\n▶ REST 매핑 계약 (내장 세션 FR-26 이 내부 소비)')
  const restMap = await call(jihoon, 'POST', '/api/sessions', {
    workItemId: storyId,
    client: '내장 코딩 세션',
  })
  check(restMap.status === 200 || restMap.status === 201, `REST 매핑 (${restMap.status})`)
  const after = await call(jihoon, 'GET', `/api/work-items/${storyId}/sessions`)
  check(after.body.length === sessions.body.length + 1, '두 경로가 같은 이력에 쌓인다')

  console.log('\n━━━ FR-38 E2E 완료 ━━━')
} finally {
  await setDirectGrant(admin, false)
}
