/**
 * Epic 1 E2E — 컨텍스트 계약(FR-2)의 불변식을 실제 스택에 대고 검증한다.
 *
 * 토큰 발급을 위해 waggle-spa 의 direct grant 를 **일시적으로** 켰다가 반드시 되돌린다.
 * (realm 영구 변경 없이 자동화 테스트를 돌리기 위한 조치)
 */
const KC = process.env.WAGGLE_E2E_KC ?? 'http://localhost:8080'
const API = process.env.WAGGLE_E2E_API ?? 'http://localhost:3000'
const REALM = 'waggle'

const pass = (m) => console.log(`  ✅ ${m}`)
const fail = (m) => {
  console.log(`  ❌ ${m}`)
  process.exitCode = 1
}
const check = (cond, m) => (cond ? pass(m) : fail(m))

async function adminToken() {
  const r = await fetch(`${KC}/realms/master/protocol/openid-connect/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: 'admin-cli',
      grant_type: 'password',
      username: 'admin',
      password: 'admin_dev_only',
    }),
  })
  return (await r.json()).access_token
}

async function setDirectGrant(admin, enabled) {
  const list = await (
    await fetch(`${KC}/admin/realms/${REALM}/clients?clientId=waggle-spa`, {
      headers: { authorization: `Bearer ${admin}` },
    })
  ).json()
  const client = list[0]
  await fetch(`${KC}/admin/realms/${REALM}/clients/${client.id}`, {
    method: 'PUT',
    headers: { authorization: `Bearer ${admin}`, 'content-type': 'application/json' },
    body: JSON.stringify({ ...client, directAccessGrantsEnabled: enabled }),
  })
}

async function userToken(username) {
  const r = await fetch(`${KC}/realms/${REALM}/protocol/openid-connect/token`, {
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
  const j = await r.json()
  if (!j.access_token) throw new Error(`${username} 토큰 실패: ${JSON.stringify(j)}`)
  return j.access_token
}

const call = async (token, method, path, body) => {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      ...(body ? { 'content-type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  const text = await res.text()
  let json
  try {
    json = text ? JSON.parse(text) : null
  } catch {
    json = text
  }
  return { status: res.status, body: json }
}

const admin = await adminToken()
await setDirectGrant(admin, true)

try {
  const jihoon = await userToken('jihoon')
  const sujin = await userToken('sujin')

  console.log('\n▶ 프로젝트 (FR-25)')
  const key = `WGL${Math.random().toString(36).slice(2, 7).toUpperCase().padEnd(5, '0')}`
  const proj = await call(jihoon, 'POST', '/api/projects', { key, name: '컨텍스트 유통망' })
  check(proj.status === 201 || proj.status === 200, `프로젝트 생성 (${proj.status})`)
  const projectId = proj.body?.id
  check(!!projectId, '프로젝트 ULID 발급')

  const otherView = await call(sujin, 'GET', `/api/projects/${projectId}`)
  check(otherView.status === 403, '비구성원은 프로젝트 접근 불가 (403)')

  const sub = (t) => JSON.parse(Buffer.from(t.split('.')[1], 'base64url').toString())
  const sujinClaims = sub(sujin)

  // 비구성원 승인 차단이 실제로 막히는지 먼저 확인한다.
  const preDoc = await call(jihoon, 'POST', '/api/docs', {
    projectId, title: '차단검증.md', content: 'x', visibility: 'personal',
  })
  const preReq = await call(jihoon, 'POST', `/api/docs/${preDoc.body.id}/promotion-requests`, {})
  const outsider = await call(sujin, 'POST', `/api/approvals/${preReq.body.id}`, { decision: 'approve' })
  check(outsider.status === 403, '비구성원은 승인 불가 (403) — query port 소속 검증')

  const added = await call(jihoon, 'POST', `/api/projects/${projectId}/members`, {
    userId: sujinClaims.sub,
    username: sujinClaims.preferred_username,
    name: sujinClaims.given_name ?? sujinClaims.name,
  })
  check(added.status === 201 || added.status === 200, `구성원 추가 (${added.status})`)

  console.log('\n▶ 문서 초안 (FR-1)')
  const doc = await call(jihoon, 'POST', '/api/docs', {
    projectId,
    title: '아키텍처.md',
    content: '# 아키텍처\n\n초안 내용',
    visibility: 'personal',
  })
  check(doc.status === 201 || doc.status === 200, `문서 생성 (${doc.status})`)
  const docId = doc.body?.id
  check(doc.body?.status === 'draft', '생성 직후 상태가 draft')
  check(doc.body?.approvedRevision === null, '승인 리비전 없음')

  const rev2 = await call(jihoon, 'POST', `/api/docs/${docId}/revisions`, {
    content: '# 아키텍처\n\n두 번째 리비전',
    baseRevision: 1,
  })
  check(rev2.body?.headRevision === 2, '리비전 append (head=2)')

  const stale = await call(jihoon, 'POST', `/api/docs/${docId}/revisions`, {
    content: 'x',
    baseRevision: 1,
  })
  check(stale.status === 409, '낙관적 잠금 충돌 409 (NFR-3)')

  const hist = await call(jihoon, 'GET', `/api/docs/${docId}/history`)
  check(Array.isArray(hist.body) && hist.body.length === 2, '이력 2건 보존 (FR-1)')

  console.log('\n▶ 개인 문서 스코프 (FR-5)')
  const peek = await call(sujin, 'GET', `/api/docs/${docId}`)
  check(peek.status === 403, '타인의 개인 문서 접근 불가 (403)')

  console.log('\n▶ 컨텍스트 계약 (FR-2 · AD-6)')
  const promo = await call(jihoon, 'POST', `/api/docs/${docId}/promotion-requests`, {})
  check(promo.status === 201 || promo.status === 200, `승격 요청 (${promo.status})`)
  check(promo.body?.immune === true, '승격 확정이 우회 불가 액션으로 표시됨')
  check(promo.body?.state === 'pending', '요청 상태 pending')
  const approvalId = promo.body?.id

  const afterReq = await call(jihoon, 'GET', `/api/docs/${docId}`)
  check(afterReq.body?.status === 'in_review', '요청 후 상태 in_review')
  check(afterReq.body?.approvedRevision === null, '요청만으로는 팀 문서가 되지 않음')

  const selfApprove = await call(jihoon, 'POST', `/api/approvals/${approvalId}`, {
    decision: 'approve',
  })
  check(selfApprove.status === 403, '본인 요청 자가 승인 차단 (403)')

  const noReason = await call(sujin, 'POST', `/api/approvals/${approvalId}`, { decision: 'reject' })
  check(noReason.status === 400, '사유 없는 반려 거부 (400)')

  const approved = await call(sujin, 'POST', `/api/approvals/${approvalId}`, {
    decision: 'approve',
  })
  check(approved.status === 201 || approved.status === 200, `승인 처리 (${approved.status})`)

  const promoted = await call(jihoon, 'GET', `/api/docs/${docId}`)
  check(promoted.body?.status === 'team', '승인 후 팀 문서로 전이')
  check(promoted.body?.approvedRevision === 2, '승인 리비전 = 2')
  check(promoted.body?.head?.approvedAt !== null, '스냅샷에 승인 시각 각인')

  console.log('\n▶ 승인본 불변 · 재수정 (AD-8)')
  const rev3 = await call(jihoon, 'POST', `/api/docs/${docId}/revisions`, {
    content: '# 아키텍처\n\n승인 후 수정',
    baseRevision: 2,
  })
  check(rev3.body?.status === 'draft', '수정하면 다시 draft 로 내려감')
  const afterEdit = await call(jihoon, 'GET', `/api/docs/${docId}`)
  check(afterEdit.body?.approvedRevision === 2, '승인 스냅샷은 그대로 리비전 2 (배포 계층 보호)')

  console.log('\n▶ 감사 로그 (FR-23 · AD-7)')
  const audit = await call(jihoon, 'GET', `/api/audit?projectId=${projectId}&limit=50`)
  const actions = (audit.body?.items ?? []).map((a) => a.actionType)
  check(actions.includes('doc.create_draft'), '초안 생성 기록')
  check(actions.includes('doc.update_draft'), '수정 기록')
  check(actions.includes('doc.promote_confirm'), '승격 확정 기록')
  const confirmRow = (audit.body?.items ?? []).find((a) => a.actionType === 'doc.promote_confirm')
  check(confirmRow?.actorLabel === '수진', '승격 확정의 주체가 승인자로 귀속')
  check(audit.status === 200, '감사 로그는 전 팀원 열람 가능')

  console.log('\n▶ 노티 (FR-17)')
  const notis = await call(sujin, 'GET', '/api/notifications')
  check(notis.status === 200, '수신함 조회')
  // **이 프로젝트로 스코프한다.** 수신함은 사용자 전역이라 다른 프로젝트의 대기 항목이
  // 섞이면 "해소되지 않은 노티가 있다"로 오판한다 — 검증 대상은 방금 해소한 요청이다.
  const pending = (notis.body?.items ?? []).filter(
    (n) => n.actionRequired && n.projectId === projectId,
  )
  check(pending.length > 0, `이 프로젝트의 처리 필요 노티 ${pending.length}건`)
  check(
    pending.every((n) => n.resolvedAt !== null),
    '해소된 승인 요청의 처리 필요 노티가 내려감',
  )
  const jNotis = await call(jihoon, 'GET', '/api/notifications')
  check(
    (jNotis.body?.items ?? []).some((n) => n.kind === 'approval_resolved'),
    '요청자에게 결과 노티 도착',
  )
} finally {
  await setDirectGrant(admin, false)
  console.log('\n(waggle-spa direct grant 원복 완료)')
}
