import type { IconName } from '@/components/icon'

export type ScreenId =
  | 'board'
  | 'detail'
  | 'issues'
  | 'docs'
  | 'coding'
  | 'workspace'
  | 'my-chat'
  | 'calendar'
  | 'inbox'
  | 'jobs'
  | 'reports'
  | 'releases'
  | 'roadmap'
  | 'settings'

export interface ScreenDef {
  id: ScreenId
  label: string
  icon: IconName
  /** UX-DR18 서피스 이동 단축키. 시퀀스의 두 번째 키(`g` 다음). */
  kbd?: string
}

/**
 * 서피스 목록.
 *
 * 배치는 **팀 / 개인** 두 축이다(nav-rail 의 GROUPS). 이전에는 'AI · 개인'으로 묶여
 * 있었는데, 그러면 팀이 함께 쓰는 코딩·작업실이 개인 물건처럼 보이고 정작 개인만의
 * 자리는 없었다. AI 는 도구이지 소속 축이 아니다.
 */
export const SCREENS: readonly ScreenDef[] = [
  { id: 'board', label: '스프린트 보드', icon: 'board', kbd: 'b' },
  { id: 'detail', label: '작업 상세', icon: 'detail' },
  { id: 'issues', label: '이슈', icon: 'detail', kbd: 'i' },
  { id: 'docs', label: '팀 문서', icon: 'docs', kbd: 'd' },
  { id: 'coding', label: '코딩 세션', icon: 'code', kbd: 'a' },
  { id: 'workspace', label: '작업실', icon: 'workspace', kbd: 'w' },
  { id: 'my-chat', label: '내 AI 챗', icon: 'workspace', kbd: 'm' },
  { id: 'calendar', label: '캘린더', icon: 'calendar', kbd: 'c' },
  { id: 'inbox', label: '알림', icon: 'inbox', kbd: 'n' },
  { id: 'jobs', label: 'AI 실행 기록', icon: 'jobs', kbd: 'j' },
  { id: 'reports', label: '리포트', icon: 'jobs', kbd: 'r' },
  { id: 'releases', label: '릴리스', icon: 'bundle', kbd: 'v' },
  { id: 'roadmap', label: '로드맵', icon: 'jobs', kbd: 'o' },
  { id: 'settings', label: '프로젝트 설정', icon: 'admin' },
]

export const SCREEN_BY_KBD: ReadonlyMap<string, ScreenId> = new Map(
  SCREENS.filter((s) => s.kbd).map((s) => [s.kbd as string, s.id]),
)
