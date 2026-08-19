import { useCallback, useEffect, useState } from 'react'
import type {
  AutomationActionType,
  AutomationExecution,
  AutomationRule,
  AutomationRuleDraft,
  CreateAutomationRule,
  TriggerType,
} from '@waggle/contracts'
import { ApiError, api } from '@/lib/api'
import { useActiveProjectId } from '@/lib/project'

/**
 * FR-34: 자동화 규칙 — 트리거·조건·액션.
 *
 * 프로젝트 단위로 규칙을 관리한다. 규칙은 이벤트(트리거)가 발화하면
 * 조건을 검사하고 액션을 수행한다. 액션은 권한 게이트(FR-22)를 통과해야 실행된다.
 */
export function useAutomation() {
  const activeProjectId = useActiveProjectId()
  const [state, setState] = useState({
    loading: true,
    offline: false,
    error: null as string | null,
    rules: [] as AutomationRule[],
  })

  const load = useCallback(async (projectId?: string) => {
    const active = projectId ?? activeProjectId
    if (!active) {
      setState({ loading: false, offline: false, error: null, rules: [] })
      return
    }
    try {
      const rules = await api
        .get<AutomationRule[]>(`/api/projects/${active}/automation-rules`)
        .catch(() => [] as AutomationRule[])
      setState({ loading: false, offline: false, error: null, rules })
    } catch (e) {
      const offline = e instanceof ApiError && e.isOffline
      setState((s) => ({ ...s, loading: false, offline, error: offline ? null : String(e) }))
    }
  }, [activeProjectId])

  useEffect(() => {
    void load()
  }, [load])

  /** 규칙 생성 — 서버가 권한 게이트를 통과한 후 저장한다. */
  const createRule = useCallback(
    async (input: Omit<CreateAutomationRule, 'projectId'>) => {
      const active = activeProjectId
      if (!active) return null
      const rule = await api.post<AutomationRule>(`/api/projects/${active}/automation-rules`, {
        ...input,
        projectId: active,
      })
      setState((s) => ({ ...s, rules: [...s.rules, rule] }))
      return rule
    },
    [activeProjectId],
  )

  /** 규칙 토글 — 활성화/비활성화. */
  const toggleRule = useCallback(
    async (ruleId: string, enabled: boolean) => {
      // 낙관적 갱신
      setState((s) => ({
        ...s,
        rules: s.rules.map((r) => (r.id === ruleId ? { ...r, enabled } : r)),
      }))
      try {
        const updated = await api.put<AutomationRule>(`/api/automation-rules/${ruleId}`, {
          enabled,
        })
        setState((s) => ({
          ...s,
          rules: s.rules.map((r) => (r.id === ruleId ? updated : r)),
        }))
      } catch {
        // 실패하면 되돌린다
        setState((s) => ({
          ...s,
          rules: s.rules.map((r) => (r.id === ruleId ? { ...r, enabled: !enabled } : r)),
        }))
      }
    },
    [],
  )

  /** 실행 이력 조회 — 규칙별. */
  const loadExecutions = useCallback(async (ruleId: string): Promise<AutomationExecution[]> => {
    try {
      return await api
        .get<AutomationExecution[]>(`/api/automation-rules/${ruleId}/executions`)
        .catch(() => [] as AutomationExecution[])
    } catch {
      return []
    }
  }, [])

  /** 자연어 → 규칙 초안 (AI). 저장하지 않고 초안만 받아 폼을 채운다. */
  const draftRule = useCallback(
    async (
      description: string,
    ): Promise<{ rule: AutomationRuleDraft | null; raw: string } | null> => {
      const active = activeProjectId
      if (!active) return null
      return api.post<{ rule: AutomationRuleDraft | null; raw: string }>(
        `/api/projects/${active}/automation-rules/draft`,
        { description },
      )
    },
    [activeProjectId],
  )

  return {
    ...state,
    reload: load,
    createRule,
    toggleRule,
    loadExecutions,
    draftRule,
  }
}

/** 트리거 종류 라벨 — UI 표시용 단일 출처. */
export const TRIGGER_LABEL: Record<TriggerType, string> = {
  item_created: '아이템 생성',
  item_status_changed: '상태 전이',
  item_assigned: '담당자 배정',
  sprint_started: '스프린트 시작',
  sprint_closed: '스프린트 종료',
  pr_merged: 'PR 머지',
  due_passed: '기한 초과',
}

/** 자동화 액션 종류 라벨. */
export const AUTOMATION_ACTION_LABEL: Record<AutomationActionType, string> = {
  transition: '상태 전이',
  assign: '담당자 배정',
  add_label: '라벨 추가',
  send_notification: '노티 발송',
  set_points: '포인트 설정',
}
