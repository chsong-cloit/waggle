import type { WorkItemKind, WorkItemPriority, WorkItemStatus } from '@waggle/contracts'
import type { ColorRef } from '@/lib/tokens'

/**
 * 워크 아이템의 표시 어휘 — 라벨·색·아이콘의 **단일 출처**.
 *
 * 보드 카드, 상세, 백로그, 검토 영역이 같은 값을 각자 하드코딩하면 한 곳만 고쳐져
 * "같은 스토리인데 화면마다 다른 색"이 된다.
 */

export const STATUS_LABEL: Record<WorkItemStatus, string> = {
  backlog: '할 일',
  in_progress: '진행 중',
  review: '리뷰',
  done: '완료',
}

export const STATUS_TONE: Record<WorkItemStatus, ColorRef> = {
  backlog: '--w-solid-neutral',
  in_progress: '--w-solid-running',
  review: '--w-solid-warning',
  done: '--w-solid-success',
}

export const KIND_LABEL: Record<WorkItemKind, string> = {
  epic: '에픽',
  story: '스토리',
  task: '태스크',
}

/** 이슈 타입 아이콘 — 색만으로 구분하지 않는다(색각 무관 이중 부호화). */
export const KIND_GLYPH: Record<WorkItemKind, string> = {
  epic: '◆',
  story: '▧',
  task: '✓',
}

export const KIND_CLASS: Record<WorkItemKind, string> = {
  epic: 'bg-ai-surface text-ai',
  story: 'bg-accent-surface text-accent-strong',
  task: 'bg-success-surface text-success',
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

export const STATUS_ORDER: WorkItemStatus[] = ['backlog', 'in_progress', 'review', 'done']

export const PRIORITIES: WorkItemPriority[] = ['urgent', 'high', 'normal', 'low']
export const KINDS: WorkItemKind[] = ['epic', 'story', 'task']

/** 담당자 이니셜 — 아바타에 쓴다. */
export const initialOf = (name: string | null): string => (name ? name.trim().slice(0, 1) : '?')
