import { useCallback, useEffect, useState } from 'react'
import { api, ApiError } from '@/lib/api'
import { cn } from '@/lib/cn'
import { Icon, icons } from '@/components/icon'

/**
 * `craft-session` — 일반 세션(R-77~R-79). 시안 Gen1~4.
 *
 * 코딩 세션과 갈라지는 지점 하나 — **로컬 폴더를 한 번도 묻지 않는다.**
 * 여기서 도는 것은 글이지 코드가 아니다. 근거는 팀 문서·이슈·코멘트이고,
 * 코드를 돌려야 하면 **격리된 곳에서 돌리고 쓴 코드를 보여 준다**(시안 Gen3).
 * 블랙박스 금지 — 결과만 주고 어떻게 얻었는지 감추지 않는다.
 *
 * 스킬은 **저마다 다른 입력**을 받는다. 공통 폼을 재사용하지 않는다(시안 Gen1).
 */

interface Session { id: string; title: string; kind: string; closedAt: string | null; createdAt: string }
interface Turn { id: string; seq: number; input: string; runId: string | null; state: string; createdAt: string }
interface Skill { id: string; name: string; descript: string; published: boolean; ownerId: string }
interface SkillFull extends Skill { currentSteps: Array<{ title: string; inputs?: unknown; grounds?: string[]; ask?: string; check?: string }> }
interface EpicRow { id: string; title: string }

interface RunArtifact { id: string; kind: string; payload: Record<string, any>; accepted: boolean; grounds: Array<{ id: string; kind: string; refId: string; quote: string }> }
interface RunDetail {
  id: string; state: string; terminalReason: string | null
  steps: Array<{ id: string; seq: number; kind: string; label: string; state: string; detail: any }>
  artifacts: RunArtifact[]
}

const RUN_STATE_LABEL: Record<string, string> = {
  queued: '기다리는 중', running: '도는 중', awaiting: '되묻는 중', done: '끝남', failed: '실패', cancelled: '취소됨',
}
const STEP_STATE_LABEL: Record<string, string> = {
  queued: '대기', running: '진행 중', done: '완료', failed: '실패', skipped: '건너뜀',
}

export function CraftSession() {
  const [sessions, setSessions] = useState<Session[]>([])
  const [skills, setSkills] = useState<Skill[]>([])
  const [epics, setEpics] = useState<EpicRow[]>([])
  const [openId, setOpenId] = useState<string | null>(null)
  const [pickedSkill, setPickedSkill] = useState<string | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const [offline, setOffline] = useState(false)
  const [creating, setCreating] = useState(false)

  const load = useCallback(async () => {
    try {
      const list = await api.get<Session[]>('/api/general-sessions')
      setSessions(list)
      setOffline(false); setFailed(null)
      setOpenId((cur) => cur ?? list.find((s) => !s.closedAt)?.id ?? null)
    } catch (e) {
      const err = e as ApiError
      setOffline(err.isOffline); setFailed(err.message)
    }
  }, [])

  useEffect(() => { void load() }, [load])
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
              {common.map((s) => (
                <button
                  key={s.id}
                  onClick={() => setPickedSkill(s.id)}
                  aria-current={pickedSkill === s.id ? 'page' : undefined}
                  className={cn('block w-full truncate rounded-md px-2 py-1 text-left text-body-sm',
                    pickedSkill === s.id ? 'bg-inset font-semibold text-foreground' : 'text-ink-secondary hover:bg-inset hover:text-foreground')}
                >
                  {s.name}
                </button>
              ))}
            </>
          )}
          {mine.length > 0 && (
            <>
              <p className="m-0 px-1 pb-1 pt-3 text-label tracking-[0.06em] text-ink-secondary">내 것</p>
              {mine.map((s) => (
                <button
                  key={s.id}
                  onClick={() => setPickedSkill(s.id)}
                  aria-current={pickedSkill === s.id ? 'page' : undefined}
                  className={cn('block w-full truncate rounded-md px-2 py-1 text-left text-body-sm',
                    pickedSkill === s.id ? 'bg-inset font-semibold text-foreground' : 'text-ink-secondary hover:bg-inset hover:text-foreground')}
                >
                  {s.name}
                </button>
              ))}
            </>
          )}

          <p className="m-0 px-1 pb-1 pt-4 text-label tracking-[0.06em] text-ink-secondary">내 세션</p>
          {sessions.length === 0 && <p className="m-0 px-1 py-1 text-body-sm text-ink-secondary">아직 없습니다.</p>}
          {sessions.map((s) => (
            <button
              key={s.id}
              onClick={() => { setOpenId(s.id); setPickedSkill(null) }}
              aria-current={openId === s.id && !pickedSkill ? 'page' : undefined}
              className={cn('flex w-full items-center gap-1.5 rounded-md px-2 py-1 text-left text-body-sm',
                openId === s.id && !pickedSkill ? 'bg-inset font-semibold text-foreground' : 'text-ink-secondary hover:bg-inset hover:text-foreground')}
            >
              <span className="truncate">{s.title}</span>
              {s.closedAt && <span className="ml-auto flex-none text-label text-ink-secondary">닫힘</span>}
            </button>
          ))}
        </div>
      </nav>

      {pickedSkill
        ? <SkillLauncher key={pickedSkill} skillId={pickedSkill} sessions={sessions} offline={offline} onRan={(sid) => { setPickedSkill(null); setOpenId(sid); void load() }} />
        : !openId
          ? (
            <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2">
              <p className="m-0 text-body text-foreground">{failed && !offline ? failed : '스킬을 고르거나 세션을 여세요.'}</p>
              <p className="m-0 text-body-sm text-ink-secondary">여기서는 로컬 폴더를 한 번도 묻지 않습니다.</p>
            </div>
          )
          : <SessionView key={openId} sessionId={openId} offline={offline} onChanged={() => void load()} />}

      {creating && (
        <NewSession
          epics={epics}
          onCancel={() => setCreating(false)}
          onCreated={(id) => { setCreating(false); setOpenId(id); setPickedSkill(null); void load() }}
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
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-scrim p-4" role="dialog" aria-modal="true" aria-label="새 일반 세션">
      <div className="w-full max-w-sm rounded-xl border border-line bg-panel p-4">
        <h2 className="m-0 text-body font-semibold text-foreground">새 일반 세션</h2>
        {epics.length === 0
          ? (
            <>
              <p className="m-0 mt-2 text-body-sm text-foreground">먼저 에픽이 있어야 합니다.</p>
              <p className="m-0 mt-1 text-body-sm text-ink-secondary">세션의 컨텍스트 경계가 에픽입니다.</p>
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
                      const s = await api.post<{ id: string }>('/api/general-sessions', { epicId, title: title.trim() })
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

/** 스킬마다 입력이 다르다 — **공통 폼을 재사용하지 않는다**(시안 Gen1). */
function SkillLauncher({
  skillId, sessions, offline, onRan,
}: { skillId: string; sessions: Session[]; offline: boolean; onRan: (sessionId: string) => void }) {
  const [skill, setSkill] = useState<SkillFull | null>(null)
  const [inputs, setInputs] = useState<Record<string, string>>({})
  const [sessionId, setSessionId] = useState(sessions.find((s) => !s.closedAt)?.id ?? '')
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    void api.get<SkillFull>(`/api/skills/${skillId}`).then(setSkill).catch((e) => setErr((e as ApiError).message))
  }, [skillId])

  if (!skill) return <div className="flex min-h-0 flex-1 items-center justify-center text-body-sm text-ink-secondary">불러오는 중입니다.</div>

  const steps = skill.currentSteps ?? []
  // 각 단계가 선언한 입력을 모아 **이 스킬만의 폼**을 만든다
  const fields = [...new Set(steps.flatMap((s) => {
    const v = s.inputs
    if (Array.isArray(v)) return v.map(String)
    if (v && typeof v === 'object') return Object.keys(v as Record<string, unknown>)
    return []
  }))]
  const grounds = [...new Set(steps.flatMap((s) => s.grounds ?? []))]

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <header className="flex h-12 flex-none items-center gap-2 border-b border-border bg-panel px-4">
        <h1 className="m-0 text-heading text-foreground">{skill.name}</h1>
        <span className="font-mono text-mono-sm text-ink-secondary">입력 {fields.length}개 · 단계 {steps.length}</span>
      </header>

      <div className="min-h-0 min-w-0 flex-1 overflow-auto px-4 py-4">
        {err && <p className="m-0 mb-3 text-body-sm text-danger">{err}</p>}
        {skill.descript && <p className="m-0 mb-3 text-body-sm text-ink-secondary">{skill.descript}</p>}

        {fields.length === 0
          ? <p className="m-0 text-body-sm text-ink-secondary">받을 입력이 없습니다. 바로 실행할 수 있습니다.</p>
          : fields.map((f) => (
            <label key={f} className="mb-3 block">
              <span className="block text-label text-ink-secondary">{f}</span>
              <input
                value={inputs[f] ?? ''}
                onChange={(e) => setInputs((p) => ({ ...p, [f]: e.target.value }))}
                aria-label={f}
                className="mt-1 w-full max-w-md rounded-md border border-line bg-canvas px-2.5 py-1.5 text-body-sm text-foreground"
              />
            </label>
          ))}

        <div className="mt-4 flex items-end gap-2">
          <label>
            <span className="block text-label text-ink-secondary">어느 세션에서</span>
            <select
              value={sessionId}
              onChange={(e) => setSessionId(e.target.value)}
              className="mt-1 rounded-md border border-line bg-canvas px-2 py-1.5 text-body-sm text-foreground"
            >
              <option value="">고르세요</option>
              {sessions.filter((s) => !s.closedAt).map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}
            </select>
          </label>
          <button
            onClick={async () => {
              if (!sessionId) { setErr('실행할 세션을 골라야 합니다.'); return }
              setBusy(true); setErr(null)
              try {
                await api.post(`/api/skills/${skillId}/run`, { sessionId, inputs })
                onRan(sessionId)
              } catch (e) { setErr((e as ApiError).message) } finally { setBusy(false) }
            }}
            disabled={offline || busy || !sessionId}
            className="rounded-md bg-accent px-3 py-1.5 text-label font-medium text-accent-fg hover:bg-accent-hover disabled:opacity-60"
          >
            {busy ? '실행 중' : '실행'}
          </button>
        </div>

        <section className="mt-6">
          <div className="flex items-center gap-2">
            <h2 className="m-0 text-label font-semibold uppercase tracking-[0.06em] text-ink-secondary">이 스킬이 무엇을 근거로 보는가</h2>
            <span className="h-px flex-1 bg-line" />
          </div>
          {grounds.length === 0
            ? <p className="m-0 mt-2 text-body-sm text-warning">근거 선언이 없습니다 — 결과가 «근거 없음»으로만 나옵니다.</p>
            : (
              <ul className="m-0 mt-2 list-none">
                {grounds.map((g) => <li key={g} className="py-0.5 text-body-sm text-foreground">· {g}</li>)}
              </ul>
            )}
          <p className="m-0 mt-2 text-body-sm text-ink-secondary">로컬 폴더는 묻지 않습니다.</p>
        </section>

        <ol className="m-0 mt-6 list-none">
          {steps.map((s, i) => (
            <li key={i} className="flex items-center gap-2 border-b border-line py-1.5 text-body-sm">
              <span className="w-4 flex-none font-mono text-mono-sm text-ink-secondary">{i + 1}</span>
              <span className="flex-1 text-foreground">{s.title}</span>
              {s.ask && <span className="text-label text-ink-secondary">되묻기</span>}
            </li>
          ))}
        </ol>
      </div>
    </div>
  )
}

// ────────────────────────── 세션 한 장 ──────────────────────────

function SessionView({ sessionId, offline, onChanged }: { sessionId: string; offline: boolean; onChanged: () => void }) {
  const [session, setSession] = useState<(Session & { turns: Turn[] }) | null>(null)
  const [input, setInput] = useState('')
  const [note, setNote] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    try {
      setSession(await api.get<Session & { turns: Turn[] }>(`/api/general-sessions/${sessionId}`))
    } catch (e) {
      setNote((e as ApiError).message)
    }
  }, [sessionId])

  useEffect(() => { void load() }, [load])

  if (!session) return <div className="flex min-h-0 flex-1 items-center justify-center text-body-sm text-ink-secondary">불러오는 중입니다.</div>

  const closed = !!session.closedAt

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <header className="flex h-12 flex-none items-center gap-2 border-b border-border bg-panel px-4">
        <h1 className="m-0 text-heading text-foreground">{session.title}</h1>
        {closed && <span className="rounded-sm bg-inset px-1.5 py-0.5 text-label text-ink-secondary">닫힘</span>}
        <div className="flex-1" />
        {!closed && (
          <button
            onClick={async () => {
              try { await api.post(`/api/general-sessions/${sessionId}/close`, {}); await load(); onChanged() }
              catch (e) { setNote((e as ApiError).message) }
            }}
            className="rounded-md border border-line px-2.5 py-1 text-label text-foreground hover:bg-inset"
          >
            세션 닫기
          </button>
        )}
      </header>

      {note && <p className="m-0 flex-none border-b border-line bg-danger-surface px-4 py-2 text-body-sm text-danger">{note}</p>}

      <div className="min-h-0 min-w-0 flex-1 overflow-auto px-4 py-4">
        {(session.turns ?? []).length === 0
          ? <p className="m-0 text-body-sm text-ink-secondary">무엇을 만들지 말로 적으면 됩니다. 로컬 폴더는 묻지 않습니다.</p>
          : (
            <ul className="m-0 flex list-none flex-col gap-4">
              {[...session.turns].reverse().map((t) => <TurnBlock key={t.id} turn={t} onChanged={() => void load()} />)}
            </ul>
          )}
      </div>

      <div className="flex-none border-t border-border bg-panel px-4 py-3">
        <div className="flex gap-2">
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              // 엔터로 보낸다. 줄바꿈은 Shift+Enter.
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send() }
            }}
            rows={2}
            disabled={closed || offline}
            placeholder={closed ? '닫힌 세션입니다.' : '무엇을 만들지 말로 입력'}
            aria-label="세션 입력"
            className="flex-1 rounded-md border border-line bg-canvas px-3 py-2 text-body-sm text-foreground disabled:opacity-60"
          />
          <button
            onClick={() => void send()}
            disabled={closed || offline || busy || !input.trim()}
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
      await api.post(`/api/general-sessions/${sessionId}/turns`, { input: input.trim() })
      setInput('')
      await load()
    } catch (e) {
      setNote((e as ApiError).message)
    } finally {
      setBusy(false)
    }
  }
}

function TurnBlock({ turn, onChanged }: { turn: Turn; onChanged: () => void }) {
  const [run, setRun] = useState<RunDetail | null>(null)
  const [err, setErr] = useState<string | null>(null)

  useEffect(() => {
    if (!turn.runId) return
    void api.get<RunDetail>(`/api/runs/${turn.runId}`).then(setRun).catch(() => setRun(null))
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
          {!run && <p className="m-0 text-body-sm text-ink-secondary">아직 결과가 없습니다.</p>}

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
                      {/* 되묻기 — 답하지 않으면 실행이 대기 상태로 남는다(홈에도 뜬다) */}
                      {s.kind === 'ask' && s.state === 'running' && (
                        <AskStep runId={run.id} step={s} onAnswered={onChanged} onError={setErr} />
                      )}
                    </li>
                  ))}
                </ol>
              )}

              {run.artifacts.map((a) => <ArtifactBlock key={a.id} artifact={a} onError={setErr} />)}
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
        답하지 않으면 실행이 대기 상태로 남습니다 — 「홈」에도 나타납니다.
      </p>
    </div>
  )
}

/**
 * 산출물. **블랙박스 금지** — 표·그래프를 줬으면 그것을 만든 코드도 함께 준다(시안 Gen3).
 * 코드 실행은 격리된 곳에서 하고 바깥과 통신하지 않는다.
 */
function ArtifactBlock({ artifact, onError }: { artifact: RunArtifact; onError: (m: string) => void }) {
  const [showCode, setShowCode] = useState(false)
  const p = artifact.payload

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
      </div>

      {p.text && <p className="m-0 mt-2 whitespace-pre-wrap text-body-sm text-foreground">{String(p.text)}</p>}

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
            격리된 곳에서 실행 · 바깥과 통신 차단 — 블랙박스 금지.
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
          <span className="self-center text-label text-ink-secondary">팀장 승인을 거쳐야 팀 문서가 됩니다.</span>
        </div>
      )}
    </section>
  )
}
