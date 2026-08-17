import { useCallback, useEffect, useMemo, useState } from 'react'
import type { CalendarEvent, EventVisibility } from '@waggle/contracts'
import { ApiError, api } from '@/lib/api'
import { useActiveProjectId } from '@/lib/project'

/** 주 시작(월요일) 자정. 캘린더는 주 단위 격자다. */
function weekStart(base: Date): Date {
  const d = new Date(base)
  d.setHours(0, 0, 0, 0)
  // getDay(): 0=일. 월요일 시작으로 옮긴다.
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7))
  return d
}

export const HOURS = [9, 10, 11, 12, 13, 14, 15, 16, 17, 18] as const

/**
 * 캘린더 (FR-11·12, AD-16).
 *
 * 가시성 투영은 **서버가** 한다 — 여기서 title 을 가리거나 거르지 않는다. 클라이언트가
 * 필터링한다는 것은 이미 데이터가 내려왔다는 뜻이고, 그러면 개발자 도구로 다 보인다.
 */
export function useCalendar() {
  const projectId = useActiveProjectId()
  const [weekOffset, setWeekOffset] = useState(0)
  const [state, setState] = useState({
    loading: true,
    offline: false,
    error: null as string | null,
    events: [] as CalendarEvent[],
  })

  const from = useMemo(() => {
    const base = new Date()
    base.setDate(base.getDate() + weekOffset * 7)
    return weekStart(base)
  }, [weekOffset])

  const to = useMemo(() => {
    const end = new Date(from)
    end.setDate(end.getDate() + 7)
    return end
  }, [from])

  const load = useCallback(async () => {
    try {
      const query = new URLSearchParams({ from: from.toISOString(), to: to.toISOString() })
      if (projectId) query.set('projectId', projectId)
      const events = await api.get<CalendarEvent[]>(`/api/calendar?${query.toString()}`)
      setState({ loading: false, offline: false, error: null, events })
    } catch (e) {
      const offline = e instanceof ApiError && e.isOffline
      setState((s) => ({ ...s, loading: false, offline, error: offline ? null : String(e) }))
    }
  }, [from, projectId, to])

  useEffect(() => {
    void load()
  }, [load])

  const create = useCallback(
    async (title: string, startsAt: Date, visibility: EventVisibility = 'busy_only') => {
      const endsAt = new Date(startsAt.getTime() + 60 * 60 * 1000)
      await api.post('/api/calendar', {
        ...(projectId ? { projectId } : {}),
        title,
        visibility,
        startsAt: startsAt.toISOString(),
        endsAt: endsAt.toISOString(),
      })
      await load()
    },
    [load, projectId],
  )

  /**
   * 월–일 7칸.
   *
   * 시안은 평일 5열이지만 그대로 두면 **주말 일정이 화면에서 사라진다** — 조회 범위에는
   * 들어오는데 렌더할 칸이 없어서 조용히 빠지고, 사용자는 일정이 없다고 읽는다.
   * 비어 있는 두 칸을 감수하는 편이 있는 일정을 숨기는 것보다 낫다.
   */
  const days = useMemo(
    () =>
      Array.from({ length: 7 }, (_, i) => {
        const d = new Date(from)
        d.setDate(d.getDate() + i)
        return d
      }),
    [from],
  )

  /** `[요일 인덱스][시각]` 으로 이벤트를 꽂는다. 시작 시각이 속한 칸에 놓는다. */
  const grid = useMemo(() => {
    const map = new Map<string, CalendarEvent[]>()
    for (const e of state.events) {
      const start = new Date(e.startsAt)
      const dayIndex = days.findIndex((d) => d.toDateString() === start.toDateString())
      if (dayIndex === -1) continue
      const hour = start.getHours()
      const key = `${dayIndex}:${hour}`
      map.set(key, [...(map.get(key) ?? []), e])
    }
    return map
  }, [days, state.events])

  const rangeLabel = `${from.toLocaleDateString('ko-KR', { month: 'long', day: 'numeric' })} – ${days[6].toLocaleDateString('ko-KR', { month: 'long', day: 'numeric' })}`

  return { ...state, projectId, days, grid, rangeLabel, weekOffset, setWeekOffset, reload: load, create }
}
