import type { ErrorLevel, IssueErrorView } from '@waggle/contracts'
import { cn } from '@/lib/cn'
import { localHm, localYmd } from '@/lib/local-date'
import { Icon, icons } from '@/components/icon'

/**
 * 이슈 한 장의 «오류» 절 — 이 이슈가 된 오류 묶음(R-146).
 *
 * 오류 추적 도구가 알린 오류로 선 이슈에만 있다. 여기서는 **본다 · 도구로 간다** — 스택 트레이스·사건 목록은 그 도구에서 본다.
 * Waggle 은 도구에 쓰지 않는다(도구의 오류를 «해결됨» 으로 바꾸지 않는다).
 *
 * 횟수는 «오류가 난 횟수» 가 아니라 **Waggle 이 받은 알림 수**다 — 도구가 묶어서 한 번만 알릴 수도 있어서, 그렇게 적는다.
 * 수준은 글자가 말한다. 색은 거드는 것뿐이다.
 */

const LEVEL_LABEL: Record<ErrorLevel, string> = { warning: '경고', error: '오류', fatal: '치명' }
const LEVEL_CLS: Record<ErrorLevel, string> = {
  warning: 'bg-warning-surface text-warning',
  error: 'bg-danger-surface text-danger',
  fatal: 'bg-danger-surface text-danger',
}

const stamp = (iso: string): string => {
  const d = new Date(iso)
  return `${localYmd(d)} ${localHm(d)}`
}

export function IssueErrorsSection({ errors }: { errors: IssueErrorView[] }) {
  return (
    <ul className="m-0 flex list-none flex-col gap-2 p-0" aria-label="오류">
      {errors.map((e) => (
        <li key={e.id} className="rounded-lg border border-line bg-card px-3 py-2">
          <div className="flex flex-wrap items-start gap-2">
            <span className={cn('flex-none rounded-sm px-1.5 py-0.5 text-label', LEVEL_CLS[e.level])}>{LEVEL_LABEL[e.level]}</span>
            <p className="m-0 min-w-0 flex-1 break-words text-body-sm text-foreground">{e.title}</p>
            {e.url && (
              <a
                href={e.url} target="_blank" rel="noreferrer"
                className="flex-none text-label text-ink-secondary no-underline hover:text-foreground hover:underline"
              >
                {e.source.name} 에서 열기
              </a>
            )}
          </div>
          {e.culprit && <p className="m-0 mt-1 break-all font-mono text-mono-sm text-ink-secondary">{e.culprit}</p>}
          <p className="m-0 mt-1 flex flex-wrap gap-x-3 text-label text-ink-secondary">
            <span>알림 {e.count.toLocaleString('ko-KR')}번</span>
            <span>처음 {stamp(e.firstSeenAt)}</span>
            <span>마지막 {stamp(e.lastSeenAt)}</span>
            {e.environment && <span>환경 {e.environment}</span>}
          </p>
          {e.regressedAt && (
            <p className="m-0 mt-1 flex items-center gap-1.5 text-body-sm text-warning">
              <Icon paths={icons.warning} size={14} className="flex-none" />
              끝난 뒤 다시 발생했습니다 — {stamp(e.regressedAt)}
            </p>
          )}
        </li>
      ))}
    </ul>
  )
}
