import { useCallback, useEffect, useState } from 'react'
import type { CodingSession, CodingTurn, ProjectCodingConfig, ProgressFile, WorkspaceEntry } from '@waggle/contracts'
import { ApiError, api } from '@/lib/api'
import { useActiveProjectId } from '@/lib/project'
import { useStream } from '@/lib/use-stream'

export interface SessionDetail extends CodingSession {
  turns: CodingTurn[]
  tree: WorkspaceEntry[]
}

/**
 * 코딩 에이전트 세션 (FR-26).
 *
 * 프로젝트 코딩 설정이 영구적으로 물린다 — 세션 시작 시 자동으로 읽어 적용한다.
 * 승인 대기 턴은 사용자가 알림에서 승인해야 이어진다.
 * 플랜 모드는 런타임 토글 — 헤더의 📋 버튼으로 중간에 켜고 끈다.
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
  const [config, setConfig] = useState<ProjectCodingConfig | null>(null)
  const [configLoading, setConfigLoading] = useState(false)

  const loadSession = useCallback(async (sessionId: string) => {
    const active = await api.get<SessionDetail>(`/api/coding-sessions/${sessionId}`)
    setState((s) => ({ ...s, active }))
  }, [])

  const loadConfig = useCallback(async () => {
    if (!projectId) return
    setConfigLoading(true)
    try {
      const cfg = await api.get<ProjectCodingConfig>(`/api/projects/${projectId}/coding-config`)
      setConfig(cfg)
    } catch {
      // 설정이 없으면 기본값 — 세션 시작 시 서버가 자동 생성한다.
    } finally {
      setConfigLoading(false)
    }
  }, [projectId])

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
    void loadConfig()
  }, [load, loadConfig])

  useStream(['approval_request.resolved', 'notification.created'], () => {
    setState((s) => {
      if (s.active) void loadSession(s.active.id)
      return s
    })
  })

  /** 프로젝트 코딩 설정 갱신 — 프로젝트에 영구적으로 저장된다. */
  const updateConfig = useCallback(
    async (input: Partial<ProjectCodingConfig>) => {
      if (!projectId) return
      const updated = await api.put<ProjectCodingConfig>(`/api/projects/${projectId}/coding-config`, input)
      setConfig(updated)
      return updated
    },
    [projectId],
  )

  /** 세션 시작 — projectId만. 나머지는 프로젝트 설정에서 자동 적용. */
  /**
   * 세션 시작.
   *
   * `epicId` 를 주면 그 에픽의 승인된 팀 문서와 하위 이슈가 EPIC.md 로 깔린 채 열린다 —
   * 한 작업이 아니라 에픽 전체를 근거로 코딩하는 경로다(FR-26). `workItemId` 를 함께
   * 주면 서버가 그 아이템이 속한 에픽으로 덮어쓴다.
   */
  const start = useCallback(
    async (opts: { title?: string; workItemId?: string; epicId?: string }) => {
      if (!projectId) return
      const created = await api.post<CodingSession>('/api/coding-sessions', {
        projectId,
        ...(opts.title ? { title: opts.title } : {}),
        ...(opts.workItemId ? { workItemId: opts.workItemId } : {}),
        ...(opts.epicId ? { epicId: opts.epicId } : {}),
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

  /** 세션 런타임 업데이트 — 플랜 모드를 중간에 켜고 끈다. */
  const update = useCallback(
    async (sessionId: string, patch: { planMode?: boolean }) => {
      const updated = await api.patch<CodingSession>(`/api/coding-sessions/${sessionId}`, patch)
      await loadSession(updated.id)
      return updated
    },
    [loadSession],
  )

  /** 파일 읽기 — UI 파일 뷰어가 트리에서 파일을 클릭했을 때 쓴다. */
  const readFile = useCallback(async (sessionId: string, path: string) => {
    return api.get<{ content: string; path: string }>(
      `/api/coding-sessions/${sessionId}/files/${encodeURIComponent(path)}`,
    )
  }, [])

  /** progress.md 조회 — 이어가기 배너용. */
  const getProgress = useCallback(async (sessionId: string) => {
    return api.get<ProgressFile>(`/api/coding-sessions/${sessionId}/progress`)
  }, [])

  return {
    ...state,
    projectId,
    config,
    configLoading,
    reload: load,
    select: loadSession,
    start,
    send,
    close,
    update,
    updateConfig,
    readFile,
    getProgress,
    reloadConfig: loadConfig,
  }
}
