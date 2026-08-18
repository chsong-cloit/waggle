import { useCallback, useEffect, useState } from 'react'
import type { CreateCustomField, CustomFieldDef } from '@waggle/contracts'
import { ApiError, api } from '@/lib/api'
import { useActiveProjectId } from '@/lib/project'

/**
 * FR-31: 커스텀 필드 정의 — 프로젝트별 이슈 확장 필드.
 *
 * 서버(GET/POST /api/projects/:id/custom-fields)는 진작 있었으나 이 정의를 관리하는 화면이
 * 없었다. 이 훅이 그 간극을 메운다 — 값 편집은 `use-issue-extension` 이, 정의 관리는 여기가 한다.
 */
export function useCustomFields() {
  const activeProjectId = useActiveProjectId()
  const [state, setState] = useState({
    loading: true,
    offline: false,
    error: null as string | null,
    fields: [] as CustomFieldDef[],
  })

  const load = useCallback(
    async (projectId?: string) => {
      const active = projectId ?? activeProjectId
      if (!active) {
        setState((s) => ({ ...s, loading: false, fields: [] }))
        return
      }
      try {
        const fields = await api
          .get<CustomFieldDef[]>(`/api/projects/${active}/custom-fields`)
          .catch(() => [] as CustomFieldDef[])
        setState({ loading: false, offline: false, error: null, fields })
      } catch (e) {
        const offline = e instanceof ApiError && e.isOffline
        setState((s) => ({ ...s, loading: false, offline, error: offline ? null : String(e) }))
      }
    },
    [activeProjectId],
  )

  useEffect(() => {
    void load()
  }, [load])

  /** 커스텀 필드 정의 생성 — applicableKinds 를 생략하면 서버가 전 타입에 적용한다. */
  const create = useCallback(
    async (
      input: Omit<CreateCustomField, 'projectId' | 'applicableKinds'> & {
        applicableKinds?: CreateCustomField['applicableKinds']
      },
    ) => {
      const active = activeProjectId
      if (!active) return null
      const field = await api.post<CustomFieldDef>(`/api/projects/${active}/custom-fields`, {
        ...input,
        projectId: active,
      })
      setState((s) => ({ ...s, fields: [...s.fields, field] }))
      return field
    },
    [activeProjectId],
  )

  return { ...state, reload: load, create }
}

/** 커스텀 필드 타입 라벨 — UI 표시용 단일 출처. */
export const CUSTOM_FIELD_TYPE_LABEL: Record<CustomFieldDef['type'], string> = {
  text: '텍스트',
  number: '숫자',
  select: '선택',
  date: '날짜',
  user: '사용자',
}
