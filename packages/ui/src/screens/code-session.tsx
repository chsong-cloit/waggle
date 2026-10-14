import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { desktop, type BrowserPaneActivity, type BrowserPaneState } from '@waggle/contracts/desktop'
import { api, ApiError, getAccessToken } from '@/lib/api'
import { cn } from '@/lib/cn'
import { useStickToBottom } from '@/lib/stick-to-bottom'
import { useSlashSkills } from '@/components/slash-skills'
import { Icon, icons } from '@/components/icon'
import { Markdown } from '@/components/markdown'
import { AutoTextarea, CopyButton } from '@/components/primitives'
import { DocPins } from '@/components/doc-pins'
import { DocReport } from '@/components/doc-report'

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

interface IssueRef { id: string; key: string; title: string; statusId: string | null }
interface CurrentIssue extends IssueRef {
  /** 이슈 화면의 그 체크리스트. 완료 조건 대조가 보는 바로 그 목록이다. */
  dod: Array<{ id: string; text: string; checked: boolean }>
  epicId: string | null
}

interface Session {
  id: string
  kind: string
  /** 에픽에 안 묶인 이슈에서 열면 비어 있다 — 그 세션은 이슈 하나만 본다. */
  epicId: string | null
  currentIssue?: CurrentIssue | null
  /** 서버가 받는 것은 **id** 다. 화면 모델(`currentIssue`)을 그대로 보내면 조용히 무시된다. */
  currentIssueId?: string | null
  title: string
  autoApprove: boolean
  planMode: boolean
  resumeNote: string
  worktreeBranch: string | null
  worktreePath: string | null
  closedAt: string | null
  isClosed?: boolean
  /** 지금 도는 턴이 있는가 — 목록이 서버에서 받아 온다. */
  running?: boolean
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
interface ContextRef { id: string; title?: string | null; key?: string | null; link?: string | null }
interface Context {
  /** 사람이 고정한 팀 문서. 나머지는 턴마다 요청에 맞춰 고른다. */
  docs: Array<ContextRef & { kind: string }>
  /** 이 세션이 닿는 팀 문서(이 에픽 + 전체 공통의 승인본) 수. */
  docScope?: number
  issues: ContextRef[]
  comments: Array<{ id: string }>
  notes: ContextRef[]
  conventions: Array<{ id: string }>
  codeIndex: { state: string; symbolCount: number; fileCount: number } | null
  /** 서버가 아는 «이 사람의 앱이 붙어 있는가». 창과 무관하다. */
  broker?: { attached: boolean }
  /** 맥락이 창의 얼마를 먹는가. 서버가 어림해 판정까지 내려 준다. */
  budget?: { used: number; limit: number; level: 'ok' | 'near' | 'full'; docs: number; issues: number }
}
interface EpicRow { id: string; title: string }

interface RunArtifact { id: string; kind: string; payload: Record<string, unknown>; accepted: boolean; grounds: Array<{ id: string; kind: string; refId: string; quote: string }> }
interface RunDetail {
  id: string; kind: string; state: string; terminalReason: string | null
  steps: Array<{
    id: string; seq: number; kind: string; label: string; state: string; detail: unknown
    startedAt: string; endedAt: string | null
  }>
  startedAt?: string; endedAt?: string | null
  artifacts: RunArtifact[]
}

/**
 * 서버가 이 사람의 파일에 닿는 유일한 창구.
 *
 * 예전에는 여기 **고정 열쇠 문자열**이 박혀 있었다. 모두가 같은 열쇠를 썼고, 앱을
 * 받은 사람은 누구나 알 수 있었다. 지금은 열쇠가 없다 — 로그인 세션 토큰이 그
 * 역할을 하고, 그래서 서버는 «누구의 컴퓨터인가» 를 틀릴 수가 없다.
 */

/**
 * 고칠 수 있는 폴더가 승인돼 있으면 브로커를 켠다.
 *
 * 예전에는 아무도 이 다리를 놓지 않아, 폴더를 승인해도 서버는 파일에 닿을 수 없었다 —
 * 세션이 «도는 중»에서 멈추던 이유의 절반이다.
 * 웹으로 열었으면 데스크탑 브리지가 없으므로 **그 사실을 그대로 알린다.**
 */
function useBroker(workPath: string | undefined, serverSaysAttached?: boolean): { on: boolean; reason: string | null } {
  const [state, setState] = useState<{ on: boolean; reason: string | null }>({ on: false, reason: null })

  useEffect(() => {
    const bridge = desktop()
    if (!bridge) {
      /**
       * **이 창에 브리지가 없다고 로컬에 못 닿는 것은 아니다.**
       *
       * 붙어 있음의 주인은 창이 아니라 사람이다(A-14) — 앱을 켜 둔 채 웹으로 같은
       * 세션을 열면 파일 도구는 멀쩡히 돈다. 그런데 화면은 「브라우저에서는 읽을 수
       * 없습니다」라고 말해 왔고, 사람은 되는 일을 안 된다고 믿었다.
       * 서버가 아는 사실을 그대로 전한다.
       */
      setState(serverSaysAttached
        ? { on: true, reason: null }
        : { on: false, reason: '데스크탑 앱을 켜야 파일을 읽을 수 있습니다.' })
      return
    }
    if (!workPath) {
      setState({ on: false, reason: '편집 가능한 폴더가 승인되지 않았습니다.' })
      return
    }
    let alive = true
    const token = getAccessToken()
    if (!token) {
      setState({ on: false, reason: '로그인이 필요합니다.' })
      return
    }
    /**
     * 개발 빌드에서만 쓰이는 값이다 — 패키징된 앱은 빌드 시점에 박힌 서버 주소를 쓴다.
     * 개발에서는 화면과 같은 곳(Vite dev 서버의 `/api` 프록시)을 가리켜야 한다.
     */
    const base = (import.meta.env?.VITE_API_BASE as string | undefined) || window.location.origin

    void bridge.startBroker(base, token, workPath)
      .then(() => { if (alive) setState({ on: true, reason: null }) })
      .catch((e: unknown) => {
        if (alive) setState({ on: false, reason: `데스크탑 앱에 붙지 못했습니다 — ${String(e)}` })
      })

    /**
     * **켜진 뒤에도 계속 본다.**
     *
     * 연결은 나중에 끊긴다 — 세션이 만료되거나, 노트북이 자거나, 서버가 내려간다.
     * 켤 때 한 번만 확인하면 화면은 영영 「연결됨」이라고 말하고, 사람은 도구가
     * 왜 안 도는지 알 방법이 없다. 끊긴 이유는 앱이 들고 있으므로 그대로 보여 준다.
     *
     * 재는 것은 「앱이 켜져 있는가」가 아니라 **「이 세션의 폴더를 열고 있는가」** 다.
     * 앱은 폴더를 여럿 연다(에픽마다 저장소가 다르다). 그러다 상한을 넘으면 가장
     * 오래 안 쓴 폴더가 닫히는데, 그게 이 세션의 것이면 다시 열어 달라고만 하면 된다 —
     * 사람에게 「앱을 껐다 켜세요」라고 말할 일이 아니다.
     */
    const tick = setInterval(() => {
      void bridge.brokerStatus().then((s) => {
        if (!alive) return
        if (!s.running) {
          setState({ on: false, reason: s.error ?? '데스크탑 앱 연결이 끊겼습니다.' })
          return
        }
        const open = s.workdirs ?? (s.workdir ? [s.workdir] : [])
        // 목록을 아예 안 주는 예전 앱이면 「돌고 있음」을 그대로 믿는다.
        if (open.length > 0 && !open.some((w) => sameFolder(w, workPath))) {
          void bridge.startBroker(base, token, workPath).catch(() => undefined)
          return
        }
        setState((prev) => (prev.on ? prev : { on: true, reason: null }))
      })
    }, 5_000)

    return () => { alive = false; clearInterval(tick) }
  }, [workPath, serverSaysAttached])

  return state
}

/** 끝 빗금만 털고 견준다 — 경로를 제대로 견주는 일은 서버와 앱이 한다. */
function sameFolder(a: string, b: string): boolean {
  const norm = (p: string) => p.trim().replace(/\/+$/, '')
  return norm(a) === norm(b)
}

const INDEX_STATE_LABEL: Record<string, string> = {
  none: '아직 만들지 않음', building: '만드는 중', ready: '완료', degraded: '일부만 색인됨 — 문자열 검색만',
}

export function CodeSession() {
  const [sessions, setSessions] = useState<Session[]>([])
  const [epics, setEpics] = useState<EpicRow[]>([])
  /**
   * 이슈 화면의 「AI로 짓기」가 `#/code-session?session=…` 로 보낸다.
   * 이걸 안 읽으면 세션을 새로 만들어 놓고 **엉뚱한 세션이 열린다** — 방금 만든 것이
   * 목록 맨 위에 있으리라는 보장이 없다.
   */
  const [openId, setOpenId] = useState<string | null>(
    () => new URLSearchParams(window.location.hash.split('?')[1] || '').get('session'),
  )
  const [pane, setPane] = useState<'chat' | 'files' | 'browser' | 'access'>('chat')
  const [failed, setFailed] = useState<string | null>(null)
  const [offline, setOffline] = useState(false)
  const [creating, setCreating] = useState(false)
  /** 새 세션이 앞 세션의 폴더 승인을 물려받았을 때 그 사실을 한 번 알린다. */
  const [inheritedNote, setInheritedNote] = useState<string[] | null>(null)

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

  /**
   * 도는 세션이 하나라도 있으면 목록을 따라가게 한다.
   *
   * 열어 둔 세션은 `SessionView` 가 스스로 따라가지만, **다른 세션의 표식은 아무도
   * 갱신하지 않는다** — 옆 세션이 끝났는지 보려고 그걸 눌러 봐야 했다.
   * 다 끝나면 멈춘다. 가만한 목록을 계속 두드릴 이유가 없다.
   */
  const anyRunning = sessions.some((x) => x.running)
  useEffect(() => {
    if (!anyRunning) return
    const t = setInterval(() => void loadSessions(), 6000)
    return () => clearInterval(t)
  }, [anyRunning, loadSessions])
  useEffect(() => { void api.get<EpicRow[]>('/api/epics').then(setEpics).catch(() => undefined) }, [])

  const byEpic = epics
    .map((e) => ({ epic: e, items: sessions.filter((s) => s.epicId === e.id) }))
    .filter((g) => g.items.length > 0)
  const orphan = sessions.filter((s) => !epics.some((e) => e.id === s.epicId))

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      {/*
        폴더 승인이 자동으로 따라온 것을 **조용히 넘기지 않는다.** 승인은 사람이 하는
        일인데 이어받기는 서버가 한다 — 어느 폴더가 열려 있는지 모른 채 에이전트를
        돌리게 두면, 그건 승인 화면을 장식으로 만드는 것과 같다.
      */}
      {inheritedNote && (
        <div className="flex flex-none items-start gap-2 border-b border-line bg-inset px-4 py-2">
          <span className="mt-0.5 text-body-sm text-foreground">앞 세션의 폴더를 그대로 이어받았습니다 —</span>
          <div className="flex min-w-0 flex-1 flex-wrap gap-x-3 gap-y-0.5">
            {inheritedNote.map((p) => (
              <code key={p} className="font-mono text-mono-sm text-ink-secondary">{p}</code>
            ))}
          </div>
          <button
            onClick={() => { setInheritedNote(null); setPane('access') }}
            className="flex-none rounded-md px-2 py-0.5 text-body-sm text-ink-secondary hover:text-foreground"
          >바꾸기</button>
          <button
            onClick={() => setInheritedNote(null)}
            className="flex-none rounded-md px-2 py-0.5 text-body-sm text-ink-secondary hover:text-foreground"
          >닫기</button>
        </div>
      )}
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
          onCreated={(id, inherited) => {
            setCreating(false)
            setOpenId(id)
            setInheritedNote(inherited.length > 0 ? inherited.map((g) => g.path) : null)
            void loadSessions()
          }}
        />
      )}
      </div>
    </div>
  )
}

function SessionLink({ s, on, onClick }: { s: Session; on: boolean; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      aria-current={on ? 'page' : undefined}
      title={s.running ? '실행 중입니다' : undefined}
      /* `relative` 는 장식이 아니다 — 아래 `sr-only` 때문이다.
         `sr-only` 는 `position: absolute` 인데 positioned 조상이 없으면 컨테이닝 블록이
         **페이지**가 된다. 그러면 목록의 `overflow-y-auto` 가 잘라 주지 못해, 목록이
         길어진 만큼 **앱 전체에 스크롤바가 생긴다.** 여기서 자리를 잡아 준다. */
      className={cn(
        'relative flex w-full items-center gap-1.5 rounded-md px-2 py-1 text-left text-body-sm',
        on ? 'bg-inset font-semibold text-foreground' : 'text-ink-secondary hover:bg-inset hover:text-foreground',
      )}
    >
      {/*
        **앞자리는 늘 비워 둔다.** 도는 세션에만 표식을 넣고 나머지는 그냥 밀면,
        목록이 도는 것에 따라 들쭉날쭉해져 제목이 눈으로 안 따라진다.

        색이 아니라 **모양**으로 말한다 — 가운데가 뚫린 고리는 모션을 끈 자리에서도
        멈춘 점과 구별된다. 화면 낭독기에는 «도는 중»이 글자로 간다.
      */}
      <span className="flex size-3 flex-none items-center justify-center" aria-hidden={!s.running}>
        {s.running && (
          <span className="animate-w-spin size-2.5 rounded-full border-2 border-running border-t-transparent" />
        )}
      </span>
      {s.running && <span className="sr-only">도는 중 — </span>}
      <span className="truncate">{s.title || '제목 없는 세션'}</span>
      {s.closedAt && <span className="ml-auto flex-none text-label text-ink-secondary">닫힘</span>}
    </button>
  )
}

function NewSession({ epics, onCancel, onCreated }: { epics: EpicRow[]; onCancel: () => void; onCreated: (id: string, inherited: Array<{ path: string }>) => void }) {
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
                세션은 에픽 하나를 맥락으로 씁니다.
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
                      const s = await api.post<{ id: string; inheritedGrants?: number; inheritedPaths?: Array<{ path: string }> }>(
                        '/api/sessions', { epicId, title: title.trim(), kind: 'code' },
                      )
                      // 폴더 승인이 자동으로 따라왔으면 **말해 준다.** 조용히 이어받으면
                      // 사람은 어느 폴더가 열려 있는지 모른 채 에이전트를 돌리게 된다.
                      onCreated(s.id, s.inheritedPaths ?? [])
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
  pane: 'chat' | 'files' | 'browser' | 'access'
  onPane: (p: 'chat' | 'files' | 'browser' | 'access') => void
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
  /**
   * 오른쪽 레일은 **접을 수 있다.**
   *
   * 레일 176 + 세션 목록 224 + 여기 288 = 688px 가 늘 고정이라, 답이 들어갈 칸은
   * 창에서 그만큼 뺀 나머지였다. 1280 창에서 590px — 코드 블록 한 줄이 안 들어간다.
   * 접은 선택은 기억한다. 창을 좁게 쓰는 사람이 세션을 옮길 때마다 다시 접을 이유가 없다.
   */
  const [railOpen, setRailOpen] = useState(readRailOpen)
  const [input, setInput] = useState('')
  const [note, setNote] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const scroll = useStickToBottom<HTMLDivElement, HTMLDivElement>()
  const slash = useSlashSkills({ input, setInput })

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

  /**
   * **순서는 화면이 정한다.** 서버는 `seq: 'desc' · take 50` 으로 준다 — 최근 것을
   * 잘라 오려면 그래야 한다. 받은 순서를 그대로 그리면 방금 한 말이 맨 위에 선다.
   *
   * 전에는 `.reverse()` 로 뒤집었는데, 그건 «서버가 늘 내림차순으로 준다»는 약속에
   * 기대는 코드다. 실제로 프리뷰 픽스처가 오름차순이어서 프리뷰와 앱이 서로 반대로
   * 보였고, 그것 때문에 한 번 잘못 고쳤다. `seq` 로 정렬하면 어느 쪽이 오든 같다.
   */
  const ordered = [...turns].sort((a, b) => a.seq - b.seq)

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
  const broker = useBroker(workPath, context?.broker?.attached)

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
      if (r.steered) setNote(r.note ?? '다음 판단부터 반영됩니다.')
      await load()
      // 목록의 «도는 중» 표식도 바로 켜지게 한다 — 내가 방금 보낸 것부터 안 보이면 이상하다
      onChanged()
      // 올려 두고 보낸 경우 — 내가 방금 한 말은 보여야 하므로 다시 붙인다
      scroll.toBottom()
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
            {([['chat', '대화'], ['files', '파일'], ['browser', '브라우저'], ['access', '로컬 접근']] as const).map(([id, label]) => (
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
          <button
            onClick={() => setRailOpen(writeRailOpen(!railOpen))}
            aria-expanded={railOpen}
            aria-controls="wg-session-rail"
            className="rounded-md border border-line px-2.5 py-1 text-label text-foreground hover:bg-inset"
          >
            {railOpen ? '세션 정보 접기' : '세션 정보 펴기'}
          </button>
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
          : pane === 'files'
          ? <FilesPane sessionId={sessionId} />
          : pane === 'browser'
          ? <BrowserPane />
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

              {/* 따라 내려가기는 **새 것이 아래에 붙을 때만** 뜻이 있다.
                  뒤집힌 채로 «맨 아래로»를 하면 제일 오래된 턴으로 데려가는 꼴이라,
                  순서를 바로 세웠다 — 위가 옛날, 아래가 방금. */}
              <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
                <div
                  ref={scroll.scrollRef}
                  onScroll={scroll.onScroll}
                  className="min-h-0 min-w-0 flex-1 overflow-auto px-4 py-4"
                >
                  <div ref={scroll.contentRef}>
                    {turns.length === 0
                      ? (
                        <p className="m-0 text-body-sm text-ink-secondary">
                          무엇을 할지 입력하세요.
                        </p>
                      )
                      : (
                        <ul className="m-0 flex list-none flex-col gap-4">
                          {ordered.map((t) => <TurnBlock key={t.id} turn={t} sessionId={sessionId} onChanged={() => void load()} />)}
                        </ul>
                      )}
                  </div>
                </div>
                {/* 놓아준 동안에도 **돌아갈 길은 남긴다** — 끝까지 끌어 내리게 하지 않는다 */}
                {!scroll.stuck && turns.length > 0 && (
                  <button
                    onClick={() => scroll.toBottom()}
                    className="absolute bottom-3 left-1/2 flex -translate-x-1/2 items-center gap-1.5 rounded-full border border-line-strong bg-card px-3 py-1 text-label text-foreground shadow-sm hover:bg-inset"
                  >
                    <Icon paths={icons.chevronRight} size={11} className="flex-none rotate-90" />
                    맨 아래로
                  </button>
                )}
              </div>

              <div className="flex-none border-t border-border bg-panel px-4 py-3">
                {session.planMode && (
                  <p className="m-0 mb-2 flex items-center gap-2 rounded-md border border-dashed border-line-strong bg-inset px-2.5 py-1.5 text-body-sm text-foreground">
                    <Icon paths={icons.lock} size={13} className="flex-none text-ink-secondary" />
                    계획 모드 — 읽기만 합니다. 고치거나 실행하지 않습니다.
                  </p>
                )}
                <div className="relative flex gap-2">
                  {slash.menu}
                  <AutoTextarea
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    onKeyDown={(e) => {
                      // `/` 메뉴가 열려 있으면 화살표·엔터는 메뉴 것이다
                      if (slash.onKeyDown(e)) return
                      // 엔터로 보낸다. 줄바꿈은 Shift+Enter — 한 줄 치고 버튼을 찾아가지 않게.
                      if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send() }
                    }}
                    disabled={closed || offline}
                    placeholder={closed ? '닫힌 세션입니다.' : running ? '진행 중인 작업에 지시를 추가합니다' : '무엇을 할지 입력하세요 · / 로 스킬'}
                    aria-label="세션 입력"
                    role="combobox"
                    aria-expanded={slash.open}
                    aria-controls="wg-slash-menu"
                    className="flex-1 resize-none rounded-md border border-line bg-canvas px-3 py-2 text-body text-foreground disabled:opacity-60"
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

      {railOpen && (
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
      )}
    </div>
  )
}

/**
 * 접힌 상태는 이 기계에 남는다 — 서버가 알아야 할 일이 아니다.
 * 저장소를 막아 둔 자리에서도 화면은 그냥 펴진 채로 뜬다(막힌 것이 화면을 세우지 않는다).
 */
const RAIL_KEY = 'waggle-session-rail'
function readRailOpen(): boolean {
  try { return localStorage.getItem(RAIL_KEY) !== 'off' } catch { return true }
}
function writeRailOpen(open: boolean): boolean {
  try { localStorage.setItem(RAIL_KEY, open ? 'on' : 'off') } catch { /* 저장 못 해도 이번 창에서는 접힌다 */ }
  return open
}

// ────────────────────────── 턴 한 개 ──────────────────────────

const TURN_STATE_LABEL: Record<string, string> = {
  running: '실행 중', done: '완료', failed: '실패', cancelled: '취소됨',
}

function TurnBlock({ turn, sessionId, onChanged }: { turn: Turn; sessionId: string; onChanged: () => void }) {
  const [run, setRun] = useState<RunDetail | null>(null)
  const [err, setErr] = useState<string | null>(null)
  /** 사람이 이 턴의 갈래 조사를 접었는가 — 서버가 받은 즉시 버튼이 그렇게 보인다. */
  const [probesOff, setProbesOff] = useState(false)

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
  /**
   * 이 턴의 실행을 **다시 읽는다.**
   *
   * 승인 버튼(명령 실행·편집 반영·MCP 호출)을 누르면 서버는 산출물을 고치는데,
   * 위의 폴링은 실행이 끝난 뒤(`done`) 멈춰 있다 — 그래서 눌러도 카드가 그대로였다.
   * **누르고 아무 일도 안 일어나는 것처럼 보이는 것**이 여기서 제일 나쁜 결과다.
   */
  const reload = useCallback(async () => {
    if (!turn.runId) return
    try { setRun(await api.get<RunDetail>(`/api/runs/${turn.runId}`)) } catch { /* 다음 폴링이 다시 본다 */ }
  }, [turn.runId])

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
      // 도는 동안은 자주 본다 — 생각이 한 줄씩 자라는 것이 보여야 «흐른다»고 느낀다.
      // 1.5초에 한 번이면 글이 덩어리로 툭툭 나타나고, 그건 스트림이 아니라 새로고침이다.
      timer = setTimeout(tick, 700)
    }
    void tick()

    return () => { alive = false; if (timer) clearTimeout(timer) }
    // onChanged 는 렌더마다 새 함수라 의존성에 넣으면 매번 다시 돈다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [turn.runId])

  const done = run != null && run.state !== 'running' && run.state !== 'queued'

  return (
    <li>
      {/* 내가 한 말은 **면을 가진 덩어리**로 둔다.
          전에는 12px 「나」 칩 하나가 유일한 표시라, 길게 스크롤하면 어디서부터
          누구 말인지 경계가 사라졌다. 색이 아니라 모양으로 가른다. */}
      <div className="flex justify-end">
        <p className="m-0 max-w-[85%] whitespace-pre-wrap rounded-xl rounded-tr-sm bg-inset px-3 py-2 text-body text-foreground">
          {turn.input}
        </p>
      </div>

      <div className="mt-3">
        {err && <p className="m-0 mb-1 text-body-sm text-danger">{err}</p>}

        {!run && (
          <p className="m-0 text-body-sm text-ink-secondary">
            {TURN_STATE_LABEL[turn.state] ?? turn.state}
            {turn.state === 'running' && ' — 결과 없음'}
          </p>
        )}

        {run && (
          <>
            {/* 끝난 실행은 상태 줄을 지운다 — 답 위에 「완료」만 남겨 봐야 답을 한 칸 밀 뿐이다 */}
            {!done && (
              <div className="mb-2 flex items-center gap-2">
                <span className="text-body-sm text-ink-secondary">{RUN_STATE_LABEL[run.state] ?? run.state}</span>
                {/* 얼마나 붙잡고 있는지 — 「몇 분이나 물고 있는 건지 모르겠다」는 여기서 답한다 */}
                {run.startedAt && <Elapsed from={run.startedAt} to={null} live />}
                {run.terminalReason && <span className="text-body-sm text-warning">{run.terminalReason}</span>}
                {/*
                  **둘은 다른 일이다.** 「탐색 중지」는 갈래 조사만 접고 턴은 계속 돈다.
                  예전에는 이것만 있어서, 실행이 죽은 채 `running` 으로 굳은 턴을
                  화면에서 끝낼 방법이 없었다 — 세션을 통째로 닫는 것 말고는.
                */}
                {/*
                  누른 것은 **바로** 보여야 한다. 루프는 다음 도구 호출 경계에서 접는데,
                  그때까지 버튼이 멀쩡히 눌리는 모습이면 사람은 또 누르고, 또 눌러도
                  그대로인 것을 보게 된다 — 서버가 받았다는 것만이라도 즉시 말한다.
                */}
                <button
                  onClick={async () => {
                    try { await api.post(`/api/turns/${turn.id}/probes/stop`, {}); setProbesOff(true); onChanged() }
                    catch (e) { setErr((e as ApiError).message) }
                  }}
                  disabled={probesOff}
                  className="rounded-md border border-line px-2 py-0.5 text-label text-foreground hover:bg-inset disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {probesOff ? '탐색 접음' : '탐색 중지'}
                </button>
                {turn.state === 'running' && (
                  <button
                    onClick={async () => {
                      try { await api.post(`/api/sessions/${sessionId}/turns/${turn.id}/cancel`, {}); onChanged() }
                      catch (e) { setErr((e as ApiError).message) }
                    }}
                    className="rounded-md border border-line px-2 py-0.5 text-label text-foreground hover:bg-inset"
                  >
                    멈춤
                  </button>
                )}
              </div>
            )}
            {done && run.state !== 'done' && (
              <p className="m-0 mb-2 text-body-sm text-warning">
                {RUN_STATE_LABEL[run.state] ?? run.state}
                {run.terminalReason ? ` — ${run.terminalReason}` : ''}
              </p>
            )}

            {/* 탐색 갈래 — 무엇을 알아보고 있는지 숨기지 않는다(시안 Code3).
                다만 **끝난 뒤에는 접는다.** 도는 동안에는 이게 유일한 소식이라 펴 두고,
                답이 나온 뒤에도 펴 두면 답이 늘 열두 줄 아래에서 시작한다. */}
            {run.steps.length > 0 && <Steps steps={run.steps} defaultOpen={!done} />}
            {done && run.startedAt && run.endedAt && (
              <p className="m-0 mb-2 text-label text-ink-secondary">
                이 턴에 걸린 시간 — <Elapsed from={run.startedAt} to={run.endedAt} live={false} inline />
              </p>
            )}

            {run.artifacts.map((a) => (
              <ArtifactBlock
                key={a.id} turnId={turn.id} artifact={a} live={!done}
                onChanged={() => { void reload(); onChanged() }} onError={setErr}
              />
            ))}
          </>
        )}
      </div>
    </li>
  )
}

/** 무엇을 보고 있었는지. 도는 중엔 펴고, 끝나면 한 줄로 접는다. */
function Steps({ steps, defaultOpen }: { steps: RunDetail['steps']; defaultOpen: boolean }) {
  const [open, setOpen] = useState(defaultOpen)
  // 도는 동안 늘어나던 목록이 끝나는 순간 접히게 — 사람이 편 것을 도로 접지는 않는다
  const wasRunning = useRef(defaultOpen)
  useEffect(() => {
    if (wasRunning.current && !defaultOpen) setOpen(false)
    wasRunning.current = defaultOpen
  }, [defaultOpen])

  if (!open) {
    return (
      <button
        onClick={() => setOpen(true)}
        className="mb-2 flex items-center gap-1.5 rounded-md px-1.5 py-0.5 text-label text-ink-secondary hover:bg-inset hover:text-foreground"
      >
        <Icon paths={icons.chevronRight} size={11} className="flex-none" />
        살펴본 것 {steps.length}단계
      </button>
    )
  }

  return (
    <div className="mb-2">
      <button
        onClick={() => setOpen(false)}
        className="flex items-center gap-1.5 rounded-md px-1.5 py-0.5 text-label text-ink-secondary hover:bg-inset hover:text-foreground"
      >
        <Icon paths={icons.chevronRight} size={11} className="flex-none rotate-90" />
        살펴본 것 {steps.length}단계
      </button>
      <ol className="m-0 mt-1 list-none rounded-lg border border-line">
        {steps.map((s) => (
          <li key={s.id} className="border-b border-line px-2.5 py-1.5 text-body-sm last:border-b-0">
            <div className="flex items-start gap-2">
              <span className="w-4 flex-none font-mono text-mono-sm text-ink-secondary">{s.seq}</span>
              <span className="flex-1 text-foreground">{s.label}</span>
              {/* 어느 단계가 오래 걸렸는지 — 이게 없으면 「몇 분이나 물고 있나」에 아무도 답 못 한다 */}
              <Elapsed from={s.startedAt} to={s.endedAt} live={s.state === 'running'} />
              <span className="flex-none text-label text-ink-secondary">{STEP_STATE_LABEL[s.state] ?? s.state}</span>
            </div>
            {s.kind === 'think' && <Think detail={s.detail} running={s.state === 'running'} />}
            {s.kind === 'note' && <DocReport detail={s.detail} />}
          </li>
        ))}
      </ol>
    </div>
  )
}

/**
 * **모델이 답하기 전에 한 생각.**
 *
 * 이게 없을 때 화면은 「실행 중」 넉 자였다. 추론 모델은 첫 도구 호출까지 수십 초를
 * 쓰는데, 그동안 멈춘 턴과 생각하는 턴이 **화면에서 똑같이 생겼다.**
 *
 * 답이 아니라 과정이므로 본문처럼 크게 두지 않는다 — 접힌 칸 안에서 흐르고, 도는
 * 동안에는 끝을 따라간다. 사람이 위로 올려 읽고 있으면 따라가지 않는다: 읽는 중에
 * 바닥으로 끌려 내려가는 것만큼 성가신 것이 없다.
 */
function Think({ detail, running }: { detail: unknown; running: boolean }) {
  const text = String((detail as { text?: unknown } | null)?.text ?? '')
  const box = useRef<HTMLDivElement | null>(null)
  const stick = useRef(true)

  useEffect(() => {
    const el = box.current
    if (!el || !running || !stick.current) return
    el.scrollTop = el.scrollHeight
  }, [text, running])

  if (!text.trim()) {
    return <p className="m-0 mt-1 pl-6 text-label text-ink-secondary">…</p>
  }

  return (
    <div
      ref={box}
      onScroll={(e) => {
        const el = e.currentTarget
        stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24
      }}
      className="mt-1 max-h-44 overflow-y-auto whitespace-pre-wrap break-words border-l-2 border-line pl-2.5 font-mono text-mono-sm leading-relaxed text-ink-secondary"
    >
      {text}
    </div>
  )
}

/**
 * 걸린 시간 한 조각.
 *
 * **도는 동안에는 흐른다.** 멈춰 있는 숫자는 「이게 지금 도는 건가」를 답해 주지
 * 못하고, 그 물음이 바로 사람이 답답해하던 것이다. 끝난 것은 확정된 시간을 적는다.
 *
 * 1초 아래는 안 적는다 — 파일 하나 읽는 데 걸린 40ms 는 소식이 아니다.
 */
function Elapsed({ from, to, live, inline }: { from: string; to: string | null; live: boolean; inline?: boolean }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!live) return
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [live])

  const start = Date.parse(from)
  const end = to ? Date.parse(to) : now
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null
  const sec = Math.max(0, (end - start) / 1000)
  if (!live && sec < 1) return null

  const text = sec < 60 ? `${sec.toFixed(sec < 10 ? 1 : 0)}초` : `${Math.floor(sec / 60)}분 ${Math.round(sec % 60)}초`
  if (inline) return <span className="font-mono text-mono-sm text-foreground">{text}</span>
  return (
    <span className={cn('flex-none font-mono text-mono-sm', sec >= 30 ? 'text-warning' : 'text-ink-secondary')}>
      {text}
    </span>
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
  turnId, artifact, live, onChanged, onError,
}: {
  turnId: string
  artifact: RunArtifact
  /** 이 턴이 아직 도는가 — 「멈춰」류 버튼은 도는 동안에만 뜻이 있다. */
  live: boolean
  onChanged: () => void
  onError: (m: string) => void
}) {
  const p = artifact.payload as Record<string, any>
  /** 사람이 검증을 접었는가 — 누른 것이 바로 보이게. 턴 헤더의 「탐색 중지」와 같은 규칙이다. */
  const [verifyOff, setVerifyOff] = useState(false)

  const call = async (path: string, body?: unknown) => {
    try { await api.post(path, body ?? {}); onChanged() }
    catch (e) { onError((e as ApiError).message) }
  }

  // **모델이 최종적으로 한 말.** 이게 화면에서 제일 중요한데, 전에는 렌더러가 없어
  // 맨 아래 «알 수 없는 종류» 로 떨어져 `{"text": "..."}` 라는 JSON 덩어리로 보였다.
  // **모델이 최종적으로 한 말은 상자에 넣지 않는다.**
  //
  // 전에는 파선 테두리에 `bg-ai-surface`(짙은 보라) 슬래브였다. 그 면은 «AI 초안»의
  // 언어 — 사람이 승인하거나 거절할 것에 붙이는 표시다. 계획·편집이 그것을 입는다.
  // 답은 승인 대상이 아니다. 물어봤고 대답을 들은 것뿐인데, 화면에서 제일 큰 덩어리가
  // 채도 높은 보라 사각형이 되면서 **정작 안에 든 글이 안 읽혔다.** 코드 블록은 그
  // 위에 또 다른 면으로 얹혀 면이 셋으로 겹쳤다.
  //
  // 답은 이 턴의 본문이다. 면도 테두리도 없이 그냥 글로 둔다.
  if (artifact.kind === 'answer') {
    const text = String(p.text ?? '').trim()
    if (!text) return null
    /**
     * **아직 쓰이는 중인 답.** 서버가 조각을 받는 대로 이 자리에 쌓는다.
     *
     * 다 쓰인 뒤에 통째로 떨구면 긴 답일수록 마지막 몇십 초가 다시 빈 화면이 된다.
     * 흐르는 동안에는 «복사»를 감춘다 — 반만 쓰인 글을 복사해 가면 그건 답이 아니다.
     */
    const writing = p.streaming === true
    return (
      <section className="group/answer">
        <Markdown text={text} size="md" />
        {writing
          ? (
            <p className="m-0 mt-1 flex items-center gap-1.5 text-label text-ink-secondary">
              <span className="size-1.5 animate-pulse rounded-full bg-accent" aria-hidden="true" />
              쓰는 중
            </p>
          )
          : (
            <div className="mt-2 flex items-center gap-2">
              <CopyButton text={text} label="답 복사" />
              {artifact.grounds.length > 0 && (
                <span className="text-label text-ink-secondary">근거 {artifact.grounds.length}건</span>
              )}
            </div>
          )}
      </section>
    )
  }

  /**
   * 완료 조건 대조 — **이슈의 체크박스를 대신 켜 주겠다는 제안.**
   *
   * 항목마다 «왜 그렇게 봤는지»가 반드시 붙는다. 코드를 읽고 판단하는 것까지
   * 허용했으므로 틀린 «됐다»가 나올 수 있고, 그때 사람이 가릴 수 있는 유일한
   * 단서가 그 한 줄이다. 그래서 근거 줄은 접히지 않는다.
   *
   * 켜지는 것은 «만족»뿐이다. «판단 불가»는 체크 대상이 아니라 **남은 일**이다.
   */
  if (artifact.kind === 'dod_check') {
    const items: Array<{ id: string; text: string; verdict: 'met' | 'unmet' | 'unknown'; why: string }> = p.items ?? []
    if (items.length === 0) return null
    const met = items.filter((i) => i.verdict === 'met')
    return (
      <section className="mt-2 rounded-lg border border-line bg-panel p-3">
        <div className="flex items-center gap-2">
          <span className="text-body-sm font-semibold text-foreground">완료 조건</span>
          <a href={`#/issue?key=${p.issueKey}`} className="font-mono text-mono-sm text-ink-secondary no-underline hover:underline">
            {p.issueKey}
          </a>
          <div className="flex-1" />
          <span className="font-mono text-mono-sm text-ink-secondary">{met.length} / {items.length}</span>
        </div>

        <ul className="m-0 mt-2 list-none p-0">
          {items.map((it) => (
            <li key={it.id} className="border-b border-line py-1.5 last:border-b-0">
              <div className="flex items-start gap-2 text-body-sm">
                {/* 상태를 색만으로 말하지 않는다 — 형태와 글자가 같이 간다 */}
                <span
                  className={cn(
                    'mt-0.5 flex size-4 flex-none items-center justify-center rounded-sm',
                    it.verdict === 'met' ? 'bg-success-surface text-success'
                    : it.verdict === 'unmet' ? 'border border-line text-ink-secondary'
                    : 'border border-dashed border-line-strong text-ink-secondary',
                  )}
                  aria-hidden="true"
                >
                  {it.verdict === 'met' ? <Icon paths={icons.check} size={10} /> : it.verdict === 'unknown' ? '?' : ''}
                </span>
                <span className="min-w-0 flex-1 text-foreground">{it.text}</span>
              </div>
              {it.why && (
                <p className="m-0 ml-6 mt-0.5 text-label text-ink-secondary">
                  {it.verdict === 'met' ? '← ' : '→ '}{it.why}
                </p>
              )}
            </li>
          ))}
        </ul>

        {artifact.accepted
          ? <p className="m-0 mt-2 text-label text-ink-secondary">이슈에 반영했습니다.</p>
          : met.length > 0
            ? (
              <button
                onClick={() => void call(`/api/turns/${turnId}/dod/apply`, { artifactId: artifact.id, ids: met.map((i) => i.id) })}
                className="mt-3 rounded-md bg-accent px-3 py-1 text-label font-medium text-accent-fg hover:bg-accent-hover"
              >
                체크 {met.length}개 켜기
              </button>
            )
            : <p className="m-0 mt-2 text-label text-ink-secondary">켤 수 있는 항목이 없습니다.</p>}

        <p className="m-0 mt-1.5 text-label text-ink-secondary">
          켜면 이슈의 완료 조건이 바뀝니다.
        </p>
      </section>
    )
  }

  /**
   * 이슈에 남길 코멘트 — **제안**이다.
   *
   * 세션 안에서 한 말은 세션 밖에서 안 보인다. 두 주 뒤에 이슈만 열어 본 사람이
   * 「왜 이렇게 고쳤지」를 찾을 수 있게, 팀이 보는 자리로 옮기자는 제안이다.
   *
   * 본문을 접지 않는다. 접으면 사람은 안 펴고 누른다 — 그러면 확인이 아니라 통과다.
   */
  if (artifact.kind === 'issue_comment') {
    const body = String(p.body ?? '').trim()
    if (!body) return null
    return (
      <section className="mt-2 rounded-lg border border-line bg-panel p-3">
        <div className="flex items-center gap-2">
          <span className="text-body-sm font-semibold text-foreground">이슈에 남길 말</span>
          <a href={`#/issue?key=${p.issueKey}`} className="font-mono text-mono-sm text-ink-secondary no-underline hover:underline">
            {p.issueKey}
          </a>
        </div>

        <p className="m-0 mt-2 whitespace-pre-wrap text-body-sm text-foreground">{body}</p>

        {artifact.accepted
          ? <p className="m-0 mt-2 text-label text-ink-secondary">이슈에 남겼습니다.</p>
          : (
            <button
              onClick={() => void call(`/api/turns/${turnId}/comments/${artifact.id}/apply`)}
              className="mt-3 rounded-md bg-accent px-3 py-1 text-label font-medium text-accent-fg hover:bg-accent-hover"
            >
              이슈에 남기기
            </button>
          )}

        <p className="m-0 mt-1.5 text-label text-ink-secondary">
          자동 승인이 켜져 있어도 여기는 사람이 누릅니다.
        </p>
      </section>
    )
  }

  /**
   * 상태 이동 — **제안**이다.
   *
   * 보드는 팀이 보는 화면이다. 카드가 저절로 옮겨 다니면 그 열을 보고 하루를
   * 계획한 사람의 계획이 말없이 바뀐다. 그래서 여기는 자동 승인이 닿지 않는다.
   *
   * 근거를 접지 않는다. 「다 된 것 같아서」로 옮기는 것과 「테스트가 통과해서」로
   * 옮기는 것은 다른 일이고, 사람이 그걸 가릴 단서가 이 한 줄뿐이다.
   */
  if (artifact.kind === 'issue_transition') {
    return (
      <section className="mt-2 rounded-lg border border-line bg-panel p-3">
        <div className="flex items-center gap-2">
          <span className="text-body-sm font-semibold text-foreground">상태 이동</span>
          <a href={`#/issue?key=${p.issueKey}`} className="font-mono text-mono-sm text-ink-secondary no-underline hover:underline">
            {p.issueKey}
          </a>
        </div>

        <p className="m-0 mt-2 flex items-center gap-2 text-body-sm">
          <span className="rounded-sm bg-inset px-1.5 py-0.5 text-ink-secondary">{p.fromName ?? '상태 없음'}</span>
          <span aria-hidden="true" className="text-ink-secondary">→</span>
          <span className="rounded-sm bg-accent-surface px-1.5 py-0.5 font-medium text-foreground">{p.toName}</span>
        </p>

        {p.why && <p className="m-0 mt-1.5 text-label text-ink-secondary">← {p.why}</p>}

        {artifact.accepted
          ? <p className="m-0 mt-2 text-label text-ink-secondary">옮겼습니다.</p>
          : (
            <button
              onClick={() => void call(`/api/turns/${turnId}/transitions/${artifact.id}/apply`)}
              className="mt-3 rounded-md bg-accent px-3 py-1 text-label font-medium text-accent-fg hover:bg-accent-hover"
            >
              «{p.toName}» 로 옮기기
            </button>
          )}

        <p className="m-0 mt-1.5 text-label text-ink-secondary">
          자동 승인이 켜져 있어도 여기는 사람이 누릅니다.
        </p>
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
        {/*
          **누른 것이 화면에 보여야 한다.** 승인도 거절도 이어질 턴을 여는 일이라,
          누르고 나면 이 카드는 더 이상 무엇을 기다리는 자리가 아니다. 버튼을 닫고
          어느 쪽으로 갔는지 한 줄 남긴다 — 그 줄이 없으면 「눌렸나?」가 남는다.
        */}
        {artifact.accepted
          ? <p className="m-0 mt-2 text-label text-ink-secondary">승인했습니다 — 이어서 진행합니다.</p>
          : p.rejected
            ? <p className="m-0 mt-2 text-label text-ink-secondary">다시 세워 달라고 했습니다.</p>
            : (
              <>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    onClick={() => void call(`/api/turns/${turnId}/plan/approve`, { steps })}
                    className="rounded-md bg-accent px-3 py-1 text-label font-medium text-accent-fg hover:bg-accent-hover"
                  >
                    이대로 진행
                  </button>
                  <button
                    onClick={() => void call(`/api/turns/${turnId}/plan/approve`, { steps: steps.slice(0, -1) })}
                    disabled={steps.length < 2}
                    className="rounded-md border border-line px-3 py-1 text-label text-foreground hover:bg-inset disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    마지막 단계 제외
                  </button>
                  <button onClick={() => void call(`/api/turns/${turnId}/plan/reject`)} className="rounded-md border border-line px-3 py-1 text-label text-foreground hover:bg-inset">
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
    const lines: DiffLine[] = p.lines ?? []
    return (
      <Diff
        lines={lines}
        path={String(p.path ?? '파일')}
        impact={p.impact}
        safetyBlock={p.safetyBlock ? String(p.safetyBlock) : null}
        actions={artifact.accepted ? null : (
          <>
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
          </>
        )}
      />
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
              되돌릴 수 없는 명령은 언제나 직접 승인해야 합니다.
            </p>
          )}
        {artifact.accepted
          ? null
          : p.declined
            ? <p className="m-0 mt-2 text-label text-ink-secondary">건너뛰었습니다 — 돌리지 않았습니다.</p>
            : (
              <div className="mt-3 flex gap-2">
                <button onClick={() => void call(`/api/turns/${turnId}/commands/${artifact.id}/approve`)} className="rounded-md bg-accent px-3 py-1 text-label font-medium text-accent-fg hover:bg-accent-hover">
                  실행
                </button>
                {/* 「건너뛰기」는 이 명령을 **안 돌린다**는 말이다. 전에는 검증 중단에
                    물려 있어서, 눌러도 카드가 그대로 승인을 기다리고 있었다. */}
                <button onClick={() => void call(`/api/turns/${turnId}/commands/${artifact.id}/decline`)} className="rounded-md border border-line px-3 py-1 text-label text-foreground hover:bg-inset">
                  건너뛰기
                </button>
              </div>
            )}
      </section>
    )
  }

  /**
   * MCP 도구 호출 제안 — 읽기 전용이라고 밝히지 않은 도구는 사람이 누른다(A-6·A-11).
   * 명령 승인과 같은 모양이다.
   */
  if (artifact.kind === 'mcp_call') {
    const result = p.result !== undefined ? JSON.stringify(p.result, null, 2) : null
    return (
      <section className="mt-2 rounded-lg border border-line bg-panel p-3">
        <div className="flex items-center gap-2">
          <span className="text-body-sm font-semibold text-foreground">MCP 도구 호출</span>
          <span className="rounded-sm bg-inset px-1.5 py-0.5 text-label text-ink-secondary">{String(p.server ?? '')}</span>
          {artifact.accepted && <span className="text-label text-ink-secondary">호출됨</span>}
        </div>
        <pre className="m-0 mt-2 overflow-x-auto rounded-md border border-line bg-code-surface px-2 py-1.5 font-mono text-mono-sm text-foreground">
          {String(p.tool ?? '')}({JSON.stringify(p.args ?? {})})
        </pre>
        {p.error && <p className="m-0 mt-1 text-body-sm text-danger">{String(p.error)}</p>}
        {artifact.accepted
          ? null
          : p.declined
            ? <p className="m-0 mt-2 text-label text-ink-secondary">건너뛰었습니다 — 돌리지 않았습니다.</p>
            : (
              <div className="mt-2 flex gap-2">
                <button
                  onClick={() => void call(`/api/turns/${turnId}/mcp/${artifact.id}/approve`)}
                  className="rounded-md bg-accent px-3 py-1 text-label font-medium text-accent-fg hover:bg-accent-hover"
                >
                  실행
                </button>
                {/* 명령 카드와 같은 반대편 버튼 — 없으면 부르고 싶지 않은 호출이 영영 «대기» 로 남는다 */}
                <button
                  onClick={() => void call(`/api/turns/${turnId}/mcp/${artifact.id}/decline`)}
                  className="rounded-md border border-line px-3 py-1 text-label text-foreground hover:bg-inset"
                >
                  건너뛰기
                </button>
              </div>
            )}
        {result && (
          <pre className="m-0 mt-2 max-h-60 overflow-auto rounded-md bg-inset px-2 py-1.5 font-mono text-mono-sm text-foreground">{result}</pre>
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
          오래 도는 명령입니다. «실행 중»에서 멈출 수 있습니다.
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
          {/* 끝난 턴에는 접을 루프가 없다 — 그려 두면 눌러도 아무 일이 없고, 그게 「고장」으로 읽힌다. */}
          {live && (
            <button
              onClick={async () => {
                // 거절당했으면 「접음」으로 보이면 안 된다 — `call` 은 오류를 삼키므로 직접 부른다
                try { await api.post(`/api/turns/${turnId}/verify/stop`, {}); setVerifyOff(true); onChanged() }
                catch (e) { onError((e as ApiError).message) }
              }}
              disabled={verifyOff}
              className="rounded-md border border-line px-2 py-0.5 text-label text-foreground hover:bg-inset disabled:cursor-not-allowed disabled:opacity-50"
            >
              {verifyOff ? '검증 접음' : '여기서 멈춰'}
            </button>
          )}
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

// ────────────────────────── 지금 이 이슈 ──────────────────────────

/**
 * 이 세션이 **지금 무슨 이슈를 하는 중인지.**
 *
 * 못 박은 것이 아니라 가리키는 것이라 바꿀 수 있다. 세션은 에픽 단위라 한 세션이
 * 이슈 두셋을 건드리는 것이 정상이고, 이슈마다 세션을 새로 열면 지금까지의 대화가
 * 통째로 버려진다.
 *
 * 고를 수 있는 목록은 **서버가 준다** — 세션의 경계(에픽이냐 이슈 하나냐)를
 * 화면이 다시 계산하면 두 곳이 어긋난다.
 */
function CurrentIssuePicker({
  session, offline, onPatch,
}: { session: Session; offline: boolean; onPatch: (b: Partial<Session>) => Promise<void> }) {
  const [candidates, setCandidates] = useState<IssueRef[] | null>(null)
  const [picking, setPicking] = useState(false)
  const cur = session.currentIssue ?? null

  const load = async () => {
    setPicking(true)
    if (candidates) return
    const list = await api.get<IssueRef[]>(`/api/sessions/${session.id}/issues`).catch(() => [])
    setCandidates(list)
  }

  const done = cur ? cur.dod.filter((d) => d.checked).length : 0

  return (
    <section>
      <div className="flex items-center gap-2">
        <p className="m-0 text-label uppercase tracking-[0.06em] text-ink-secondary">지금 이 이슈</p>
        <div className="flex-1" />
        {!picking && (
          <button
            onClick={() => void load()}
            disabled={offline}
            className="rounded-md border border-line px-2 py-0.5 text-label text-ink-secondary hover:bg-inset hover:text-foreground disabled:opacity-60"
          >
            {cur ? '바꾸기' : '고르기'}
          </button>
        )}
      </div>

      {!picking && (cur
        ? (
          <>
            <a href={`#/issue?key=${cur.key}`} className="mt-1 block no-underline">
              <span className="font-mono text-mono-sm text-ink-secondary">{cur.key}</span>
              <span className="ml-1.5 text-body-sm text-foreground hover:underline">{cur.title}</span>
            </a>
            {cur.dod.length > 0 && (
              <p className="m-0 mt-1 text-label text-ink-secondary">
                완료 조건 <span className="font-mono">{done} / {cur.dod.length}</span>
                {done === cur.dod.length ? ' · 다 됐습니다' : ''}
              </p>
            )}
          </>
        )
        : (
          <p className="m-0 mt-1 text-body-sm text-ink-secondary">
            아직 없습니다. 고르면 그 이슈를 먼저 읽습니다.
          </p>
        ))}

      {picking && (
        <div className="mt-1.5">
          {candidates === null
            ? <p className="m-0 text-label text-ink-secondary">불러오는 중입니다.</p>
            : candidates.length === 0
              ? <p className="m-0 text-body-sm text-ink-secondary">이 에픽에 이슈가 없습니다.</p>
              : (
                <ul className="m-0 max-h-56 list-none overflow-y-auto p-0">
                  {candidates.map((c) => (
                    <li key={c.id}>
                      <button
                        onClick={async () => { await onPatch({ currentIssueId: c.id }); setPicking(false) }}
                        className={cn(
                          'block w-full truncate rounded-md px-1.5 py-1 text-left text-body-sm',
                          c.id === cur?.id ? 'bg-inset font-semibold text-foreground' : 'text-ink-secondary hover:bg-inset hover:text-foreground',
                        )}
                      >
                        <span className="font-mono text-mono-sm">{c.key}</span> {c.title}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
          <div className="mt-1.5 flex gap-2">
            <button
              onClick={() => setPicking(false)}
              className="rounded-md border border-line px-2 py-0.5 text-label text-ink-secondary hover:bg-inset hover:text-foreground"
            >
              닫기
            </button>
            {cur && (
              <button
                onClick={async () => { await onPatch({ currentIssueId: null }); setPicking(false) }}
                className="rounded-md border border-line px-2 py-0.5 text-label text-ink-secondary hover:bg-inset hover:text-foreground"
              >
                가리키지 않기
              </button>
            )}
          </div>
        </div>
      )}
    </section>
  )
}

// ────────────────────────── 변경 대조 ──────────────────────────

interface DiffLine { kind: 'add' | 'del' | 'same'; text: string; no?: number }

/** 바뀐 줄 위아래로 남겨 두는 줄 수. 세 줄이면 무엇을 고쳤는지 알아볼 만하다. */
const CONTEXT = 3
/** 이보다 짧으면 접을 이유가 없다 — 접는 버튼이 접히는 내용보다 길어진다. */
const MIN_FOLD = 4

type Piece = { fold: boolean; from: number; to: number }

/**
 * 서버는 **파일 전체**를 준다 — `diffLines` 가 안 바뀐 줄까지 `same` 으로 다 실어 보낸다.
 * 통일 diff 가 원래 그런 형태이고, «반영»을 누를 때 줄 번호를 대조하려면 그래야 한다.
 *
 * 그래서 **접는 일은 화면의 몫이다.** 전에는 받은 것을 그대로 다 그렸다. 실제로
 * README 한 곳을 고친 산출물이 231줄로 그려졌다 — 5천 줄짜리 파일이었으면 5천 줄이
 * 나왔다. 고친 데를 찾으려고 스크롤을 하게 되면 그 화면은 대조가 아니라 그냥 파일이다.
 */
function pieces(lines: DiffLine[]): Piece[] {
  const keep = new Array<boolean>(lines.length).fill(false)
  lines.forEach((l, i) => {
    if (l.kind === 'same') return
    for (let j = Math.max(0, i - CONTEXT); j <= Math.min(lines.length - 1, i + CONTEXT); j++) keep[j] = true
  })
  // 바뀐 줄이 하나도 없으면 접지 않는다 — 빈 화면을 내놓느니 있는 그대로 보인다
  if (!keep.some(Boolean)) return [{ fold: false, from: 0, to: lines.length - 1 }]

  const out: Piece[] = []
  let i = 0
  while (i < lines.length) {
    const on = keep[i]
    let j = i
    while (j + 1 < lines.length && keep[j + 1] === on) j++
    // 짧은 틈은 접지 말고 그냥 보여 준다
    out.push({ fold: !on && j - i + 1 >= MIN_FOLD, from: i, to: j })
    i = j + 1
  }
  return out
}

function Diff({
  lines, path, impact, safetyBlock, actions,
}: {
  lines: DiffLine[]
  path: string
  impact?: { references?: number; tests?: number }
  safetyBlock: string | null
  actions: ReactNode
}) {
  const [opened, setOpened] = useState<ReadonlySet<number>>(() => new Set())
  const [all, setAll] = useState(false)

  const adds = lines.filter((l) => l.kind === 'add').length
  const dels = lines.filter((l) => l.kind === 'del').length
  const parts = all ? [{ fold: false, from: 0, to: lines.length - 1 }] : pieces(lines)
  const hidden = parts.reduce((n, x) => n + (x.fold && !opened.has(x.from) ? x.to - x.from + 1 : 0), 0)

  return (
    <section className="mt-2 rounded-lg border border-line bg-panel p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 flex-1 break-all font-mono text-mono text-foreground">{path}</span>
        {/* 얼마나 바뀌었는지는 **숫자로 먼저** 말한다 — 줄을 세어 보게 하지 않는다.
            색만으로 말하지 않도록 +/− 기호가 항상 함께 간다. */}
        <span className="flex-none font-mono text-mono-sm">
          <span className="text-diff-add-line">+{adds}</span>
          {' '}
          <span className="text-diff-del-line">−{dels}</span>
        </span>
        {impact && (
          <span className="flex-none text-label text-ink-secondary">
            {impact.references ?? 0}곳에서 사용 · 테스트 {impact.tests ?? 0}개
          </span>
        )}
        {hidden > 0 && (
          <button
            onClick={() => setAll(true)}
            className="flex-none rounded-md border border-line px-2 py-0.5 text-label text-ink-secondary hover:bg-inset hover:text-foreground"
          >
            파일 전체 보기
          </button>
        )}
        {all && (
          <button
            onClick={() => { setAll(false); setOpened(new Set()) }}
            className="flex-none rounded-md border border-line px-2 py-0.5 text-label text-ink-secondary hover:bg-inset hover:text-foreground"
          >
            바뀐 곳만
          </button>
        )}
      </div>

      {safetyBlock && (
        <p className="m-0 mt-1.5 flex items-start gap-1.5 text-body-sm text-danger">
          <Icon paths={icons.lock} size={13} className="mt-0.5 flex-none" />
          {safetyBlock}
        </p>
      )}

      {/* 아무리 길어도 이 칸을 넘지 않는다 — 산출물 하나가 대화를 통째로 밀어내지 않게 */}
      <div className="mt-2 max-h-96 overflow-y-auto rounded-md border border-line bg-code-surface font-mono text-mono">
        {parts.map((part) => {
          const n = part.to - part.from + 1
          if (part.fold && !opened.has(part.from)) {
            return (
              <button
                key={`f${part.from}`}
                onClick={() => setOpened((cur) => new Set(cur).add(part.from))}
                className="flex w-full items-center gap-2 border-y border-line bg-inset px-2 py-1 text-left text-label text-ink-secondary first:border-t-0 last:border-b-0 hover:text-foreground"
              >
                <span className="w-9 flex-none text-right font-mono text-mono-sm">⋯</span>
                안 바뀐 {n}줄 — 펼치기
              </button>
            )
          }
          return lines.slice(part.from, part.to + 1).map((l, k) => (
            <div
              key={`${part.from}-${k}`}
              className={cn(
                'flex gap-2 border-l-2 pr-2',
                l.kind === 'add' ? 'border-l-diff-add-line bg-diff-add-surface text-diff-add-line'
                : l.kind === 'del' ? 'border-l-diff-del-line bg-diff-del-surface text-diff-del-line'
                : 'border-l-transparent text-ink-secondary',
              )}
            >
              {/* 줄 번호 — 편집기에서 그 줄을 찾아가려면 이게 있어야 한다 */}
              <span className="w-9 flex-none select-none pl-1 text-right text-mono-sm text-ink-muted">{l.no ?? ''}</span>
              <span aria-hidden="true" className="flex-none select-none">
                {l.kind === 'add' ? '+' : l.kind === 'del' ? '−' : ' '}
              </span>
              <span className="min-w-0 whitespace-pre-wrap break-all">{l.text || ' '}</span>
            </div>
          ))
        })}
      </div>

      {actions && <div className="mt-3 flex flex-wrap gap-2">{actions}</div>}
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
  const [pinNote, setPinNote] = useState<string | null>(null)
  useEffect(() => { setNote(session.resumeNote); savedNote.current = session.resumeNote }, [session.resumeNote])

  const work = grants.find((g) => g.tier === 'work')
  const refs = grants.filter((g) => g.tier !== 'work')

  return (
    <aside id="wg-session-rail" className="flex w-72 flex-none flex-col overflow-y-auto border-l border-border bg-panel px-4 py-4">
      {/* **제일 위다.** 지금 무슨 이슈를 하는 중인지가 이 레일에서 제일 자주 보는 것이고,
          완료 조건 대조도 여기를 보고 돈다. */}
      <CurrentIssuePicker session={session} offline={offline} onPatch={onPatch} />

      <section className="mt-3 border-t border-line pt-3">
        <p className="m-0 text-label uppercase tracking-[0.06em] text-ink-secondary">AI 가 읽는 것</p>
        {context
          ? (
            <>
              {/*
                **무엇이 실렸는지 열어 볼 수 있어야 한다.**

                예전에는 개수만 있었다 — 「문서 3 · 이슈 12」. 그런데 이 자리의 약속은
                「실린 것이 칩으로 보임. **클릭하면 원문**」이다. 무엇이 실렸는지 모르면
                사람은 결국 이슈 화면을 따로 열어 확인하고, 그 순간 「붙여넣지 않는다」는
                이 제품의 약속이 반쯤 무너진다.

                코멘트·컨벤션은 여는 자리가 따로 없어 숫자로만 둔다 — 없는 링크를
                만들어 붙이지 않는다.
              */}
              <ul className="m-0 mt-1 list-none text-body-sm text-foreground">
                <li>팀 문서 {context.docScope ?? context.docs.length}</li>
                <ContextGroup label="이슈" items={context.issues} />
                <li>코멘트 {context.comments.length}</li>
                <ContextGroup label="개인 문서" items={context.notes} />
                <li>컨벤션 {context.conventions.length}</li>
              </ul>
              <p className="m-0 mt-1 text-label text-ink-secondary">
                이 에픽과 전체 공통의 승인된 팀 문서만 읽습니다.
              </p>
              <DocPins session={{ kind: 'code', id: session.id }} onError={setPinNote} className="mt-2" />
              {pinNote && <p className="m-0 mt-1 text-label text-danger">{pinNote}</p>}
              {context.budget && <ContextBudget budget={context.budget} />}
            </>
          )
          : <p className="m-0 mt-1 text-body-sm text-ink-secondary">아직 없습니다.</p>}
      </section>

      <GitPane sessionId={session.id} />

      <section className="mt-3 border-t border-line pt-3">
        <p className="m-0 text-label uppercase tracking-[0.06em] text-ink-secondary">코드 색인</p>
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
            색인이 끝나야 코드를 찾아볼 수 있습니다. 그전에도 <strong className="font-semibold text-foreground">문자열 검색은 됩니다</strong>.
          </p>
        )}

        {/*
          **색인을 사람도 쓴다.**

          지금까지 색인은 AI 만 썼다 — 「심볼·참조 질의가 열립니다」라고 적어 두고
          사람이 물어볼 자리를 안 뒀다. 「이걸 고치면 어디가 흔들리나」는 AI 에게
          물어보기 전에 사람이 먼저 보고 싶은 것이다.
        */}
        {index?.state === 'ready' && <SymbolLookup sessionId={session.id} />}
        {index?.state === 'ready' && <RepoMap sessionId={session.id} />}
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
          {indexing ? '색인 중' : '다시 색인'}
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
            읽기 전용입니다. «로컬 접근» 탭에서 편집을 허용하세요.
          </p>
        ) : (
          <p className="m-0 mt-1 text-body-sm text-ink-secondary">승인된 폴더가 없습니다.</p>
        )}
        {refs.length > 0 && (
          <p className="m-0 mt-0.5 text-label text-ink-secondary">읽기 전용 {refs.length}개</p>
        )}
        <p className={cn('m-0 mt-1 text-label', broker.on ? 'text-ink-secondary' : 'text-warning')}>
          {broker.on ? '데스크탑 앱이 붙어 있어 파일을 읽을 수 있습니다.' : broker.reason ?? '데스크탑 앱이 붙어 있지 않습니다.'}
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
          이 세션에만 적용됩니다. 계획 승인과 되돌릴 수 없는 명령은 그래도 직접 누릅니다.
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
        <p className="m-0 mt-1 text-label text-ink-secondary">오래 도는 명령은 대화를 막지 않습니다.</p>
      </section>

      <section className="mt-3 border-t border-line pt-3">
        <p className="m-0 text-label uppercase tracking-[0.06em] text-ink-secondary">복원 지점</p>
        {checkpoints.length === 0 ? (
          <p className="m-0 mt-1 text-label text-ink-secondary">
            변경을 반영하기 직전 상태가 자동으로 저장됩니다.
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
        승인된 폴더 밖은 읽지도 고치지도 못합니다.
      </p>
      {err && <p className="m-0 mt-2 text-body-sm text-danger">{err}</p>}

      <section className="mt-4">
        <div className="flex items-center gap-2">
          <h2 className="m-0 text-label font-semibold uppercase tracking-[0.06em] text-ink-secondary">승인된 폴더</h2>
          <span className="font-mono text-mono-sm text-ink-secondary">{grants.length}</span>
          <span className="h-px flex-1 bg-line" />
        </div>
        {grants.length === 0
          ? <p className="m-0 mt-2 text-body-sm text-ink-secondary">승인된 폴더가 없습니다.</p>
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
          읽기 전용 폴더는 AI 가 고치지 못합니다.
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
          막힌 접근은 여기 남습니다.
        </p>
      </section>
    </div>
  )
}

/**
 * 지금 어느 브랜치 위에서 도는가 — 그리고 커밋 메시지 초안.
 *
 * **왜 브랜치를 보여 주나**
 * 에이전트는 이미 git 을 읽고 격리 트리(`agent/*`)까지 만든다. 그런데 사람은 그걸
 * 못 봤다 — 내 브랜치를 직접 고치는 중인지, 격리 트리로 옮겨 갔는지 모르는 채로
 * 「반영」을 눌러 왔다. 어디에 쓰고 있는지는 승인의 전제다.
 *
 * **왜 커밋 메시지인가**
 * GitLab 연동은 범위 밖이다. 그런데 파일이 바뀐 다음 사람이 하는 일은 브랜치를 만들고
 * **이슈 키를 복사해 커밋 메시지에 붙이는 것**이다 — 이 제품이 없애려던 복붙이
 * 마지막 한 걸음에서 되살아난다. 연동 없이도 그 한 번은 없앨 수 있다.
 */
function GitPane({ sessionId }: { sessionId: string }) {
  const [git, setGit] = useState<{
    reachable: boolean
    branch: string | null
    changed: number
    issueKey: string | null
    commitMessage: string | null
  } | null>(null)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    let alive = true
    const load = () => {
      api.get<NonNullable<typeof git>>(`/api/sessions/${sessionId}/git`)
        .then((r) => { if (alive) setGit(r) })
        .catch(() => { if (alive) setGit(null) })
    }
    load()
    // 브랜치는 세션 도중에 바뀐다(격리 트리로 옮겨 갈 때). 가끔 다시 본다.
    const t = setInterval(load, 15_000)
    return () => { alive = false; clearInterval(t) }
  }, [sessionId])

  if (!git) return null

  return (
    <section className="mt-3 border-t border-line pt-3">
      <p className="m-0 text-label uppercase tracking-[0.06em] text-ink-secondary">git</p>
      {!git.reachable ? (
        <p className="m-0 mt-1 text-body-sm text-ink-secondary">
          git 상태를 읽지 못했습니다.
        </p>
      ) : (
        <>
          <p className="m-0 mt-1 text-body-sm text-foreground">
            <span className="font-mono text-mono-sm">{git.branch ?? '(브랜치 없음)'}</span>
            <span className="ml-1.5 text-ink-secondary">
              {git.changed > 0 ? `변경 ${git.changed}개` : '변경 없음'}
            </span>
          </p>
          {git.branch?.startsWith('agent/') && (
            <p className="m-0 mt-1 text-label text-ink-secondary">
              따로 떼어 둔 작업 사본입니다. 내 폴더는 건드리지 않습니다.
            </p>
          )}
          {git.commitMessage && (
            <div className="mt-2">
              <button
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(git.commitMessage ?? '')
                    setCopied(true)
                    setTimeout(() => setCopied(false), 1500)
                  } catch { /* 클립보드가 막혀 있으면 아래 원문을 직접 고르면 된다 */ }
                }}
                className="rounded-md border border-line px-2 py-0.5 text-label text-foreground hover:bg-inset"
              >
                {copied ? '복사했습니다' : '커밋 메시지 복사'}
              </button>
              <p className="m-0 mt-1 select-all font-mono text-mono-sm text-ink-secondary">{git.commitMessage}</p>
              {!git.issueKey && (
                <p className="m-0 mt-1 text-label text-ink-secondary">
                  이 세션이 가리키는 이슈가 없어 키를 넣지 못했습니다.
                </p>
              )}
            </div>
          )}
        </>
      )}
    </section>
  )
}

/**
 * 맥락이 창의 얼마를 먹는가 — **벽에 부딪히기 전에 보인다.**
 *
 * 세션을 열면 그 에픽의 팀 문서 전부와 하위 이슈 전부가 실린다. 에픽이 길어지면
 * 계속 커지고 어느 날 상한에 닿는다. 규칙은 「조용히 자르지 않는다」이므로 그날
 * 세션은 그냥 안 열린다 — 사용자에게는 「잘 쓰던 게 갑자기 안 된다」로 보이고,
 * 원인이 「에픽이 자란 것」이라는 걸 짐작할 방법이 없다.
 *
 * 숫자는 어림이다. 여기서 필요한 것은 정확한 토큰 수가 아니라 **거의 찼는가**다.
 */
/**
 * 실린 것 한 묶음 — 개수를 누르면 목록이 펴지고, 항목을 누르면 원문으로 간다.
 *
 * 기본은 접힌 상태다. 에픽에 이슈가 서른 개면 레일이 그걸로 가득 차고, 이 레일에서
 * 제일 자주 보는 것은 「지금 이 이슈」다 — 그걸 밀어내면 안 된다.
 */
/**
 * 심볼 찾기 · 영향 분석 — 색인이 선 뒤에만 뜬다.
 *
 * 두 물음을 한 자리에서 답한다: 「이 이름이 어디 있나」와 「고치면 어디가 흔들리나」.
 * 라우트는 둘 다 이미 있었고 부르는 화면만 없었다.
 */
function SymbolLookup({ sessionId }: { sessionId: string }) {
  const [q, setQ] = useState('')
  const [busy, setBusy] = useState(false)
  const [hits, setHits] = useState<Array<{ name: string; path?: string; line?: number; kind?: string }> | null>(null)
  const [impact, setImpact] = useState<{ symbol: string; definitions: unknown[]; usedBy: unknown[]; tests: unknown[] } | null>(null)
  const [err, setErr] = useState<string | null>(null)

  const find = async () => {
    if (!q.trim()) return
    setBusy(true); setErr(null); setImpact(null)
    try {
      const r = await api.get<{ symbols: Array<{ name: string; path?: string; line?: number; kind?: string }> }>(
        `/api/sessions/${sessionId}/index/symbols?name=${encodeURIComponent(q.trim())}`,
      )
      setHits(r.symbols ?? [])
    } catch (e) { setErr((e as ApiError).message) } finally { setBusy(false) }
  }

  const askImpact = async (name: string) => {
    setBusy(true); setErr(null)
    try {
      setImpact(await api.get(`/api/sessions/${sessionId}/index/impact?symbolName=${encodeURIComponent(name)}`))
    } catch (e) { setErr((e as ApiError).message) } finally { setBusy(false) }
  }

  return (
    <div className="mt-2">
      <div className="flex gap-1">
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') void find() }}
          placeholder="심볼 이름"
          aria-label="심볼 찾기"
          className="min-w-0 flex-1 rounded-md border border-line bg-canvas px-2 py-1 text-label text-foreground"
        />
        <button onClick={() => void find()} disabled={busy || !q.trim()} className="flex-none rounded-md border border-line px-2 py-1 text-label text-foreground hover:bg-inset disabled:opacity-60">
          찾기
        </button>
      </div>
      {err && <p className="m-0 mt-1 text-label text-danger">{err}</p>}

      {hits && hits.length === 0 && <p className="m-0 mt-1 text-label text-ink-secondary">그런 이름이 없습니다.</p>}
      {hits && hits.length > 0 && (
        <ul className="m-0 mt-1 max-h-40 list-none overflow-auto">
          {hits.slice(0, 20).map((h, i) => (
            <li key={`${h.path}-${h.line}-${i}`} className="flex items-center gap-1.5 py-0.5 text-label">
              <span className="truncate text-foreground">{h.name}</span>
              <span className="min-w-0 flex-1 truncate font-mono text-mono-sm text-ink-secondary">{h.path}{h.line ? `:${h.line}` : ''}</span>
              <button onClick={() => void askImpact(h.name)} className="flex-none rounded text-ink-secondary hover:text-foreground hover:underline">영향</button>
            </li>
          ))}
        </ul>
      )}

      {impact && (
        <p className="m-0 mt-1 text-label text-ink-secondary">
          <b className="text-foreground">{impact.symbol}</b> — 정의 {impact.definitions.length} · 쓰는 곳 {impact.usedBy.length} · 테스트 {impact.tests.length}
        </p>
      )}
    </div>
  )
}

/**
 * 저장소를 열어 보는 자리 (F-07 ②).
 *
 * 흐름은 「열어본 파일이 가운데에 탭으로 뜸 — **무엇을 보고 판단했는지가 보임**」을
 * 요구했다. 라우트(`tree`·`file`)는 있었고 여는 자리가 없어서, 사람은 AI 가 무엇을
 * 읽었는지 확인하려면 편집기를 따로 켜야 했다. 그러면 「붙여넣지 않는다」가
 * 반쯤 무너진다.
 *
 * 목록은 접어 두고 누른 것만 편다 — 저장소가 수천 개 파일이면 왼쪽이 그걸로 찬다.
 */
function FilesPane({ sessionId }: { sessionId: string }) {
  const [tree, setTree] = useState<string[] | null>(null)
  const [open, setOpen] = useState<{ path: string; text: string } | null>(null)
  const [q, setQ] = useState('')
  const [err, setErr] = useState<string | null>(null)

  useEffect(() => {
    void api.get<{ tree?: Array<{ path: string }> | string[] }>(`/api/sessions/${sessionId}/tree`)
      .then((r) => {
        const list = Array.isArray(r) ? r : r.tree ?? []
        setTree(list.map((x) => (typeof x === 'string' ? x : x.path)))
      })
      .catch((e) => setErr((e as ApiError).message))
  }, [sessionId])

  const shown = (tree ?? []).filter((p) => !q.trim() || p.toLowerCase().includes(q.trim().toLowerCase())).slice(0, 400)

  return (
    <div className="flex min-h-0 flex-1">
      <div className="flex w-72 flex-none flex-col border-r border-line">
        <div className="flex-none border-b border-line p-2">
          <input
            value={q} onChange={(e) => setQ(e.target.value)} placeholder="경로로 좁히기"
            aria-label="파일 좁히기"
            className="w-full rounded-md border border-line bg-canvas px-2 py-1 text-label text-foreground"
          />
        </div>
        <div className="min-h-0 flex-1 overflow-auto p-1">
          {err && <p className="m-0 p-2 text-body-sm text-danger">{err}</p>}
          {!tree && !err && <p className="m-0 p-2 text-body-sm text-ink-secondary">불러오는 중입니다.</p>}
          {tree?.length === 0 && <p className="m-0 p-2 text-body-sm text-ink-secondary">앱이 붙어 있지 않거나 승인된 폴더가 없습니다.</p>}
          <ul className="m-0 list-none">
            {shown.map((path) => (
              <li key={path}>
                <button
                  onClick={async () => {
                    setErr(null)
                    try {
                      const r = await api.get<{ text?: string; content?: string }>(`/api/sessions/${sessionId}/file?path=${encodeURIComponent(path)}`)
                      setOpen({ path, text: r.text ?? r.content ?? '' })
                    } catch (e) { setErr((e as ApiError).message) }
                  }}
                  className={cn(
                    'block w-full truncate rounded px-2 py-0.5 text-left font-mono text-mono-sm hover:bg-inset',
                    open?.path === path ? 'bg-inset text-foreground' : 'text-ink-secondary',
                  )}
                >
                  {path}
                </button>
              </li>
            ))}
          </ul>
          {(tree?.length ?? 0) > shown.length && (
            <p className="m-0 p-2 text-label text-ink-secondary">{(tree?.length ?? 0) - shown.length}개 더 있습니다 — 경로로 좁히세요.</p>
          )}
        </div>
      </div>

      <div className="min-h-0 min-w-0 flex-1 overflow-auto">
        {open
          ? (
            <>
              <p className="sticky top-0 m-0 border-b border-line bg-panel px-3 py-1.5 font-mono text-mono-sm text-ink-secondary">{open.path}</p>
              <pre className="m-0 whitespace-pre-wrap break-words p-3 font-mono text-mono-sm text-foreground">{open.text}</pre>
            </>
          )
          : <p className="m-0 p-4 text-body-sm text-ink-secondary">왼쪽에서 파일을 고르면 여기 펼쳐집니다. 읽기 전용입니다.</p>}
      </div>
    </div>
  )
}

/**
 * 저장소 뼈대 — 「어디부터 볼까」 (§4.1).
 *
 * 색인 패널이 「저장소 뼈대는 색인 후 열립니다」라고 적어 두고 **여는 자리를 안
 * 뒀다.** 라우트는 있었고 AI 만 `repo_map` 도구로 썼다 — 사람은 같은 질문을 할
 * 자리가 없었다.
 */
/** 심볼은 **객체로 온다** — 문자열로 알고 `join` 해서 `[object Object]` 가 줄줄이 찍혔다. */
interface RepoMapFile {
  path: string
  score?: number
  symbols?: Array<{ name: string; kind: string; line: number }>
}

function RepoMap({ sessionId }: { sessionId: string }) {
  const [open, setOpen] = useState(false)
  const [rows, setRows] = useState<RepoMapFile[] | null>(null)
  const [err, setErr] = useState<string | null>(null)

  const load = async () => {
    setErr(null)
    try {
      const r = await api.get<{ files?: RepoMapFile[] }>(`/api/sessions/${sessionId}/repo-map`)
      setRows(r.files ?? [])
    } catch (e) { setErr((e as ApiError).message) }
  }

  return (
    <div className="mt-2">
      <button
        onClick={() => { setOpen((v) => !v); if (!rows) void load() }}
        aria-expanded={open}
        className="rounded-md border border-line px-2 py-0.5 text-label text-ink-secondary hover:bg-inset hover:text-foreground"
      >
        저장소 뼈대 {open ? '접기' : '보기'}
      </button>
      {err && <p className="m-0 mt-1 text-label text-danger">{err}</p>}
      {open && rows && rows.length === 0 && <p className="m-0 mt-1 text-label text-ink-secondary">뼈대를 뽑지 못했습니다.</p>}
      {open && rows && rows.length > 0 && (
        <ul className="m-0 mt-1 max-h-48 list-none overflow-auto">
          {rows.slice(0, 30).map((f) => (
            <li key={f.path} className="py-0.5">
              <p className="m-0 truncate font-mono text-mono-sm text-foreground">{f.path}</p>
              {f.symbols && f.symbols.length > 0 && (
                <p className="m-0 truncate text-label text-ink-secondary">{f.symbols.slice(0, 6).map((sym) => sym.name).join(' · ')}</p>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function ContextGroup({ label, items }: { label: string; items: ContextRef[] }) {
  const [open, setOpen] = useState(false)
  const openable = items.some((i) => i.link)

  if (items.length === 0 || !openable) return <li>{label} {items.length}</li>

  return (
    <li>
      <button
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="rounded px-0 text-body-sm text-foreground hover:underline"
      >
        {label} {items.length}
        <span aria-hidden="true" className="ml-1 text-ink-secondary">{open ? '▾' : '▸'}</span>
      </button>
      {open && (
        <ul className="m-0 mb-1 ml-2 mt-0.5 list-none border-l border-line pl-2">
          {items.map((i) => (
            <li key={i.id} className="truncate py-0.5">
              {i.link
                ? (
                  <a href={i.link} className="text-label text-ink-secondary no-underline hover:text-foreground hover:underline">
                    {i.key ? <span className="font-mono">{i.key} </span> : null}
                    {i.title ?? i.id}
                  </a>
                )
                : <span className="text-label text-ink-secondary">{i.title ?? i.id}</span>}
            </li>
          ))}
        </ul>
      )}
    </li>
  )
}

function ContextBudget({ budget }: { budget: NonNullable<Context['budget']> }) {
  const pct = Math.min(100, Math.round((budget.used / budget.limit) * 100))
  const tone =
    budget.level === 'full' ? 'text-danger' : budget.level === 'near' ? 'text-accent' : 'text-ink-secondary'

  return (
    <div className="mt-2">
      <div className="flex items-center gap-1.5">
        <span className={cn('font-mono text-mono-sm', tone)}>{pct}%</span>
        <span className="text-label text-ink-secondary">
          {(budget.used / 1000).toFixed(0)}k / {(budget.limit / 1000).toFixed(0)}k 토큰 (어림)
        </span>
      </div>
      {/* 2px 막대는 색만 있는 신호라 위 숫자가 같은 말을 한다 — 색 단독 전달 금지 */}
      <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-inset" aria-hidden="true">
        <div
          className={cn(
            'h-full',
            budget.level === 'full' ? 'bg-danger' : budget.level === 'near' ? 'bg-accent' : 'bg-success',
          )}
          style={{ width: `${pct}%` }}
        />
      </div>
      {budget.level !== 'ok' && (
        <p className="m-0 mt-1 text-label text-ink-secondary">
          {budget.level === 'full'
            ? '거의 찼습니다. 에픽에서 끝난 이슈를 정리하거나 에픽을 쪼개세요.'
            : `문서 ${budget.docs}건 · 이슈 ${budget.issues}건이 실려 있습니다. 에픽이 더 자라면 상한에 닿습니다.`}
        </p>
      )}
    </div>
  )
}

/* ═══ 공유 브라우저 ═════════════════════════════════════════
 *
 * 크로미움 화면은 **renderer 위에 얹히는 네이티브 면**이다. 그래서 여기서 그리는
 * 것은 «브라우저» 가 아니라 **브라우저가 앉을 자리**와 그 둘레의 손잡이뿐이다.
 * 자리는 아래 `slot` 의 실제 좌표를 재서 main 에 알려 주고, 탭을 떠나면 감춘다 —
 * 안 감추면 다른 화면 위에 웹페이지가 계속 떠 있다.
 *
 * 승인은 여기에 있다. **넘기기 버튼이 이 기능의 승인 파이프라인이다**(A-6) —
 * 사람이 누르기 전까지 AI 는 주소조차 읽지 못한다.
 */

function BrowserPane() {
  /**
   * 다리가 **있는 것과 이 기능을 아는 것은 다른 이야기다.**
   *
   * 화면(SPA)과 데스크탑 껍데기는 따로 갱신된다 — 개발 중에는 Vite 가 화면만 갈아
   * 끼우고 main·preload 는 앱을 다시 띄워야 바뀌며, 배포판에서는 사람이 앱을
   * 업데이트하기 전까지 옛 껍데기에 새 화면이 붙는다. 그 상태에서 `browserState()`
   * 를 그냥 부르면 **TypeError 가 effect 안에서 터져 화면 전체가 내려간다** —
   * 증상은 「코딩 세션에 못 들어간다」로 보이고, 원인은 어디에도 안 적힌다.
   */
  const bridge = desktop()
  const pane = bridge && typeof bridge.browserOpen === 'function' ? bridge : null
  const slot = useRef<HTMLDivElement>(null)
  const [state, setState] = useState<BrowserPaneState | null>(null)
  const [draft, setDraft] = useState('')
  const [editing, setEditing] = useState(false)
  const [activity, setActivity] = useState<BrowserPaneActivity[]>([])
  const [note, setNote] = useState<string | null>(null)

  /** 자리를 재서 알린다. 창 크기·레일 접기·탭 이동 — 무엇이든 바뀌면 다시 잰다. */
  const report = useCallback(() => {
    const el = slot.current
    if (!pane || !el) return
    const r = el.getBoundingClientRect()
    if (r.width < 2 || r.height < 2) return
    void pane.browserSetBounds({ x: r.left, y: r.top, width: r.width, height: r.height })
  }, [pane])

  useEffect(() => {
    if (!pane) return
    const el = slot.current
    if (!el) return
    report()
    const ro = new ResizeObserver(report)
    ro.observe(el)
    window.addEventListener('resize', report)
    return () => {
      ro.disconnect()
      window.removeEventListener('resize', report)
      // 이 탭을 떠난다 — 네이티브 면을 내려야 대화가 다시 보인다.
      void pane.browserSetBounds(null)
    }
  }, [pane, report])

  useEffect(() => {
    if (!pane) return
    void pane.browserState().then(setState)
    const offState = pane.onBrowserState((s) => {
      setState(s)
      // 열린 직후에는 자리를 아직 모른다 — 상태가 올 때마다 한 번 더 알린다.
      report()
    })
    const offActivity = pane.onBrowserActivity((a) => setActivity((prev) => [...prev, a].slice(-40)))
    return () => { offState(); offActivity() }
  }, [pane, report])

  // 주소창은 사람이 고치는 동안에는 건드리지 않는다 — 치는 중에 값이 되돌아가면 못 친다.
  useEffect(() => {
    if (!editing) setDraft(state?.url ?? '')
  }, [state?.url, editing])

  /**
   * 웹으로 열었으면 **없는 기능이다.** 비활성 버튼을 보여 주지 않는다 —
   * 연동이 없으면 컨트롤을 렌더하지 않는 것이 이 제품의 규칙이다(A-17).
   */
  if (!pane) {
    return (
      <div className="min-h-0 flex-1 overflow-auto px-4 py-4">
        <div className="mx-auto mt-16 max-w-md rounded-xl border border-line bg-panel p-5 text-center">
          <p className="m-0 text-body-sm text-foreground">
            {bridge ? '이 앱은 공유 브라우저를 모릅니다.' : '공유 브라우저는 데스크탑 앱에서만 열립니다.'}
          </p>
          <p className="m-0 mt-1.5 text-label text-ink-secondary">
            {bridge
              ? '앱을 다시 띄우면 이 자리에 브라우저가 뜹니다.'
              : '브라우저는 이 컴퓨터에서 뜹니다.'}
          </p>
        </div>
      </div>
    )
  }

  const open = async (raw: string) => {
    const url = raw.trim()
    if (!url) return
    setNote(null)
    try {
      setState(await pane.browserOpen(url))
      setEditing(false)
      report()
    } catch (e) { setNote(e instanceof Error ? e.message : String(e)) }
  }

  const granted = state?.granted === true
  const blockedRecently = activity.filter((a) => a.blocked).slice(-1)[0]

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      {/* 주소줄 — 사람의 손. AI 는 이 줄을 못 만진다. */}
      <div className="flex flex-none items-center gap-1.5 border-b border-line bg-panel px-3 py-2">
        {(['back', 'forward', 'reload'] as const).map((where) => (
          <button
            key={where}
            onClick={() => void pane.browserGo(where)}
            disabled={where === 'back' ? !state?.canGoBack : where === 'forward' ? !state?.canGoForward : !state?.open}
            className="rounded-md border border-line px-2 py-1 text-label text-foreground hover:bg-inset disabled:opacity-40"
          >
            {where === 'back' ? '뒤로' : where === 'forward' ? '앞으로' : '새로고침'}
          </button>
        ))}
        <input
          value={draft}
          onChange={(e) => { setDraft(e.target.value); setEditing(true) }}
          onBlur={() => setEditing(false)}
          onKeyDown={(e) => { if (e.key === 'Enter') void open(draft) }}
          placeholder="주소를 입력하고 Enter — 예: localhost:5173"
          aria-label="주소"
          className="min-w-0 flex-1 rounded-md border border-line bg-canvas px-2.5 py-1.5 font-mono text-mono-sm text-foreground"
        />
        {state?.open && (
          <button
            onClick={() => { void pane.browserClose(); setActivity([]) }}
            className="rounded-md border border-line px-2 py-1 text-label text-foreground hover:bg-inset"
          >
            닫기
          </button>
        )}
      </div>

      {/* 넘기기 — **이 줄이 승인이다.** 무엇을 넘기는지 오리진을 그대로 보여 준다. */}
      <div className={cn(
        'flex flex-none items-center gap-2 border-b px-3 py-2',
        granted ? 'border-ai-line bg-ai-surface' : 'border-line bg-panel',
      )}>
        <Icon paths={granted ? icons.check : icons.info} size={13} className={cn('flex-none', granted ? 'text-accent' : 'text-ink-secondary')} />
        <p className="m-0 min-w-0 flex-1 text-label text-foreground">
          {!state?.open
            ? '내 컴퓨터 주소(localhost)는 AI 가 직접 엽니다.'
            : state.auto
            ? <>내 컴퓨터입니다 — <span className="font-mono text-mono-sm font-semibold">{state.origin}</span> 는 넘기기 없이 AI 가 읽고 조작합니다.</>
            : granted
            ? <>이 세션이 <span className="font-mono text-mono-sm font-semibold">{state.origin}</span> 를 읽고 조작할 수 있습니다.</>
            : <>AI 는 아직 이 페이지를 보지 못합니다 — <span className="font-mono text-mono-sm">{state.origin}</span> 를 넘겨야 주소부터 보입니다.</>}
        </p>
        {/*
          루프백은 «거둘» 수 없다 — 자기 컴퓨터라서 열린 것이지 사람이 넘겨서가 아니다.
          그래도 버튼을 그리면 눌러도 아무 일이 없고, 그건 사람에게 「고장」으로 읽힌다.
        */}
        {state?.open && !state.auto && (
          <button
            // 화면이 보여 주던 오리진을 같이 보낸다 — 읽는 사이 페이지가 옮겨 갔으면 앱이 넘기지 않는다
            onClick={async () => setState(await pane.browserGrant(!granted, state.origin))}
            className={cn(
              'flex-none rounded-md px-2.5 py-1 text-label font-semibold',
              granted ? 'border border-line text-foreground hover:bg-inset' : 'bg-accent text-accent-fg hover:bg-accent-hover',
            )}
          >
            {granted ? '넘기기 거두기' : 'AI에 넘기기'}
          </button>
        )}
        {granted && (
          <label className="flex flex-none items-center gap-1.5 text-label text-ink-secondary">
            <input
              type="checkbox"
              checked={state?.evalAllowed === true}
              onChange={async (e) => setState(await pane.browserAllowEval(e.target.checked, state?.origin ?? null))}
            />
            값·스크립트 허용
          </label>
        )}
      </div>

      {note && <p className="m-0 flex-none border-b border-line bg-danger-surface px-3 py-2 text-body-sm text-danger">{note}</p>}
      {blockedRecently && (
        <p className="m-0 flex-none border-b border-line bg-warning-surface px-3 py-2 text-label text-warning">
          AI 가 «{blockedRecently.blocked}» 에서 멈췄습니다 — 위 스위치를 켜 주면 이어서 합니다.
          {blockedRecently.detail ? ` (${blockedRecently.detail})` : ''}
        </p>
      )}

      {/*
        브라우저가 앉을 자리. **비어 있는 것이 정상이다** — 네이티브 면이 이 위를 덮는다.
        안 열렸을 때만 안내가 보인다.
      */}
      <div ref={slot} className="relative min-h-0 min-w-0 flex-1 bg-canvas">
        {!state?.open && (
          <div className="absolute inset-0 grid place-items-center px-6 text-center">
            <div className="max-w-md">
              <p className="m-0 text-body-sm text-foreground">브라우저가 열려 있지 않습니다.</p>
              <p className="m-0 mt-1.5 text-label text-ink-secondary">
                내 컴퓨터에서 도는 주소(localhost)는 <strong className="font-semibold text-foreground">AI 가 스스로 엽니다</strong> —
                «방금 만든 화면 봐 줘»라고 하면 됩니다. 바깥 주소는 여기서 열고 넘기세요.
              </p>
            </div>
          </div>
        )}
      </div>

      {/* AI 가 방금 한 일. 대화 쪽 타임라인과 별개로, **창 옆에** 있어야 하는 줄이다. */}
      {activity.length > 0 && (
        <div className="max-h-28 flex-none overflow-y-auto border-t border-line bg-panel px-3 py-2">
          {activity.slice().reverse().map((a, i) => (
            <p key={`${a.at}-${i}`} className="m-0 flex gap-2 text-label text-ink-secondary">
              <span className="flex-none font-mono text-mono-sm">{new Date(a.at).toLocaleTimeString()}</span>
              <span className={cn('flex-none font-semibold', a.blocked ? 'text-warning' : 'text-foreground')}>{a.action}</span>
              <span className="min-w-0 truncate">{a.detail ?? ''}</span>
            </p>
          ))}
        </div>
      )}
    </div>
  )
}
