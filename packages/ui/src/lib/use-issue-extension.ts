import { useCallback, useEffect, useState } from 'react'
import type {
  ActivityEntry,
  CreateIssueLink,
  CustomFieldDef,
  IssueLink,
  LinkType,
  SessionMapping,
} from '@waggle/contracts'
import { ApiError, api } from '@/lib/api'

/**
 * FR-31: 이슈 모델 확장 — 활동 이력·워치·투표·이슈 링크.
 *
 * 상세 화면에서 한 워크 아이템에 대한 부가 데이터를 모은다.
 * 본문·상태 등 기본 필드는 useWorkItem 이 담당하고, 여기는 FR-31 로 추가된
 * 관계성 데이터(이력·링크)와 참여 데이터(워치·투표)만 담당한다.
 */
export interface CustomFieldValueWithDef {
  id: string
  fieldId: string
  workItemId: string
  value: unknown
  fieldName: string
  fieldType: CustomFieldDef['type']
  options: string[]
}

export function useIssueExtension(workItemId: string | null) {
  const [state, setState] = useState({
    loading: true,
    offline: false,
    error: null as string | null,
    activity: [] as ActivityEntry[],
    links: [] as IssueLink[],
    /** 현재 사용자가 워치 중인지. 서버가 안 내려주면 false. */
    watching: false,
    /** 현재 사용자가 투표했는지. */
    voted: false,
    /** 총 투표 수. */
    voteCount: 0,
    /** 총 워처 수. */
    watcherCount: 0,
    /** 커스텀 필드 값. */
    customFieldValues: [] as CustomFieldValueWithDef[],
    /** FR-38: 이 스토리에 연결된 세션 매핑(최근 순). */
    sessions: [] as SessionMapping[],
  })

  const load = useCallback(async () => {
    if (!workItemId) {
      setState((s) => ({
        ...s,
        loading: false,
        activity: [],
        links: [],
        watching: false,
        voted: false,
        voteCount: 0,
        watcherCount: 0,
        customFieldValues: [],
        sessions: [],
      }))
      return
    }
    try {
      const [activity, links, customFieldValues, sessions] = await Promise.all([
        api.get<ActivityEntry[]>(`/api/work-items/${workItemId}/activity`).catch(() => [] as ActivityEntry[]),
        api.get<IssueLink[]>(`/api/work-items/${workItemId}/links`).catch(() => [] as IssueLink[]),
        api.get<CustomFieldValueWithDef[]>(`/api/work-items/${workItemId}/custom-field-values`).catch(() => [] as CustomFieldValueWithDef[]),
        api.get<SessionMapping[]>(`/api/work-items/${workItemId}/sessions`).catch(() => [] as SessionMapping[]),
      ])
      // 워치·투표 상태는 별도 엔드포인트에서 가져온다 — 404(미구현)면 기본값.
      const watchState = await api
        .get<{ watching: boolean; watcherCount: number }>(`/api/work-items/${workItemId}/watch`)
        .catch(() => ({ watching: false, watcherCount: 0 }))
      const voteState = await api
        .get<{ voted: boolean; voteCount: number }>(`/api/work-items/${workItemId}/vote`)
        .catch(() => ({ voted: false, voteCount: 0 }))
      setState({
        loading: false,
        offline: false,
        error: null,
        activity,
        links,
        customFieldValues,
        sessions,
        watching: watchState.watching,
        watcherCount: watchState.watcherCount,
        voted: voteState.voted,
        voteCount: voteState.voteCount,
      })
    } catch (e) {
      const offline = e instanceof ApiError && e.isOffline
      setState((s) => ({ ...s, loading: false, offline, error: offline ? null : String(e) }))
    }
  }, [workItemId])

  useEffect(() => {
    void load()
  }, [load])

  /** 워치 토글 — 서버가 토글 동작을 보장한다. */
  const toggleWatch = useCallback(async () => {
    if (!workItemId) return
    // 낙관적 갱신
    setState((s) => ({
      ...s,
      watching: !s.watching,
      watcherCount: s.watching ? Math.max(0, s.watcherCount - 1) : s.watcherCount + 1,
    }))
    try {
      const result = await api.post<{ watching: boolean; watcherCount: number }>(
        `/api/work-items/${workItemId}/watch`,
        {},
      )
      setState((s) => ({ ...s, watching: result.watching, watcherCount: result.watcherCount }))
    } catch {
      // 실패하면 되돌린다
      setState((s) => ({
        ...s,
        watching: !s.watching,
        watcherCount: s.watching ? s.watcherCount + 1 : Math.max(0, s.watcherCount - 1),
      }))
    }
  }, [workItemId])

  /** 투표 토글 — 서버가 토글 동작을 보장한다. */
  const toggleVote = useCallback(async () => {
    if (!workItemId) return
    setState((s) => ({
      ...s,
      voted: !s.voted,
      voteCount: s.voted ? Math.max(0, s.voteCount - 1) : s.voteCount + 1,
    }))
    try {
      const result = await api.post<{ voted: boolean; voteCount: number }>(
        `/api/work-items/${workItemId}/vote`,
        {},
      )
      setState((s) => ({ ...s, voted: result.voted, voteCount: result.voteCount }))
    } catch {
      setState((s) => ({
        ...s,
        voted: !s.voted,
        voteCount: s.voted ? s.voteCount + 1 : Math.max(0, s.voteCount - 1),
      }))
    }
  }, [workItemId])

  /** 이슈 링크 생성. */
  const createLink = useCallback(
    async (input: CreateIssueLink) => {
      if (!workItemId) return
      const link = await api.post<IssueLink>(`/api/work-items/${workItemId}/links`, input)
      setState((s) => ({ ...s, links: [...s.links, link] }))
      return link
    },
    [workItemId],
  )

  /** 이슈 링크 삭제 — DELETE 는 api 에 없으므로 별도 엔드포인트 패턴. */
  const removeLink = useCallback(
    async (linkId: string) => {
      if (!workItemId) return
      await api.post<{ ok: boolean }>(`/api/work-items/${workItemId}/links/${linkId}/delete`, {})
      setState((s) => ({ ...s, links: s.links.filter((l) => l.id !== linkId) }))
    },
    [workItemId],
  )

  /** 커스텀 필드 값 upsert — 저장/갱신. */
  const upsertCustomFieldValue = useCallback(
    async (fieldId: string, value: unknown) => {
      if (!workItemId) return
      await api.post(`/api/work-items/${workItemId}/custom-field-values/${fieldId}`, { value })
      await load()
    },
    [workItemId, load],
  )

  /** 커스텀 필드 값 삭제. */
  const deleteCustomFieldValue = useCallback(
    async (fieldId: string) => {
      if (!workItemId) return
      await api.post(`/api/work-items/${workItemId}/custom-field-values/${fieldId}/delete`, {})
      setState((s) => ({
        ...s,
        customFieldValues: s.customFieldValues.filter((v) => v.fieldId !== fieldId),
      }))
    },
    [workItemId],
  )

  return {
    ...state,
    reload: load,
    toggleWatch,
    toggleVote,
    createLink,
    removeLink,
    upsertCustomFieldValue,
    deleteCustomFieldValue,
  }
}

/** 링크 종류 라벨 — UI 표시용 단일 출처. */
export const LINK_TYPE_LABEL: Record<LinkType, string> = {
  blocks: '막음',
  relates: '관련',
  duplicates: '중복',
  clones: '복제',
}
