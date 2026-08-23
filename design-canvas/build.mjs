import { writeFileSync } from 'node:fs'
import { shell, page } from './_shell.mjs'
import * as A from './_bodies-a.mjs'
import * as B from './_bodies-b.mjs'
import * as C from './_bodies-c.mjs'
import * as D from './_bodies-d.mjs'

// file, 레일 활성 표면, 상단바 라벨, 본문, 캔버스 표시명
const SCREENS = [
  ['Entry',           null,               null,            A.entry,          '관문'],
  ['Main',            'today',            '오늘',           A.today,          '오늘'],
  ['Calendar',        'calendar',         '캘린더',         A.calendar,       '캘린더'],
  ['Epics',           'epics',            '에픽',           A.epics,          '에픽'],
  ['Issues',          'issues',           '이슈',           B.issues,         '이슈'],
  ['Board',           'board',            '보드',           B.board,          '보드'],
  ['Issue',           null,               '이슈 상세',       B.issue,          '이슈 상세'],
  ['CodeSession',     'code-session',     '코딩 세션',       B.codeSession,    '코딩 세션'],
  ['CraftSession',    'craft-session',    '일반 세션',       C.craftSession,   '일반 세션'],
  ['Knowledge',       'knowledge',        '팀 문서',         C.knowledge,      '팀 문서'],
  ['Skills',          'skills',           '스킬',           C.skills,         '스킬'],
  ['Flow',            'flow',             '흐름',           C.flow,           '흐름'],
  ['Releases',        'releases',         '내보내기',        D.releases,       '내보내기'],
  ['Trace',           'trace',            '실행 이력',       D.trace,          '실행 이력'],
  ['Admin',           'admin',            '공통 스킬',       D.admin,          '공통 스킬'],
  ['ProjectSettings', 'project-settings', '프로젝트 설정',    D.projectSettings,'프로젝트 설정'],
]

// 4열 × 4행. 아트보드 1440×900, 간격 120.
// 컴포넌트 루트가 행 컨테이너인 화면 — 사이드바가 본문 옆에 선다.
const ROW = new Set(['CodeSession', 'Knowledge', 'Skills', 'Releases', 'Trace'])

const COLS = 4, W = 1440, H = 900, GAP_X = 1560, GAP_Y = 1020
const artboards = []

for (const [i, [name, active, label, body, title]] of SCREENS.entries()) {
  // Entry(관문)만 셸이 없다 — 미인증 상태에서는 레일·상단바가 렌더되지 않는다(App.tsx).
  const inner = label === null ? body : shell({ active, label, body, row: ROW.has(name) })
  writeFileSync(`${name}.dc.html`, page(inner))
  artboards.push({
    file: `${name}.dc.html`,
    title,
    x: (i % COLS) * GAP_X,
    y: Math.floor(i / COLS) * GAP_Y,
    w: W,
    h: H,
  })
}

writeFileSync('canvas.json', JSON.stringify({
  artboards,
  annotations: [{
    id: 'source-of-truth',
    x: 0,
    y: -180,
    w: 720,
    text: 'Waggle 16표면 — packages/ui/src/screens/*.tsx 와 styles/tokens.css 에서 그대로 떠온 값입니다.\n색·타이포·간격·반경은 앱과 같은 수치이고, 내용은 preview/fixtures.ts 의 고정 데이터입니다.\n\n각 아트보드 위 «dark» 스위치로 라이트/다크를 바꿉니다.',
  }],
  launch: { view: 'canvas' },
}, null, 2))

console.log(`${SCREENS.length} artboards + canvas.json`)
