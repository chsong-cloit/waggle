import { useCallback, useEffect, useState } from 'react'
import type { CodingSession, CodingTurn, WorkspaceEntry } from '@waggle/contracts'
import { ApiError, api } from '@/lib/api'
import { useActiveProjectId } from '@/lib/project'
import { useStream } from '@/lib/use-stream'

export interface SessionDetail extends CodingSession {
  turns: CodingTurn[]
  tree: WorkspaceEntry[]
}

/**
 * 코딩 세션 (FR-26).
 *
 * 승인 대기 턴은 사용자가 알림에서 승인해야 이어진다. 승인은 이 화면 밖에서 일어나므로
 * 스트림으로 밀려오는 승인 처리 신호에 맞춰 다시 읽는다 — 사용자가 새로고침하게 두면
 * "승인했는데 아무 일도 안 일어난다"로 읽힌다.
 */
export function useCoding() {
  const projectId = useActiveProjectId()
  const [state, setState] = useState({
    loading: true,
    offline: false,
    error: null as string | null,
    sessions: [] as CodingSession[],
    active: null as SessionDetail | null,
    thinking: false,
  })

  const loadSession = useCallback(async (sessionId: string) => {
    const active = await api.get<SessionDetail>(`/api/coding-sessions/${sessionId}`)
    setState((s) => ({ ...s, active }))
  }, [])

  const load = useCallback(
    async (sessionId?: string) => {
      if (!projectId) {
        setState((s) => ({ ...s, loading: false, sessions: [], active: null }))
        return
      }
      try {
        const sessions = await api.get<CodingSession[]>(`/api/coding-sessions?projectId=${projectId}`)
        const targetId = sessionId ?? sessions[0]?.id
        const active = targetId
          ? await api.get<SessionDetail>(`/api/coding-sessions/${targetId}`)
          : null
        setState((s) => ({ ...s, loading: false, offline: false, error: null, sessions, active }))
      } catch (e) {
        const offline = e instanceof ApiError && e.isOffline
        setState((s) => ({ ...s, loading: false, offline, error: offline ? null : String(e) }))
      }
    },
    [projectId],
  )

  useEffect(() => {
    void load()
  }, [load])

  // 승인이 처리되면 세션이 이어서 진행된다 — 그 결과를 받아 온다.
  useStream(['approval_request.resolved', 'notification.created'], () => {
    setState((s) => {
      if (s.active) void loadSession(s.active.id)
      return s
    })
  })

  const start = useCallback(
    async (title: string, workItemId?: string) => {
      if (!projectId) return
      const created = await api.post<CodingSession>('/api/coding-sessions', {
        projectId,
        title,
        ...(workItemId ? { workItemId } : {}),
      })
      await load(created.id)
      return created
    },
    [load, projectId],
  )

  const send = useCallback(
    async (content: string) => {
      if (!state.active) return
      setState((s) => ({ ...s, thinking: true }))
      try {
        const next = await api.post<SessionDetail>(
          `/api/coding-sessions/${state.active.id}/messages`,
          { content },
        )
        setState((s) => ({ ...s, active: next, thinking: false }))
      } catch (e) {
        setState((s) => ({ ...s, thinking: false, error: e instanceof Error ? e.message : String(e) }))
      }
    },
    [state.active],
  )

  const close = useCallback(
    async (sessionId: string) => {
      await api.post(`/api/coding-sessions/${sessionId}/close`, {})
      await load()
    },
    [load],
  )

  return { ...state, projectId, reload: load, select: loadSession, start, send, close }
}
