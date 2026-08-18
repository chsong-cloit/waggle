import type { Run, RunStep } from '@waggle/contracts'
import { JobStatusChip } from '@/components/job-status-chip'
import { cn } from '@/lib/cn'
import type { JobState } from '@/lib/view-types'

/** 런 상태 → 잡 상태 칩용 투영. `awaiting_approval` 은 `awaiting` 으로. */
function runStateToJobState(state: Run['state']): JobState {
  switch (state) {
    case 'queued': return 'queued'
    case 'running': return 'running'
    case 'awaiting_approval': return 'awaiting'
    case 'done': return 'done'
    case 'failed': return 'failed'
    case 'cancelled': return 'cancelled'
    default: return 'unknown'
  }
}

/** 스텝 상태 → 간단 라벨. */
const STEP_STATE_LABEL: Record<RunStep['state'], string> = {
  pending: '대기',
  running: '실행 중',
  awaiting_approval: '승인 대기',
  done: '완료',
  failed: '실패',
  skipped: '건너뜀',
}

/**
 * skill-run-card (Story 14.2).
 *
 * 스킬 실행의 단계별 진행을 job-status-chip과 함께 보여준다.
 * 런의 스텝 트리를 순서대로 나열하고 각 스텝의 상태를 표시한다.
 * 실패 시 원인과 재시도 버튼을 표시한다(AD-18).
 */
export function SkillRunCard({
  run,
  onRetry,
  onCancel,
  busy,
}: {
  run: Run
  onRetry?: () => void
  onCancel?: () => void
  busy?: boolean
}) {
  const steps = run.steps ?? []
  const doneCount = steps.filter((s) => s.state === 'done').length
  const canRetry = run.state === 'failed' && run.terminalReason === 'failed'
  const canCancel = !['done', 'failed', 'cancelled'].includes(run.state)

  return (
    <div className="flex flex-col gap-3 rounded-lg border border-line bg-panel p-4">
      {/* 헤더 — 스킬 이름·상태 칩 */}
      <div className="flex items-center gap-2.5">
        <span className="flex size-7 flex-none items-center justify-center rounded-md bg-card text-ink-muted">
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path d="M8 1l2 4 4 .5-3 3 .8 4.5L8 11l-3.8 2 .8-4.5-3-3 4-.5z" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" />
          </svg>
        </span>
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-body-sm font-semibold text-ink">{run.skillName}</span>
          <span className="font-mono text-mono-sm text-ink-muted">
            {doneCount}/{steps.length} 스텝 · {run.id.slice(-6)}
          </span>
        </div>
        <JobStatusChip state={runStateToJobState(run.state)} />
      </div>

      {/* 스텝 진행 바 */}
      {steps.length > 0 && (
        <div className="flex gap-px overflow-hidden rounded-md border border-line bg-line">
          {steps.map((step) => (
            <div
              key={step.id}
              className={cn(
                'h-1.5 flex-1',
                step.state === 'done' && 'bg-success',
                step.state === 'running' && 'bg-running',
                step.state === 'awaiting_approval' && 'bg-accent',
                step.state === 'failed' && 'bg-danger',
                (step.state === 'pending' || step.state === 'skipped') && 'bg-inset',
              )}
              title={`${step.stepKey}: ${STEP_STATE_LABEL[step.state]}`}
            />
          ))}
        </div>
      )}

      {/* 스텝 목록 */}
      {steps.length > 0 && (
        <ol className="flex flex-col gap-px overflow-hidden rounded-md border border-line bg-line">
          {steps.map((step, i) => (
            <li key={step.id} className="flex items-center gap-2.5 bg-panel px-3 py-2">
              <span className="flex size-5 flex-none items-center justify-center rounded-sm bg-card font-mono text-mono-sm text-ink-muted">
                {i + 1}
              </span>
              <span className="min-w-0 flex-1 truncate font-mono text-mono-sm text-ink">
                {step.stepKey}
              </span>
              <span
                className={cn(
                  'text-label font-medium',
                  step.state === 'done' && 'text-success',
                  step.state === 'running' && 'text-running',
                  step.state === 'awaiting_approval' && 'text-accent-strong',
                  step.state === 'failed' && 'text-danger',
                  (step.state === 'pending' || step.state === 'skipped') && 'text-ink-muted',
                )}
              >
                {STEP_STATE_LABEL[step.state]}
              </span>
            </li>
          ))}
        </ol>
      )}

      {/* 실패 원인 */}
      {run.state === 'failed' && run.terminalReason && (
        <div className="rounded-md border border-line bg-danger-surface px-3 py-2 text-body-sm text-danger">
          <span className="font-mono text-mono-sm">{run.terminalReason}</span>
          {steps.some((s) => s.state === 'failed' && s.error) && (
            <pre className="mt-1.5 whitespace-pre-wrap font-mono text-mono-sm text-danger/80">
              {steps.find((s) => s.state === 'failed' && s.error)?.error}
            </pre>
          )}
        </div>
      )}

      {/* 액션 버튼 */}
      <div className="flex gap-2">
        {canCancel && (
          <button
            type="button"
            aria-disabled={busy}
            onClick={onCancel}
            className="rounded-md border border-line bg-card px-3 py-1.5 text-body-sm font-medium text-ink-secondary hover:bg-inset aria-disabled:opacity-50"
          >
            취소
          </button>
        )}
        {canRetry && (
          <button
            type="button"
            aria-disabled={busy}
            onClick={onRetry}
            className="rounded-md bg-accent px-3 py-1.5 text-body-sm font-medium text-accent-foreground hover:bg-accent-strong aria-disabled:opacity-50"
          >
            실패 스텝부터 재시도
          </button>
        )}
      </div>
    </div>
  )
}
