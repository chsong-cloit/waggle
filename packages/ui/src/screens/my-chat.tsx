import { useEffect, useState } from 'react'
import { Button } from '@/components/button'
import { OfflineBadge } from '@/components/offline-badge'
import { ProvenanceChip } from '@/components/provenance-chip'
import { Kbd } from '@/components/primitives'
import { cn } from '@/lib/cn'
import { useMyChat } from '@/lib/use-my-chat'
import { useProjects } from '@/lib/project'

/**
 * 내 AI 챗 — 프로젝트 밖 개인 대화.
 *
 * 팀 작업실(FR-18)과 의도적으로 다른 것 세 가지:
 *  ① **프로젝트가 없다.** 어느 프로젝트도 고르지 않고 바로 쓴다.
 *  ② **팀 문서가 자동으로 붙지 않는다.** 붙일 수 있는 것은 내 개인 문서뿐이다.
 *  ③ **코드 실행이 없다.** 승인·감사를 귀속시킬 프로젝트가 없기 때문이며(AD-13·AD-7),
 *     서버도 같은 이유로 거부한다. 화면에 없는 편이 눌러 보고 거절당하는 것보다 낫다.
 *
 * 호출은 사내 vLLM 단일 포트를 지난다(NFR-1) — 개인 대화라고 외부 모델로 나가지 않는다.
 */
export function MyChat() {
  const chat = useMyChat()
  const { projects } = useProjects()
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [docProjectId, setDocProjectId] = useState('')

  useEffect(() => {
    if (docProjectId) void chat.loadMyDocs(docProjectId)
  }, [docProjectId]) // eslint-disable-line react-hooks/exhaustive-deps

  const run = async (fn: () => Promise<void>) => {
    setBusy(true)
    try {
      await fn()
    } finally {
      setBusy(false)
    }
  }

  const send = () => {
    const text = draft.trim()
    if (!text || busy) return
    setDraft('')
    void run(() => chat.send(text))
  }

  return (
    <main aria-label="내 AI 챗" className="flex min-h-0 flex-1 bg-canvas">
      <div className="flex w-56 flex-none flex-col gap-[3px] border-r border-line bg-panel px-2.5 py-4">
        <div className="flex items-center gap-2 px-2 pb-2.5">
          <span className="text-mono-sm font-semibold uppercase tracking-[0.05em] text-ink-muted">
            내 대화
          </span>
          <button
            type="button"
            aria-label="새 대화"
            className="ml-auto cursor-pointer text-base leading-none text-ink-muted"
            onClick={() =>
              void run(() => chat.createSession(`새 대화 ${new Date().toLocaleTimeString('ko-KR')}`))
            }
          >
            +
          </button>
        </div>

        {chat.sessions.length === 0 && !chat.loading && (
          <p className="m-0 px-2.5 py-4 text-mono-sm text-ink-muted">대화가 없습니다.</p>
        )}
        {chat.sessions.map((s) => (
          <button
            key={s.id}
            type="button"
            onClick={() => void chat.selectSession(s.id)}
            className={cn(
              'flex cursor-pointer flex-col gap-0.5 rounded-md px-2.5 py-2.5 text-left transition-colors',
              chat.active?.id === s.id ? 'bg-card' : 'hover:bg-card',
            )}
          >
            <span
              className={cn(
                'truncate text-body-sm',
                chat.active?.id === s.id ? 'font-semibold text-ink' : 'text-ink-secondary',
              )}
            >
              {s.title}
            </span>
            <span className="text-mono-sm text-ink-muted">
              {new Date(s.updatedAt).toLocaleDateString('ko-KR')}
            </span>
          </button>
        ))}
      </div>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex flex-none flex-wrap items-center gap-2 border-b border-line px-7 py-3">
          <h1 className="m-0 truncate text-body font-semibold">{chat.active?.title ?? '내 AI 챗'}</h1>
          <span className="rounded-sm bg-inset px-[7px] py-px text-label text-ink-muted">개인</span>
          {chat.offline && <OfflineBadge onRetry={() => void chat.reload()} />}

          {chat.active && (
            <div className="ml-auto flex flex-wrap items-center gap-1.5">
              {chat.active.docs.map((d) => (
                <ProvenanceChip key={d.docId} label={`${d.title} r${d.revision}`} />
              ))}
              {/* 개인 문서는 프로젝트 안에 살기 때문에 어느 프로젝트의 내 문서인지 먼저 고른다. */}
              <select
                aria-label="문서를 찾을 프로젝트"
                value={docProjectId}
                onChange={(e) => setDocProjectId(e.target.value)}
                className="rounded-md border border-line-mid bg-card px-2 py-1 text-label text-ink-secondary"
              >
                <option value="">프로젝트 선택…</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
              <select
                aria-label="내 개인 문서 첨부"
                value=""
                disabled={!docProjectId || chat.myDocs.length === 0}
                onChange={(e) => e.target.value && void run(() => chat.attachDoc(e.target.value))}
                className="rounded-md border border-line-mid bg-card px-2 py-1 text-label text-ink-secondary disabled:opacity-50"
              >
                <option value="">
                  {docProjectId && chat.myDocs.length === 0 ? '개인 문서 없음' : '내 문서 첨부…'}
                </option>
                {chat.myDocs.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.title}
                  </option>
                ))}
              </select>
            </div>
          )}
        </header>

        {chat.error && (
          <p className="m-0 border-b border-line bg-danger-surface px-7 py-2 text-body-sm text-danger">
            {chat.error}
          </p>
        )}

        <div className="mx-auto flex w-full max-w-[900px] flex-1 flex-col gap-4 overflow-auto px-7 py-6">
          {chat.loading && <p className="m-0 text-body-sm text-ink-muted">불러오는 중…</p>}
          {!chat.loading && !chat.active && (
            <div className="rounded-lg border border-line bg-panel px-4 py-8 text-center">
              <p className="m-0 text-body-sm text-ink-secondary">
                왼쪽 <strong className="font-semibold text-ink">+</strong> 로 대화를 시작하세요.
              </p>
              <p className="m-0 mt-2 text-label text-ink-muted">
                프로젝트와 무관한 개인 대화입니다. 팀 문서는 붙지 않고, 대화는 나만 봅니다.
              </p>
            </div>
          )}

          {chat.active?.messages.map((m) =>
            m.role === 'user' ? (
              <div
                key={m.id}
                className="max-w-[70%] self-end whitespace-pre-wrap rounded-[12px_12px_4px_12px] bg-inset px-[15px] py-2.5 text-body"
              >
                {m.content}
              </div>
            ) : (
              <div key={m.id} className="flex max-w-[80%] flex-col gap-1.5 self-start">
                {/* 저하 상태에서 만들어진 답은 사후에도 구분된다(NFR-4). */}
                {m.degraded && (
                  <span className="w-fit rounded-sm bg-warning-surface px-[7px] py-px text-label font-semibold text-warning">
                    AI 응답 실패
                  </span>
                )}
                <div className="whitespace-pre-wrap rounded-[12px_12px_12px_4px] border border-line bg-card px-[15px] py-2.5 text-body">
                  {m.content}
                </div>
                {m.provenance.length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {m.provenance.map((p, i) => (
                      <ProvenanceChip key={`${p.ref}-${i}`} label={p.ref} />
                    ))}
                  </div>
                )}
              </div>
            ),
          )}
        </div>

        <div className="flex flex-none flex-col gap-2 border-t border-line px-7 py-3.5">
          <div className="flex items-end gap-2">
            <textarea
              aria-label="메시지"
              rows={2}
              value={draft}
              disabled={!chat.active || busy}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault()
                  send()
                }
              }}
              placeholder={chat.active ? '무엇이든 물어보세요' : '먼저 대화를 시작하세요'}
              className="min-h-[46px] flex-1 resize-y rounded-md border border-line bg-card px-3 py-2 text-body text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none disabled:opacity-50"
            />
            <Button onClick={send} disabled={!chat.active || busy || !draft.trim()}>
              보내기
            </Button>
          </div>
          <p className="m-0 text-label text-ink-muted">
            <Kbd>⌘</Kbd> <Kbd>Enter</Kbd> 로 보냅니다. 사내 모델로만 호출되며 대화 내용은
            기록에 남지 않습니다.
          </p>
        </div>
      </div>
    </main>
  )
}
