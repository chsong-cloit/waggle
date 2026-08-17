import { useCallback, useEffect, useState } from 'react'
import type { ActorKind, AuditEvent, Project } from '@waggle/contracts'
import { ApiError, api } from '@/lib/api'
import { useActiveProjectId } from '@/lib/project'

interface Page {
  items: AuditEvent[]
  nextCursor: string | null
}

export interface ProjectWithMembers extends Project {
  members: Array<{ userId: string; username: string; name: string; addedAt: string }>
}

/**
 * 관리 화면 데이터 (FR-22·23).
 *
 * 조회 축은 **주체·기간**이다. `actorUserId` 필터를 화면에 열지 않는다 — 특정 사람의
 * 행위만 뽑아 보는 화면이 곧 개인별 감시 뷰이고, §8 이 금지하는 것이 정확히 그것이다.
 */
export function useAdmin() {
  const projectId = useActiveProjectId()
  const [actorKind, setActorKind] = useState<ActorKind | null>(null)
  const [state, setState] = useState({
    loading: true,
    offline: false,
    error: null as string | null,
    project: null as ProjectWithMembers | null,
    events: [] as AuditEvent[],
    nextCursor: null as string | null,
  })

  const load = useCallback(async () => {
    try {
      if (!projectId) {
        setState((s) => ({ ...s, loading: false, offline: false, events: [] }))
        return
      }
      const query = new URLSearchParams({ projectId, limit: '50' })
      if (actorKind) query.set('actorKind', actorKind)
      const [page, project] = await Promise.all([
        api.get<Page>(`/api/audit?${query.toString()}`),
        api.get<ProjectWithMembers>(`/api/projects/${projectId}`),
      ])
      setState({
        loading: false,
        offline: false,
        error: null,
        project,
        events: page.items,
        nextCursor: page.nextCursor,
      })
    } catch (e) {
      const offline = e instanceof ApiError && e.isOffline
      setState((s) => ({ ...s, loading: false, offline, error: offline ? null : String(e) }))
    }
  }, [actorKind, projectId])

  useEffect(() => {
    void load()
  }, [load])

  /** 커서 페이지네이션 — 오프셋은 append-only 로그에서 행이 밀리며 항목을 건너뛴다. */
  const loadMore = useCallback(async () => {
    if (!projectId || !state.nextCursor) return
    const query = new URLSearchParams({
      projectId,
      limit: '50',
      cursor: state.nextCursor,
    })
    if (actorKind) query.set('actorKind', actorKind)
    const page = await api.get<Page>(`/api/audit?${query.toString()}`)
    setState((s) => ({ ...s, events: [...s.events, ...page.items], nextCursor: page.nextCursor }))
  }, [actorKind, projectId, state.nextCursor])

  return { ...state, projectId, actorKind, setActorKind, reload: load, loadMore }
}
