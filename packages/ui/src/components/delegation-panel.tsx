import { useState } from 'react'
import type { DelegationState, DelegationView, IssueDelegation } from '@waggle/contracts'
import { api, errorText } from '@/lib/api'
import { cn } from '@/lib/cn'
import { getMe } from '@/lib/auth'
import { Button } from '@/components/button'
import { Icon, icons } from '@/components/icon'

/**
 * 이슈 한 장의 「AI에게 맡기기」 — 「개발」 절의 맨 위(R-148 · T-20).
 *
 * 누르면 맡긴 사람의 코딩 세션이 서버 작업 공간에서 돌고, 끝까지 간 턴의 바뀐 것이 가지와 PR 로 올라간다.
 * 여기서는 **맡기고 · 어디까지 왔는지 보고 · 그만둔다.** 세션의 내용은 맡긴 사람만 본다(「세션 열기」 가 그 사람에게만 있다).
 *
 * 상태는 글자가 말한다(준비 중 · 작업 중 · PR 열림 · 바뀐 것 없음 · 실패 · 그만둠). 색은 거드는 것뿐이다.
 * 서버가 주지 않은 값은 지어내지 않는다 — PR 이 아직 없으면 그 링크를 그리지 않는다.
 */

const STATE_LABEL: Record<DelegationState, string> = {
  preparing: '준비 중', working: '작업 중', published: 'PR 열림', empty: '바뀐 것 없음', failed: '실패', stopped: '그만둠',
}
const STATE_CLS: Record<DelegationState, string> = {
  preparing: 'bg-accent-surface text-accent-on-surface',
  working: 'bg-accent-surface text-accent-on-surface',
  published: 'bg-success-surface text-success',
  empty: 'bg-inset text-ink-secondary',
  failed: 'bg-danger-surface text-danger',
  stopped: 'bg-inset text-ink-secondary',
}
/** 상태마다 한 줄 — 실패는 서버가 준 사유가 그 줄이다. */
const STATE_LINE: Partial<Record<DelegationState, string>> = {
  preparing: '소스를 받아 작업 공간을 준비하고 있습니다.',
  working: 'AI가 작업하고 있습니다. 끝나면 바뀐 것이 브랜치에 올라갑니다.',
  published: '바뀐 것을 브랜치에 올렸습니다.',
  empty: '턴은 끝났지만 바뀐 파일이 없습니다.',
  stopped: '그만뒀습니다. 올라간 브랜치와 PR 은 그대로 있습니다.',
}
const LIVE: DelegationState[] = ['preparing', 'working']

/** 호스트의 말로 — GitHub 은 PR #n, GitLab 은 MR !n. */
const changeLabel = (d: DelegationView): string =>
  d.change ? (d.provider === 'gitlab' ? `MR !${d.change.number}` : `PR #${d.change.number}`) : ''

export function DelegationPanel({
  issueId, slot, offline, onChanged,
}: {
  issueId: string
  slot: IssueDelegation
  offline: boolean
  onChanged: () => void
}) {
  const [repoId, setRepoId] = useState<string>('')
  const [busy, setBusy] = useState<'start' | 'stop' | null>(null)
  const [error, setError] = useState<string | null>(null)
  // AI 가 연결돼 있지 않으면 맡기는 단추를 그리지 않는다 — 누를 수 없는 것을 세워 두지 않는다
  const aiConnected = getMe()?.aiConnected ?? false

  const current = slot.current
  const live = !!current && LIVE.includes(current.state)
  const chosen = slot.repos.find((r) => r.id === repoId) ?? slot.repos[0]
  // 다시 맡길 수 있는 때 — 끝났는데 올라간 것이 없는 상태. PR 이 열려 있으면 세션에서 이어 간다.
  const canStart = !live && current?.state !== 'published' && slot.repos.length > 0 && !slot.blocked && aiConnected

  const start = async () => {
    if (!chosen) return
    setBusy('start'); setError(null)
    try {
      await api.post(`/api/issues/${issueId}/delegation`, { connectionId: chosen.id })
      onChanged()
    } catch (e) {
      setError(`맡기지 못했습니다. ${errorText(e)}`)
    } finally {
      setBusy(null)
    }
  }

  const stop = async () => {
    setBusy('stop'); setError(null)
    try {
      await api.post(`/api/issues/${issueId}/delegation/stop`, {})
      onChanged()
    } catch (e) {
      setError(`그만두지 못했습니다. ${errorText(e)}`)
    } finally {
      setBusy(null)
    }
  }

  return (
    <section aria-label="AI에게 맡기기" className="mb-3 rounded-lg border border-line bg-card px-3 py-2.5">
      <h3 className="m-0 text-body-sm font-semibold text-foreground">AI에게 맡기기</h3>

      {current
        ? (
          <div className="mt-1.5 flex flex-col gap-1">
            <p className="m-0 flex flex-wrap items-center gap-x-2 gap-y-1 text-body-sm text-foreground">
              <span className={cn('flex-none rounded-sm px-1.5 py-0.5 text-label', STATE_CLS[current.state])}>{STATE_LABEL[current.state]}</span>
              <span>{current.by.name} 님이 맡겼습니다.</span>
              <span className="text-ink-secondary">{current.repo}</span>
            </p>
            <p className="m-0 flex flex-wrap items-center gap-x-3 gap-y-1 text-label text-ink-secondary">
              <span>브랜치 <span className="font-mono text-mono-sm">{current.branch}</span></span>
              {current.change && (
                <a href={current.change.url} target="_blank" rel="noreferrer" className="text-accent-on-surface no-underline hover:underline">
                  {changeLabel(current)}
                </a>
              )}
            </p>
            {STATE_LINE[current.state] && <p className="m-0 text-body-sm text-ink-secondary">{STATE_LINE[current.state]}</p>}
            {current.note && (
              <p className={cn('m-0 flex items-start gap-1.5 break-words text-body-sm', current.state === 'failed' ? 'text-danger' : 'text-warning')}>
                <Icon paths={icons.warning} size={14} className="mt-0.5 flex-none" />
                <span>{current.note}</span>
              </p>
            )}
          </div>
        )
        : (
          <p className="m-0 mt-1 text-body-sm text-ink-secondary">
            이 이슈를 AI에게 맡기면 서버 작업 공간에서 코드를 고치고 PR 을 엽니다. 내 앱이 켜져 있지 않아도 됩니다.
          </p>
        )}

      {!live && slot.blocked && <p className="m-0 mt-1.5 text-body-sm text-ink-secondary">{slot.blocked}</p>}

      <div className="mt-2 flex flex-wrap items-center gap-2">
        {canStart && (
          slot.repos.length > 1
            ? (
              <>
                <label htmlFor={`delegation-repo-${issueId}`} className="text-label text-ink-secondary">저장소</label>
                <select
                  id={`delegation-repo-${issueId}`}
                  value={chosen?.id ?? ''}
                  onChange={(e) => setRepoId(e.target.value)}
                  disabled={busy !== null}
                  className="h-7 rounded-md border border-line bg-inset px-2 text-body-sm text-foreground"
                >
                  {slot.repos.map((r) => <option key={r.id} value={r.id}>{r.repo}</option>)}
                </select>
              </>
            )
            : !current && <span className="text-label text-ink-secondary">저장소 <span className="font-mono text-mono-sm">{chosen?.repo}</span></span>
        )}
        <span className="flex-1" />
        {current?.sessionId && (
          <a
            href={`#/code-session?session=${current.sessionId}`}
            className="rounded-md border border-line px-2.5 py-1 text-body-sm text-foreground no-underline hover:bg-inset"
          >
            세션 열기
          </a>
        )}
        {live && slot.canStop && (
          <Button size="sm" onClick={() => void stop()} disabled={offline || busy !== null}>
            {busy === 'stop' ? '그만두는 중입니다.' : '그만두기'}
          </Button>
        )}
        {canStart && (
          <Button size="sm" variant={current ? 'secondary' : 'primary'} onClick={() => void start()} disabled={offline || busy !== null}>
            {busy === 'start' ? '맡기는 중입니다.' : current ? '다시 맡기기' : 'AI에게 맡기기'}
          </Button>
        )}
      </div>

      {error && <p role="alert" className="m-0 mt-1.5 text-body-sm text-danger">{error}</p>}
    </section>
  )
}
