import { useEffect, useState } from 'react'
import {
  INVOLVEMENT_LEVEL_LABEL,
  INVOLVEMENT_STAGE_LABEL,
  INVOLVEMENT_STAGE_ORDER,
  INVOLVEMENT_STATE_LABEL,
  type InvolvementState,
  type ItemInvolvement,
} from '@waggle/contracts'
import { SectionHeading } from '@/components/primitives'
import { api } from '@/lib/api'
import { cn } from '@/lib/cn'

/** 4상태 칩 색 — 가능(중립)/실행중(강조)/확정대기(경고)/했음(성공). */
const STATE_CLASS: Record<InvolvementState, string> = {
  available: 'bg-inset text-ink-muted',
  running: 'bg-accent-surface text-accent',
  pending: 'bg-warning-surface text-warning',
  done: 'bg-success-surface text-success',
}

/**
 * FR-37: 이슈별 AI 관여 패널.
 *
 * "이 이슈에 AI가 지금 무엇을 해주는가/했는가"를 단계별로 노출한다. 각 역량은 기존 레일의
 * 재노출이다 — 여기서 새 실행을 걸지 않는다. 수준(끄기/제안/자동)은 프로젝트 정책에서 오고,
 * 상태(가능/실행중/확정대기/했음)는 이 이슈의 신호에서 유추된다.
 */
export function AiInvolvementPanel({ workItemId }: { workItemId: string }) {
  const [data, setData] = useState<ItemInvolvement | null>(null)

  useEffect(() => {
    let cancelled = false
    void api
      .get<ItemInvolvement>(`/api/work-items/${workItemId}/involvement`)
      .then((d) => !cancelled && setData(d))
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [workItemId])

  if (!data) return null

  return (
    <section className="flex max-w-[46rem] flex-col gap-2">
      <SectionHeading rule={false}>AI 관여</SectionHeading>
      <div className="flex flex-col gap-px overflow-hidden rounded-lg border border-line bg-line">
        {INVOLVEMENT_STAGE_ORDER.map((stage) => {
          const rows = data.rows.filter((r) => r.stage === stage)
          if (rows.length === 0) return null
          const current = stage === data.currentStage
          return (
            <div key={stage} className="flex flex-col gap-1.5 bg-panel px-3.5 py-2.5">
              <span
                className={cn(
                  'text-label font-semibold',
                  current ? 'text-accent-strong' : 'text-ink-muted',
                )}
              >
                {INVOLVEMENT_STAGE_LABEL[stage]}
                {current && ' · 현재'}
              </span>
              {rows.map((r) => (
                <div key={r.id} className="flex flex-wrap items-center gap-2 text-body-sm">
                  <span className={cn('text-ink', r.level === 'off' && 'text-ink-muted line-through')}>
                    {r.label}
                  </span>
                  <span className="font-mono text-mono-sm text-ink-muted">{r.fr}</span>
                  <span className="ml-auto rounded-full bg-inset px-2 py-0.5 text-label text-ink-secondary">
                    {INVOLVEMENT_LEVEL_LABEL[r.level]}
                  </span>
                  <span className={cn('rounded-full px-2 py-0.5 text-label', STATE_CLASS[r.state])}>
                    {INVOLVEMENT_STATE_LABEL[r.state]}
                  </span>
                </div>
              ))}
            </div>
          )
        })}
      </div>
    </section>
  )
}
