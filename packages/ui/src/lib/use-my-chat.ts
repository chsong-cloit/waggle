import { useCallback, useEffect, useState } from 'react'
import type { ChatMessage, ChatSession, Doc } from '@waggle/contracts'
import { ApiError, api } from '@/lib/api'

export interface MyChatDetail extends ChatSession {
  messages: ChatMessage[]
  docs: Array<{ docId: string; revision: number; title: string }>
}

/**
 * 내 AI 챗 (개인 스코프).
 *
 * 워크스페이스(`use-workspace`)와 형태는 닮았지만 **프로젝트가 없다** — 그래서 훅을
 * 나눴다. 프로젝트 없는 경우를 워크스페이스 훅에 옵션으로 얹으면 팀 문서 첨부·코드
 * 실행 같은 팀 전용 경로마다 분기가 생기고, 그 분기 중 하나만 빠뜨려도 개인 대화에서
 * 팀 자원이 새어 나온다.
 *
 * 붙일 수 있는 문서는 **본인 개인 문서**뿐이다. 코드 실행은 없다 — 승인·감사를 귀속시킬
 * 프로젝트가 없기 때문이며, 서버도 같은 이유로 거부한다.
 */
export function useMyChat() {
  const [state, setState] = useState({
    loading: true,
    offline: false,
    error: null as string | null,
    sessions: [] as ChatSession[],
    active: null as MyChatDetail | null,
    myDocs: [] as Doc[],
  })

  const loadSession = useCallback(async (sessionId: string) => {
    const active = await api.get<MyChatDetail>(`/api/chat-sessions/${sessionId}`)
    setState((s) => ({ ...s, active }))
  }, [])

  const load = useCallback(async (sessionId?: string) => {
    try {
      // projectId 를 주지 않으면 서버가 내 개인 대화를 돌려준다.
      const sessions = await api.get<ChatSession[]>('/api/chat-sessions')
      const targetId = sessionId ?? sessions[0]?.id
      const active = targetId ? await api.get<MyChatDetail>(`/api/chat-sessions/${targetId}`) : null
      setState((s) => ({
        ...s,
        loading: false,
        offline: false,
        error: null,
        sessions,
        active,
      }))
    } catch (e) {
      const offline = e instanceof ApiError && e.isOffline
      // 저하 동작(NFR-4): 이미 받아 둔 대화는 지우지 않는다.
      setState((s) => ({ ...s, loading: false, offline, error: offline ? null : String(e) }))
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const createSession = useCallback(
    async (title: string) => {
      const created = await api.post<ChatSession>('/api/chat-sessions', {
        scope: 'personal',
        title,
      })
      await load(created.id)
    },
    [load],
  )

  const send = useCallback(
    async (content: string) => {
      if (!state.active) return
      await api.post(`/api/chat-sessions/${state.active.id}/messages`, { content })
      await loadSession(state.active.id)
    },
    [loadSession, state.active],
  )

  /**
   * 첨부 후보를 불러온다.
   *
   * 개인 문서는 프로젝트 안에 살기 때문에, 첨부하려면 어느 프로젝트의 내 문서인지
   * 골라야 한다. 대화 자체는 여전히 프로젝트 밖이다.
   */
  const loadMyDocs = useCallback(async (projectId: string) => {
    try {
      const docs = await api.get<Doc[]>(`/api/docs?projectId=${projectId}`)
      setState((s) => ({ ...s, myDocs: docs.filter((d) => d.visibility === 'personal') }))
    } catch {
      setState((s) => ({ ...s, myDocs: [] }))
    }
  }, [])

  const attachDoc = useCallback(
    async (docId: string) => {
      if (!state.active) return
      try {
        await api.post(`/api/chat-sessions/${state.active.id}/docs`, { docId })
        await loadSession(state.active.id)
      } catch (e) {
        setState((s) => ({ ...s, error: e instanceof ApiError ? e.message : String(e) }))
      }
    },
    [loadSession, state.active],
  )

  return {
    ...state,
    reload: load,
    selectSession: loadSession,
    createSession,
    send,
    loadMyDocs,
    attachDoc,
  }
}
