import { useCallback, useEffect, useState } from 'react'
import {
  DEFAULT_WORKFLOW_STATES,
  type StatusCategory,
  type TransitionRule,
  type WorkflowConfig,
  type WorkflowState,
} from '@waggle/contracts'
import { ApiError, api } from '@/lib/api'
import { useActiveProjectId } from '@/lib/project'
import { CATEGORY_TONE } from '@/lib/work-item-meta'
import type { ColorRef } from '@/lib/tokens'

/** 설정을 아직 못 받았을 때. 서버 기본값과 같은 집합이다. */
const DEFAULT_WORKFLOW: WorkflowConfig = {
  projectId: '',
  states: DEFAULT_WORKFLOW_STATES.map((s) => ({ ...s })),
  transitions: [],
  updatedAt: '',
}

/** 전이 조건 연산자 라벨. */
export const CONDITION_OPERATOR_LABEL: Record<string, string> = {
  eq: '같음',
  neq: '다름',
  is_null: '비어있음',
  is_not_null: '값 있음',
}

/** 조건 필드 후보 — 워크 아이템의 주요 필드. */
export const CONDITION_FIELDS = [
  { value: 'assigneeId', label: '담당자' },
  { value: 'priority', label: '우선순위' },
  { value: 'sprintId', label: '스프린트' },
  { value: 'points', label: '포인트' },
] as const

export const CATEGORY_OPTIONS: ReadonlyArray<{ value: StatusCategory; label: string }> = [
  { value: 'todo', label: '할 일' },
  { value: 'in_progress', label: '진행 중' },
  { value: 'done', label: '완료' },
]

/**
 * 상태 ID → 표시 이름.
 *
 * 상태는 프로젝트가 정의하므로 고정 표가 없다(FR-30). 정의에서 사라진 상태를 만나면
 * ID 를 그대로 보여준다 — 빈칸으로 두면 그 이슈가 어디 있는지 화면에서 사라진다.
 */
export const statusLabel = (states: readonly WorkflowState[], id: string): string =>
  states.find((s) => s.id === id)?.name ?? id

/** 상태 ID → 색. 범주 색을 물려받는다. 미정의 상태는 중립색. */
export const statusTone = (states: readonly WorkflowState[], id: string): ColorRef => {
  const category = states.find((s) => s.id === id)?.category
  return category ? CATEGORY_TONE[category] : '--w-solid-neutral'
}

/** 상태 ID → 범주. 완료 판정이 상태 이름에 기대지 않게 한다. */
export const statusCategory = (states: readonly WorkflowState[], id: string): StatusCategory | null =>
  states.find((s) => s.id === id)?.category ?? null

/** 상태 집합에서 다음 ID 후보를 만든다 — 새 열 추가 시 중복을 피한다. */
export const nextStateId = (states: readonly WorkflowState[], base: string): string => {
  const taken = new Set(states.map((s) => s.id))
  if (!taken.has(base)) return base
  for (let i = 2; i < 100; i += 1) {
    if (!taken.has(`${base}_${i}`)) return `${base}_${i}`
  }
  return `${base}_${Date.now()}`
}

/**
 * 워크플로 (FR-30) — **상태 집합과 전이 규칙 둘 다** 여기서 온다.
 *
 * 보드 열·상태 드롭다운·리포트 축이 전부 이 훅의 `states` 를 본다. 이전 판처럼 화면마다
 * 4종을 하드코딩하면 상태를 추가해도 그 화면만 옛 열을 그린다.
 */
export function useWorkflow() {
  const activeProjectId = useActiveProjectId()
  const [state, setState] = useState({
    loading: true,
    offline: false,
    error: null as string | null,
    workflow: DEFAULT_WORKFLOW,
  })

  const load = useCallback(
    async (projectId?: string) => {
      const active = projectId ?? activeProjectId
      if (!active) {
        setState((s) => ({ ...s, loading: false, workflow: DEFAULT_WORKFLOW }))
        return
      }
      try {
        const workflow = await api.get<WorkflowConfig>(`/api/projects/${active}/workflow`)
        setState({ loading: false, offline: false, error: null, workflow })
      } catch (e) {
        const offline = e instanceof ApiError && e.isOffline
        setState((s) => ({ ...s, loading: false, offline, error: offline ? null : String(e) }))
      }
    },
    [activeProjectId],
  )

  useEffect(() => {
    void load()
  }, [load])

  /**
   * 워크플로 갱신 — 상태 집합과 전이를 함께 보낸다.
   *
   * 서버가 거부하면(이슈가 남은 상태 삭제 등) 사유를 그대로 표시한다. 낙관적 갱신을
   * 하지 않는 이유는, 거부된 편집이 화면에만 반영되면 사용자가 저장됐다고 믿기 때문이다.
   */
  const update = useCallback(
    async (input: { states?: WorkflowState[]; transitions?: TransitionRule[] }) => {
      const active = activeProjectId
      if (!active) return false
      try {
        const updated = await api.put<WorkflowConfig>(`/api/projects/${active}/workflow`, input)
        setState((s) => ({ ...s, workflow: updated, error: null }))
        return true
      } catch (e) {
        setState((s) => ({ ...s, error: e instanceof ApiError ? e.message : String(e) }))
        return false
      }
    },
    [activeProjectId],
  )

  const states = state.workflow.states

  return {
    ...state,
    states,
    reload: load,
    update,
    updateTransitions: (transitions: TransitionRule[]) => update({ transitions }),
    updateStates: (next: WorkflowState[]) => update({ states: next }),
    labelOf: (id: string) => statusLabel(states, id),
    toneOf: (id: string) => statusTone(states, id),
    categoryOf: (id: string) => statusCategory(states, id),
  }
}
