import type { ActivityEntry } from '@waggle/contracts'
import { cn } from '@/lib/cn'

/**
 * FR-31: 활동 이력 타임라인.
 *
 * 이슈의 모든 필드 변경을 시간 역순으로 나열한다. 사람이 고친 것과
 * 에이전트가 고친 것을 actorKind 로 구분해 표시한다.
 *
 * 감사 로그(FR-23)와 별개 표면 — 감사는 규정 준수용 append-only 이고
 * 이것은 사용자가 \"이 이슈에 무슨 일이 있었나\"를 보는 화면이다.
 */
export function ActivityLog({ entries }: { entries: ActivityEntry[] }) {
  if (entries.length === 0) {
    return (
      <p className="m-0 rounded-md border border-line bg-panel px-3.5 py-4 text-body-sm text-ink-muted">
        아직 활동 이력이 없습니다.
      </p>
    )
  }

  return (
    <ol className="m-0 flex flex-col gap-0 p-0">
      {entries.map((entry, i) => (
        <li key={entry.id} className="flex gap-3">
          {/* 타임라인 라인 — 마지막 항목은 라인 없음 */}
          <div className="flex flex-col items-center">
            <span
              className={cn(
                'mt-1 flex size-2.5 flex-none rounded-full',
                entry.actorKind === 'agent' ? 'bg-ai' : 'bg-accent',
              )}
              aria-hidden="true"
            />
            {i < entries.length - 1 && <span className="w-px flex-1 bg-line" />}
          </div>
          <div className="flex min-w-0 flex-1 flex-col gap-1 pb-4">
            <div className="flex flex-wrap items-center gap-1.5 text-label text-ink-muted">
              <span className={cn('font-semibold', entry.actorKind === 'agent' ? 'text-ai' : 'text-ink-secondary')}>
                {entry.actorLabel}
              </span>
              {entry.actorKind === 'agent' && (
                <span className="rounded-sm border border-ai-border bg-ai-surface px-1.5 py-px text-[0.625rem] font-semibold text-ai">
                  에이전트
                </span>
              )}
              <span className="text-mono-sm">
                {new Date(entry.createdAt).toLocaleString('ko-KR', {
                  month: 'numeric',
                  day: 'numeric',
                  hour: '2-digit',
                  minute: '2-digit',
                })}
              </span>
            </div>
            {entry.changes.length > 0 && (
              <ul className="m-0 flex flex-col gap-px p-0">
                {entry.changes.map((change, j) => (
                  <li
                    key={j}
                    className="flex flex-wrap items-center gap-1.5 text-body-sm text-ink-secondary"
                  >
                    <span className="font-medium text-ink">{change.field}</span>
                    {change.from !== null && (
                      <>
                        <span className="text-ink-muted">이전</span>
                        <code className="rounded bg-inset px-1 font-mono text-mono-sm text-ink-muted">
                          {change.from}
                        </code>
                      </>
                    )}
                    {change.from !== null && <span className="text-ink-muted">→</span>}
                    <span className="text-ink-muted">이후</span>
                    <code className="rounded bg-inset px-1 font-mono text-mono-sm text-ink-secondary">
                      {change.to ?? '(비움)'}
                    </code>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </li>
      ))}
    </ol>
  )
}
