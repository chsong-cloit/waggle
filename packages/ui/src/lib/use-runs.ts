import { useCallback, useEffect, useState } from 'react'
import type { Run, RunSummary } from '@waggle/contracts'
import { ApiError, api } from '@/lib/api'
import { useActiveProjectId } from '@/lib/project'
import { useStream } from '@/lib/use-stream'

/**
 * 잡 센터 (FR-16, AD-18).
 *
 * 목록은 **루트 런만** 온다 — 하위 런은 상세 트리에서 본다. 사용자가 보는 "잡"은 런이고
 * pg-boss 의 잡은 스텝 슬롯이라 화면에 등장하지 않는다(AD-5).
 */
export function useRuns() {
  const projectId = useActiveProjectId()
  const [state, setState] = useState({
    loading: true,
    offline: false,
    error: null as string | null,
    runs: [] as RunSummary[],
    selected: null as Run | null,
  })

  const load = useCallback(async (selectId?: string) => {
    try {
      if (!projectId) {
        setState((s) => ({ ...s, loading: false, offline: false, runs: [], selected: null }))
        return
      }
      const runs = await api.get<RunSummary[]>(`/api/runs?projectId=${projectId}`)
      const targetId = selectId ?? runs[0]?.id
      const selected = targetId ? await api.get<Run>(`/api/runs/${targetId}`) : null
      setState({ loading: false, offline: false, error: null, runs, selected })
    } catch (e) {
      const offline = e instanceof ApiError && e.isOffline
      // 저하 동작(NFR-4): 마지막 목록을 유지한다 — 비면 "실행 없음"으로 오독된다.
      setState((s) => ({ ...s, loading: false, offline, error: offline ? null : String(e) }))
    }
  }, [projectId])

  useEffect(() => {
    void load()
  }, [load])

  // 런 상태는 워커가 바꾼다 — 폴링 대신 단일 스트림으로 밀어 받는다(AD-11).
  useStream(['run.changed', 'notification.created'], () => {
    setState((s) => {
      void load(s.selected?.id)
      return s
    })
  })

  const select = useCallback(async (runId: string) => {
    const selected = await api.get<Run>(`/api/runs/${runId}`)
    setState((s) => ({ ...s, selected }))
  }, [])

  const cancel = useCallback(
    async (runId: string) => {
      await api.post(`/api/runs/${runId}/cancel`, {})
      await load(runId)
    },
    [load],
  )

  /** 재시도는 `terminalReason=failed` 에만 렌더된다(AD-18) — 여기서도 그 조건을 지킨다. */
  const retry = useCallback(
    async (runId: string) => {
      await api.post(`/api/runs/${runId}/retry`, {})
      await load(runId)
    },
    [load],
  )

  return { ...state, projectId, reload: load, select, cancel, retry }
}
