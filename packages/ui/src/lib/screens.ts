import type { IconName } from '@/components/icon'

export type ScreenId =
  | 'board'
  | 'detail'
  | 'issues'
  | 'docs'
  | 'coding'
  | 'workspace'
  | 'calendar'
  | 'inbox'
  | 'jobs'
  | 'reports'
  | 'releases'
  | 'settings'

export interface ScreenDef {
  id: ScreenId
  label: string
  icon: IconName
  /** UX-DR18 서피스 이동 단축키. 시퀀스의 두 번째 키(`g` 다음). */
  kbd?: string
}

/**
 * Jira Cloud IA 기반 서피스 — 프로젝트 진입 후 탭으로 이동.
 * Board(활성 스프린트 칸반) / Issues(전체 이슈+JQL) / Reports / Releases / Settings(⚙)
 */
export const SCREENS: readonly ScreenDef[] = [
  { id: 'board', label: '스프린트 보드', icon: 'board', kbd: 'b' },
  { id: 'detail', label: '작업 상세', icon: 'detail' },
  { id: 'issues', label: '이슈', icon: 'detail', kbd: 'i' },
  { id: 'docs', label: '팀 문서', icon: 'docs', kbd: 'd' },
  { id: 'coding', label: 'AI 코딩', icon: 'code', kbd: 'a' },
  { id: 'workspace', label: 'AI 작업실', icon: 'workspace', kbd: 'w' },
  { id: 'calendar', label: '캘린더', icon: 'calendar', kbd: 'c' },
  { id: 'inbox', label: '알림', icon: 'inbox', kbd: 'n' },
  { id: 'jobs', label: 'AI 실행 기록', icon: 'jobs', kbd: 'j' },
  { id: 'reports', label: '리포트', icon: 'jobs', kbd: 'r' },
  { id: 'releases', label: '릴리스', icon: 'bundle', kbd: 'v' },
  { id: 'settings', label: '프로젝트 설정', icon: 'admin' },
]

export const SCREEN_BY_KBD: ReadonlyMap<string, ScreenId> = new Map(
  SCREENS.filter((s) => s.kbd).map((s) => [s.kbd as string, s.id]),
)
