/**
 * 패리티 P2 AI 초안 E2E — 릴리스 노트(FR-35)와 자연어→자동화 규칙(FR-34) 초안.
 *
 * E2E 스택의 LLM 은 스텁이라 프롬프트를 `[stub] <앞부분>` 으로 에코한다. 그 성질을 이용해
 * 파싱 실패 경로(자연어 → rule null)와 파싱 성공 경로(JSON 을 담은 설명 → rule 추출)를 모두 짚는다.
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
  const key = `AI${Math.random().toString(36).slice(2, 8).toUpperCase().padEnd(6, '0')}`
  const proj = await call(jihoon, 'POST', '/api/projects', { key, name: 'AI 초안 검증' })
  const projectId = proj.body.id
  check(!!projectId, `프로젝트 생성 (${proj.status})`)

  console.log('\n▶ 릴리스 노트 AI 초안 (FR-35)')
  const release = await call(jihoon, 'POST', `/api/projects/${projectId}/releases`, {
    projectId,
    name: 'v2.0',
    description: '',
  })
  const item = await call(jihoon, 'POST', '/api/work-items', {
    projectId,
    kind: 'task',
    title: '내보내기 속도 개선',
  })
  await call(jihoon, 'POST', `/api/projects/${projectId}/releases/${release.body.id}/items`, {
    itemId: item.body.id,
  })
  const notes = await call(jihoon, 'POST', `/api/projects/${projectId}/releases/${release.body.id}/notes/draft`, {})
  check(notes.status === 200 || notes.status === 201, `릴리스 노트 초안 (${notes.status})`)
  check(typeof notes.body?.notes === 'string' && notes.body.notes.length > 0, '노트 텍스트가 비어있지 않다')
  check(notes.body?.itemCount === 1, '포함 항목 수가 실려온다')

  console.log('\n▶ 자연어 → 규칙 초안 — 파싱 실패 경로 (FR-34)')
  const nl = await call(jihoon, 'POST', `/api/projects/${projectId}/automation-rules/draft`, {
    description: '버그가 생성되면 라벨 triage 를 붙여줘',
  })
  check(nl.status === 200 || nl.status === 201, `초안 응답 (${nl.status})`)
  check(typeof nl.body?.raw === 'string' && nl.body.raw.length > 0, '모델 원문(raw)이 실려온다')
  check(nl.body?.rule === null, '스텁 자연어 출력은 규칙으로 파싱되지 않는다 (rule null)')

  console.log('\n▶ 자연어 → 규칙 초안 — 파싱 성공 경로')
  // 스텁은 프롬프트를 에코하므로 유효 JSON 을 담은 설명을 주면 파서가 그걸 추출한다.
  const json = JSON.stringify({
    name: '버그 자동 분류',
    trigger: 'item_created',
    conditions: [],
    action: 'add_label',
    actionParams: { label: 'triage' },
  })
  const parsed = await call(jihoon, 'POST', `/api/projects/${projectId}/automation-rules/draft`, {
    description: json,
  })
  check(parsed.body?.rule !== null, '유효 JSON 을 담은 설명은 규칙으로 파싱된다')
  check(parsed.body?.rule?.trigger === 'item_created', '파싱된 트리거가 맞다')
  check(parsed.body?.rule?.action === 'add_label', '파싱된 액션이 맞다')
  check(parsed.body?.rule?.actionParams?.label === 'triage', '파싱된 액션 파라미터가 맞다')

  console.log('\n━━━ 패리티 P2 AI 초안 E2E 완료 ━━━')
} finally {
  await setDirectGrant(admin, false)
}
