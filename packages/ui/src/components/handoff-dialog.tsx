import { useEffect, useRef, useState } from 'react'
import { api, errorText } from '@/lib/api'
import { Icon, icons } from '@/components/icon'

/**
 * 인계 남기기 (R-143) — 코딩 세션에서 있었던 일을 **이슈의 코멘트**로 내놓는다.
 *
 * 세션은 개인 소유다 — 남은 볼 수 없다. 그래서 휴가를 가거나 담당이 바뀌면 «어디까지 했나» 가 그 사람과 함께 사라진다.
 * 이 창은 세션을 여는 것이 아니다: 기록에서 지은 초안을 보이고, **사람이 읽고 고친 글만** 이슈에 남긴다.
 *
 * 초안은 서버가 기록에서만 짓는다(요청한 말 · 반영한 파일 · 돌린 명령 · 남은 것). 왜 그렇게 했는지는 사람이 덧붙인다 —
 * 그래서 칸은 고칠 수 있는 글 상자다.
 */

interface Draft { text: string; issue: { id: string; key: string; title: string } | null }

export function HandoffDialog({ sessionId, onClose, onPosted }: {
  sessionId: string
  onClose: () => void
  /** 남긴 뒤 — 어느 이슈에 남겼는지를 화면이 한 줄로 말한다. */
  onPosted: (issueKey: string) => void
}) {
  const [draft, setDraft] = useState<Draft | null>(null)
  const [text, setText] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const box = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    let gone = false
    void api.get<Draft>(`/api/sessions/${sessionId}/handoff`)
      .then((d) => { if (!gone) { setDraft(d); setText(d.text) } })
      .catch((e) => { if (!gone) setErr(errorText(e)) })
    return () => { gone = true }
  }, [sessionId])
  // 초안이 오면 글 상자로 — 열자마자 읽고 고칠 수 있게
  useEffect(() => { if (draft) box.current?.focus() }, [draft])
  // Esc 는 어디에 포커스가 있든 닫는다 — 초안을 읽는 동안에는 포커스가 아직 메뉴 단추(창 밖)에 있다
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const post = async () => {
    setBusy(true); setErr(null)
    try {
      const r = await api.post<{ issueKey: string }>(`/api/sessions/${sessionId}/handoff`, { text })
      onPosted(r.issueKey)
    } catch (e) {
      setErr(errorText(e))
      // 보내는 동안 단추가 꺼지며 포커스가 창 밖으로 빠진다 — 글 상자로 돌려놓아 고쳐서 다시 보낼 수 있게
      box.current?.focus()
    } finally {
      setBusy(false)
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-scrim p-4"
      role="dialog" aria-modal="true" aria-label="인계 남기기"
    >
      <div className="flex max-h-full w-[36rem] max-w-full flex-col gap-3 rounded-xl border border-line bg-panel p-4">
        <h2 className="m-0 text-body font-semibold text-foreground">인계 남기기</h2>
        <p className="m-0 text-body-sm text-ink-secondary">
          이 세션에서 있었던 일을 이슈의 코멘트로 남깁니다. 세션의 대화는 나가지 않습니다 — 아래 글만 나갑니다.
        </p>

        {err && (
          <p role="alert" className="m-0 flex items-center gap-2 rounded-md border border-border bg-danger-surface px-3 py-1.5 text-body-sm text-danger">
            <Icon paths={icons.warning} size={14} className="flex-none" />
            {err}
          </p>
        )}

        {draft === null && !err && <p className="m-0 text-body-sm text-ink-secondary">불러오는 중입니다.</p>}

        {draft && (
          <>
            {draft.issue
              ? (
                <p className="m-0 text-body-sm text-foreground">
                  남길 곳 <span className="font-mono text-mono-sm text-ink-secondary">{draft.issue.key}</span> {draft.issue.title}
                </p>
              )
              : <p className="m-0 text-body-sm text-warning">이 세션이 가리키는 이슈가 없습니다 — 입력 아래 «지금 이 이슈» 를 고른 뒤 남기세요.</p>}
            {draft.text === '' && <p className="m-0 text-body-sm text-ink-secondary">아직 요청한 것이 없어 초안이 비어 있습니다.</p>}
            <label className="flex min-h-0 flex-col gap-1">
              <span className="text-label text-ink-secondary">남길 글 — 왜 그렇게 했는지, 다음에 무엇을 할지를 덧붙이세요</span>
              <textarea
                ref={box} value={text} onChange={(e) => setText(e.target.value)} rows={14}
                className="min-h-0 resize-y rounded-md border border-line bg-canvas px-2.5 py-1.5 font-mono text-mono-sm text-foreground focus:border-accent focus:outline-none"
              />
            </label>
          </>
        )}

        <div className="flex justify-end gap-2">
          <button onClick={onClose} className="rounded-md border border-line px-2.5 py-1 text-label text-foreground hover:bg-inset">취소</button>
          <button
            onClick={() => void post()}
            disabled={busy || !draft?.issue || !text.trim()}
            className="rounded-md bg-accent px-3 py-1 text-label font-medium text-accent-fg hover:bg-accent-hover disabled:opacity-60"
          >
            {busy ? '남기는 중' : '이슈에 남기기'}
          </button>
        </div>
      </div>
    </div>
  )
}
