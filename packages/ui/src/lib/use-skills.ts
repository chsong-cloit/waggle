import { useCallback, useEffect, useState } from 'react'
import type { StartRun, Run } from '@waggle/contracts'
import { ApiError, api } from '@/lib/api'
import { useActiveProjectId } from '@/lib/project'
import { useStream } from '@/lib/use-stream'

/** 스킬 인덱스 항목 — 이름·설명·상태·도구 범위(AD-17 2단 지연 로딩 1단). */
interface SkillIndexEntry {
  name: string
  description: string
  origin: string
  /** 시드는 'builtin', DB 스킬은 DOC.status. */
  status: 'builtin' | 'team' | 'in_review' | 'draft'
  allowedTools: string[]
}

/** 스킬 상세 — params 스키마 포함. "스킬로 생성" 폼이 렌더한다. */
interface SkillManifest {
  name: string
  description: string
  params: Record<string, unknown> | null
  steps: Array<Record<string, unknown>>
}

/**
 * 스킬 목록·상세·실행 (Story 14.2).
 *
 * 스킬은 `skills` 단독 소유이며 상태가 없다(AD-17). 목록은 이름·설명 1줄만,
 * 상세는 params 스키마를 포함해 폼이 렌더한다.
 */
export function useSkills() {
  const projectId = useActiveProjectId()
  const [state, setState] = useState({
    loading: true,
    offline: false,
    error: null as string | null,
    skills: [] as SkillIndexEntry[],
    manifest: null as SkillManifest | null,
    running: null as Run | null,
  })

  const load = useCallback(async () => {
    try {
      const skills = await api.get<SkillIndexEntry[]>('/api/skills')
      setState((s) => ({ ...s, loading: false, offline: false, error: null, skills }))
    } catch (e) {
      const offline = e instanceof ApiError && e.isOffline
      setState((s) => ({ ...s, loading: false, offline, error: offline ? null : String(e) }))
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const loadManifest = useCallback(async (name: string) => {
    try {
      const manifest = await api.get<SkillManifest>(`/api/skills/${name}`)
      setState((s) => ({ ...s, manifest }))
      return manifest
    } catch (e) {
      const offline = e instanceof ApiError && e.isOffline
      setState((s) => ({ ...s, offline, error: offline ? null : String(e) }))
      return null
    }
  }, [])

  const run = useCallback(
    async (skillName: string, params: Record<string, unknown>) => {
      if (!projectId) return null
      try {
        const body: StartRun = { projectId, skillName, params, originKind: 'manual' }
        const result = await api.post<Run>('/api/runs', body)
        setState((s) => ({ ...s, running: result }))
        return result
      } catch (e) {
        setState((s) => ({ ...s, error: String(e) }))
        return null
      }
    },
    [projectId],
  )

  const cancel = useCallback(async (runId: string) => {
    try {
      const result = await api.post<Run>(`/api/runs/${runId}/cancel`, {})
      setState((s) => ({ ...s, running: result }))
      return result
    } catch (e) {
      setState((s) => ({ ...s, error: String(e) }))
      return null
    }
  }, [])

  const retry = useCallback(async (runId: string) => {
    try {
      const result = await api.post<Run>(`/api/runs/${runId}/retry`, {})
      setState((s) => ({ ...s, running: result }))
      return result
    } catch (e) {
      setState((s) => ({ ...s, error: String(e) }))
      return null
    }
  }, [])

  // 런 상태는 워커가 바꾼다 — 단일 스트림으로 밀어 받는다(AD-11).
  useStream(['run.changed', 'notification.created'], () => {
    setState((s) => {
      if (s.running) void load()
      return s
    })
  })

  return { ...state, load, loadManifest, run, cancel, retry }
}
