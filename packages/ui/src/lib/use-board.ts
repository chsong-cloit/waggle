import { useCallback, useEffect, useState } from 'react'
import type { Sprint, UpdateWorkItem, WorkItem, WorkItemKind, WorkItemStatus } from '@waggle/contracts'
import { ApiError, api } from '@/lib/api'
import { useActiveProjectId } from '@/lib/project'

export interface BoardItem extends WorkItem {
  displayId: string
  blockedByIds: string[]
  blocksIds: string[]
}

/** 칸반 컬럼. */
export const COLUMNS: ReadonlyArray<{ status: WorkItemStatus; name: string }> = [
  { status: 'backlog', name: '할 일' },
  { status: 'in_progress', name: '진행 중' },
  { status: 'review', name: '리뷰' },
  { status: 'done', name: '완료' },
]

export function useBoard() {
  const activeProjectId = useActiveProjectId()
  const [state, setState] = useState({
    loading: true,
    offline: false,
    error: null as string | null,
    projectId: null as string | null,
    sprints: [] as Sprint[],
    items: [] as BoardItem[],
  })

  const load = useCallback(async (projectId?: string) => {
    const active = projectId ?? activeProjectId
    try {
      if (!active) {
        setState((s) => ({ ...s, loading: false, offline: false, error: null, projectId: null, items: [], sprints: [] }))
        return
      }
      const [items, sprints] = await Promise.all([
        api.get<BoardItem[]>(`/api/board?projectId=${active}`),
        api.get<Sprint[]>(`/api/sprints?projectId=${active}`),
      ])
      setState({ loading: false, offline: false, error: null, projectId: active, items, sprints })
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
      // 생성은 항상 `backlog` 로 떨어지므로, 다른 열에서 만들었으면 곧바로 옮긴다.
      if (opts?.status && opts.status !== 'backlog') {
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

  const activeSprint = state.sprints.find((s) => s.state === 'active') ?? null

  return { ...state, activeSprint, reload: load, move, create, patch, startSprint, createSprint }
}
