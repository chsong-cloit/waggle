import { cn } from '@/lib/cn'
import type { JobState } from '@/lib/view-types'

interface StateSpec {
  label: string
  className: string
  spinner?: boolean
}

/**
 * 잡(=런) 생애 상태. DESIGN.md는 5종을 계약했으나 AD-18이 이를 **6종으로 대체**했다 —
 * `승인 대기`를 `실행`으로 표기하면 AI 실행 기록에서 행동 가능 항목을 식별할 수 없기 때문이다.
 * 여기에 오프라인 저하 중의 `상태 미상`(EXPERIENCE.md State Patterns)까지 더해 7종을 렌더한다.
 */
const STATES: Record<JobState, StateSpec> = {
  queued: { label: '대기', className: 'bg-inset text-ink-secondary' },
  running: { label: '실행 중', className: 'bg-running-surface text-running', spinner: true },
  awaiting: { label: '승인 대기', className: 'bg-accent-surface text-accent-strong' },
  done: { label: '완료', className: 'bg-success-surface text-success' },
  failed: { label: '실패', className: 'bg-danger-surface text-danger' },
  cancelled: { label: '취소', className: 'bg-inset text-ink-secondary' },
  unknown: {
    label: '상태 미상 — 서버 연결 끊김',
    className: 'bg-inset text-ink-secondary border border-line-strong',
  },
}

export function JobStatusChip({ state, className }: { state: JobState; className?: string }) {
  const s = STATES[state]
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-[3px] text-label font-medium',
        s.className,
        className,
      )}
    >
      {s.spinner && (
        <span
          className="animate-w-spin size-2 flex-none rounded-full border-2 border-current border-t-transparent"
          aria-hidden="true"
        />
      )}
      {s.label}
    </span>
  )
}
