import { useCallback, useEffect, useState } from 'react'
import type { TransitionRule, WorkflowConfig } from '@waggle/contracts'
import { ApiError, api } from '@/lib/api'
import { useActiveProjectId } from '@/lib/project'

/** 워크플로 기본값 — 설정 행이 없을 때. */
const DEFAULT_WORKFLOW: WorkflowConfig = {
  projectId: '',
  transitions: [],
  updatedAt: '',
}

/** 상태 라벨. */
export const STATUS_LABEL: Record<string, string> = {
  backlog: '할 일',
  in_progress: '진행 중',
  review: '리뷰',
  done: '완료',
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

/**
 * 워크플로 설정 훅 (FR-30).
 *
 * 프로젝트당 1개의 워크플로 설정을 조회·갱신한다.
 * 전이 규칙이 비어 있으면 모든 전이 허용(기본).
 */
export function useWorkflow() {
  const activeProjectId = useActiveProjectId()
  const [state, setState] = useState({
    loading: true,
    offline: false,
    error: null as string | null,
    workflow: DEFAULT_WORKFLOW,
  })

  const load = useCallback(async (projectId?: string) => {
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
  }, [activeProjectId])

  useEffect(() => {
    void load()
  }, [load])

  /** 전이 규칙 갱신 — 전체 배열을 PUT. */
  const update = useCallback(
    async (transitions: TransitionRule[]) => {
      const active = activeProjectId
      if (!active) return
      try {
        const updated = await api.put<WorkflowConfig>(`/api/projects/${active}/workflow`, { transitions })
        setState((s) => ({ ...s, workflow: updated, error: null }))
      } catch (e) {
        setState((s) => ({ ...s, error: e instanceof ApiError ? e.message : String(e) }))
      }
    },
    [activeProjectId],
  )

  return {
    ...state,
    reload: load,
    update,
  }
}
