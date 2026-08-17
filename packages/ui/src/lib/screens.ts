import type { IconName } from '@/components/icon'

export type ScreenId =
  | 'board'
  | 'detail'
  | 'docs'
  | 'coding'
  | 'workspace'
  | 'calendar'
  | 'inbox'
  | 'jobs'
  | 'admin'

export interface ScreenDef {
  id: ScreenId
  label: string
  icon: IconName
  /** UX-DR18 서피스 이동 단축키. 시퀀스의 두 번째 키(`g` 다음). */
  kbd?: string
}

/** EXPERIENCE.md Information Architecture — 8 서피스. */
export const SCREENS: readonly ScreenDef[] = [
  { id: 'board', label: '스프린트 보드', icon: 'board', kbd: 'b' },
  { id: 'detail', label: '작업 상세', icon: 'detail' },
  { id: 'docs', label: '팀 문서', icon: 'docs', kbd: 'd' },
  { id: 'coding', label: 'AI 코딩', icon: 'code', kbd: 'a' },
  { id: 'workspace', label: 'AI 작업실', icon: 'workspace', kbd: 'w' },
  { id: 'calendar', label: '캘린더', icon: 'calendar', kbd: 'c' },
  { id: 'inbox', label: '알림', icon: 'inbox', kbd: 'n' },
  { id: 'jobs', label: 'AI 실행 기록', icon: 'jobs', kbd: 'j' },
  { id: 'admin', label: '기록 · 설정', icon: 'admin' },
]

export const SCREEN_BY_KBD: ReadonlyMap<string, ScreenId> = new Map(
  SCREENS.filter((s) => s.kbd).map((s) => [s.kbd as string, s.id]),
)
