import { useCallback, useEffect, useState } from 'react'
import type { Bundle, CalendarEvent, Doc, UpdateWorkItem, WorkItem, WorkItemKind } from '@waggle/contracts'
import { ApiError, api } from '@/lib/api'

/** 상세 화면에 함께 내려오는 하위 항목 요약. */
export interface ChildItem {
  id: string
  displayId: string
  number: number
  kind: WorkItemKind
  title: string
  status: string
  assignee: string | null
}

export interface DetailItem extends WorkItem {
  displayId: string
  blockedByIds: string[]
  blocksIds: string[]
  /** 표준 이슈면 하위 태스크, 에픽이면 소속 이슈. */
  children: ChildItem[]
}

/**
 * 워크 아이템 상세 (FR-6·4·12).
 *
 * 번들은 **파생물**이라 없으면 만들면 된다 — 상세를 열었는데 번들이 아직 없다고 빈 패널을
 * 보여주는 대신 즉시 구성한다(AD-14 는 결정적 신호만 쓰므로 재구성이 항상 같은 결과다).
 */
/** 진행 중인 자료 재구성 — 같은 항목에 대해 한 번만 돈다. */
const building = new Map<string, Promise<unknown>>()

export function useWorkItem(workItemId: string | null) {
  const [state, setState] = useState({
    loading: true,
    offline: false,
    error: null as string | null,
    item: null as DetailItem | null,
    bundle: null as Bundle | null,
    meetings: [] as CalendarEvent[],
    docs: [] as Doc[],
  })

  const load = useCallback(async () => {
    if (!workItemId) {
      setState((s) => ({ ...s, loading: false, item: null, bundle: null, meetings: [] }))
      return
    }
    try {
      const item = await api.get<DetailItem>(`/api/work-items/${workItemId}`)
      const [bundle, meetings, docs] = await Promise.all([
        api
          .get<Bundle | null>(`/api/work-items/${workItemId}/bundle`)
          // 자료가 없으면 만든다 — 파생물이므로 빈 화면을 보일 이유가 없다.
          .then((b) => {
            if (b) return b
            const inFlight = building.get(workItemId)
            if (inFlight) return inFlight as Promise<Bundle>
            const p = api
              .post<Bundle>(`/api/work-items/${workItemId}/bundle/build`, {})
              .finally(() => building.delete(workItemId))
            building.set(workItemId, p)
            return p
          })
          .catch(() => null),
        api.get<CalendarEvent[]>(`/api/work-items/${workItemId}/meetings`).catch(() => []),
        api.get<Doc[]>(`/api/docs?projectId=${item.projectId}`).catch(() => []),
      ])
      setState({ loading: false, offline: false, error: null, item, bundle, meetings, docs })
    } catch (e) {
      const offline = e instanceof ApiError && e.isOffline
      setState((s) => ({ ...s, loading: false, offline, error: offline ? null : String(e) }))
    }
  }, [workItemId])

  useEffect(() => {
    void load()
  }, [load])

  /**
   * 필드 편집.
   *
   * 낙관적 갱신 후 서버 응답으로 덮는다 — 입력 중 값이 되돌아가 보이는 깜빡임을 막으면서
   * 최종 상태는 서버가 정하게 한다. 실패하면 예외를 그대로 올려 입력 컴포넌트가
   * 자기 값을 서버 값으로 되돌린다.
   */
  const patch = useCallback(
    async (input: UpdateWorkItem) => {
      if (!workItemId) return
      setState((s) => (s.item ? { ...s, item: { ...s.item, ...input } as DetailItem } : s))
      const updated = await api.post<WorkItem>(`/api/work-items/${workItemId}`, input)
      setState((s) => (s.item ? { ...s, item: { ...s.item, ...updated } } : s))
    },
    [workItemId],
  )

  const rebuild = useCallback(async () => {
    if (!workItemId) return
    const bundle = await api.post<Bundle>(`/api/work-items/${workItemId}/bundle/build`, {})
    setState((s) => ({ ...s, bundle }))
  }, [workItemId])

  /** 부적합 표시(무관/불충분). `null` 이면 해제 — 개인별로 집계하지 않는다(SM-1 견제). */
  const markUnfit = useCallback(
    async (itemId: string, reason: 'irrelevant' | 'insufficient' | null) => {
      await api.post(`/api/bundle-items/${itemId}/unfit`, { reason })
      await load()
    },
    [load],
  )

  const requestPromotion = useCallback(
    async (docId: string) => {
      await api.post(`/api/docs/${docId}/promotion-requests`, {})
      await load()
    },
    [load],
  )

  /**
   * 하위 항목 추가.
   *
   * 부모를 이 항목으로 못박아 만든다 — 계층 검증(레벨 한 단 차이)과 에픽 역참조는
   * 서버가 `parentId` 로부터 유도하므로 화면이 에픽을 따로 챙기지 않는다.
   */
  const addChild = useCallback(
    async (title: string, kind: WorkItemKind) => {
      if (!state.item) return
      await api.post('/api/work-items', {
        projectId: state.item.projectId,
        kind,
        title,
        parentId: state.item.id,
      })
      await load()
    },
    [load, state.item],
  )

  return { ...state, reload: load, patch, rebuild, markUnfit, requestPromotion, addChild }
}
