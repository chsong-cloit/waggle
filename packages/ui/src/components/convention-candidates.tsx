import { useCallback, useEffect, useState } from 'react'
import type { MyConventionCandidate } from '@waggle/contracts'
import { api, errorText } from '@/lib/api'
import { cn } from '@/lib/cn'
import { Icon, icons } from '@/components/icon'

/**
 * 내 설정 «컨벤션 후보» — 내가 **여러 코딩 세션에서 되풀이한 말**(R-144).
 *
 * 같은 정정을 세션마다 다시 한다면 그건 팀이 적어 두지 않은 규칙이다. 서버가 그 되풀이를 찾아 여기 세운다.
 * 이 목록은 **나만 본다** — 세션은 개인 소유다. 문장을 다듬어 «팀 컨벤션으로 제안» 을 눌러야 팀장에게 가고,
 * 그때 가는 것도 다듬은 문장과 세션 수뿐이다(어느 세션에서 무슨 말을 했는지는 가지 않는다).
 */

const inputCls = 'w-full rounded-md border border-line bg-canvas px-2.5 py-1.5 text-body-sm text-foreground'
const btnCls = 'rounded-md border border-line px-2.5 py-1 text-label text-foreground hover:bg-inset disabled:opacity-60'
const primaryCls = 'rounded-md bg-accent px-3 py-1 text-label font-medium text-accent-fg hover:bg-accent-hover disabled:opacity-60'

/** 제안한 뒤의 줄 — 어떻게 됐는지를 글자로. */
const AFTER: Record<string, string> = {
  proposed: '제안했습니다. 팀장이 보고 있습니다',
  accepted: '팀 컨벤션이 됐습니다',
  declined: '팀장이 받지 않았습니다',
}

export function ConventionCandidates() {
  const [rows, setRows] = useState<MyConventionCandidate[] | null>(null)
  const [note, setNote] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null)

  const load = useCallback(async () => {
    try {
      setRows(await api.get<MyConventionCandidate[]>('/api/me/convention-candidates'))
    } catch (e) {
      setNote({ tone: 'bad', text: errorText(e) })
    }
  }, [])
  useEffect(() => { void load() }, [load])

  const act = async (fn: () => Promise<unknown>, ok: string) => {
    try {
      await fn()
      setNote({ tone: 'ok', text: ok })
      await load()
    } catch (e) {
      setNote({ tone: 'bad', text: errorText(e) })
    }
  }

  return (
    <div className="flex flex-col gap-2">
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
      {rows === null && !note && <p className="m-0 text-body-sm text-ink-secondary">불러오는 중입니다.</p>}
      {rows?.length === 0 && <p className="m-0 text-body-sm text-ink-secondary">되풀이한 말이 아직 없습니다.</p>}
      {rows && rows.length > 0 && (
        <ul className="m-0 flex list-none flex-col gap-2 p-0" aria-label="컨벤션 후보">
          {rows.map((c) => <Row key={c.id} candidate={c} act={act} />)}
        </ul>
      )}
    </div>
  )
}

function Row({ candidate: c, act }: {
  candidate: MyConventionCandidate
  act: (fn: () => Promise<unknown>, ok: string) => Promise<void>
}) {
  const [text, setText] = useState(c.rule)
  const [open, setOpen] = useState(false)
  useEffect(() => { setText(c.rule) }, [c.rule])
  // 아직 나만 보는 후보만 고치고 내놓을 수 있다 — 제안한 뒤에는 어떻게 됐는지만 보인다
  const editable = c.state === 'suggested'

  return (
    <li className="rounded-lg border border-line bg-card px-3 py-2">
      {editable
        ? (
          <label className="block">
            <span className="text-label text-ink-secondary">제안할 문장 (세션 {c.sessions}개에서)</span>
            <input value={text} onChange={(e) => setText(e.target.value)} maxLength={300} className={cn(inputCls, 'mt-1')} />
          </label>
        )
        : (
          <>
            <p className="m-0 text-body-sm text-foreground">{c.rule}</p>
            <p className="m-0 mt-1 text-label text-ink-secondary">{AFTER[c.state] ?? c.state} (세션 {c.sessions}개에서)</p>
          </>
        )}

      {c.evidence.length > 0 && (
        <>
          <button
            type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open}
            className="mt-1 rounded px-0 text-label text-ink-secondary hover:text-foreground hover:underline"
          >
            한 말 보기
            <span aria-hidden="true" className="ml-1">{open ? '▾' : '▸'}</span>
          </button>
          {open && (
            <ul className="m-0 ml-2 mt-0.5 list-none border-l border-line pl-2">
              {c.evidence.map((e, i) => (
                <li key={`${e.sessionId}-${i}`} className="py-0.5 text-label text-ink-secondary">
                  <a href={`#/code-session?session=${e.sessionId}`} className="text-ink-secondary no-underline hover:text-foreground hover:underline">
                    {e.sessionTitle || '제목 없는 세션'}
                  </a>
                  {': '}
                  <span className="text-foreground">{e.text}</span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}

      {editable && (
        <div className="mt-2 flex justify-end gap-2">
          <button onClick={() => void act(() => api.post(`/api/convention-candidates/${c.id}/dismiss`, {}), '넘겼습니다.')} className={btnCls}>
            넘기기
          </button>
          <button
            onClick={() => void act(() => api.post(`/api/convention-candidates/${c.id}/propose`, { rule: text.trim() }), '팀 컨벤션으로 제안했습니다.')}
            disabled={!text.trim()}
            className={primaryCls}
          >
            팀 컨벤션으로 제안
          </button>
        </div>
      )}
    </li>
  )
}
