/**
 * 워크 그래프 재편 E2E — 이슈 타입 3레벨, 프로젝트별 워크플로 상태, 에픽 스코프, 개인 대화.
 *
 * 이 스위트가 지키는 것은 "상태와 타입이 **데이터**"라는 계약이다. 이전 판은 4상태·3타입이
 * 코드에 박혀 있었고, 그래서 팀이 열을 늘릴 수도 버그를 백로그에 넣을 수도 없었다.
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

const admin = await adminToken()
await setDirectGrant(admin, true)

try {
  const t = await userToken('sujin')
  const key = `WG${Math.floor(Math.random() * 90000 + 10000)}`
  const project = await call(t, 'POST', '/api/projects', { key, name: '워크 그래프 재편' })
  const pid = project.body.id

  /* ── 워크플로 상태 (FR-30) ─────────────────────────────── */
  console.log('\n▶ 워크플로 상태는 프로젝트가 소유한다 (FR-30)')
  const wf0 = await call(t, 'GET', `/api/projects/${pid}/workflow`)
  check(wf0.status === 200, `워크플로 조회 (${wf0.status})`)
  check(wf0.body.states.length === 4, `새 프로젝트에 기본 상태 ${wf0.body.states?.length}종이 시드됨`)
  check(
    wf0.body.states.some((s) => s.category === 'done') && wf0.body.states.some((s) => s.category === 'todo'),
    '기본 상태에 todo·done 범주가 모두 있다',
  )

  const withQa = [
    ...wf0.body.states.slice(0, 3),
    { id: 'qa', name: 'QA 검증', category: 'in_progress', order: 3 },
    { ...wf0.body.states[3], order: 4 },
  ]
  const added = await call(t, 'PUT', `/api/projects/${pid}/workflow`, { states: withQa })
  check(added.status === 200, `상태 추가 (${added.status})`)
  check(added.body.states.length === 5, '**영역을 추가할 수 있다** — 이전 판에서 구조적으로 불가능했던 것')
  check(
    added.body.states.map((s) => s.id).join(',') === 'backlog,in_progress,review,qa,done',
    '순서가 저장된 대로 유지된다',
  )

  const noDone = await call(t, 'PUT', `/api/projects/${pid}/workflow`, {
    states: [{ id: 'only', name: '하나', category: 'todo', order: 0 }],
  })
  check(noDone.status === 400, `완료 범주 없는 집합은 거부 (${noDone.status})`)

  /* ── 이슈 타입 3레벨 (FR-31) ───────────────────────────── */
  console.log('\n▶ 이슈 타입은 5종, 레벨은 3단')
  const epic = await call(t, 'POST', '/api/work-items', { projectId: pid, kind: 'epic', title: '결제 개편' })
  check(epic.status === 201, `에픽 생성 (${epic.status})`)
  check(epic.body.status === 'backlog', '새 이슈는 첫 todo 상태로 들어간다')

  const story = await call(t, 'POST', '/api/work-items', { projectId: pid, kind: 'story', title: '카드 등록', parentId: epic.body.id })
  const task = await call(t, 'POST', '/api/work-items', { projectId: pid, kind: 'task', title: '스키마 마이그레이션' })
  const bug = await call(t, 'POST', '/api/work-items', { projectId: pid, kind: 'bug', title: '결제 실패 시 500' })
  check(story.status === 201 && task.status === 201 && bug.status === 201, '스토리·태스크·버그를 만든다')
  check(task.body.parentId === null && bug.body.parentId === null, '**태스크·버그는 부모 없이 백로그에 선다** — 표준 레벨')
  check(story.body.epicId === epic.body.id, '표준 이슈에 소속 에픽이 기록된다')

  const sub = await call(t, 'POST', '/api/work-items', { projectId: pid, kind: 'subtask', title: '검증 로직', parentId: story.body.id })
  check(sub.status === 201, `하위 태스크 생성 (${sub.status})`)
  check(sub.body.epicId === epic.body.id, '하위 태스크가 부모의 에픽을 물려받는다')

  const subOfBug = await call(t, 'POST', '/api/work-items', { projectId: pid, kind: 'subtask', title: '재현', parentId: bug.body.id })
  check(subOfBug.status === 201, '하위 태스크는 버그 아래에도 붙는다')

  console.log('\n▶ 계층 위반은 거부된다')
  const orphanSub = await call(t, 'POST', '/api/work-items', { projectId: pid, kind: 'subtask', title: '떠도는 하위' })
  check(orphanSub.status === 400, `부모 없는 하위 태스크 거부 (${orphanSub.status})`)
  const subUnderEpic = await call(t, 'POST', '/api/work-items', { projectId: pid, kind: 'subtask', title: '한 단 건너뜀', parentId: epic.body.id })
  check(subUnderEpic.status === 400, `에픽 → 하위 태스크(한 단 건너뜀) 거부 (${subUnderEpic.status})`)
  const storyUnderStory = await call(t, 'POST', '/api/work-items', { projectId: pid, kind: 'story', title: '같은 레벨', parentId: story.body.id })
  check(storyUnderStory.status === 400, `같은 레벨 중첩 거부 (${storyUnderStory.status})`)

  /* ── 상태 전이 (FR-30) ─────────────────────────────────── */
  console.log('\n▶ 새로 만든 상태로 이동할 수 있다')
  const toQa = await call(t, 'POST', `/api/work-items/${story.body.id}`, { status: 'qa' })
  check(toQa.status === 201 || toQa.status === 200, `추가한 상태로 전이 (${toQa.status})`)
  const bogus = await call(t, 'POST', `/api/work-items/${story.body.id}`, { status: 'nowhere' })
  check(bogus.status === 400, `정의되지 않은 상태로는 못 간다 (${bogus.status})`)

  const removeQa = await call(t, 'PUT', `/api/projects/${pid}/workflow`, {
    states: wf0.body.states,
  })
  check(removeQa.status === 400, `**이슈가 남은 상태는 지울 수 없다** (${removeQa.status})`)

  /* ── 에픽 스코프 ───────────────────────────────────────── */
  console.log('\n▶ 에픽 스코프')
  const scoped = await call(t, 'GET', `/api/board?projectId=${pid}&epicId=${epic.body.id}`)
  const scopedIds = (scoped.body ?? []).map((i) => i.id)
  check(scopedIds.includes(story.body.id), '에픽 스코프 조회에 소속 스토리가 들어온다')
  check(scopedIds.includes(sub.body.id), '하위 태스크도 같은 에픽으로 걸린다')
  check(!scopedIds.includes(task.body.id), '에픽에 없는 태스크는 빠진다')

  const epicDoc = await call(t, 'POST', '/api/docs', {
    projectId: pid, epicId: epic.body.id, title: '결제 개편 설계', content: '# 설계\n\n카드 등록 흐름.',
  })
  check(epicDoc.status === 201, `에픽에 묶인 문서 생성 (${epicDoc.status})`)
  const epicDocs = await call(t, 'GET', `/api/docs?projectId=${pid}&epicId=${epic.body.id}`)
  check((epicDocs.body ?? []).some((d) => d.id === epicDoc.body.id), '에픽 스코프로 문서를 좁혀 볼 수 있다')

  const badScope = await call(t, 'POST', '/api/docs', {
    projectId: pid, epicId: story.body.id, title: '잘못된 스코프', content: 'x',
  })
  check(badScope.status === 400, `에픽이 아닌 이슈에는 문서를 묶을 수 없다 (${badScope.status})`)

  /* ── 팀 / 개인 대화 ────────────────────────────────────── */
  console.log('\n▶ 개인 AI 챗은 프로젝트 밖에 산다')
  const personal = await call(t, 'POST', '/api/chat-sessions', { scope: 'personal', title: '내 메모장' })
  check(personal.status === 201, `개인 대화 생성 (${personal.status})`)
  check(personal.body.projectId === null, '개인 대화에는 프로젝트가 없다')

  const teamChat = await call(t, 'POST', '/api/chat-sessions', { scope: 'team', projectId: pid, title: '팀 대화' })
  check(teamChat.status === 201, `팀 대화 생성 (${teamChat.status})`)

  const mine = await call(t, 'GET', '/api/chat-sessions')
  check((mine.body ?? []).some((s) => s.id === personal.body.id), 'projectId 없이 조회하면 내 개인 대화가 온다')
  check(!(mine.body ?? []).some((s) => s.id === teamChat.body.id), '**개인 목록에 팀 대화가 섞이지 않는다**')

  const teamList = await call(t, 'GET', `/api/chat-sessions?projectId=${pid}`)
  check(!(teamList.body ?? []).some((s) => s.id === personal.body.id), '팀 목록에도 개인 대화가 섞이지 않는다')

  const badPersonal = await call(t, 'POST', '/api/chat-sessions', { scope: 'personal', projectId: pid, title: '모순' })
  check(badPersonal.status === 400, `개인 대화에 프로젝트를 붙이면 거부 (${badPersonal.status})`)

  const noCode = await call(t, 'POST', `/api/chat-sessions/${personal.body.id}/code-executions`, { request: '차트 그려줘' })
  check(noCode.status === 400, `개인 대화에서는 코드 실행이 열리지 않는다 (${noCode.status}) — 귀속시킬 프로젝트가 없다`)

  /* ── 스프린트 주기 ─────────────────────────────────────── */
  console.log('\n▶ 스프린트 주기로 종료일을 계산한다')
  const sprint = await call(t, 'POST', '/api/sprints', {
    projectId: pid, name: '1주 스프린트', cadence: 'weekly', startsOn: '2026-09-01',
  })
  check(sprint.status === 201, `스프린트 생성 (${sprint.status})`)
  check(
    typeof sprint.body.endsOn === 'string' && sprint.body.endsOn.startsWith('2026-09-08'),
    `주 1회 주기가 종료일을 +7일로 잡는다 (${String(sprint.body.endsOn).slice(0, 10)})`,
  )
} finally {
  await setDirectGrant(admin, false)
}
