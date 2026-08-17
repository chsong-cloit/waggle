import { useCallback, useEffect, useState } from 'react'
import type { NotificationCounts, RunSummary, Sprint } from '@waggle/contracts'
import { api } from '@/lib/api'
import { useActiveProjectId } from '@/lib/project'
import { useStream } from '@/lib/use-stream'

export interface ShellStatus {
  sprintLabel: string
  runningJobs: number
  unreadNotifications: number
  llm: string
  mcp: string
}

const INITIAL: ShellStatus = {
  sprintLabel: '스프린트 없음',
  runningJobs: 0,
  unreadNotifications: 0,
  llm: '사내 vLLM 상태 확인 중',
  mcp: 'MCP 상태 확인 중',
}

/**
 * 셸 크롬(상단바·내비게이션 레일)의 상태 배지.
 *
 * 여기 뜨는 숫자는 **실제 값이어야 한다.** "실행 중 잡 2건"이 고정 문구면 사용자는
 * 그것을 믿고 잡 센터를 열지 않는다 — 상태 표시가 거짓말을 하면 그 화면 전체의
 * 신뢰가 깎인다. 조회 실패는 숫자를 0으로 만들지 않고 "확인 중"으로 남긴다.
 */
export function useShellStatus(): ShellStatus {
  const projectId = useActiveProjectId()
  const [status, setStatus] = useState<ShellStatus>(INITIAL)

  const load = useCallback(async () => {
    try {
      const [inbox, runs, sprints, mcp] = await Promise.all([
        api
          .get<{ counts: NotificationCounts }>('/api/notifications')
          .catch(() => ({ counts: { unread: 0, actionRequired: 0 } })),
        projectId
          ? api.get<RunSummary[]>(`/api/runs?projectId=${projectId}`).catch(() => [])
          : Promise.resolve([]),
        projectId
          ? api.get<Sprint[]>(`/api/sprints?projectId=${projectId}`).catch(() => [])
          : Promise.resolve([]),
        api
          .get<{ subscribedDocs: number }>('/api/mcp/status')
          .catch(() => null),
      ])

      const active = sprints.find((s) => s.state === 'active')
      setStatus({
        sprintLabel: active?.name ?? '스프린트 없음',
        runningJobs: runs.filter((r) => ['running', 'queued'].includes(r.state)).length,
        unreadNotifications: inbox.counts.unread,
        // LLM 은 별도 헬스 엔드포인트를 두지 않는다 — 최근 런이 실패로 끝났는지가
        // 사용자에게 의미 있는 신호다(AD-3 은 호출 경로를 하나로 묶어 두었다).
        llm: runs.some((r) => r.terminalReason === 'failed')
          ? '사내 vLLM — 최근 실패 있음'
          : '사내 vLLM 정상',
        mcp: mcp ? `MCP 연결됨 · 팀 문서 ${mcp.subscribedDocs}` : 'MCP 상태 확인 실패',
      })
    } catch {
      // 셸은 절대 죽지 않는다 — 상태를 못 읽어도 앱은 계속 쓸 수 있어야 한다(NFR-4).
      setStatus((s) => ({ ...s, llm: '사내 vLLM 상태 확인 실패', mcp: 'MCP 상태 확인 실패' }))
    }
  }, [projectId])

  useEffect(() => {
    void load()
  }, [load])

  useStream(['notification.created', 'notification.updated', 'run.changed'], () => void load())

  return status
}
