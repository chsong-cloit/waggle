import { useCallback, useEffect, useState } from 'react'
import type { ApprovalRequest, Notification, NotificationCounts } from '@waggle/contracts'
import { ApiError, api } from '@/lib/api'
import { useActiveProjectId } from '@/lib/project'
import { useStream } from '@/lib/use-stream'

/**
 * 수신함 (FR-17, AD-11).
 *
 * 노티와 승인 대기열을 함께 읽는다. 노티는 "무슨 일이 있었나"이고 승인 요청은
 * "지금 내가 해야 할 일"인데, 수신함은 후자를 상단 고정으로 보여줘야 하므로(UX-DR16)
 * 두 목록이 한 시점의 스냅샷이어야 한다 — 따로 가져오면 고정 항목과 노티가 어긋난다.
 */
export function useInbox() {
  const projectId = useActiveProjectId()
  const [state, setState] = useState({
    loading: true,
    offline: false,
    error: null as string | null,
    notifications: [] as Notification[],
    counts: { unread: 0, actionRequired: 0 } as NotificationCounts,
    approvals: [] as ApprovalRequest[],
  })

  const load = useCallback(async () => {
    try {
      const [inbox, approvals] = await Promise.all([
        // 서버는 목록과 함께 집계를 준다 — 클라이언트가 다시 세면 필터·페이지네이션과 어긋난다.
        api.get<{ items: Notification[]; counts: NotificationCounts }>('/api/notifications'),
        projectId
          ? api.get<ApprovalRequest[]>(`/api/approvals?projectId=${projectId}`)
          : Promise.resolve([]),
      ])
      setState({
        loading: false,
        offline: false,
        error: null,
        notifications: inbox.items,
        counts: inbox.counts,
        approvals,
      })
    } catch (e) {
      const offline = e instanceof ApiError && e.isOffline
      // 저하 동작(NFR-4): 마지막 수신함을 지우지 않는다 — 비면 "할 일 없음"으로 오독된다.
      setState((s) => ({ ...s, loading: false, offline, error: offline ? null : String(e) }))
    }
  }, [projectId])

  useEffect(() => {
    void load()
  }, [load])

  const markRead = useCallback(
    async (id: string) => {
      await api.post(`/api/notifications/${id}/read`, {})
      await load()
    },
    [load],
  )

  const resolve = useCallback(
    async (id: string, decision: 'approve' | 'reject', reason?: string) => {
      await api.post(`/api/approvals/${id}`, {
        decision,
        ...(decision === 'reject' ? { reason } : {}),
      })
      await load()
    },
    [load],
  )

  // AD-11: 기능별 폴링을 만들지 않는다 — 단일 스트림이 밀어 주면 다시 읽는다.
  useStream(
    ['notification.created', 'approval_request.created', 'approval_request.resolved'],
    () => void load(),
  )

  const pending = state.approvals.filter((a) => a.state === 'pending')

  return { ...state, projectId, unread: state.counts.unread, pending, reload: load, markRead, resolve }
}
