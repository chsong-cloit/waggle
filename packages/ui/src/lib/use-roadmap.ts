import { useCallback, useEffect, useState } from 'react'
import { levelOf, type WorkflowConfig, type WorkflowState, type WorkItemKind } from '@waggle/contracts'
import { ApiError, api } from '@/lib/api'
import { useActiveProjectId } from '@/lib/project'
import { statusCategory } from '@/lib/use-workflow'

/** 보드가 내려주는 워크 아이템의 로드맵에 필요한 부분. */
type BoardItem = {
  id: string
  displayId: string
  kind: string
  title: string
  status: string
  points: number | null
  epicId: string | null
}

/** 로드맵 한 줄 — 에픽 하나와 그 하위 표준 이슈의 진행 집계. */
export type RoadmapEpic = {
  id: string
  displayId: string
  title: string
  status: string
  total: number
  done: number
  inProgress: number
  todo: number
  points: number
  donePoints: number
}

/**
 * FR-35: 에픽 로드맵.
 *
 * 에픽에는 명시적 날짜가 없으므로(워크 그래프는 날짜 축을 두지 않는다) 로드맵은 시간이 아니라
 * **진행도**로 그린다 — 에픽마다 하위 표준 이슈의 완료 비율을 막대로 보여준다. 완료 판정은
 * 상태 이름이 아니라 워크플로 `StatusCategory` 로 한다(FR-30) — 프로젝트가 상태를 바꿔도 깨지지 않게.
 */
export function useRoadmap() {
  const activeProjectId = useActiveProjectId()
  const [state, setState] = useState({
    loading: true,
    offline: false,
    error: null as string | null,
    epics: [] as RoadmapEpic[],
    states: [] as WorkflowState[],
  })

  const load = useCallback(
    async (projectId?: string) => {
      const active = projectId ?? activeProjectId
      if (!active) {
        setState((s) => ({ ...s, loading: false, epics: [], states: [] }))
        return
      }
      try {
        const [items, workflow] = await Promise.all([
          api.get<BoardItem[]>(`/api/board?projectId=${active}`).catch(() => [] as BoardItem[]),
          api.get<WorkflowConfig>(`/api/projects/${active}/workflow`).catch(() => null),
        ])
        const states = workflow?.states ?? []
        const epicItems = items.filter((i) => i.kind === 'epic')
        const epics: RoadmapEpic[] = epicItems.map((epic) => {
          // 하위 표준 이슈(스토리·태스크·버그)만 진행 집계에 넣는다 — 하위 태스크까지 더하면
          // 같은 일을 두 번 세게 된다.
          const children = items.filter(
            (i) => i.epicId === epic.id && levelOf(i.kind as WorkItemKind) === 'standard',
          )
          let done = 0
          let inProgress = 0
          let points = 0
          let donePoints = 0
          for (const c of children) {
            const cat = statusCategory(states, c.status)
            points += c.points ?? 0
            if (cat === 'done') {
              done += 1
              donePoints += c.points ?? 0
            } else if (cat === 'in_progress') {
              inProgress += 1
            }
          }
          return {
            id: epic.id,
            displayId: epic.displayId,
            title: epic.title,
            status: epic.status,
            total: children.length,
            done,
            inProgress,
            todo: children.length - done - inProgress,
            points,
            donePoints,
          }
        })
        setState({ loading: false, offline: false, error: null, epics, states })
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

  return { ...state, reload: load }
}
