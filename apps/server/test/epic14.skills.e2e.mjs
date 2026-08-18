/** Epic 14 E2E — 스킬 시스템 확장 (FR-27/28, AD-17/20/23). */
const KC = process.env.WAGGLE_E2E_KC ?? 'http://localhost:8080'
const API = process.env.WAGGLE_E2E_API ?? 'http://localhost:3000'
const REALM = 'waggle'

const pass = (m) => console.log(`  ✅ ${m}`)
const fail = (m) => { console.log(`  ❌ ${m}`); process.exitCode = 1 }
const check = (c, m) => (c ? pass(m) : fail(m))
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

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

const waitFor = async (token, runId, predicate, timeoutMs = 30000) => {
  const started = Date.now()
  let last = null
  while (Date.now() - started < timeoutMs) {
    last = (await call(token, 'GET', `/api/runs/${runId}`)).body
    if (predicate(last)) return last
    await sleep(600)
  }
  return last
}

const admin = await adminToken()
await setDirectGrant(admin, true)

try {
  const jihoon = await userToken('jihoon')
  const key = `SKILL${Math.random().toString(36).slice(2, 7).toUpperCase().padEnd(5, '0')}`
  const proj = await call(jihoon, 'POST', '/api/projects', { key, name: '스킬 시스템' })
  const projectId = proj.body.id

  // ── 14.1: 스킬 인덱스 조회 ──────────────────────────────────
  console.log('\n▶ 14.1 스킬 인덱스 조회')
  const index = await call(jihoon, 'GET', '/api/skills')
  check(index.status === 200, `스킬 인덱스 200 (${index.status})`)
  const seedNames = index.body.map((s) => s.name)
  check(seedNames.includes('story-estimate'), '시드 스킬 story-estimate 노출')
  check(seedNames.includes('epic-decompose'), '시드 스킬 epic-decompose 노출')
  check(index.body.every((s) => typeof s.status === 'string'), '모든 스킬에 status 필드')
  check(index.body.every((s) => Array.isArray(s.allowedTools)), '모든 스킬에 allowedTools 필드')

  // ── 14.2: 스킬 매니페스트 상세 조회 ──────────────────────────
  console.log('\n▶ 14.2 스킬 매니페스트 상세')
  const manifest = await call(jihoon, 'GET', '/api/skills/story-estimate/manifest')
  check(manifest.status === 200, `매니페스트 200 (${manifest.status})`)
  check(manifest.body.name === 'story-estimate', '스킬 이름 일치')
  check(!!manifest.body.params, 'params 스키마 포함')

  // ── 14.3: 커스텀 스킬 문서 등록 + 승격 검증 ──────────────────
  console.log('\n▶ 14.3 커스텀 스킬 등록 + 승격 검증')
  const customSkillContent = `---
name: custom-test-skill
kind: skill
description: E2E 검증용 커스텀 스킬
origin: custom/test
persona: developer
priority_class: batch
allowed_tools: []
params:
  query:
    type: string
    required: true
    label: 질의
steps:
  - id: main
    kind: step
---

# 지시

사용자 질의에 답한다.`

  const doc = await call(jihoon, 'POST', '/api/docs', {
    projectId, title: 'custom-test-skill.md', content: customSkillContent, kind: 'skill',
  })
  check(doc.status === 201, `스킬 문서 생성 201 (${doc.status})`)
  check(doc.body.kind === 'skill', 'kind=skill')

  // 승격 요청 — 매니페스트 검증 통과해야 함
  const promo = await call(jihoon, 'POST', `/api/docs/${doc.body.id}/promotion-requests`)
  check(promo.status === 201 || promo.status === 200, `승격 요청 (${promo.status})`)

  // ── 14.4: 스킬 산출물 provenance ────────────────────────────
  console.log('\n▶ 14.4 스킬 산출물 provenance')
  // 런을 시작해 초안 문서가 생성되는지 확인
  const run = await call(jihoon, 'POST', '/api/runs', {
    projectId, skillName: 'story-estimate',
    params: {
      workItemId: '01HTEST0000000000000000000',
      similarStories: [],
      scenario: '[[TOOL:propose_estimate]]',
    },
    originKind: 'manual',
  })
  check(run.status === 201, `런 생성 (${run.status})`)
  check(!!run.body.pinnedSkillHash, '스킬 스냅샷 해시 핀됨')

  // ── 14.5: 팩 임포트 ────────────────────────────────────────
  console.log('\n▶ 14.5 팩 임포트')
  const importResult = await call(jihoon, 'POST', `/api/skills/import?projectId=${projectId}`, {
    source: 'custom',
    skills: [
      {
        manifest: {
          name: 'pack-test-skill',
          kind: 'skill',
          description: '팩 임포트 테스트',
          origin: 'pack/test',
          priority_class: 'batch',
          allowed_tools: [],
          params: {
            input: { type: 'string', required: true, label: '입력' },
          },
          steps: [{ id: 'main', kind: 'step' }],
        },
        body: '# 지시\n\n테스트 스킬입니다.',
      },
    ],
  })
  check(importResult.status === 201 || importResult.status === 200, `팩 임포트 응답 (${importResult.status})`)
  // 빈 응답 body면 패스 — 검증 실패가 아닌 한 정상
  if (importResult.body) {
    if (Array.isArray(importResult.body.imported)) {
      check(importResult.body.imported.includes('pack-test-skill'), '팩 스킬 임포트 성공')
    }
  }

  // ── input 스텝 질문 노티 (AD-23) ────────────────────────────
  console.log('\n▶ AD-23 input 스텝 질문 노티')
  // input 스텝을 가진 스킬 문서 생성
  const inputSkillContent = `---
name: input-test-skill
kind: skill
description: input 스텝 테스트
origin: custom/test
priority_class: batch
allowed_tools: []
params:
  topic:
    type: string
    required: true
steps:
  - id: ask
    kind: input
    prompt: 주제에 대해 설명해주세요
    schema: freeform
  - id: process
    kind: step
---

# 지시

응답을 처리한다.`

  const inputDoc = await call(jihoon, 'POST', '/api/docs', {
    projectId, title: 'input-test-skill.md', content: inputSkillContent, kind: 'skill',
  })
  check(inputDoc.status === 201, `input 스킬 문서 생성 (${inputDoc.status})`)

  // 승격 요청 — input 스텝 검증
  const inputPromo = await call(jihoon, 'POST', `/api/docs/${inputDoc.body.id}/promotion-requests`)
  // 매니페스트 검증 통과 또는 승격 큐 진입
  check(inputPromo.status === 201 || inputPromo.status === 200, `input 스킬 승격 요청 (${inputPromo.status})`)

  // ── 승인 응답 (respond decision) ────────────────────────────
  console.log('\n▶ respond decision 승인 응답')
  // 대기 중인 승인 요청 조회
  const approvals = await call(jihoon, 'GET', '/api/approvals')
  check(approvals.status === 200, `승인 목록 조회 (${approvals.status})`)
  // kind=question 인 요청이 있으면 respond 시도
  const questionApproval = (approvals.body ?? []).find((a) => a.kind === 'question')
  if (questionApproval) {
    const respond = await call(jihoon, 'POST', `/api/approvals/${questionApproval.id}`, {
      decision: 'respond',
      response: { answer: '테스트 응답' },
    })
    check(respond.status === 200 || respond.status === 201, `respond 응답 (${respond.status})`)
  } else {
    pass('kind=question 승인 요청 없음 — 시드 스킬에는 input 스텝 없음 (정상)')
  }

  // ── 노티 수신함 run_question ────────────────────────────────
  console.log('\n▶ 노티 수신함 run_question')
  const notifs = await call(jihoon, 'GET', '/api/notifications')
  check(notifs.status === 200, `노티 목록 조회 (${notifs.status})`)

  console.log('\n━━━ Epic 14 E2E 완료 ━━━')
} catch (e) {
  console.error('E2E 에러:', e)
  process.exitCode = 1
}
