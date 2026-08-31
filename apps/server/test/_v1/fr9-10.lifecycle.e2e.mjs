/**
 * FR-9·10 E2E — DoD 검증과 신호 기반 전이 제안 (Epic 10).
 *
 * DoD: 수용 기준을 근거에 대조한 기준별 판정(참고 정보, 전이를 막지 않음). 스텁 LLM 이라
 * 판정 내용은 결정적이지 않으므로 "기준 수만큼 결과가 나오고 저장·조회된다"를 짚는다.
 * 전이 제안: 신호 기록 → 제안 생성 → 담당자 확인 시 실제 전이가 적용된다.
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
  const key = `LFC${Math.random().toString(36).slice(2, 7).toUpperCase().padEnd(5, '0')}`
  const proj = await call(jihoon, 'POST', '/api/projects', { key, name: '수명주기 검증' })
  const projectId = proj.body.id

  const story = await call(jihoon, 'POST', '/api/work-items', {
    projectId,
    kind: 'story',
    title: '결제 재시도',
    body: '## 수용 기준\n- [ ] 실패 시 3회 재시도한다\n- [ ] 재시도 간격은 지수적이다\n- [ ] 감사 로그에 재시도가 남는다',
  })
  const storyId = story.body.id

  console.log('\n▶ DoD 검증 (FR-9)')
  const dod = await call(jihoon, 'POST', `/api/work-items/${storyId}/dod`, {})
  check(dod.status === 200 || dod.status === 201, `DoD 실행 (${dod.status})`)
  check(dod.body.results.length === 3, `수용 기준 3개가 각각 판정된다 (${dod.body.results.length})`)
  check(
    dod.body.results.every((r) => ['pass', 'insufficient', 'fail'].includes(r.verdict)),
    '각 판정은 통과/근거부족/실패 중 하나',
  )
  const latest = await call(jihoon, 'GET', `/api/work-items/${storyId}/dod`)
  check(latest.body?.id === dod.body.id, '최신 DoD 결과가 저장·조회된다')

  const noCriteria = await call(jihoon, 'POST', '/api/work-items', {
    projectId,
    kind: 'task',
    title: '기준 없는 태스크',
    body: '설명만 있음',
  })
  const dodEmpty = await call(jihoon, 'POST', `/api/work-items/${noCriteria.body.id}/dod`, {})
  check(dodEmpty.body.results.length === 0 && dodEmpty.body.summary.includes('수용 기준'), '수용 기준이 없으면 안내')

  console.log('\n▶ 완료 전이 시 DoD 자동 실행 (UJ-1 — 버튼 없이)')
  const autoStory = await call(jihoon, 'POST', '/api/work-items', {
    projectId,
    kind: 'story',
    title: '자동 검증 대상',
    body: '## 수용 기준\n- [ ] 토큰 만료를 처리한다\n- [ ] 재발급 경로가 있다',
  })
  // 완료(done 범주)로 전이만 하고 수동 DoD 는 부르지 않는다.
  await call(jihoon, 'POST', `/api/work-items/${autoStory.body.id}`, { status: 'done' })
  const autoDod = await call(jihoon, 'GET', `/api/work-items/${autoStory.body.id}/dod`)
  check(autoDod.body !== null, '완료로 넘기면 DoD 가 자동으로 돈다')
  check(autoDod.body?.results.length === 2, '자동 검증도 기준 수만큼 판정한다')

  console.log('\n▶ 신호 기반 전이 제안 (FR-10)')
  const board = await call(jihoon, 'GET', `/api/projects/${projectId}/workflow`)
  const states = board.body.states.map((s) => s.id)
  const target = states.find((s) => s !== story.body.status) ?? states[states.length - 1]

  const sig = await call(jihoon, 'POST', `/api/work-items/${storyId}/signals`, {
    signalType: 'pr_merged',
    toStatus: target,
    evidence: 'https://git.example/pr/42',
  })
  check(sig.status === 200 || sig.status === 201, `신호 기록 (${sig.status})`)
  check(sig.body.applied === false, '제안은 아직 적용 전')

  const badSig = await call(jihoon, 'POST', `/api/work-items/${storyId}/signals`, {
    signalType: 'pr_merged',
    toStatus: 'nonexistent_status',
    evidence: 'x',
  })
  check(badSig.status === 400, '워크플로에 없는 상태로의 제안은 거부 (400)')

  const list = await call(jihoon, 'GET', `/api/work-items/${storyId}/transition-suggestions`)
  check(list.body.some((s) => s.id === sig.body.id), '제안이 목록에 있다')

  const confirm = await call(jihoon, 'POST', `/api/transition-suggestions/${sig.body.id}/confirm`, {})
  check(confirm.status === 200 || confirm.status === 201, `제안 확인 (${confirm.status})`)
  check(confirm.body.applied === true, '확인하면 적용됨으로 표시')
  const afterItem = await call(jihoon, 'GET', `/api/work-items/${storyId}`)
  check(afterItem.body.status === target, `확인이 실제 전이를 적용한다 (${afterItem.body.status})`)

  const reconfirm = await call(jihoon, 'POST', `/api/transition-suggestions/${sig.body.id}/confirm`, {})
  check(reconfirm.status === 400, '이미 적용된 제안 재확인은 거부 (400)')

  console.log('\n━━━ FR-9·10 E2E 완료 ━━━')
} finally {
  await setDirectGrant(admin, false)
}
