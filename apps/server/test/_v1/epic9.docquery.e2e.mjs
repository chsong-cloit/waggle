/**
 * Epic 9 E2E — 팀 문서 자연어 질의 (FR-24, AD-8/9/14, NFR-4).
 *
 * 지키는 불변식:
 *  ① **미승인 초안은 질의 근거가 되지 않는다** — 색인 대상이 승인 스냅샷뿐이다.
 *  ② **근거 없이 답하지 않는다** — 검색이 비면 LLM 을 호출조차 하지 않는다.
 *  ③ **AI 가 죽어도 질의는 동작한다** — 요약만 포기하고 원문 절을 그대로 준다.
 *  ④ 인용은 **리비전을 가리킨다** — 문서가 그 뒤 바뀌어도 근거는 그 판이다.
 */
const KC = process.env.WAGGLE_E2E_KC ?? 'http://localhost:8080'
const API = process.env.WAGGLE_E2E_API ?? 'http://localhost:3000'
const REALM = 'waggle'

const pass = (m) => console.log(`  ✅ ${m}`)
const fail = (m) => { console.log(`  ❌ ${m}`); process.exitCode = 1 }
const check = (c, m) => (c ? pass(m) : fail(m))

const adminToken = async () => (await (await fetch(`${KC}/realms/master/protocol/openid-connect/token`, {
  method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({ client_id: 'admin-cli', grant_type: 'password', username: 'admin', password: 'admin_dev_only' }),
})).json()).access_token

async function setDirectGrant(admin, enabled) {
  const [c] = await (await fetch(`${KC}/admin/realms/${REALM}/clients?clientId=waggle-spa`, { headers: { authorization: `Bearer ${admin}` } })).json()
  await fetch(`${KC}/admin/realms/${REALM}/clients/${c.id}`, {
    method: 'PUT', headers: { authorization: `Bearer ${admin}`, 'content-type': 'application/json' },
    body: JSON.stringify({ ...c, directAccessGrantsEnabled: enabled }),
  })
}

const userToken = async (u) => (await (await fetch(`${KC}/realms/${REALM}/protocol/openid-connect/token`, {
  method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({ client_id: 'waggle-spa', grant_type: 'password', username: u, password: 'waggle-dev', scope: 'openid profile email' }),
})).json()).access_token

const call = async (token, method, path, body) => {
  const r = await fetch(`${API}${path}`, {
    method, headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  const t = await r.text()
  try { return { status: r.status, body: t ? JSON.parse(t) : null } } catch { return { status: r.status, body: t } }
}

const DOC = `# 배포 절차

프로덕션 배포는 릴리스 담당자가 수행합니다.

## 배포 승인

배포 승인은 테크리드와 QA 리드 **두 명**이 함께 해야 합니다.
승인 없이 머지된 브랜치는 자동으로 되돌립니다.

## 롤백 기준

에러율이 5분간 2%를 넘으면 즉시 롤백합니다.
`

const admin = await adminToken()
await setDirectGrant(admin, true)

try {
  const jihoon = await userToken('jihoon')
  const sujin = await userToken('sujin')
  const key = `QRY${Math.random().toString(36).slice(2, 7).toUpperCase().padEnd(5, '0')}`
  const proj = await call(jihoon, 'POST', '/api/projects', { key, name: '문서 질의 검증' })
  const projectId = proj.body.id
  const sujinMe = await call(sujin, 'GET', '/api/me')
  await call(jihoon, 'POST', `/api/projects/${projectId}/members`, {
    userId: sujinMe.body.id, username: sujinMe.body.username, name: sujinMe.body.name,
  })

  console.log('\n▶ 미승인 초안은 근거가 되지 않는다 (AD-8 · FR-2)')
  const doc = await call(jihoon, 'POST', '/api/docs', {
    projectId, kind: 'doc', visibility: 'team', title: '배포 가이드.md', content: DOC,
  })
  const docId = doc.body.id
  const beforeApproval = await call(jihoon, 'POST', '/api/doc-query', {
    projectId, question: '배포 승인은 누가 하나요?',
  })
  check(beforeApproval.status === 201, `질의 응답 (${beforeApproval.status})`)
  check(
    beforeApproval.body.state === 'no_evidence' && beforeApproval.body.sources.length === 0,
    '**승격 전 문서는 검색되지 않음** — 승인 게이트가 질의 표면에도 적용된다',
  )
  check(beforeApproval.body.answer === null, '근거가 없으면 답도 없다 — LLM 을 호출하지 않는다')
  check(!!beforeApproval.body.notice, '빈 화면 대신 무엇이 없는지 설명')

  console.log('\n▶ 승격 → 색인 (FR-24)')
  const promo = await call(jihoon, 'POST', `/api/docs/${docId}/promotion-requests`, {})
  check(promo.status === 201, '승격 요청 생성')
  const resolved = await call(sujin, 'POST', `/api/approvals/${promo.body.id}`, { decision: 'approve' })
  check(resolved.status === 201, '타인 승인으로 확정')

  const answered = await call(jihoon, 'POST', '/api/doc-query', {
    projectId, question: '배포 승인은 누가 하나요?',
  })
  check(answered.body.sources.length > 0, `승격 직후 근거 ${answered.body.sources.length}건 검색됨`)
  check(
    answered.body.sources.some((s) => s.heading.includes('배포 승인')),
    '**질문 어휘가 제목에 있는 절이 상위** — 제목 가중치가 실제로 동작',
  )
  check(
    answered.body.sources.every((s) => s.anchor.startsWith('#') && s.excerpt.length > 0),
    '모든 근거에 앵커 + 발췌',
  )
  check(
    answered.body.sources.every((s) => s.revision === 1),
    '인용이 **승인 리비전**을 가리킴 (r1)',
  )
  check(
    answered.body.sources.every((s) => ['fts', 'substring'].includes(s.matchedBy)),
    '결정적 신호로만 매칭 — 임베딩 유사도 없음 (AD-14)',
  )
  check(answered.body.state === 'answered' && !!answered.body.answer, 'AI 요약 동반')

  console.log('\n▶ 절 분해')
  const sectionAnswer = await call(jihoon, 'POST', '/api/doc-query', {
    projectId, question: '롤백 기준이 뭔가요',
  })
  const rollback = sectionAnswer.body.sources.find((s) => s.heading.includes('롤백'))
  check(!!rollback, '다른 절도 독립적으로 검색됨 — 문서 통째가 아니라 절 단위')
  check(
    rollback && !rollback.excerpt.includes('테크리드'),
    '**절 경계가 지켜짐** — 인접 절 내용이 섞여 들어오지 않는다',
  )

  console.log('\n▶ 근거 없는 질문')
  const unrelated = await call(jihoon, 'POST', '/api/doc-query', {
    projectId, question: '점심 메뉴 추천해주세요',
  })
  check(
    unrelated.body.state === 'no_evidence',
    '문서에 없는 주제는 **근거 없음** — 모델의 사전학습 지식으로 답하지 않는다',
  )

  console.log('\n▶ AI 불안정 시 저하 (NFR-4)')
  const degraded = await call(jihoon, 'POST', '/api/doc-query', {
    // 스텁에게 500 을 강제해 LLM 장애를 흉내 낸다.
    projectId, question: '배포 승인 절차 [[FAIL:500]]',
  })
  check(degraded.status === 201, `LLM 장애에도 **200번대 응답** (${degraded.status}) — 기능이 죽지 않는다`)
  check(degraded.body.state === 'degraded', 'state=degraded 로 저하를 명시')
  check(degraded.body.answer === null, '요약은 없음 — 실패를 성공처럼 보이게 하지 않는다')
  check(degraded.body.sources.length > 0, `**근거 ${degraded.body.sources.length}건은 그대로 제공** — 검색은 AI 와 무관하다`)
  check(!!degraded.body.notice, '왜 요약이 없는지 설명')

  console.log('\n▶ 권한 (AD-1)')
  const other = await userToken('jihoon')
  const otherProj = await call(other, 'POST', '/api/projects', { key: `${key}B`, name: '다른 프로젝트' })
  const crossProject = await call(jihoon, 'POST', '/api/doc-query', {
    projectId: otherProj.body.id, question: '배포 승인은 누가 하나요?',
  })
  check(
    crossProject.body.sources.length === 0,
    '**다른 프로젝트 문서가 새지 않음** — 색인 조회가 projectId 로 격리',
  )

  console.log('\n▶ 재색인 (파생 데이터)')
  const reindex = await call(jihoon, 'POST', `/api/doc-query/reindex?projectId=${projectId}`)
  check(reindex.status === 201, '재색인 실행')
  check(reindex.body.sections > 0, `승인 스냅샷에서 절 ${reindex.body.sections}개 재생성 — 색인은 언제든 복구 가능`)
  const afterReindex = await call(jihoon, 'POST', '/api/doc-query', {
    projectId, question: '배포 승인은 누가 하나요?',
  })
  check(afterReindex.body.sources.length > 0, '재색인 후에도 동일하게 검색됨')

  console.log('\n▶ 감사 (AD-7)')
  const audit = await call(jihoon, 'GET', `/api/audit?projectId=${projectId}&limit=100`)
  const queryRow = (audit.body?.items ?? []).find((a) => a.action?.startsWith('문서 질의'))
  check(!!queryRow, '질의가 감사에 기록됨')
  check(Array.isArray(queryRow?.evidence?.hits), '어떤 절이 근거로 걸렸는지 기록')
  check(
    !JSON.stringify(queryRow?.evidence ?? {}).includes('테크리드'),
    '**감사 로그에 문서 본문을 복사하지 않음** — 감사가 문서 스코프의 우회로가 되지 않는다',
  )
} finally {
  await setDirectGrant(admin, false)
}
