import { useCallback, useEffect, useState } from 'react'
import {
  DOD_VERDICT_LABEL,
  TRANSITION_SIGNAL_LABEL,
  type DodCheck,
  type DodVerdict,
  type TransitionSuggestion,
} from '@waggle/contracts'
import { Button } from '@/components/button'
import { SectionHeading } from '@/components/primitives'
import { api } from '@/lib/api'
import { cn } from '@/lib/cn'
import { statusLabel, useWorkflow } from '@/lib/use-workflow'

const VERDICT_CLASS: Record<DodVerdict, string> = {
  pass: 'bg-success-surface text-success',
  insufficient: 'bg-warning-surface text-warning',
  fail: 'bg-danger-surface text-danger',
}

/**
 * 완료 수명주기 패널 (Epic 10) — DoD 검증(FR-9)과 신호 기반 전이 제안(FR-10).
 *
 * DoD 는 수용 기준을 근거에 대조한 참고 결과다(전이를 막지 않는다). 전이 제안은 git/CI 신호에서
 * 온 것이며 자동 확정하지 않고 여기서 원클릭으로 확인·적용한다.
 */
export function LifecyclePanel({ workItemId }: { workItemId: string }) {
  const workflow = useWorkflow()
  const [dod, setDod] = useState<DodCheck | null>(null)
  const [suggestions, setSuggestions] = useState<TransitionSuggestion[]>([])
  const [busy, setBusy] = useState(false)

  const loadDod = useCallback(
    () =>
      api
        .get<DodCheck | null>(`/api/work-items/${workItemId}/dod`)
        .then(setDod)
        .catch(() => undefined),
    [workItemId],
  )
  const loadSuggestions = useCallback(
    () =>
      api
        .get<TransitionSuggestion[]>(`/api/work-items/${workItemId}/transition-suggestions`)
        .then(setSuggestions)
        .catch(() => undefined),
    [workItemId],
  )

  useEffect(() => {
    void loadDod()
    void loadSuggestions()
  }, [loadDod, loadSuggestions])

  const runDod = async () => {
    setBusy(true)
    try {
      setDod(await api.post<DodCheck>(`/api/work-items/${workItemId}/dod`, {}))
    } finally {
      setBusy(false)
    }
  }

  const confirm = async (id: string) => {
    await api.post<TransitionSuggestion>(`/api/transition-suggestions/${id}/confirm`, {})
    await loadSuggestions()
  }

  const pending = suggestions.filter((s) => !s.applied)

  return (
    <section className="flex max-w-[46rem] flex-col gap-3">
      {/* DoD 검증 (FR-9) */}
      <div className="flex flex-col gap-2">
        <div className="flex items-center gap-2">
          <SectionHeading rule={false}>완료 정의(DoD) 검증</SectionHeading>
          <Button
            variant="secondary"
            size="sm"
            className="ml-auto"
            disabled={busy}
            onClick={() => void runDod()}
          >
            {busy ? '검증 중…' : dod ? '다시 검증' : '완료 검증'}
          </Button>
        </div>
        <p className="m-0 max-w-[74ch] text-label leading-[1.6] text-ink-secondary">
          본문의 «수용 기준» 체크리스트(<span className="font-mono">- [ ]</span> 항목)를 이 스토리의
          컨텍스트 번들 근거에 대조해, 기준마다 <b>통과 / 근거 부족 / 실패</b>를 AI가 판정합니다.
          <b>완료로 옮기면 자동으로 돌고</b>(결과는 노티로 옵니다), 아래 버튼으로 미리 돌려볼 수도
          있습니다. 참고용이며 상태 전이를 막지는 않습니다.
        </p>
        {dod && (
          <div className="flex flex-col gap-px overflow-hidden rounded-lg border border-line bg-line">
            <div className="bg-panel px-3.5 py-2 text-label text-ink-secondary">{dod.summary}</div>
            {dod.results.map((r, i) => (
              <div key={i} className="flex flex-wrap items-center gap-2 bg-panel px-3.5 py-2 text-body-sm">
                <span className={cn('rounded-full px-2 py-0.5 text-label', VERDICT_CLASS[r.verdict])}>
                  {DOD_VERDICT_LABEL[r.verdict]}
                </span>
                <span className="text-ink">{r.criterion}</span>
                {r.reason && <span className="w-full text-label text-ink-muted">{r.reason}</span>}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 신호 기반 전이 제안 (FR-10) — 있을 때만 노출 */}
      {pending.length > 0 && (
        <div className="flex flex-col gap-2">
          <SectionHeading rule={false}>전이 제안</SectionHeading>
          <div className="flex flex-col gap-px overflow-hidden rounded-lg border border-line bg-line">
            {pending.map((s) => (
              <div key={s.id} className="flex flex-wrap items-center gap-2 bg-panel px-3.5 py-2.5">
                <span className="rounded-full bg-inset px-2 py-0.5 text-label text-ink-secondary">
                  {TRANSITION_SIGNAL_LABEL[s.signalType]}
                </span>
                <span className="text-body-sm text-ink">→ {statusLabel(workflow.states, s.toStatus)}</span>
                <span className="w-full font-mono text-mono-sm text-ink-muted">{s.evidence}</span>
                <Button variant="secondary" size="sm" className="ml-auto" onClick={() => void confirm(s.id)}>
                  적용
                </Button>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  )
}
