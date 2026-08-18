import { useCallback, useEffect, useState } from 'react'
import type { ReportType, Sprint } from '@waggle/contracts'
import { OfflineBadge } from '@/components/offline-badge'
import { ReportView } from '@/components/report-view'
import { cn } from '@/lib/cn'
import { api } from '@/lib/api'
import { useActiveProjectId } from '@/lib/project'
import { useReports } from '@/lib/use-reports'
import { useWorkflow } from '@/lib/use-workflow'

/** 리포트 타입 메뉴 — 좌측 탐색. */
const REPORT_TYPES: Array<{ id: ReportType; label: string; description: string }> = [
  { id: 'burndown', label: '번다운', description: '스프린트 남은 포인트 추이' },
  { id: 'velocity', label: '벨로시티', description: '스프린트별 완료 포인트' },
  { id: 'cumulative_flow', label: '누적 흐름도', description: '상태별 항목 수 추이' },
]

/**
 * FR-33: 리포트 화면 (Jira Reports 패리티).
 *
 * 좌측 리포트 타입 메뉴, 우측 차트 영역. 번다운은 스프린트 선택이 필요하다.
 * 차트 렌더링은 ReportView 컴포넌트가 담당하고, 데이터 조회는 useReports 훅이 담당한다.
 */
export function Reports() {
  const [reportType, setReportType] = useState<ReportType>('burndown')
  const [sprintId, setSprintId] = useState<string | null>(null)
  const reports = useReports(reportType, sprintId)
  const sprints = useSprintsForReports()
  // 누적 흐름도의 레이어는 프로젝트가 정의한 상태 집합이다.
  const workflow = useWorkflow()

  // 벨로시티·누적 흐름도는 스프린트 선택이 무의미 — 번다운으로 돌아갈 때 이전 선택을 유지한다.
  const needsSprint = reportType === 'burndown'

  return (
    <main aria-label="리포트" className="flex min-h-0 flex-1 bg-canvas">
      {/* 좌측 리포트 타입 메뉴 */}
      <nav
        aria-label="리포트 종류"
        className="flex w-52 flex-none flex-col gap-px border-r border-line bg-panel px-2.5 py-4"
      >
        <span className="px-2 pb-2 text-mono-sm font-semibold uppercase tracking-[0.04em] text-ink-muted">
          리포트
        </span>
        {REPORT_TYPES.map((rt) => (
          <button
            key={rt.id}
            type="button"
            aria-current={reportType === rt.id ? 'page' : undefined}
            onClick={() => setReportType(rt.id)}
            className={cn(
              'flex cursor-pointer flex-col gap-0.5 rounded-md px-2.5 py-2 text-left transition-colors',
              reportType === rt.id
                ? 'bg-card font-semibold text-ink'
                : 'text-ink-secondary hover:bg-card',
            )}
          >
            <span>{rt.label}</span>
            <span className="text-mono-sm text-ink-muted">{rt.description}</span>
          </button>
        ))}
      </nav>

      {/* 우측 차트 영역 */}
      <div className="flex flex-1 flex-col gap-4 overflow-auto px-6 pb-7 pt-[22px]">
        <div className="flex flex-wrap items-end gap-3.5">
          <div>
            <h1 className="m-0 text-display">
              {REPORT_TYPES.find((rt) => rt.id === reportType)?.label}
            </h1>
            <p className="mb-0 mt-1 text-body-sm text-ink-secondary">
              {REPORT_TYPES.find((rt) => rt.id === reportType)?.description}
            </p>
          </div>
          {reports.offline && <OfflineBadge onRetry={() => void reports.reload()} />}
        </div>

        {/* 번다운용 스프린트 선택 */}
        {needsSprint && (
          <div className="flex items-center gap-2.5">
            <label htmlFor="report-sprint" className="text-label text-ink-secondary">
              스프린트
            </label>
            <select
              id="report-sprint"
              value={sprintId ?? ''}
              onChange={(e) => setSprintId(e.target.value || null)}
              className="rounded-md border border-line bg-panel px-2 py-1 text-label text-ink-secondary"
            >
              <option value="">활성 스프린트</option>
              {sprints.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
        )}

        {reports.loading && <p className="m-0 text-body-sm text-ink-muted">불러오는 중…</p>}
        {reports.error && (
          <p className="m-0 rounded-md border border-line bg-panel px-4 py-3 text-body-sm text-danger">
            {reports.error}
          </p>
        )}

        {!reports.loading && !reports.error && (
          <ReportView
            type={reportType}
            burndown={reports.burndown}
            velocity={reports.velocity}
            cumulativeFlow={reports.cumulativeFlow}
            states={workflow.states}
          />
        )}

        {!reports.loading && !reports.error && (
          <p className="m-0 text-mono-sm text-ink-muted">
            리포트는 읽기 전용 파생물입니다 — 원본은 워크 아이템 상태·포인트입니다.
          </p>
        )}
      </div>
    </main>
  )
}

/**
 * 리포트 화면 전용 스프린트 목록 조회.
 *
 * use-board 훅은 보드 데이터 전체를 가져오므로 무겁다 — 여기서는 스프린트 목록만
 * 가볍게 가져온다. GET /api/sprints?projectId=X 엔드포인트를 직접 호출한다.
 */
function useSprintsForReports() {
  const activeProjectId = useActiveProjectId()
  const [sprints, setSprints] = useState<Sprint[]>([])

  const load = useCallback(async () => {
    if (!activeProjectId) {
      setSprints([])
      return
    }
    try {
      const list = await api.get<Sprint[]>(`/api/sprints?projectId=${activeProjectId}`)
      setSprints(list)
    } catch {
      // 저하 동작 — 빈 목록으로 둔다.
      setSprints([])
    }
  }, [activeProjectId])

  useEffect(() => {
    void load()
  }, [load])

  return sprints
}
