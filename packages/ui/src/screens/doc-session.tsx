import { useCallback, useEffect, useState } from 'react'
import { RUN_STATE_LABEL, STEP_STATE_LABEL } from '@waggle/contracts'
import { api, ApiError } from '@/lib/api'
import { cn } from '@/lib/cn'
import { useStream } from '@/lib/use-stream'
import { useStickToBottom } from '@/lib/stick-to-bottom'
import { useSlashSkills } from '@/components/slash-skills'
import { Icon, icons } from '@/components/icon'
import { AutoTextarea } from '@/components/primitives'
import { Markdown } from '@/components/markdown'
import { AttachmentDigestBody, DigestState, usePendingDigests, type AttachmentDigestRow } from '@/components/attachment-digest'
import { DocPins } from '@/components/doc-pins'
import { DocReport } from '@/components/doc-report'

/**
 * `doc-session` — 문서 세션(R-77~R-79). 시안 Gen1~4.
 *
 * 코딩 세션과 갈라지는 지점 하나 — **로컬 폴더를 한 번도 묻지 않는다.**
 * 여기서 도는 것은 글이지 코드가 아니다. 근거는 팀 문서·이슈·코멘트이고,
 * 코드를 돌려야 하면 **격리된 곳에서 돌리고 쓴 코드를 보여 준다**(시안 Gen3).
 * 블랙박스 금지 — 결과만 주고 어떻게 얻었는지 감추지 않는다.
 *
 * 스킬은 **저마다 다른 입력**을 받는다. 공통 폼을 재사용하지 않는다(시안 Gen1).
 */

interface Session { id: string; title: string; kind: string; closedAt: string | null; createdAt: string; running?: boolean }
interface Turn { id: string; seq: number; input: string; runId: string | null; state: string; createdAt: string }
interface Skill { id: string; name: string; descript: string; published: boolean; ownerId: string }
interface EpicRow { id: string; title: string }

interface RunArtifact { id: string; kind: string; payload: Record<string, any>; accepted: boolean; grounds: Array<{ id: string; kind: string; refId: string; quote: string }> }
interface RunDetail {
  id: string; state: string; terminalReason: string | null
  steps: Array<{ id: string; seq: number; kind: string; label: string; state: string; detail: any }>
  artifacts: RunArtifact[]
}

export function DocSession() {
  const [sessions, setSessions] = useState<Session[]>([])
  const [skills, setSkills] = useState<Skill[]>([])
  const [epics, setEpics] = useState<EpicRow[]>([])
  const [openId, setOpenId] = useState<string | null>(null)
  /**
   * 레일에서 스킬을 누르면 **입력 칸에 명령을 넣는다.**
   *
   * 전에는 입력마다 칸이 있는 별도 화면(폼 + 「실행」)으로 새 나갔다. 같은 것을 하는
   * 길이 둘이었고, 무엇보다 **시키려던 말이 어느 칸에도 안 들어갔다.**
   * 스킬을 부르는 길은 하나다 — `/이름` 뒤에 하고 싶은 말을 쓴다.
   *
   * `n` 은 같은 스킬을 두 번 눌러도 다시 들어가게 하는 값이다.
   */
  const [insert, setInsert] = useState<{ name: string; n: number } | null>(null)
  const insertSkill = (name: string) => setInsert((cur) => ({ name, n: (cur?.n ?? 0) + 1 }))
  const [failed, setFailed] = useState<string | null>(null)
  const [offline, setOffline] = useState(false)
  const [creating, setCreating] = useState(false)

  const load = useCallback(async () => {
    try {
      const list = await api.get<Session[]>('/api/doc-sessions')
      setSessions(list)
      setOffline(false); setFailed(null)
      setOpenId((cur) => cur ?? list.find((s) => !s.closedAt)?.id ?? null)
    } catch (e) {
      const err = e as ApiError
      setOffline(err.isOffline); setFailed(err.message)
    }
  }, [])

  useEffect(() => { void load() }, [load])

  // 도는 세션이 있으면 목록도 따라간다. 다 끝나면 멈춘다.
  const anyRunning = sessions.some((x) => x.running)
  useEffect(() => {
    if (!anyRunning) return
    const t = setInterval(() => void load(), 6000)
    return () => clearInterval(t)
  }, [anyRunning, load])

  // 턴이 끝나면 폴링을 기다리지 않고 바로 따라온다.
  useStream(['session'], () => { void load() })

  useEffect(() => {
    void api.get<Skill[]>('/api/skills').then(setSkills).catch(() => undefined)
    void api.get<EpicRow[]>('/api/epics').then(setEpics).catch(() => undefined)
  }, [])

  const common = skills.filter((s) => s.published)
  const mine = skills.filter((s) => !s.published)

  return (
    <div className="flex min-h-0 min-w-0 flex-1">
      <nav aria-label="스킬과 세션" className="flex w-56 flex-none flex-col border-r border-border bg-panel">
        <div className="flex flex-none items-center gap-2 border-b border-line px-3 py-2">
          <span className="text-label font-semibold uppercase tracking-[0.06em] text-ink-secondary">스킬</span>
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
          {common.length > 0 && (
            <>
              <p className="m-0 px-1 pb-1 pt-2 text-label tracking-[0.06em] text-ink-secondary">공통</p>
              {common.map((s) => <SkillLink key={s.id} s={s} disabled={!openId} onPick={insertSkill} />)}
            </>
          )}
          {mine.length > 0 && (
            <>
              <p className="m-0 px-1 pb-1 pt-3 text-label tracking-[0.06em] text-ink-secondary">내 것</p>
              {mine.map((s) => <SkillLink key={s.id} s={s} disabled={!openId} onPick={insertSkill} />)}
            </>
          )}

          <p className="m-0 px-1 pb-1 pt-4 text-label tracking-[0.06em] text-ink-secondary">내 세션</p>
          {sessions.length === 0 && <p className="m-0 px-1 py-1 text-body-sm text-ink-secondary">아직 없습니다.</p>}
          {sessions.map((s) => (
            <button
              key={s.id}
              onClick={() => setOpenId(s.id)}
              aria-current={openId === s.id ? 'page' : undefined}
              title={s.running ? '실행 중입니다' : undefined}
              /* `relative` 는 아래 `sr-only` 를 이 버튼 안에 가둬 두기 위한 것이다 —
                 없으면 절대 위치의 기준이 페이지가 되어 목록이 잘라 주지 못하고,
                 세션이 쌓인 만큼 앱 전체에 스크롤이 생긴다(code-session 과 같은 자리). */
              className={cn('relative flex w-full items-center gap-1.5 rounded-md px-2 py-1 text-left text-body-sm',
                openId === s.id ? 'bg-inset font-semibold text-foreground' : 'text-ink-secondary hover:bg-inset hover:text-foreground')}
            >
              {/* 앞자리는 늘 비워 둔다 — 도는 것에 따라 제목이 들쭉날쭉하면 눈으로 못 따라간다 */}
              <span className="flex size-3 flex-none items-center justify-center" aria-hidden={!s.running}>
                {s.running && (
                  <span className="animate-w-spin size-2.5 rounded-full border-2 border-running border-t-transparent" />
                )}
              </span>
              {s.running && <span className="sr-only">실행 중 — </span>}
              <span className="truncate">{s.title}</span>
              {s.closedAt && <span className="ml-auto flex-none text-label text-ink-secondary">닫힘</span>}
            </button>
          ))}
        </div>
      </nav>

      {!openId
        ? (
          <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2">
            <p className="m-0 text-body text-foreground">{failed && !offline ? failed : '세션을 선택하거나 새로 만드세요.'}</p>
            <p className="m-0 text-body-sm text-ink-secondary">세션 안에서 <code className="font-mono text-mono-sm">/이름</code> 으로 스킬을 부릅니다.</p>
          </div>
        )
        : <SessionView key={openId} sessionId={openId} insert={insert} offline={offline} onChanged={() => void load()} />}

      {creating && (
        <NewSession
          epics={epics}
          onCancel={() => setCreating(false)}
          onCreated={(id) => { setCreating(false); setOpenId(id); void load() }}
        />
      )}
    </div>
  )
}

function NewSession({ epics, onCancel, onCreated }: { epics: EpicRow[]; onCancel: () => void; onCreated: (id: string) => void }) {
  const [epicId, setEpicId] = useState(epics[0]?.id ?? '')
  const [title, setTitle] = useState('')
  const [err, setErr] = useState<string | null>(null)
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-scrim p-4" role="dialog" aria-modal="true" aria-label="새 문서 세션">
      <div className="w-full max-w-sm rounded-xl border border-line bg-panel p-4">
        <h2 className="m-0 text-body font-semibold text-foreground">새 문서 세션</h2>
        {epics.length === 0
          ? (
            <>
              <p className="m-0 mt-2 text-body-sm text-foreground">먼저 에픽이 있어야 합니다.</p>
              <p className="m-0 mt-1 text-body-sm text-ink-secondary">세션은 에픽 하나를 맥락으로 씁니다.</p>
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
              <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="주간 보고 정리" className="mt-1 w-full rounded-md border border-line bg-canvas px-2.5 py-1.5 text-body-sm text-foreground" />
              <div className="mt-3 flex justify-end gap-2">
                <button onClick={onCancel} className="rounded-md border border-line px-3 py-1.5 text-label text-foreground hover:bg-inset">취소</button>
                <button
                  onClick={async () => {
                    try {
                      const s = await api.post<{ id: string }>('/api/doc-sessions', { epicId, title: title.trim() })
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

/**
 * 레일의 스킬 한 줄. 누르면 **지금 세션의 입력 칸에 `/이름` 이 들어간다** —
 * 다른 화면으로 데려가지 않는다. 스킬을 부르는 길은 «/» 하나다.
 */
function SkillLink({ s, disabled, onPick }: { s: Skill; disabled: boolean; onPick: (name: string) => void }) {
  return (
    <button
      onClick={() => onPick(s.name)}
      disabled={disabled}
      title={disabled ? '세션을 먼저 여세요' : s.descript || undefined}
      className="block w-full truncate rounded-md px-2 py-1 text-left text-body-sm text-ink-secondary hover:bg-inset hover:text-foreground disabled:opacity-50 disabled:hover:bg-transparent disabled:hover:text-ink-secondary"
    >
      <span className="font-mono text-mono">/</span>{s.name}
    </button>
  )
}

// ────────────────────────── 세션 한 장 ──────────────────────────

function SessionView({
  sessionId, insert, offline, onChanged,
}: {
  sessionId: string
  insert: { name: string; n: number } | null
  offline: boolean
  onChanged: () => void
}) {
  const [session, setSession] = useState<(Session & { turns: Turn[] }) | null>(null)
  const [input, setInput] = useState('')
  const [note, setNote] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const scroll = useStickToBottom<HTMLDivElement, HTMLDivElement>()
  const slash = useSlashSkills({ input, setInput })

  /**
   * 레일에서 고른 스킬을 입력 칸에 넣는다.
   * 쓰던 글이 있으면 **지우지 않고 다음 줄로 내린다** — 서버는 `/이름` 다음 줄부터를
   * «요청»으로 읽으므로, 이미 적어 둔 말이 그대로 그 스킬의 요청이 된다.
   */
  useEffect(() => {
    if (!insert) return
    setInput((cur) => (cur.trim() ? `/${insert.name}\n${cur}` : `/${insert.name} `))
  }, [insert])

  const load = useCallback(async () => {
    try {
      setSession(await api.get<Session & { turns: Turn[] }>(`/api/doc-sessions/${sessionId}`))
    } catch (e) {
      setNote((e as ApiError).message)
    }
  }, [sessionId])

  useEffect(() => { void load() }, [load])

  // 턴이 끝나면 이 화면도 따라간다 — 예전에는 사람이 세션을 다시 눌러야 답이 보였다.
  useStream(['session'], () => { void load() })

  if (!session) return <div className="flex min-h-0 flex-1 items-center justify-center text-body-sm text-ink-secondary">불러오는 중입니다.</div>

  const closed = !!session.closedAt
  /**
   * 도는 턴이 있으면 **보내지 않는다** — 서버도 받지 않는다(409). 두 턴이 같은 앞 대화를
   * 읽고 따로 답하면 서로를 모른다. 멈추려면 그 턴의 «멈춤»을 누른다.
   */
  const running = (session.turns ?? []).some((t) => t.state === 'running')

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <header className="flex h-12 flex-none items-center gap-2 border-b border-border bg-panel px-4">
        <h1 className="m-0 text-heading text-foreground">{session.title}</h1>
        {closed && <span className="rounded-sm bg-inset px-1.5 py-0.5 text-label text-ink-secondary">닫힘</span>}
        <div className="flex-1" />
        {!closed && (
          <button
            onClick={async () => {
              try { await api.post(`/api/doc-sessions/${sessionId}/close`, {}); await load(); onChanged() }
              catch (e) { setNote((e as ApiError).message) }
            }}
            className="rounded-md border border-line px-2.5 py-1 text-label text-foreground hover:bg-inset"
          >
            세션 닫기
          </button>
        )}
      </header>

      <RefIssues sessionId={sessionId} onError={setNote} />
      <DocPins session={{ kind: 'doc', id: sessionId }} onError={setNote} className="flex-none border-b border-line px-4 py-2" />
      <DataFiles sessionId={sessionId} onError={setNote} />

      {note && <p className="m-0 flex-none border-b border-line bg-danger-surface px-4 py-2 text-body-sm text-danger">{note}</p>}

      {/* 위가 옛날, 아래가 방금 — 서버는 `seq: 'desc'` 로 주므로 화면이 정렬한다 */}
      <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
        <div
          ref={scroll.scrollRef}
          onScroll={scroll.onScroll}
          className="min-h-0 min-w-0 flex-1 overflow-auto px-4 py-4"
        >
          <div ref={scroll.contentRef}>
            {(session.turns ?? []).length === 0
              ? <p className="m-0 text-body-sm text-ink-secondary">무엇을 만들지 입력하세요.</p>
              : (
                <ul className="m-0 flex list-none flex-col gap-4">
                  {[...session.turns].sort((a, b) => a.seq - b.seq).map((t) => (
                    <TurnBlock key={t.id} sessionId={sessionId} turn={t} onChanged={() => void load()} />
                  ))}
                </ul>
              )}
          </div>
        </div>
        {!scroll.stuck && (session.turns ?? []).length > 0 && (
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
        <div className="relative flex gap-2">
          {slash.menu}
          <AutoTextarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (slash.onKeyDown(e)) return
              // 엔터로 보낸다. 줄바꿈은 Shift+Enter.
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); if (!running) void send() }
            }}
            disabled={closed || offline}
            placeholder={closed ? '닫힌 세션입니다.' : '무엇을 만들지 입력하세요 · / 로 스킬'}
            aria-label="세션 입력"
            role="combobox"
            aria-expanded={slash.open}
            aria-controls="wg-slash-menu"
            className="flex-1 resize-none rounded-md border border-line bg-canvas px-3 py-2 text-body text-foreground disabled:opacity-60"
          />
          <button
            onClick={() => void send()}
            disabled={closed || offline || busy || running || !input.trim()}
            className="self-end rounded-md bg-accent px-3 py-2 text-label font-medium text-accent-fg hover:bg-accent-hover disabled:opacity-60"
          >
            {busy ? '보내는 중' : '보내기'}
          </button>
        </div>
        <p className="m-0 mt-1 text-label text-ink-secondary">엔터로 보냅니다 · 줄바꿈은 Shift+Enter</p>
      </div>
    </div>
  )

  async function send() {
    if (!input.trim()) return
    setBusy(true); setNote(null)
    try {
      await api.post(`/api/doc-sessions/${sessionId}/turns`, { input: input.trim() })
      setInput('')
      await load()
      onChanged() // 목록의 «도는 중» 표식도 바로 켜지게
      scroll.toBottom()
    } catch (e) {
      // 서버가 적은 사정(`detail`)이 있으면 그쪽을 — 「도는 턴이 끝나거나 멈춘 뒤에 …」가
      // 카탈로그 문구(「다른 사람이 먼저 수정했습니다」)보다 맞는 말이다.
      setNote((e as ApiError).text)
    } finally {
      setBusy(false)
    }
  }
}

function TurnBlock({ sessionId, turn, onChanged }: { sessionId: string; turn: Turn; onChanged: () => void }) {
  const [run, setRun] = useState<RunDetail | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [stopping, setStopping] = useState(false)

  // `turn.state` 도 같이 본다 — 멈춤을 누르면 실행은 바뀌는데 `runId` 는 그대로라,
  // 이것만 없으면 방금 멈춘 턴이 화면에서는 계속 「도는 중」으로 남는다.
  useEffect(() => {
    if (!turn.runId) return
    void api.get<RunDetail>(`/api/runs/${turn.runId}`).then(setRun).catch(() => setRun(null))
  }, [turn.runId, turn.state])

  return (
    <li>
      <div className="flex justify-end">
        <p className="m-0 max-w-[85%] whitespace-pre-wrap rounded-xl rounded-tr-sm bg-inset px-3 py-2 text-body text-foreground">
          {turn.input}
        </p>
      </div>

      <div className="mt-3 flex items-start gap-2">
        <div className="min-w-0 flex-1">
          {err && <p className="m-0 text-body-sm text-danger">{err}</p>}
          {!run && <p className="m-0 text-body-sm text-ink-secondary">아직 결과가 없습니다.</p>}
          {/*
            **멈출 길을 준다.**

            실행이 죽어도 턴은 `running` 으로 남는다. 그러면 세션은 영원히 「도는 중」이고
            (실제로 6일짜리가 있었다), 빠져나올 방법은 세션을 통째로 닫는 것뿐이었다 —
            그때까지의 대화가 같이 사라진다.
          */}
          {turn.state === 'running' && (
            <button
              disabled={stopping}
              onClick={async () => {
                setStopping(true); setErr(null)
                try {
                  await api.post(`/api/doc-sessions/${sessionId}/turns/${turn.id}/cancel`, {})
                  onChanged()
                } catch (e) {
                  setErr((e as ApiError).message)
                } finally {
                  setStopping(false)
                }
              }}
              className="ml-2 rounded-md border border-line px-2 py-0.5 text-label text-ink-secondary hover:bg-inset hover:text-foreground disabled:opacity-50"
            >
              {stopping ? '멈추는 중' : '멈춤'}
            </button>
          )}

          {run && (
            <>
              <span className="text-body-sm text-ink-secondary">{RUN_STATE_LABEL[run.state] ?? run.state}</span>

              {run.steps.length > 0 && (
                <ol className="m-0 mt-2 list-none rounded-lg border border-line">
                  {run.steps.map((s) => (
                    <li key={s.id} className="border-b border-line px-2.5 py-1.5 last:border-b-0">
                      <div className="flex items-center gap-2 text-body-sm">
                        <span className="w-8 flex-none font-mono text-mono-sm text-ink-secondary">{s.seq}/{run.steps.length}</span>
                        <span className="flex-1 text-foreground">{s.label}</span>
                        <span className="flex-none text-label text-ink-secondary">{STEP_STATE_LABEL[s.state] ?? s.state}</span>
                      </div>
                      {/* 팀 문서를 무엇을 실었나 — 「그 문서를 왜 안 봤지」를 여기서 본다 */}
                      {s.kind === 'note' && <DocReport detail={s.detail} />}
                      {/* 되묻기 — 답하지 않으면 실행이 대기 상태로 남는다(홈에도 뜬다) */}
                      {s.kind === 'ask' && s.state === 'running' && (
                        <AskStep runId={run.id} step={s} onAnswered={onChanged} onError={setErr} />
                      )}
                    </li>
                  ))}
                </ol>
              )}

              {run.artifacts.map((a) => (
                <ArtifactBlock key={a.id} artifact={a} runId={run.id} onChanged={onChanged} onError={setErr} />
              ))}
            </>
          )}
        </div>
      </div>
    </li>
  )
}

function AskStep({
  runId, step, onAnswered, onError,
}: { runId: string; step: { id: string; label: string; detail: any }; onAnswered: () => void; onError: (m: string) => void }) {
  const [value, setValue] = useState('')
  const options: string[] = Array.isArray(step.detail?.options) ? step.detail.options : []

  return (
    <div className="mt-2 rounded-md border border-dashed border-line-strong bg-inset p-2">
      <p className="m-0 text-body-sm text-foreground">{step.detail?.question ?? step.label}</p>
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
          onClick={async () => {
            if (!value.trim()) return
            try { await api.post(`/api/runs/${runId}/answer`, { stepId: step.id, value }); onAnswered() }
            catch (e) { onError((e as ApiError).message) }
          }}
          disabled={!value.trim()}
          className="rounded-md border border-line px-2.5 py-1 text-label text-foreground hover:bg-panel disabled:opacity-60"
        >
          답하기
        </button>
      </div>
      <p className="m-0 mt-1 text-label text-ink-secondary">
        답할 때까지 기다립니다. «홈»에도 뜹니다.
      </p>
    </div>
  )
}

/**
 * 참조할 이슈 좁히기 (F-08 ②).
 *
 * 기본은 **에픽의 이슈 전부**다. 흐름이 「에픽의 팀 문서 + 에픽 하위 이슈 전부」를
 * 적재한다고 했고, 안 싣고 있던 것이 버그였다 — 이슈 번호를 대고 물으면 「그게
 * 무엇인지 모르겠다」가 돌아왔다.
 *
 * 좁히는 것은 사람이 정한다. 에픽에 이슈가 서른 개면 전부 싣는 것이 오히려 맥락을
 * 흐린다. **비우면 좁히지 않음** 이다 — 「하나도 안 봄」이 아니다.
 */
function RefIssues({ sessionId, onError }: { sessionId: string; onError: (m: string) => void }) {
  const [data, setData] = useState<{ candidates: Array<{ id: string; key: string; title: string }>; picked: string[] } | null>(null)
  const [open, setOpen] = useState(false)

  const load = useCallback(async () => {
    try { setData(await api.get(`/api/doc-sessions/${sessionId}/issues`)) } catch { /* 에픽이 없으면 없는 대로 */ }
  }, [sessionId])
  useEffect(() => { void load() }, [load])

  if (!data || data.candidates.length === 0) return null

  const toggle = async (id: string) => {
    const next = data.picked.includes(id) ? data.picked.filter((x) => x !== id) : [...data.picked, id]
    try { await api.put(`/api/doc-sessions/${sessionId}/issues`, { issueIds: next }); await load() }
    catch (e) { onError((e as ApiError).message) }
  }

  return (
    <div className="flex-none border-b border-line px-4 py-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-label uppercase tracking-[0.06em] text-ink-secondary">참조 이슈</span>
        <span className="text-label text-ink-secondary">
          {data.picked.length === 0 ? `에픽 전체 ${data.candidates.length}건` : `고른 ${data.picked.length}건`}
        </span>
        <button onClick={() => setOpen((v) => !v)} aria-expanded={open} className="rounded-md border border-line px-2 py-0.5 text-label text-ink-secondary hover:bg-inset hover:text-foreground">
          {open ? '닫기' : '좁히기'}
        </button>
        {data.picked.length > 0 && (
          <button
            onClick={async () => {
              try { await api.put(`/api/doc-sessions/${sessionId}/issues`, { issueIds: [] }); await load() }
              catch (e) { onError((e as ApiError).message) }
            }}
            className="rounded-md border border-line px-2 py-0.5 text-label text-ink-secondary hover:bg-inset hover:text-foreground"
          >
            전체로
          </button>
        )}
      </div>
      {open && (
        <ul className="m-0 mt-1.5 max-h-40 list-none overflow-auto">
          {data.candidates.map((c) => (
            <li key={c.id} className="py-0.5">
              <label className="flex items-center gap-2 text-label text-foreground">
                <input type="checkbox" checked={data.picked.includes(c.id)} onChange={() => void toggle(c.id)} />
                <span className="font-mono text-ink-secondary">{c.key}</span>
                <span className="truncate">{c.title}</span>
              </label>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** 올린 데이터 파일 한 줄. 요약 관련 칸은 첨부 요약 조각과 같은 모양이다. */
interface DataFileRow extends AttachmentDigestRow { mimeType?: string; createdAt?: string }

/**
 * 올린 데이터 파일 (F-08 ⑤).
 *
 * 격리 실행기도 실행 라우트도 있었는데 **올릴 자리가 없어서** 「데이터 올리고
 * 정리해 줘」가 통째로 안 됐다. 비개발 직군이 이 제품을 쓰는 이유가 그것인데.
 *
 * 맥락에 가는 것은 **요약**이다. 예전에는 매 턴 파일 앞 2000자를 글자로 바꿔 실었고,
 * png 를 올리면 깨진 글자가 프롬프트에 들어갔다. 지금은 붙일 때 한 번 읽어 요약을
 * 적어 두고, 원문은 AI 가 「요약만으로는 모르겠다」고 말한 턴에만 실린다.
 * 전문은 그대로 격리 실행기가 읽는다.
 *
 * 요약을 **칩 안에 접어 둔다** — 파일 이름을 누르면 펼쳐진다. 늘 펼쳐 두면 입력 칸 위가
 * 요약 글로 덮이고, 접어만 두면 AI 가 무엇을 읽었는지 확인할 길이 없다.
 */
function DataFiles({ sessionId, onError }: { sessionId: string; onError: (m: string) => void }) {
  const [files, setFiles] = useState<DataFileRow[]>([])
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState<string | null>(null)

  const load = useCallback(async () => {
    try { setFiles(await api.get(`/api/doc-sessions/${sessionId}/data`)) } catch { /* 없으면 없는 대로 */ }
  }, [sessionId])
  useEffect(() => { void load() }, [load])
  // 요약은 뒤에서 만들어진다 — 다 될 때까지 화면이 한 번씩 더 묻는다.
  usePendingDigests(files, load)

  const upload = async (file: File) => {
    setBusy(true)
    try {
      const buf = new Uint8Array(await file.arrayBuffer())
      let bin = ''
      for (const b of buf) bin += String.fromCharCode(b)
      // 브라우저가 형식을 모르면 **비워 보낸다** — 서버가 이름으로 짐작한다. 예전 기본값
      // `text/plain` 은 xlsx 를 글로 분류하게 만들었다.
      await api.post(`/api/doc-sessions/${sessionId}/data`, {
        filename: file.name, ...(file.type ? { mimeType: file.type } : {}), contentBase64: btoa(bin),
      })
      await load()
    } catch (e) { onError((e as ApiError).message) } finally { setBusy(false) }
  }

  const opened = files.find((f) => f.id === open)

  return (
    <div className="flex-none border-b border-line px-4 py-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-label uppercase tracking-[0.06em] text-ink-secondary">데이터</span>
        {files.map((f) => (
          <span key={f.id} className="inline-flex items-center gap-1 rounded-md border border-line bg-panel px-2 py-0.5 text-label text-foreground">
            <button
              onClick={() => setOpen(open === f.id ? null : f.id)}
              aria-expanded={open === f.id}
              className="rounded text-foreground hover:underline"
            >
              {f.filename}
            </button>
            <span className="text-ink-secondary">{Math.max(1, Math.round(f.bytes / 1024))}KB</span>
            <DigestState row={f} />
            <button
              onClick={async () => {
                try { await api.delete(`/api/doc-sessions/${sessionId}/data/${f.id}`); setOpen(null); await load() }
                catch (e) { onError((e as ApiError).message) }
              }}
              aria-label={`${f.filename} 빼기`}
              className="rounded text-ink-secondary hover:text-foreground"
            >
              ×
            </button>
          </span>
        ))}
        <label className="cursor-pointer rounded-md border border-line px-2 py-0.5 text-label text-ink-secondary hover:bg-inset hover:text-foreground">
          {busy ? '올리는 중' : '파일 올리기'}
          <input
            type="file" className="hidden" disabled={busy}
            onChange={(e) => { const f = e.target.files?.[0]; if (f) void upload(f); e.target.value = '' }}
          />
        </label>
        {files.length === 0 && (
          <span className="text-label text-ink-secondary">
            올리면 «정리해 줘» 라고 시킬 수 있습니다.
          </span>
        )}
      </div>

      {/* AI 가 이 파일을 무엇으로 알고 있나. 틀렸으면 여기서 다시 읽힌다. */}
      {opened && (
        <div className="mt-1.5 rounded-md border border-line bg-inset px-2 py-1.5">
          <p className="m-0 text-label text-foreground">{opened.filename}</p>
          <AttachmentDigestBody row={opened} onChanged={load} />
        </div>
      )}
    </div>
  )
}

/**
 * 산출물. **블랙박스 금지** — 표·그래프를 줬으면 그것을 만든 코드도 함께 준다(시안 Gen3).
 * 코드 실행은 격리된 곳에서 하고 바깥과 통신하지 않는다.
 */
function ArtifactBlock({ artifact, runId, onChanged, onError }: {
  artifact: RunArtifact; runId: string; onChanged: () => void; onError: (m: string) => void
}) {
  const [showCode, setShowCode] = useState(false)
  const [running, setRunning] = useState(false)
  const p = artifact.payload

  /**
   * 답에 파이썬 블록이 있으면 **사람이 눌러서** 격리된 곳에서 돌린다(F-08 ⑤).
   *
   * 코드가 나왔다고 저절로 돌면 그건 격리의 뜻이 아니다 — 「바깥과 끊긴 곳에서만
   * 돈다」는 약속은 «언제 도는지도 사람이 정한다» 를 포함한다.
   */
  const code = typeof p.text === 'string' ? /```python\n([\s\S]*?)```/.exec(p.text)?.[1]?.trim() : undefined

  return (
    <section className="mt-2 rounded-lg border border-line bg-panel p-3">
      <div className="flex items-center gap-2">
        <span className="text-label uppercase tracking-[0.06em] text-ink-secondary">{p.title ?? artifact.kind}</span>
        <div className="flex-1" />
        {p.code && (
          <button onClick={() => setShowCode((v) => !v)} className="rounded-md border border-line px-2 py-0.5 text-label text-foreground hover:bg-inset">
            {showCode ? '코드 닫기' : '쓴 코드 보기'}
          </button>
        )}
        {code && (
          <button
            disabled={running}
            onClick={async () => {
              setRunning(true)
              try { await api.post(`/api/runs/${runId}/sandbox`, { code }); onChanged() }
              catch (e) { onError((e as ApiError).message) } finally { setRunning(false) }
            }}
            className="rounded-md border border-line px-2 py-0.5 text-label text-foreground hover:bg-inset disabled:opacity-60"
          >
            {running ? '격리 실행 중' : '격리 실행'}
          </button>
        )}
      </div>

      {p.text && <Markdown text={String(p.text)} size="md" className="mt-2" />}

      {/*
        격리 실행이 만든 그림. **예전에는 서버가 돌려주는데 화면이 안 그렸다** —
        「표·그래프를 반환한다」가 계약인데 사람 눈에는 아무것도 안 보였다.
        AI 도 다음 턴에 이 그림을 본다(자기가 만든 축이 잘렸는지 스스로 짚게).
      */}
      {Array.isArray(p.artifacts) && p.artifacts.filter((a: any) => a?.kind === 'chart' && a?.preview).map((a: any) => (
        <figure key={String(a.name)} className="m-0 mt-2">
          <img
            src={String(a.preview)}
            alt={`격리 실행이 만든 그림 — ${String(a.name)}`}
            className="max-w-full rounded-md border border-line bg-canvas"
          />
          <figcaption className="mt-1 text-label text-ink-secondary">{String(a.name)}</figcaption>
        </figure>
      ))}

      {Array.isArray(p.table) && p.table.length > 0 && (
        <table className="mt-2 w-full border-collapse text-body-sm">
          <thead>
            <tr className="border-b border-line text-left">
              {Object.keys(p.table[0]).map((k) => (
                <th key={k} className="px-2 py-1 text-label font-semibold uppercase tracking-[0.06em] text-ink-secondary">{k}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {p.table.map((row: Record<string, unknown>, i: number) => (
              <tr key={i} className="border-b border-line">
                {Object.values(row).map((v, j) => <td key={j} className="px-2 py-1 text-foreground">{String(v)}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {showCode && p.code && (
        <>
          <pre className="m-0 mt-2 overflow-x-auto rounded-md border border-line bg-code-surface p-2 font-mono text-mono-sm text-foreground">
            {String(p.code)}
          </pre>
          <p className="m-0 mt-1 text-label text-ink-secondary">
            바깥과 끊긴 곳에서 실행한 코드입니다.
          </p>
        </>
      )}

      {artifact.grounds.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {artifact.grounds.map((g) => (
            <span key={g.id} className="inline-flex items-center gap-1 rounded-md border border-line bg-canvas px-2 py-0.5 text-label text-ink-secondary">
              <Icon paths={icons.link} size={10} className="flex-none" />
              근거 · {g.quote || g.kind}
            </span>
          ))}
        </div>
      )}

      {(p.text || p.table) && (
        <div className="mt-3 flex gap-2">
          <button
            onClick={async () => {
              try { await api.post('/api/docs', { title: String(p.title ?? '세션 산출물'), content: String(p.text ?? '') }) }
              catch (e) { onError((e as ApiError).message) }
            }}
            className="rounded-md border border-line px-2.5 py-1 text-label text-foreground hover:bg-inset"
          >
            개인 문서로 저장
          </button>
          <span className="self-center text-label text-ink-secondary">팀 문서가 되려면 팀장 승인이 필요합니다.</span>
        </div>
      )}
    </section>
  )
}
