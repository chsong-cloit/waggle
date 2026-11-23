import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { GROUND_KIND_LABEL, RUN_STATE_LABEL, STEP_STATE_LABEL, runReasonLabel } from '@waggle/contracts'
import { api, ApiError, errorText, renameDocSession } from '@/lib/api'
import { cn } from '@/lib/cn'
import { useStream } from '@/lib/use-stream'
import { useStickToBottom } from '@/lib/stick-to-bottom'
import { useSlashSkills } from '@/components/slash-skills'
import { Icon, icons } from '@/components/icon'
import { CopyButton, OfflineNotice } from '@/components/primitives'
import { Markdown } from '@/components/markdown'
import { AttachmentDigestBody, DigestState, usePendingDigests, type AttachmentDigestRow } from '@/components/attachment-digest'
import { DocPins } from '@/components/doc-pins'
import { DocReport } from '@/components/doc-report'
import {
  Composer, ComposerButton, ConversationScroll, Elapsed, HeadChip, MainMessage, MenuButton, NoEpics,
  NoticeLine, PaneSection, PaneToggles, Picker, RunTag, SessionFrame, SessionHead, SessionLayout,
  SessionList, SessionRow, SidePane, StartScreen, readSessionParam, titleFrom, usePane, useTurnRuns,
  writeSessionParam, type EpicRow, type RunArtifact, type RunDetail, type RunStep,
} from '@/components/session-frame'

/**
 * `doc-session` — 문서 세션. 기획서 `docs-v2/06-screens/doc-session.md`.
 *
 * 배치는 Claude 데스크톱 앱 Cowork 와 같다 — **왼쪽은 세션만** · 가운데 대화와 입력 · 오른쪽에
 * 진행·결과물·맥락 판 하나. 전에는 왼쪽 목록에 «공통 스킬 전부 → 내 스킬 전부 → 내 세션»이 차례로
 * 붙어 있어, 스킬이 많으면 **어떤 세션이 있는지조차 안 보였다.** 스킬은 시작 화면 바로가기(최대 6)와
 * 입력의 `/` 메뉴로 부른다.
 *
 * 코딩 세션과 갈라지는 지점 하나 — **로컬 폴더를 한 번도 묻지 않는다.** 여기서 도는 것은 글이다.
 * 코드를 돌려야 하면 격리된 곳에서 돌리고 쓴 코드를 보여 준다. 결과만 주고 과정을 감추지 않는다.
 */

interface SessionItem {
  id: string; title: string; kind: string; closedAt: string | null; createdAt: string
  running?: boolean
  /** 서버가 곧 내려 준다 — 없으면 행에 에픽 이름을 그리지 않는다. */
  epicId?: string | null
  epicTitle?: string | null
}
interface Turn {
  id: string; seq: number; input: string; runId: string | null; state: string; createdAt: string
  /** 도는 턴의 지금까지 쓰인 답 글 — 서버가 흘려 쓴다. 없으면 끝날 때 한 번에 뜬다. */
  draft?: string | null
}
interface SessionDetail {
  id: string; title: string; kind: string; closedAt: string | null; epicId: string | null
  turns: Turn[]
  /** 코드 저장소도 읽기(R-140) — 켰나 · 이 프로젝트에 연결된 저장소(없으면 그 절을 그리지 않는다). */
  readCode?: boolean
  codeRepos?: string[]
}
/** 시작 화면에서 보낸 첫 말 — 세션이 생긴 뒤 그 세션 화면이 이어서 보낸다. */
interface Kickoff { sessionId: string; input: string; files: File[] }

type DocPane = 'progress' | 'results' | 'context'
const PANES: ReadonlyArray<{ id: DocPane; label: string }> = [
  { id: 'progress', label: '진행' },
  { id: 'results', label: '결과물' },
  { id: 'context', label: '맥락' },
]
const PANE_IDS = PANES.map((p) => p.id)
const SCREEN = 'doc-session'
const OPEN_RUN = new Set(['queued', 'running'])

export function DocSession() {
  const [sessions, setSessions] = useState<SessionItem[] | null>(null)
  const [epics, setEpics] = useState<EpicRow[] | null>(null)
  const [openId, setOpenId] = useState<string | null>(readSessionParam)
  /** «새 세션»을 눌렀다 — 목록이 오기 전이어도 시작 화면을 세운다. */
  const [starting, setStarting] = useState(false)
  const [kickoff, setKickoff] = useState<Kickoff | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const [offline, setOffline] = useState(false)
  /**
   * 주소가 세션을 가리키지 않으면 **처음 한 번만** 최근 세션을 연다.
   * 목록을 다시 받을 때마다 열면, «새 세션»으로 시작 화면을 띄워 둔 사이 폴링이 엉뚱한 세션을 연다.
   */
  const auto = useRef(readSessionParam() === null)

  const load = useCallback(async () => {
    try {
      const list = await api.get<SessionItem[]>('/api/doc-sessions')
      setSessions(list)
      setOffline(false); setFailed(null)
      if (auto.current) {
        auto.current = false
        const first = list.find((s) => !s.closedAt)
        if (first) setOpenId((cur) => cur ?? first.id)
      }
    } catch (e) {
      const err = e as ApiError
      setOffline(err.isOffline); setFailed(errorText(err))
    }
  }, [])

  useEffect(() => { void load() }, [load])
  useEffect(() => { void api.get<EpicRow[]>('/api/epics').then(setEpics).catch(() => setEpics([])) }, [])

  // 도는 세션이 있으면 목록도 따라간다(다른 세션의 표식). 다 끝나면 멈춘다.
  const anyRunning = (sessions ?? []).some((x) => x.running)
  useEffect(() => {
    if (!anyRunning) return
    const t = setInterval(() => void load(), 6000)
    return () => clearInterval(t)
  }, [anyRunning, load])
  // 턴이 끝나면 폴링을 기다리지 않고 바로 따라온다.
  useStream(['session'], () => { void load() })

  useEffect(() => { writeSessionParam(SCREEN, openId) }, [openId])

  const open = (id: string | null) => { auto.current = false; setOpenId(id); setStarting(id === null) }

  const epicName = (s: { epicId?: string | null; epicTitle?: string | null }) =>
    s.epicTitle ?? (s.epicId ? epics?.find((e) => e.id === s.epicId)?.title ?? null : null)

  /** 첫 말을 보내는 순간 세션이 생긴다 — 이름은 첫 말로 정한다. */
  const start = async (epicId: string, input: string, files: File[]) => {
    const s = await api.post<{ id: string }>('/api/doc-sessions', { epicId, title: titleFrom(input) })
    setKickoff({ sessionId: s.id, input, files })
    open(s.id)
    void load()
  }

  const row = sessions?.find((s) => s.id === openId) ?? null

  return (
    <SessionFrame
      banner={offline ? <OfflineNotice /> : null}
      list={(
        <SessionList heading="내 세션" newLabel="새 세션" onNew={() => open(null)} newActive={!openId} newDisabled={offline}>
          {sessions === null
            ? <p className="m-0 px-3 py-1 text-body-sm text-ink-secondary">{failed && !offline ? failed : '불러오는 중입니다.'}</p>
            : sessions.length === 0
              ? <p className="m-0 px-3 py-1 text-body-sm text-ink-secondary">아직 없습니다.</p>
              : sessions.map((s) => (
                <SessionRow
                  key={s.id}
                  title={s.title}
                  sub={epicName(s)}
                  running={!!s.running}
                  runningText="도는 중 "
                  closed={!!s.closedAt}
                  on={openId === s.id}
                  onOpen={() => open(s.id)}
                />
              ))}
        </SessionList>
      )}
    >
      {openId
        ? (
          <SessionView
            key={openId}
            sessionId={openId}
            epicTitle={row ? epicName(row) : null}
            epics={epics}
            offline={offline}
            kickoff={kickoff?.sessionId === openId ? kickoff : null}
            onKickoffDone={() => setKickoff(null)}
            onChanged={() => void load()}
          />
        )
        // 목록이 오기 전에는 시작 화면을 세우지 않는다 — 곧 최근 세션이 열리면 화면이 한 번 튄다.
        : starting || sessions !== null
          ? <DocStart epics={epics} offline={offline} onStart={start} />
          : <MainMessage>{failed && !offline ? failed : '불러오는 중입니다.'}</MainMessage>}
    </SessionFrame>
  )
}

// ────────────────────────── 시작 화면 ──────────────────────────

/**
 * «무엇을 만들까요?» — 모달 없이 대화 자리에 선다.
 * 스킬 바로가기는 **내 것 먼저, 그다음 공통, 최대 6개.** 누르면 입력에 `/이름 ` 이 들어간다.
 */
function DocStart({
  epics, offline, onStart,
}: { epics: EpicRow[] | null; offline: boolean; onStart: (epicId: string, input: string, files: File[]) => Promise<void> }) {
  const [epicId, setEpicId] = useState('')
  const [input, setInput] = useState('')
  const [files, setFiles] = useState<File[]>([])
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const slash = useSlashSkills({ input, setInput })
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => { if (!epicId && epics?.[0]) setEpicId(epics[0].id) }, [epics, epicId])

  const shortcuts = [...slash.skills.filter((s) => !s.published), ...slash.skills.filter((s) => s.published)].slice(0, 6)
  const epic = epics?.find((e) => e.id === epicId)

  const insert = (name: string) => {
    // 쓰던 글이 있으면 지우지 않고 다음 줄로 내린다 — 서버는 `/이름` 다음 줄부터를 요청으로 읽는다.
    setInput((cur) => (cur.trim() ? `/${name}\n${cur}` : `/${name} `))
    box.current?.querySelector('textarea')?.focus()
  }

  const send = async () => {
    if (!input.trim() || !epicId || busy || offline) return
    setBusy(true); setErr(null)
    try { await onStart(epicId, input.trim(), files) }
    catch (e) { setErr(errorText(e)); setBusy(false) }
  }

  return (
    <StartScreen ariaLabel="새 문서 세션" title="무엇을 만들까요?" lead="세션은 에픽 하나를 맥락으로 씁니다.">
      {epics === null
        ? <p className="m-0 text-center text-body-sm text-ink-secondary">불러오는 중입니다.</p>
        : epics.length === 0
          ? <NoEpics />
          : (
            <>
              {err && <NoticeLine tone="error">{err}</NoticeLine>}
              <Composer
                bare
                autoFocus
                boxRef={box}
                value={input}
                onChange={setInput}
                onSubmit={() => void send()}
                disabled={offline}
                placeholder="무엇을 만들지 입력하세요. / 로 스킬"
                slash={slash}
                top={(
                  <Picker
                    label="에픽"
                    // 보이는 글이 «에픽 · …» 로 이미 이름을 말한다 — 낭독이 «에픽 에픽 · …» 이 되지 않게
                    hideLabel
                    placement="down"
                    display={<>에픽: {epic?.title ?? ''}</>}
                    options={epics.map((e) => ({ key: e.id, value: e.id, label: e.title, selected: e.id === epicId }))}
                    onPick={(v) => setEpicId(v)}
                  />
                )}
                left={(
                  <>
                    <UploadButton disabled={offline || busy} onFile={(f) => setFiles((cur) => [...cur, f])} />
                    {files.map((f, i) => (
                      <span key={`${f.name}-${i}`} className="inline-flex items-center gap-1 rounded-sm border border-line bg-inset px-1.5 py-0.5 text-label text-foreground">
                        <span className="max-w-[12rem] truncate font-mono text-mono-sm">{f.name}</span>
                        <span className="text-ink-secondary">{Math.max(1, Math.round(f.size / 1024))}KB</span>
                        <button
                          type="button"
                          onClick={() => setFiles((cur) => cur.filter((_, j) => j !== i))}
                          aria-label={`${f.name} 빼기`}
                          className="rounded text-ink-secondary hover:text-foreground"
                        >
                          ×
                        </button>
                      </span>
                    ))}
                  </>
                )}
                right={(
                  <ComposerButton kind="primary" onClick={() => void send()} disabled={offline || busy || !input.trim() || !epicId}>
                    {busy ? '보내는 중' : '보내기'}
                  </ComposerButton>
                )}
                hint="엔터로 보냅니다. 줄바꿈은 Shift+Enter"
              />
              {shortcuts.length > 0 && (
                <div className="flex flex-wrap items-center gap-2">
                  {shortcuts.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => insert(s.name)}
                      title={s.descript || undefined}
                      className="rounded-sm border border-line-mid bg-card px-2 py-1 font-mono text-mono-sm text-ink-secondary hover:bg-inset hover:text-foreground"
                    >
                      /{s.name}
                    </button>
                  ))}
                  <a href="#/skills" className="text-label text-accent-on-surface no-underline hover:underline">스킬 전체 보기</a>
                </div>
              )}
            </>
          )}
    </StartScreen>
  )
}

/** 파일 올리기 — 눌러서 고른다(키보드로도 닿는 버튼). 글자가 없으면 `+` 하나. */
function UploadButton({
  disabled, busy, onFile, children,
}: { disabled?: boolean; busy?: boolean; onFile: (f: File) => void | Promise<unknown>; children?: ReactNode }) {
  const ref = useRef<HTMLInputElement>(null)
  return (
    <>
      <button
        type="button"
        onClick={() => ref.current?.click()}
        disabled={disabled || busy}
        aria-label={children ? undefined : busy ? '올리는 중' : '파일 올리기'}
        className={cn(
          'flex-none rounded-sm border border-line-mid text-label text-ink-secondary hover:bg-inset hover:text-foreground disabled:opacity-60',
          children ? 'self-start px-2 py-0.5' : 'flex size-7 items-center justify-center',
        )}
      >
        {children ?? <span aria-hidden="true">+</span>}
      </button>
      <input
        ref={ref}
        type="file"
        className="hidden"
        tabIndex={-1}
        onChange={(e) => { const f = e.target.files?.[0]; if (f) void onFile(f); e.target.value = '' }}
      />
    </>
  )
}

// ────────────────────────── 세션 한 장 ──────────────────────────

function SessionView({
  sessionId, epicTitle, epics, offline, kickoff, onKickoffDone, onChanged,
}: {
  sessionId: string
  epicTitle: string | null
  epics: EpicRow[] | null
  offline: boolean
  kickoff: Kickoff | null
  onKickoffDone: () => void
  onChanged: () => void
}) {
  const [session, setSession] = useState<SessionDetail | null>(null)
  const [missing, setMissing] = useState(false)
  const [input, setInput] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [stopping, setStopping] = useState(false)
  const [pane, setPane] = usePane<DocPane>('waggle-doc-pane', PANE_IDS, 'progress')
  /** 이 화면에서 개인 문서로 저장한 답 — 산출물 id → 문서 id(«문서 열기»가 간다). */
  const [saved, setSaved] = useState<Record<string, string>>({})
  const scroll = useStickToBottom<HTMLDivElement, HTMLDivElement>()
  const slash = useSlashSkills({ input, setInput })
  const data = useDataFiles(sessionId, setError)

  /**
   * 읽기 순번 — **늦게 온 옛 응답은 버린다.** 읽기는 여러 길로 겹쳐 나간다(StrictMode 의 첫 읽기 두 번 ·
   * 도는 동안 1초 · 이벤트 스트림 · 누른 뒤). 순서 보장이 없어서, 앞서 나간 읽기가 늦게 오면
   * 방금 바꾼 것(이름·닫기)을 옛 값으로 덮었다. 가장 나중에 건 읽기의 답만 그린다.
   */
  const loadSeq = useRef(0)
  const load = useCallback(async () => {
    const mine = ++loadSeq.current
    try {
      const s = await api.get<SessionDetail>(`/api/doc-sessions/${sessionId}`)
      if (mine !== loadSeq.current) return
      setSession(s)
      setMissing(false)
    } catch (e) {
      if (mine !== loadSeq.current) return
      const err = e as ApiError
      // 남의 세션 id 로 들어왔다 — 있는지 없는지를 가르지 않는다.
      if (err.status === 403 || err.status === 404) setMissing(true)
      else setError(errorText(err))
    }
  }, [sessionId])

  useEffect(() => { void load() }, [load])
  useStream(['session'], () => { void load() })

  /** 위가 옛날, 아래가 방금 — 서버는 `seq: 'desc'` 로 주므로 화면이 정렬한다. */
  const turns = useMemo(() => [...(session?.turns ?? [])].sort((a, b) => a.seq - b.seq), [session])
  const runningTurn = turns.find((t) => t.state === 'running') ?? null
  const running = runningTurn !== null

  /**
   * **도는 동안 1초마다 다시 읽는다** — 진행 판의 단계가 하나씩 늘고, 답이 쓰이는 대로 보이게.
   * 끝나면 멈춘다. 앞 요청이 끝난 뒤에 다음을 건다 — 느린 서버 위에 요청이 쌓이지 않게.
   */
  useEffect(() => {
    if (!running) return
    let alive = true
    let t: ReturnType<typeof setTimeout> | undefined
    const tick = async () => { await load(); if (alive) t = setTimeout(tick, 1000) }
    t = setTimeout(tick, 1000)
    return () => { alive = false; if (t) clearTimeout(t) }
  }, [running, load])

  const { runs, reload } = useTurnRuns(turns, { interval: 1000, onSettled: onChanged })

  /** 시작 화면에서 보낸 첫 말 — 파일을 먼저 올리고 첫 턴을 보낸다. 한 번만. */
  const kicked = useRef(false)
  /** 시작 화면에서 넘어왔으면 입력 칸에 커서를 둔다 — 키보드만으로 이어서 답을 다루게. */
  const focusOnLoad = useRef(kickoff !== null)
  useEffect(() => {
    if (!kickoff || kicked.current) return
    kicked.current = true
    onKickoffDone()
    void (async () => {
      setBusy(true)
      try {
        for (const f of kickoff.files) await uploadData(sessionId, f)
        if (kickoff.files.length > 0) await data.load()
        await api.post(`/api/doc-sessions/${sessionId}/turns`, { input: kickoff.input })
        await load()
        onChanged()
        scroll.toBottom()
      } catch (e) {
        setError(errorText(e))
        setInput(kickoff.input)
      } finally {
        setBusy(false)
      }
    })()
    // 첫 말은 한 번만 보낸다 — 나머지 의존은 이 세션 화면이 사는 동안 그대로다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kickoff])

  if (missing) return <MainMessage>세션을 찾을 수 없습니다.</MainMessage>
  if (!session) return <MainMessage>{error ?? '불러오는 중입니다.'}</MainMessage>

  const closed = !!session.closedAt
  const epicName = epicTitle ?? (session.epicId ? epics?.find((e) => e.id === session.epicId)?.title ?? null : null)
  const last = turns[turns.length - 1] ?? null

  /**
   * 도는 턴이 있으면 **보내지 않는다** — 서버도 받지 않는다(409). 두 턴이 같은 앞 대화를 읽고
   * 따로 답하면 서로를 모른다. 멈추려면 «멈춤»을 누른다.
   */
  const send = async () => {
    if (!input.trim() || running || busy || closed || offline) return
    setBusy(true); setError(null)
    try {
      await api.post(`/api/doc-sessions/${sessionId}/turns`, { input: input.trim() })
      setInput('')
      await load()
      onChanged() // 목록의 «도는 중» 표식도 바로 켜지게
      scroll.toBottom()
    } catch (e) {
      // 서버가 적은 사정(`detail`)이 있으면 그쪽을 — 카탈로그 문구보다 맞는 말이다.
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  /**
   * **멈출 길을 준다.** 실행이 죽어도 턴은 `running` 으로 남을 수 있다 — 그러면 세션은 영원히
   * 「도는 중」이고, 빠져나올 길이 세션을 통째로 닫는 것뿐이었다.
   */
  const stop = async () => {
    if (!runningTurn) return
    setStopping(true); setError(null)
    try {
      await api.post(`/api/doc-sessions/${sessionId}/turns/${runningTurn.id}/cancel`, {})
      await load()
      onChanged()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setStopping(false)
    }
  }

  const jump = (artifactId: string) => {
    const el = document.getElementById(`wg-art-${artifactId}`)
    if (!el) return
    el.scrollIntoView({ block: 'start' })
    el.focus({ preventScroll: true })
  }

  const paneLabel = PANES.find((p) => p.id === pane)?.label ?? ''

  return (
    <SessionLayout
      head={(
        <SessionHead
          title={session.title}
          closed={closed}
          onRename={async (next) => {
            try { await renameDocSession(sessionId, next); await load(); onChanged() }
            catch (e) { setError(errorText(e)) }
          }}
          chips={epicName && session.epicId
            ? <HeadChip href={`#/epics?epic=${session.epicId}`}>{epicName}</HeadChip>
            : null}
          toggles={<PaneToggles panes={PANES} open={pane} onToggle={setPane} />}
          menu={!closed && (
            <MenuButton
              label="세션 메뉴"
              button={<span aria-hidden="true">⋯</span>}
              items={[{
                key: 'close',
                label: '세션 닫기',
                onSelect: async () => {
                  try { await api.post(`/api/doc-sessions/${sessionId}/close`, {}); await load(); onChanged() }
                  catch (e) { setError(errorText(e)) }
                },
              }]}
            />
          )}
        />
      )}
      notices={error && <NoticeLine tone="error">{error}</NoticeLine>}
      body={(
        <ConversationScroll scroll={scroll} jump={turns.length > 0}>
          {turns.length === 0
            ? <p className="m-0 text-body-sm text-ink-secondary">무엇을 만들지 입력하세요.</p>
            : (
              <ul className="m-0 flex list-none flex-col gap-6 p-0">
                {turns.map((t) => (
                  <TurnBlock
                    key={t.id}
                    turn={t}
                    run={t.runId ? runs[t.runId] : undefined}
                    sessionTitle={session.title}
                    saved={saved}
                    onSaved={(artifactId, docId) => setSaved((cur) => ({ ...cur, [artifactId]: docId }))}
                    onChanged={() => { if (t.runId) void reload(t.runId); void load() }}
                    onError={setError}
                  />
                ))}
              </ul>
            )}
        </ConversationScroll>
      )}
      composer={(
        <Composer
          autoFocus={focusOnLoad.current}
          value={input}
          onChange={setInput}
          onSubmit={() => void send()}
          disabled={closed || offline}
          placeholder={closed ? '닫힌 세션입니다.' : '무엇을 만들지 입력하세요. / 로 스킬'}
          slash={slash}
          left={(
            <UploadButton
              disabled={closed || offline}
              busy={data.busy}
              onFile={async (f) => { if (await data.upload(f)) setPane('context') }}
            />
          )}
          right={running
            ? (
              <>
                <span className="text-caption text-ink-muted">도는 턴이 끝나거나 멈춘 뒤에 보낼 수 있습니다.</span>
                <ComposerButton kind="danger" onClick={() => void stop()} disabled={stopping}>
                  {stopping ? '멈추는 중' : '멈춤'}
                </ComposerButton>
              </>
            )
            : (
              <ComposerButton kind="primary" onClick={() => void send()} disabled={closed || offline || busy || !input.trim()}>
                {busy ? '보내는 중' : '보내기'}
              </ComposerButton>
            )}
          hint={running ? undefined : '엔터로 보냅니다. 줄바꿈은 Shift+Enter'}
        />
      )}
      pane={pane && (
        <SidePane label={paneLabel} widthClass="w-80" live={pane === 'progress'}>
          {pane === 'progress' && <ProgressPane turn={last} run={last?.runId ? runs[last.runId] : undefined} />}
          {pane === 'results' && <ResultsPane turns={turns} runs={runs} saved={saved} onJump={jump} />}
          {pane === 'context' && (
            <>
              <PaneSection title="에픽">
                {epicName && session.epicId
                  ? <a href={`#/epics?epic=${session.epicId}`} className="text-body-sm text-foreground no-underline hover:underline">{epicName}</a>
                  : <p className="m-0 text-body-sm text-ink-secondary">아직 없습니다.</p>}
              </PaneSection>
              <RefIssues sessionId={sessionId} onError={setError} />
              <DocPins session={{ kind: 'doc', id: sessionId }} onError={setError} className="pb-4" />
              <CodeReading
                sessionId={sessionId} repos={session.codeRepos ?? []} on={session.readCode ?? false}
                disabled={closed || offline} onChanged={() => void load()} onError={setError}
              />
              <DataSection data={data} disabled={closed || offline} />
            </>
          )}
        </SidePane>
      )}
    />
  )
}

// ────────────────────────── 턴 ──────────────────────────

function TurnBlock({
  turn, run, sessionTitle, saved, onSaved, onChanged, onError,
}: {
  turn: Turn
  run: RunDetail | undefined
  sessionTitle: string
  saved: Record<string, string>
  onSaved: (artifactId: string, docId: string) => void
  onChanged: () => void
  onError: (m: string) => void
}) {
  /*
    턴 상태를 먼저 본다 — 멈춤을 누르면 턴은 `cancelled` 인데 실행은 잠시 `running` 일 수 있다.
    끝난 턴이면 실행이 적은 끝(완료·실패)을 쓴다 — 이유(`terminalReason`)가 거기 있다.
    **이유는 실패에만 붙인다.** 멈춘 턴의 실행에는 서버가 기계 값 `cancelled` 를 적는다 — 사람이 멈춘 것은
    실패가 아니고, 그 코드값은 사람이 읽는 이유가 아니다(«취소됨» 만으로 다 말했다).
  */
  const state = turn.state === 'running'
    ? (run?.state ?? 'running')
    : turn.state === 'cancelled' || !run || OPEN_RUN.has(run.state) ? turn.state : run.state
  // 기록 이름(`llm_format` 등)은 사람 말로 — 표에 없으면 원문 그대로(contracts `runReasonLabel`)
  const reason = state === 'failed' && run?.terminalReason ? runReasonLabel(run.terminalReason) : null
  const asks = run?.steps.filter((s) => s.kind === 'ask' && s.state === 'running') ?? []
  const answered = !!run?.artifacts.some((a) => a.kind !== 'sandbox_result' && typeof a.payload.text === 'string' && a.payload.text.trim())
  // 쓰이는 중인 답 — 답 산출물이 서면 그쪽이 본문이다.
  const draft = turn.state === 'running' && !answered ? (turn.draft ?? '').trim() : ''

  return (
    <li>
      <div className="flex justify-end">
        <p className="m-0 max-w-[85%] whitespace-pre-wrap rounded-xl rounded-tr-sm border border-line bg-inset px-3 py-2 text-body text-foreground">
          {turn.input}
        </p>
      </div>

      <div className="mt-3 flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2 text-body-sm text-ink-secondary">
          <RunTag state={state} />
          {reason && <span className="text-warning">{reason}</span>}
        </div>

        {/* 되묻기 — 답하지 않으면 실행이 대기 상태로 남는다(홈에도 뜬다) */}
        {run && asks.map((s) => <AskStep key={s.id} runId={run.id} step={s} onAnswered={onChanged} onError={onError} />)}

        {draft && (
          <section>
            <Markdown text={draft} size="md" />
            <WritingLine />
          </section>
        )}

        {!run && !draft && <p className="m-0 text-body-sm text-ink-secondary">아직 결과가 없습니다.</p>}

        {run?.artifacts.map((a) => (
          <ArtifactBlock
            key={a.id}
            artifact={a}
            run={run}
            sessionTitle={sessionTitle}
            savedDocId={saved[a.id] ?? null}
            onSaved={onSaved}
            onChanged={onChanged}
            onError={onError}
          />
        ))}
      </div>
    </li>
  )
}

function WritingLine() {
  return (
    <p className="m-0 mt-1 flex items-center gap-1.5 text-label text-ink-secondary">
      <span className="size-1.5 animate-pulse rounded-full bg-accent" aria-hidden="true" />
      쓰는 중
    </p>
  )
}

function AskStep({
  runId, step, onAnswered, onError,
}: { runId: string; step: RunStep; onAnswered: () => void; onError: (m: string) => void }) {
  const [value, setValue] = useState('')
  const detail = (step.detail ?? {}) as { question?: unknown; options?: unknown }
  const options: string[] = Array.isArray(detail.options) ? detail.options.map(String) : []

  return (
    <div className="rounded-md border border-dashed border-line-strong bg-inset p-2">
      <p className="m-0 text-body-sm text-foreground">{typeof detail.question === 'string' ? detail.question : step.label}</p>
      <div className="mt-1.5 flex gap-2">
        {options.length > 0
          ? (
            <select value={value} onChange={(e) => setValue(e.target.value)} aria-label="답" className="rounded-md border border-line bg-canvas px-2 py-1 text-body-sm text-foreground">
              <option value="">고르세요</option>
              {options.map((o) => <option key={o} value={o}>{o}</option>)}
            </select>
          )
          : (
            <input
              value={value}
              onChange={(e) => setValue(e.target.value)}
              aria-label="답"
              className="flex-1 rounded-md border border-line bg-canvas px-2 py-1 text-body-sm text-foreground"
            />
          )}
        <button
          type="button"
          onClick={async () => {
            if (!value.trim()) return
            try { await api.post(`/api/runs/${runId}/answer`, { stepId: step.id, value }); onAnswered() }
            catch (e) { onError(errorText(e)) }
          }}
          disabled={!value.trim()}
          className="rounded-md border border-line px-2.5 py-1 text-label text-foreground hover:bg-panel disabled:opacity-60"
        >
          답하기
        </button>
      </div>
      <p className="m-0 mt-1 text-label text-ink-secondary">답할 때까지 기다립니다. '홈'에도 뜹니다.</p>
    </div>
  )
}

/** 실행이 남긴 답 글에서 첫 파이썬 블록 — 격리 실행에 보낸 것이 바로 이것이다. */
function pythonOf(text: string): string | undefined {
  return /```python\n([\s\S]*?)```/.exec(text)?.[1]?.trim() || undefined
}

/** 그 실행의 답에 들어 있던 코드 — 격리 실행 결과에는 코드 원문이 없다(감사 기록처럼 해시만). */
function runCode(run: RunDetail): string | undefined {
  for (const a of run.artifacts) {
    if (typeof a.payload.text === 'string') {
      const code = pythonOf(a.payload.text)
      if (code) return code
    }
  }
  return undefined
}

/**
 * 산출물. 답은 **머리 글자 없이 본문으로** 둔다(전에는 «답»·«sandbox_result» 머리가 붙었다).
 * 블랙박스 금지 — 표·그래프를 줬으면 그것을 만든 코드도 함께 준다.
 */
/** 근거 한 줄에 보일 글 — 줄바꿈과 마크다운 머리 기호를 걷어 한 줄로. */
function groundLine(quote: string): string {
  return quote.replace(/\s+/g, ' ').replace(/^(#+|[-*>|])\s*/, '').trim()
}

/**
 * 답 아래의 근거 — **접어 둔다.**
 *
 * 문서 세션의 근거는 «실은 것 전부» 다(문서 절 · 이슈 · 첨부 · 물음). 스무 개쯤 되는 것이 보통인데,
 * 전에는 그 하나하나를 인용문 통째로 한 줄씩 펼쳐 놓아서 답이 화면 밖으로 밀려났다(2026-11-20 실제 앱).
 * 접힌 줄은 «몇 개, 어떤 종류» 만 말하고, 펴면 종류와 인용문 첫머리를 한 줄씩 보여 준다. 원문은 실행 이력에 있다.
 */
function Grounds({ grounds }: { grounds: Array<{ id: string; kind: string; quote?: string | null }> }) {
  const [open, setOpen] = useState(false)
  if (grounds.length === 0) return null
  const counts = new Map<string, number>()
  for (const g of grounds) {
    const label = GROUND_KIND_LABEL[g.kind] ?? g.kind
    counts.set(label, (counts.get(label) ?? 0) + 1)
  }
  const kinds = [...counts].map(([label, n]) => `${label} ${n}`).join(', ')
  return (
    <div className="mt-2">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="inline-flex max-w-full items-center gap-1 rounded-md border border-line bg-canvas px-2 py-0.5 text-label text-ink-secondary hover:bg-inset"
      >
        <Icon paths={icons.chevronRight} size={10} className={cn('flex-none transition-transform', open && 'rotate-90')} />
        <span className="truncate">근거 {grounds.length}개: {kinds}</span>
      </button>
      {open && (
        <ul className="m-0 mt-1.5 max-h-56 list-none overflow-auto rounded-md border border-line p-0">
          {grounds.map((g) => (
            <li key={g.id} className="flex items-center gap-2 border-b border-line px-2 py-1 text-label last:border-b-0">
              <span className="w-16 flex-none text-ink-secondary">{GROUND_KIND_LABEL[g.kind] ?? g.kind}</span>
              <span className="min-w-0 flex-1 truncate text-foreground">{groundLine(g.quote ?? '') || '-'}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function ArtifactBlock({
  artifact, run, sessionTitle, savedDocId, onSaved, onChanged, onError,
}: {
  artifact: RunArtifact
  run: RunDetail
  sessionTitle: string
  savedDocId: string | null
  onSaved: (artifactId: string, docId: string) => void
  onChanged: () => void
  onError: (m: string) => void
}) {
  const [showCode, setShowCode] = useState(false)
  const [sandboxing, setSandboxing] = useState(false)
  const [saving, setSaving] = useState(false)
  const p = artifact.payload as Record<string, any>

  const charts = Array.isArray(p.artifacts)
    ? (p.artifacts as Array<Record<string, unknown>>).filter((a) => a?.kind === 'chart' && a?.preview)
    : []
  const table = Array.isArray(p.table) && p.table.length > 0 ? (p.table as Array<Record<string, unknown>>) : null

  if (artifact.kind === 'sandbox_result') {
    const code = typeof p.code === 'string' ? p.code : runCode(run)
    const stdout = typeof p.stdout === 'string' ? p.stdout.trim() : ''
    const stderr = typeof p.stderr === 'string' ? p.stderr.trim() : ''
    const failedRun = typeof p.exitCode === 'number' && p.exitCode !== 0
    return (
      <section id={`wg-art-${artifact.id}`} tabIndex={-1} className="rounded-lg border border-line bg-panel p-3 outline-none">
        <div className="flex items-center gap-2">
          <h3 className="m-0 flex-1 text-body-sm font-semibold text-foreground">격리 실행 결과</h3>
          {code && (
            <button type="button" onClick={() => setShowCode((v) => !v)} className="rounded-md border border-line px-2 py-0.5 text-label text-foreground hover:bg-inset">
              {showCode ? '코드 닫기' : '쓴 코드 보기'}
            </button>
          )}
        </div>
        {stdout && (
          <pre className="m-0 mt-2 max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-md bg-code-surface p-2 font-mono text-mono-sm text-foreground">{stdout}</pre>
        )}
        {failedRun && stderr && (
          <pre className="m-0 mt-2 max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-md bg-danger-surface p-2 font-mono text-mono-sm text-danger">{stderr}</pre>
        )}
        <Charts charts={charts} />
        {table && <DataTable rows={table} />}
        {showCode && code && <WrittenCode code={code} />}
      </section>
    )
  }

  const text = typeof p.text === 'string' ? p.text : ''
  if (!text.trim() && !table) return null
  const python = pythonOf(text)

  const save = async () => {
    setSaving(true)
    try {
      const d = await api.post<{ id: string }>('/api/docs', { title: sessionTitle || '세션 산출물', content: text })
      onSaved(artifact.id, d.id)
      // 이 답을 **썼다**는 사실을 실행 기록에 남긴다 — 결과물 판·실행 이력의 «저장함»이 여기서 온다.
      await api.post(`/api/runs/${run.id}/artifacts/${artifact.id}/accept`, {}).catch(() => undefined)
      onChanged()
    } catch (e) {
      onError(errorText(e))
    } finally {
      setSaving(false)
    }
  }

  return (
    <section id={`wg-art-${artifact.id}`} tabIndex={-1} className="outline-none">
      {text.trim() && <Markdown text={text} size="md" />}
      <Charts charts={charts} />
      {table && <DataTable rows={table} />}
      {showCode && typeof p.code === 'string' && <WrittenCode code={p.code} />}

      <Grounds grounds={artifact.grounds} />

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => void save()}
          disabled={saving}
          className="rounded-md bg-accent px-2.5 py-1 text-label font-medium text-accent-fg hover:bg-accent-hover disabled:opacity-60"
        >
          개인 문서로 저장
        </button>
        {text.trim() && <CopyButton text={text} label="답 복사" />}
        {typeof p.code === 'string' && (
          <button type="button" onClick={() => setShowCode((v) => !v)} className="rounded-md border border-line px-2 py-0.5 text-label text-foreground hover:bg-inset">
            {showCode ? '코드 닫기' : '쓴 코드 보기'}
          </button>
        )}
        {/*
          답에 파이썬 블록이 있으면 **사람이 눌러서** 격리된 곳에서 돌린다. 코드가 나왔다고 저절로 돌면
          격리의 뜻이 아니다 — «언제 도는지도 사람이 정한다».
        */}
        {python && (
          <button
            type="button"
            disabled={sandboxing}
            onClick={async () => {
              setSandboxing(true)
              try { await api.post(`/api/runs/${run.id}/sandbox`, { code: python }); onChanged() }
              catch (e) { onError(errorText(e)) }
              finally { setSandboxing(false) }
            }}
            className="rounded-md border border-line px-2 py-0.5 text-label text-foreground hover:bg-inset disabled:opacity-60"
          >
            {sandboxing ? '격리 실행 중' : '격리 실행'}
          </button>
        )}
      </div>
      {savedDocId && (
        <p className="m-0 mt-1.5 text-label text-success">
          개인 문서로 저장했습니다.{' '}
          <a href={`#/knowledge?doc=${savedDocId}`} className="text-accent-on-surface underline-offset-2 hover:underline">문서 열기</a>
        </p>
      )}
      <p className="m-0 mt-1 text-label text-ink-secondary">팀 문서로 올리려면 문서를 열어 '팀 문서로 올리기'를 누르세요.</p>
    </section>
  )
}

function WrittenCode({ code }: { code: string }) {
  return (
    <>
      <pre className="m-0 mt-2 overflow-x-auto rounded-md border border-line bg-code-surface p-2 font-mono text-mono-sm text-foreground">{code}</pre>
      <p className="m-0 mt-1 text-label text-ink-secondary">바깥과 끊긴 곳에서 실행한 코드입니다.</p>
    </>
  )
}

/** 격리 실행이 만든 그림. AI 도 다음 턴에 이 그림을 본다(자기가 만든 축이 잘렸는지 스스로 짚게). */
function Charts({ charts }: { charts: Array<Record<string, unknown>> }) {
  if (charts.length === 0) return null
  return (
    <>
      {charts.map((a) => (
        <figure key={String(a.name)} className="m-0 mt-2">
          <img src={String(a.preview)} alt={`격리 실행이 만든 그림: ${String(a.name)}`} className="max-w-full rounded-md border border-line bg-canvas" />
          <figcaption className="mt-1 text-label text-ink-secondary">{String(a.name)}</figcaption>
        </figure>
      ))}
    </>
  )
}

function DataTable({ rows }: { rows: Array<Record<string, unknown>> }) {
  return (
    <div className="mt-2 overflow-x-auto">
      <table className="w-full border-collapse text-body-sm">
        <thead>
          <tr className="border-b border-line text-left">
            {Object.keys(rows[0]).map((k) => (
              <th key={k} className="px-2 py-1 text-label font-semibold text-ink-secondary">{k}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i} className="border-b border-line">
              {Object.values(row).map((v, j) => <td key={j} className="px-2 py-1 text-foreground">{String(v)}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

// ────────────────────────── 판: 진행 ──────────────────────────

/** 단계의 모양 — 낭독에는 옆의 상태 글자가 간다(모양은 장식). */
function StepMark({ state }: { state: string }) {
  const map: Record<string, [string, string]> = {
    done: ['✓', 'text-success'],
    running: ['●', 'text-running animate-w-pulse'],
    failed: ['✕', 'text-danger'],
    skipped: ['–', 'text-ink-muted'],
    cancelled: ['–', 'text-ink-muted'],
    queued: ['○', 'text-ink-muted'],
  }
  const [glyph, cls] = map[state] ?? map.queued
  return <span aria-hidden="true" className={cn('w-4 flex-none text-center font-mono', cls)}>{glyph}</span>
}

/**
 * 이번(또는 마지막) 턴의 단계 — 무엇을 실었는지 · 되묻기 대기 · 쓰는 중 · 끝 · 실패 이유 · 걸린 시간.
 * 도는 동안 단계가 하나씩 는다(1초마다 다시 읽는다).
 */
function ProgressPane({ turn, run }: { turn: Turn | null; run: RunDetail | undefined }) {
  if (!turn) return <p className="m-0 text-body-sm text-ink-secondary">아직 돌린 턴이 없습니다.</p>
  if (!run) return <p className="m-0 text-body-sm text-ink-secondary">불러오는 중입니다.</p>

  const asking = run.steps.some((s) => s.kind === 'ask' && s.state === 'running')
  const writing = turn.state === 'running' && !asking
  const lastStep = run.steps[run.steps.length - 1]
  const writingFrom = lastStep?.endedAt ?? run.startedAt ?? null
  const ended = turn.state !== 'running'
  const endState = turn.state === 'cancelled' || OPEN_RUN.has(run.state) ? turn.state : run.state

  return (
    <ol className="m-0 flex list-none flex-col gap-2 p-0">
      {run.steps.map((s) => (
        <li key={s.id}>
          <div className="flex items-start gap-2 text-body-sm">
            <StepMark state={s.state} />
            <span className="min-w-0 flex-1 text-foreground">{s.label}</span>
            {s.startedAt && <Tick from={s.startedAt} to={s.endedAt ?? null} live={s.state === 'running'} />}
            <span className="flex-none text-caption text-ink-secondary">{STEP_STATE_LABEL[s.state] ?? s.state}</span>
          </div>
          {/* 팀 문서를 무엇을 실었나 — 「그 문서를 왜 안 봤지」를 여기서 본다 */}
          {s.kind === 'note' && <DocReport detail={s.detail} />}
          {s.kind === 'ask' && s.state === 'running' && (
            <p className="m-0 mt-0.5 pl-6 text-label text-ink-secondary">답할 때까지 기다립니다. '홈'에도 뜹니다.</p>
          )}
        </li>
      ))}
      {writing && (
        <li className="flex items-start gap-2 text-body-sm">
          <StepMark state="running" />
          <span className="min-w-0 flex-1 text-foreground">쓰는 중</span>
          {writingFrom && <Tick from={writingFrom} to={null} live />}
        </li>
      )}
      {ended && (
        <li className="flex items-start gap-2 text-body-sm">
          <StepMark state={endState === 'done' ? 'done' : endState === 'failed' ? 'failed' : 'cancelled'} />
          <span className="min-w-0 flex-1 text-foreground">
            {RUN_STATE_LABEL[endState] ?? endState}
            {/* 이유는 실패에만 — 멈춘 턴의 `cancelled` 는 서버의 코드값이다(턴 상태 줄과 같은 규칙) */}
            {endState === 'failed' && run.terminalReason ? `: ${runReasonLabel(run.terminalReason)}` : ''}
          </span>
          {run.startedAt && run.endedAt && (
            <span className="flex-none text-caption text-ink-secondary">
              이 턴에 걸린 시간: <Elapsed from={run.startedAt} to={run.endedAt} live={false} inline />
            </span>
          )}
        </li>
      )}
    </ol>
  )
}

/**
 * 진행 판의 걸린 시간. 판이 `aria-live` 라 **흐르는 숫자는 낭독에서 뺀다** — 1초마다 새로 읽히면
 * 단계가 는 소식이 그 숫자에 묻힌다. 끝난 단계의 시간은 그대로 읽힌다.
 */
function Tick({ from, to, live }: { from: string; to: string | null; live: boolean }) {
  return live
    ? <span aria-hidden="true" className="flex-none"><Elapsed from={from} to={to} live /></span>
    : <Elapsed from={from} to={to} live={false} />
}

// ────────────────────────── 판: 결과물 ──────────────────────────

/** 답 글의 첫 줄 — 마크다운 머리표를 털어 사람이 읽는 제목으로. */
function headline(text: string): string {
  const line = text.split('\n').map((l) => l.replace(/^\s*(#{1,6}|[-*>]|\d+\.)\s+/, '').replace(/[*_`]/g, '').trim()).find(Boolean) ?? ''
  return line.length > 80 ? line.slice(0, 80).trimEnd() : line
}

/** 이 세션에서 나온 답·격리 실행 결과. 누르면 대화의 그 자리로 간다. */
function ResultsPane({
  turns, runs, saved, onJump,
}: { turns: Turn[]; runs: Record<string, RunDetail>; saved: Record<string, string>; onJump: (artifactId: string) => void }) {
  const rows = turns.flatMap((t) => {
    const r = t.runId ? runs[t.runId] : undefined
    if (!r) return []
    return r.artifacts.filter((a) =>
      a.kind === 'sandbox_result' || (typeof a.payload.text === 'string' && a.payload.text.trim()) || Array.isArray(a.payload.table))
  })
  if (rows.length === 0) return <p className="m-0 text-body-sm text-ink-secondary">아직 나온 결과물이 없습니다.</p>

  return (
    <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
      {rows.map((a) => {
        const charts = Array.isArray(a.payload.artifacts)
          ? (a.payload.artifacts as Array<Record<string, unknown>>).filter((x) => x?.kind === 'chart').map((x) => String(x.name))
          : []
        return (
          <li key={a.id}>
            <button
              type="button"
              onClick={() => onJump(a.id)}
              className="flex w-full flex-col items-start gap-0.5 rounded-md px-2 py-1.5 text-left hover:bg-inset"
            >
              <span className="w-full truncate text-body-sm text-foreground">
                {a.kind === 'sandbox_result' ? '격리 실행 결과' : headline(String(a.payload.text ?? ''))}
              </span>
              {charts.length > 0 && <span className="w-full truncate font-mono text-mono-sm text-ink-secondary">{charts.join(', ')}</span>}
              {(a.accepted || saved[a.id]) && <span className="text-caption text-success">개인 문서로 저장함</span>}
            </button>
          </li>
        )
      })}
    </ul>
  )
}

// ────────────────────────── 판: 맥락 ──────────────────────────

/**
 * 코드 저장소도 읽기 (R-140) — 켜면 그 뒤의 물음마다 저장소의 코드(기본 브랜치)가 근거로 실린다.
 *
 * **연결된 저장소가 없으면 이 절을 그리지 않는다**(A-17 — 비활성이 아니라 부재). 물음마다 호스트를 부르는 일이라
 * 기본은 꺼져 있고 사람이 켠다. 무엇으로 찾아 무엇을 실었는지는 «진행» 의 한 줄(«저장소 코드 N곳»)로 남는다.
 */
function CodeReading({ sessionId, repos, on, disabled, onChanged, onError }: {
  sessionId: string
  repos: string[]
  on: boolean
  disabled: boolean
  onChanged: () => void
  onError: (m: string) => void
}) {
  const [busy, setBusy] = useState(false)
  if (repos.length === 0) return null

  const toggle = async (next: boolean) => {
    setBusy(true)
    try {
      await api.put(`/api/doc-sessions/${sessionId}/read-code`, { on: next })
      onChanged()
    } catch (e) {
      onError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <PaneSection title="코드">
      <label className="flex items-start gap-1.5 text-body-sm text-foreground">
        <input type="checkbox" className="mt-0.5" checked={on} disabled={disabled || busy} onChange={(e) => void toggle(e.target.checked)} />
        <span>코드 저장소도 읽기</span>
      </label>
      <p className="m-0 text-caption text-ink-muted">
        켜면 물음과 맞는 코드를 <span className="font-mono">{repos.join(', ')}</span> 에서 찾아 근거로 싣습니다. 함수, 파일 이름을 적으면 더 잘 찾습니다.
      </p>
    </PaneSection>
  )
}

/**
 * 참조할 이슈 좁히기. 기본은 **에픽의 이슈 전부**다. 좁히는 것은 사람이 정한다 —
 * 에픽에 이슈가 서른 개면 전부 싣는 것이 오히려 맥락을 흐린다. **비우면 좁히지 않음** 이다.
 */
function RefIssues({ sessionId, onError }: { sessionId: string; onError: (m: string) => void }) {
  const [data, setData] = useState<{ candidates: Array<{ id: string; key: string; title: string }>; picked: string[] } | null>(null)
  const [open, setOpen] = useState(false)

  const load = useCallback(async () => {
    try { setData(await api.get(`/api/doc-sessions/${sessionId}/issues`)) } catch { /* 에픽이 없으면 없는 대로 */ }
  }, [sessionId])
  useEffect(() => { void load() }, [load])

  if (!data || data.candidates.length === 0) return null

  const save = async (issueIds: string[]) => {
    try { await api.put(`/api/doc-sessions/${sessionId}/issues`, { issueIds }); await load() }
    catch (e) { onError(errorText(e)) }
  }
  const toggle = (id: string) => void save(data.picked.includes(id) ? data.picked.filter((x) => x !== id) : [...data.picked, id])

  return (
    <PaneSection title="참조 이슈">
      <div className="flex flex-wrap items-center gap-2">
        <span className="flex-1 text-body-sm text-foreground">
          {data.picked.length === 0 ? `에픽 전체 ${data.candidates.length}건` : `고른 ${data.picked.length}건`}
        </span>
        <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} className="rounded-md border border-line px-2 py-0.5 text-label text-ink-secondary hover:bg-inset hover:text-foreground">
          {open ? '닫기' : '좁히기'}
        </button>
        {data.picked.length > 0 && (
          <button type="button" onClick={() => void save([])} className="rounded-md border border-line px-2 py-0.5 text-label text-ink-secondary hover:bg-inset hover:text-foreground">
            전체로
          </button>
        )}
      </div>
      {open && (
        <ul className="m-0 max-h-48 list-none overflow-auto p-0">
          {data.candidates.map((c) => (
            <li key={c.id} className="py-0.5">
              <label className="flex items-center gap-2 text-label text-foreground">
                <input type="checkbox" checked={data.picked.includes(c.id)} onChange={() => toggle(c.id)} />
                <span className="flex-none font-mono text-ink-secondary">{c.key}</span>
                <span className="truncate">{c.title}</span>
              </label>
            </li>
          ))}
        </ul>
      )}
    </PaneSection>
  )
}

/** 올린 데이터 파일 한 줄. 요약 관련 칸은 첨부 요약 조각과 같은 모양이다. */
interface DataFileRow extends AttachmentDigestRow { mimeType?: string; createdAt?: string }

async function uploadData(sessionId: string, file: File): Promise<void> {
  const buf = new Uint8Array(await file.arrayBuffer())
  let bin = ''
  for (const b of buf) bin += String.fromCharCode(b)
  // 브라우저가 형식을 모르면 **비워 보낸다** — 서버가 이름으로 짐작한다.
  await api.post(`/api/doc-sessions/${sessionId}/data`, {
    filename: file.name, ...(file.type ? { mimeType: file.type } : {}), contentBase64: btoa(bin),
  })
}

/**
 * 올린 데이터 파일 — 입력의 `+` 와 맥락 판이 **같은 목록**을 본다.
 * 맥락에 가는 것은 **요약**이다(붙일 때 한 번 읽는다). 전문은 격리 실행기가 읽는다.
 */
function useDataFiles(sessionId: string, onError: (m: string) => void) {
  const [files, setFiles] = useState<DataFileRow[]>([])
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    try { setFiles(await api.get<DataFileRow[]>(`/api/doc-sessions/${sessionId}/data`)) } catch { /* 없으면 없는 대로 */ }
  }, [sessionId])
  useEffect(() => { void load() }, [load])
  // 요약은 뒤에서 만들어진다 — 다 될 때까지 화면이 한 번씩 더 묻는다.
  usePendingDigests(files, load)

  const upload = async (file: File): Promise<boolean> => {
    setBusy(true)
    try { await uploadData(sessionId, file); await load(); return true }
    catch (e) { onError(errorText(e)); return false }
    finally { setBusy(false) }
  }
  const remove = async (id: string) => {
    try { await api.delete(`/api/doc-sessions/${sessionId}/data/${id}`); await load() }
    catch (e) { onError(errorText(e)) }
  }
  return { files, busy, load, upload, remove }
}

/**
 * 데이터 — 요약은 **접어 둔다**. 파일 이름을 누르면 펼쳐진다. AI 가 이 파일을 무엇으로 알고 있나를
 * 여기서 보고, 틀렸으면 다시 읽힌다.
 */
function DataSection({ data, disabled }: { data: ReturnType<typeof useDataFiles>; disabled: boolean }) {
  const [open, setOpen] = useState<string | null>(null)
  const opened = data.files.find((f) => f.id === open)

  return (
    <PaneSection title="데이터">
      {data.files.length > 0 && (
        <ul className="m-0 flex list-none flex-col gap-1 p-0">
          {data.files.map((f) => (
            <li key={f.id} className="flex items-center gap-2 text-label">
              <button
                type="button"
                onClick={() => setOpen(open === f.id ? null : f.id)}
                aria-expanded={open === f.id}
                className="min-w-0 flex-1 truncate text-left font-mono text-mono-sm text-foreground hover:underline"
              >
                {f.filename}
              </button>
              <DigestState row={f} />
              <span className="flex-none font-mono text-mono-sm text-ink-secondary">{Math.max(1, Math.round(f.bytes / 1024))}KB</span>
              <button
                type="button"
                onClick={() => { setOpen(null); void data.remove(f.id) }}
                aria-label={`${f.filename} 빼기`}
                className="flex-none rounded px-1 text-ink-secondary hover:text-foreground"
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
      {opened && (
        <div className="rounded-md border border-line bg-inset px-2 py-1.5">
          <p className="m-0 text-label text-foreground">{opened.filename}</p>
          <AttachmentDigestBody row={opened} onChanged={data.load} />
        </div>
      )}
      <UploadButton disabled={disabled} busy={data.busy} onFile={(f) => data.upload(f)}>
        {data.busy ? '올리는 중' : '파일 올리기'}
      </UploadButton>
      {data.files.length === 0 && (
        <p className="m-0 text-label text-ink-secondary">올리면 '정리해 줘'라고 시킬 수 있습니다.</p>
      )}
    </PaneSection>
  )
}
