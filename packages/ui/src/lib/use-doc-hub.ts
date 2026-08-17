import { useCallback, useEffect, useState } from 'react'
import type { ApprovalRequest, Doc, Project } from '@waggle/contracts'
import { ApiError, api } from '@/lib/api'
import { loadProjects, useActiveProjectId } from '@/lib/project'

export interface DocHubState {
  loading: boolean
  /** 서버 중단 — 마지막으로 받은 데이터를 그대로 두고 배지만 띄운다(NFR-4). */
  offline: boolean
  error: string | null
  docs: Doc[]
  approvals: ApprovalRequest[]
}

/**
 * 문서 허브 데이터.
 *
 * 저하 동작(NFR-4): 서버에 닿지 못하면 **마지막으로 받은 목록을 지우지 않고** `offline` 만
 * 세운다 — 화면이 빈 상태로 바뀌면 "문서가 없다"와 "서버가 죽었다"를 구분할 수 없다.
 */
export function useDocHub() {
  const [state, setState] = useState<DocHubState>({
    loading: true,
    offline: false,
    error: null,
    docs: [],
    approvals: [],
  })

  const activeProjectId = useActiveProjectId()

  const load = useCallback(async (projectId?: string) => {
    try {
      const active = projectId ?? activeProjectId

      if (!active) {
        setState((s) => ({ ...s, loading: false, offline: false, error: null, docs: [], approvals: [] }))
        return
      }

      const [docs, approvals] = await Promise.all([
        api.get<Doc[]>(`/api/docs?projectId=${active}`),
        api.get<ApprovalRequest[]>(`/api/approvals?projectId=${active}`),
      ])
      setState({ loading: false, offline: false, error: null, docs, approvals })
    } catch (e) {
      const offline = e instanceof ApiError && e.isOffline
      setState((s) => ({
        ...s,
        loading: false,
        offline,
        // 오프라인은 오류가 아니라 저하 상태다 — 배너 문구를 따로 쓴다.
        error: offline ? null : e instanceof Error ? e.message : String(e),
      }))
    }
  }, [activeProjectId])

  useEffect(() => {
    void load()
  }, [load])

  const createProject = useCallback(
    async (key: string, name: string) => {
      const created = await api.post<Project>('/api/projects', { key, name })
      // 새 프로젝트를 만들면 그것이 활성 프로젝트가 된다 — 만들고 나서 다시 고르게 하지 않는다.
      await loadProjects(true)
      await load(created.id)
    },
    [load],
  )

  const createDoc = useCallback(
    async (title: string, content: string) => {
      if (!activeProjectId) return
      const created = await api.post<Doc>('/api/docs', {
        projectId: activeProjectId,
        title,
        content,
        visibility: 'personal',
      })
      await load(activeProjectId)
      return created
    },
    [activeProjectId, load],
  )

  const requestPromotion = useCallback(
    async (docId: string) => {
      await api.post(`/api/docs/${docId}/promotion-requests`, {})
      await load(activeProjectId ?? undefined)
    },
    [activeProjectId, load],
  )

  const resolveApproval = useCallback(
    async (id: string, decision: 'approve' | 'reject', reason?: string) => {
      await api.post(`/api/approvals/${id}`, decision === 'approve' ? { decision } : { decision, reason })
      await load(activeProjectId ?? undefined)
    },
    [activeProjectId, load],
  )

  return { ...state, projectId: activeProjectId, reload: load, createProject, createDoc, requestPromotion, resolveApproval }
}
