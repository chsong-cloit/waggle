import { KIND_LEVEL, type IssueLevel, type StatusCategory, type WorkItemKind, type WorkItemPriority } from '@waggle/contracts'
import type { ColorRef } from '@/lib/tokens'

/**
 * 워크 아이템의 표시 어휘 — 라벨·색·아이콘의 **단일 출처**.
 *
 * 보드 카드, 상세, 백로그, 검토 영역이 같은 값을 각자 하드코딩하면 한 곳만 고쳐져
 * "같은 스토리인데 화면마다 다른 색"이 된다.
 */

/**
 * 상태 색은 **범주**로 정한다.
 *
 * 상태는 프로젝트가 정의하므로(FR-30) 상태 ID 별 표를 둘 수 없다. 팀이 열을 몇 개
 * 만들든 "할 일 / 진행 중 / 완료"의 세 톤 안에서 읽히게 하는 편이, 열마다 새 색을
 * 뽑아 보드가 무지개가 되는 것보다 낫다.
 */
export const CATEGORY_TONE: Record<StatusCategory, ColorRef> = {
  todo: '--w-solid-neutral',
  in_progress: '--w-solid-running',
  done: '--w-solid-success',
}

export const CATEGORY_LABEL: Record<StatusCategory, string> = {
  todo: '할 일',
  in_progress: '진행 중',
  done: '완료',
}

export const KIND_LABEL: Record<WorkItemKind, string> = {
  epic: '에픽',
  story: '스토리',
  task: '태스크',
  bug: '버그',
  subtask: '하위 태스크',
}

/** 이슈 타입 아이콘 — 색만으로 구분하지 않는다(색각 무관 이중 부호화). */
export const KIND_GLYPH: Record<WorkItemKind, string> = {
  epic: '◆',
  story: '▧',
  task: '✓',
  bug: '⬤',
  subtask: '↳',
}

export const KIND_CLASS: Record<WorkItemKind, string> = {
  epic: 'bg-ai-surface text-ai',
  story: 'bg-accent-surface text-accent-strong',
  task: 'bg-success-surface text-success',
  bug: 'bg-danger-surface text-danger',
  subtask: 'bg-inset text-ink-secondary',
}

export const LEVEL_LABEL: Record<IssueLevel, string> = {
  epic: '에픽',
  standard: '이슈',
  subtask: '하위 태스크',
}

export const PRIORITY_LABEL: Record<WorkItemPriority, string> = {
  urgent: '긴급',
  high: '높음',
  normal: '보통',
  low: '낮음',
}

/** 화살표 방향이 급함을 나타낸다 — 색이 안 보여도 읽힌다. */
export const PRIORITY_GLYPH: Record<WorkItemPriority, string> = {
  urgent: '⤒',
  high: '↑',
  normal: '–',
  low: '↓',
}

export const PRIORITY_CLASS: Record<WorkItemPriority, string> = {
  urgent: 'text-danger',
  high: 'text-warning',
  normal: 'text-ink-muted',
  low: 'text-ink-muted',
}

/** 정렬용 등급. 문자열 사전순은 의미 순서와 다르다. */
export const PRIORITY_RANK: Record<WorkItemPriority, number> = {
  urgent: 0,
  high: 1,
  normal: 2,
  low: 3,
}

export const PRIORITIES: WorkItemPriority[] = ['urgent', 'high', 'normal', 'low']

/** 전체 타입. 화면은 대개 아래 두 목록 중 하나를 쓴다. */
export const KINDS: WorkItemKind[] = ['epic', 'story', 'task', 'bug', 'subtask']

/** 백로그·스프린트에 직접 담기는 타입 — 여기에 에픽·하위 태스크는 없다. */
export const BACKLOG_KINDS: WorkItemKind[] = KINDS.filter((k) => KIND_LEVEL[k] === 'standard')

/** 표준 이슈 아래에 달 수 있는 타입. */
export const CHILD_KINDS: WorkItemKind[] = KINDS.filter((k) => KIND_LEVEL[k] === 'subtask')

/** 담당자 이니셜 — 아바타에 쓴다. */
export const initialOf = (name: string | null): string => (name ? name.trim().slice(0, 1) : '?')
