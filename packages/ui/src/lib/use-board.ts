import { useCallback, useEffect, useState } from 'react'
import {
  DEFAULT_WORKFLOW_STATES,
  type BoardConfig,
  type Sprint,
  type SwimlaneField,
  type UpdateWorkItem,
  type WorkflowConfig,
  type WorkflowState,
  type WorkItem,
  type WorkItemKind,
  type WorkItemStatus,
} from '@waggle/contracts'
import { ApiError, api } from '@/lib/api'
import { useActiveProjectId } from '@/lib/project'
import { KIND_LABEL, PRIORITY_LABEL } from '@/lib/work-item-meta'

export interface BoardItem extends WorkItem {
  displayId: string
  blockedByIds: string[]
  blocksIds: string[]
}

/**
 * 칸반 컬럼은 **프로젝트 워크플로에서 온다**(FR-30).
 *
 * 이전 판은 여기 4종이 상수로 박혀 있어 상태를 늘려도 보드가 그리지 않았다. 이제
 * 상수는 서버 응답을 못 받았을 때의 대역일 뿐이다.
 */
export const FALLBACK_COLUMNS: readonly WorkflowState[] = DEFAULT_WORKFLOW_STATES

/** 스윔레인 필드별 라벨. */
export const SWIMLANE_LABEL: Record<SwimlaneField, string> = {
  assignee: '담당자',
  priority: '우선순위',
  kind: '종류',
  label: '라벨',
}

/** 스윔레인 값 추출 — 필드별로 아이템에서 값을 꺼낸다. */
export function swimlaneValue(item: BoardItem, field: SwimlaneField): string {
  switch (field) {
    case 'assignee':
      return item.assignee ?? '미배정'
    case 'priority':
      return PRIORITY_LABEL[item.priority]
    case 'kind':
      return KIND_LABEL[item.kind]
    case 'label':
      return item.labels.length > 0 ? item.labels[0] : '라벨 없음'
  }
}

/** 보드 설정 기본값 — API 가 설정을 돌려주지 않을 때. */
const DEFAULT_BOARD_CONFIG: BoardConfig = {
  projectId: '',
  swimlaneField: null,
  // 열이 프로젝트마다 다르므로 기본값은 비운다 — 없는 키는 '제한 없음'이다.
  wipLimits: {},
  quickFilters: [],
  updatedAt: '',
}

export function useBoard() {
  const activeProjectId = useActiveProjectId()
  const [state, setState] = useState({
    loading: true,
    offline: false,
    error: null as string | null,
    projectId: null as string | null,
    sprints: [] as Sprint[],
    items: [] as BoardItem[],
    boardConfig: DEFAULT_BOARD_CONFIG,
    columns: [...FALLBACK_COLUMNS] as WorkflowState[],
  })

  const load = useCallback(async (projectId?: string) => {
    const active = projectId ?? activeProjectId
    try {
      if (!active) {
        setState((s) => ({
          ...s,
          loading: false,
          offline: false,
          error: null,
          projectId: null,
          items: [],
          sprints: [],
          boardConfig: DEFAULT_BOARD_CONFIG,
          columns: [...FALLBACK_COLUMNS],
        }))
        return
      }
      const [items, sprints, boardConfig, workflow] = await Promise.all([
        api.get<BoardItem[]>(`/api/board?projectId=${active}`),
        api.get<Sprint[]>(`/api/sprints?projectId=${active}`),
        api.get<BoardConfig>(`/api/projects/${active}/board-config`).catch(() => DEFAULT_BOARD_CONFIG),
        api
          .get<WorkflowConfig>(`/api/projects/${active}/workflow`)
          .catch(() => ({ states: [...FALLBACK_COLUMNS] }) as WorkflowConfig),
      ])
      const columns = workflow.states.length > 0 ? workflow.states : [...FALLBACK_COLUMNS]
      setState({
        loading: false,
        offline: false,
        error: null,
        projectId: active,
        items,
        sprints,
        boardConfig,
        columns,
      })
    } catch (e) {
      const offline = e instanceof ApiError && e.isOffline
      // 저하 동작(NFR-4): 마지막으로 받은 보드를 지우지 않는다.
      setState((s) => ({ ...s, loading: false, offline, error: offline ? null : String(e) }))
    }
  }, [activeProjectId])

  useEffect(() => {
    void load()
  }, [load])

  const move = useCallback(
    async (id: string, status: WorkItemStatus) => {
      // 낙관적 갱신 — 실패하면 서버 상태로 되돌린다.
      setState((s) => ({ ...s, items: s.items.map((i) => (i.id === id ? { ...i, status } : i)) }))
      try {
        await api.post(`/api/work-items/${id}`, { status })
      } finally {
        await load(state.projectId ?? undefined)
      }
    },
    [load, state.projectId],
  )

  /**
   * 빠른 추가 — 제목만 받고 나머지는 기본값.
   *
   * 새 항목 만들기가 폼 모달이면 아무도 보드에서 항목을 만들지 않는다. Jira·Linear 가
   * 열 하단 인라인 입력을 두는 이유이고, 상세 편집은 카드를 열어서 한다.
   */
  const create = useCallback(
    async (title: string, opts?: { kind?: WorkItemKind; status?: WorkItemStatus; sprintId?: string | null }) => {
      const active = state.projectId
      if (!active) return
      const created = await api.post<WorkItem>('/api/work-items', {
        projectId: active,
        kind: opts?.kind ?? 'story',
        title,
        ...(opts?.sprintId !== undefined ? { sprintId: opts.sprintId ?? undefined } : {}),
      })
      // 생성은 항상 첫 `todo` 열로 떨어지므로, 다른 열에서 만들었으면 곧바로 옮긴다.
      if (opts?.status && opts.status !== created.status) {
        await api.post(`/api/work-items/${created.id}`, { status: opts.status })
      }
      await load(active)
      return created
    },
    [load, state.projectId],
  )

  /** 카드에서 바로 고치는 값들(담당자·우선순위·포인트·스프린트). */
  const patch = useCallback(
    async (id: string, input: UpdateWorkItem) => {
      setState((s) => ({
        ...s,
        items: s.items.map((i) => (i.id === id ? ({ ...i, ...input } as BoardItem) : i)),
      }))
      try {
        await api.post(`/api/work-items/${id}`, input)
      } finally {
        await load(state.projectId ?? undefined)
      }
    },
    [load, state.projectId],
  )

  const startSprint = useCallback(
    async (sprintId: string) => {
      await api.post(`/api/sprints/${sprintId}/start`, {})
      await load(state.projectId ?? undefined)
    },
    [load, state.projectId],
  )

  const createSprint = useCallback(
    async (name: string, goal: string) => {
      const active = state.projectId
      if (!active) return
      await api.post('/api/sprints', { projectId: active, name, goal })
      await load(active)
    },
    [load, state.projectId],
  )

  /** 보드 설정 갱신 — 스윔레인·WIP·퀵필터. */
  const updateBoardConfig = useCallback(
    async (input: Partial<Pick<BoardConfig, 'swimlaneField' | 'wipLimits' | 'quickFilters'>>) => {
      const active = state.projectId
      if (!active) return
      try {
        const updated = await api.put<BoardConfig>(`/api/projects/${active}/board-config`, input)
        setState((s) => ({ ...s, boardConfig: updated }))
      } catch (e) {
        // 실패해도 보드는 그대로 쓸 수 있다.
      }
    },
    [state.projectId],
  )

  const activeSprint = state.sprints.find((s) => s.state === 'active') ?? null

  return {
    ...state,
    activeSprint,
    reload: load,
    move,
    create,
    patch,
    startSprint,
    createSprint,
    updateBoardConfig,
  }
}
