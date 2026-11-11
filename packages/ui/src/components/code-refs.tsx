import { useState } from 'react'
import type { CodeRefView } from '@waggle/contracts'
import { api, errorText } from '@/lib/api'
import { cn } from '@/lib/cn'
import { localYmd } from '@/lib/local-date'

/**
 * 이슈 한 장의 «개발» 절 — 이 이슈의 키가 적힌 브랜치·커밋·PR(MR)이 모이는 자리(F-16 · R-135 · R-136).
 *
 * 사람이 링크를 붙여 넣지 않는다. 저장소에서 온 것이 이슈 키로 붙고, 여기서는 **보고 · 호스트로 가고 · 잘못 붙은 것을 뗀다.**
 * Waggle 은 저장소에 쓰지 않는다(A-17) — PR 의 내용·리뷰는 호스트에서 본다.
 *
 * 상태와 검사 결과는 **글자가 말한다**(열림 · 초안 · 머지됨 · 닫힘 / 검사 통과 · 검사 실패 · 검사 도는 중).
 * 색은 거드는 것뿐이다 — 색만으로 가르면 못 읽는 사람이 있다.
 *
 * 호스트가 주지 않은 값은 지어내지 않는다: 작성자가 없으면 그 칸을 비우고, 검사가 없으면 검사 표시를 그리지 않는다.
 */

/** 커밋은 처음에 이만큼만 보인다 — 긴 가지는 커밋이 수십 개라 PR 줄을 밀어낸다. */
const COMMITS_SHOWN = 5

const STATE_LABEL: Record<NonNullable<CodeRefView['state']>, string> = { open: '열림', merged: '머지됨', closed: '닫힘' }
const STATE_CLS: Record<NonNullable<CodeRefView['state']>, string> = {
  open: 'bg-accent-surface text-accent-on-surface',
  merged: 'bg-success-surface text-success',
  closed: 'bg-inset text-ink-secondary',
}
const CHECKS_LABEL: Record<NonNullable<CodeRefView['checks']>, string> = {
  success: '검사 통과', failure: '검사 실패', pending: '검사 도는 중',
}
const CHECKS_CLS: Record<NonNullable<CodeRefView['checks']>, string> = {
  success: 'text-success', failure: 'text-danger', pending: 'text-ink-secondary',
}
const KIND_LABEL: Record<'branch' | 'commit', string> = { branch: '브랜치', commit: '커밋' }

const chip = 'flex-none rounded-sm px-1.5 py-0.5 text-label'

export function CodeRefsSection({ issueId, refs, onChanged }: { issueId: string; refs: CodeRefView[]; onChanged: () => void }) {
  const [note, setNote] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [allCommits, setAllCommits] = useState(false)

  const unlink = async (ref: CodeRefView) => {
    setBusy(ref.id); setNote(null)
    try {
      await api.delete(`/api/issues/${issueId}/code-refs/${ref.id}`)
      setNote({ tone: 'ok', text: '연결을 끊었습니다.' })
      onChanged()
    } catch (e) {
      setNote({ tone: 'bad', text: errorText(e) })
    } finally {
      setBusy(null)
    }
  }

  if (refs.length === 0) {
    return (
      <>
        <p className="m-0 text-body-sm text-ink-secondary">이슈 키를 브랜치 이름이나 PR 제목에 적으면 여기 붙습니다.</p>
        {note && <Note note={note} />}
      </>
    )
  }

  const commits = refs.filter((r) => r.kind === 'commit')
  const hidden = allCommits ? 0 : Math.max(0, commits.length - COMMITS_SHOWN)
  const shown = hidden > 0
    ? refs.filter((r) => r.kind !== 'commit' || commits.indexOf(r) < COMMITS_SHOWN)
    : refs

  return (
    <>
      <ul className="m-0 list-none">
        {shown.map((r) => (
          <li key={r.id} className="border-b border-line py-1.5 text-body-sm last:border-b-0">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              {r.kind === 'change'
                ? (
                  <>
                    <span className={cn(chip, STATE_CLS[r.state ?? 'closed'])}>
                      {/* 열려 있는 초안은 «초안» 이라고 말한다 — 아직 리뷰받을 것이 아니다 */}
                      {r.state === 'open' && r.draft ? '초안' : STATE_LABEL[r.state ?? 'closed']}
                    </span>
                    <span className="flex-none font-mono text-mono-sm text-ink-secondary">{r.label}</span>
                    <Out url={r.url} className="min-w-0 flex-1 truncate">{r.title || r.label}</Out>
                    {r.branch && <span className="hidden min-w-0 max-w-[14rem] truncate font-mono text-mono-sm text-ink-secondary sm:inline">{r.branch}</span>}
                    {r.checks && <span className={cn('flex-none text-label', CHECKS_CLS[r.checks])}>{CHECKS_LABEL[r.checks]}</span>}
                  </>
                )
                : (
                  <>
                    <span className={cn(chip, 'bg-inset text-ink-secondary')}>{KIND_LABEL[r.kind]}</span>
                    {r.kind === 'commit' && <span className="flex-none font-mono text-mono-sm text-ink-secondary">{r.label}</span>}
                    <Out url={r.url} className={cn('min-w-0 flex-1 truncate', r.kind === 'branch' && 'font-mono text-mono-sm')}>
                      {r.kind === 'branch' ? r.label : r.title || r.label}
                    </Out>
                  </>
                )}
              {r.author && <span className="flex-none text-label text-ink-secondary">{r.author}</span>}
              {r.kind === 'commit' && <time dateTime={r.at} className="flex-none font-mono text-mono-sm text-ink-secondary">{localYmd(new Date(r.at))}</time>}
              <button
                onClick={() => void unlink(r)}
                disabled={busy === r.id}
                // 줄마다 이름이 달라야 한다 — «연결 끊기» 가 열 개면 어느 것인지 들리지 않는다
                aria-label={`${r.kind === 'branch' ? `브랜치 ${r.label}` : r.kind === 'commit' ? `커밋 ${r.label}` : r.label} 연결 끊기`}
                className="flex-none rounded-md px-2 py-0.5 text-label text-ink-secondary hover:bg-inset hover:text-foreground disabled:opacity-60"
              >
                연결 끊기
              </button>
            </div>
            {r.moveNote && <p className="m-0 mt-1 text-label text-warning">{r.moveNote}</p>}
          </li>
        ))}
      </ul>
      {hidden > 0 && (
        <button
          onClick={() => setAllCommits(true)}
          className="mt-2 rounded-md px-2 py-0.5 text-label text-ink-secondary hover:bg-inset hover:text-foreground"
        >
          커밋 {hidden}개 더 보기
        </button>
      )}
      {note && <Note note={note} />}
    </>
  )
}

function Note({ note }: { note: { tone: 'ok' | 'bad'; text: string } }) {
  return (
    <p role={note.tone === 'ok' ? 'status' : 'alert'} className={cn('m-0 mt-2 text-body-sm', note.tone === 'ok' ? 'text-ink-secondary' : 'text-danger')}>
      {note.text}
    </p>
  )
}

/**
 * 호스트로 나가는 링크. **http · https 가 아니면 링크로 만들지 않는다** — 주소는 저장소에서 온 글자다.
 * 서버가 한 번 거르지만(`repo-sync.service.ts`), 누르면 실행되는 자리는 여기라 여기서도 본다.
 */
function Out({ url, className, children }: { url: string; className?: string; children: React.ReactNode }) {
  if (!/^https?:\/\//i.test(url)) return <span className={cn('text-foreground', className)}>{children}</span>
  return (
    <a href={url} target="_blank" rel="noreferrer" className={cn('text-foreground no-underline hover:underline', className)}>
      {children}
    </a>
  )
}
