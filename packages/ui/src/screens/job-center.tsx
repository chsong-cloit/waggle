import { useMemo } from 'react'
import type { Run, RunState, RunSummary } from '@waggle/contracts'
import { Button } from '@/components/button'
import { Icon, icons } from '@/components/icon'
import { JobStatusChip } from '@/components/job-status-chip'
import { OfflineBadge } from '@/components/offline-badge'
import { Dot, SectionHeading } from '@/components/primitives'
import { cn } from '@/lib/cn'
import { color, type ColorRef } from '@/lib/tokens'
import { useRuns } from '@/lib/use-runs'
import type { JobState } from '@/lib/view-types'

const STAT_TONE = {
  running: { dot: '--w-running', fg: '--w-running' },
  neutral: { dot: '--w-ink-muted', fg: '--w-ink-primary' },
  success: { dot: '--w-success', fg: '--w-ink-primary' },
  danger: { dot: '--w-danger', fg: '--w-danger' },
} as const satisfies Record<string, { dot: ColorRef; fg: ColorRef }>

const ICON_TONE: Record<JobState, string> = {
  running: 'bg-running-surface text-running',
  queued: 'bg-card text-ink-muted',
  done: 'bg-card text-success',
  failed: 'bg-danger-surface text-danger',
  cancelled: 'bg-card text-ink-muted',
  awaiting: 'bg-accent-surface text-accent-strong',
  unknown: 'bg-card text-ink-muted',
}

/** 런 상태 → 칩 상태. `awaiting_approval` 은 "대기"가 아니라 **사람 차례**다. */
const CHIP_STATE: Record<RunState, JobState> = {
  queued: 'queued',
  running: 'running',
  awaiting_approval: 'awaiting',
  done: 'done',
  failed: 'failed',
  cancelled: 'cancelled',
}

const PRIORITY_LABEL: Record<string, string> = {
  interactive: '즉시 응답',
  ceremony: '회의용',
  batch: '일괄',
}

const ORIGIN_LABEL: Record<string, string> = {
  work_item: '작업',
  chat_session: 'AI 작업실',
  ceremony: '회의용',
  manual: '수동',
}

const elapsed = (from: string, to: string | null): string => {
  const ms = new Date(to ?? Date.now()).getTime() - new Date(from).getTime()
  if (ms < 60_000) return `${Math.max(0, Math.round(ms / 1000))}초`
  if (ms < 3_600_000) return `${Math.round(ms / 60_000)}분`
  return `${(ms / 3_600_000).toFixed(1)}시간`
}

/**
 * AI 실행 기록 (FR-16).
 *
 * 사용자가 보는 "잡"은 실제로는 **런**이다 — 잡은 스텝 하나를 실행하는 슬롯일 뿐이고,
 * 이 목록은 비대화형 스텝을 1개 이상 가진 **루트 런**만 나열한다(AD-5, AD-18).
 * 우선순위(즉시 응답 › 회의용 › 일괄)를 큐 순서로 노출하되 개인별로 집계하지 않는다.
 */
export function JobCenter() {
  const runs = useRuns()

  const stats = useMemo(() => {
    const count = (fn: (r: RunSummary) => boolean) => runs.runs.filter(fn).length
    return [
      { label: '실행 중', value: count((r) => r.state === 'running'), unit: '건', tone: 'running' as const },
      { label: '대기', value: count((r) => r.state === 'queued'), unit: '건', tone: 'neutral' as const },
      { label: '승인 대기', value: count((r) => r.state === 'awaiting_approval'), unit: '건', tone: 'neutral' as const },
      { label: '실패', value: count((r) => r.state === 'failed'), unit: '건', tone: 'danger' as const },
    ]
  }, [runs.runs])

  const groups = useMemo(() => {
    const active = runs.runs.filter((r) => !['done', 'failed', 'cancelled'].includes(r.state))
    const finished = runs.runs.filter((r) => ['done', 'failed', 'cancelled'].includes(r.state))
    return [
      { name: '진행 중', rows: active },
      { name: '끝난 것', rows: finished },
    ].filter((g) => g.rows.length > 0)
  }, [runs.runs])

  return (
    <main aria-label="AI 실행 기록" className="flex min-h-0 flex-1 bg-canvas">
      <div className="grid flex-1 auto-rows-min content-start gap-[18px] overflow-auto px-6 pb-7 pt-[22px]">
        <div className="flex flex-wrap items-end gap-3.5">
          <div>
            <h1 className="m-0 text-display">AI 실행 기록</h1>
            <p className="mb-0 mt-1 text-body-sm text-ink-secondary">
              AI 작업은 백그라운드에서 돌아갑니다. 다른 일을 계속하세요.
            </p>
          </div>
          {runs.offline && <OfflineBadge onRetry={() => void runs.reload()} />}
          <span className="ml-auto inline-flex items-center gap-[7px] text-label text-ink-muted">
            <span className="animate-w-pulse size-1.5 rounded-full bg-success" aria-hidden="true" />
            실시간 갱신 중
          </span>
        </div>

        <div className="grid grid-cols-4 gap-px overflow-hidden rounded-lg border border-line bg-line">
          {stats.map((s) => (
            <div key={s.label} className="flex flex-col gap-1.5 bg-panel px-4 py-3.5">
              <div className="flex items-center gap-1.5">
                <Dot colorVar={STAT_TONE[s.tone].dot} round="full" />
                <span className="text-mono-sm font-semibold uppercase tracking-[0.04em] text-ink-muted">
                  {s.label}
                </span>
              </div>
              <div className="flex items-baseline gap-1.5">
                <span
                  className="text-display leading-none"
                  style={{ color: color(STAT_TONE[s.tone].fg) }}
                >
                  {s.value}
                </span>
                <span className="text-mono-sm text-ink-muted">{s.unit}</span>
              </div>
            </div>
          ))}
        </div>

        <div className="flex items-center gap-2.5 text-mono-sm text-ink-muted">
          처리 순서
          <span className="rounded-sm border border-line bg-panel px-2 py-[3px] font-mono text-ink-secondary">
            즉시 응답 › 회의용 › 일괄
          </span>
        </div>

        {runs.loading && <p className="m-0 text-body-sm text-ink-muted">불러오는 중…</p>}
        {!runs.loading && runs.runs.length === 0 && (
          <p className="m-0 rounded-lg border border-line bg-panel px-4 py-8 text-center text-body-sm text-ink-secondary">
            AI 실행 기록이 없습니다. 보드에서 <strong className="font-semibold text-ink">AI로 잘게 나누기</strong>를 눌러 보세요.
          </p>
        )}

        {groups.map((group) => (
          <section key={group.name} className="flex flex-col gap-2">
            <SectionHeading count={String(group.rows.length)}>{group.name}</SectionHeading>
            <div className="flex flex-col gap-2">
              {group.rows.map((run) => {
                const chip = CHIP_STATE[run.state]
                const pct = run.stepCount > 0 ? (run.doneSteps / run.stepCount) * 100 : 0
                return (
                  <button
                    key={run.id}
                    type="button"
                    onClick={() => void runs.select(run.id)}
                    className={cn(
                      'flex cursor-pointer flex-col gap-2.5 rounded-md border bg-panel px-3.5 py-3 text-left transition-colors hover:border-line-strong',
                      runs.selected?.id === run.id ? 'border-line-strong' : 'border-line',
                    )}
                  >
                    <div className="flex flex-wrap items-center gap-3">
                      <span
                        className={cn(
                          'flex size-[26px] flex-none items-center justify-center rounded-md',
                          ICON_TONE[chip],
                        )}
                      >
                        <Icon paths={icons.jobs} size={14} />
                      </span>
                      <div className="flex min-w-[180px] flex-1 flex-col gap-0.5">
                        <div className="flex flex-wrap items-baseline gap-2">
                          <span className="whitespace-nowrap text-body font-semibold leading-snug">
                            {run.skillName}
                          </span>
                          <span className="font-mono text-mono-sm text-ink-muted">
                            {run.id.slice(-6)}
                          </span>
                        </div>
                        <span className="text-label leading-[1.45] text-ink-secondary">
                          {run.initiatorName} · 스텝 {run.doneSteps}/{run.stepCount}
                        </span>
                      </div>
                      <div className="flex flex-none items-center gap-2">
                        <span className="rounded-sm border border-line px-[7px] py-0.5 text-mono-sm font-medium text-ink-secondary">
                          {PRIORITY_LABEL[run.priorityClass] ?? run.priorityClass}
                        </span>
                        <span className="rounded-sm bg-card px-[7px] py-0.5 font-mono text-mono-sm text-ink-secondary">
                          {ORIGIN_LABEL[run.originKind] ?? run.originKind}
                        </span>
                        <span className="min-w-[52px] text-right font-mono text-mono-sm text-ink-muted">
                          {elapsed(run.createdAt, ['done', 'failed', 'cancelled'].includes(run.state) ? run.updatedAt : null)}
                        </span>
                        <JobStatusChip state={chip} />
                      </div>
                    </div>

                    {run.stepCount > 0 && (
                      <div className="flex items-center gap-2.5">
                        <div className="h-[3px] flex-1 overflow-hidden rounded-full bg-card">
                          <div
                            className="h-full rounded-full"
                            style={{ width: `${pct}%`, background: color('--w-solid-running') }}
                            aria-hidden="true"
                          />
                        </div>
                        <span className="whitespace-nowrap font-mono text-mono-sm text-ink-muted">
                          {run.doneSteps}/{run.stepCount}
                        </span>
                      </div>
                    )}
                  </button>
                )
              })}
            </div>
          </section>
        ))}
      </div>

      <aside
        aria-label="잡 상세"
        className="flex w-[340px] flex-none flex-col gap-[18px] overflow-auto border-l border-line bg-panel px-5 py-[22px]"
      >
        {runs.selected ? <RunDetail run={runs.selected} onCancel={runs.cancel} onRetry={runs.retry} /> : (
          <p className="m-0 text-body-sm text-ink-muted">왼쪽에서 하나를 고르면 자세히 보입니다.</p>
        )}
      </aside>
    </main>
  )
}

const STEP_TONE: Record<string, ColorRef> = {
  pending: '--w-ink-muted',
  running: '--w-running',
  done: '--w-success',
  failed: '--w-danger',
  awaiting_approval: '--w-accent',
  skipped: '--w-ink-muted',
}

function RunDetail({
  run,
  onCancel,
  onRetry,
}: {
  run: Run
  onCancel: (id: string) => Promise<void>
  onRetry: (id: string) => Promise<void>
}) {
  const terminal = ['done', 'failed', 'cancelled'].includes(run.state)

  return (
    <>
      <div className="flex items-center gap-2">
        <JobStatusChip state={CHIP_STATE[run.state]} />
        <span className="ml-auto text-mono-sm text-ink-muted">
          {new Date(run.createdAt).toLocaleString('ko-KR')}
        </span>
      </div>

      <div className="flex flex-col gap-1.5">
        <h2 className="m-0 text-heading">{run.skillName}</h2>
        <span className="font-mono text-mono-sm text-ink-muted">{run.id}</span>
      </div>

      {run.state === 'awaiting_approval' && (
        <p className="m-0 rounded-md bg-accent-surface px-3 py-2 text-body-sm text-accent">
          승인을 기다리는 중입니다. 알림에서 승인하면 이어서 진행됩니다.
        </p>
      )}
      {run.terminalReason === 'failed' && (
        <p className="m-0 text-body-sm leading-[1.65] text-ink-secondary">
          AI가 응답하지 못했거나 결과 검증에 실패했습니다. 재시도하면 실패한 지점부터 이어서 합니다.
        </p>
      )}

      <div className="flex flex-col gap-px overflow-hidden rounded-md border border-line bg-line">
        {[
          { key: '실행한 사람', value: run.initiatorName },
          { key: '처리 순서', value: PRIORITY_LABEL[run.priorityClass] ?? run.priorityClass },
          { key: '시작 위치', value: ORIGIN_LABEL[run.originKind] ?? run.originKind },
          // 실행 중 재승인이 지시를 바꾸지 않는다는 증거(AD-17).
          { key: '작업 지시 판본', value: run.pinnedSkillHash?.slice(0, 8) ?? '—', mono: true },
          { key: '종료 사유', value: run.terminalReason ?? '—' },
        ].map((f) => (
          <div key={f.key} className="flex items-center gap-2.5 bg-panel px-3 py-2.5">
            <span className="min-w-16 text-label text-ink-muted">{f.key}</span>
            <span
              className={cn('ml-auto text-right text-label text-ink-secondary', f.mono && 'font-mono')}
            >
              {f.value}
            </span>
          </div>
        ))}
      </div>

      {/* 재시도는 terminalReason=failed 에만 렌더된다 — 반려·검증 소진은 우회 불가(AD-18). */}
      <div className="flex gap-2">
        {run.terminalReason === 'failed' && (
          <Button variant="primary" onClick={() => void onRetry(run.id)}>
            재시도
          </Button>
        )}
        {!terminal && (
          <Button variant="secondary" onClick={() => void onCancel(run.id)}>
            취소
          </Button>
        )}
      </div>

      <div className="flex flex-col gap-2.5 border-t border-line pt-4">
        <SectionHeading rule={false}>진행 단계</SectionHeading>
        {(run.steps ?? []).map((step) => (
          <div key={step.id} className="flex items-start gap-2.5">
            <span className="flex-none pt-px font-mono text-mono-sm text-ink-muted">
              {step.kind.slice(0, 3)}
            </span>
            <span className="mt-1.5">
              <Dot colorVar={STEP_TONE[step.state] ?? '--w-ink-muted'} size={6} round="full" />
            </span>
            <span className="flex min-w-0 flex-col text-label leading-normal text-ink-secondary">
              <span className="truncate">{step.stepKey}</span>
              {step.error && <span className="text-danger">{step.error}</span>}
            </span>
            {step.attempt > 1 && (
              <span className="ml-auto font-mono text-mono-sm text-ink-muted">{step.attempt}회</span>
            )}
          </div>
        ))}
      </div>
    </>
  )
}
