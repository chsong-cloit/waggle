import { useCallback, useEffect, useState } from 'react'
import { MAX_CONVENTIONS, type ConventionView, type ProjectConventions, type ProposedConvention } from '@waggle/contracts'
import { api, errorText } from '@/lib/api'
import { cn } from '@/lib/cn'
import { localYmd } from '@/lib/local-date'
import { Icon, icons } from '@/components/icon'
import { SectionHeading } from '@/components/primitives'

/**
 * 프로젝트 설정 «팀 컨벤션» 탭 — 이 프로젝트의 코딩 세션이 늘 따르는 규칙(R-144).
 *
 * 한 줄씩 적는다. 적은 순간부터 모든 코딩 세션의 다음 턴에 실린다 — 세션마다 「우리는 이렇게 씁니다」 를 다시 말하지 않게.
 *
 * 아래 «제안된 컨벤션» 은 팀원이 **여러 세션에서 되풀이한 정정**을 다듬어 내놓은 것이다. 여기 보이는 것은 그 사람이
 * 다듬은 문장과 세션 수뿐이다 — 어느 세션에서 무슨 말을 했는지는 그 사람만 본다(세션은 개인 소유다).
 * 문장을 고쳐서 받아들일 수 있다.
 */

const inputCls = 'w-full rounded-md border border-line bg-canvas px-2.5 py-1.5 text-body-sm text-foreground'
const btnCls = 'rounded-md border border-line px-2.5 py-1 text-label text-foreground hover:bg-inset disabled:opacity-60'
const primaryCls = 'rounded-md bg-accent px-3 py-1 text-label font-medium text-accent-fg hover:bg-accent-hover disabled:opacity-60'

type Note = { tone: 'ok' | 'bad'; text: string }

export function TeamConventions({ projectId, locked }: { projectId: string; locked: boolean }) {
  const [data, setData] = useState<ProjectConventions | null>(null)
  const [note, setNote] = useState<Note | null>(null)
  const [draft, setDraft] = useState('')

  const load = useCallback(async () => {
    try {
      setData(await api.get<ProjectConventions>(`/api/projects/${projectId}/conventions`))
    } catch (e) {
      setNote({ tone: 'bad', text: errorText(e) })
    }
  }, [projectId])
  useEffect(() => { void load() }, [load])

  /** 해 보고 결과를 위 한 줄에 적는다. 됐는지를 돌려준다 — 부른 쪽이 «닫을지» 를 정한다. */
  const act = async (fn: () => Promise<unknown>, ok: string): Promise<boolean> => {
    try {
      await fn()
      setNote({ tone: 'ok', text: ok })
      await load()
      return true
    } catch (e) {
      setNote({ tone: 'bad', text: errorText(e) })
      return false
    }
  }

  const full = (data?.rules.length ?? 0) >= MAX_CONVENTIONS

  return (
    <div className="flex flex-col gap-3">
      {note && (
        <p
          role={note.tone === 'ok' ? 'status' : 'alert'}
          className={cn(
            'm-0 flex items-center gap-2 rounded-lg border px-3 py-2 text-body-sm',
            note.tone === 'ok' ? 'border-line bg-inset text-foreground' : 'border-border bg-danger-surface text-danger',
          )}
        >
          {note.tone === 'bad' && <Icon paths={icons.warning} size={14} className="flex-none" />}
          {note.text}
        </p>
      )}

      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={async (e) => {
          e.preventDefault()
          if (await act(() => api.post(`/api/projects/${projectId}/conventions`, { rule: draft.trim() }), '컨벤션을 더했습니다.')) setDraft('')
        }}
      >
        <label className="block min-w-0 flex-1">
          <span className="text-label text-ink-secondary">새 컨벤션</span>
          <input
            value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={300} disabled={locked || full}
            placeholder="예: default export 를 쓰지 않는다" className={cn(inputCls, 'mt-1')}
          />
        </label>
        <button type="submit" disabled={locked || full || !draft.trim()} className={primaryCls}>더하기</button>
      </form>
      {full && <p className="m-0 text-label text-ink-secondary">컨벤션은 {MAX_CONVENTIONS}개까지입니다 — 안 쓰는 것을 삭제한 뒤 더하세요.</p>}

      {data === null && !note && <p className="m-0 text-body-sm text-ink-secondary">불러오는 중입니다.</p>}

      {data && (
        <>
          <SectionHeading count={`${data.rules.length} / ${MAX_CONVENTIONS}`}>지금 따르는 컨벤션</SectionHeading>
          {data.rules.length === 0
            ? <p className="m-0 text-body-sm text-ink-secondary">아직 컨벤션이 없습니다.</p>
            : (
              <ul className="m-0 flex list-none flex-col gap-1 p-0" aria-label="지금 따르는 컨벤션">
                {data.rules.map((r) => <RuleRow key={r.id} rule={r} locked={locked} act={act} />)}
              </ul>
            )}

          <SectionHeading count={String(data.candidates.length)}>제안된 컨벤션</SectionHeading>
          {data.candidates.length === 0
            ? <p className="m-0 text-body-sm text-ink-secondary">제안된 것이 없습니다.</p>
            : (
              <ul className="m-0 flex list-none flex-col gap-2 p-0" aria-label="제안된 컨벤션">
                {data.candidates.map((c) => <CandidateRow key={c.id} candidate={c} locked={locked || full} act={act} />)}
              </ul>
            )}
        </>
      )}
    </div>
  )
}

function RuleRow({ rule: r, locked, act }: {
  rule: ConventionView
  locked: boolean
  act: (fn: () => Promise<unknown>, ok: string) => Promise<boolean>
}) {
  const [mode, setMode] = useState<'idle' | 'edit' | 'remove'>('idle')
  const [text, setText] = useState(r.rule)
  useEffect(() => { setText(r.rule) }, [r.rule])

  return (
    <li className="rounded-lg border border-line bg-card px-3 py-2">
      {mode === 'edit'
        ? (
          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={async (e) => {
              e.preventDefault()
              if (await act(() => api.patch(`/api/conventions/${r.id}`, { rule: text.trim() }), '고쳤습니다.')) setMode('idle')
            }}
          >
            <label className="block min-w-0 flex-1">
              <span className="sr-only">컨벤션 고치기</span>
              <input autoFocus value={text} onChange={(e) => setText(e.target.value)} maxLength={300} className={inputCls} />
            </label>
            <button type="button" onClick={() => { setText(r.rule); setMode('idle') }} className={btnCls}>취소</button>
            <button type="submit" disabled={!text.trim() || text.trim() === r.rule} className={primaryCls}>저장</button>
          </form>
        )
        : (
          <div className="flex flex-wrap items-start gap-2">
            <p className="m-0 min-w-0 flex-1 text-body-sm text-foreground">{r.rule}</p>
            <button onClick={() => setMode('edit')} disabled={locked} className={btnCls} aria-label={`고치기 — ${r.rule}`}>고치기</button>
            <button onClick={() => setMode(mode === 'remove' ? 'idle' : 'remove')} disabled={locked} className={btnCls} aria-label={`삭제 — ${r.rule}`}>삭제</button>
          </div>
        )}
      <p className="m-0 mt-1 text-label text-ink-secondary">
        {r.source === 'correction' ? '제안에서 · ' : ''}{r.createdBy ? `${r.createdBy.name} · ` : ''}{localYmd(new Date(r.createdAt))}
      </p>
      {mode === 'remove' && (
        <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-border bg-danger-surface p-3">
          <p className="m-0 min-w-0 flex-1 text-body-sm text-danger">삭제하면 다음 턴부터 코딩 세션이 이 컨벤션을 따르지 않습니다.</p>
          <button onClick={() => setMode('idle')} className={btnCls}>취소</button>
          <button
            onClick={() => void act(() => api.delete(`/api/conventions/${r.id}`), '삭제했습니다.')}
            className="rounded-md bg-danger px-3 py-1 text-label font-medium text-danger-fg hover:opacity-90"
          >
            삭제
          </button>
        </div>
      )}
    </li>
  )
}

function CandidateRow({ candidate: c, locked, act }: {
  candidate: ProposedConvention
  locked: boolean
  act: (fn: () => Promise<unknown>, ok: string) => Promise<boolean>
}) {
  const [text, setText] = useState(c.rule)
  return (
    <li className="rounded-lg border border-line bg-card px-3 py-2">
      <label className="block">
        <span className="text-label text-ink-secondary">
          {c.proposedBy ? `${c.proposedBy.name} 님이 제안` : '제안'} · 세션 {c.sessions}개에서 되풀이 · {localYmd(new Date(c.proposedAt))}
        </span>
        <input value={text} onChange={(e) => setText(e.target.value)} maxLength={300} disabled={locked} className={cn(inputCls, 'mt-1')} />
      </label>
      <div className="mt-2 flex justify-end gap-2">
        <button
          onClick={() => void act(() => api.post(`/api/convention-candidates/${c.id}/decline`, {}), '받지 않았습니다.')}
          className={btnCls}
        >
          받지 않기
        </button>
        <button
          onClick={() => void act(
            () => api.post(`/api/convention-candidates/${c.id}/accept`, text.trim() === c.rule ? {} : { rule: text.trim() }),
            '컨벤션으로 받아들였습니다.',
          )}
          disabled={locked || !text.trim()}
          className={primaryCls}
        >
          받아들이기
        </button>
      </div>
    </li>
  )
}
