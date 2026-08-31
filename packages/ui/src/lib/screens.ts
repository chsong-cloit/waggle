/**
 * v2 표면 목록 — SURFACES.md §2의 17종.
 *
 * 표면은 흐름의 출력이다. "원래 있으니까"로는 존재할 수 없다.
 *
 * 이름은 v2 기획(와이어 81장 · 시안 81장)을 따른다. v1 이름과 다른 넷:
 *   today → 홈 · flow → 리포트 · releases → 릴리스 · admin → 조직 설정
 */
export type ScreenId =
  | 'entry'
  | 'today'
  | 'epics'
  | 'issues'
  | 'issue'
  | 'board'
  | 'backlog'
  | 'code-session'
  | 'doc-session'
  | 'knowledge'
  | 'skills'
  | 'flow'
  | 'releases'
  | 'trace'
  | 'admin'
  | 'project-settings'
  | 'my-settings'
  | 'calendar'

/** 레일 그룹 — 와이어의 6묶음. `always` 는 머리 없이 맨 위에 홀로 선다. */
export type ScreenGroup = 'always' | 'work' | 'knowledge' | 'session' | 'record' | 'schedule' | 'settings'

export interface ScreenDef {
  id: ScreenId
  label: string
  group: ScreenGroup
  /** `g` 다음 키 — 키보드 완주성(X-5). 드래그 전용 조작 금지. */
  kbd?: string
  /** 권한 — `member` 이상이면 전체, `lead` 이상, `admin` 전용 */
  minRole?: 'member' | 'lead' | 'admin'
  /**
   * 데스크탑 앱에서만 되는 화면.
   *
   * 웹과 데스크탑이 **같은 코드베이스**라 레일이 똑같이 보인다. 코딩 세션은 로컬
   * 폴더를 읽어야 해서 브라우저에서는 성립하지 않는데, 지금은 들어가 봐야 그 사실을 안다.
   * 목록에서 미리 말한다 — **막지는 않는다.** 열어서 이유를 읽는 편이 낫다.
   */
  desktopOnly?: boolean
}

/** 그룹 머리 — 레일이 펴졌을 때만 보인다. `always` 는 머리가 없다. */
export const GROUP_LABEL: Record<ScreenGroup, string | null> = {
  always: null,
  work: '일',
  knowledge: '지식',
  session: '세션',
  record: '기록',
  schedule: '일정',
  settings: '설정',
}

export const GROUP_ORDER: readonly ScreenGroup[] = [
  'always', 'work', 'knowledge', 'session', 'record', 'schedule', 'settings',
]

export const SCREENS: readonly ScreenDef[] = [
  { id: 'today', label: '홈', group: 'always', kbd: 'h' },
  // 일
  { id: 'epics', label: '에픽', group: 'work', kbd: 'e' },
  { id: 'issues', label: '이슈', group: 'work', kbd: 'i' },
  { id: 'board', label: '보드', group: 'work', kbd: 'b' },
  // 백로그는 보드와 **다른 일**이다. 보드는 지금 도는 것을 보는 곳이고,
  // 백로그는 다음에 무엇을 담을지 정하는 곳이다 — 한 화면에 겹치면 둘 다 좁아진다.
  { id: 'backlog', label: '백로그', group: 'work', kbd: 'l' },
  { id: 'flow', label: '리포트', group: 'work', kbd: 'f' },
  { id: 'releases', label: '릴리스', group: 'work', kbd: 'v' },
  // 지식
  { id: 'knowledge', label: '팀 문서', group: 'knowledge', kbd: 'd' },
  { id: 'skills', label: '스킬', group: 'knowledge', kbd: 's' },
  // 세션
  { id: 'code-session', label: '코딩 세션', group: 'session', kbd: 'a', desktopOnly: true },
  { id: 'doc-session', label: '문서 세션', group: 'session', kbd: 'w' },
  // 기록
  { id: 'trace', label: '실행 이력', group: 'record', kbd: 'j' },
  // 일정
  { id: 'calendar', label: '캘린더', group: 'schedule', kbd: 'c' },
  // 설정
  // 내 설정은 **권한이 없다** — 자기 것만 만지는 화면이라 팀원도 들어와야 한다.
  { id: 'my-settings', label: '내 설정', group: 'settings' },
  { id: 'project-settings', label: '프로젝트 설정', group: 'settings', minRole: 'lead' },
  { id: 'admin', label: '조직 설정', group: 'settings', minRole: 'admin' },
]

/**
 * 레일에 없는 표면의 이름 — `SCREENS`는 레일 목록이라 상세 표면이 빠져 있다.
 * 그대로 두면 상단이 «팀이름 / » 로 끝나 지금 어디인지 읽히지 않는다.
 */
export const OFF_RAIL_LABEL: Partial<Record<ScreenId, string>> = {
  issue: '이슈 상세',
  entry: '로그인',
}

export const SCREEN_BY_KBD: ReadonlyMap<string, ScreenId> = new Map(
  SCREENS.filter((s) => s.kbd).map((s) => [s.kbd as string, s.id]),
)

export const SCREEN_BY_ID: ReadonlyMap<ScreenId, ScreenDef> = new Map(
  SCREENS.map((s) => [s.id, s]),
)

export function screenLabel(id: ScreenId): string {
  return SCREEN_BY_ID.get(id)?.label ?? OFF_RAIL_LABEL[id] ?? ''
}
