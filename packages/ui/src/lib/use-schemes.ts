import { useCallback, useEffect, useState } from 'react'
import type {
  NotificationEvent,
  NotificationRule,
  NotificationScheme,
  Permission,
  PermissionScheme,
  UpdateNotificationScheme,
  UpdatePermissionScheme,
} from '@waggle/contracts'
import { ApiError, api } from '@/lib/api'
import { useActiveProjectId } from '@/lib/project'

/** 권한 스킴 기본값 — 서버가 설정을 돌려주지 않을 때. */
const DEFAULT_PERMISSION_SCHEME: PermissionScheme = {
  projectId: '',
  rolePermissions: {
    owner: [
      'project_admin', 'project_write', 'board_edit', 'item_create', 'item_edit',
      'item_delete', 'item_transition', 'sprint_manage', 'release_manage',
      'automation_manage', 'workflow_edit', 'report_view',
    ],
    admin: [
      'project_write', 'board_edit', 'item_create', 'item_edit',
      'item_transition', 'sprint_manage', 'release_manage',
      'automation_manage', 'workflow_edit', 'report_view',
    ],
    member: ['item_create', 'item_edit', 'item_transition', 'report_view'],
    viewer: ['report_view'],
  },
  updatedAt: '',
}

/** 알림 스킴 기본값 — 서버가 설정을 돌려주지 않을 때. */
const DEFAULT_NOTIFICATION_RULES: NotificationRule[] = [
  { event: 'item_assigned', recipientType: 'assignee', recipientId: null },
  { event: 'item_mentioned', recipientType: 'custom', recipientId: null },
  { event: 'item_commented', recipientType: 'watchers', recipientId: null },
  { event: 'approval_requested', recipientType: 'role:admin', recipientId: null },
  { event: 'sprint_started', recipientType: 'role:member', recipientId: null },
]

const DEFAULT_NOTIFICATION_SCHEME: NotificationScheme = {
  projectId: '',
  rules: DEFAULT_NOTIFICATION_RULES,
  updatedAt: '',
}

/**
 * FR-36: 권한 스킴·알림 스킴.
 *
 * 권한 스킴은 프로젝트별 역할→권한 매핑이고,
 * 알림 스킴은 이벤트→수신자 매핑이다.
 * 둘 다 프로젝트 단위로 관리된다.
 */
export function useSchemes() {
  const activeProjectId = useActiveProjectId()
  const [state, setState] = useState({
    loading: true,
    offline: false,
    error: null as string | null,
    permissionScheme: DEFAULT_PERMISSION_SCHEME as PermissionScheme,
    notificationScheme: DEFAULT_NOTIFICATION_SCHEME as NotificationScheme,
  })

  const load = useCallback(async (projectId?: string) => {
    const active = projectId ?? activeProjectId
    if (!active) {
      setState((s) => ({
        ...s,
        loading: false,
        permissionScheme: DEFAULT_PERMISSION_SCHEME,
        notificationScheme: DEFAULT_NOTIFICATION_SCHEME,
      }))
      return
    }
    try {
      const [permissionScheme, notificationScheme] = await Promise.all([
        api
          .get<PermissionScheme>(`/api/projects/${active}/permission-scheme`)
          .catch(() => ({ ...DEFAULT_PERMISSION_SCHEME, projectId: active })),
        api
          .get<NotificationScheme>(`/api/projects/${active}/notification-scheme`)
          .catch(() => ({ ...DEFAULT_NOTIFICATION_SCHEME, projectId: active })),
      ])
      setState({ loading: false, offline: false, error: null, permissionScheme, notificationScheme })
    } catch (e) {
      const offline = e instanceof ApiError && e.isOffline
      setState((s) => ({ ...s, loading: false, offline, error: offline ? null : String(e) }))
    }
  }, [activeProjectId])

  useEffect(() => {
    void load()
  }, [load])

  /** 권한 스킴 갱신 — 역할별 권한 매핑. */
  const updatePermissionScheme = useCallback(
    async (input: UpdatePermissionScheme) => {
      const active = activeProjectId
      if (!active) return
      try {
        const updated = await api.put<PermissionScheme>(
          `/api/projects/${active}/permission-scheme`,
          input,
        )
        setState((s) => ({ ...s, permissionScheme: updated }))
      } catch {
        // 실패해도 스킴은 그대로 쓸 수 있다.
      }
    },
    [activeProjectId],
  )

  /** 알림 스킴 갱신 — 이벤트→수신자 매핑. */
  const updateNotificationScheme = useCallback(
    async (input: UpdateNotificationScheme) => {
      const active = activeProjectId
      if (!active) return
      try {
        const updated = await api.put<NotificationScheme>(
          `/api/projects/${active}/notification-scheme`,
          input,
        )
        setState((s) => ({ ...s, notificationScheme: updated }))
      } catch {
        // 실패해도 스킴은 그대로 쓸 수 있다.
      }
    },
    [activeProjectId],
  )

  return {
    ...state,
    reload: load,
    updatePermissionScheme,
    updateNotificationScheme,
  }
}

/** 권한 라벨 — UI 표시용 단일 출처. */
export const PERMISSION_LABEL: Record<Permission, string> = {
  project_admin: '프로젝트 관리',
  project_write: '프로젝트 쓰기',
  board_edit: '보드 편집',
  item_create: '아이템 생성',
  item_edit: '아이템 편집',
  item_delete: '아이템 삭제',
  item_transition: '상태 전이',
  sprint_manage: '스프린트 관리',
  release_manage: '릴리스 관리',
  automation_manage: '자동화 규칙 관리',
  workflow_edit: '워크플로 편집',
  report_view: '리포트 조회',
}

/** 역할 라벨. */
export const ROLE_LABEL: Record<'owner' | 'admin' | 'member' | 'viewer', string> = {
  owner: '소유자',
  admin: '관리자',
  member: '멤버',
  viewer: '뷰어',
}

/** 알림 이벤트 라벨. */
export const NOTIFICATION_EVENT_LABEL: Record<NotificationEvent, string> = {
  item_created: '아이템 생성',
  item_updated: '아이템 수정',
  item_status_changed: '상태 전이',
  item_assigned: '담당자 배정',
  item_commented: '코멘트',
  item_mentioned: '멘션',
  sprint_started: '스프린트 시작',
  sprint_closed: '스프린트 종료',
  release_created: '릴리스 생성',
  approval_requested: '승인 요청',
  approval_resolved: '승인 처리',
}

/** 수신자 종류 라벨. */
export const RECIPIENT_TYPE_LABEL: Record<NotificationRule['recipientType'], string> = {
  assignee: '담당자',
  reporter: '보고자',
  watchers: '워처',
  'role:admin': '관리자 역할',
  'role:member': '멤버 역할',
  custom: '지정 사용자',
}

/** 모든 권한 목록 — 권한 매트릭스 렌더용. */
export const ALL_PERMISSIONS = Object.keys(PERMISSION_LABEL) as Permission[]

/** 모든 역할 목록. */
export const ALL_ROLES = ['owner', 'admin', 'member', 'viewer'] as const

/** 모든 알림 이벤트 목록. */
export const ALL_NOTIFICATION_EVENTS = Object.keys(NOTIFICATION_EVENT_LABEL) as NotificationEvent[]
