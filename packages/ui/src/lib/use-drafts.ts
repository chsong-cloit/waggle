import { useCallback, useEffect, useState } from 'react'
import type { Provenance, WorkItem } from '@waggle/contracts'
import { ApiError, api } from '@/lib/api'

export interface DraftItem extends WorkItem {
  displayId: string
  provenance: Provenance[]
  epic: { id: string; displayId: string; title: string } | null
}

export interface EstimateProposal extends WorkItem {
  displayId: string
  proposedPoints: number
  proposalProvenance: Provenance[]
}

/**
 * AI 분해 초안 · 추정 제안 큐 (FR-7·8).
 *
 * 두 큐를 한 훅에 묶는 이유: 둘 다 "AI 가 만들었고 사람이 아직 결정하지 않은 것"이라는
 * 같은 상태를 가지며, 보드 화면의 같은 검토 영역에서 함께 처리된다. 서로 다른 훅이면
 * 결정 후 재조회가 어긋나 한쪽만 갱신되는 창이 생긴다.
 */
export function useDrafts(projectId: string | null) {
  const [state, setState] = useState({
    loading: true,
    offline: false,
    error: null as string | null,
    drafts: [] as DraftItem[],
    estimates: [] as EstimateProposal[],
  })

  const load = useCallback(async () => {
    if (!projectId) {
      setState({ loading: false, offline: false, error: null, drafts: [], estimates: [] })
      return
    }
    try {
      const [drafts, estimates] = await Promise.all([
        api.get<DraftItem[]>(`/api/work-item-drafts?projectId=${projectId}`),
        api.get<EstimateProposal[]>(`/api/estimate-proposals?projectId=${projectId}`),
      ])
      setState({ loading: false, offline: false, error: null, drafts, estimates })
    } catch (e) {
      const offline = e instanceof ApiError && e.isOffline
      // 저하 동작(NFR-4): 네트워크가 끊겨도 마지막으로 받은 검토 큐는 남긴다 —
      // 승인 대기 목록이 사라지면 "처리할 게 없다"로 오독된다.
      setState((s) => ({ ...s, loading: false, offline, error: offline ? null : String(e) }))
    }
  }, [projectId])

  useEffect(() => {
    void load()
  }, [load])

  /** `ids` 길이 1 이면 개별 결정, N 이면 일괄 — 서버는 같은 경로로 원자 처리한다. */
  const resolveDrafts = useCallback(
    async (ids: string[], decision: 'approve' | 'discard') => {
      await api.post('/api/work-item-drafts/resolve', { ids, decision })
      await load()
    },
    [load],
  )

  const resolveEstimate = useCallback(
    async (id: string, decision: 'accept' | 'reject') => {
      await api.post(`/api/work-items/${id}/estimate`, { decision })
      await load()
    },
    [load],
  )

  return { ...state, reload: load, resolveDrafts, resolveEstimate }
}
