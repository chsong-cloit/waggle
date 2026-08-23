import { useEffect, useState, useCallback, type FormEvent } from 'react'
import { api, ApiError } from '@/lib/api'
import { cn } from '@/lib/cn'
import { Icon, icons } from '@/components/icon'
import { SectionHeading } from '@/components/primitives'
import { getMe } from '@/lib/auth'

/**
 * `code-session` — 코딩 세션(R-29 ~ R-42 · R-60 · R-62).
 *
 * 세션 목록(에픽 ▸ 내 세션) · 컨텍스트 칩 · 대화 · 계획 · 변경 diff · 명령 승인 · 검증 · 접근 내역 · 체크포인트.
 * 남의 세션은 보이지 않는다. AI는 상태 이동을 제안만 한다.
 */

interface SessionRow {
  id: string
  kind: string
  title: string
  epicId: string
  closedAt: string | null
}

interface ContextItem {
  id: string
  kind: string
  title: string
  source: string
  quote: string
}

interface Turn {
  id: string
  seq: number
  role: 'user' | 'assistant' | 'tool'
  content: string
  state: string
  createdAt: string
}

interface EpicRow {
  id: string
  key: string
  title: string
}

type Panel = 'chat' | 'context' | 'access' | 'checkpoint'

export function CodeSession(): React.JSX.Element {
  const me = getMe()
  const [sessions, setSessions] = useState<SessionRow[]>([])
  const [epics, setEpics] = useState<EpicRow[]>([])
  const [activeId, setActiveId] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [panel, setPanel] = useState<Panel>('chat')
  const [context, setContext] = useState<ContextItem[]>([])
  const [turns, setTurns] = useState<Turn[]>([])
  const [input, setInput] = useState('')
  const [planMode, setPlanMode] = useState(false)
  const [sending, setSending] = useState(false)

  const loadSessions = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const data = await api.get<SessionRow[]>('/api/sessions')
      setSessions(data)
      if (data.length > 0 && !activeId) setActiveId(data[0].id)
    } catch (e) {
      setError((e as ApiError).message)
    } finally {
      setLoading(false)
    }
  }, [activeId])

  const loadEpics = useCallback(async () => {
    try {
      const data = await api.get<EpicRow[]>('/api/epics')
      setEpics(data)
    } catch { /* 저하 */ }
  }, [])

  useEffect(() => { void loadSessions(); void loadEpics() }, [loadSessions, loadEpics])

  const loadContext = useCallback(async () => {
    if (!activeId) return
    try {
      const data = await api.get<ContextItem[]>(`/api/sessions/${activeId}/context`)
      setContext(data)
    } catch { /* 저하 */ }
  }, [activeId])

  const loadTurns = useCallback(async () => {
    if (!activeId) return
    try {
      const data = await api.get<Turn[]>(`/api/sessions/${activeId}/turns`)
      setTurns(data)
    } catch { /* 저하 */ }
  }, [activeId])

  useEffect(() => {
    if (activeId) { void loadContext(); void loadTurns() }
  }, [activeId, loadContext, loadTurns])

  const onCreate = async (e: FormEvent) => {
    e.preventDefault()
    if (!me || epics.length === 0) return
    try {
      const s = await api.post<{ id: string }>('/api/sessions', { epicId: epics[0].id })
      setActiveId(s.id)
      void loadSessions()
    } catch (e) {
      setError((e as ApiError).message)
    }
  }

  const onSend = async (e: FormEvent) => {
    e.preventDefault()
    if (!activeId || !input.trim()) return
    setSending(true)
    try {
      await api.post(`/api/sessions/${activeId}/turns`, { content: input, planMode })
      setInput('')
      void loadTurns()
    } catch (e) {
      setError((e as ApiError).message)
    } finally {
      setSending(false)
    }
  }

  const open = sessions.filter((s) => !s.closedAt)
  const closed = sessions.filter((s) => s.closedAt)

  return (
    <div className="flex min-h-0 flex-1">
      {/* 세션 사이드바 */}
      <aside className="flex w-56 flex-none flex-col border-r border-border bg-panel">
        <div className="flex items-center justify-between px-3 py-2">
          <span className="text-sm font-medium text-foreground">내 세션</span>
          <button onClick={onCreate} title="새 세션" className="rounded p-1 text-muted-foreground hover:bg-inset hover:text-foreground">
            <Icon paths={icons.decompose} size={14} />
          </button>
        </div>
        <div className="flex-1 overflow-auto px-2">
          {loading && <p className="py-4 text-center text-xs text-muted-foreground">불러오는 중…</p>}
          {error && <p className="py-4 px-2 text-xs text-danger">{error}</p>}
          {open.length > 0 && (
            <div className="mb-3">
              <p className="px-1 py-1 text-label font-semibold uppercase tracking-wide text-muted-foreground">열린 세션</p>
              {open.map((s) => (
                <button
                  key={s.id}
                  onClick={() => setActiveId(s.id)}
                  className={cn(
                    'w-full rounded-md px-2 py-1.5 text-left text-sm transition-colors',
                    activeId === s.id ? 'bg-inset text-foreground' : 'text-ink-secondary hover:bg-inset/50',
                  )}
                >
                  <span className="block truncate">{s.title}</span>
                </button>
              ))}
            </div>
          )}
          {closed.length > 0 && (
            <div>
              <p className="px-1 py-1 text-label font-semibold uppercase tracking-wide text-muted-foreground">닫힌 세션</p>
              {closed.map((s) => (
                <button
                  key={s.id}
                  onClick={() => setActiveId(s.id)}
                  className={cn(
                    'w-full rounded-md px-2 py-1.5 text-left text-sm transition-colors',
                    activeId === s.id ? 'bg-inset text-foreground' : 'text-ink-secondary hover:bg-inset/50',
                  )}
                >
                  <span className="block truncate opacity-60">{s.title}</span>
                </button>
              ))}
            </div>
          )}
          {!loading && sessions.length === 0 && (
            <p className="py-4 text-center text-xs text-muted-foreground">세션이 없습니다.</p>
          )}
        </div>
      </aside>

      {/* 메인 영역 */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* 패널 탭 */}
        <div className="flex h-10 flex-none items-center gap-1 border-b border-border bg-panel px-3">
          {(['chat', 'context', 'access', 'checkpoint'] as Panel[]).map((p) => (
            <button
              key={p}
              onClick={() => setPanel(p)}
              className={cn(
                'rounded-md px-3 py-1 text-sm transition-colors',
                panel === p ? 'bg-inset text-foreground font-medium' : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {p === 'chat' ? '대화' : p === 'context' ? '컨텍스트' : p === 'access' ? '접근 내역' : '체크포인트'}
            </button>
          ))}
          <div className="flex-1" />
          <button
            onClick={() => setPlanMode((v) => !v)}
            className={cn(
              'rounded-md border px-2.5 py-1 text-xs transition-colors',
              planMode ? 'border-accent bg-accent-surface text-accent' : 'border-border text-muted-foreground hover:text-foreground',
            )}
          >
            {planMode ? '✓ 계획 모드' : '계획 모드'}
          </button>
        </div>

        {/* 패널 본문 */}
        <div className="min-h-0 flex-1 overflow-auto">
          {panel === 'chat' && (
            <ChatPanel turns={turns} input={input} setInput={setInput} onSend={onSend} sending={sending} />
          )}
          {panel === 'context' && (
            <ContextPanel items={context} sessionId={activeId} />
          )}
          {panel === 'access' && (
            <AccessPanel sessionId={activeId} />
          )}
          {panel === 'checkpoint' && (
            <CheckpointPanel sessionId={activeId} />
          )}
        </div>
      </div>
    </div>
  )
}

/** 대화 패널 — 턴 목록 + 입력 */
function ChatPanel({ turns, input, setInput, onSend, sending }: {
  turns: Turn[]
  input: string
  setInput: (v: string) => void
  onSend: (e: FormEvent) => void
  sending: boolean
}) {
  return (
    <div className="flex h-full flex-col">
      <div className="min-h-0 flex-1 overflow-auto p-4">
        {turns.length === 0 && (
          <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
            첫 질문을 입력하세요.
          </div>
        )}
        <div className="mx-auto max-w-2xl space-y-3">
          {turns.map((t) => (
            <div key={t.id} className={cn('flex', t.role === 'user' ? 'justify-end' : 'justify-start')}>
              <div className={cn(
                'max-w-[80%] rounded-lg px-3 py-2 text-sm',
                t.role === 'user' ? 'bg-accent text-accent-foreground' : 'bg-card border border-border text-foreground',
              )}>
                <p className="whitespace-pre-wrap">{t.content}</p>
                {t.state === 'pending' && <span className="text-xs text-muted-foreground">대기 중…</span>}
              </div>
            </div>
          ))}
        </div>
      </div>
      <form onSubmit={onSend} className="flex-none border-t border-border p-3">
        <div className="mx-auto flex max-w-2xl gap-2">
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="무엇을 할까요?"
            className="flex-1 rounded-md border border-border bg-card px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:border-accent focus:outline-none"
          />
          <button
            type="submit"
            disabled={sending || !input.trim()}
            className="rounded-md bg-accent px-4 py-2 text-sm font-medium text-accent-foreground disabled:opacity-50"
          >
            {sending ? '전송 중…' : '전송'}
          </button>
        </div>
      </form>
    </div>
  )
}

/** 컨텍스트 패널 — 자동 적재된 4종 + 인덱스 */
function ContextPanel({ items, sessionId }: { items: ContextItem[]; sessionId: string | null }) {
  if (!sessionId) return <EmptyPanel text="세션을 선택하세요." />
  return (
    <div className="p-4">
      <div className="mx-auto max-w-2xl space-y-3">
        <SectionHeading>컨텍스트 ({items.length}건)</SectionHeading>
        {items.length === 0 ? (
          <p className="text-sm text-muted-foreground">적재된 컨텍스트가 없습니다.</p>
        ) : (
          items.map((item) => (
            <div key={item.id} className="rounded-lg border border-border bg-card px-3 py-2">
              <div className="flex items-center gap-2">
                <span className="rounded border border-border px-1.5 py-0.5 text-xs text-muted-foreground">{item.kind}</span>
                <span className="text-sm font-medium text-foreground">{item.title}</span>
              </div>
              {item.quote && (
                <p className="mt-1.5 text-xs text-muted-foreground line-clamp-2">{item.quote}</p>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  )
}

/** 접근 내역 패널 — 승인·차단 기록 */
function AccessPanel({ sessionId }: { sessionId: string | null }) {
  const [denied, setDenied] = useState<Array<{ id: string; path: string; reason: string; createdAt: string }>>([])

  useEffect(() => {
    if (!sessionId) return
    void api.get<typeof denied>(`/api/sessions/${sessionId}/denied-access`).then(setDenied).catch(() => setDenied([]))
  }, [sessionId])

  if (!sessionId) return <EmptyPanel text="세션을 선택하세요." />
  return (
    <div className="p-4">
      <div className="mx-auto max-w-2xl space-y-3">
        <SectionHeading>차단 기록</SectionHeading>
        <p className="text-xs text-muted-foreground">탐색은 승인받은 범위 안에서만 진행합니다. 범위 밖은 도구가 거부합니다.</p>
        {denied.length === 0 ? (
          <p className="text-sm text-muted-foreground">차단된 접근이 없습니다.</p>
        ) : (
          denied.map((d) => (
            <div key={d.id} className="rounded-lg border border-border bg-danger-surface px-3 py-2">
              <p className="font-mono text-sm text-foreground">{d.path}</p>
              <p className="text-xs text-danger">{d.reason}</p>
            </div>
          ))
        )}
      </div>
    </div>
  )
}

/** 체크포인트 패널 — 턴 단위 되돌리기 */
function CheckpointPanel({ sessionId }: { sessionId: string | null }) {
  if (!sessionId) return <EmptyPanel text="세션을 선택하세요." />
  return (
    <div className="p-4">
      <div className="mx-auto max-w-2xl space-y-3">
        <SectionHeading>체크포인트</SectionHeading>
        <p className="text-xs text-muted-foreground">턴 단위로 되돌릴 수 있습니다. 부작용은 되돌아가지 않습니다.</p>
        <p className="text-sm text-muted-foreground">체크포인트가 없습니다.</p>
      </div>
    </div>
  )
}

function EmptyPanel({ text }: { text: string }) {
  return (
    <div className="flex h-full items-center justify-center text-sm text-muted-foreground">{text}</div>
  )
}
