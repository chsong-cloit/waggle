import { useCallback, useEffect, useState } from 'react'
import type {
  BurndownPoint,
  CumulativeFlowPoint,
  ReportType,
  VelocityEntry,
} from '@waggle/contracts'
import { ApiError, api } from '@/lib/api'
import { useActiveProjectId } from '@/lib/project'

/**
 * FR-33: 리포트 데이터 — 번다운·벨로시티·누적 흐름도.
 *
 * 리포트는 읽기 전용 파생물이다 — 원본은 워크 아이템 상태·포인트.
 * 차트 렌더링은 ReportView 컴포넌트가 담당하고, 여기서는 데이터만 가져온다.
 */
export function useReports(reportType: ReportType = 'burndown', sprintId?: string | null) {
  const activeProjectId = useActiveProjectId()
  const [state, setState] = useState({
    loading: true,
    offline: false,
    error: null as string | null,
    burndown: [] as BurndownPoint[],
    velocity: [] as VelocityEntry[],
    cumulativeFlow: [] as CumulativeFlowPoint[],
  })

  const load = useCallback(async () => {
    const active = activeProjectId
    if (!active) {
      setState((s) => ({
        ...s,
        loading: false,
        burndown: [],
        velocity: [],
        cumulativeFlow: [],
      }))
      return
    }
    try {
      // 요청한 리포트 타입만 가져온다 — 세 종류를 동시에 가져오면 불필요한 로드.
      if (reportType === 'burndown') {
        const query = sprintId ? `?sprintId=${sprintId}` : ''
        const burndown = await api.get<BurndownPoint[]>(`/api/projects/${active}/reports/burndown${query}`)
        setState((s) => ({ ...s, loading: false, offline: false, error: null, burndown }))
      } else if (reportType === 'velocity') {
        const velocity = await api.get<VelocityEntry[]>(`/api/projects/${active}/reports/velocity`)
        setState((s) => ({ ...s, loading: false, offline: false, error: null, velocity }))
      } else {
        const cumulativeFlow = await api.get<CumulativeFlowPoint[]>(
          `/api/projects/${active}/reports/cumulative-flow`,
        )
        setState((s) => ({ ...s, loading: false, offline: false, error: null, cumulativeFlow }))
      }
    } catch (e) {
      const offline = e instanceof ApiError && e.isOffline
      setState((s) => ({ ...s, loading: false, offline, error: offline ? null : String(e) }))
    }
  }, [activeProjectId, reportType, sprintId])

  useEffect(() => {
    void load()
  }, [load])

  return {
    ...state,
    reload: load,
  }
}
