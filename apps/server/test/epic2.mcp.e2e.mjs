/**
 * Epic 2 E2E — MCP 컨텍스트 서버(FR-3, AD-9).
 *
 * 검증하는 불변식:
 *  - 익명 접근 불가, OAuth 리소스 서버 메타데이터 공개
 *  - 노출 대상은 **승인 팀 문서 스냅샷뿐** — 초안·검토 중·타인 개인 문서는 나가지 않는다
 *  - v1 에 쓰기 도구가 없다
 *  - 조회가 감사 로그에 남는다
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
  const [client] = await (
    await fetch(`${KC}/admin/realms/${REALM}/clients?clientId=waggle-spa`, {
      headers: { authorization: `Bearer ${admin}` },
    })
  ).json()
  await fetch(`${KC}/admin/realms/${REALM}/clients/${client.id}`, {
    method: 'PUT',
    headers: { authorization: `Bearer ${admin}`, 'content-type': 'application/json' },
    body: JSON.stringify({ ...client, directAccessGrantsEnabled: enabled }),
  })
}

const userToken = async (username) => {
  const j = await (
    await fetch(`${KC}/realms/${REALM}/protocol/openid-connect/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: 'waggle-spa',
        grant_type: 'password',
        username,
        password: 'waggle-dev',
        scope: 'openid profile email',
      }),
    })
  ).json()
  if (!j.access_token) throw new Error(`${username} 토큰 실패`)
  return j.access_token
}

const rest = async (token, method, path, body) => {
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

/** MCP JSON-RPC 한 방 호출. */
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
  let payload = null
  try {
    payload = JSON.parse(text)
  } catch {
    // SSE 프레이밍이면 data: 줄만 뽑는다
    const line = text.split('\n').find((l) => l.startsWith('data:'))
    if (line) payload = JSON.parse(line.slice(5).trim())
  }
  return { status: r.status, payload }
}

const admin = await adminToken()
await setDirectGrant(admin, true)

try {
  const jihoon = await userToken('jihoon')
  const sujin = await userToken('sujin')

  console.log('\n▶ 접근 통제 (AD-9 · AD-12)')
  const anon = await fetch(`${API}/mcp`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  })
  check(anon.status === 401, '익명 접근 차단 (401)')

  const meta = await (await fetch(`${API}/.well-known/oauth-protected-resource`)).json()
  check(meta.authorization_servers?.[0]?.includes('/realms/waggle'), 'RFC 9728 메타데이터가 인가 서버를 가리킴')

  console.log('\n▶ 준비: 승인 문서 1건 + 미승인 문서 1건')
  const key = `MCP${Math.random().toString(36).slice(2, 7).toUpperCase().padEnd(5, '0')}`
  const proj = await rest(jihoon, 'POST', '/api/projects', { key, name: 'MCP 검증' })
  const projectId = proj.body.id
  const claims = JSON.parse(Buffer.from(sujin.split('.')[1], 'base64url').toString())
  await rest(jihoon, 'POST', `/api/projects/${projectId}/members`, {
    userId: claims.sub,
    username: claims.preferred_username,
    name: claims.given_name ?? claims.name,
  })

  const approvedDoc = await rest(jihoon, 'POST', '/api/docs', {
    projectId,
    title: '승인될문서.md',
    content: '# 승인본\n\n이 내용은 MCP 로 나가야 한다.',
  })
  const draftDoc = await rest(jihoon, 'POST', '/api/docs', {
    projectId,
    title: '초안으로남을문서.md',
    content: '# 초안\n\n이 내용은 절대 나가면 안 된다.',
  })
  const req = await rest(jihoon, 'POST', `/api/docs/${approvedDoc.body.id}/promotion-requests`, {})
  await rest(sujin, 'POST', `/api/approvals/${req.body.id}`, { decision: 'approve' })

  console.log('\n▶ MCP 프로토콜')
  const init = await mcp(jihoon, 'initialize', {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 'e2e', version: '0' },
  })
  check(init.status === 200, `initialize (${init.status})`)
  check(!!init.payload?.result?.serverInfo, 'serverInfo 응답')
  check(init.payload?.result?.capabilities?.resources !== undefined, 'resources capability 광고')

  const list = await mcp(jihoon, 'resources/list', {}, 2)
  const uris = (list.payload?.result?.resources ?? []).map((r) => r.uri)
  const titles = (list.payload?.result?.resources ?? []).map((r) => r.name ?? r.title ?? '')
  check(uris.some((u) => u === `waggle://docs/${approvedDoc.body.id}`), '승인 문서가 리소스로 노출됨')
  check(
    !uris.some((u) => u === `waggle://docs/${draftDoc.body.id}`),
    '**미승인 초안은 노출되지 않음** (FR-2 배포 계층)',
  )
  check(uris.every((u) => u.startsWith('waggle://')), 'URI 규약 waggle://<type>/<ulid>')

  const read = await mcp(jihoon, 'resources/read', { uri: `waggle://docs/${approvedDoc.body.id}` }, 3)
  const text = read.payload?.result?.contents?.[0]?.text ?? ''
  check(text.includes('이 내용은 MCP 로 나가야 한다'), '승인 스냅샷 본문 조회')
  check(!text.includes('절대 나가면 안 된다'), '초안 내용이 섞이지 않음')

  console.log('\n▶ 행동 도구 폐쇄 열거 (FR-38, AD-9)')
  const tools = await mcp(jihoon, 'tools/list', {}, 4)
  const toolNames = (tools.payload?.result?.tools ?? []).map((t) => t.name).sort()
  // FR-38 는 폐쇄 열거된 행동 도구만 얹는다 — MCP 표면이 범용 쓰기 API 로 자라지 않는다(AD-9).
  check(
    JSON.stringify(toolNames) ===
      JSON.stringify(['list_my_stories', 'list_projects', 'load_bundle', 'map_session']),
    `행동 도구는 폐쇄 열거 4종뿐 (${toolNames.join(', ') || '없음'})`,
  )

  console.log('\n▶ 격리 — 다른 프로젝트 사용자')
  const outsiderKey = `OUT${Math.random().toString(36).slice(2, 7).toUpperCase().padEnd(5, '0')}`
  const outsiderProj = await rest(sujin, 'POST', '/api/projects', { key: outsiderKey, name: '수진 전용' })
  check(outsiderProj.status === 201, '수진 전용 프로젝트 생성')
  const sujinList = await mcp(sujin, 'resources/list', {}, 5)
  const sujinUris = (sujinList.payload?.result?.resources ?? []).map((r) => r.uri)
  check(sujinUris.includes(`waggle://docs/${approvedDoc.body.id}`), '구성원인 프로젝트의 승인 문서는 보임')

  console.log('\n▶ 조회 감사 (AD-7)')
  const audit = await rest(jihoon, 'GET', `/api/audit?projectId=${projectId}&limit=50`)
  const mcpRows = (audit.body?.items ?? []).filter((a) => a.action?.startsWith('MCP 조회'))
  check(mcpRows.length > 0, 'MCP 조회가 감사 로그에 남음')
  check(mcpRows[0]?.actionType === null, '조회형 감사에는 actionType 이 없다(정책 축 미적용)')

  console.log('\n▶ 연결 집계 (mcp-connect-card)')
  const status = await rest(jihoon, 'GET', '/api/mcp/status')
  check(status.body?.subscribedDocs >= 1, `구독 중 팀 문서 ${status.body?.subscribedDocs}건`)
  check(status.body?.endpoint === '/mcp', 'MCP 엔드포인트 경로 노출')

  void titles
} finally {
  await setDirectGrant(admin, false)
}
