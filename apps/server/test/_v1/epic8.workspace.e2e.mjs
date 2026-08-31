/**
 * Epic 8 E2E — 비개발자 워크스페이스 (FR-18·19, AD-13, NFR-4).
 *
 * 지키는 불변식:
 *  ① **세션은 개인 스코프다** — 타인 세션은 목록에도 상세에도 나오지 않는다.
 *  ② **AI 가 죽어도 대화는 남는다** — 사용자 메시지는 LLM 호출 전에 확정된다.
 *  ③ **승인 전에는 코드가 실행되지 않는다** — 계획 생성 API 로는 실행에 도달할 수 없다.
 *  ④ **샌드박스는 네트워크가 없다** — 소켓 접근은 실패한다.
 *  ⑤ **실패한 실행의 산출물은 남지 않는다** — 부분 결과가 워크 아이템으로 새지 않는다.
 */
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

const waitState = async (token, sessionId, execId, want, timeoutMs = 60000) => {
  const started = Date.now()
  let last = null
  while (Date.now() - started < timeoutMs) {
    const rows = (await call(token, 'GET', `/api/chat-sessions/${sessionId}/code-executions`)).body ?? []
    last = rows.find((e) => e.id === execId)
    if (last && want.includes(last.state)) return last
    await sleep(700)
  }
  return last
}

const admin = await adminToken()
await setDirectGrant(admin, true)

try {
  const jihoon = await userToken('jihoon')
  const sujin = await userToken('sujin')
  const sujinMe = await call(sujin, 'GET', '/api/me')
  const key = `WSP${Math.random().toString(36).slice(2, 7).toUpperCase().padEnd(5, '0')}`
  const proj = await call(jihoon, 'POST', '/api/projects', { key, name: '워크스페이스 검증' })
  const projectId = proj.body.id
  await call(jihoon, 'POST', `/api/projects/${projectId}/members`, {
    userId: sujinMe.body.id, username: sujinMe.body.username, name: sujinMe.body.name,
  })

  console.log('\n▶ 세션 (FR-18)')
  const session = await call(jihoon, 'POST', '/api/chat-sessions', { projectId, title: '분기 지표 정리' })
  check(session.status === 201, `세션 생성 (${session.status})`)
  const sessionId = session.body.id

  const mine = await call(jihoon, 'GET', `/api/chat-sessions?projectId=${projectId}`)
  check(mine.body.length === 1, '내 세션 목록에 보임')
  check(mine.body[0].ownerId === (await call(jihoon, 'GET', '/api/me')).body.id, '소유자가 나로 기록')
  const theirs = await call(sujin, 'GET', `/api/chat-sessions?projectId=${projectId}`)
  check(
    theirs.body.length === 0,
    '**같은 프로젝트 구성원에게도 내 세션은 안 보임** — 워크스페이스는 개인 스코프',
  )
  const peek = await call(sujin, 'GET', `/api/chat-sessions/${sessionId}`)
  check(peek.status === 403, '타인 세션 상세 접근 거부 (403)')

  console.log('\n▶ 대화')
  const sent = await call(jihoon, 'POST', `/api/chat-sessions/${sessionId}/messages`, {
    content: '분기 지표를 어떻게 정리하면 좋을까요?',
  })
  check(sent.status === 201, '메시지 전송')
  check(sent.body.assistant.degraded === false, '정상 응답 — 저하 표시 없음')

  console.log('\n▶ AI 불안정 시 대화 보존 (NFR-4)')
  // 별도 세션에서 검증한다 — 개발 스텁은 대화의 user 메시지를 전부 이어 붙여 시나리오
  // 지시를 읽으므로, 같은 세션에서 이어가면 이후 턴까지 계속 실패한다.
  const failSession = await call(jihoon, 'POST', '/api/chat-sessions', { projectId, title: '저하 검증' })
  const degraded = await call(jihoon, 'POST', `/api/chat-sessions/${failSession.body.id}/messages`, {
    content: '이 요청은 실패해야 합니다 [[FAIL:500]]',
  })
  check(degraded.status === 201, `LLM 장애에도 **200번대 응답** (${degraded.status})`)
  check(degraded.body.assistant.degraded === true, 'assistant 메시지에 저하 표시가 남음')
  const after = await call(jihoon, 'GET', `/api/chat-sessions/${failSession.body.id}`)
  check(
    after.body.messages.some((m) => m.role === 'user' && m.content.includes('실패해야 합니다')),
    '**사용자 메시지는 보존됨** — 장애로 사용자가 쓴 글이 사라지지 않는다',
  )

  console.log('\n▶ 팀 문서 첨부 (FR-18 권한 범위)')
  const draftDoc = await call(jihoon, 'POST', '/api/docs', {
    projectId, kind: 'doc', visibility: 'team', title: '지표 정의.md', content: '# 지표\n\nMAU 는 월간 활성 사용자입니다.',
  })
  const attachDraft = await call(jihoon, 'POST', `/api/chat-sessions/${sessionId}/docs`, {
    docId: draftDoc.body.id,
  })
  check(attachDraft.status === 403, '**미승인 초안은 첨부 불가** (403) — 첨부 범위 = 배포 범위')

  const promo = await call(jihoon, 'POST', `/api/docs/${draftDoc.body.id}/promotion-requests`, {})
  await call(sujin, 'POST', `/api/approvals/${promo.body.id}`, { decision: 'approve' })
  const attached = await call(jihoon, 'POST', `/api/chat-sessions/${sessionId}/docs`, {
    docId: draftDoc.body.id,
  })
  check(attached.status === 201, '승인된 팀 문서는 첨부 가능')
  check(attached.body.revision === 1, '**첨부 시점의 승인 리비전이 고정됨** (r1)')

  const withDoc = await call(jihoon, 'POST', `/api/chat-sessions/${sessionId}/messages`, {
    content: 'MAU 정의가 뭔가요?',
  })
  check(
    (withDoc.body.assistant.provenance ?? []).length > 0,
    '첨부 문서를 쓴 답에 근거가 붙음 (AD-14)',
  )

  console.log('\n▶ 코드 실행 계획 — 실행 아님 (FR-19 · AD-13)')
  const policy = await call(jihoon, 'GET', '/api/code-executions/policy')
  check(policy.body.networkBlocked === true && policy.body.workdirIsolated === true, '샌드박스 정책 노출')
  check(policy.body.cpuSeconds > 0 && policy.body.wallSeconds > 0, `자원 상한 명시 (CPU ${policy.body.cpuSeconds}s · 벽시계 ${policy.body.wallSeconds}s)`)

  const planned = await call(jihoon, 'POST', `/api/chat-sessions/${sessionId}/code-executions`, {
    request: '간단한 표를 만들어 CSV 로 저장해 주세요',
  })
  check(planned.status === 201, '계획 생성')
  check(planned.body.state === 'planned', '**상태는 planned** — 계획 생성 API 는 실행하지 않는다')
  check(!!planned.body.approvalRequestId, '승인 요청이 계획과 함께 열림')
  check(planned.body.stdout === '' && planned.body.exitCode === null, '실행 흔적 없음')

  const gate = await call(jihoon, 'GET', `/api/approvals?projectId=${projectId}`)
  const gateReq = (gate.body ?? []).find((a) => a.id === planned.body.approvalRequestId)
  check(!!gateReq, '승인 대기열에 노출')
  check(
    gateReq?.immune === true,
    '**코드 실행이 우회 불가 액션** — 어떤 정책으로도 자동 허용되지 않는다 (AD-13)',
  )

  console.log('\n▶ 본인 승인 (UJ-3)')
  // 코드 실행은 대상이 본인의 격리 샌드박스이므로 본인이 승인한다 — 타인 승인을 요구하면
  // "기획자가 개발자 도움 없이 완주"가 성립하지 않는다. 우회 불가 성질은 그대로다.
  const selfPlan = await call(jihoon, 'POST', `/api/chat-sessions/${sessionId}/code-executions`, {
    request: '본인 승인 확인',
  })
  await call(jihoon, 'POST', `/api/code-executions/${selfPlan.body.id}/code`, { code: "print('self-ok')" })
  const selfApprove = await call(jihoon, 'POST', `/api/approvals/${selfPlan.body.approvalRequestId}`, {
    decision: 'approve',
  })
  check(selfApprove.status === 201, `**요청자 본인이 코드 실행을 승인할 수 있음** (${selfApprove.status})`)
  const selfDone = await waitState(jihoon, sessionId, selfPlan.body.id, ['succeeded', 'failed'])
  check(selfDone?.stdout?.includes('self-ok'), '본인 승인 후 실제로 실행됨')

  // 팀에 영향이 가는 확정은 여전히 본인이 처리할 수 없다.
  const selfDoc = await call(jihoon, 'POST', '/api/docs', {
    projectId, kind: 'doc', visibility: 'team', title: '본인 승인 금지 확인.md', content: '# 확인',
  })
  const selfPromo = await call(jihoon, 'POST', `/api/docs/${selfDoc.body.id}/promotion-requests`, {})
  const selfPromoResolve = await call(jihoon, 'POST', `/api/approvals/${selfPromo.body.id}`, {
    decision: 'approve',
  })
  check(
    selfPromoResolve.status === 403,
    '**문서 승격은 여전히 본인 승인 불가** (403) — 예외는 code.execute 하나뿐이다',
  )

  console.log('\n▶ 코드 수정 → 승인 → 실행')
  const amended = await call(jihoon, 'POST', `/api/code-executions/${planned.body.id}/code`, {
    code: [
      'import pandas as pd',
      "df = pd.DataFrame({'월': ['1월', '2월'], 'MAU': [1200, 1450]})",
      "df.to_csv('mau.csv', index=False)",
      "print('행 수:', len(df))",
    ].join('\n'),
  })
  check(amended.status === 201, '승인 전 코드 수정 가능')

  const approved = await call(sujin, 'POST', `/api/approvals/${planned.body.approvalRequestId}`, {
    decision: 'approve',
  })
  check(approved.status === 201, '승인 처리')

  const done = await waitState(jihoon, sessionId, planned.body.id, ['succeeded', 'failed'])
  check(done?.state === 'succeeded', `승인 후 샌드박스 실행 완료 (${done?.state})`)
  check(done?.stdout?.includes('행 수: 2'), '표준 출력 회수')
  check((done?.artifacts ?? []).some((a) => a.name === 'mau.csv' && a.kind === 'table'), '**CSV 산출물 수집** — 표로 분류')
  check((done?.artifacts ?? []).find((a) => a.name === 'mau.csv')?.preview?.includes('MAU'), '미리보기에 내용 포함')

  const reAmend = await call(jihoon, 'POST', `/api/code-executions/${planned.body.id}/code`, { code: 'print(1)' })
  check(reAmend.status === 403, '**실행 후 코드 수정 불가** (403) — 승인한 것과 실행된 것이 같아야 한다')

  console.log('\n▶ 샌드박스 네트워크 차단 (AD-13 · AD-15)')
  const netPlan = await call(jihoon, 'POST', `/api/chat-sessions/${sessionId}/code-executions`, {
    request: '외부 통신 시도',
  })
  await call(jihoon, 'POST', `/api/code-executions/${netPlan.body.id}/code`, {
    code: [
      'import socket',
      'try:',
      "    socket.create_connection(('example.com', 80), timeout=3)",
      "    print('연결 성공')",
      'except Exception as e:',
      "    print('차단됨:', type(e).__name__)",
    ].join('\n'),
  })
  await call(sujin, 'POST', `/api/approvals/${netPlan.body.approvalRequestId}`, { decision: 'approve' })
  const netDone = await waitState(jihoon, sessionId, netPlan.body.id, ['succeeded', 'failed'])
  check(!netDone?.stdout?.includes('연결 성공'), '**외부 연결이 성립하지 않음**')
  check(netDone?.stdout?.includes('차단됨'), `소켓 접근이 거부됨 (${netDone?.stdout?.trim()})`)

  console.log('\n▶ 실패한 실행의 산출물은 남지 않는다 (AD-13)')
  const failPlan = await call(jihoon, 'POST', `/api/chat-sessions/${sessionId}/code-executions`, {
    request: '실패하는 코드',
  })
  await call(jihoon, 'POST', `/api/code-executions/${failPlan.body.id}/code`, {
    code: ["open('부분산출물.csv','w').write('a,b\\n1,2\\n')", 'raise SystemExit(3)'].join('\n'),
  })
  await call(sujin, 'POST', `/api/approvals/${failPlan.body.approvalRequestId}`, { decision: 'approve' })
  const failDone = await waitState(jihoon, sessionId, failPlan.body.id, ['succeeded', 'failed'])
  check(failDone?.state === 'failed', `비정상 종료가 failed 로 기록 (exit ${failDone?.exitCode})`)
  check(
    (failDone?.artifacts ?? []).length === 0,
    '**실패 실행의 부분 산출물은 버려짐** — "취소는 파괴적이지 않다"의 성립 조건',
  )

  console.log('\n▶ 반려한 계획은 실행되지 않는다')
  const rejected = await call(jihoon, 'POST', `/api/chat-sessions/${sessionId}/code-executions`, {
    request: '반려될 요청',
  })
  const rej = await call(sujin, 'POST', `/api/approvals/${rejected.body.approvalRequestId}`, {
    decision: 'reject', reason: '불필요한 실행입니다',
  })
  check(rej.status === 201, '반려 처리')
  await sleep(1500)
  const stillPlanned = await waitState(jihoon, sessionId, rejected.body.id, ['planned'], 5000)
  check(stillPlanned?.state === 'planned', '반려된 계획은 실행되지 않음')
  check(stillPlanned?.startedAt === null, '실행 시작 시각이 없음 — 샌드박스가 돌지 않았다')

  console.log('\n▶ 감사 (AD-7)')
  const audit = await call(jihoon, 'GET', `/api/audit?projectId=${projectId}&limit=200`)
  const execRow = (audit.body?.items ?? []).find((a) => a.action?.startsWith('샌드박스 코드 실행'))
  check(!!execRow, '코드 실행이 감사에 기록됨')
  check(execRow?.evidence?.policy?.networkBlocked === true, '실행 당시 적용된 샌드박스 정책이 기록됨')
  check(!!execRow?.evidence?.approverId, '누가 승인했는지 기록 — 귀속(요청자)과 승인자를 구분')
} finally {
  await setDirectGrant(admin, false)
}
