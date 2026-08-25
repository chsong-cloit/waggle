import { useCallback, useEffect, useRef, useState } from 'react'
import { desktop } from '@waggle/contracts/desktop'
import { api, ApiError } from '@/lib/api'
import { cn } from '@/lib/cn'
import { Icon, icons } from '@/components/icon'

/**
 * `code-session` — 코딩 세션(R-48~R-6F). 시안 Code1~Code9.
 *
 * 세 칸이다 — 왼쪽은 **어느 에픽의 어느 세션인지**, 가운데는 **대화**,
 * 오른쪽은 **AI가 무엇을 보고 있는지와 무엇을 할 수 있는지**.
 *
 * 오른쪽이 이 화면의 핵심이다. 컨텍스트·코드 인덱스·승인 범위가 보이지 않으면
 * AI의 답이 왜 그런지 알 수 없고, 무엇을 못 하는지도 알 수 없다.
 *
 * **읽는 일은 승인을 묻지 않는다** — 폴더 승인이 이미 그 권한을 줬다.
 * 대신 범위 밖 접근은 조용히 실패하지 않고 «차단된 접근»에 남는다(시안 Code8).
 */

interface Session {
  id: string
  kind: string
  epicId: string
  title: string
  autoApprove: boolean
  planMode: boolean
  resumeNote: string
  worktreeBranch: string | null
  worktreePath: string | null
  closedAt: string | null
  isClosed?: boolean
}

interface Turn { id: string; seq: number; input: string; runId: string | null; state: string; createdAt: string }
interface Grant { id: string; path: string; mode: 'read' | 'write'; tier: string; grantedAt: string; revokedAt: string | null }
interface Exclusion { id: string; pattern: string; sessionId: string | null; builtin?: boolean; alreadyThere?: boolean }
interface Denied { id: string; path: string; reason: string; createdAt: string }
interface Process {
  id: string; command: string; state: string; startedAt: string; stoppedAt: string | null
  pid?: number | null; exitCode?: number | null; uptimeMs?: number; output?: string | null
}
interface IndexStatus { state: string; symbolCount: number; fileCount: number; rootPath?: string }
interface Checkpoint {
  id: string
  turnId: string
  files: string[]
  restorable: boolean
  revertedAt: string | null
  createdAt: string
}
interface Progress { path: string; content: string; hasProgress: boolean }
interface Context {
  docs: Array<{ id: string; kind: string }>
  issues: Array<{ id: string }>
  comments: Array<{ id: string }>
  notes: Array<{ id: string }>
  conventions: Array<{ id: string }>
  codeIndex: { state: string; symbolCount: number; fileCount: number } | null
}
interface EpicRow { id: string; title: string }

interface RunArtifact { id: string; kind: string; payload: Record<string, unknown>; accepted: boolean; grounds: Array<{ id: string; kind: string; refId: string; quote: string }> }
interface RunDetail {
  id: string; kind: string; state: string; terminalReason: string | null
  steps: Array<{ id: string; seq: number; kind: string; label: string; state: string; detail: unknown }>
  artifacts: RunArtifact[]
}

/**
 * 서버가 파일에 닿는 유일한 창구. 데스크탑 앱이 사용자의 기계에서 연다.
 * 키는 서버의 `BROKER_API_KEY` 기본값과 같아야 한다 — 다르면 브로커가 401 을 낸다.
 */
const BROKER_KEY = 'waggle-local-broker'

/**
 * 고칠 수 있는 폴더가 승인돼 있으면 브로커를 켠다.
 *
 * 예전에는 아무도 이 다리를 놓지 않아, 폴더를 승인해도 서버는 파일에 닿을 수 없었다 —
 * 세션이 «도는 중»에서 멈추던 이유의 절반이다.
 * 웹으로 열었으면 데스크탑 브리지가 없으므로 **그 사실을 그대로 알린다.**
 */
function useBroker(workPath: string | undefined): { on: boolean; reason: string | null } {
  const [state, setState] = useState<{ on: boolean; reason: string | null }>({ on: false, reason: null })

  useEffect(() => {
    const bridge = desktop()
    if (!bridge) {
      setState({ on: false, reason: '브라우저에서는 로컬 폴더를 읽을 수 없습니다. 데스크탑 앱으로 여세요.' })
      return
    }
    if (!workPath) {
      setState({ on: false, reason: '편집 가능한 폴더가 승인되지 않았습니다.' })
      return
    }
    let alive = true
    void bridge.startBroker(workPath, BROKER_KEY)
      .then(() => { if (alive) setState({ on: true, reason: null }) })
      .catch((e: unknown) => {
        if (alive) setState({ on: false, reason: `로컬 브로커를 켜지 못했습니다 — ${String(e)}` })
      })
    return () => { alive = false }
  }, [workPath])

  return state
}

const INDEX_STATE_LABEL: Record<string, string> = {
  none: '아직 만들지 않음', building: '만드는 중', ready: '완료', degraded: '저하 — 문자열 검색만',
}

export function CodeSession() {
  const [sessions, setSessions] = useState<Session[]>([])
  const [epics, setEpics] = useState<EpicRow[]>([])
  const [openId, setOpenId] = useState<string | null>(null)
  const [pane, setPane] = useState<'chat' | 'access'>('chat')
  const [failed, setFailed] = useState<string | null>(null)
  const [offline, setOffline] = useState(false)
  const [creating, setCreating] = useState(false)

  const loadSessions = useCallback(async () => {
    try {
      const list = await api.get<Session[]>('/api/sessions')
      setSessions(list.filter((s) => s.kind === 'code'))
      setOffline(false); setFailed(null)
      setOpenId((cur) => cur ?? list.find((s) => s.kind === 'code' && !s.closedAt)?.id ?? null)
    } catch (e) {
      const err = e as ApiError
      setOffline(err.isOffline); setFailed(err.message)
    }
  }, [])

  useEffect(() => { void loadSessions() }, [loadSessions])
  useEffect(() => { void api.get<EpicRow[]>('/api/epics').then(setEpics).catch(() => undefined) }, [])

  const byEpic = epics
    .map((e) => ({ epic: e, items: sessions.filter((s) => s.epicId === e.id) }))
    .filter((g) => g.items.length > 0)
  const orphan = sessions.filter((s) => !epics.some((e) => e.id === s.epicId))

  return (
    <div className="flex min-h-0 min-w-0 flex-1">
      {/* ── 좌: 세션 목록 ── */}
      <nav aria-label="내 세션" className="flex w-56 flex-none flex-col border-r border-border bg-panel">
        <div className="flex flex-none items-center gap-2 border-b border-line px-3 py-2">
          <span className="text-label font-semibold uppercase tracking-[0.06em] text-ink-secondary">내 세션</span>
          <div className="flex-1" />
          <button
            onClick={() => setCreating(true)}
            disabled={offline}
            className="rounded-md border border-line px-2 py-0.5 text-label text-foreground hover:bg-inset disabled:opacity-60"
          >
            새 세션
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
          {sessions.length === 0 && (
            <p className="m-0 px-1 py-2 text-body-sm text-ink-secondary">
              세션이 없습니다. 세션은 에픽 단위로 생성됩니다.
            </p>
          )}
          {byEpic.map((g) => (
            <div key={g.epic.id} className="mb-2">
              <p className="m-0 px-1 pb-1 pt-2 text-label tracking-[0.06em] text-ink-secondary">
                {g.epic.title} <span className="font-mono">{g.items.length}</span>
              </p>
              {g.items.map((s) => (
                <SessionLink key={s.id} s={s} on={openId === s.id} onClick={() => { setOpenId(s.id); setPane('chat') }} />
              ))}
            </div>
          ))}
          {orphan.length > 0 && (
            <div className="mb-2">
              <p className="m-0 px-1 pb-1 pt-2 text-label tracking-[0.06em] text-ink-secondary">에픽 없음</p>
              {orphan.map((s) => (
                <SessionLink key={s.id} s={s} on={openId === s.id} onClick={() => { setOpenId(s.id); setPane('chat') }} />
              ))}
            </div>
          )}
        </div>
      </nav>

      {/* ── 중·우 ── */}
      {!openId
        ? (
          <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2">
            <p className="m-0 text-body text-foreground">
              {failed && !offline ? failed : '세션을 선택하거나 새로 만드세요.'}
            </p>
            <p className="m-0 text-body-sm text-ink-secondary">
              세션은 <strong className="font-semibold text-foreground">에픽 단위</strong>로 생성됩니다 — 해당 에픽의 문서·이슈·코멘트가 컨텍스트가 됩니다.
            </p>
          </div>
        )
        : (
          <SessionView
            key={openId}
            sessionId={openId}
            pane={pane}
            onPane={setPane}
            offline={offline}
            onChanged={() => void loadSessions()}
          />
        )}

      {creating && (
        <NewSession
          epics={epics}
          onCancel={() => setCreating(false)}
          onCreated={(id) => { setCreating(false); setOpenId(id); void loadSessions() }}
        />
      )}
    </div>
  )
}

function SessionLink({ s, on, onClick }: { s: Session; on: boolean; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      aria-current={on ? 'page' : undefined}
      className={cn(
        'flex w-full items-center gap-1.5 rounded-md px-2 py-1 text-left text-body-sm',
        on ? 'bg-inset font-semibold text-foreground' : 'text-ink-secondary hover:bg-inset hover:text-foreground',
      )}
    >
      <span className="truncate">{s.title || '제목 없는 세션'}</span>
      {s.closedAt && <span className="ml-auto flex-none text-label text-ink-secondary">닫힘</span>}
    </button>
  )
}

function NewSession({ epics, onCancel, onCreated }: { epics: EpicRow[]; onCancel: () => void; onCreated: (id: string) => void }) {
  const [epicId, setEpicId] = useState(epics[0]?.id ?? '')
  const [title, setTitle] = useState('')
  const [err, setErr] = useState<string | null>(null)

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-scrim p-4" role="dialog" aria-modal="true" aria-label="새 세션">
      <div className="w-full max-w-sm rounded-xl border border-line bg-panel p-4">
        <h2 className="m-0 text-body font-semibold text-foreground">새 코딩 세션</h2>
        {epics.length === 0
          ? (
            <>
              <p className="m-0 mt-2 text-body-sm text-foreground">먼저 에픽이 있어야 합니다.</p>
              <p className="m-0 mt-1 text-body-sm text-ink-secondary">
                세션의 컨텍스트 범위는 에픽 단위입니다 — 에픽이 없으면 참조 범위를 정할 수 없습니다.
              </p>
              <div className="mt-3 flex justify-end gap-2">
                <button onClick={onCancel} className="rounded-md border border-line px-3 py-1.5 text-label text-foreground hover:bg-inset">닫기</button>
                <a href="#/epics" className="rounded-md bg-accent px-3 py-1.5 text-label font-medium text-accent-fg no-underline hover:bg-accent-hover">에픽으로</a>
              </div>
            </>
          )
          : (
            <>
              {err && <p className="m-0 mt-1 text-body-sm text-danger">{err}</p>}
              <label className="mt-3 block text-label text-ink-secondary">에픽</label>
              <select value={epicId} onChange={(e) => setEpicId(e.target.value)} className="mt-1 w-full rounded-md border border-line bg-canvas px-2 py-1.5 text-body-sm text-foreground">
                {epics.map((e) => <option key={e.id} value={e.id}>{e.title}</option>)}
              </select>
              <label className="mt-2 block text-label text-ink-secondary">제목</label>
              <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="착지 분기 구현" className="mt-1 w-full rounded-md border border-line bg-canvas px-2.5 py-1.5 text-body-sm text-foreground" />
              <div className="mt-3 flex justify-end gap-2">
                <button onClick={onCancel} className="rounded-md border border-line px-3 py-1.5 text-label text-foreground hover:bg-inset">취소</button>
                <button
                  onClick={async () => {
                    try {
                      const s = await api.post<{ id: string }>('/api/sessions', { epicId, title: title.trim(), kind: 'code' })
                      onCreated(s.id)
                    } catch (e) { setErr((e as ApiError).message) }
                  }}
                  className="rounded-md bg-accent px-3 py-1.5 text-label font-medium text-accent-fg hover:bg-accent-hover"
                >
                  열기
                </button>
              </div>
            </>
          )}
      </div>
    </div>
  )
}

// ────────────────────────── 세션 한 장 ──────────────────────────

function SessionView({
  sessionId, pane, onPane, offline, onChanged,
}: {
  sessionId: string
  pane: 'chat' | 'access'
  onPane: (p: 'chat' | 'access') => void
  offline: boolean
  onChanged: () => void
}) {
  const [session, setSession] = useState<Session | null>(null)
  const [turns, setTurns] = useState<Turn[]>([])
  const [context, setContext] = useState<Context | null>(null)
  const [index, setIndex] = useState<IndexStatus | null>(null)
  const [checkpoints, setCheckpoints] = useState<Checkpoint[]>([])
  const [grants, setGrants] = useState<Grant[]>([])
  const [processes, setProcesses] = useState<Process[]>([])
  const [progress, setProgress] = useState<Progress | null>(null)
  const [resumeDismissed, setResumeDismissed] = useState(false)
  const [input, setInput] = useState('')
  const [note, setNote] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    const [s, t, c, i, cp, g, p, pr] = await Promise.allSettled([
      api.get<Session>(`/api/sessions/${sessionId}`),
      api.get<Turn[]>(`/api/sessions/${sessionId}/turns`),
      api.get<Context>(`/api/sessions/${sessionId}/context`),
      api.get<IndexStatus>(`/api/sessions/${sessionId}/index`),
      api.get<Checkpoint[]>(`/api/sessions/${sessionId}/checkpoints`),
      api.get<Grant[]>(`/api/sessions/${sessionId}/grants`),
      api.get<Process[]>(`/api/sessions/${sessionId}/processes`),
      api.get<Progress>(`/api/sessions/${sessionId}/progress`),
    ])
    if (s.status === 'fulfilled') setSession(s.value)
    if (t.status === 'fulfilled') setTurns(t.value)
    if (c.status === 'fulfilled') setContext(c.value)
    if (i.status === 'fulfilled') setIndex(i.value)
    if (cp.status === 'fulfilled') setCheckpoints(cp.value)
    if (g.status === 'fulfilled') setGrants(g.value)
    if (p.status === 'fulfilled') setProcesses(p.value)
    if (pr.status === 'fulfilled') setProgress(pr.value)
  }, [sessionId])

  useEffect(() => { void load() }, [load])

  /** 지금 도는 턴이 있는가 — 있으면 보내는 말은 «새 턴»이 아니라 «끼어들기»다. */
  const running = turns.some((t) => t.state === 'running')

  /**
   * 도는 동안만 화면을 따라가게 한다.
   *
   * 폴링이 아예 없어서, 보내고 나면 화면이 멈춰 있었다. 단계가 늘어나는 것도
   * 답이 나온 것도 보이지 않으니 사람은 **무엇에 끼어들지 알 수가 없었다.**
   * 끝나면 멈춘다 — 가만한 세션을 계속 두드릴 이유가 없다.
   *
   * 훅은 아래 «불러오는 중» 조기 반환 **앞**에 있어야 한다 — 렌더마다 훅 순서가
   * 같아야 하는데, 반환 뒤에 두면 세션이 오기 전후로 개수가 달라진다.
   */
  useEffect(() => {
    if (!running) return
    // 실행 상태는 각 턴 블록이 따라간다. 여기서는 «새 턴이 생겼는지»만 보면 되므로
    // 간격을 넓게 잡는다 — 한 번에 여덟 곳을 부르는 호출이다.
    const t = setInterval(() => void load(), 4000)
    return () => clearInterval(t)
  }, [running, load])

  const workPath = grants.find((g) => g.tier === 'work')?.path
  const broker = useBroker(workPath)

  if (!session) return <div className="flex min-h-0 flex-1 items-center justify-center text-body-sm text-ink-secondary">불러오는 중입니다.</div>

  const closed = !!session.closedAt

  const send = async () => {
    if (!input.trim()) return
    setBusy(true); setNote(null)
    try {
      // 도는 중이면 새 턴이 아니라 **끼어들기**로 간다. 서버가 알려 주므로
      // 화면은 그 사실을 그대로 옮긴다 — 「보냈다」와 「끼어들었다」는 다르다.
      const r = await api.post<{ steered?: boolean; note?: string }>(
        `/api/sessions/${sessionId}/turns`, { input: input.trim() },
      )
      setInput('')
      if (r.steered) setNote(r.note ?? '진행 중인 작업은 유지되고, 다음 판단부터 반영됩니다.')
      await load()
    } catch (e) {
      setNote((e as ApiError).message)
    } finally {
      setBusy(false)
    }
  }

  const patchSession = async (body: Partial<Session>) => {
    try {
      await api.patch(`/api/sessions/${sessionId}`, body)
      await load(); onChanged()
    } catch (e) {
      setNote((e as ApiError).message)
    }
  }

  return (
    <div className="flex min-h-0 min-w-0 flex-1">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header className="flex h-12 flex-none items-center gap-2 border-b border-border bg-panel px-4">
          <h1 className="m-0 text-heading text-foreground">{session.title || '코딩 세션'}</h1>
          {closed && <span className="rounded-sm bg-inset px-1.5 py-0.5 text-label text-ink-secondary">닫힘</span>}
          {session.worktreeBranch && (
            <>
              {/* 격리 트리에서 일하는 중 — 사람의 작업 트리는 그대로다 */}
              <span className="inline-flex items-center gap-1 rounded-full border border-warning bg-warning-surface px-2 py-0.5 text-label font-semibold text-warning">
                <Icon paths={icons.decompose} size={11} className="flex-none" />
                {session.worktreeBranch}
              </span>
              {(['apply', 'discard', 'keep'] as const).map((a) => (
                <button
                  key={a}
                  onClick={async () => {
                    try {
                      const r = await api.post<{ done: string[] }>(`/api/sessions/${sessionId}/worktree/exit`, { action: a })
                      setNote(r.done.join(' · '))
                      await load()
                    } catch (e) { setNote((e as ApiError).text) }
                  }}
                  className="rounded-md border border-line px-2 py-1 text-label text-foreground hover:bg-inset"
                >
                  {a === 'apply' ? '가져오기' : a === 'discard' ? '버리기' : '남겨두기'}
                </button>
              ))}
            </>
          )}
          <div className="flex-1" />
          <div className="flex gap-1" role="group" aria-label="보기">
            {([['chat', '대화'], ['access', '로컬 접근']] as const).map(([id, label]) => (
              <button
                key={id}
                onClick={() => onPane(id)}
                aria-pressed={pane === id}
                className={cn('rounded-md px-2.5 py-1 text-label', pane === id ? 'bg-inset font-semibold text-foreground' : 'text-ink-secondary hover:bg-inset')}
              >
                {label}
              </button>
            ))}
          </div>
          {!closed && (
            <button
              onClick={async () => {
                try { await api.post(`/api/sessions/${sessionId}/close`, {}); await load(); onChanged() }
                catch (e) { setNote((e as ApiError).message) }
              }}
              className="rounded-md border border-line px-2.5 py-1 text-label text-foreground hover:bg-inset"
            >
              세션 닫기
            </button>
          )}
        </header>

        {note && <p className="m-0 flex-none border-b border-line bg-danger-surface px-4 py-2 text-body-sm text-danger">{note}</p>}

        {pane === 'access'
          ? <AccessPane sessionId={sessionId} grants={grants} offline={offline} onChanged={() => void load()} />
          : (
            <>
              {/* 이어가기 — 지난 세션이 스스로 남긴 것이 있을 때만.
                  사람이 적은 메모가 아니라 «지난번에 어디까지 했는지»다. */}
              {progress?.hasProgress && turns.length === 0 && !resumeDismissed && (
                <div className="mx-4 mt-3 flex flex-none items-start gap-2.5 rounded-xl border border-accent-bar bg-accent-surface px-3 py-2.5">
                  <Icon paths={icons.info} size={15} className="mt-0.5 flex-none text-accent" />
                  <div className="min-w-0 flex-1">
                    <p className="m-0 text-body-sm text-foreground">이전 세션에 진행 중인 작업이 있습니다.</p>
                    <p className="m-0 mt-0.5 line-clamp-2 text-label text-ink-secondary">
                      {progress.content.split('\n').filter((l) => l.trim() && !l.startsWith('#')).slice(0, 2).join(' · ')}
                    </p>
                  </div>
                  <button
                    onClick={() => { setInput(`이전 진행 상황을 이어서 계속해 줘.\n\n${progress.content.slice(0, 2000)}`); setResumeDismissed(true) }}
                    className="flex-none rounded-md bg-accent px-3 py-1 text-label font-medium text-accent-fg hover:bg-accent-hover"
                  >
                    이어가기
                  </button>
                  <button
                    onClick={() => setResumeDismissed(true)}
                    className="flex-none rounded-md border border-line px-3 py-1 text-label text-foreground hover:bg-inset"
                  >
                    새로 시작
                  </button>
                </div>
              )}

              <div className="min-h-0 min-w-0 flex-1 overflow-auto px-4 py-4">
                {turns.length === 0
                  ? (
                    <p className="m-0 text-body-sm text-ink-secondary">
                      무엇을 할지 입력하세요. 읽기는 별도 승인이 필요 없습니다 — 폴더 승인에 포함됩니다.
                    </p>
                  )
                  : (
                    <ul className="m-0 flex list-none flex-col gap-4">
                      {[...turns].reverse().map((t) => <TurnBlock key={t.id} turn={t} sessionId={sessionId} onChanged={() => void load()} />)}
                    </ul>
                  )}
              </div>

              <div className="flex-none border-t border-border bg-panel px-4 py-3">
                {session.planMode && (
                  <p className="m-0 mb-2 flex items-center gap-2 rounded-md border border-dashed border-line-strong bg-inset px-2.5 py-1.5 text-body-sm text-foreground">
                    <Icon paths={icons.lock} size={13} className="flex-none text-ink-secondary" />
                    계획 모드 — 편집·실행 도구가 제공되지 않습니다. 요청이 거절되는 것이 아니라 호출 자체가 불가능합니다.
                  </p>
                )}
                <div className="flex gap-2">
                  <textarea
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    onKeyDown={(e) => {
                      // 엔터로 보낸다. 줄바꿈은 Shift+Enter — 한 줄 치고 버튼을 찾아가지 않게.
                      if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send() }
                    }}
                    rows={2}
                    disabled={closed || offline}
                    placeholder={closed ? '닫힌 세션입니다.' : running ? '진행 중인 작업에 지시를 추가합니다' : '무엇을 할지 입력하세요'}
                    aria-label="세션 입력"
                    className="flex-1 rounded-md border border-line bg-canvas px-3 py-2 text-body-sm text-foreground disabled:opacity-60"
                  />
                  <button
                    onClick={() => void send()}
                    disabled={closed || offline || busy || !input.trim()}
                    className="self-end rounded-md bg-accent px-3 py-2 text-label font-medium text-accent-fg hover:bg-accent-hover disabled:opacity-60"
                  >
                    {busy ? '전송 중' : running ? '지시 추가' : '보내기'}
                  </button>
                </div>
                <p className="m-0 mt-1 text-label text-ink-secondary">
                  엔터로 보냅니다 · 줄바꿈은 Shift+Enter
                  {running && ' · 실행 중에는 다음 도구 호출 시점에 전달됩니다'}
                </p>
              </div>
            </>
          )}
      </div>

      <RightRail
        session={session}
        broker={broker}
        context={context}
        index={index}
        checkpoints={checkpoints}
        grants={grants}
        processes={processes}
        offline={offline}
        onPatch={patchSession}
        onChanged={() => void load()}
      />
    </div>
  )
}

// ────────────────────────── 턴 한 개 ──────────────────────────

const TURN_STATE_LABEL: Record<string, string> = {
  running: '실행 중', done: '완료', failed: '실패', cancelled: '취소됨',
}

function TurnBlock({ turn, sessionId, onChanged }: { turn: Turn; sessionId: string; onChanged: () => void }) {
  const [run, setRun] = useState<RunDetail | null>(null)
  const [err, setErr] = useState<string | null>(null)

  /**
   * 이 턴의 실행 상태를 **끝날 때까지 따라간다.**
   *
   * 전에는 `[turn.runId]` 로 한 번만 가져왔다. 실행이 진행돼도 다시 가져오지
   * 않으니 단계가 늘어나는 것도, 답이 나온 것도 화면에 안 나타났다 —
   * **화면을 떠났다 돌아와야** 다시 마운트되면서 그제야 보였다.
   *
   * 위에서 세션 전체를 새로 받아도 소용없었다. `turn.runId` 는 그대로라
   * 이 효과가 다시 돌 이유가 없었기 때문이다. 실행을 좇는 일은 이 블록의 몫이다.
   */
  useEffect(() => {
    if (!turn.runId) return
    let alive = true
    let timer: ReturnType<typeof setTimeout> | undefined

    const tick = async () => {
      if (!alive) return
      try {
        const r = await api.get<RunDetail>(`/api/runs/${turn.runId}`)
        if (!alive) return
        setRun(r)
        if (r.state === 'done' || r.state === 'failed' || r.state === 'cancelled') {
          onChanged() // 끝났으면 오른쪽 레일(복원 지점·실행 중)도 새로 받는다
          return
        }
      } catch {
        if (alive) setRun(null)
      }
      timer = setTimeout(tick, 1500)
    }
    void tick()

    return () => { alive = false; if (timer) clearTimeout(timer) }
    // onChanged 는 렌더마다 새 함수라 의존성에 넣으면 매번 다시 돈다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [turn.runId])

  return (
    <li>
      <div className="flex items-start gap-2">
        <span className="mt-0.5 flex-none rounded-sm bg-inset px-1.5 py-0.5 text-label font-medium text-ink-secondary">나</span>
        <p className="m-0 whitespace-pre-wrap text-body-sm text-foreground">{turn.input}</p>
      </div>

      <div className="mt-2 flex items-start gap-2">
        <span className="mt-0.5 flex-none rounded-sm bg-ai-surface px-1.5 py-0.5 text-label font-medium text-ai">AI</span>
        <div className="min-w-0 flex-1">
          {err && <p className="m-0 text-body-sm text-danger">{err}</p>}

          {!run && (
            <p className="m-0 text-body-sm text-ink-secondary">
              {TURN_STATE_LABEL[turn.state] ?? turn.state}
              {turn.state === 'running' && ' — 결과 없음'}
            </p>
          )}

          {run && (
            <>
              <div className="flex items-center gap-2">
                <span className="text-body-sm text-ink-secondary">{RUN_STATE_LABEL[run.state] ?? run.state}</span>
                {run.terminalReason && <span className="text-body-sm text-warning">{run.terminalReason}</span>}
                {run.state === 'running' && (
                  <button
                    onClick={async () => {
                      try { await api.post(`/api/turns/${turn.id}/probes/stop`, {}); onChanged() }
                      catch (e) { setErr((e as ApiError).message) }
                    }}
                    className="rounded-md border border-line px-2 py-0.5 text-label text-foreground hover:bg-inset"
                  >
                    중지
                  </button>
                )}
              </div>

              {/* 탐색 갈래 — 무엇을 알아보고 있는지 숨기지 않는다(시안 Code3) */}
              {run.steps.length > 0 && (
                <ol className="m-0 mt-2 list-none rounded-lg border border-line">
                  {run.steps.map((s) => (
                    <li key={s.id} className="flex items-start gap-2 border-b border-line px-2.5 py-1.5 last:border-b-0 text-body-sm">
                      <span className="w-4 flex-none font-mono text-mono-sm text-ink-secondary">{s.seq}</span>
                      <span className="flex-1 text-foreground">{s.label}</span>
                      <span className="flex-none text-label text-ink-secondary">{STEP_STATE_LABEL[s.state] ?? s.state}</span>
                    </li>
                  ))}
                </ol>
              )}

              {run.artifacts.map((a) => (
                <ArtifactBlock key={a.id} turnId={turn.id} sessionId={sessionId} artifact={a} onChanged={onChanged} onError={setErr} />
              ))}
            </>
          )}
        </div>
      </div>
    </li>
  )
}

const RUN_STATE_LABEL: Record<string, string> = {
  queued: '대기 중', running: '실행 중', awaiting: '확인 대기', done: '완료', failed: '실패', cancelled: '취소됨',
}
const STEP_STATE_LABEL: Record<string, string> = {
  queued: '대기', running: '진행 중', done: '완료', failed: '실패', skipped: '건너뜀',
}

/**
 * 산출물 한 개. **종류마다 물어야 할 것이 다르다** —
 * 계획은 사람이 누르고(자동 승인 면역), 편집은 줄 단위로 뺄 수 있고,
 * 되돌릴 수 없는 명령은 자동 승인이 켜져 있어도 사람이 누른다(시안 Code4~6).
 */
function ArtifactBlock({
  turnId, sessionId, artifact, onChanged, onError,
}: { turnId: string; sessionId?: string; artifact: RunArtifact; onChanged: () => void; onError: (m: string) => void }) {
  const p = artifact.payload as Record<string, any>

  const call = async (path: string, body?: unknown) => {
    try { await api.post(path, body ?? {}); onChanged() }
    catch (e) { onError((e as ApiError).message) }
  }

  // **모델이 최종적으로 한 말.** 이게 화면에서 제일 중요한데, 전에는 렌더러가 없어
  // 맨 아래 «알 수 없는 종류» 로 떨어져 `{"text": "..."}` 라는 JSON 덩어리로 보였다.
  if (artifact.kind === 'answer') {
    const text = String(p.text ?? '').trim()
    if (!text) return null
    return (
      <section className="mt-2 rounded-lg border border-dashed border-ai-line bg-ai-surface p-3">
        <div className="flex items-center gap-2">
          <span className="text-label uppercase tracking-[0.06em] text-ink-secondary">답</span>
          {artifact.grounds.length > 0 && (
            <span className="text-label text-ink-secondary">근거 {artifact.grounds.length}건</span>
          )}
        </div>
        <p className="m-0 mt-1.5 whitespace-pre-wrap text-body-sm leading-relaxed text-foreground">{text}</p>
      </section>
    )
  }

  if (artifact.kind === 'plan') {
    const steps: Array<{ text: string; files?: string[] }> = p.steps ?? []
    return (
      <section className="mt-2 rounded-lg border border-dashed border-ai-line bg-ai-surface p-3">
        <div className="flex items-center gap-2">
          <span className="text-body-sm font-semibold text-foreground">계획</span>
          {artifact.grounds.length > 0 && (
            <span className="text-label text-ink-secondary">근거 {artifact.grounds.length}건</span>
          )}
        </div>
        <ol className="m-0 mt-2 list-decimal pl-5 text-body-sm text-foreground">
          {steps.map((s, i) => (
            <li key={i} className="py-0.5">
              {s.text}
              {s.files?.length ? <span className="ml-1.5 font-mono text-mono-sm text-ink-secondary">{s.files.join(' · ')}</span> : null}
            </li>
          ))}
        </ol>
        {p.verify && (
          <p className="m-0 mt-2 text-body-sm text-ink-secondary">
            검증 계획 — <span className="font-mono text-mono-sm">{Array.isArray(p.verify) ? p.verify.join(' · ') : String(p.verify)}</span>
          </p>
        )}
        {!artifact.accepted && (
          <>
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                onClick={async () => {
                  await call(`/api/turns/${turnId}/plan/approve`, { steps })
                  // 계획을 승인했으면 계획 모드는 끝난다 — 사람이 토글을 또 찾아가지 않게
                  if (sessionId) await api.patch(`/api/sessions/${sessionId}`, { planMode: false }).catch(() => undefined)
                  onChanged()
                }}
                className="rounded-md bg-accent px-3 py-1 text-label font-medium text-accent-fg hover:bg-accent-hover"
              >
                이대로 진행
              </button>
              <button onClick={() => void call(`/api/turns/${turnId}/plan/approve`, { steps: steps.slice(0, -1) })} className="rounded-md border border-line px-3 py-1 text-label text-foreground hover:bg-inset">
                마지막 단계 제외
              </button>
              <button onClick={() => void call(`/api/turns/${turnId}/probes/stop`)} className="rounded-md border border-line px-3 py-1 text-label text-foreground hover:bg-inset">
                다시 계획
              </button>
            </div>
            <p className="m-0 mt-1.5 text-label text-ink-secondary">
              자동 승인이 켜져 있어도 <strong className="font-semibold text-foreground">계획 승인은 직접 하셔야 합니다</strong>.
            </p>
          </>
        )}
      </section>
    )
  }

  if (artifact.kind === 'edit') {
    const lines: Array<{ kind: 'add' | 'del' | 'same'; text: string; no?: number }> = p.lines ?? []
    return (
      <section className="mt-2 rounded-lg border border-line bg-panel p-3">
        <div className="flex items-center gap-2">
          <span className="font-mono text-mono-sm text-ink-secondary">{p.path ?? '파일'}</span>
          <div className="flex-1" />
          {p.impact && (
            <span className="text-label text-ink-secondary">
              {p.impact.references ?? 0}곳에서 사용 · 테스트 {p.impact.tests ?? 0}개
            </span>
          )}
        </div>
        {p.safetyBlock && (
          <p className="m-0 mt-1.5 flex items-start gap-1.5 text-body-sm text-danger">
            <Icon paths={icons.lock} size={13} className="mt-0.5 flex-none" />
            {String(p.safetyBlock)}
          </p>
        )}
        <pre className="m-0 mt-2 overflow-x-auto rounded-md border border-line bg-code-surface p-2 font-mono text-mono-sm">
          {lines.map((l, i) => (
            <div
              key={i}
              className={cn(
                'flex gap-2 border-l-2 pl-2',
                l.kind === 'add' ? 'border-l-diff-add-line bg-diff-add-surface text-diff-add-line'
                : l.kind === 'del' ? 'border-l-diff-del-line bg-diff-del-surface text-diff-del-line'
                : 'border-l-transparent text-ink-secondary',
              )}
            >
              <span aria-hidden="true">{l.kind === 'add' ? '+' : l.kind === 'del' ? '−' : ' '}</span>
              <span className="whitespace-pre-wrap">{l.text || ' '}</span>
            </div>
          ))}
        </pre>
        {!artifact.accepted && (
          <div className="mt-3 flex flex-wrap gap-2">
            <button onClick={() => void call(`/api/turns/${turnId}/edits/${artifact.id}/apply`, { excludeLines: [] })} className="rounded-md bg-accent px-3 py-1 text-label font-medium text-accent-fg hover:bg-accent-hover">
              반영
            </button>
            <button
              onClick={() => {
                const nos = lines.filter((l) => l.kind === 'add' && l.no !== undefined).map((l) => l.no as number)
                void call(`/api/turns/${turnId}/edits/${artifact.id}/apply`, { excludeLines: nos.slice(-1) })
              }}
              className="rounded-md border border-line px-3 py-1 text-label text-foreground hover:bg-inset"
            >
              마지막 줄 제외하고 반영
            </button>
          </div>
        )}
      </section>
    )
  }

  if (artifact.kind === 'command') {
    const irreversible = p.irreversible === true
    return (
      <section className={cn('mt-2 rounded-lg border p-3', irreversible ? 'border-danger bg-danger-surface' : 'border-line bg-panel')}>
        <div className="flex items-center gap-2">
          <span className={cn('text-body-sm font-semibold', irreversible ? 'text-danger' : 'text-foreground')}>
            {irreversible ? '되돌릴 수 없는 명령' : '명령 실행 요청'}
          </span>
        </div>
        <pre className="m-0 mt-2 overflow-x-auto rounded-md border border-line bg-code-surface px-2 py-1.5 font-mono text-mono-sm text-foreground">
          {String(p.command ?? '')}
        </pre>
        <p className="m-0 mt-1.5 text-label text-ink-secondary">
          돌아간 곳 — <span className="font-mono">{String(p.cwd ?? '—')}</span>
          {p.effect ? ` · 예상 영향 — ${String(p.effect)}` : ''}
        </p>
        {p.safetyBlock
          ? (
            <p className="m-0 mt-1 flex items-start gap-1.5 text-body-sm text-danger">
              <Icon paths={icons.lock} size={13} className="mt-0.5 flex-none" />
              {String(p.safetyBlock)}
            </p>
          )
          : irreversible && (
            <p className="m-0 mt-1 text-body-sm text-danger">
              자동 승인과 무관하게 직접 승인해야 합니다. 분류되지 않은 명령은 비가역으로 간주합니다.
            </p>
          )}
        {!artifact.accepted && (
          <div className="mt-3 flex gap-2">
            <button onClick={() => void call(`/api/turns/${turnId}/commands/${artifact.id}/approve`)} className="rounded-md bg-accent px-3 py-1 text-label font-medium text-accent-fg hover:bg-accent-hover">
              실행
            </button>
            <button onClick={() => void call(`/api/turns/${turnId}/verify/stop`)} className="rounded-md border border-line px-3 py-1 text-label text-foreground hover:bg-inset">
              건너뛰기
            </button>
          </div>
        )}
      </section>
    )
  }

  // 끝나지 않는 것을 띄우는 제안 — 언제나 사람이 누른다
  if (artifact.kind === 'process') {
    return (
      <section className="mt-2 rounded-lg border border-line bg-panel p-3">
        <div className="flex items-center gap-2">
          <span className="text-body-sm font-semibold text-foreground">프로세스 시작 제안</span>
          {artifact.accepted && <span className="text-label text-ink-secondary">시작됨</span>}
        </div>
        {p.why && <p className="m-0 mt-1 text-body-sm text-foreground">{p.why}</p>}
        <pre className="m-0 mt-1.5 overflow-x-auto rounded-md bg-inset px-2 py-1.5 font-mono text-mono-sm text-foreground">{p.command}</pre>
        <p className="m-0 mt-1 text-label text-ink-secondary">
          장기 실행 명령입니다. 실행 후 «실행 중»에서 중지할 수 있습니다.
        </p>
        {!artifact.accepted && (
          <button
            onClick={() => void call(`/api/turns/${turnId}/processes/${artifact.id}/start`)}
            className="mt-2 rounded-md bg-accent px-3 py-1 text-label font-medium text-accent-fg hover:bg-accent-hover"
          >
            시작
          </button>
        )}
      </section>
    )
  }

  if (artifact.kind === 'todos') {
    const todos: Array<{ text: string; state: string }> = p.todos ?? []
    const done = todos.filter((t) => t.state === 'done').length
    return (
      <section className="mt-2 rounded-lg border border-line bg-panel p-3">
        <div className="flex items-center gap-2">
          <span className="text-body-sm font-semibold text-foreground">할 일</span>
          <span className="font-mono text-mono-sm text-ink-secondary">{done} / {todos.length}</span>
        </div>
        <ul className="m-0 mt-2 list-none">
          {todos.map((t, i) => (
            <li key={i} className="flex items-center gap-2 py-0.5 text-body-sm">
              {/* 상태를 형태로도 가른다 — 색만으로는 흑백에서 사라진다 */}
              <span
                className={cn(
                  'flex size-4 flex-none items-center justify-center rounded-sm',
                  t.state === 'done' ? 'bg-success-surface text-success'
                  : t.state === 'doing' ? 'bg-inset text-foreground'
                  : 'border border-line text-ink-secondary',
                )}
                aria-hidden="true"
              >
                {t.state === 'done' ? <Icon paths={icons.check} size={10} /> : t.state === 'doing' ? '·' : ''}
              </span>
              <span className={cn('flex-1', t.state === 'done' && 'text-ink-secondary line-through')}>{t.text}</span>
            </li>
          ))}
        </ul>
      </section>
    )
  }

  if (artifact.kind === 'verify') {
    const checks: Array<{ command: string; ok: boolean; note?: string; output?: string }> = p.checks ?? []
    return (
      <section className="mt-2 rounded-lg border border-line bg-panel p-3">
        <div className="flex items-center gap-2">
          <span className="text-body-sm font-semibold text-foreground">검증</span>
          {p.attempt != null && <span className="font-mono text-mono-sm text-ink-secondary">{p.attempt}회차</span>}
          <div className="flex-1" />
          <button onClick={() => void call(`/api/turns/${turnId}/verify/stop`)} className="rounded-md border border-line px-2 py-0.5 text-label text-foreground hover:bg-inset">
            여기서 멈춰
          </button>
        </div>
        <ul className="m-0 mt-2 list-none">
          {checks.map((c, i) => (
            <li key={i} className="border-b border-line py-1.5 last:border-b-0">
              <div className="flex items-center gap-2 text-body-sm">
                <span
                  className={cn('flex size-4 flex-none items-center justify-center rounded-full', c.ok ? 'bg-success-surface text-success' : 'bg-danger-surface text-danger')}
                  aria-hidden="true"
                >
                  <Icon paths={c.ok ? icons.check : icons.close} size={10} />
                </span>
                <span className="font-mono text-mono-sm text-foreground">{c.command}</span>
                <span className="text-ink-secondary">{c.note ?? (c.ok ? '통과' : '실패')}</span>
              </div>
              {/* 실패 출력은 **원문 그대로** — 요약하면 고칠 단서가 사라진다 */}
              {!c.ok && c.output && (
                <pre className="m-0 mt-1 overflow-x-auto rounded-md border border-line bg-code-surface p-2 font-mono text-mono-sm text-foreground">
                  {c.output}
                </pre>
              )}
            </li>
          ))}
        </ul>
        {p.retryNote && <p className="m-0 mt-2 text-body-sm text-warning">{String(p.retryNote)}</p>}
      </section>
    )
  }

  // 알 수 없는 종류 — 지어내지 않고 있는 그대로 보여 준다
  return (
    <section className="mt-2 rounded-lg border border-line bg-panel p-3">
      <span className="text-label uppercase tracking-[0.06em] text-ink-secondary">{artifact.kind}</span>
      <pre className="m-0 mt-1 overflow-x-auto font-mono text-mono-sm text-foreground">
        {JSON.stringify(artifact.payload, null, 2)}
      </pre>
    </section>
  )
}

// ────────────────────────── 오른쪽 레일 ──────────────────────────

function RightRail({
  session, broker, context, index, checkpoints, grants, processes, offline, onPatch, onChanged,
}: {
  session: Session
  broker: { on: boolean; reason: string | null }
  context: Context | null
  index: IndexStatus | null
  checkpoints: Checkpoint[]
  grants: Grant[]
  processes: Process[]
  offline: boolean
  onPatch: (b: Partial<Session>) => Promise<void>
  onChanged: () => void
}) {
  const [note, setNote] = useState(session.resumeNote)
  const savedNote = useRef(session.resumeNote)
  const [revertNote, setRevertNote] = useState<string | null>(null)
  const [indexing, setIndexing] = useState(false)
  const [indexNote, setIndexNote] = useState<string | null>(null)
  useEffect(() => { setNote(session.resumeNote); savedNote.current = session.resumeNote }, [session.resumeNote])

  const work = grants.find((g) => g.tier === 'work')
  const refs = grants.filter((g) => g.tier !== 'work')

  return (
    <aside className="flex w-72 flex-none flex-col overflow-y-auto border-l border-border bg-panel px-4 py-4">
      <section>
        <p className="m-0 text-label uppercase tracking-[0.06em] text-ink-secondary">컨텍스트</p>
        {context
          ? (
            <>
              <ul className="m-0 mt-1 list-none text-body-sm text-foreground">
                <li>문서 {context.docs.length}</li>
                <li>이슈 {context.issues.length}</li>
                <li>코멘트 {context.comments.length}</li>
                <li>개인 문서 {context.notes.length}</li>
                <li>컨벤션 {context.conventions.length}</li>
              </ul>
              <p className="m-0 mt-1 text-label text-ink-secondary">
                에픽 단위 · 승인본만 흐릅니다.
              </p>
            </>
          )
          : <p className="m-0 mt-1 text-body-sm text-ink-secondary">아직 없습니다.</p>}
      </section>

      <section className="mt-3 border-t border-line pt-3">
        <p className="m-0 text-label uppercase tracking-[0.06em] text-ink-secondary">코드 인덱스</p>
        <p className="m-0 mt-1 text-body-sm text-foreground">
          {INDEX_STATE_LABEL[index?.state ?? 'none'] ?? index?.state}
          {index && index.symbolCount > 0 && (
            <span className="ml-1.5 font-mono text-mono-sm text-ink-secondary">
              파일 {index.fileCount.toLocaleString('ko-KR')} · 심볼 {index.symbolCount.toLocaleString('ko-KR')}
            </span>
          )}
        </p>
        {index?.state !== 'ready' && (
          <p className="m-0 mt-1 text-label text-ink-secondary">
            색인이 없어도 <strong className="font-semibold text-foreground">문자열 검색은 동작</strong>합니다.
            심볼·참조 질의와 저장소 뼈대는 색인 후 열립니다.
          </p>
        )}
        <button
          onClick={async () => {
            setIndexing(true)
            setIndexNote(null)
            try {
              // **실패를 삼키지 않는다.** 전에는 `.catch(() => undefined)` 로 조용히
              // 넘겨서, 색인이 안 되는 이유를 사람이 영영 알 수 없었다.
              const r = await api.post<{ state: string; symbolCount: number; fileCount: number; error?: string; truncated?: boolean }>(
                `/api/sessions/${session.id}/index/rebuild`, {},
              )
              setIndexNote(
                r.state === 'ready'
                  ? `파일 ${r.fileCount}개에서 심볼 ${r.symbolCount}개를 찾았습니다.${r.truncated ? ' (파일 수가 많아 일부만 색인)' : ''}`
                  : `색인 실패 — ${r.error ?? '원인 미상'}`,
              )
            } catch (e) {
              setIndexNote((e as ApiError).text ?? '색인에 실패했습니다.')
            } finally {
              setIndexing(false)
              onChanged()
            }
          }}
          disabled={offline || indexing}
          className="mt-1.5 rounded-md border border-line px-2 py-0.5 text-label text-foreground hover:bg-inset disabled:opacity-60"
        >
          {indexing ? '색인 중…' : '다시 색인'}
        </button>
        {indexNote && <p className="m-0 mt-1 text-label text-foreground">{indexNote}</p>}
      </section>

      <section className="mt-3 border-t border-line pt-3">
        <p className="m-0 text-label uppercase tracking-[0.06em] text-ink-secondary">로컬 접근</p>
        {work ? (
          <p className="m-0 mt-1 font-mono text-mono-sm text-foreground">{work.path}</p>
        ) : refs.length > 0 ? (
          // **무엇이 문제인지 말한다.** 「없습니다」만 있으면 읽기로 승인해 둔 사람은
          // 「승인했는데?」 하고 막힌다 — 실제로 그렇게 막혔다.
          <p className="m-0 mt-1 text-body-sm text-warning">
            읽기 전용으로 승인되어 있습니다. «로컬 접근» 탭에서 편집을 허용하세요.
          </p>
        ) : (
          <p className="m-0 mt-1 text-body-sm text-ink-secondary">승인된 폴더가 없습니다.</p>
        )}
        {refs.length > 0 && (
          <p className="m-0 mt-0.5 text-label text-ink-secondary">읽기 전용 {refs.length}개</p>
        )}
        <p className={cn('m-0 mt-1 text-label', broker.on ? 'text-ink-secondary' : 'text-warning')}>
          {broker.on ? '로컬 브로커 켜짐 — 파일을 읽을 수 있습니다.' : broker.reason ?? '로컬 브로커 꺼짐'}
        </p>
      </section>

      <section className="mt-3 border-t border-line pt-3">
        <p className="m-0 text-label uppercase tracking-[0.06em] text-ink-secondary">승인</p>
        <label className="mt-1 flex items-center gap-2 text-body-sm text-foreground">
          <input
            type="checkbox"
            checked={session.autoApprove}
            disabled={offline}
            onChange={(e) => void onPatch({ autoApprove: e.target.checked })}
          />
          자동 승인 — 파일 쓰기
        </label>
        <label className="mt-1 flex items-center gap-2 text-body-sm text-foreground">
          <input
            type="checkbox"
            checked={session.planMode}
            disabled={offline}
            onChange={(e) => void onPatch({ planMode: e.target.checked })}
          />
          계획 모드 — 쓰기 도구 제외
        </label>
        <p className="m-0 mt-1 text-label text-ink-secondary">
          이 세션에만 적용됩니다. 계획 승인과 비가역 명령은 자동 승인과 무관하게 직접 승인해야 합니다.
        </p>
      </section>

      <section className="mt-3 border-t border-line pt-3">
        <p className="m-0 text-label uppercase tracking-[0.06em] text-ink-secondary">실행 중</p>
        {processes.filter((x) => x.state === 'running').length === 0 ? (
          <p className="m-0 mt-1 text-body-sm text-ink-secondary">없습니다.</p>
        ) : (
          <ul className="m-0 mt-1.5 list-none space-y-2 p-0">
            {processes.filter((x) => x.state === 'running').map((x) => (
              <li key={x.id}>
                <div className="flex items-start justify-between gap-2">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-mono text-mono-sm text-foreground">{x.command}</span>
                    <span className="block text-label text-ink-secondary">
                      {x.pid ? `pid ${x.pid}` : '실행되지 않음'}
                      {typeof x.uptimeMs === 'number' ? ` · ${Math.round(x.uptimeMs / 1000)}초째` : ''}
                    </span>
                  </span>
                  <button
                    onClick={async () => {
                      await api.post(`/api/sessions/${session.id}/processes/${x.id}/stop`, {}).catch(() => undefined)
                      onChanged()
                    }}
                    disabled={offline}
                    className="shrink-0 rounded-md border border-line px-2 py-0.5 text-label text-foreground hover:bg-inset disabled:opacity-50"
                  >
                    중지
                  </button>
                </div>
                {x.output && (
                  <pre className="m-0 mt-1 max-h-24 overflow-auto rounded-md bg-inset px-2 py-1 font-mono text-mono-sm text-ink-secondary">
                    {x.output.split('\n').slice(-6).join('\n')}
                  </pre>
                )}
              </li>
            ))}
          </ul>
        )}
        <p className="m-0 mt-1 text-label text-ink-secondary">장기 실행 명령은 턴을 점유하지 않습니다.</p>
      </section>

      <section className="mt-3 border-t border-line pt-3">
        <p className="m-0 text-label uppercase tracking-[0.06em] text-ink-secondary">복원 지점</p>
        {checkpoints.length === 0 ? (
          <p className="m-0 mt-1 text-label text-ink-secondary">
            변경을 반영하면 직전 상태가 자동으로 저장됩니다.
          </p>
        ) : (
          <ul className="m-0 mt-1.5 list-none space-y-1.5 p-0">
            {checkpoints.slice(0, 6).map((cp) => (
              <li key={cp.id} className="flex items-start justify-between gap-2">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-body-sm text-foreground">{cp.files.join(', ') || '파일 없음'}</span>
                  <span className="block text-label text-ink-secondary">
                    {new Date(cp.createdAt).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                    {cp.revertedAt ? ' · 되돌림' : ''}
                  </span>
                </span>
                <button
                  onClick={async () => {
                    const r = await api
                      .post<{ restored: string[]; failed: Array<{ path: string; error: string }> }>(
                        `/api/sessions/${session.id}/checkpoints/${cp.id}/revert`, {},
                      )
                      .catch((e) => { setRevertNote(e?.text ?? '복원하지 못했습니다.'); return null })
                    if (!r) return
                    setRevertNote(
                      r.failed.length > 0
                        ? `${r.restored.length}개 복원 · ${r.failed.length}개 실패 — ${r.failed[0].error}`
                        : `${r.restored.join(', ')}  복원 완료. 명령으로 변경된 내용은 복원되지 않습니다.`,
                    )
                    onChanged()
                  }}
                  disabled={offline || !cp.restorable}
                  title={cp.restorable ? '이 시점 상태로 파일을 복원합니다' : '복원할 내용이 없습니다'}
                  className="shrink-0 rounded-md border border-line px-2 py-0.5 text-label text-foreground hover:bg-inset disabled:opacity-50"
                >
                  되돌리기
                </button>
              </li>
            ))}
          </ul>
        )}
        {revertNote && <p className="m-0 mt-1.5 text-label text-foreground">{revertNote}</p>}
      </section>

      <section className="mt-3 border-t border-line pt-3">
        <label className="m-0 block text-label uppercase tracking-[0.06em] text-ink-secondary" htmlFor="wg-resume">
          이어가기 메모
        </label>
        <textarea
          id="wg-resume"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          onBlur={async () => {
            if (note === savedNote.current) return
            await api.post(`/api/sessions/${session.id}/resume-note`, { note }).catch(() => undefined)
            savedNote.current = note
            onChanged()
          }}
          rows={3}
          disabled={offline}
          className="mt-1 w-full rounded-md border border-line bg-canvas px-2 py-1.5 text-body-sm text-foreground"
        />
        <p className="m-0 mt-1 text-label text-ink-secondary">다음 세션에서 이어갈 지점을 적어 둡니다.</p>
      </section>
    </aside>
  )
}

// ────────────────────────── 로컬 접근 ──────────────────────────

/**
 * 시안 Code8 — 승인한 폴더 밖은 읽지도 고치지도 못한다.
 * «읽기만» 폴더에는 **고치는 도구 자체가 없다** — 거절당하는 게 아니라 부를 수가 없다.
 * 막힌 접근은 **조용히 실패하지 않는다** — 무엇을 읽으려 했는지 사람이 확인할 수 있다.
 */
function AccessPane({
  sessionId, grants, offline, onChanged,
}: { sessionId: string; grants: Grant[]; offline: boolean; onChanged: () => void }) {
  const [exclusions, setExclusions] = useState<Exclusion[]>([])
  const [denied, setDenied] = useState<Denied[]>([])
  const [pattern, setPattern] = useState('')
  const [newPath, setNewPath] = useState('')
  // **기본은 «고칠 수 있게»다.** 처음 승인하는 폴더는 대개 일할 폴더인데
  // 읽기로 기본을 두면, 경로만 넣고 누른 사람이 「승인했는데 왜 안 되지」에 빠진다.
  const [newTier, setNewTier] = useState<'work' | 'reference'>('work')
  const [err, setErr] = useState<string | null>(null)

  const load = useCallback(async () => {
    const [x, d] = await Promise.allSettled([
      api.get<Exclusion[]>(`/api/grants/exclusions?sessionId=${sessionId}`),
      api.get<Denied[]>(`/api/sessions/${sessionId}/denied-access`),
    ])
    if (x.status === 'fulfilled') setExclusions(x.value)
    if (d.status === 'fulfilled') setDenied(d.value)
  }, [sessionId])

  useEffect(() => { void load() }, [load])

  /** 무늬 하나를 더한다 — **이미 있으면 그렇게 말한다.** 조용히 넘기면 또 누른다. */
  const addPattern = async () => {
    const clean = pattern.trim()
    if (!clean) return
    try {
      const r = await api.post<{ alreadyThere?: boolean }>('/api/grants/exclusions', { sessionId, pattern: clean })
      setPattern('')
      setErr(r.alreadyThere ? `${clean} — 이미 등록된 규칙입니다.` : null)
      await load()
    } catch (e) { setErr((e as ApiError).message) }
  }

  return (
    <div className="min-h-0 min-w-0 flex-1 overflow-auto px-4 py-4">
      <p className="m-0 text-body-sm text-ink-secondary">
        승인된 폴더 밖으로는 읽기·편집 모두 불가능합니다. 시도한 경로는 차단 기록에 남습니다.
      </p>
      {err && <p className="m-0 mt-2 text-body-sm text-danger">{err}</p>}

      <section className="mt-4">
        <div className="flex items-center gap-2">
          <h2 className="m-0 text-label font-semibold uppercase tracking-[0.06em] text-ink-secondary">승인된 폴더</h2>
          <span className="font-mono text-mono-sm text-ink-secondary">{grants.length}</span>
          <span className="h-px flex-1 bg-line" />
        </div>
        {grants.length === 0
          ? <p className="m-0 mt-2 text-body-sm text-ink-secondary">승인된 폴더가 없습니다. 폴더를 승인해야 파일에 접근할 수 있습니다.</p>
          : (
            <table className="mt-2 w-full table-auto border-collapse text-body-sm">
              <thead>
                <tr className="border-b border-line text-left">
                  {['경로', '권한', '승인일', ''].map((h) => (
                    <th key={h} className="whitespace-nowrap px-2 py-1.5 text-label font-semibold uppercase tracking-[0.06em] text-ink-secondary">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {grants.map((g) => (
                  <tr key={g.id} className="border-b border-line">
                    <td className="w-full break-all px-2 py-1.5 font-mono text-mono-sm text-foreground">{g.path}</td>
                    <td className="whitespace-nowrap px-2 py-1.5">
                      {/* 권한과 등급은 사람에게 축이 하나다 — 고칠 수 있는가, 읽기만인가.
                          앰버는 「처리 필요」축이라 여기 쓰지 않는다. 모양(자물쇠)과 글자가 같이 말한다. */}
                      <span className={cn(
                        'inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-label',
                        g.tier === 'work'
                          ? 'border-line-strong bg-inset text-foreground'
                          : 'border-line bg-transparent text-ink-secondary',
                      )}>
                        <Icon paths={g.tier === 'work' ? icons.code : icons.lock} size={11} aria-hidden="true" />
                        {g.tier === 'work' ? '편집 가능' : '읽기 전용'}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-2 py-1.5 font-mono text-mono-sm text-ink-secondary">
                      {new Date(g.grantedAt).toLocaleDateString('ko-KR', { month: 'numeric', day: 'numeric' })}
                    </td>
                    <td className="whitespace-nowrap px-2 py-1.5 text-right">
                      <span className="inline-flex gap-1">
                      <button
                        onClick={async () => {
                          try { await api.patch(`/api/grants/${g.id}`, { mode: g.mode === 'write' ? 'read' : 'write' }); onChanged(); await load() }
                          catch (e) { setErr((e as ApiError).message) }
                        }}
                        disabled={offline}
                        className="whitespace-nowrap rounded-md border border-line px-2 py-0.5 text-label text-foreground hover:bg-inset disabled:opacity-60"
                      >
                        {g.mode === 'write' ? '읽기 전용으로' : '편집 허용'}
                      </button>
                      <button
                        onClick={async () => {
                          try { await api.delete(`/api/grants/${g.id}`); onChanged(); await load() }
                          catch (e) { setErr((e as ApiError).message) }
                        }}
                        disabled={offline}
                        className="whitespace-nowrap rounded-md border border-line px-2 py-0.5 text-label text-foreground hover:bg-inset disabled:opacity-60"
                      >
                        해제
                      </button>
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        <p className="m-0 mt-1 text-body-sm text-ink-secondary">
          코딩 세션에는 <strong className="font-semibold text-foreground">편집 가능 폴더가 하나</strong> 있어야 합니다.
          읽기 전용 폴더에서는 편집 도구가 아예 제공되지 않습니다 — 요청이 거절되는 것이 아니라 호출 자체가 불가능합니다.
        </p>

        <div className="mt-2 flex items-end gap-2">
          <label className="flex-1">
            <span className="block text-label text-ink-secondary">폴더 경로</span>
            <input value={newPath} onChange={(e) => setNewPath(e.target.value)} placeholder="~/work/waggle" className="mt-1 w-full rounded-md border border-line bg-canvas px-2.5 py-1.5 font-mono text-mono-sm text-foreground" />
          </label>
          <label>
            <span className="block text-label text-ink-secondary">권한</span>
            <select value={newTier} onChange={(e) => setNewTier(e.target.value as 'work' | 'reference')} className="mt-1 rounded-md border border-line bg-canvas px-2 py-1.5 text-body-sm text-foreground">
              <option value="work">편집 가능</option>
              <option value="reference">읽기 전용</option>
            </select>
          </label>
          <button
            onClick={async () => {
              if (!newPath.trim()) { setErr('폴더 경로를 입력하세요.'); return }
              try {
                await api.post(`/api/sessions/${sessionId}/grants`, {
                  path: newPath.trim(), mode: newTier === 'work' ? 'write' : 'read', tier: newTier,
                })
                setNewPath(''); setErr(null); onChanged(); await load()
              } catch (e) { setErr((e as ApiError).message) }
            }}
            disabled={offline}
            className="rounded-md border border-line px-2.5 py-1.5 text-label text-foreground hover:bg-inset disabled:opacity-60"
          >
            폴더 승인
          </button>
        </div>
      </section>

      <section className="mt-5">
        <div className="flex items-center gap-2">
          <h2 className="m-0 text-label font-semibold uppercase tracking-[0.06em] text-ink-secondary">제외 규칙</h2>
          <span className="text-label text-ink-secondary">승인된 폴더 안이어도 제외됩니다</span>
          <span className="h-px flex-1 bg-line" />
        </div>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {exclusions.map((x) => (
            <span key={x.id} className="inline-flex items-center gap-1 rounded-md border border-line bg-canvas py-0.5 pl-2 pr-1 font-mono text-mono-sm text-foreground">
              {x.pattern}
              {x.sessionId === null
                ? <span className="ml-1 font-sans text-label text-ink-secondary">기본</span>
                : (
                  <button
                    onClick={async () => {
                      try { await api.delete('/api/grants/exclusions', { id: x.id }); await load() }
                      catch (e) { setErr((e as ApiError).message) }
                    }}
                    aria-label={`${x.pattern} 제외 해제`}
                    className="rounded p-0.5 text-ink-secondary hover:text-foreground"
                  >
                    <Icon paths={icons.close} size={10} />
                  </button>
                )}
            </span>
          ))}
        </div>
        <div className="mt-2 flex gap-2">
          <input
            value={pattern}
            onChange={(e) => setPattern(e.target.value)}
            onKeyDown={async (e) => {
              if (e.key !== 'Enter' || !pattern.trim()) return
              await addPattern()
            }}
            placeholder="예: *.pem, secrets/, **/fixtures/**"
            aria-label="제외 규칙 추가"
            className="flex-1 rounded-md border border-line bg-canvas px-2.5 py-1.5 font-mono text-mono-sm text-foreground"
          />
          <button
            onClick={() => void addPattern()}
            disabled={offline}
            className="rounded-md border border-line px-2.5 py-1.5 text-label text-foreground hover:bg-inset disabled:opacity-60"
          >
            추가
          </button>
        </div>
      </section>

      <section className="mt-5">
        <div className="flex items-center gap-2">
          <h2 className="m-0 text-label font-semibold uppercase tracking-[0.06em] text-ink-secondary">차단 기록</h2>
          <span className="font-mono text-mono-sm text-ink-secondary">{denied.length}</span>
          <span className="h-px flex-1 bg-line" />
        </div>
        {denied.length === 0
          ? <p className="m-0 mt-2 text-body-sm text-ink-secondary">차단된 접근이 없습니다.</p>
          : (
            <table className="mt-2 w-full border-collapse text-body-sm">
              <thead>
                <tr className="border-b border-line text-left">
                  {['시각', '경로', '사유'].map((h) => (
                    <th key={h} className="px-2 py-1.5 text-label font-semibold uppercase tracking-[0.06em] text-ink-secondary">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {denied.map((d) => (
                  <tr key={d.id} className="border-b border-line">
                    <td className="whitespace-nowrap px-2 py-1.5 font-mono text-mono-sm text-ink-secondary">
                      {new Date(d.createdAt).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                    </td>
                    <td className="px-2 py-1.5 font-mono text-mono-sm text-foreground">{d.path}</td>
                    <td className="px-2 py-1.5 text-ink-secondary">{d.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        <p className="m-0 mt-1 text-body-sm text-ink-secondary">
          어떤 경로에 접근하려 했는지 기록됩니다 — 조용히 실패하지 않습니다.
        </p>
      </section>
    </div>
  )
}
