import { useCallback, useEffect, useState } from 'react'
import type { Permission, ProjectPermissions } from '@waggle/contracts'
import { api } from '@/lib/api'
import { useActiveProjectId } from '@/lib/project'

/**
 * FR-36: 내 프로젝트 권한 — 화면이 서버와 **같은 근거**로 무엇을 렌더할지 정한다.
 *
 * 서버는 이미 역할×권한으로 변이를 막지만(`ProjectService.assertPermission`), UI 가 그걸
 * 모르면 사용자는 버튼을 누른 뒤에야 403 을 만난다. 이 훅이 `GET /my-permissions` 를 읽어
 * 권한 없는 컨트롤을 애초에 감춘다. 역할·스킴 해석은 서버가 하고 화면은 결과만 읽는다.
 *
 * `can()` 은 **로딩 중·조회 실패 시 낙관적으로 허용**한다 — 판정을 아직 모를 때 소유자의
 * 버튼을 깜빡 숨기지 않기 위해서다. 실제 차단은 서버가 하므로 낙관은 안전하다(권한을 아는
 * 순간부터 제대로 감춘다).
 */
export function useMyPermissions() {
  const activeProjectId = useActiveProjectId()
  const [perms, setPerms] = useState<ProjectPermissions | null>(null)

  useEffect(() => {
    let cancelled = false
    if (!activeProjectId) {
      setPerms(null)
      return
    }
    api
      .get<ProjectPermissions>(`/api/projects/${activeProjectId}/my-permissions`)
      .then((p) => {
        if (!cancelled) setPerms(p)
      })
      .catch(() => {
        if (!cancelled) setPerms(null)
      })
    return () => {
      cancelled = true
    }
  }, [activeProjectId])

  const can = useCallback(
    (permission: Permission): boolean => (perms ? perms.permissions.includes(permission) : true),
    [perms],
  )

  return {
    role: perms?.role ?? null,
    permissions: perms?.permissions ?? [],
    can,
    loaded: perms !== null,
  }
}
