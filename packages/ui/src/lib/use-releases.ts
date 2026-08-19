import { useCallback, useEffect, useState } from 'react'
import type { Component, CreateRelease, Release } from '@waggle/contracts'
import { ApiError, api } from '@/lib/api'
import { useActiveProjectId } from '@/lib/project'

/** 배정 대상으로 고를 수 있는 워크 아이템 — 릴리스 화면이 itemId 를 제목으로 옮기는 데 쓴다. */
export type ReleaseItem = {
  id: string
  displayId: string
  title: string
  status: string
  kind: string
}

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
    /** 프로젝트의 워크 아이템 — 배정 후보이자 itemId→제목 조회원. */
    items: [] as ReleaseItem[],
  })

  const load = useCallback(async (projectId?: string) => {
    const active = projectId ?? activeProjectId
    if (!active) {
      setState((s) => ({ ...s, loading: false, releases: [], components: [], items: [] }))
      return
    }
    try {
      const [releases, components, items] = await Promise.all([
        api.get<Release[]>(`/api/projects/${active}/releases`).catch(() => [] as Release[]),
        api.get<Component[]>(`/api/projects/${active}/components`).catch(() => [] as Component[]),
        api.get<ReleaseItem[]>(`/api/board?projectId=${active}`).catch(() => [] as ReleaseItem[]),
      ])
      setState({ loading: false, offline: false, error: null, releases, components, items })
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

  /** 릴리스에 워크 아이템 배정 — 서버가 돌려준 릴리스로 상태를 맞춘다(중복·정렬 그대로). */
  const addItemToRelease = useCallback(
    async (releaseId: string, itemId: string) => {
      const active = activeProjectId
      if (!active) return
      const updated = await api.post<Release>(
        `/api/projects/${active}/releases/${releaseId}/items`,
        { itemId },
      )
      setState((s) => ({
        ...s,
        releases: s.releases.map((r) => (r.id === releaseId ? updated : r)),
      }))
    },
    [activeProjectId],
  )

  /** 릴리스에서 워크 아이템 해제. */
  const removeItemFromRelease = useCallback(
    async (releaseId: string, itemId: string) => {
      const active = activeProjectId
      if (!active) return
      const updated = await api.post<Release>(
        `/api/projects/${active}/releases/${releaseId}/items/${itemId}/delete`,
        {},
      )
      setState((s) => ({
        ...s,
        releases: s.releases.map((r) => (r.id === releaseId ? updated : r)),
      }))
    },
    [activeProjectId],
  )

  /** 릴리스 노트 AI 초안 — 저장하지 않고 텍스트만 받아 화면이 보여준다. */
  const draftNotes = useCallback(
    async (releaseId: string): Promise<{ notes: string; itemCount: number } | null> => {
      const active = activeProjectId
      if (!active) return null
      return api.post<{ notes: string; itemCount: number }>(
        `/api/projects/${active}/releases/${releaseId}/notes/draft`,
        {},
      )
    },
    [activeProjectId],
  )

  return {
    ...state,
    reload: load,
    createRelease,
    addItemToRelease,
    removeItemFromRelease,
    draftNotes,
  }
}

/** 릴리스 상태 라벨 — UI 표시용 단일 출처. */
export const RELEASE_STATE_LABEL: Record<Release['state'], string> = {
  planned: '계획됨',
  in_progress: '진행 중',
  released: '출시됨',
}
