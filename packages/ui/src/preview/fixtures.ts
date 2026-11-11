/**
 * 디자인 프리뷰용 고정 데이터 — 17표면을 서버 없이 전부 렌더한다.
 *
 * 목적은 시안 검토다. 실제 앱 코드(`screens/*.tsx`)를 그대로 띄우고 토큰만 보므로
 * 별도 아트보드와 달리 "구현과 다른 시안"이 생길 수 없다.
 *
 * 형태 기준은 각 화면이 선언한 인터페이스다. 서버 실측과 어긋나는 자리는
 * `docs-v2/02-ux/DESIGN-BACKEND-XREF.md §6`에 남은 계약 불일치이며 아래 주석으로 표시했다.
 * 프리뷰는 그 불일치를 메우지 않는다 — 화면이 지금 읽는 필드를 그대로 준다.
 */

const TODAY = '2026-08-21'
const NOW = '2026-08-21T09:12:00.000Z'

/**
 * 부팅 응답.
 *
 * **`preferences` 와 `homeLayout` 이 빠져 있었다.** 그래서 프리뷰를 열면
 * `bootstrap()` 이 `me.preferences.theme` 에서 터지고, 열일곱 표면이 전부
 * 「로그인 실패 — Cannot read properties of undefined」 한 장으로 끝났다.
 * 서버(`AuthService.me`)가 주는 모양과 같게 맞춘다 — 프리뷰가 실제 응답보다
 * 좁으면 화면은 여기서만 터진다.
 */
export const me = {
  user: { id: 'u-1', name: '송찬흠', loginId: 'chsong', role: 'admin', email: 'chsong@waggle.dev' },
  team: { id: 't-1', name: '플랫폼팀' },
  aiConnected: true,
  permissions: ['project.admin', 'skill.publish', 'issue.write'],
  projectId: 'p-1',
  preferences: { theme: 'system', presenceOptOut: false },
  homeLayout: ['waiting', 'myIssues', 'schedule', 'sprint'],
}

export const home = {
  waiting: [
    {
      id: 'w-1',
      kind: 'promotion',
      title: '«세션 재개 규칙» 문서를 팀 문서로 올리자는 요청',
      deepLink: '#/knowledge?doc=d-2',
      notice: '근거 3건이 모두 팀 문서입니다',
      inlineApprovable: true,
      createdAt: '2026-08-21T08:40:00.000Z',
    },
    {
      id: 'w-2',
      kind: 'change',
      title: 'WGL-118 상태를 «검토»로 옮기는 전이 승인',
      deepLink: '#/issues?key=WGL-118',
      inlineApprovable: true,
      createdAt: '2026-08-21T08:05:00.000Z',
    },
    {
      id: 'w-3',
      kind: 'question',
      title: '스킬 «릴리스 노트 초안»이 입력값을 되묻습니다',
      deepLink: '#/skills?id=s-3',
      notice: '대상 버전이 비어 있습니다',
      inlineApprovable: false,
      createdAt: '2026-08-21T07:55:00.000Z',
    },
    {
      id: 'w-4',
      kind: 'run_done',
      title: '실행 r-208 «에픽 쪼개기»가 끝났습니다',
      deepLink: '#/trace?run=r-208',
      inlineApprovable: false,
      createdAt: '2026-08-20T18:22:00.000Z',
    },
    {
      id: 'w-5',
      kind: 'mention',
      title: '박서윤님이 WGL-102 댓글에서 언급했습니다',
      deepLink: '#/issues?key=WGL-102',
      inlineApprovable: false,
      createdAt: '2026-08-20T16:10:00.000Z',
    },
  ],
  myIssues: [
    { id: 'i-1', key: 'WGL-118', title: '세션 컨텍스트 패널 근거 인용 표시', statusName: '진행 중', epicTitle: '세션 신뢰도', startsOn: '2026-08-18', dueOn: '2026-08-22', overdue: false },
    { id: 'i-2', key: 'WGL-121', title: '승인 대기 인라인 처리 연결', statusName: '할 일', epicTitle: '세션 신뢰도', startsOn: null, dueOn: '2026-08-19', overdue: true },
    { id: 'i-3', key: 'WGL-104', title: '워크플로 편집기 고립 상태 경고', statusName: '진행 중', epicTitle: '프로젝트 설정', startsOn: '2026-08-17', dueOn: '2026-08-25', overdue: false },
    { id: 'i-4', key: 'WGL-097', title: '문서 승격 이력 스냅샷 비교', statusName: '검토', epicTitle: null, startsOn: null, dueOn: null, overdue: false },
  ],
  schedule: [
    { id: 'e-1', at: `${TODAY}T01:00:00.000Z`, title: '스프린트 24 회고', source: 'team' as const },
    { id: 'e-2', at: `${TODAY}T05:30:00.000Z`, title: '릴리스 0.9.0 컷오프', source: 'team' as const },
  ],
  sprint: {
    id: 'sp-24', name: '스프린트 24', endsOn: '2026-08-26', daysLeft: 5, sizeCommitted: 34, sizeDone: 19,
    issueCount: 12, issueDone: 7,
    // 코딩에서 흘러나온 진행 — 사람이 카드를 옮긴 것이 아니다
    working: [
      { key: 'WGL-142', title: '색인 저하 상태를 화면이 말하게', assignee: '송찬흠', coding: true },
      { key: 'WGL-151', title: '컨텍스트 패널 인용 줄바꿈 고치기', assignee: '김서연', coding: false },
    ],
    recent: [
      { at: '2026-08-21T09:05:00.000Z', key: 'WGL-142', title: '색인 저하 상태를 화면이 말하게', text: '완료 조건 체크', byAi: true },
      { at: '2026-08-21T08:40:00.000Z', key: 'WGL-151', title: '컨텍스트 패널 인용 줄바꿈 고치기', text: '«진행 중» 로 옮김', byAi: true },
      { at: '2026-08-21T08:39:00.000Z', key: 'WGL-151', title: '컨텍스트 패널 인용 줄바꿈 고치기', text: '이슈 만듦', byAi: false },
    ],
  },
  errors: [] as Array<{ section: string; code: string; message: string }>,
}

export const epics = [
  {
    id: 'ep-1', key: 'WGL-E1', title: '세션 신뢰도', goal: '세션이 무엇을 근거로 답했는지 항상 되짚을 수 있게 한다',
    scope: 'project', startsOn: '2026-08-10', endsOn: '2026-08-28',
    progress: { done: 7, total: 12, size: 34, category: 'doing' }, delay: false,
    deps: [], releaseMarkers: [{ id: 'r-1', name: '0.9.0', date: '2026-08-26' }],
  },
  {
    id: 'ep-2', key: 'WGL-E2', title: '프로젝트 설정', goal: '상태·워크플로를 프로젝트별로 바꿔도 이슈가 고립되지 않는다',
    scope: 'project', startsOn: '2026-08-05', endsOn: '2026-08-22',
    progress: { done: 9, total: 11, size: 21, category: 'doing' }, delay: true,
    deps: ['ep-1'], releaseMarkers: [],
  },
  {
    id: 'ep-3', key: 'WGL-E3', title: '지식 승격 흐름', goal: '개인 메모가 팀 문서가 되는 경로를 한 줄로 만든다',
    scope: 'project', startsOn: '2026-08-24', endsOn: '2026-09-10',
    progress: { done: 0, total: 8, size: 26, category: 'todo' }, delay: false,
    deps: ['ep-1'], releaseMarkers: [{ id: 'r-2', name: '1.0.0', date: '2026-09-09' }],
  },
]

export const eligibility = { ok: true }

const issueRows = [
  { id: 'i-1', key: 'WGL-118', type: 'task', level: 'standard', title: '세션 컨텍스트 패널 근거 인용 표시', statusId: 'st-2', assigneeId: 'u-1', priority: 'high', size: 5, sprintId: 'sp-24', epicId: 'ep-1', dueOn: '2026-08-28', version: 3 },
  { id: 'i-2', key: 'WGL-121', type: 'bug', level: 'standard', title: '승인 대기 인라인 처리 연결', statusId: 'st-1', assigneeId: 'u-1', priority: 'highest', size: 3, sprintId: 'sp-24', epicId: 'ep-1', dueOn: '2026-08-19', version: 1 },
  { id: 'i-3', key: 'WGL-104', type: 'task', level: 'standard', title: '워크플로 편집기 고립 상태 경고', statusId: 'st-2', assigneeId: 'u-1', priority: 'normal', size: 8, sprintId: 'sp-24', epicId: 'ep-2', dueOn: '2026-09-02', version: 5 },
  { id: 'i-4', key: 'WGL-097', type: 'task', level: 'standard', title: '문서 승격 이력 스냅샷 비교', statusId: 'st-3', assigneeId: 'u-2', priority: 'normal', size: 5, sprintId: 'sp-24', epicId: 'ep-3', dueOn: null, version: 2 },
  { id: 'i-5', key: 'WGL-093', type: 'subtask', level: 'subtask', title: '스냅샷 diff 렌더러 분리', statusId: 'st-3', assigneeId: 'u-2', priority: 'low', size: 2, sprintId: 'sp-24', epicId: 'ep-3', dueOn: null, version: 1 },
  { id: 'i-6', key: 'WGL-088', type: 'task', level: 'standard', title: '상태 교체 영향 미리보기', statusId: 'st-4', assigneeId: 'u-3', priority: 'high', size: 8, sprintId: 'sp-23', epicId: 'ep-2', dueOn: '2026-08-11', version: 7 },
  { id: 'i-7', key: 'WGL-081', type: 'bug', level: 'standard', title: '레일 권한 숨김이 새로고침 후 되돌아옴', statusId: 'st-4', assigneeId: 'u-3', priority: 'normal', size: 1, sprintId: 'sp-23', epicId: null, dueOn: null, version: 2 },
  { id: 'i-8', key: 'WGL-076', type: 'task', level: 'standard', title: '감사 로그 대상 종류 필터', statusId: 'st-1', assigneeId: null, priority: 'low', size: 3, sprintId: null, epicId: null, dueOn: '2026-08-31', version: 1 },
]

export const issuesQuery = { items: issueRows, total: issueRows.length, nextCursor: null }

export const issueDetail = {
  id: 'i-1', key: 'WGL-118', type: 'task', level: 'standard',
  title: '세션 컨텍스트 패널 근거 인용 표시',
  description:
    '세션이 답을 만들 때 참조한 문서·이슈를 컨텍스트 패널에 인용문과 함께 보여준다.\n' +
    '인용은 원문 그대로여야 하고, 원본으로 가는 경로가 있어야 한다.',
  dod: [
    { id: 'd-1', text: '컨텍스트 항목마다 출처 종류·원본 링크가 보인다', checked: true },
    { id: 'd-2', text: '인용문은 원문에서 잘라온 그대로다', checked: true },
    { id: 'd-3', text: '근거가 없으면 «근거 없음»을 명시한다', checked: false },
  ],
  statusId: 'st-2', assigneeId: 'u-1', reporterId: 'u-2', epicId: 'ep-1', parentId: null,
  // 위로 가는 길 — 서버가 함께 준다. 없으면 화면은 계층을 그릴 수 없다.
  epic: { id: 'ep-1', key: 'WGL-E1', title: '세션 신뢰도' },
  parent: null,
  sprintId: 'sp-24', priority: 'high', size: 5, labels: ['세션', '신뢰도'],
  startsOn: '2026-08-18', dueOn: '2026-08-22', version: 3,
  // 서버는 `children` 을 항상 함께 준다. 목이 빠뜨리면 이슈 한 장이 통째로 크래시했다.
  children: [
    { id: 'i-1a', key: 'WGL-119', title: '인용문 240자 상한', statusId: 'st-4', assigneeId: 'u-1', priority: 'high', size: 2, dueOn: '2026-08-20' },
    { id: 'i-1b', key: 'WGL-120', title: '«원문 보기» 앵커 이동', statusId: 'st-2', assigneeId: null, priority: 'normal', size: null, dueOn: null },
  ],
}

export const comments = [
  { id: 'c-1', authorId: 'u-2', body: '인용문 길이 상한이 필요합니다. 지금은 문단 전체가 들어옵니다.', mentions: [], editedAt: null, createdAt: '2026-08-20T02:10:00.000Z' },
  { id: 'c-2', authorId: 'u-1', body: '@박서윤 240자로 자르고 «원문 보기»를 답니다.', mentions: ['u-2'], editedAt: null, createdAt: '2026-08-20T02:34:00.000Z' },
]

export const activity = [
  { id: 'a-1', actorKind: 'user', actorId: 'u-1', actorLabel: '송찬흠', field: 'status', before: '할 일', after: '진행 중', createdAt: '2026-08-18T00:20:00.000Z' },
  { id: 'a-2', actorKind: 'user', actorId: 'u-2', actorLabel: '박서윤', field: 'assignee', before: null, after: '송찬흠', createdAt: '2026-08-18T00:22:00.000Z' },
  { id: 'a-3', actorKind: 'agent', actorId: null, actorLabel: '세션 r-201', field: 'description', before: '(비어 있음)', after: '초안 3문단', createdAt: '2026-08-19T05:00:00.000Z' },
]

export const transitions = [
  { id: 'tr-1', to: 'st-3', name: '검토 요청' },
  { id: 'tr-2', to: 'st-1', name: '되돌리기' },
]

// 서버 순서 그대로 — `startsOn` 내림차순. 계획 화면이 «진행 중»을 맨 위로 끌어올리는지
// 프리뷰에서 확인하려면 목도 서버처럼 «계획»을 앞에 두어야 한다.
export const sprints = [
  // 계획 중인 스프린트가 있어야 «시작 · 고치기 · 지우기»가 프리뷰에서 보인다
  { id: 'sp-25', name: '스프린트 25', goal: '설정에서 만든 규칙이 판에 그대로 걸린다', state: 'planned', startsOn: '2026-08-27', endsOn: '2026-09-09', version: 1 },
  { id: 'sp-24', name: '스프린트 24', goal: '세션이 근거를 말하게 한다', state: 'active', startsOn: '2026-08-12', endsOn: '2026-08-26', version: 3 },
  { id: 'sp-23', name: '스프린트 23', goal: '', state: 'closed', startsOn: '2026-07-29', endsOn: '2026-08-11', closedAt: '2026-08-11T08:00:00.000Z', version: 9 },
]

export const members = [
  { id: 'u-1', name: '홍길동', active: true },
  { id: 'u-2', name: '김서연', active: true },
  { id: 'u-3', name: '박도현', active: false },
]

/**
 * 백로그·스프린트 담긴 것 — `GET /api/backlog` · `GET /api/sprints/:id/issues`.
 * 서버와 같은 모양(`typeKey` · `rank`)이다. 프리뷰가 다른 모양을 주면 화면이 갈라진다.
 */
export const backlogRows = [
  { id: 'b-1', key: 'WGL-151', title: '인덱스 설계', typeKey: 'task', statusId: 'st-1', assigneeId: 'u-2', epicId: 'ep-1', size: 8, priority: 'high', dueOn: '2026-09-05', rank: 1, children: { total: 3, done: 1 }, version: 1 },
  { id: 'b-2', key: 'WGL-155', title: '캐시 정리 주기', typeKey: 'task', statusId: 'st-1', assigneeId: null, epicId: 'ep-1', size: 3, priority: 'normal', dueOn: null, rank: 2, children: { total: 0, done: 0 }, version: 1 },
  { id: 'b-3', key: 'WGL-160', title: '담당 없는 완료 후속', typeKey: 'bug', statusId: 'st-1', assigneeId: null, epicId: 'ep-2', size: null, priority: 'low', dueOn: '2026-08-18', rank: 3, children: { total: 0, done: 0 }, version: 2 },
  { id: 'b-4', key: 'WGL-162', title: '리포트 축 정리', typeKey: 'story', statusId: 'st-1', assigneeId: 'u-1', epicId: 'ep-3', size: 5, priority: 'normal', dueOn: null, rank: 4, children: { total: 0, done: 0 }, version: 1 },
]

export const sprintIssues: Record<string, typeof backlogRows> = {
  'sp-24': [
    { id: 'i-1', key: 'WGL-118', title: '세션 컨텍스트 패널 근거 인용 표시', typeKey: 'task', statusId: 'st-2', assigneeId: 'u-1', epicId: 'ep-1', size: 5, priority: 'high', dueOn: '2026-08-28', rank: 1, children: { total: 2, done: 1 }, version: 3 },
    { id: 'i-2', key: 'WGL-121', title: '승인 대기 인라인 처리 연결', typeKey: 'bug', statusId: 'st-1', assigneeId: 'u-1', epicId: 'ep-1', size: 3, priority: 'highest', dueOn: '2026-08-19', rank: 2, children: { total: 0, done: 0 }, version: 1 },
    { id: 'i-4', key: 'WGL-097', title: '문서 승격 이력 스냅샷 비교', typeKey: 'task', statusId: 'st-4', assigneeId: 'u-2', epicId: 'ep-3', size: 5, priority: 'normal', dueOn: null, rank: 3, children: { total: 0, done: 0 }, version: 2 },
  ],
  'sp-25': [
    { id: 'i-3', key: 'WGL-104', title: '워크플로 편집기 고립 상태 경고', typeKey: 'task', statusId: 'st-1', assigneeId: 'u-1', epicId: 'ep-2', size: 8, priority: 'normal', dueOn: '2026-09-02', rank: 1, children: { total: 4, done: 4 }, version: 5 },
  ],
}

/**
 * 종료 창이 «어디로 보낼지» 묻는 대상 — `GET /api/sprints/:id/incomplete`.
 * 완료 범주(`st-4`)가 아닌 것만이다. 목이 이걸 안 주면 종료 창이 빈 채로 뜬다.
 */
export const sprintIncomplete = [
  { id: 'i-1', key: 'WGL-118', title: '세션 컨텍스트 패널 근거 인용 표시', statusId: 'st-2' },
  { id: 'i-2', key: 'WGL-121', title: '승인 대기 인라인 처리 연결', statusId: 'st-1' },
]

/**
 * 담긴 것도 끝낸 것도 **포인트**다 — 화면이 두 단위를 나란히 놓지 않는다.
 *
 * 지난 값은 지어내지 않는다. sp-23 에서 완료(`st-4`)인 것은 i-6(8) · i-7(1) 둘뿐이니
 * 9포인트 · 2건이 맞다. 목만 큰 수를 들고 있으면 그것도 거짓말이다.
 */
export const capacity: Record<string, unknown> = {
  'sp-24': { sprintId: 'sp-24', totalSize: 13, issueCount: 3, counted: 3, pastThroughput: [{ sprint: '스프린트 23', points: 9, count: 2, unsized: 0 }], avgThroughput: 9 },
  'sp-25': { sprintId: 'sp-25', totalSize: 8, issueCount: 1, counted: 1, pastThroughput: [{ sprint: '스프린트 23', points: 9, count: 2, unsized: 0 }], avgThroughput: 9 },
}

export const statuses = [
  { id: 'st-1', name: '할 일', category: 'todo', order: 0 },
  { id: 'st-2', name: '진행 중', category: 'doing', order: 1 },
  { id: 'st-3', name: '검토', category: 'doing', order: 2 },
  { id: 'st-4', name: '완료', category: 'done', order: 3 },
]

export const board = {
  // 서버가 주는 이름 그대로다. 예전 프리뷰는 열에 `wip`, 레인에 `lane` 이라 적어
  // 열 머리가 «할 일 undefined / undefined» 로 뜨고, 레인은 이름 없이 «2건» 만 떴다.
  // 목이 계약을 어기면 시안 검토가 없는 버그를 보고 있는 버그를 놓친다.
  sprint: { id: 'sp-24', name: '스프린트 24', goal: '세션이 근거를 말하게 한다', state: 'active', daysLeft: 4 },
  swimlaneBy: 'epic',
  total: 8,
  filtered: 8,
  // `진행 중`만 상한을 걸어 초과 표시까지 보이게 한다(상한 없음 = null).
  columns: statuses.map((s) => ({
    id: s.id,
    name: s.name,
    category: s.category,
    count: issueRows.filter((i) => i.statusId === s.id).length,
    limit: s.id === 'st-2' ? 1 : null,
  })),
  swimlanes: [
    { key: 'ep-1', label: '세션 신뢰도', progress: { done: 0, total: 2, percent: 0 } },
    { key: 'ep-2', label: '프로젝트 설정', progress: { done: 1, total: 2, percent: 50 } },
    { key: 'ep-3', label: '팀 지식 승격', progress: { done: 1, total: 2, percent: 50 } },
    { key: '__none__', label: '에픽 없음', progress: null },
  ].map((lane) => ({
    ...lane,
    cards: issueRows
      .filter((i) => (lane.key === '__none__' ? i.epicId === null : i.epicId === lane.key))
      .map((i) => ({
        id: i.id, key: i.key, title: i.title, type: i.type,
        statusId: i.statusId, assigneeId: i.assigneeId, epicId: i.epicId,
        priority: i.priority, size: i.size, dueOn: i.dueOn,
        blocked: i.key === 'WGL-121', overridden: false, version: i.version,
      })),
  })),
}

export const calendar = [
  { id: 'ce-1', title: '스프린트 24 회고', startsAt: '2026-08-21T01:00:00.000Z', endsAt: '2026-08-21T02:00:00.000Z', allDay: false, generatedBy: null },
  { id: 'ce-2', title: '릴리스 0.9.0 컷오프', startsAt: '2026-08-21T05:30:00.000Z', endsAt: null, allDay: false, generatedBy: 'release' },
  { id: 'ce-3', title: '분기 계획 워크숍', startsAt: '2026-08-25T00:00:00.000Z', endsAt: '2026-08-25T23:59:00.000Z', allDay: true, generatedBy: null },
  { id: 'ce-4', title: 'WGL-121 마감', startsAt: '2026-08-19T00:00:00.000Z', endsAt: null, allDay: true, generatedBy: 'issue' },
]

export const sessions = [
  { id: 'se-1', kind: 'code', title: '컨텍스트 패널 인용 표시', epicId: 'ep-1', closedAt: null, running: true },
  { id: 'se-2', kind: 'code', title: '상태 교체 영향 계산', epicId: 'ep-2', closedAt: null, running: true },
  { id: 'se-3', kind: 'code', title: '레일 권한 숨김 원인 추적', epicId: 'ep-1', closedAt: '2026-08-19T09:00:00.000Z', running: false },
]

export const sessionContext = [
  { id: 'ctx-1', kind: 'doc', title: '세션 재개 규칙', source: 'team', quote: '재개 시 이전 턴의 근거 목록을 그대로 잇는다. 근거 없이 이어붙이지 않는다.' },
  { id: 'ctx-2', kind: 'issue', title: 'WGL-118', source: 'WGL-118', quote: '인용은 원문 그대로여야 하고, 원본으로 가는 경로가 있어야 한다.' },
  { id: 'ctx-3', kind: 'code', title: 'packages/ui/src/screens/code-session.tsx', source: 'repo', quote: 'function ContextPanel({ items, sessionId }: …)' },
]

export const sessionTurns = [
  { id: 't-1', seq: 1, role: 'user' as const, content: '컨텍스트 패널에 인용을 붙이려면 어디를 고쳐야 해?', state: 'done', createdAt: '2026-08-21T08:00:00.000Z' },
  { id: 't-2', seq: 2, role: 'assistant' as const, content: '`ContextPanel`이 `/api/sessions/:id/context`의 `quote`를 이미 받고 있습니다. 지금은 제목만 그리고 있어서 인용문 줄을 추가하면 됩니다.\n\n근거: 팀 문서 «세션 재개 규칙», WGL-118 본문.', state: 'done', createdAt: '2026-08-21T08:00:12.000Z' },
  { id: 't-3', seq: 3, role: 'tool' as const, content: 'read packages/ui/src/screens/code-session.tsx (362줄)', state: 'done', createdAt: '2026-08-21T08:00:14.000Z' },
  { id: 't-4', seq: 4, role: 'user' as const, content: '240자 상한도 같이 넣어줘', state: 'done', createdAt: '2026-08-21T08:02:00.000Z' },
]

export const deniedAccess = [
  { id: 'da-1', path: 'infra/secrets/keycloak.env', reason: '승인 범위 밖 경로입니다', createdAt: '2026-08-21T08:01:00.000Z' },
]

/**
 * `/api/skills` — 화면이 읽는 형태(`description`·`scope`·`version`·`runCount`)를 그대로 준다.
 * 서버는 `descript`·`published`를 보낸다(XREF §4 ⛔). 프리뷰는 그 간극을 메우지 않고,
 * 계약 수정은 ④ 단계 과제로 남긴다.
 */
/**
 * `/api/skills` — **서버가 주는 이름 그대로**(`descript`·`published`·`ownerId`).
 * 예전 픽스처는 `description`·`scope` 로 적혀 있어서 화면이 읽는 것과 달랐다 —
 * 그래서 프리뷰에서는 공통 스킬이 전부 「내 것」으로 떨어졌다.
 */
export const skills = [
  {
    id: 's-1', name: '에픽 쪼개기', descript: '에픽 본문과 팀 문서에서 후보 이슈를 뽑는다',
    published: true, ownerId: 'u-2', currentVersionId: 'sv-1', createdAt: '2026-08-01T00:00:00.000Z',
    currentSteps: [
      { title: '근거 수집', inputs: ['epicId'], grounds: ['팀 문서 «세션 재개 규칙»'], check: '팀 문서 1건 이상' },
      { title: '후보 생성', inputs: ['maxCount'], grounds: [], ask: '몇 개까지 쪼갤까요?' },
    ],
  },
  {
    id: 's-2', name: '릴리스 노트 초안', descript: '완료 이슈만 모아 사실 위주 초안을 쓴다',
    published: true, ownerId: 'u-2', currentVersionId: 'sv-2', createdAt: '2026-08-03T00:00:00.000Z',
    currentSteps: [{ title: '대상 버전 확인', inputs: ['releaseId'], grounds: [], ask: '어느 버전인가요?' }],
  },
  {
    id: 's-3', name: '주간 보고', descript: '지난 주 완료 이슈로 보고 문단을 만든다',
    published: true, ownerId: 'u-2', currentVersionId: 'sv-3', createdAt: '2026-08-05T00:00:00.000Z',
    currentSteps: [{ title: '지난 주 완료 수집', inputs: ['sprintId'], grounds: [] }],
  },
  {
    id: 's-4', name: '내 회고 메모', descript: '내 이슈 이동 기록만 모은다',
    published: false, ownerId: 'u-1', currentVersionId: 'sv-4', createdAt: '2026-08-11T11:20:00.000Z',
    currentSteps: [{ title: '이동 기록 수집', inputs: [], grounds: [] }],
  },
]

export const docs = [
  { id: 'd-1', title: '세션 재개 규칙', state: 'team' as const, epicId: 'ep-1', updatedAt: '2026-08-19T06:00:00.000Z', body: '재개 시 이전 턴의 근거 목록을 그대로 잇는다.\n근거 없이 이어붙이지 않는다.\n\n## 예외\n체크포인트로 되돌린 경우 되돌린 지점의 근거를 쓴다.' },
  // 파일로 올린 문서 — 파일 이름이 목록에 함께 선다
  // 가리키는 코드가 저장소에서 바뀐 문서 — 목록에 «낡았을 수 있음» 이 선다
  { id: 'd-2', title: '상태 교체 안전 절차', state: 'team' as const, epicId: 'ep-2', updatedAt: '2026-08-20T23:40:00.000Z', fileName: '상태 교체 안전 절차.pdf', stale: true, body: '상태를 삭제하기 전에 영향 미리보기를 본다.\n고립 이슈가 1건이라도 있으면 교체를 막는다.' },
  { id: 'd-3', title: '내 디버깅 메모', state: 'personal' as const, epicId: null, updatedAt: '2026-08-21T07:30:00.000Z', body: '레일 권한 숨김이 새로고침 후 되돌아오는 건 bootstrap이 /api/me보다 먼저 렌더하기 때문.' },
]

/**
 * 문서 한 장의 전부 — `GET /api/docs/:id`.
 *
 * 프리뷰에 없었다. 그래서 목록에서 문서를 **열 수가 없었고**, 문서 상세의 오른쪽 패널
 * (첨부·이력·승인)은 시안 검토에서 한 번도 보이지 않았다. 목록만 보이는 화면은
 * 화면의 절반이다.
 */
export const docDetail = {
  id: 'd-1', title: '세션 재개 규칙', state: 'team' as const, epicId: 'ep-1',
  authorId: 'u-2', version: 4, currentSnapshotId: 'ds-1',
  lastApprovedAt: '2026-08-19T06:00:00.000Z', updatedAt: '2026-08-19T06:00:00.000Z',
  body: '재개 시 이전 턴의 근거 목록을 그대로 잇는다.\n근거 없이 이어붙이지 않는다.\n\n## 예외\n체크포인트로 되돌린 경우 되돌린 지점의 근거를 쓴다.',
  // 팀 문서는 저장할 때마다 게시본이 선다 — 본문과 같다
  approvedBody: '재개 시 이전 턴의 근거 목록을 그대로 잇는다.\n근거 없이 이어붙이지 않는다.\n\n## 예외\n체크포인트로 되돌린 경우 되돌린 지점의 근거를 쓴다.',
  digest: { summary: '세션을 다시 열 때 이전 턴의 근거를 그대로 잇는 규칙과, 체크포인트로 되돌렸을 때의 예외.', keywords: '세션 재개, 근거, 체크포인트', state: 'ready' as const, by: 'plain', at: '2026-08-19T06:00:10.000Z' },
  // 파일로 올린 문서 — 이 파일이 곧 문서다
  file: {
    id: 'da-0', filename: '세션 재개 규칙.md', mimeType: 'text/markdown', bytes: 2_140, createdAt: '2026-08-19T06:00:00.000Z',
    summary: '세션 재개 규칙 — 2절, 18줄', summaryState: 'ready' as const, summaryBy: 'plain',
  },
  approvedSections: [
    { anchor: 's1', heading: '재개 규칙', order: 0 },
    { anchor: 's2', heading: '예외', order: 1 },
  ],
  approvedAt: '2026-08-19T06:00:00.000Z',
  // 이 문서가 가리키는 코드가 바뀌었다 — 본문 위에 안내 띠가 선다(F-11 · R-138)
  stale: {
    paths: ['apps/server/src/modules/code-session/context.ts', 'apps/server/src/modules/code-session/stop.ts'],
    repo: 'acme/waggle-app', sha: 'a1b2c3d4', url: 'https://github.com/acme/waggle-app/compare/9f8e7d6...a1b2c3d',
    detectedAt: '2026-08-21T04:58:00.000Z',
  },
}

/** 저장 이력 — `GET /api/docs/:id/history`. 승인 절차가 있던 때의 반려도 옛 기록으로 남는다. */
export const docHistory = [
  { at: '2026-08-19T06:00:00.000Z', kind: 'published' as const, actorId: 'u-2', snapshotId: 'ds-1', reason: null },
  { at: '2026-08-14T03:00:00.000Z', kind: 'rejected' as const, actorId: 'u-1', snapshotId: null, reason: '재개 조건이 예외까지 다루지 않았습니다.' },
]

/**
 * 문서 첨부 — **요약이 붙은 채로** 온다.
 *
 * 여러 상태를 일부러 함께 둔다: 읽은 것 · 못 읽는 형식 · 열었지만 글자가 없는 것.
 * 셋은 화면에서 다르게 보여야 하고(사람이 할 일이 다르다), 프리뷰가 「읽은 것」만
 * 보여 주면 나머지는 아무도 눈으로 확인하지 못한 채 배포된다.
 *
 * pdf·xlsx 는 **격리 실행기의 파이썬이 뽑은 글**로 요약된다 — 요약 첫 줄의 「파이썬이
 * 뽑은 글」이 그 표시다.
 */
export const docAttachments = [
  {
    id: 'att-1', filename: '2026-결제개편-기획서.pdf', mimeType: 'application/pdf', bytes: 2_310_144,
    createdAt: '2026-08-19T05:40:00.000Z',
    summary: 'PDF · 18쪽 · 2,310,144바이트 (파이썬이 뽑은 글)\n결제 개편 기획서입니다. 취소·환불 정책, 부분 환불 조건, 정산 주기를 다룹니다.\n앞 세 쪽은 배경과 목표이고, 4쪽부터 화면별 요구사항이 표로 정리되어 있습니다.',
    summaryState: 'ready', summaryBy: 'waggle-text',
  },
  {
    id: 'att-8', filename: '옛-정산표.hwp', mimeType: 'application/octet-stream', bytes: 88_400,
    createdAt: '2026-08-19T05:41:00.000Z',
    summary: 'application/octet-stream — 글도 그림도 아니라 읽지 못합니다.',
    summaryState: 'unsupported', summaryBy: null,
  },
  {
    id: 'att-2', filename: '결제-취소-흐름.png', mimeType: 'image/png', bytes: 486_233,
    createdAt: '2026-08-19T05:42:00.000Z',
    summary: '결제 취소 흐름도. «승인 → 24시간 이내 취소 → 환불 대기 → 환불 완료» 네 칸이 가로로 이어지고,\n두 번째 칸 아래에 «24시간 초과 시 부분 환불»이라는 갈래가 붙어 있습니다.\n오른쪽 아래에 «2026-08-12 초안»이라고 적혀 있습니다.',
    summaryState: 'ready', summaryBy: 'waggle-text',
  },
  {
    id: 'att-3', filename: '취소율.csv', mimeType: 'text/csv', bytes: 18_442,
    createdAt: '2026-08-20T01:10:00.000Z',
    summary: '18,442바이트 · 전체 241줄\n칸 4개: 월 · 결제건수 · 취소건수 · 취소사유\n월별 결제·취소 건수와 사유 표입니다. 사유는 «고객변심»·«재고없음»·«기타» 세 값이 보입니다.',
    summaryState: 'ready', summaryBy: 'waggle-text',
  },
]

/**
 * 이슈 첨부 — 그림과 **그림이 아닌 것**을 함께 둔다.
 *
 * 이슈 화면의 그림은 AI 에게 원본 그대로 실린다(사람이 «지금 이걸 보라»고 붙이는 자리다).
 * 로그·표 같은 첨부는 요약만 실린다 — 그 차이가 화면에서 보이려면 둘 다 있어야 한다.
 */
export const issueAttachments = [
  {
    id: 'att-6', filename: '재현-화면.png', mimeType: 'image/png', bytes: 322_119,
    createdAt: '2026-08-21T02:10:00.000Z',
    summary: '이슈 목록 화면이고 오른쪽 위에 빨간 오류 띠가 떠 있습니다.\n띠에 적힌 글자: «상태를 옮기지 못했습니다 (409)».\n목록 세 번째 줄 WGL-088 의 상태 칸이 비어 있습니다.',
    summaryState: 'ready', summaryBy: 'waggle-text',
  },
  {
    id: 'att-7', filename: 'api-오류.log', mimeType: 'text/plain', bytes: 64_820,
    createdAt: '2026-08-21T02:12:00.000Z',
    summary: '64,820바이트 · 전체 812줄\n서버 로그입니다. `PATCH /api/issues/:id` 에서 409 가 반복되고, 직전 줄마다 «version mismatch»가 함께 찍혀 있습니다.',
    summaryState: 'ready', summaryBy: 'waggle-text',
  },
]

/** 문서 세션에 올린 데이터 파일. 목록 모양은 첨부와 같다 — 요약을 같이 준다. */
export const docSessionData = [
  {
    id: 'att-4', filename: '스프린트24-이슈.csv', mimeType: 'text/csv', bytes: 9_120,
    createdAt: '2026-08-26T00:29:00.000Z',
    summary: '9,120바이트 · 전체 35줄\n칸 5개: 키 · 제목 · 상태 · 크기 · 담당\n스프린트 24의 이슈 목록입니다. 상태는 «할 일»·«진행 중»·«검토»·«완료» 네 값이 보입니다.',
    summaryState: 'ready', summaryBy: 'waggle-text',
  },
  {
    id: 'att-5', filename: '번다운.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', bytes: 41_003,
    createdAt: '2026-08-26T00:29:30.000Z',
    summary: 'XLSX · 시트 2개: 번다운 · 용량 · 41,003바이트 (파이썬이 뽑은 글)\n일자별 계획선과 실제선이 든 번다운 표입니다. 칸은 날짜 · 남은포인트 · 계획선이고,\n«용량» 시트에는 사람별 가용 시간이 들어 있습니다.',
    summaryState: 'ready', summaryBy: 'waggle-text',
  },
  {
    id: 'att-9', filename: '스캔한-회의록.pdf', mimeType: 'application/pdf', bytes: 1_204_880,
    createdAt: '2026-08-26T00:30:00.000Z',
    summary: '열기는 했지만 글자가 없습니다 — 스캔한 그림일 수 있습니다.',
    summaryState: 'unsupported', summaryBy: null,
  },
]

export const docSnapshots = [
  { id: 'ds-1', approvedAt: '2026-08-19T06:00:00.000Z', approverName: '박서윤', body: '재개 시 이전 턴의 근거 목록을 그대로 잇는다.' },
  { id: 'ds-2', approvedAt: '2026-08-14T03:00:00.000Z', approverName: '김도현', body: '재개 시 근거를 다시 모은다.' },
]

/**
 * 리포트 7종 — `insight/report-release.service.ts` 가 주는 모양 그대로다.
 *
 * 전에는 화면이 읽지 않는 모양(`items`·`count`·`todo/doing/done`)을 주고 있었다.
 * `burndown.points` 가 없어 `flow.tsx`(93행 `burndown?.points.length`)가 렌더 중
 * 죽었다 — 목이 계약을 어기면 시안 검토가 없는 버그를 보고 있는 버그를 놓친다.
 *
 * 날짜는 서버와 같이 `YYYY-MM-DD` 다(`toISOString().slice(0, 10)`).
 * 숫자는 sp-24 의 `sprintIssues`·`capacity` 와 맞춘다 — 이슈 3건 · 크기 합 13 ·
 * 완료는 i-4(크기 5) 하나. 리포트만 혼자 큰 수를 들고 있으면 그것도 거짓말이다.
 *
 * `cfd`·`control`·`version`·`sprint` 는 아직 읽는 화면이 없지만 모양은 맞춰 둔다.
 */
export const reports: Record<string, unknown> = {
  // sp-24(08-12~08-26) · 오늘(08-21)까지 10일. 4일차에 i-4 가 들어와 담긴 양이 늘고
  // 남은 양이 되레 올라간다 — 서버는 그것도 그대로 준다.
  // 끝점은 total-done 과 맞다: 13-5=8. 전부 크기가 있어 unsized 는 0이다.
  burndown: {
    kind: 'burndown',
    total: 13, done: 5, remaining: 8, unsized: 0,
    points: [
      { day: 1, date: '2026-08-12', scope: 8, remaining: 8 },
      { day: 2, date: '2026-08-13', scope: 8, remaining: 8 },
      { day: 3, date: '2026-08-14', scope: 8, remaining: 8 },
      { day: 4, date: '2026-08-15', scope: 13, remaining: 13 },
      { day: 5, date: '2026-08-16', scope: 13, remaining: 13 },
      { day: 6, date: '2026-08-17', scope: 13, remaining: 13 },
      { day: 7, date: '2026-08-18', scope: 13, remaining: 8 },
      { day: 8, date: '2026-08-19', scope: 13, remaining: 8 },
      { day: 9, date: '2026-08-20', scope: 13, remaining: 8 },
      { day: 10, date: '2026-08-21', scope: 13, remaining: 8 },
    ],
  },

  // `total` 은 이슈 «건수»다(크기 합이 아니다). 서버는 `createdAt` 으로 날을 묶고
  // 완료분도 같은 날짜 칸에 더한다 — 그래서 done 은 언제나 created 이하다.
  throughput: {
    kind: 'throughput',
    total: 3,
    byDay: [
      { date: '2026-08-12', created: 2, done: 0 },
      { date: '2026-08-15', created: 1, done: 1 },
    ],
  },

  // `counts` 는 상태 «이름»이 아니라 `statusId` 로 매긴 누적값이다.
  cfd: {
    kind: 'cfd',
    columns: statuses.map((s) => ({ id: s.id, name: s.name, category: s.category })),
    points: [
      { date: '2026-08-12', counts: { 'st-1': 1, 'st-2': 1 } },
      { date: '2026-08-15', counts: { 'st-1': 1, 'st-2': 1, 'st-4': 1 } },
    ],
  },

  // 서버가 아직 계산하지 않는다 — `controlChart()` 는 0을 그대로 돌려주는 골격이다.
  // 프리뷰가 그럴듯한 수를 지어내면 «이미 되는 기능»으로 읽힌다.
  control: { kind: 'control', average: 0, p50: 0, p90: 0, points: [] },

  // 진척은 하위 이슈의 «크기»로 센다 — `epics` 픽스처의 `size`(34·21·26)가 total 이다.
  // 하위가 없으면 progress 는 0%가 아니라 null 이다(«잴 수 없음»).
  epic: {
    kind: 'epic',
    epics: [
      { id: 'ep-1', key: 'WGL-E1', title: '세션 신뢰도', progress: { done: 19, total: 34, percent: 56 }, remaining: 15, late: false },
      { id: 'ep-2', key: 'WGL-E2', title: '프로젝트 설정', progress: { done: 16, total: 21, percent: 76 }, remaining: 5, late: false },
      { id: 'ep-3', key: 'WGL-E3', title: '지식 승격 흐름', progress: { done: 0, total: 26, percent: 0 }, remaining: 26, late: false },
    ],
  },

  // 서버는 id·name 만 고른다 — 진척(done/total)은 주지 않는다.
  version: {
    kind: 'version',
    releases: [
      { id: 'rel-1', name: '0.9.0' },
      { id: 'rel-2', name: '0.8.2' },
      { id: 'rel-3', name: '1.0.0' },
    ],
  },

  // `startsOn` 내림차순 · 최대 5개.
  sprint: {
    kind: 'sprint',
    sprints: [
      { id: 'sp-25', name: '스프린트 25', startsOn: '2026-08-27', endsOn: '2026-09-09' },
      { id: 'sp-24', name: '스프린트 24', startsOn: '2026-08-12', endsOn: '2026-08-26' },
      { id: 'sp-23', name: '스프린트 23', startsOn: '2026-07-29', endsOn: '2026-08-11' },
    ],
  },
}

// `getEvents`는 `AuditEvent` 행을 그대로 준다 — action · targetId · createdAt.
// 전에 쓰던 kind/title/at 는 서버에 없는 필드였다(시안이 없는 데이터를 지어내고 있었다).
export const reportEvents = [
  { id: 'rv-1', action: 'issue.transitioned', targetId: 'WGL-118', detail: null, createdAt: '2026-08-18T01:00:00.000Z' },
  { id: 'rv-2', action: 'issue.transition_override', targetId: 'WGL-121', detail: null, createdAt: '2026-08-16T05:00:00.000Z' },
  { id: 'rv-3', action: 'issue.created', targetId: 'WGL-134', detail: null, createdAt: '2026-08-15T23:10:00.000Z' },
]

export const project = { id: 'p-1', key: 'WGL', name: 'Waggle', description: '개발팀용 AI 통합 플랫폼', version: 6 }

export const workflow = {
  statuses: statuses.map((s) => ({ ...s, orphaned: false })),
  transitions: [
    { id: 'wt-1', fromStatusId: 'st-1', toStatusId: 'st-2', name: '착수', conditions: [{ type: 'role', role: 'member' }], validators: [], postFunctions: [{ type: 'set_field', field: 'startsOn', value: 'now' }] },
    { id: 'wt-2', fromStatusId: 'st-2', toStatusId: 'st-3', name: '검토 요청', conditions: [], validators: [{ type: 'required', field: 'dod', message: 'DoD를 먼저 채우세요' }], postFunctions: [] },
    { id: 'wt-3', fromStatusId: 'st-3', toStatusId: 'st-4', name: '완료', conditions: [{ type: 'role', role: 'lead' }], validators: [], postFunctions: [] },
    { id: 'wt-4', fromStatusId: 'st-3', toStatusId: 'st-2', name: '되돌리기', conditions: [], validators: [], postFunctions: [] },
  ],
  orphanedStatusIds: [],
}

export const impact = { columnsBefore: 4, columnsAfter: 3, strandedIssues: [{ id: 'i-4', key: 'WGL-097', statusId: 'st-3' }], isolatedStatuses: [] }

export const releases = [
  { id: 'rel-1', name: '0.9.0', state: 'active' as const, dueOn: '2026-09-25T00:00:00.000Z', releasedAt: null, notes: '', version: 1 },
  { id: 'rel-2', name: '0.8.2', state: 'released' as const, dueOn: null, releasedAt: '2026-08-07T08:00:00.000Z', notes: '- 보드 묶음 성능 (WGL-064)', version: 3 },
  { id: 'rel-3', name: '1.0.0', state: 'planned' as const, dueOn: '2026-11-01T00:00:00.000Z', releasedAt: null, notes: '', version: 1 },
]

/** `GET /api/releases/:id/issues` — 릴리스에 담긴 이슈. */
export const releaseIssues = [
  { id: 'i-6', key: 'WGL-088', title: '상태 교체 영향 미리보기', statusId: 'st-4', dueOn: null },
  { id: 'i-7', key: 'WGL-081', title: '레일 권한 숨김이 새로고침 후 되돌아옴', statusId: 'st-4', dueOn: null },
  { id: 'i-1', key: 'WGL-118', title: '세션 컨텍스트 패널 근거 인용 표시', statusId: 'st-2', dueOn: '2026-08-28' },
]

export const releaseCandidates = [
  { id: 'i-6', key: 'WGL-088', title: '상태 교체 영향 미리보기', statusCategory: 'done', alreadyInRelease: null },
  { id: 'i-7', key: 'WGL-081', title: '레일 권한 숨김이 새로고침 후 되돌아옴', statusCategory: 'done', alreadyInRelease: null },
  { id: 'i-4', key: 'WGL-097', title: '문서 승격 이력 스냅샷 비교', statusCategory: 'doing', alreadyInRelease: '0.8.2' },
]

// kind·state 는 `schema.prisma#Run`(789·794행)의 값만 쓴다.
// 6개 상태 중 5개를 깔아 배지가 전부 다르게 보이는지 시안에서 확인한다.
/**
 * 실행 목록.
 *
 * **종류·근거·산출물의 값은 서버가 실제로 만드는 것만 쓴다.** `retro`·`notes` 처럼
 * 아무도 안 만드는 값을 넣어 두면 프리뷰에서 날 enum 이 찍히고, 그걸 보고 화면이
 * 번역을 안 한다고 읽게 된다 — 고칠 곳이 화면이 아니라 여기인데.
 */
export const runs = [
  { id: 'r-208', kind: 'split', state: 'done', startedAt: '2026-08-20T18:20:00.000Z', endedAt: '2026-08-20T18:22:10.000Z', ownerId: 'u-1', ownerName: '송찬흠', artifactCount: 5 },
  { id: 'r-207', kind: 'epic_draft', state: 'failed', startedAt: '2026-08-20T14:02:00.000Z', endedAt: '2026-08-20T14:02:31.000Z', ownerId: 'u-2', ownerName: '박서윤', artifactCount: 0 },
  { id: 'r-206', kind: 'session_turn', state: 'running', startedAt: NOW, endedAt: null, ownerId: 'u-1', ownerName: '송찬흠', artifactCount: 2 },
  { id: 'r-204', kind: 'issue_estimate', state: 'awaiting', startedAt: '2026-08-20T09:00:00.000Z', endedAt: null, ownerId: 'u-2', ownerName: '박서윤', artifactCount: 1 },
  { id: 'r-205', kind: 'sprint_plan', state: 'cancelled', startedAt: '2026-08-19T02:00:00.000Z', endedAt: '2026-08-19T02:00:40.000Z', ownerId: 'u-3', ownerName: '김도현', artifactCount: 0 },
]

export const runDetail = {
  id: 'r-208', kind: 'split', state: 'done',
  startedAt: '2026-08-20T18:20:00.000Z', endedAt: '2026-08-20T18:22:10.000Z', ownerName: '송찬흠',
  // `seq`·`label` 은 화면이 줄마다 그리는 칸이다 — 없으면 번호도 이름도 빈 줄이 된다.
  steps: [
    { id: 'rs-1', seq: 1, kind: 'step', state: 'done', label: '에픽의 팀 문서·이슈 적재', detail: { input: 'epicId=ep-1', output: '팀 문서 3건 · 이슈 12건' } },
    { id: 'rs-2', seq: 2, kind: 'fanout', state: 'done', label: '후보 만들기', detail: { input: 'maxCount=5', output: '후보 5건' } },
    { id: 'rs-3', seq: 3, kind: 'check', state: 'done', label: '이미 있는 이슈와 대조', detail: { input: '중복 검사', output: '중복 1건 제외' } },
  ],
  artifacts: [
    { id: 'ar-1', kind: 'candidate', accepted: true, payload: { title: '인용문 240자 상한', size: 2 }, grounds: [{ id: 'g-a1', kind: 'issue', refId: 'WGL-118', quote: 'WGL-118 인용문 240자 상한' }] },
    { id: 'ar-2', kind: 'candidate', accepted: false, payload: { title: '«원문 보기» 링크', size: 3 }, grounds: [{ id: 'g-a2', kind: 'doc_section', refId: 'd-1#재개', quote: '재개 시 이전 턴의 근거 목록을 그대로 잇는다.' }] },
  ],
  skillVersion: null,
  terminalReason: null,
  actorId: 'u-1',
  input: { epicId: 'ep-1', maxCount: 5 },
}

// 화면이 읽는 칸은 `actorId`·`actorKind`·`createdAt` 이다 — `actorName`·`at` 을 주면
// 주체가 «—», 시각이 «Invalid Date» 로 뜬다.
export const audit = [
  { id: 'au-1', actorKind: 'human', actorId: 'u-1', action: 'issue.transitioned', targetKind: 'issue', targetId: 'i-1', detail: null, createdAt: '2026-08-20T10:00:00.000Z' },
  { id: 'au-2', actorKind: 'human', actorId: 'u-2', action: 'doc.promoted', targetKind: 'doc', targetId: 'd-1', detail: null, createdAt: '2026-08-19T06:00:00.000Z' },
  { id: 'au-3', actorKind: 'automation', actorId: null, action: 'issue.created', targetKind: 'issue', targetId: 'i-3', detail: null, createdAt: '2026-08-18T01:30:00.000Z' },
]

export const draftResult = {
  runId: 'r-209',
  drafts: [
    { field: 'goal', text: '세션이 무엇을 근거로 답했는지 항상 되짚을 수 있게 한다', grounds: [{ id: 'g-1', kind: 'doc', refId: 'd-1', quote: '근거 없이 이어붙이지 않는다.' }] },
    // 완료 조건은 **항목 배열**이다 — 문장 하나를 통째로 체크박스에 밀어 넣던 모양이 아니다
    {
      field: 'dod',
      text: null,
      items: [
        { id: 'dod-1', text: '답변 아래 근거 칩을 누르면 인용된 문단이 열린다', checked: false },
        { id: 'dod-2', text: '근거를 못 댄 답변은 저장되지 않고 사유가 화면에 뜬다', checked: false },
      ],
      grounds: [{ id: 'g-1', kind: 'doc', refId: 'd-1', quote: '근거 없이 이어붙이지 않는다.' }],
    },
    // 되뱉기로 버려진 칸 — 「근거 없음」과 다른 사유를 그대로 보여 준다
    { field: 'scope', text: null, reason: 'echo', grounds: [] },
  ],
}

export const splitResult = {
  runId: 'r-210',
  candidates: [
    {
      title: '인용문을 240자에서 자르고 말줄임을 붙인다',
      description: '컨텍스트 패널의 인용문이 문단 전체로 들어와 카드가 화면을 넘긴다. 240자에서 자르고 말줄임표를 붙여 한 화면에 들어오게 한다. 자른 뒤에도 원문 대조가 가능해야 하므로 «원문 보기» 경로는 이 이슈의 범위 밖이다.',
      dod: [
        { id: 'x-1', text: '240자를 넘는 인용문은 말줄임표로 끝난다', checked: false },
        { id: 'x-1b', text: '자른 인용문에 마우스를 올리면 전체가 보인다', checked: false },
      ],
      size: 2, type: 'task',
      grounds: [{ id: 'g-2', kind: 'issue', refId: 'WGL-118', quote: '인용은 원문 그대로여야 한다.' }],
    },
    {
      title: '인용문에서 원본 문서로 이동한다',
      description: '인용만 보고는 앞뒤 맥락을 알 수 없어 사람이 문서를 다시 찾는다. 인용문마다 원본 문서의 그 절로 가는 링크를 붙인다. 문서가 지워졌으면 «사라짐»으로 표시하고 링크를 걸지 않는다.',
      dod: [
        { id: 'x-2', text: '인용문을 누르면 원본 문서의 해당 절이 열린다', checked: false },
        { id: 'x-2b', text: '원본이 사라진 인용문은 «사라짐»으로 보인다', checked: false },
      ],
      size: 3, type: 'task',
      grounds: [{ id: 'g-3', kind: 'doc_section', refId: 'snap-1#s2', quote: '원본으로 가는 경로가 있어야 한다.' }],
    },
  ],
}

/** 이슈 → 하위 이슈 쪼개기. 타입 칸이 없다 — 하위는 타입을 고르지 않는다(R-38). */
export const subtaskSplitResult = {
  runId: 'r-215',
  candidates: [
    {
      title: '인용 길이 상한을 서버 응답에서 자른다',
      description: '컨텍스트 API가 문단 전체를 그대로 실어 보내 화면이 감당하지 못한다. 응답 단계에서 240자로 자르고 잘렸는지 여부를 함께 내려, 화면이 말줄임을 그릴 수 있게 한다. 화면 쪽 표시는 다음 하위 이슈에서 한다.',
      dod: [
        { id: 's-1', text: '240자를 넘는 인용은 truncated=true 와 함께 온다', checked: false },
        { id: 's-2', text: '자르는 위치가 글자 중간이 아니라 어절 경계다', checked: false },
      ],
      size: 2,
      grounds: [{ id: 'g-10', kind: 'user_input', refId: 'i-1', quote: '서버·화면·마이그레이션으로 나눠 주세요.' }],
    },
    {
      title: '잘린 인용에 말줄임과 «원문 보기»를 그린다',
      description: '서버가 내려 준 truncated 를 받아 말줄임표와 «원문 보기» 버튼을 그린다. 누르면 근거 원문이 그 자리에서 펼쳐진다. 문서로 이동하는 것은 이미 있는 근거 칩이 한다 — 여기서는 펼치기만 한다.',
      dod: [
        { id: 's-3', text: '잘린 인용은 말줄임표로 끝나고 «원문 보기»가 붙는다', checked: false },
        { id: 's-4', text: '«원문 보기»를 누르면 전체 인용이 펼쳐진다', checked: false },
      ],
      size: 3,
      grounds: [{ id: 'g-11', kind: 'issue', refId: 'i-1', quote: '인용은 원문 그대로여야 하고, 원본으로 가는 경로가 있어야 한다.' }],
    },
    {
      title: '인용문 240자 상한',
      description: '이미 같은 제목의 하위 이슈가 있습니다.',
      dod: [],
      size: 2,
      grounds: [{ id: 'g-12', kind: 'issue', refId: 'i-1', quote: '인용은 원문 그대로여야 한다.' }],
      duplicateOf: 'WGL-119',
    },
  ],
}

export const runResult = {
  summary: '완료 이슈 16건을 모아 초안을 썼습니다. 평가·해석은 넣지 않았습니다.',
  table: [{ 키: 'WGL-088', 제목: '상태 교체 영향 미리보기' }, { 키: 'WGL-081', 제목: '레일 권한 숨김 수정' }],
  code: '## 0.9.0\n\n- 상태 교체 전 영향 미리보기\n- 레일 권한 숨김 수정',
  grounds: [{ kind: 'issue', refId: 'WGL-088' }, { kind: 'issue', refId: 'WGL-081' }],
  duration: 2140,
}

/**
 * 코딩 세션 한 장 — 시안이 아니라 **실제 답변의 모양**이다.
 * `answer` 본문은 서버가 실제로 저장하는 것과 같은 마크다운이다(굵게·인라인 코드·목록·코드블록).
 */
export const codeSession = {
  id: 'se-1', kind: 'code', epicId: 'ep-1', title: '컨텍스트 패널 인용 표시',
  autoApprove: false, planMode: false, resumeNote: '',
  worktreeBranch: null, worktreePath: null, closedAt: null,
  currentIssueId: 'i-1',
  /** 지금 하는 중인 이슈 — 서버가 키·제목·완료 조건까지 함께 준다. */
  currentIssue: {
    id: 'i-1', key: 'WGL-142', title: '색인 저하 상태를 화면이 말하게', statusId: 'st-2', epicId: 'ep-1',
    dod: [
      { id: 'd1', text: '인덱스가 «저하»여도 문자열 검색이 동작한다', checked: false },
      { id: 'd2', text: '색인 실패 시 원인이 화면에 남는다', checked: false },
      { id: 'd3', text: '상한을 넘으면 잘린 사실을 알린다', checked: false },
      { id: 'd4', text: '팀 문서 컨벤션과 어긋나지 않는다', checked: false },
    ],
  },
}

/** «지금 이 이슈»로 고를 수 있는 것들 — 세션의 경계는 서버가 안다. */
export const codeCandidateIssues = [
  { id: 'i-1', key: 'WGL-142', title: '색인 저하 상태를 화면이 말하게', statusId: 'st-2' },
  { id: 'i-2', key: 'WGL-143', title: '컨텍스트 패널에 인용 붙이기', statusId: 'st-1' },
  { id: 'i-3', key: 'WGL-151', title: '세션 목록을 에픽으로 묶기', statusId: 'st-1' },
]

/** 완료 조건 대조 산출물 — 검증이 통과한 턴 끝에 저절로 붙는다. */
export const codeDodCheck = {
  id: 'ca-3', kind: 'dod_check', accepted: false, grounds: [],
  payload: {
    issueId: 'i-1', issueKey: 'WGL-142', issueTitle: '색인 저하 상태를 화면이 말하게',
    items: [
      { id: 'd1', verdict: 'met', text: '인덱스가 «저하»여도 문자열 검색이 동작한다', why: 'test:e2e «degraded search» 통과했습니다' },
      { id: 'd2', verdict: 'met', text: '색인 실패 시 원인이 화면에 남는다', why: 'code-session.tsx:1028 에 실패 문구를 넣었습니다' },
      { id: 'd3', verdict: 'unmet', text: '상한을 넘으면 잘린 사실을 알린다', why: '서버는 truncated 를 주는데 화면이 읽지 않습니다' },
      { id: 'd4', verdict: 'unknown', text: '팀 문서 컨벤션과 어긋나지 않는다', why: '컨벤션 문서가 맥락에 없습니다' },
    ],
  },
}

/**
 * 이슈에 남길 코멘트 — 제안이다. 세션에서 한 말은 세션 밖에서 안 보인다.
 * 자동 승인이 켜져 있어도 사람이 누른다(기획서 §6.1 «공유 상태 변경»).
 */
export const codeIssueComment = {
  id: 'ca-4', kind: 'issue_comment', accepted: false, grounds: [],
  payload: {
    issueId: 'i-1', issueKey: 'WGL-142', issueTitle: '색인 저하 상태를 화면이 말하게',
    body: '저하 상태에서 문자열 검색으로 내려가게 했습니다. 심볼 검색은 여전히 막힙니다 — 색인이 없으면 답할 수 있는 질문이 아니라서, 화면에서 아예 비활성으로 두었습니다.\n\n상한을 넘겨 잘린 경우는 아직 화면이 말하지 않습니다. 서버는 truncated 를 주고 있어서 붙이기만 하면 됩니다.',
  },
}

/** 상태 이동 — 제안이다. 보드는 팀이 보는 화면이라 AI 가 카드를 옮기지 않는다. */
export const codeIssueTransition = {
  id: 'ca-5', kind: 'issue_transition', accepted: false, grounds: [],
  payload: {
    issueId: 'i-1', issueKey: 'WGL-142', issueTitle: '색인 저하 상태를 화면이 말하게',
    fromStatusId: 'st-2', fromName: '진행 중',
    toStatusId: 'st-3', toName: '리뷰',
    why: 'typecheck·test:e2e 가 통과했고 완료 조건 4개 중 2개가 켜졌습니다 — 남은 둘은 리뷰에서 볼 것들입니다.',
  },
}

/** 서버와 **같은 순서**로 둔다 — `seq: 'desc'`. 픽스처만 오름차순이면 프리뷰가 앱과 반대로 보인다. */
export const codeTurns = [
  { id: 'ct-2', seq: 2, input: '에픽 상태 표만 고쳐 줘', runId: 'cr-2', state: 'done', createdAt: '2026-08-26T01:04:00.000Z' },
  { id: 'ct-1', seq: 1, input: 'README가 최신인지 봐 줘', runId: 'cr-1', state: 'done', createdAt: '2026-08-26T01:00:00.000Z' },
]

const ANSWER_1 = [
  '무엇을 고치고 싶으신지 알려주시겠어요?',
  '',
  'README를 읽어보니 최신 상태와 맞지 않는 곳이 몇 군데 있습니다.',
  '',
  '- **에픽 상태 표** — Epic 1–9만 ✅이고 10–13이 `v1.x`로 되어 있지만, AGENTS.md에 따르면 Epic 14(스킬 레일)·12(코딩 에이전트)·18(Jira 패리티 2차)이 완료됐습니다.',
  '- **검증 섹션** — "247개 단언 / 9 스위트"로 되어 있지만, AGENTS.md는 "16/16 스위트, 326 단언"이라고 적고 있습니다.',
  '',
  '## 고칠 곳',
  '',
  '```ts',
  'const INDEX_STATE_LABEL: Record<string, string> = {',
  "  none: '아직 만들지 않음', building: '만드는 중', ready: '완료',",
  '}',
  '```',
  '',
  '이 중 특정 부분을 고치고 싶으신 건지 알려주시면 그에 맞게 작업하겠습니다.',
].join('\n')

/** 편집 산출물 — **파일 전체**가 온다(서버 `diffLines` 가 안 바뀐 줄까지 실어 보낸다).
    접는 일은 화면의 몫이다. 여기 39줄 중 실제로 바뀐 건 4줄뿐이다. */
export const codeEdit = {
  id: 'ca-2', kind: 'edit', accepted: false, grounds: [],
  payload: {
    path: 'README.md',
    why: '에픽 상태 표와 검증 숫자를 AGENTS.md 기준으로 맞춤',
    impact: { references: 4, tests: 2 },
    lines: [
      {
            kind: "same",
            text: "# Waggle",
            no: 1
      },
      {
            kind: "same",
            text: "",
            no: 2
      },
      {
            kind: "same",
            text: "개발팀용 AI 통합 플랫폼 — 팀이 승인한 문서만 유통하는 팀 컨텍스트 유통망.",
            no: 3
      },
      {
            kind: "same",
            text: "",
            no: 4
      },
      {
            kind: "same",
            text: "## 현재 상태",
            no: 5
      },
      {
            kind: "same",
            text: "",
            no: 6
      },
      {
            kind: "same",
            text: "| 에픽 | FR | 상태 |",
            no: 7
      },
      {
            kind: "same",
            text: "| --- | --- | --- |",
            no: 8
      },
      {
            kind: "same",
            text: "| 1 프로젝트·팀 문서 유통망 | FR-1·2·5 | 완료 |",
            no: 9
      },
      {
            kind: "same",
            text: "| 2 MCP 컨텍스트 서버 | FR-3 | 완료 |",
            no: 10
      },
      {
            kind: "same",
            text: "| 3 스프린트 보드 | FR-6 | 완료 |",
            no: 11
      },
      {
            kind: "same",
            text: "| 4 컨텍스트 | FR-4 | 완료 |",
            no: 12
      },
      {
            kind: "same",
            text: "| 5 캘린더·회의 연동 | FR-11·12 | 완료 |",
            no: 13
      },
      {
            kind: "same",
            text: "| 6 AI 실행 레일 | FR-16 | 완료 |",
            no: 14
      },
      {
            kind: "same",
            text: "| 7 AI 분해·추정 | FR-7·8 | 완료 |",
            no: 15
      },
      {
            kind: "same",
            text: "| 8 비개발자 워크스페이스 | FR-18·19 | 완료 |",
            no: 16
      },
      {
            kind: "same",
            text: "| 9 팀 문서 자연어 질의 | FR-24 | 완료 |",
            no: 17
      },
      {
            kind: "same",
            text: "| 10-13 | FR-9·10·13 | v1.x |",
            no: 18
      },
      {
            kind: "add",
            text: "| 14 스킬 레일 · 12 코딩 에이전트 | FR-26·37 | 완료 |",
            no: 19
      },
      {
            kind: "same",
            text: "",
            no: 20
      },
      {
            kind: "same",
            text: "### AI 없이 되는 것",
            no: 21
      },
      {
            kind: "same",
            text: "",
            no: 22
      },
      {
            kind: "same",
            text: "AI를 꺼도 문서 유통망·보드·번들·캘린더·MCP 배포는 그대로 동작한다.",
            no: 23
      },
      {
            kind: "same",
            text: "AI 계층은 실패할 때 기능을 끄는 대신 저하된 형태로 내려간다.",
            no: 24
      },
      {
            kind: "same",
            text: "",
            no: 25
      },
      {
            kind: "same",
            text: "### 검증",
            no: 26
      },
      {
            kind: "same",
            text: "",
            no: 27
      },
      {
            kind: "same",
            text: "```bash",
            no: 28
      },
      {
            kind: "same",
            text: "pnpm typecheck          # 4 패키지",
            no: 29
      },
      {
            kind: "del",
            text: "pnpm test:e2e           # 247개 단언 / 9 스위트",
            no: 29
      },
      {
            kind: "add",
            text: "pnpm test:e2e           # 326개 단언 / 16 스위트",
            no: 30
      },
      {
            kind: "same",
            text: "```",
            no: 31
      },
      {
            kind: "same",
            text: "",
            no: 32
      },
      {
            kind: "same",
            text: "E2E는 실제 토큰으로 아키텍처 불변식을 실행 가능한 단언으로 검증한다.",
            no: 33
      },
      {
            kind: "same",
            text: "",
            no: 34
      },
      {
            kind: "same",
            text: "### 미해결",
            no: 35
      },
      {
            kind: "same",
            text: "",
            no: 36
      },
      {
            kind: "del",
            text: "- DesktopBridge 타입이 두 곳에 있다 — 계약 패키지로 합쳐야 한다.",
            no: 36
      },
      {
            kind: "same",
            text: "- 포트를 세 곳이 따로 알고 있다.",
            no: 37
      }
],
  },
}

export const codeRuns: Record<string, unknown> = {
  'cr-1': {
    id: 'cr-1', kind: 'session_turn', state: 'done', terminalReason: null,
    steps: [
      { id: 'cs-1', seq: 1, kind: 'read', label: 'README.md 읽음 (218줄)', state: 'done', detail: null },
      { id: 'cs-2', seq: 2, kind: 'read', label: 'AGENTS.md 읽음 (96줄)', state: 'done', detail: null },
    ],
    artifacts: [{ id: 'ca-1', kind: 'answer', payload: { text: ANSWER_1 }, accepted: false, grounds: [] }, codeEdit, codeDodCheck, codeIssueComment, codeIssueTransition],
  },
  'cr-2': {
    id: 'cr-2', kind: 'session_turn', state: 'running', terminalReason: null,
    steps: [{ id: 'cs-3', seq: 1, kind: 'read', label: 'README.md 에픽 표 찾는 중', state: 'running', detail: null }],
    artifacts: [],
  },
}

export const codeContext = {
  docs: [{ id: 'd-1', kind: 'team' }, { id: 'd-2', kind: 'team' }],
  issues: [{ id: 'i-1' }], comments: [{ id: 'c-1' }], notes: [], conventions: [{ rule: 'default export 를 쓰지 않는다' }],
  codeIndex: { state: 'ready', symbolCount: 4812, fileCount: 316 },
}
export const codeIndexStatus = { state: 'ready', symbolCount: 4812, fileCount: 316, rootPath: '~/work/waggle' }
export const codeGrants = [
  { id: 'g-1', path: '/Users/chsong/work/waggle', mode: 'write' as const, tier: 'work', grantedAt: '2026-08-25T09:00:00.000Z', revokedAt: null },
]
export const codeCheckpoints = [
  { id: 'cp-1', turnId: 'ct-1', files: ['README.md'], restorable: true, revertedAt: null, createdAt: '2026-08-26T01:03:00.000Z' },
]
export const codeProcesses = [
  { id: 'pr-1', command: 'pnpm --filter @waggle/ui dev', state: 'running', startedAt: '2026-08-26T00:40:00.000Z', stoppedAt: null, pid: 12924, uptimeMs: 1_500_000, output: 'VITE ready in 412 ms\n  ➜  Local: http://localhost:5273/' },
]
export const codeProgress = { path: '.waggle/PROGRESS.md', content: '', hasProgress: false }

/** 인계 초안(R-143) — 서버가 기록에서 지은 글 그대로다(`code-session/handoff.ts`). */
export const codeHandoff = {
  text: [
    '## 인계 — 컨텍스트 패널 근거 인용',
    '',
    '**요청한 것**',
    '1. 컨텍스트 패널에 근거 인용문을 한 줄로 보여 줘',
    '2. 인용문이 길면 두 줄에서 자르고 전체는 툴팁으로',
    '',
    '**반영한 파일** 2개',
    '- `packages/ui/src/screens/code-session.tsx`',
    '- `packages/ui/src/components/session-frame.tsx`',
    '',
    '**돌린 명령**',
    '- `pnpm --filter @waggle/ui typecheck` → 종료 코드 0',
    '',
    '**남은 것**',
    '- 아직 반영하지 않은 변경 — `packages/ui/e2e/code-session.spec.ts`',
  ].join('\n'),
  issue: { id: 'i-1', key: 'WGL-118', title: '세션 컨텍스트 패널 근거 인용 표시' },
}

/** 문서 세션 한 장 — 산출물 본문도 마크다운이다(코딩 세션과 같은 렌더러를 쓴다). */
export const docSession = {
  id: 'gs-1', kind: 'doc', title: '스프린트 24 회고 초안', closedAt: null, createdAt: '2026-08-26T00:30:00.000Z',
  // 코드 저장소가 연결돼 있다 — «맥락» 판에 «코드 저장소도 읽기» 가 선다(R-140)
  codeRepos: ['acme/waggle-app'], readCode: false,
  turns: [
    { id: 'gt-1', seq: 1, input: '스프린트 24 회고 초안 잡아 줘', runId: 'gr-1', state: 'done', createdAt: '2026-08-26T00:31:00.000Z' },
  ],
}

export const docRun = {
  id: 'gr-1', state: 'done', terminalReason: null,
  steps: [
    { id: 'gs-s1', seq: 1, kind: 'read', label: '스프린트 24 이슈 34건 읽음', state: 'done', detail: null },
    { id: 'gs-s2', seq: 2, kind: 'compute', label: '번다운 계산', state: 'done', detail: null },
  ],
  artifacts: [{
    id: 'ga-1', kind: 'note', accepted: false,
    payload: {
      title: '스프린트 24 회고 초안',
      text: [
        '## 무엇이 있었나',
        '',
        '스프린트 24는 **34포인트로 시작해 19포인트를 끝냈습니다.** 도중에 8포인트가 추가됐습니다.',
        '',
        '| 항목 | 계획 | 실제 |',
        '| --- | --- | --- |',
        '| 포인트 | 34 | 19 |',
        '| 이슈 | 12 | 8 |',
        '',
        '- `검토` 상태가 08-16에 새로 생기면서 흐름이 한 칸 길어졌습니다.',
        '  - 그 뒤 이슈 5건이 이 칸에서 이틀 이상 머물렀습니다.',
        '- 스프린트 중 추가된 8포인트는 전부 한 에픽에서 왔습니다.',
        '',
        '> 다음 스프린트에서는 «검토» 담당을 미리 정해 두는 것을 제안합니다.',
      ].join('\n'),
      code: "rows = issues.filter(i => i.sprint == 24)\nprint(sum(r.size for r in rows))",
    },
    grounds: [{ id: 'gg-1', kind: 'issue', refId: 'WGL-088', quote: 'WGL-088' }],
  }],
}

/** 내 설정 — 알림 구독. 서버(`AuthService.notifications`)와 같은 모양이다. */
export const notifications = {
  subscriptions: [
    { event: 'issue.assigned', enabled: true, blockedByScheme: false },
    { event: 'issue.transitioned', enabled: true, blockedByScheme: false },
    { event: 'issue.commented', enabled: true, blockedByScheme: true },
    { event: 'doc.promoted', enabled: true, blockedByScheme: false },
    { event: 'approval.created', enabled: true, blockedByScheme: false },
  ],
}

/** 내 설정 — 내 AI 키. 기본값은 가리지 않는다(비밀이 아니다). */
export const llmKey = { source: 'default', value: 'chsong-waggle', masked: 'chsong-waggle' }

/**
 * 프로젝트 설정 «코드 저장소» 탭 — 연결 둘. 하나는 방금 맞췄고, 하나는 토큰이 거절돼 사유가 서 있다
 * (못 맞춘 줄이 어떻게 보이는지가 이 탭에서 가장 자주 보게 될 «이상한 상태» 다).
 */
/** 스탠드업 초안(R-147) — 기록에서 뽑은 것. 나만 본다. */
export const standup = {
  date: '2026-11-11', since: '2026-11-10', sinceLabel: '어제',
  did: [
    { tag: 'done', issueKey: 'WGL-112', title: '검색 결과 줄 세우기', note: '' },
    { tag: 'progress', issueKey: 'WGL-118', title: '세션 컨텍스트 패널 근거 인용 표시', note: '코딩 세션 요청 4번' },
    { tag: 'merged', issueKey: 'WGL-112', title: '검색 결과 줄 세우기', note: 'PR #214' },
  ],
  today: [
    { issueKey: 'WGL-118', title: '세션 컨텍스트 패널 근거 인용 표시', note: '진행 중' },
    { issueKey: 'WGL-121', title: '근거 칩 낭독 이름', note: '할 일' },
  ],
  blocked: [
    { issueKey: 'WGL-97', title: '첨부 요약 재시도', note: '기한이 2일 지났습니다' },
  ],
  text: [
    '어제 한 일', '- 끝냄 WGL-112 검색 결과 줄 세우기', '- 진행 WGL-118 세션 컨텍스트 패널 근거 인용 표시 — 코딩 세션 요청 4번', '- 머지 WGL-112 검색 결과 줄 세우기 — PR #214', '',
    '오늘 할 일', '- WGL-118 세션 컨텍스트 패널 근거 인용 표시 — 진행 중', '- WGL-121 근거 칩 낭독 이름 — 할 일', '',
    '막힌 것', '- WGL-97 첨부 요약 재시도 — 기한이 2일 지났습니다',
  ].join('\n'),
  channels: [{ id: 'mc-1', name: '#dev-waggle', provider: 'slack' }],
}

/** 오류 추적 연동(R-146) — 받기만 한다. 비밀 값은 만들 때 한 번만 내려온다. */
export const errorSources = [
  {
    id: 'es-1', provider: 'sentry', name: '운영 Sentry', hookPath: '/api/hooks/errors/pr3v13w-h00k-1d',
    minLevel: 'error', enabled: true, groups: 7,
    lastEventAt: '2026-11-10T22:41:00.000Z', lastError: null, createdAt: '2026-11-02T01:00:00.000Z',
  },
]

/** 이슈 한 장의 «오류» 절 — 이 이슈가 된 오류 묶음. */
export const issueErrors = {
  errors: [
    {
      id: 'eg-1', source: { name: '운영 Sentry', provider: 'sentry' },
      title: "TypeError: Cannot read properties of undefined (reading 'quote')", level: 'error',
      culprit: 'ContextPanel(packages/ui/src/screens/code-session.tsx)', environment: 'production',
      url: 'https://sentry.example/issues/4501/', count: 14,
      firstSeenAt: '2026-11-08T03:12:00.000Z', lastSeenAt: '2026-11-10T22:41:00.000Z', regressedAt: null,
    },
  ],
}

/** 메신저 연동(R-145) — 주소는 내려오지 않는다(호스트와 끝 네 글자뿐). */
export const messengerChannels = [
  {
    id: 'mc-1', provider: 'slack', name: '#dev-waggle', urlHint: 'hooks.slack.com/****x9Qz',
    events: ['issue.created', 'issue.done', 'standup'], enabled: true,
    lastOkAt: '2026-11-10T08:12:00.000Z', lastError: null, createdAt: '2026-11-04T01:00:00.000Z',
  },
  {
    id: 'mc-2', provider: 'teams', name: '개발 › 일반', urlHint: 'prod-12.koreacentral.logic.azure.com/****a1b2',
    events: ['issue.transitioned'], enabled: true,
    lastOkAt: null, lastError: '채팅방의 웹훅을 찾지 못했습니다 (HTTP 404) — 주소가 바뀌었거나 지워졌습니다.', createdAt: '2026-11-09T05:30:00.000Z',
  },
]

/** 팀 컨벤션(R-144) — 프로젝트 설정 «팀 컨벤션» 탭. 후보는 제안한 사람이 다듬은 문장과 세션 수뿐이다. */
export const projectConventions = {
  rules: [
    { id: 'cv-1', rule: 'default export 를 쓰지 않는다', source: 'manual', createdBy: { id: 'u-2', name: '박팀장' }, createdAt: '2026-11-03T02:10:00.000Z' },
    { id: 'cv-2', rule: '에러 메시지는 한국어로 쓴다', source: 'correction', createdBy: { id: 'u-2', name: '박팀장' }, createdAt: '2026-11-08T06:40:00.000Z' },
  ],
  candidates: [
    { id: 'cc-9', rule: '상태 이름을 코드에 적지 않는다 — 프로젝트 설정에서 읽는다', sessions: 3, proposedBy: { id: 'u-1', name: '김지원' }, proposedAt: '2026-11-10T05:20:00.000Z' },
  ],
  canEdit: true,
}

/** 내 설정 «컨벤션 후보» — 내가 여러 세션에서 되풀이한 말. 나만 본다. */
export const myConventionCandidates = [
  {
    id: 'cc-1', rule: 'any 말고 unknown 으로 받아서 좁혀', state: 'suggested', sessions: 2,
    evidence: [
      { sessionId: 's-1', sessionTitle: '컨텍스트 패널 근거 인용', text: 'any 쓰지 말고 unknown 으로 받아', at: '2026-11-06T01:10:00.000Z' },
      { sessionId: 's-3', sessionTitle: '검색 결과 줄 세우기', text: 'any 말고 unknown 으로 받아서 좁혀', at: '2026-11-09T04:30:00.000Z' },
    ],
    createdAt: '2026-11-09T04:30:05.000Z', proposedAt: null,
  },
  {
    id: 'cc-9', rule: '상태 이름을 코드에 적지 않는다 — 프로젝트 설정에서 읽는다', state: 'proposed', sessions: 3,
    evidence: [], createdAt: '2026-11-07T02:00:00.000Z', proposedAt: '2026-11-10T05:20:00.000Z',
  },
]

export const repoConnections = [
  {
    id: 'repo-1', provider: 'github', baseUrl: 'https://api.github.com', repo: 'acme/waggle-app', defaultBranch: 'main',
    onOpen: { kind: 'auto' }, onMerge: { kind: 'auto' },
    syncState: 'idle', syncedAt: '2026-08-21T05:02:00.000Z', lastError: null,
    hookPath: '/api/hooks/repo/preview-hook-1', hookSeenAt: '2026-08-21T04:58:00.000Z', createdAt: '2026-08-10T01:00:00.000Z',
  },
  {
    id: 'repo-2', provider: 'gitlab', baseUrl: 'https://gitlab.사내', repo: 'platform/infra/deploy', defaultBranch: 'master',
    onOpen: { kind: 'auto' }, onMerge: { kind: 'off' },
    syncState: 'idle', syncedAt: '2026-08-19T09:00:00.000Z',
    lastError: '저장소가 토큰을 받아 주지 않았습니다(401) — 토큰을 확인하세요.',
    hookPath: '/api/hooks/repo/preview-hook-2', hookSeenAt: null, createdAt: '2026-08-12T01:00:00.000Z',
  },
]

/** 이슈 한 장의 «개발» 절 — PR 둘(머지된 것 · 검사가 실패한 열린 것) · 브랜치 · 커밋. 옮기지 못한 사유 한 줄. */
export const issueCodeRefs = {
  connected: true,
  refs: [
    {
      id: 'ref-1', kind: 'change', provider: 'github', label: 'PR #131', title: '로그인 실패 문구',
      url: 'https://github.com/acme/waggle-app/pull/131', state: 'open', draft: false, checks: 'failure',
      branch: 'fix/wgl-142-copy', author: 'lee', at: '2026-08-21T03:10:00.000Z', via: 'branch', moveNote: null,
      // 팀 문서에 비춰 본 결과 — 지적마다 근거(팀 문서의 절)가 붙는다
      review: {
        runId: 'run-review-1', at: '2026-08-21T03:20:00.000Z', headSha: 'sha-131', outdated: false,
        summary: '실패 문구는 «세션 재개 규칙» 의 근거 표기와 어긋나는 곳이 한 군데 있습니다.',
        findings: [{
          path: 'packages/ui/src/screens/entry.tsx', line: 42, severity: 'must',
          comment: '근거 없이 이어 붙인 문구입니다 — 문서는 근거 없이 이어붙이지 않는다고 적고 있습니다.',
          grounds: [{ id: 'pg-1', kind: 'doc_section', refId: 'ds-1#s1', quote: '재개 시 이전 턴의 근거 목록을 그대로 잇는다.\n근거 없이 이어붙이지 않는다.', label: '세션 재개 규칙 › 재개 규칙' }],
        }],
        dropped: 1, reason: null, partial: false, skipped: [],
      },
    },
    {
      id: 'ref-2', kind: 'change', provider: 'github', label: 'PR #128', title: 'WGL-142 로그인 폼 검증 추가',
      url: 'https://github.com/acme/waggle-app/pull/128', state: 'merged', draft: false, checks: 'success',
      branch: 'feature/wgl-142-login', author: 'kim', at: '2026-08-20T08:40:00.000Z', via: 'title',
      moveNote: '«완료» 로 옮기지 못했습니다 — 같은 이슈의 다른 PR 이 아직 열려 있습니다.', review: null,
    },
    {
      id: 'ref-3', kind: 'branch', provider: 'github', label: 'feature/wgl-142-login', title: 'feature/wgl-142-login',
      url: 'https://github.com/acme/waggle-app/tree/feature/wgl-142-login', state: null, draft: false, checks: null,
      branch: 'feature/wgl-142-login', author: null, at: '2026-08-19T02:00:00.000Z', via: 'branch', moveNote: null, review: null,
    },
    {
      id: 'ref-4', kind: 'commit', provider: 'github', label: 'a1b2c3d', title: 'WGL-142 검증 규칙 정리',
      url: 'https://github.com/acme/waggle-app/commit/a1b2c3d', state: null, draft: false, checks: null,
      branch: null, author: 'kim', at: '2026-08-20T07:55:00.000Z', via: 'commit', moveNote: null, review: null,
    },
  ],
}

/** 내 설정·프로젝트 설정이 함께 쓰는 MCP 서버 목록. */
export const mcpServers = [
  {
    id: 'mcp-1', name: 'wiki', transport: 'http', url: 'https://mcp.사내/wiki',
    command: '', args: [], headerKeys: ['authorization'], envKeys: [],
    enabled: true, autoApprove: true, managed: false,
  },
  {
    id: 'mcp-2', name: 'filesystem', transport: 'stdio', url: '',
    command: 'npx', args: ['-y', '@modelcontextprotocol/server-filesystem', '.'],
    headerKeys: [], envKeys: [], enabled: false, autoApprove: false, managed: false,
  },
  {
    id: 'mcp-3', name: 'sentry', transport: 'http', url: 'https://mcp.sentry.io',
    command: '', args: [], headerKeys: ['authorization'], envKeys: [],
    enabled: true, autoApprove: false, managed: true,
  },
]

/* ── 프로젝트 설정 탭 · 조직 설정 ─────────────────────────────────
 *
 * 탭마다 자기 데이터를 자기가 읽는다(`project-settings.tsx`). 여기가 비어 있으면
 * 그 탭은 프리뷰에서 **빨간 띠 한 줄**로만 보인다 — 시안 검토가 안 된다.
 * 모양은 서버가 실제로 돌려주는 것과 같게 둔다.
 */

/** `GET /api/projects/:id/permission-scheme` — `OperationService.getPermissionScheme` */
export const permissionScheme = {
  grants: {
    issue_create: ['admin', 'lead', 'member'],
    issue_edit: ['admin', 'lead', 'member'],
    issue_delete: ['admin', 'lead'],
    issue_transition: ['admin', 'lead', 'member'],
    comment_create: ['admin', 'lead', 'member'],
    sprint_manage: ['admin', 'lead'],
    workflow_edit: ['admin', 'lead'],
    board_config: ['admin', 'lead'],
    doc_approve: ['admin', 'lead'],
    release_manage: ['admin', 'lead'],
  },
}

/** `GET /api/projects/:id/notification-scheme` */
export const notificationScheme = {
  routes: {
    'issue.created': ['lead'],
    'issue.transitioned': ['assignee', 'reporter', 'watchers'],
    'issue.commented': ['assignee', 'reporter', 'mentioned'],
    'issue.assigned': ['assignee'],
    'issue.due': ['assignee', 'lead'],
    'doc.promotion_requested': ['lead'],
    'doc.promoted': ['reporter'],
    'run.finished': ['assignee'],
  },
}

export const issueTypes = [
  { id: 'it-1', key: 'story', name: '스토리', level: 'standard', icon: '◆', active: true, builtin: true },
  { id: 'it-2', key: 'task', name: '태스크', level: 'standard', icon: '■', active: true, builtin: true },
  { id: 'it-3', key: 'bug', name: '버그', level: 'standard', icon: '●', active: true, builtin: true },
  { id: 'it-4', key: 'subtask', name: '하위 이슈', level: 'subtask', icon: '▸', active: true, builtin: true },
  { id: 'it-5', key: 'spike', name: '스파이크', level: 'standard', icon: '✦', active: false, builtin: false },
]

export const customFields = [
  { id: 'cf-1', name: '영향 범위', kind: 'select', options: ['화면', '서버', '둘 다'], required: false, appliesTo: ['bug'] },
  { id: 'cf-2', name: '재현 경로', kind: 'textarea', options: [], required: true, appliesTo: ['bug'] },
]

export const boardConfig = {
  swimlaneBy: 'epic',
  wipLimits: { 'st-2': 3 },
  quickFilters: [],
  cardFields: ['type', 'assignee', 'epic', 'due', 'size', 'priority'],
  version: 3,
}

export const components = [
  { id: 'cp-1', name: '세션', descript: '코딩·문서 세션 전반', defaultAssignee: 'u-1' },
  { id: 'cp-2', name: '보드', descript: '보드와 백로그', defaultAssignee: null },
]

export const rules = [
  {
    id: 'ru-1', name: '버그는 최고 우선순위로', enabled: true,
    trigger: { kind: 'issue.created' }, actions: [{ kind: 'set_field' }], _count: { executions: 7 },
  },
  {
    id: 'ru-2', name: '담당 없으면 코멘트', enabled: false,
    trigger: { kind: 'issue.transitioned' }, actions: [{ kind: 'comment' }], _count: { executions: 0 },
  },
]

export const ruleRuns = [
  { id: 'rr-1', result: 'ok', durationMs: 42, detail: { applied: ['priority → 최고'] }, createdAt: '2026-08-21T08:00:00.000Z' },
  { id: 'rr-2', result: 'loop_blocked', durationMs: 3, detail: { note: '같은 규칙이 자기 변경에 다시 반응했습니다' }, createdAt: '2026-08-20T11:20:00.000Z' },
  { id: 'rr-3', result: 'failed', durationMs: 120, detail: { error: '담당자 후보를 찾지 못했습니다' }, createdAt: '2026-08-19T04:10:00.000Z' },
]

/** `GET /api/projects/:id/screens/:typeKey` — 화면 배치. */
export const screenLayout = {
  typeKey: 'task',
  layout: [
    { key: 'title', hidden: false },
    { key: 'description', hidden: false },
    { key: 'dod', hidden: false },
    { key: 'size', hidden: false },
    { key: 'labels', hidden: true },
    { key: 'attachments', hidden: false },
  ],
}

/** `GET /api/admin/llm-status` — 값은 보여 주기만 한다(A-18). */
export const llmStatus = {
  baseUrl: 'http://llm.사내:8000/v1',
  hasApiKey: true,
  modelCode: 'qwen2.5-coder-32b',
  modelText: 'qwen2.5-72b-instruct',
  maxTokens: 4096,
  contextTokens: 32_768,
  reachable: true,
  latencyMs: 38,
  vision: 'auto' as const,
  visionMaxImages: 4,
}

/** 이슈 목록의 저장한 조건. */
export const savedFilters = [
  { id: 'sf-1', name: '내 미완료', where: null, shared: false, ownerId: 'u-1', subscribed: false },
  { id: 'sf-2', name: '이번 스프린트 버그', where: null, shared: true, ownerId: 'u-2', subscribed: true },
]
