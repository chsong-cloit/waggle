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

export const me = {
  user: { id: 'u-1', name: '송찬흠', loginId: 'chsong', role: 'admin', email: 'chsong@waggle.dev' },
  team: { id: 't-1', name: '플랫폼팀' },
  aiConnected: true,
  permissions: ['project.admin', 'skill.publish', 'issue.write'],
  projectId: 'p-1',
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
  sprint: { id: 'sp-24', name: '스프린트 24', endsOn: '2026-08-26', daysLeft: 5, sizeCommitted: 34, sizeDone: 19 },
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
  { id: 'i-1', key: 'WGL-118', type: 'task', level: 'standard', title: '세션 컨텍스트 패널 근거 인용 표시', statusId: 'st-2', assigneeId: 'u-1', priority: 'high', size: 5, sprintId: 'sp-24', epicId: 'ep-1', version: 3 },
  { id: 'i-2', key: 'WGL-121', type: 'bug', level: 'standard', title: '승인 대기 인라인 처리 연결', statusId: 'st-1', assigneeId: 'u-1', priority: 'highest', size: 3, sprintId: 'sp-24', epicId: 'ep-1', version: 1 },
  { id: 'i-3', key: 'WGL-104', type: 'task', level: 'standard', title: '워크플로 편집기 고립 상태 경고', statusId: 'st-2', assigneeId: 'u-1', priority: 'normal', size: 8, sprintId: 'sp-24', epicId: 'ep-2', version: 5 },
  { id: 'i-4', key: 'WGL-097', type: 'task', level: 'standard', title: '문서 승격 이력 스냅샷 비교', statusId: 'st-3', assigneeId: 'u-2', priority: 'normal', size: 5, sprintId: 'sp-24', epicId: 'ep-3', version: 2 },
  { id: 'i-5', key: 'WGL-093', type: 'subtask', level: 'subtask', title: '스냅샷 diff 렌더러 분리', statusId: 'st-3', assigneeId: 'u-2', priority: 'low', size: 2, sprintId: 'sp-24', epicId: 'ep-3', version: 1 },
  { id: 'i-6', key: 'WGL-088', type: 'task', level: 'standard', title: '상태 교체 영향 미리보기', statusId: 'st-4', assigneeId: 'u-3', priority: 'high', size: 8, sprintId: 'sp-23', epicId: 'ep-2', version: 7 },
  { id: 'i-7', key: 'WGL-081', type: 'bug', level: 'standard', title: '레일 권한 숨김이 새로고침 후 되돌아옴', statusId: 'st-4', assigneeId: 'u-3', priority: 'normal', size: 1, sprintId: 'sp-23', epicId: null, version: 2 },
  { id: 'i-8', key: 'WGL-076', type: 'task', level: 'standard', title: '감사 로그 대상 종류 필터', statusId: 'st-1', assigneeId: null, priority: 'low', size: 3, sprintId: null, epicId: null, version: 1 },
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
  sprintId: 'sp-24', priority: 'high', size: 5, labels: ['세션', '신뢰도'],
  startsOn: '2026-08-18', dueOn: '2026-08-22', version: 3,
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
  { id: 'sp-23', name: '스프린트 23', goal: '', state: 'closed', startsOn: '2026-07-29', endsOn: '2026-08-11', version: 9 },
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
  { id: 'b-1', key: 'WGL-151', title: '인덱스 설계', typeKey: 'task', statusId: 'st-1', assigneeId: 'u-2', epicId: 'ep-1', size: 8, priority: 'high', rank: 1, version: 1 },
  { id: 'b-2', key: 'WGL-155', title: '캐시 정리 주기', typeKey: 'task', statusId: 'st-1', assigneeId: null, epicId: 'ep-1', size: 3, priority: 'normal', rank: 2, version: 1 },
  { id: 'b-3', key: 'WGL-160', title: '담당 없는 완료 후속', typeKey: 'bug', statusId: 'st-1', assigneeId: null, epicId: 'ep-2', size: null, priority: 'low', rank: 3, version: 2 },
  { id: 'b-4', key: 'WGL-162', title: '리포트 축 정리', typeKey: 'story', statusId: 'st-1', assigneeId: 'u-1', epicId: 'ep-3', size: 5, priority: 'normal', rank: 4, version: 1 },
]

export const sprintIssues: Record<string, typeof backlogRows> = {
  'sp-24': [
    { id: 'i-1', key: 'WGL-118', title: '세션 컨텍스트 패널 근거 인용 표시', typeKey: 'task', statusId: 'st-2', assigneeId: 'u-1', epicId: 'ep-1', size: 5, priority: 'high', rank: 1, version: 3 },
    { id: 'i-2', key: 'WGL-121', title: '승인 대기 인라인 처리 연결', typeKey: 'bug', statusId: 'st-1', assigneeId: 'u-1', epicId: 'ep-1', size: 3, priority: 'highest', rank: 2, version: 1 },
    { id: 'i-4', key: 'WGL-097', title: '문서 승격 이력 스냅샷 비교', typeKey: 'task', statusId: 'st-4', assigneeId: 'u-2', epicId: 'ep-3', size: 5, priority: 'normal', rank: 3, version: 2 },
  ],
  'sp-25': [
    { id: 'i-3', key: 'WGL-104', title: '워크플로 편집기 고립 상태 경고', typeKey: 'task', statusId: 'st-1', assigneeId: 'u-1', epicId: 'ep-2', size: 8, priority: 'normal', rank: 1, version: 5 },
  ],
}

export const capacity: Record<string, unknown> = {
  'sp-24': { sprintId: 'sp-24', totalSize: 13, issueCount: 3, counted: 3, pastThroughput: [{ sprint: '스프린트 23', count: 17 }, { sprint: '스프린트 22', count: 15 }], avgThroughput: 16 },
  'sp-25': { sprintId: 'sp-25', totalSize: 8, issueCount: 1, counted: 1, pastThroughput: [{ sprint: '스프린트 23', count: 17 }], avgThroughput: 17 },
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
        priority: i.priority, size: i.size, dueOn: null,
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
  { id: 'se-1', kind: 'code', title: '컨텍스트 패널 인용 표시', epicId: 'ep-1', closedAt: null },
  { id: 'se-2', kind: 'code', title: '상태 교체 영향 계산', epicId: 'ep-2', closedAt: null },
  { id: 'se-3', kind: 'code', title: '레일 권한 숨김 원인 추적', epicId: 'ep-1', closedAt: '2026-08-19T09:00:00.000Z' },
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
export const skills = [
  {
    id: 's-1', name: '에픽 쪼개기', description: '에픽 본문과 팀 문서에서 후보 이슈를 뽑는다', scope: 'common' as const,
    version: 4, runCount: 62, updatedAt: '2026-08-18T04:00:00.000Z',
    steps: [
      { id: 'sp-1', name: '근거 수집', inputs: [{ name: 'epicId', type: 'id' }], grounds: [{ kind: 'doc', refId: 'd-1' }], validate: '팀 문서 1건 이상' },
      { id: 'sp-2', name: '후보 생성', inputs: [{ name: 'maxCount', type: 'number' }], grounds: [], askPoint: '몇 개까지 쪼갤까요?' },
    ],
  },
  {
    id: 's-2', name: '릴리스 노트 초안', description: '완료 이슈만 모아 사실 위주 초안을 쓴다', scope: 'common' as const,
    version: 2, runCount: 18, updatedAt: '2026-08-16T02:30:00.000Z',
    steps: [{ id: 'sp-3', name: '대상 버전 확인', inputs: [{ name: 'releaseId', type: 'id' }], grounds: [], askPoint: '어느 버전인가요?' }],
  },
  {
    id: 's-3', name: '내 회고 메모', description: '내 이슈 이동 기록만 모은다', scope: 'personal' as const,
    version: 1, runCount: 3, updatedAt: '2026-08-11T11:20:00.000Z',
    steps: [{ id: 'sp-4', name: '이동 기록 수집', inputs: [], grounds: [] }],
  },
]

export const docs = [
  { id: 'd-1', title: '세션 재개 규칙', state: 'team' as const, epicId: 'ep-1', updatedAt: '2026-08-19T06:00:00.000Z', body: '재개 시 이전 턴의 근거 목록을 그대로 잇는다.\n근거 없이 이어붙이지 않는다.\n\n## 예외\n체크포인트로 되돌린 경우 되돌린 지점의 근거를 쓴다.' },
  { id: 'd-2', title: '상태 교체 안전 절차', state: 'review' as const, epicId: 'ep-2', updatedAt: '2026-08-20T23:40:00.000Z', body: '상태를 지우기 전에 영향 미리보기를 본다.\n고립 이슈가 1건이라도 있으면 교체를 막는다.' },
  { id: 'd-3', title: '내 디버깅 메모', state: 'personal' as const, epicId: null, updatedAt: '2026-08-21T07:30:00.000Z', body: '레일 권한 숨김이 새로고침 후 되돌아오는 건 bootstrap이 /api/me보다 먼저 렌더하기 때문.' },
]

export const docSnapshots = [
  { id: 'ds-1', approvedAt: '2026-08-19T06:00:00.000Z', approverName: '박서윤', body: '재개 시 이전 턴의 근거 목록을 그대로 잇는다.' },
  { id: 'ds-2', approvedAt: '2026-08-14T03:00:00.000Z', approverName: '김도현', body: '재개 시 근거를 다시 모은다.' },
]

export const reports: Record<string, unknown> = {
  burndown: { total: 34, done: 19, remaining: 15 },
  throughput: {
    byDay: [
      { date: '08-15', count: 2 }, { date: '08-16', count: 5 }, { date: '08-17', count: 0 },
      { date: '08-18', count: 4 }, { date: '08-19', count: 6 }, { date: '08-20', count: 3 },
    ],
  },
  cfd: { points: Array.from({ length: 12 }, (_, i) => ({ date: `08-${10 + i}`, todo: 12 - i, doing: 4, done: i })) },
  control: { average: 3.4, p50: 2, p90: 7 },
  epic: { items: [{ name: '세션 신뢰도', done: 7, total: 12 }, { name: '프로젝트 설정', done: 9, total: 11 }, { name: '지식 승격 흐름', done: 0, total: 8 }] },
  version: { items: [{ name: '0.9.0', done: 16, total: 24 }, { name: '1.0.0', done: 0, total: 18 }] },
  sprint: { items: [{ name: '스프린트 23', done: 21, total: 24 }, { name: '스프린트 24', done: 19, total: 34 }] },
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
  { id: 'rel-1', name: '0.9.0', state: 'in_progress' as const, releasedAt: null, description: '세션 근거 표시와 상태 교체 안전 장치', issueCount: 24 },
  { id: 'rel-2', name: '0.8.2', state: 'released' as const, releasedAt: '2026-08-07T08:00:00.000Z', description: '보드 스윔레인 성능', issueCount: 11 },
  { id: 'rel-3', name: '1.0.0', state: 'planned' as const, releasedAt: null, description: '지식 승격 흐름 완성', issueCount: 0 },
]

export const releaseCandidates = [
  { id: 'i-6', key: 'WGL-088', title: '상태 교체 영향 미리보기', statusCategory: 'done', alreadyInRelease: null },
  { id: 'i-7', key: 'WGL-081', title: '레일 권한 숨김이 새로고침 후 되돌아옴', statusCategory: 'done', alreadyInRelease: null },
  { id: 'i-4', key: 'WGL-097', title: '문서 승격 이력 스냅샷 비교', statusCategory: 'doing', alreadyInRelease: '0.8.2' },
]

// kind·state 는 `schema.prisma#Run`(789·794행)의 값만 쓴다.
// 6개 상태 중 5개를 깔아 배지가 전부 다르게 보이는지 시안에서 확인한다.
export const runs = [
  { id: 'r-208', kind: 'split', state: 'done', startedAt: '2026-08-20T18:20:00.000Z', endedAt: '2026-08-20T18:22:10.000Z', ownerId: 'u-1', ownerName: '송찬흠', artifactCount: 5 },
  { id: 'r-207', kind: 'epic_draft', state: 'failed', startedAt: '2026-08-20T14:02:00.000Z', endedAt: '2026-08-20T14:02:31.000Z', ownerId: 'u-2', ownerName: '박서윤', artifactCount: 0 },
  { id: 'r-206', kind: 'session_turn', state: 'running', startedAt: NOW, endedAt: null, ownerId: 'u-1', ownerName: '송찬흠', artifactCount: 2 },
  { id: 'r-204', kind: 'retro', state: 'awaiting', startedAt: '2026-08-20T09:00:00.000Z', endedAt: null, ownerId: 'u-2', ownerName: '박서윤', artifactCount: 1 },
  { id: 'r-205', kind: 'notes', state: 'cancelled', startedAt: '2026-08-19T02:00:00.000Z', endedAt: '2026-08-19T02:00:40.000Z', ownerId: 'u-3', ownerName: '김도현', artifactCount: 0 },
]

export const runDetail = {
  id: 'r-208', kind: 'split', state: 'done',
  startedAt: '2026-08-20T18:20:00.000Z', endedAt: '2026-08-20T18:22:10.000Z', ownerName: '송찬흠',
  steps: [
    { id: 'rs-1', kind: 'step', state: 'done', input: 'epicId=ep-1', output: '팀 문서 3건 · 이슈 12건', grounds: [{ kind: 'doc', refId: 'd-1', quote: '재개 시 이전 턴의 근거 목록을 그대로 잇는다.' }] },
    { id: 'rs-2', kind: 'fanout', state: 'done', input: 'maxCount=5', output: '후보 5건', grounds: [{ kind: 'issue', refId: 'WGL-118', quote: '인용은 원문 그대로여야 한다.' }] },
    { id: 'rs-3', kind: 'check', state: 'done', input: '중복 검사', output: '중복 1건 제외', grounds: [{ kind: 'issue', refId: 'WGL-097', quote: '이미 같은 제목이 있다.' }] },
  ],
  artifacts: [
    { id: 'ar-1', kind: 'issue_candidate', payload: { title: '인용문 240자 상한', size: 2 }, grounds: [{ kind: 'issue', refId: 'WGL-118' }] },
    { id: 'ar-2', kind: 'issue_candidate', payload: { title: '«원문 보기» 링크', size: 3 }, grounds: [{ kind: 'doc', refId: 'd-1' }] },
  ],
}

export const audit = [
  { id: 'au-1', actorName: '송찬흠', action: 'skill.publish', targetKind: 'skill', targetId: 's-1', at: '2026-08-20T10:00:00.000Z' },
  { id: 'au-2', actorName: '박서윤', action: 'doc.promote', targetKind: 'doc', targetId: 'd-1', at: '2026-08-19T06:00:00.000Z' },
  { id: 'au-3', actorName: '김도현', action: 'project.status.replace', targetKind: 'project', targetId: 'p-1', at: '2026-08-18T01:30:00.000Z' },
]

export const draftResult = {
  runId: 'r-209',
  drafts: [
    { field: 'goal', text: '세션이 무엇을 근거로 답했는지 항상 되짚을 수 있게 한다', grounds: [{ id: 'g-1', kind: 'doc', refId: 'd-1', quote: '근거 없이 이어붙이지 않는다.' }] },
    { field: 'scope', text: null, reason: 'no_team_docs', grounds: [] },
  ],
}

export const splitResult = {
  runId: 'r-210',
  candidates: [
    { title: '인용문 240자 상한', dod: [{ id: 'x-1', text: '240자 초과 시 말줄임', checked: false }], size: 2, type: 'task', grounds: [{ id: 'g-2', kind: 'issue', refId: 'WGL-118', quote: '인용은 원문 그대로여야 한다.' }] },
    { title: '«원문 보기» 링크', dod: [{ id: 'x-2', text: '원본 문서로 이동한다', checked: false }], size: 3, type: 'task', grounds: [{ id: 'g-3', kind: 'doc', refId: 'd-1', quote: '원본으로 가는 경로가 있어야 한다.' }] },
  ],
}

export const runResult = {
  summary: '완료 이슈 16건을 모아 초안을 썼습니다. 평가·해석은 넣지 않았습니다.',
  table: [{ 키: 'WGL-088', 제목: '상태 교체 영향 미리보기' }, { 키: 'WGL-081', 제목: '레일 권한 숨김 수정' }],
  code: '## 0.9.0\n\n- 상태 교체 전 영향 미리보기\n- 레일 권한 숨김 수정',
  grounds: [{ kind: 'issue', refId: 'WGL-088' }, { kind: 'issue', refId: 'WGL-081' }],
  duration: 2140,
}
