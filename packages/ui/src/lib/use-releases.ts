import { useCallback, useEffect, useState } from 'react'
import type { Component, CreateRelease, Release } from '@waggle/contracts'
import { ApiError, api } from '@/lib/api'
import { useActiveProjectId } from '@/lib/project'

/**
 * FR-35: 릴리스와 컴포넌트.
 *
 * 릴리스는 버전 관리 단위(이슈를 묶어 배포 그룹으로 관리),
 * 컴포넌트는 기술 영역 분류(프론트엔드·백엔드·인프라 등)다.
 * 둘 다 프로젝트 단위로 관리된다.
 */
export function useReleases() {
  const activeProjectId = useActiveProjectId()
  const [state, setState] = useState({
    loading: true,
    offline: false,
    error: null as string | null,
    releases: [] as Release[],
    components: [] as Component[],
  })

  const load = useCallback(async (projectId?: string) => {
    const active = projectId ?? activeProjectId
    if (!active) {
      setState((s) => ({ ...s, loading: false, releases: [], components: [] }))
      return
    }
    try {
      const [releases, components] = await Promise.all([
        api.get<Release[]>(`/api/projects/${active}/releases`).catch(() => [] as Release[]),
        api.get<Component[]>(`/api/projects/${active}/components`).catch(() => [] as Component[]),
      ])
      setState({ loading: false, offline: false, error: null, releases, components })
    } catch (e) {
      const offline = e instanceof ApiError && e.isOffline
      setState((s) => ({ ...s, loading: false, offline, error: offline ? null : String(e) }))
    }
  }, [activeProjectId])

  useEffect(() => {
    void load()
  }, [load])

  /** 릴리스 생성. */
  const createRelease = useCallback(
    async (input: Omit<CreateRelease, 'projectId'>) => {
      const active = activeProjectId
      if (!active) return null
      const release = await api.post<Release>(`/api/projects/${active}/releases`, {
        ...input,
        projectId: active,
      })
      setState((s) => ({ ...s, releases: [...s.releases, release] }))
      return release
    },
    [activeProjectId],
  )

  /** 릴리스에 워크 아이템 추가 — 아이템을 릴리스에 묶는다. */
  const addItemToRelease = useCallback(
    async (releaseId: string, itemId: string) => {
      const active = activeProjectId
      if (!active) return
      await api.post<{ ok: boolean }>(`/api/projects/${active}/releases/${releaseId}/items`, {
        itemId,
      })
      setState((s) => ({
        ...s,
        releases: s.releases.map((r) =>
          r.id === releaseId ? { ...r, itemIds: [...r.itemIds, itemId] } : r,
        ),
      }))
    },
    [activeProjectId],
  )

  return {
    ...state,
    reload: load,
    createRelease,
    addItemToRelease,
  }
}

/** 릴리스 상태 라벨 — UI 표시용 단일 출처. */
export const RELEASE_STATE_LABEL: Record<Release['state'], string> = {
  planned: '계획됨',
  in_progress: '진행 중',
  released: '출시됨',
}
