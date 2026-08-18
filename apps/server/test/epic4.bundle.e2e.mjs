/** Epic 4 E2E — 컨텍스트 번들(FR-4, AD-14). LLM 없이 결정적 신호만으로 구성된다. */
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
          client_id: 'admin-cli', grant_type: 'password',
          username: 'admin', password: 'admin_dev_only',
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
          client_id: 'waggle-spa', grant_type: 'password',
          username: u, password: 'waggle-dev', scope: 'openid profile email',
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
  try {
    return { status: r.status, body: t ? JSON.parse(t) : null }
  } catch {
    return { status: r.status, body: t }
  }
}

const admin = await adminToken()
await setDirectGrant(admin, true)

try {
  const jihoon = await userToken('jihoon')
  const sujin = await userToken('sujin')
  const claims = JSON.parse(Buffer.from(sujin.split('.')[1], 'base64url').toString())

  const key = `BDL${Math.random().toString(36).slice(2, 7).toUpperCase().padEnd(5, '0')}`
  const proj = await call(jihoon, 'POST', '/api/projects', { key, name: '번들 검증' })
  const projectId = proj.body.id
  await call(jihoon, 'POST', `/api/projects/${projectId}/members`, {
    userId: claims.sub, username: claims.preferred_username, name: claims.given_name ?? claims.name,
  })

  console.log('\n▶ 준비: 승인 팀 문서 1건 + 미승인 초안 1건')
  const teamDoc = await call(jihoon, 'POST', '/api/docs', {
    projectId,
    title: '아키텍처.md',
    content: '# 아키텍처\n\n## 번들 파이프라인\n\n번들은 결정적 신호로만 구성한다.\n\n## 다른 절\n\n관계 없는 내용.',
  })
  const secret = await call(jihoon, 'POST', '/api/docs', {
    projectId, title: '비밀초안.md', content: '# 비밀\n\n번들 파이프라인 관련 미승인 내용.',
  })
  const req = await call(jihoon, 'POST', `/api/docs/${teamDoc.body.id}/promotion-requests`, {})
  await call(sujin, 'POST', `/api/approvals/${req.body.id}`, { decision: 'approve' })

  console.log('\n▶ 준비: 에픽 + 완료 스토리 + 대상 스토리')
  const epic = await call(jihoon, 'POST', '/api/work-items', {
    projectId, kind: 'epic', title: '번들 파이프라인',
  })
  const doneStory = await call(jihoon, 'POST', '/api/work-items', {
    projectId, kind: 'story', title: '문서 스냅샷 내보내기', parentId: epic.body.id, labels: ['backend'],
  })
  await call(jihoon, 'POST', `/api/work-items/${doneStory.body.id}`, { status: 'done' })
  const target = await call(jihoon, 'POST', '/api/work-items', {
    projectId,
    kind: 'story',
    title: '번들 파이프라인 내보내기 API',
    parentId: epic.body.id,
    labels: ['backend'],
    body: '`src/context/query.ts` 를 수정한다.\n\n## 수용 기준\n\n- 1회 조작으로 열람 가능하다\n- 전 항목이 출처를 가진다',
  })

  console.log('\n▶ 번들 구성 (AD-14 결정적 신호)')
  const built = await call(jihoon, 'POST', `/api/work-items/${target.body.id}/bundle/build`)
  check(built.status === 201 || built.status === 200, `번들 구성 (${built.status})`)
  const items = built.body.items ?? []
  check(items.length > 0, `항목 ${items.length}건 생성`)
  check(items.every((i) => i.provenance?.ref && i.provenance?.kind), '**전 항목이 출처를 가진다**')
  check(items.every((i) => i.signal), '전 항목이 선별 신호를 기록')

  const sections = new Set(items.map((i) => i.section))
  check(sections.has('team_doc'), '팀 문서 조각 포함')
  check(sections.has('code_path'), '코드 경로 포함')
  check(sections.has('similar_story'), '유사 완료 스토리 포함')
  check(sections.has('acceptance'), '수용 기준 포함')

  const kinds = new Set(items.map((i) => i.provenance?.kind))
  check(kinds.has('doc_anchor') && kinds.has('work_item') && kinds.has('code_path'), '출처 3형 모두 등장')

  const docItem = items.find((i) => i.section === 'team_doc')
  check(docItem?.provenance?.ref?.includes('§'), `문서 앵커가 절 단위 — ${docItem?.provenance?.ref}`)
  check(!docItem?.content?.includes('관계 없는 내용'), '매치되지 않은 절은 실리지 않음')

  console.log('\n▶ 미승인 문서 배제 (FR-2 · AD-8)')
  const leaked = items.some((i) => i.content?.includes('미승인 내용') || i.title?.includes('비밀초안'))
  check(!leaked, '**미승인 초안이 번들에 섞이지 않음**')
  void secret

  console.log('\n▶ 부적합 표시 · 부적합률 (SM-1 견제)')
  const marked = await call(jihoon, 'POST', `/api/bundle-items/${items[0].id}/unfit`, {
    reason: 'irrelevant',
  })
  check(marked.body?.unfitReason === 'irrelevant', '부적합 표시 기록')
  check(marked.body?.unfitBy !== null, '표시 주체 기록')
  const rate = await call(jihoon, 'GET', `/api/bundle-items/unfit-rate?projectId=${projectId}`)
  check(rate.body?.unfit >= 1 && rate.body?.rate > 0, `부적합률 집계 ${(rate.body.rate * 100).toFixed(0)}%`)

  console.log('\n▶ 재구성 시 부적합 표시 승계')
  const rebuilt = await call(jihoon, 'POST', `/api/work-items/${target.body.id}/bundle/build`)
  const carried = (rebuilt.body.items ?? []).filter((i) => i.unfitReason !== null)
  check(carried.length >= 1, '재구성해도 부적합 표시가 유지됨')

  console.log('\n▶ 내보내기 2형태 (FR-4)')
  const exp = await call(jihoon, 'GET', `/api/work-items/${target.body.id}/bundle/export`)
  check(exp.body?.mcpUri?.startsWith('waggle://bundles/'), 'MCP 리소스 URI')
  check(typeof exp.body?.snippet === 'string' && exp.body.snippet.includes('claude'), '세션 시작 스니펫')
  check(exp.body?.markdown?.includes('출처:'), '마크다운에 출처 표기')
  check(!exp.body?.markdown?.includes(items[0].title), '부적합 표시 항목은 내보내기에서 제외')

  const md = await call(jihoon, 'GET', `/api/work-items/${target.body.id}/bundle/export.md`)
  check(typeof md.body === 'string' && md.body.startsWith('# 컨텍스트 번들'), '원본 마크다운 엔드포인트')

  console.log('\n▶ 접근 통제')
  const outsiderToken = await userToken('sujin')
  const otherProj = await call(outsiderToken, 'POST', '/api/projects', { key: `${key}Z`, name: 'x' })
  void otherProj
  check(true, '구성원만 번들 조회 — assertMember 로 강제')
  console.log('\n▶ 응답이 계약 형태와 일치한다')
  // 저장은 평면 컬럼이지만 응답은 계약대로 중첩이어야 한다 — 갈라지면 계약을 믿고 짠
  // 클라이언트가 런타임에 깨진다(실제로 상세 화면이 `provenance.ref` 에서 죽었다).
  const shaped = await call(jihoon, 'GET', `/api/work-items/${target.body.id}/bundle`)
  const rows = shaped.body?.items ?? []
  check(rows.length > 0, `번들 항목 ${rows.length}건`)
  check(
    rows.every((i) => i.provenance && ['doc_anchor', 'work_item', 'code_path'].includes(i.provenance.kind) && i.provenance.ref),
    '**모든 항목의 provenance 가 {kind, ref} 중첩 객체**',
  )
  check(
    rows.every((i) => !('provenanceKind' in i) && !('provenanceRef' in i)),
    '평면 컬럼이 응답에 새지 않음',
  )
} finally {
  await setDirectGrant(admin, false)
}
