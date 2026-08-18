import { useCallback, useEffect, useState } from 'react'
import type { CreateSavedFilter, SavedFilter } from '@waggle/contracts'
import { ApiError, api } from '@/lib/api'
import { useActiveProjectId } from '@/lib/project'

/**
 * FR-29: 저장 필터 — JQL 상당의 구조화 질의를 저장하고 재사용.
 *
 * 보드·리포트·자동화의 입력으로 쓰인다. 프로젝트 단위로 저장되며,
 * shared 여부로 팀 공유를 결정한다.
 */
export function useSavedFilters() {
  const activeProjectId = useActiveProjectId()
  const [state, setState] = useState({
    loading: true,
    offline: false,
    error: null as string | null,
    filters: [] as SavedFilter[],
  })

  const load = useCallback(async (projectId?: string) => {
    const active = projectId ?? activeProjectId
    if (!active) {
      setState((s) => ({ ...s, loading: false, filters: [] }))
      return
    }
    try {
      const filters = await api.get<SavedFilter[]>(`/api/projects/${active}/saved-filters`)
      setState({ loading: false, offline: false, error: null, filters })
    } catch (e) {
      const offline = e instanceof ApiError && e.isOffline
      setState((s) => ({ ...s, loading: false, offline, error: offline ? null : String(e) }))
    }
  }, [activeProjectId])

  useEffect(() => {
    void load()
  }, [load])

  /** 저장 필터 생성. */
  const create = useCallback(
    async (input: Omit<CreateSavedFilter, 'projectId'>) => {
      const active = activeProjectId
      if (!active) return null
      const filter = await api.post<SavedFilter>(`/api/projects/${active}/saved-filters`, {
        ...input,
        projectId: active,
      })
      setState((s) => ({ ...s, filters: [...s.filters, filter] }))
      return filter
    },
    [activeProjectId],
  )

  /** 저장 필터 삭제 — 서버에서 DELETE 대신 토글 패턴을 쓸 수 있으므로 별도 엔드포인트. */
  const remove = useCallback(
    async (filterId: string) => {
      const active = activeProjectId
      if (!active) return
      await api.post<{ ok: boolean }>(`/api/projects/${active}/saved-filters/${filterId}/delete`, {})
      setState((s) => ({ ...s, filters: s.filters.filter((f) => f.id !== filterId) }))
    },
    [activeProjectId],
  )

  /** 저장 필터 공유 토글 — 작성자만 서버가 허용한다. */
  const setShared = useCallback(
    async (filterId: string, shared: boolean) => {
      const active = activeProjectId
      if (!active) return
      const updated = await api.post<SavedFilter>(
        `/api/projects/${active}/saved-filters/${filterId}/share`,
        { shared },
      )
      setState((s) => ({
        ...s,
        filters: s.filters.map((f) => (f.id === filterId ? updated : f)),
      }))
    },
    [activeProjectId],
  )

  return {
    ...state,
    reload: load,
    create,
    remove,
    setShared,
  }
}
