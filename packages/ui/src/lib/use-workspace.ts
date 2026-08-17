import { useCallback, useEffect, useState } from 'react'
import type {
  ChatMessage,
  ChatSession,
  CodeExecution,
  Doc,
  SandboxPolicy,
} from '@waggle/contracts'
import { ApiError, api } from '@/lib/api'
import { useActiveProjectId } from '@/lib/project'

export interface SessionDetail extends ChatSession {
  messages: ChatMessage[]
  executions: CodeExecution[]
  docs: Array<{ docId: string; revision: number; title: string }>
}

/**
 * 워크스페이스 (FR-18·19).
 *
 * 세션 목록과 상세를 한 훅으로 묶는다 — 메시지를 보내면 세션의 `updatedAt` 이 바뀌어
 * 목록 정렬도 함께 움직이므로, 두 훅으로 나누면 항상 한 박자 어긋난다.
 */
export function useWorkspace() {
  const projectId = useActiveProjectId()
  const [state, setState] = useState({
    loading: true,
    offline: false,
    error: null as string | null,
    sessions: [] as ChatSession[],
    active: null as SessionDetail | null,
    teamDocs: [] as Doc[],
    policy: null as SandboxPolicy | null,
  })

  const loadSession = useCallback(async (sessionId: string) => {
    const active = await api.get<SessionDetail>(`/api/chat-sessions/${sessionId}`)
    setState((s) => ({ ...s, active }))
  }, [])

  const load = useCallback(async (sessionId?: string) => {
    try {
      if (!projectId) {
        setState((s) => ({ ...s, loading: false, offline: false, sessions: [], active: null }))
        return
      }
      const [sessions, docs, policy] = await Promise.all([
        api.get<ChatSession[]>(`/api/chat-sessions?projectId=${projectId}`),
        api.get<Doc[]>(`/api/docs?projectId=${projectId}`),
        api.get<SandboxPolicy>('/api/code-executions/policy'),
      ])
      const targetId = sessionId ?? sessions[0]?.id
      const active = targetId ? await api.get<SessionDetail>(`/api/chat-sessions/${targetId}`) : null
      setState({
        loading: false,
        offline: false,
        error: null,
        sessions,
        active,
        // 첨부 가능한 것은 승인된 팀 문서뿐이다 — 목록에서 미리 걸러 실패할 선택지를 안 보여준다.
        teamDocs: docs.filter((d) => d.status === 'team' && d.approvedRevision !== null),
        policy,
      })
    } catch (e) {
      const offline = e instanceof ApiError && e.isOffline
      // 저하 동작(NFR-4): 이미 받아 둔 대화는 지우지 않는다.
      setState((s) => ({ ...s, loading: false, offline, error: offline ? null : String(e) }))
    }
  }, [projectId])

  useEffect(() => {
    void load()
  }, [load])

  const createSession = useCallback(
    async (title: string) => {
      if (!projectId) return
      const created = await api.post<ChatSession>('/api/chat-sessions', { projectId, title })
      await load(created.id)
    },
    [load, projectId],
  )

  const send = useCallback(
    async (content: string) => {
      if (!state.active) return
      await api.post(`/api/chat-sessions/${state.active.id}/messages`, { content })
      await loadSession(state.active.id)
    },
    [loadSession, state.active],
  )

  const attachDoc = useCallback(
    async (docId: string) => {
      if (!state.active) return
      await api.post(`/api/chat-sessions/${state.active.id}/docs`, { docId })
      await loadSession(state.active.id)
    },
    [loadSession, state.active],
  )

  /** 계획만 만든다 — 실행은 승인 화면(수신함)을 거쳐야 한다. */
  const planCode = useCallback(
    async (request: string) => {
      if (!state.active) return
      await api.post(`/api/chat-sessions/${state.active.id}/code-executions`, { request })
      await loadSession(state.active.id)
    },
    [loadSession, state.active],
  )

  const amendCode = useCallback(
    async (executionId: string, code: string) => {
      await api.post(`/api/code-executions/${executionId}/code`, { code })
      if (state.active) await loadSession(state.active.id)
    },
    [loadSession, state.active],
  )

  return {
    ...state,
    projectId,
    reload: load,
    selectSession: loadSession,
    createSession,
    send,
    attachDoc,
    planCode,
    amendCode,
  }
}
