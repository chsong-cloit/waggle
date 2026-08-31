/** Epic 3 E2E — 워크 아이템·스프린트(FR-6). */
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
  const sujin = await userToken('sujin')

  const key = `BRD${Math.random().toString(36).slice(2, 7).toUpperCase().padEnd(5, '0')}`
  const proj = await call(jihoon, 'POST', '/api/projects', { key, name: '보드 검증' })
  const projectId = proj.body.id

  console.log('\n▶ 표시 ID 채번 (WGL-n)')
  const a = await call(jihoon, 'POST', '/api/work-items', {
    projectId, kind: 'epic', title: '번들 파이프라인',
  })
  const b = await call(jihoon, 'POST', '/api/work-items', {
    projectId, kind: 'story', title: '내보내기 API 구현', parentId: a.body.id, points: 5,
  })
  const c = await call(jihoon, 'POST', '/api/work-items', {
    projectId, kind: 'story', title: '스냅샷 해시 검증',
  })
  check(a.body.number === 1 && b.body.number === 2 && c.body.number === 3, '번호가 1,2,3 으로 단조 증가')

  const board1 = await call(jihoon, 'GET', `/api/board?projectId=${projectId}`)
  const ids = board1.body.map((i) => i.displayId)
  check(ids.includes(`${key}-2`), `표시 ID 합성 ${key}-2`)
  check(board1.body.length === 3, '보드에 3건')

  console.log('\n▶ 계층·관계 (FR-6)')
  check(b.body.parentId === a.body.id, '에픽 ⊃ 스토리 부모 연결')
  const link = await call(jihoon, 'POST', `/api/work-items/${c.body.id}/blocks`, { blockedId: b.body.id })
  check(link.status === 201 || link.status === 200, '블로킹 관계 생성')
  const cyc = await call(jihoon, 'POST', `/api/work-items/${b.body.id}/blocks`, { blockedId: c.body.id })
  check(cyc.status === 400, '역방향 블로킹 차단 (400) — 순환 방지')
  const self = await call(jihoon, 'POST', `/api/work-items/${b.body.id}/blocks`, { blockedId: b.body.id })
  check(self.status === 400, '자기 자신 블로킹 차단 (400)')

  const board2 = await call(jihoon, 'GET', `/api/board?projectId=${projectId}`)
  const blockedItem = board2.body.find((i) => i.id === b.body.id)
  check(blockedItem?.blockedByIds?.includes(c.body.id), '보드에 blockedBy 노출')

  console.log('\n▶ 상태 전이·필터')
  await call(jihoon, 'POST', `/api/work-items/${b.body.id}`, {
    status: 'in_progress', assigneeId: 'u-jihoon', assignee: '지훈', labels: ['backend'],
  })
  const inProg = await call(jihoon, 'GET', `/api/board?projectId=${projectId}&assigneeId=u-jihoon`)
  check(inProg.body.length === 1, '담당자 필터')
  const byLabel = await call(jihoon, 'GET', `/api/board?projectId=${projectId}&label=backend`)
  check(byLabel.body.length === 1, '라벨 필터')
  const byText = await call(jihoon, 'GET', `/api/board?projectId=${projectId}&q=해시`)
  check(byText.body.length === 1 && byText.body[0].title.includes('해시'), '텍스트 검색')

  console.log('\n▶ 스프린트')
  const s1 = await call(jihoon, 'POST', '/api/sprints', { projectId, name: '스프린트 1', goal: '번들 출시' })
  const s2 = await call(jihoon, 'POST', '/api/sprints', { projectId, name: '스프린트 2' })
  check(s1.body.state === 'planned', '생성 직후 planned')
  await call(jihoon, 'POST', `/api/sprints/${s1.body.id}/start`)
  const started = await call(jihoon, 'GET', `/api/sprints?projectId=${projectId}`)
  check(started.body.find((s) => s.id === s1.body.id)?.state === 'active', '스프린트 시작')

  await call(jihoon, 'POST', `/api/sprints/${s2.body.id}/start`)
  const after = await call(jihoon, 'GET', `/api/sprints?projectId=${projectId}`)
  check(
    after.body.find((s) => s.id === s1.body.id)?.state === 'closed' &&
      after.body.find((s) => s.id === s2.body.id)?.state === 'active',
    '활성 스프린트는 프로젝트당 하나 — 이전 것이 자동 종료',
  )

  await call(jihoon, 'POST', `/api/work-items/${b.body.id}`, { sprintId: s2.body.id })
  const sprintBoard = await call(jihoon, 'GET', `/api/board?projectId=${projectId}&sprintId=${s2.body.id}`)
  check(sprintBoard.body.length === 1, '스프린트 필터')

  console.log('\n▶ 접근 통제')
  const outsider = await call(sujin, 'GET', `/api/board?projectId=${projectId}`)
  check(outsider.status === 403, '비구성원은 보드 조회 불가 (403)')
  const outsiderCreate = await call(sujin, 'POST', '/api/work-items', {
    projectId, kind: 'task', title: '침입',
  })
  check(outsiderCreate.status === 403, '비구성원은 생성 불가 (403)')

  console.log('\n▶ 감사 (AD-7)')
  const audit = await call(jihoon, 'GET', `/api/audit?projectId=${projectId}&limit=50`)
  const types = (audit.body?.items ?? []).map((x) => x.actionType)
  check(types.includes('work_item.create_draft'), '생성 기록')
  check(types.includes('work_item.update'), '변경 기록')
} finally {
  await setDirectGrant(admin, false)
}
