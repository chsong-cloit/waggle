import { useState } from 'react'
import type { CodeRefView, CodeReview } from '@waggle/contracts'
import { api, errorText } from '@/lib/api'
import { cn } from '@/lib/cn'
import { getMe } from '@/lib/auth'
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
  /** 지금 팀 문서에 비춰 보는 중인 PR — 모델을 부르는 일이라 몇 초 걸린다. */
  const [reviewing, setReviewing] = useState<string | null>(null)
  // AI 가 연결돼 있지 않으면 단추를 그리지 않는다 — 누를 수 없는 것을 세워 두지 않는다
  const aiConnected = getMe()?.aiConnected ?? false

  const review = async (ref: CodeRefView) => {
    setReviewing(ref.id); setNote(null)
    try {
      await api.post<CodeReview>(`/api/issues/${issueId}/code-refs/${ref.id}/review`, {})
      onChanged()
    } catch (e) {
      setNote({ tone: 'bad', text: errorText(e) })
    } finally {
      setReviewing(null)
    }
  }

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
              {r.kind === 'change' && aiConnected && (
                <button
                  onClick={() => void review(r)}
                  disabled={reviewing !== null}
                  aria-label={`${r.label} ${r.review ? '다시 비춰 보기' : '팀 문서에 비춰 보기'}`}
                  className="flex-none rounded-md border border-line px-2 py-0.5 text-label text-foreground hover:bg-inset disabled:opacity-60"
                >
                  {r.review ? '다시 비춰 보기' : '팀 문서에 비춰 보기'}
                </button>
              )}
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
            {reviewing === r.id && <p role="status" className="m-0 mt-1 text-label text-ink-secondary">팀 문서에 비춰 보는 중입니다.</p>}
            {r.review && reviewing !== r.id && <ReviewResult label={r.label} review={r.review} />}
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

const SEVERITY_LABEL: Record<CodeReview['findings'][number]['severity'], string> = { must: '고쳐야 함', should: '살펴볼 것' }
const SEVERITY_CLS: Record<CodeReview['findings'][number]['severity'], string> = {
  must: 'bg-danger-surface text-danger', should: 'bg-warning-surface text-warning',
}

/** 지적이 없을 때 **왜** 없는가 — «어긋난 곳이 없다» 와 «못 봤다» 는 다른 말이다. */
function emptyReason(review: CodeReview): string {
  switch (review.reason) {
    case 'clean': return '팀 문서와 어긋나는 곳을 찾지 못했습니다.'
    case 'no_sections': return '근거 없음 — 이 이슈의 범위(이 에픽 · 전체 공통)에 팀 문서가 없습니다.'
    case 'no_diff': return '볼 변경이 없습니다 — 호스트가 변경 내용을 주지 않았습니다.'
    case 'llm_failed': return 'AI 호출이 실패했습니다. 잠시 뒤 다시 시도하세요.'
    case 'unparsable': return 'AI 답을 읽지 못했습니다. 다시 시도하세요.'
    case 'no_cites': return `지적 ${review.dropped}건이 근거를 대지 못해 버려졌습니다.`
    default: return '지적이 없습니다.'
  }
}

/** 한 번에 보이는 «못 본 파일» 수 — 나머지는 «외 N개». */
const SKIPPED_SHOWN = 3

/**
 * PR 을 팀 문서에 비춰 본 결과 (R-139) — **지적마다 근거가 붙어 있다.** 근거를 못 댄 지적은 서버가 버렸다.
 * 결과는 Waggle 안에만 있다 — PR 에 코멘트로 달리지 않는다(A-17).
 */
function ReviewResult({ label, review }: { label: string; review: CodeReview }) {
  const [openGround, setOpenGround] = useState<string | null>(null)
  const skipped = review.skipped.slice(0, SKIPPED_SHOWN)
  return (
    <section aria-label={`${label} 팀 문서에 비춰 본 결과`} className="mt-2 rounded-md border border-line bg-panel px-3 py-2">
      <p className="m-0 flex flex-wrap items-center gap-x-2 text-label text-ink-secondary">
        <span className="font-medium text-foreground">팀 문서에 비춰 본 결과</span>
        <time dateTime={review.at} className="font-mono text-mono-sm">{localYmd(new Date(review.at))}</time>
        <a href={`#/trace?run=${encodeURIComponent(review.runId)}`} className="text-accent-on-surface underline-offset-2 hover:underline">이 결과를 만든 실행</a>
      </p>
      {review.outdated && (
        <p className="m-0 mt-1 text-label text-warning">본 뒤에 새 커밋이 올라왔습니다 — 아래는 앞 커밋의 결과입니다.</p>
      )}
      {review.partial && (
        <p className="m-0 mt-1 text-label text-warning">
          변경이 커서 일부만 봤습니다
          {review.skipped.length > 0 && (
            <> — 못 본 파일 {skipped.map((p, i) => <span key={p}>{i > 0 && ', '}<span className="font-mono">{p}</span></span>)}
              {review.skipped.length > skipped.length && ` 외 ${review.skipped.length - skipped.length}개`}</>
          )}
          .
        </p>
      )}
      {review.summary && <p className="m-0 mt-1.5 text-body-sm text-foreground">{review.summary}</p>}

      {review.findings.length === 0
        ? <p className="m-0 mt-1.5 text-body-sm text-ink-secondary">{emptyReason(review)}</p>
        : (
          <ul className="m-0 mt-1.5 list-none">
            {review.findings.map((f, i) => (
              <li key={`${f.path}:${f.line}:${i}`} className="border-t border-line py-1.5 first:border-t-0">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className={cn(chip, SEVERITY_CLS[f.severity])}>{SEVERITY_LABEL[f.severity]}</span>
                  <span className="min-w-0 truncate font-mono text-mono-sm text-ink-secondary">{f.path}{f.line ? `:${f.line}` : ''}</span>
                </div>
                <p className="m-0 mt-1 whitespace-pre-wrap text-body-sm text-foreground">{f.comment}</p>
                <div className="mt-1 flex flex-wrap items-center gap-1">
                  {f.grounds.map((g) => (
                    <button
                      key={g.id}
                      type="button"
                      onClick={() => setOpenGround(openGround === `${i}:${g.id}` ? null : `${i}:${g.id}`)}
                      aria-expanded={openGround === `${i}:${g.id}`}
                      className="rounded-sm border border-line bg-canvas px-1.5 py-0.5 font-mono text-mono-sm text-ink-secondary hover:text-foreground"
                    >
                      근거 · {g.label}
                    </button>
                  ))}
                </div>
                {f.grounds.filter((g) => openGround === `${i}:${g.id}`).map((g) => (
                  <p key={g.id} className="m-0 mt-1.5 whitespace-pre-wrap rounded-md bg-canvas px-2 py-1 text-body-sm text-ink-secondary">{g.quote}</p>
                ))}
              </li>
            ))}
          </ul>
        )}
      {review.findings.length > 0 && review.dropped > 0 && (
        <p className="m-0 mt-1 text-label text-ink-secondary">근거를 대지 못한 지적 {review.dropped}건은 버렸습니다.</p>
      )}
    </section>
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
