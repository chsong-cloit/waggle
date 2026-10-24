import { useCallback, useEffect, useRef, useState } from 'react'
import { josa } from '@waggle/contracts'
import { api, ApiError, errorText } from '@/lib/api'
import { cn } from '@/lib/cn'
import { useStream } from '@/lib/use-stream'
import { getMe } from '@/lib/auth'
import { Icon, icons } from '@/components/icon'
import { Avatar, DueChip, OfflineNotice, PriorityBadge, TypeBadge } from '@/components/primitives'

/**
 * `board` — 판(R-29~R-35).
 *
 * **열은 상태가 정한다.** 판이 자기 열을 갖지 않으므로 워크플로에서 상태를 지우면
 * 열도 같이 사라진다 — 판이 없는 상태를 가리키는 일이 생기지 않는다.
 *
 * 옮기지 못할 때는 **끌던 카드 자리에서** 이유를 말한다(시안 Board4). 화면 어딘가의
 * 배너로 밀어 두면 무엇을 옮기려다 막혔는지 되짚어야 한다.
 *
 * 드래그에는 **항상 대체 경로가 있다**(R-82). 카드의 «옮기기» 메뉴가 그것이다.
 */

interface Column { id: string; name: string; category: string; count: number; limit: number | null }
interface Card {
  id: string; key: string; title: string; type: string
  statusId: string; assigneeId: string | null; epicId: string | null
  priority: string; size: number | null; dueOn: string | null
  blocked: boolean; overridden: boolean; version: number
}
interface Swimlane { key: string; label: string; progress: { done: number; total: number; percent: number } | null; cards: Card[] }
interface BoardData {
  sprint: { id: string; name: string; goal: string; state: string; daysLeft: number | null } | null
  swimlaneBy: string
  total: number
  filtered: number
  columns: Column[]
  swimlanes: Swimlane[]
}
interface Sprint { id: string; name: string; state: string; startsOn: string; endsOn: string }
interface Member { id: string; name: string; active: boolean }
interface EpicRow { id: string; title: string }

interface Check { type: string; label: string; ok: boolean; message: string; goTo?: { kind: string; ref: string } }
interface Deny { card: Card; to: string; toName: string; total: number; failedCount: number; checks: Check[] }

/**
 * 스프린트를 시작·종료할 수 있나 — 권한 스킴의 `sprint_manage`(기본 팀장·관리자, A-13.1).
 * 서버가 막는 표와 같은 `/me` 의 `permissions` 를 읽는다. 못 하는 사람에게 «스프린트 종료»를 보여 주면 눌러 봐야 거절이다.
 */
const canManageSprints = (): boolean => !!getMe()?.permissions?.some((p) => p === '*' || p === 'sprint_manage')

const SWIMLANE_OPTIONS = [
  { id: 'epic', label: '에픽' },
  { id: 'assignee', label: '담당' },
  { id: 'priority', label: '우선순위' },
  { id: 'none', label: '없음' },
] as const

const QUICK_FILTERS = [
  { id: 'mine', label: '내 것' },
  { id: 'due', label: '마감 임박' },
  { id: 'blocked', label: '막힌 것' },
] as const

export function Board({ openClose = false }: { openClose?: boolean } = {}) {
  const [data, setData] = useState<BoardData | null>(null)
  const [sprints, setSprints] = useState<Sprint[]>([])
  const [members, setMembers] = useState<Member[]>([])
  const [epics, setEpics] = useState<EpicRow[]>([])
  const [sprintId, setSprintId] = useState<string>('')
  const [swimlaneBy, setSwimlaneBy] = useState<string>('epic')
  const [quick, setQuick] = useState<Set<string>>(new Set())
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set())

  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState<string | null>(null)
  const [offline, setOffline] = useState(false)
  const [deny, setDeny] = useState<Deny | null>(null)
  const [overrideFor, setOverrideFor] = useState<Deny | null>(null)
  const [dragging, setDragging] = useState<Card | null>(null)
  const [over, setOver] = useState<string | null>(null)
  const [closing, setClosing] = useState(false)
  const [planning, setPlanning] = useState(false)
  /**
   * «담았습니다. 되돌리기»(10초) — **판이 들고 있는다.** 창 안에 두면 담기가 끝나 창이 내려갈 때 안내도 같이
   * 사라져, 10초 되돌리기를 약속하고 보여 주지 못했다(R-108).
   */
  const [planUndo, setPlanUndo] = useState<string | null>(null)
  const [planUndoErr, setPlanUndoErr] = useState<string | null>(null)
  const sprintManager = canManageSprints()

  /**
   * 목록에서 «스프린트 종료»로 들어온 경우 — 종료 창을 바로 연다.
   *
   * 종료는 판이 소유한 행위지만 스프린트가 늘어서 있는 곳은 목록이다. 거기서
   * «보드로» 한 번, 다시 «스프린트 종료» 한 번을 누르게 하면 그 사이에서 길을 잃는다.
   * 주소의 표식은 한 번 쓰고 지운다 — 새로고침할 때마다 창이 다시 뜨지 않게.
   */
  useEffect(() => {
    if (!openClose) return
    if (canManageSprints()) setClosing(true)
    window.history.replaceState(null, '', '#/board')
  }, [openClose])

  const meId = getMe()?.user.id ?? null

  /**
   * 판 한 장을 다시 읽는다.
   *
   * **늦게 온 옛 응답이 새 응답을 덮지 않게** 요청마다 번호를 붙인다. 스프린트를
   * 고르기 전에 나간 요청이 뒤늦게 도착해 «담긴 이슈가 없습니다»로 판을 비우는 일이
   * 실제로 있었다 — 화면은 비었는데 서버에는 있는 상태다.
   */
  const seq = useRef(0)
  const load = useCallback(async (sid: string) => {
    const mine = ++seq.current
    setLoading(true); setFailed(null)
    try {
      const d = await api.get<BoardData>(`/api/board?sprintId=${encodeURIComponent(sid)}&swimlane=${swimlaneBy}`)
      if (mine !== seq.current) return
      setData(d)
      setOffline(false)
    } catch (e) {
      if (mine !== seq.current) return
      const err = e as ApiError
      setOffline(err.isOffline)
      setFailed(err.message)
    } finally {
      if (mine === seq.current) setLoading(false)
    }
  }, [swimlaneBy])

  useEffect(() => {
    void (async () => {
      // 에픽 이름은 판 응답에 없다 — 카드가 «에픽»을 늘 말하려면 여기서 함께 읽는다
      // (백로그가 이미 같은 방식이다).
      const [sp, mem, ep] = await Promise.allSettled([
        api.get<Sprint[]>('/api/sprints'),
        api.get<Member[]>('/api/members'),
        api.get<EpicRow[]>('/api/epics'),
      ])
      if (mem.status === 'fulfilled') setMembers(mem.value)
      if (ep.status === 'fulfilled') setEpics(ep.value)
      if (sp.status === 'fulfilled') {
        setSprints(sp.value)
        const active = sp.value.find((s) => s.state === 'active')
        setSprintId(active?.id ?? '')
      }
    })()
  }, [])

  useEffect(() => { void load(sprintId) }, [load, sprintId])

  // **판은 팀의 화면이다.** 남이 카드를 옮기면 여기도 따라간다 — 새로 고치라고 하지 않는다.
  useStream(['issue', 'sprint'], () => { void load(sprintId) })

  const active = sprints.find((s) => s.id === sprintId)

  // 빠른 조건은 **화면에서 거른다** — 서버 왕복 없이 즉시 반응해야 판을 훑는 리듬이 끊기지 않는다.
  const passes = (c: Card): boolean => {
    if (quick.has('mine') && c.assigneeId !== meId) return false
    if (quick.has('blocked') && !c.blocked) return false
    if (quick.has('due')) {
      if (!c.dueOn) return false
      const days = (new Date(c.dueOn).getTime() - Date.now()) / 86_400_000
      if (days > 3) return false
    }
    return true
  }

  const lanes = (data?.swimlanes ?? [])
    .map((l) => ({ ...l, cards: l.cards.filter(passes) }))
    .filter((l) => l.cards.length > 0 || quick.size === 0)

  const shown = lanes.reduce((n, l) => n + l.cards.length, 0)

  const drop = async (card: Card, to: string, override?: string) => {
    if (card.statusId === to) return
    setDeny(null)
    try {
      await api.post(`/api/issues/${card.id}/transition`, {
        to, version: card.version, ...(override ? { override: { reason: override } } : {}),
      })
      setOverrideFor(null)
      void load(sprintId)
    } catch (e) {
      const err = e as ApiError
      const d = err.detail as { to: string; total: number; failedCount: number; checks: Check[] } | undefined
      if (err.code === 'transition_denied' && d?.checks) {
        setDeny({ card, to, toName: d.to, total: d.total, failedCount: d.failedCount, checks: d.checks })
      } else {
        setFailed(err.message)
      }
    }
  }

  if (loading && !data) return <p className="m-0 p-4 text-body-sm text-ink-secondary">불러오는 중입니다.</p>

  // 진행 중인 스프린트가 없으면 판이 아니라 **백로그**로 보낸다 — 빈 열 넉 장은
  // 아무 말도 하지 않는다. 계획은 저기 한 곳에서만 한다(두 벌로 두면 한쪽만 고쳐진다).
  if (!sprintId) {
    return (
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3">
        <p className="m-0 text-body text-foreground">진행 중인 스프린트가 없습니다.</p>
        <p className="m-0 text-body-sm text-ink-secondary">백로그에서 담을 것을 고르고 시작하세요.</p>
        <a href="#/backlog" className="rounded-lg bg-accent px-4 py-2 text-body-sm font-medium text-accent-fg no-underline hover:bg-accent-hover">
          백로그로
        </a>
      </div>
    )
  }

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <header className="flex h-12 flex-none items-center gap-3 border-b border-border bg-panel px-4">
        <h1 className="m-0 flex-none text-heading text-foreground">보드</h1>
        {active && <span className="min-w-0 truncate text-body-sm text-ink-secondary">· {active.name}</span>}
        <div className="flex-1" />
        <label className="flex flex-none items-center gap-1.5 text-body-sm text-ink-secondary">
          묶기
          <select
            value={swimlaneBy}
            onChange={(e) => setSwimlaneBy(e.target.value)}
            className="rounded-md border border-line bg-canvas px-2 py-1 text-body-sm text-foreground"
          >
            {SWIMLANE_OPTIONS.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
          </select>
        </label>
        <a href="#/backlog" className="flex-none rounded-md border border-line px-2.5 py-1 text-body-sm text-foreground no-underline hover:bg-inset">
          백로그
        </a>
        {/* 스프린트 계획은 문서보다 말로 먼저 정해진다 — 그 말을 그대로 받아 스토리로 쪼갠다 */}
        <button
          onClick={() => setPlanning(true)}
          className="flex-none whitespace-nowrap rounded-md border border-line px-2.5 py-1 text-body-sm text-foreground hover:bg-inset"
        >
          AI로 스토리 짜기
        </button>
        {data?.sprint?.state === 'active' && sprintManager && (
          <button onClick={() => setClosing(true)} className="flex-none whitespace-nowrap rounded-md border border-line px-2.5 py-1 text-body-sm text-foreground hover:bg-inset">
            스프린트 종료
          </button>
        )}
      </header>

      {data?.sprint?.goal && (
        <p className="m-0 flex-none border-b border-line bg-panel px-4 py-1.5 text-body-sm text-ink-secondary">
          목표: {data.sprint.goal}
          {data.sprint.daysLeft !== null && <span> · 남은 {data.sprint.daysLeft}일</span>}
        </p>
      )}

      {offline && <OfflineNotice />}
      {failed && !offline && (
        <p className="m-0 flex-none border-b border-line bg-danger-surface px-4 py-2 text-body-sm text-danger">{failed}</p>
      )}

      <div className="flex flex-none flex-wrap items-center gap-2 border-b border-line px-4 py-2">
        {QUICK_FILTERS.map((f) => (
          <button
            key={f.id}
            onClick={() => setQuick((prev) => {
              const next = new Set(prev)
              if (next.has(f.id)) next.delete(f.id)
              else next.add(f.id)
              return next
            })}
            aria-pressed={quick.has(f.id)}
            className={cn(
              'rounded-md border px-2.5 py-1 text-body-sm',
              quick.has(f.id) ? 'border-line-strong bg-inset font-semibold text-foreground' : 'border-line bg-panel text-ink-secondary hover:bg-inset',
            )}
          >
            {f.label}
          </button>
        ))}
        {quick.size > 0 && data && (
          <span className="font-mono text-mono text-ink-secondary">
            필터 적용 중 — 전체 {data.total}건 중 {shown}건
          </span>
        )}
      </div>

      {/* 열 머리 — 상한을 넘으면 «넘었다»고 말한다. 넘긴 것을 막지는 않는다(막으면 일이 멈춘다) */}
      <div className="flex flex-none gap-3 border-b border-border px-4 py-2">
        {(data?.columns ?? []).map((c) => {
          const overLimit = c.limit !== null && c.count > c.limit
          return (
            <div key={c.id} className="flex min-w-0 flex-1 items-center gap-2">
              <span className="truncate text-body font-semibold text-foreground">{c.name}</span>
              <span className={cn('font-mono text-mono', overLimit ? 'text-danger' : 'text-ink-secondary')}>
                {c.limit !== null ? `${c.count} / ${c.limit}` : c.count}
              </span>
              {overLimit && (
                <span className="inline-flex items-center gap-1 rounded-sm bg-danger-surface px-1.5 py-0.5 text-body-sm text-danger">
                  <Icon paths={icons.warning} size={12} className="flex-none" />
                  상한 {c.limit} 초과
                </span>
              )}
            </div>
          )
        })}
      </div>

      <div className="min-h-0 min-w-0 flex-1 overflow-auto px-4 py-3">
        {lanes.length === 0 && (
          <p className="m-0 py-8 text-center text-body-sm text-ink-secondary">
            {quick.size > 0 ? '조건에 맞는 카드가 없습니다.' : '이 스프린트에 담긴 이슈가 없습니다.'}
          </p>
        )}

        {lanes.map((lane) => {
          const isCollapsed = collapsed.has(lane.key)
          return (
            <section key={lane.key} className="mb-4">
              {data?.swimlaneBy !== 'none' && (
                <div className="mb-1.5 flex items-center gap-2">
                  <button
                    onClick={() => setCollapsed((prev) => {
                      const next = new Set(prev)
                      if (next.has(lane.key)) next.delete(lane.key)
                      else next.add(lane.key)
                      return next
                    })}
                    aria-expanded={!isCollapsed}
                    className="flex items-center gap-1.5 rounded-md px-1.5 py-0.5 text-body font-semibold text-foreground hover:bg-inset"
                  >
                    <Icon paths={icons.chevronRight} size={14} className={cn('flex-none', !isCollapsed && 'rotate-90')} />
                    {lane.label}
                  </button>
                  {lane.progress
                    ? (
                      <span className="font-mono text-mono text-ink-secondary">
                        {lane.progress.done}/{lane.progress.total} ({lane.progress.percent}%)
                      </span>
                    )
                    : <span className="font-mono text-mono text-ink-secondary">{lane.cards.length}건</span>}
                  <span className="h-px flex-1 bg-line" />
                </div>
              )}

              {!isCollapsed && (
                <div className="flex gap-3">
                  {(data?.columns ?? []).map((col) => {
                    const cards = lane.cards.filter((c) => c.statusId === col.id)
                    const dropKey = `${lane.key}:${col.id}`
                    return (
                      <div
                        key={col.id}
                        onDragOver={(e) => { e.preventDefault(); setOver(dropKey) }}
                        onDragLeave={() => setOver((k) => (k === dropKey ? null : k))}
                        onDrop={(e) => {
                          e.preventDefault(); setOver(null)
                          if (dragging) void drop(dragging, col.id)
                        }}
                        className={cn(
                          'flex min-h-16 min-w-0 flex-1 flex-col gap-2 rounded-lg border p-2',
                          over === dropKey ? 'border-drop-line bg-drop-surface' : 'border-transparent',
                        )}
                      >
                        {cards.map((c) => (
                          <BoardCard
                            key={c.id}
                            card={c}
                            columns={data?.columns ?? []}
                            members={members}
                            epicTitle={epics.find((e) => e.id === c.epicId)?.title ?? null}
                            onDragStart={() => setDragging(c)}
                            onDragEnd={() => { setDragging(null); setOver(null) }}
                            onMove={(to) => void drop(c, to)}
                            denied={deny?.card.id === c.id ? deny : null}
                            onDismissDeny={() => setDeny(null)}
                            onAskOverride={() => { if (deny) { setOverrideFor(deny); setDeny(null) } }}
                          />
                        ))}
                      </div>
                    )
                  })}
                </div>
              )}
            </section>
          )
        })}
      </div>

      {overrideFor && (
        <OverrideDialog
          deny={overrideFor}
          onCancel={() => setOverrideFor(null)}
          onConfirm={(reason) => void drop(overrideFor.card, overrideFor.to, reason)}
        />
      )}

      {closing && data?.sprint && (
        <CloseSprint
          sprint={data.sprint}
          sprints={sprints}
          onCancel={() => setClosing(false)}
          onClosed={() => {
            setClosing(false)
            /*
              종료한 자리에 그대로 두면 «진행 중인 스프린트가 없습니다»만 남는다 — 맞는 말이지만
              방금 한 일의 결과가 아니라 빈 화면이다. 종료 다음의 한 수(미완료가 돌아온 백로그를
              보고, 다음 스프린트를 시작하는 것)는 전부 백로그에 있으므로 거기로 데려간다.
            */
            window.location.hash = '/backlog'
          }}
        />
      )}

      {planning && sprintId && (
        <PlanSprint
          sprintId={sprintId}
          sprintName={active?.name ?? ''}
          members={members}
          onCancel={() => setPlanning(false)}
          onCommitted={(undoToken) => {
            setPlanning(false)
            void load(sprintId)
            setPlanUndoErr(null)
            setPlanUndo(undoToken)
            window.setTimeout(() => setPlanUndo((t) => (t === undoToken ? null : t)), 10_000)
          }}
        />
      )}

      {planUndo && (
        <div
          className="fixed bottom-4 left-1/2 z-50 flex -translate-x-1/2 items-center gap-2 rounded-lg border border-border-strong bg-card px-4 py-2.5 text-body-sm text-foreground shadow-lg"
          role="status" aria-live="polite"
        >
          담았습니다.
          <button
            onClick={async () => {
              try { await api.post('/api/sprints/plan/undo', { undoToken: planUndo }); setPlanUndo(null); void load(sprintId) }
              catch (e) { setPlanUndoErr(errorText(e)) }
            }}
            className="text-accent-strong underline"
          >
            되돌리기
          </button>
          {planUndoErr && <span className="text-danger">{planUndoErr}</span>}
        </div>
      )}
    </div>
  )
}

// ────────────────────── AI로 스토리 짜기 ──────────────────────

interface PlanCandidate {
  title: string
  description: string
  dod: Array<{ id: string; text: string; checked: boolean }>
  size: number | null
  type: string
  assigneeId: string | null
  assigneeName: string | null
  epicId: string | null
  duplicateOf?: string
}

/**
 * 후보가 비었을 때의 한 줄. **AI 호출이 깨진 것과 낼 게 없었던 것은 다르다** —
 * 서버가 `reason` 으로 갈래를 준다. 문구는 에픽·이슈 쪼개기의 같은 사유와 같다.
 */
function planEmptyReason(reason?: string): string {
  switch (reason) {
    case 'llm_failed': return 'AI 호출이 실패했습니다. 잠시 뒤 다시 시도하세요.'
    case 'unparsable': return 'AI 답을 읽지 못했습니다. 다시 시도하세요.'
    default: return '쪼갤 것을 찾지 못했습니다. 조금 더 구체적으로 적어 보세요.'
  }
}

/**
 * 스프린트 스토리 짜기 — **말한 대로 쪼개고, 사람이 승인한 것만 만든다.**
 *
 * 계획은 회의에서 말로 정해진다. 그걸 옮겨 적는 사람이 여기 앉아 있으므로 «누가 뭘
 * 할지»를 자연어 그대로 받는다. 나온 후보는 **아직 이슈가 아니다** — 제목·담당·크기를
 * 고칠 수 있고, 고른 것만 만들어진다(R-87).
 */
function PlanSprint({
  sprintId, sprintName, members, onCancel, onCommitted,
}: {
  sprintId: string
  sprintName: string
  members: Member[]
  onCancel: () => void
  /** 담기가 끝났다 — 되돌리기 표(10초)는 판이 들고 띄운다(이 창은 곧 내려간다). */
  onCommitted: (undoToken: string) => void
}) {
  const [instruction, setInstruction] = useState('')
  const [candidates, setCandidates] = useState<PlanCandidate[] | null>(null)
  const [picked, setPicked] = useState<Set<number>>(new Set())
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  /** 이 후보를 낸 실행 — 만들 때 같이 보내 되짚기에 «반영됨»을 남긴다. */
  const [runId, setRunId] = useState<string | null>(null)

  const said = instruction.trim()

  const run = async () => {
    if (!said || busy) return
    setBusy(true); setErr(null)
    try {
      const res = await api.post<{ runId: string; candidates: PlanCandidate[]; reason?: string }>(
        `/api/sprints/${sprintId}/plan`, { instruction: said },
      )
      setCandidates(res.candidates)
      setRunId(res.runId)
      // 이미 있는 것과 제목이 같은 후보는 꺼 둔다 — 같은 일을 두 번 만들지 않는다
      setPicked(new Set(res.candidates.map((c, i) => (c.duplicateOf ? -1 : i)).filter((i) => i >= 0)))
      if (res.candidates.length === 0) setErr(planEmptyReason(res.reason))
    } catch (e) {
      setErr((e as ApiError).text)
    } finally { setBusy(false) }
  }

  const commit = async () => {
    if (!candidates || picked.size === 0 || busy) return
    setBusy(true); setErr(null)
    try {
      const items = candidates.filter((_, i) => picked.has(i))
      const res = await api.post<{ items: unknown[]; undoToken: string }>(
        `/api/sprints/${sprintId}/plan/commit`, { items, runId },
      )
      setCandidates(null)
      onCommitted(res.undoToken)
    } catch (e) {
      setErr((e as ApiError).text)
    } finally { setBusy(false) }
  }

  const edit = (i: number, patch: Partial<PlanCandidate>) => {
    if (!candidates) return
    const next = [...candidates]
    next[i] = { ...next[i], ...patch }
    setCandidates(next)
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-scrim p-4"
      role="dialog" aria-modal="true" aria-label="AI로 스토리 짜기"
      onClick={onCancel}
    >
      <div
        className="flex max-h-[85vh] w-[860px] max-w-full flex-col overflow-hidden rounded-xl border border-border-strong bg-panel"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex flex-none items-center gap-2 border-b border-line px-4 py-2.5">
          <h2 className="m-0 text-body font-semibold text-foreground">AI로 스토리 짜기</h2>
          <span className="min-w-0 flex-1 truncate text-body-sm text-ink-secondary">{sprintName}</span>
          <button
            onClick={onCancel}
            className="flex-none rounded-md border border-line px-2 py-0.5 text-label text-ink-secondary hover:bg-inset hover:text-foreground"
          >
            닫기
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          <label htmlFor="plan-ins" className="text-label text-ink-secondary">
            이번 스프린트에 누가 무엇을 할지 적으세요
          </label>
          <textarea
            id="plan-ins"
            autoFocus
            rows={3}
            value={instruction}
            onChange={(e) => setInstruction(e.target.value)}
            placeholder="예) 이번 스프린트는 결제를 붙인다. 보라가 카드 결제 연동하고, 준이 결제 실패 화면이랑 재시도 처리. 정산 리포트는 다음으로 미룬다."
            className="mt-1 w-full resize-y rounded-md border border-line bg-canvas px-2.5 py-1.5 text-body-sm text-foreground focus:border-accent focus:outline-none"
          />

          {err && (
            <p className="m-0 mt-2 flex items-center gap-2 rounded-md border border-border bg-danger-surface px-3 py-1.5 text-body-sm text-danger">
              <Icon paths={icons.warning} size={14} className="flex-none" />
              {err}
            </p>
          )}

          <div className="mt-2 flex items-center gap-2">
            <button
              onClick={() => void run()}
              disabled={!said || busy}
              className="rounded-md bg-accent px-3 py-1.5 text-label font-medium text-accent-fg hover:bg-accent-hover disabled:opacity-50"
            >
              {busy && !candidates ? 'AI가 쪼개는 중' : candidates ? '다시 짜기' : '스토리로 쪼개기'}
            </button>
            {busy && !candidates && (
              <span className="text-label text-ink-secondary" aria-live="polite">1~3분 걸립니다.</span>
            )}
          </div>

          {/* 후보 — 아직 만들어지지 않았다. 파선 + 배지로 «확정 전»임을 남긴다. */}
          {candidates && candidates.length > 0 && (
            <div className="mt-3 rounded-lg border border-dashed border-ai-line bg-ai-surface p-3">
              <p className="m-0 mb-2 flex items-center gap-2 text-body-sm text-foreground">
                <span className="rounded-sm border border-ai-line px-1.5 py-0.5 text-label font-medium text-ai">AI 후보 · 사람 확정 전</span>
                <b>{candidates.length}건</b> — 아직 만들어지지 않았습니다. 고칠 수 있습니다.
              </p>
              <div className="flex flex-col gap-2">
                {candidates.map((c, i) => (
                  <div key={i} className="rounded-md border border-border bg-card px-3 py-2">
                    <div className="flex items-center gap-2">
                      <input
                        type="checkbox" checked={picked.has(i)}
                        aria-label={`${c.title} 선택`}
                        onChange={(e) => {
                          const n = new Set(picked)
                          if (e.target.checked) n.add(i); else n.delete(i)
                          setPicked(n)
                        }}
                        className="size-4 flex-none accent-[var(--w-accent)]"
                      />
                      <input
                        value={c.title}
                        onChange={(e) => edit(i, { title: e.target.value })}
                        aria-label={`후보 ${i + 1} 제목`}
                        className="min-w-0 flex-1 rounded-md border border-border bg-inset px-2 py-1 text-body-sm text-foreground focus:border-accent focus:outline-none"
                      />
                      {c.duplicateOf && (
                        <span className="flex flex-none items-center gap-1 rounded-sm border border-warning bg-warning-surface px-1.5 py-0.5 text-label text-warning">
                          <Icon paths={icons.warning} size={12} />이미 있음 · {c.duplicateOf}
                        </span>
                      )}
                    </div>

                    <div className="mt-1.5 flex flex-wrap items-center gap-2 pl-6">
                      <select
                        value={c.assigneeId ?? ''}
                        onChange={(e) => edit(i, { assigneeId: e.target.value || null })}
                        aria-label={`후보 ${i + 1} 담당`}
                        className="rounded-md border border-border bg-inset px-1.5 py-1 text-label text-foreground"
                      >
                        <option value="">담당 없음</option>
                        {members.filter((m) => m.active).map((m) => (
                          <option key={m.id} value={m.id}>{m.name}</option>
                        ))}
                      </select>
                      <select
                        value={c.size ?? ''}
                        onChange={(e) => edit(i, { size: e.target.value ? Number(e.target.value) : null })}
                        aria-label={`후보 ${i + 1} 크기`}
                        className="rounded-md border border-border bg-inset px-1.5 py-1 text-label text-foreground"
                      >
                        <option value="">크기 미입력</option>
                        {[1, 2, 3, 5, 8, 13].map((s) => <option key={s} value={s}>{s}</option>)}
                      </select>
                      <select
                        value={c.type}
                        onChange={(e) => edit(i, { type: e.target.value })}
                        aria-label={`후보 ${i + 1} 타입`}
                        className="rounded-md border border-border bg-inset px-1.5 py-1 text-label text-foreground"
                      >
                        <option value="story">스토리</option>
                        <option value="task">태스크</option>
                        <option value="bug">버그</option>
                      </select>
                      {c.dod.length > 0 && (
                        <span className="text-label text-ink-secondary">완료 조건 {c.dod.length}건</span>
                      )}
                    </div>

                    {c.description && (
                      <p className="m-0 mt-1 pl-6 text-body-sm text-ink-secondary">{c.description}</p>
                    )}
                    {c.dod.length > 0 && (
                      <ul className="m-0 mt-1 list-none pl-6">
                        {c.dod.map((d) => (
                          <li key={d.id} className="text-label text-ink-secondary">· {d.text}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {candidates && candidates.length > 0 && (
          <div className="flex flex-none items-center justify-end gap-2 border-t border-line px-4 py-2.5">
            <span className="mr-auto text-label text-ink-secondary">고른 것만 이 스프린트에 담깁니다.</span>
            <button
              onClick={() => void commit()}
              disabled={picked.size === 0 || busy}
              className="rounded-md bg-accent px-3 py-1.5 text-label font-medium text-accent-fg disabled:opacity-50"
            >
              {busy ? '만드는 중' : `선택한 ${picked.size}건 만들기`}
            </button>
          </div>
        )}
      </div>

    </div>
  )
}

// ─────────────────────────── 카드 ───────────────────────────

function BoardCard({
  card, columns, members, epicTitle, onDragStart, onDragEnd, onMove, denied, onDismissDeny, onAskOverride,
}: {
  card: Card
  columns: Column[]
  members: Member[]
  epicTitle: string | null
  onDragStart: () => void
  onDragEnd: () => void
  onMove: (to: string) => void
  denied: Deny | null
  onDismissDeny: () => void
  onAskOverride: () => void
}) {
  const [menu, setMenu] = useState(false)
  /** 상태 id → 막혔는가. 물어본 것만 들어 있다 — 열자마자 전부 묻지 않는다. */
  const [blocked, setBlocked] = useState<Record<string, boolean>>({})
  const who = members.find((m) => m.id === card.assigneeId)?.name

  const probe = async (to: string) => {
    if (to in blocked) return
    try {
      const r = await api.post<{ ok: boolean }>(`/api/issues/${card.id}/transition/check`, { to })
      setBlocked((b) => ({ ...b, [to]: !r.ok }))
    } catch { /* 못 물었으면 표시하지 않는다 — 모르는 것을 «막힘» 으로 칠하지 않는다 */ }
  }

  return (
    <div className="relative">
      <article
        draggable
        onDragStart={onDragStart}
        onDragEnd={onDragEnd}
        className={cn(
          'flex flex-col gap-2 rounded-lg border border-line bg-panel p-3',
          card.blocked && 'border-l-2 border-l-bar-blocked',
        )}
      >
        <div className="flex items-center gap-2">
          <a href={`#/issue?key=${card.key}`} className="font-mono text-mono text-ink-secondary no-underline hover:text-foreground">
            {card.key}
          </a>
          <TypeBadge type={card.type} />
          <div className="flex-1" />
          {/* 드래그 말고도 경로가 있다 — 마우스 없이 판을 쓸 수 있어야 한다(R-82) */}
          <button
            onClick={() => setMenu((v) => !v)}
            aria-expanded={menu}
            aria-label={`${card.key} 옮기기`}
            className="rounded p-0.5 text-ink-secondary hover:bg-inset hover:text-foreground"
          >
            <Icon paths={icons.chevronRight} size={14} className="rotate-90" />
          </button>
        </div>

        <a href={`#/issue?key=${card.key}`} className="block text-body font-medium text-foreground no-underline hover:underline">
          {card.title}
        </a>

        {/*
          카드가 들고 있어야 할 사실은 **묶는 기준이 무엇이든 자리를 지킨다.**
          담당으로 묶으면 레인 머리가 사람 이름이 되므로, 에픽을 카드에서 빼면 그 판에서는
          에픽을 볼 방법이 아예 없어진다. 값이 없을 때 줄을 지우지도 않는다 — 줄이 사라지면
          카드마다 높이가 달라져 눈이 같은 자리를 두 번 찾는다.
        */}
        <dl className="m-0 grid grid-cols-[2.75rem_minmax(0,1fr)] items-center gap-x-2 gap-y-1 text-body-sm">
          <dt className="text-ink-muted">에픽</dt>
          <dd className={cn('m-0 truncate', epicTitle ? 'text-foreground' : 'text-ink-muted')}>
            {epicTitle ?? '없음'}
          </dd>

          <dt className="text-ink-muted">담당</dt>
          <dd className="m-0 flex min-w-0 items-center gap-1.5">
            {who
              ? <><Avatar initial={who.slice(0, 1)} size={18} /><span className="truncate text-foreground">{who}</span></>
              : <span className="text-ink-muted">없음</span>}
          </dd>

          <dt className="text-ink-muted">마감</dt>
          <dd className="m-0">
            {card.dueOn ? <DueChip due={card.dueOn} /> : <span className="text-ink-muted">없음</span>}
          </dd>
        </dl>

        <div className="flex flex-wrap items-center gap-1.5 border-t border-line pt-2">
          <PriorityBadge priority={card.priority} />
          <span className="text-body-sm text-ink-secondary">
            크기 {card.size ?? '—'}
          </span>
          <div className="flex-1" />
          {card.blocked && (
            <span className="inline-flex items-center gap-1 rounded-sm bg-danger-surface px-1.5 py-0.5 text-body-sm text-danger">
              <Icon paths={icons.blocked} size={12} className="flex-none" />
              막힘
            </span>
          )}
          {card.overridden && (
            <span className="inline-flex items-center gap-1 rounded-sm border border-line px-1.5 py-0.5 text-body-sm text-ink-secondary">
              예외
            </span>
          )}
        </div>
      </article>

      {menu && (
        <div className="absolute right-0 z-20 mt-1 w-44 rounded-lg border border-line bg-panel p-1">
          <p className="m-0 px-2 py-1 text-body-sm text-ink-secondary">옮기기</p>
          {/*
            **막힌 곳은 누르기 전에 안다.** 판정은 실제 전이와 같은 함수를 쓰므로
            (`runChecks`) 여기서 «막힘» 이라고 한 곳은 눌러도 막힌다 — 「된다고
            했는데 안 된다」가 없다. 그래도 누를 수는 있다: 눌러야 사유와 «이동»,
            예외 전이가 뜬다.
          */}
          {columns.filter((c) => c.id !== card.statusId).map((c) => (
            <button
              key={c.id}
              onMouseEnter={() => void probe(c.id)}
              onFocus={() => void probe(c.id)}
              onClick={() => { setMenu(false); onMove(c.id) }}
              className="flex w-full items-center gap-1.5 rounded px-2 py-1 text-left text-body-sm text-foreground hover:bg-inset"
            >
              <span className="min-w-0 flex-1 truncate">{c.name}</span>
              {blocked[c.id] === true && <span className="flex-none text-label text-warning">막힘</span>}
            </button>
          ))}
        </div>
      )}

      {/* 막힌 이유는 **끌던 카드 자리에서** 말한다(시안 Board4) */}
      {denied && (
        <div className="absolute left-0 top-full z-30 mt-1 w-72 rounded-lg border border-danger bg-panel p-3" role="alert">
          <div className="flex items-start gap-2">
            <Icon paths={icons.warning} size={14} className="mt-0.5 flex-none text-danger" />
            <div className="min-w-0 flex-1">
              <p className="m-0 text-body-sm font-semibold text-danger">
                {denied.card.key}{josa(denied.card.key, '을/를')} «{denied.toName}»{josa(denied.toName, '으로/로')} 옮길 수 없습니다
              </p>
              <p className="m-0 mt-0.5 text-label text-ink-secondary">
                검증 {denied.failedCount}건이 충족되지 않았습니다
              </p>
              <ul className="m-0 mt-1.5 list-none">
                {denied.checks.filter((c) => !c.ok).map((c, i) => (
                  <li key={i} className="flex items-center gap-1.5 py-0.5 text-label">
                    <span className="text-foreground">{c.message}</span>
                    {c.goTo && (
                      <a
                        href={c.goTo.kind === 'issue' ? `#/issue?key=${c.goTo.ref}` : `#/issue?key=${denied.card.key}`}
                        className="ml-auto whitespace-nowrap text-ink-secondary hover:text-foreground"
                      >
                        {c.goTo.kind === 'issue' ? '이슈 열기' : '이슈에서 고치기'}
                      </a>
                    )}
                  </li>
                ))}
              </ul>
              <div className="mt-2 flex gap-2">
                <button onClick={onAskOverride} className="rounded-md border border-line px-2 py-0.5 text-label text-foreground hover:bg-inset">
                  이번은 예외로
                </button>
                <button onClick={onDismissDeny} className="rounded-md px-2 py-0.5 text-label text-ink-secondary hover:bg-inset">
                  닫기
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

// ───────────────────────── 예외 다이얼로그 ─────────────────────────

/** 사유가 비면 버튼이 켜지지 않는다. 카드에 예외 표식이 남는다(시안 Board5). */
function OverrideDialog({ deny, onCancel, onConfirm }: { deny: Deny; onCancel: () => void; onConfirm: (reason: string) => void }) {
  const [reason, setReason] = useState('')
  const failed = deny.checks.filter((c) => !c.ok)
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-scrim p-4" role="dialog" aria-modal="true" aria-label="이번은 예외로">
      <div className="w-full max-w-md rounded-xl border border-line bg-panel p-4">
        <h2 className="m-0 text-body font-semibold text-foreground">이번은 예외로</h2>
        <p className="m-0 mt-1 text-body-sm text-foreground">
          {deny.card.key}{josa(deny.card.key, '을/를')} 검증 미충족 상태로 «{deny.toName}»{josa(deny.toName, '으로/로')} 옮깁니다.
        </p>
        <p className="m-0 mt-1 text-body-sm text-ink-secondary">
          충족되지 않은 항목 — {failed.map((c) => c.label).join(' · ')}
        </p>
        <label className="mt-3 block text-label text-ink-secondary" htmlFor="wg-override">사유 (필수)</label>
        <textarea
          id="wg-override"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          rows={3}
          autoFocus
          className="mt-1 w-full rounded-md border border-line bg-canvas px-2.5 py-1.5 text-body-sm text-foreground"
        />
        <p className="m-0 mt-1 text-label text-ink-secondary">
          카드에 예외 표식이 남습니다.
        </p>
        <div className="mt-3 flex justify-end gap-2">
          <button onClick={onCancel} className="rounded-md border border-line px-3 py-1.5 text-label text-foreground hover:bg-inset">취소</button>
          <button
            onClick={() => onConfirm(reason.trim())}
            disabled={!reason.trim()}
            className="rounded-md bg-accent px-3 py-1.5 text-label font-medium text-accent-fg hover:bg-accent-hover disabled:opacity-60"
          >
            예외로 옮기기
          </button>
        </div>
      </div>
    </div>
  )
}

// ───────────────────────── 스프린트 종료 ─────────────────────────

/**
 * 시안 Board7 — **미완료가 어디로 갈지 먼저 고르게 한다.**
 * 종료하고 나서 찾아다니게 하면, 종료가 무서운 일이 된다.
 */
function CloseSprint({
  sprint, sprints, onCancel, onClosed,
}: {
  sprint: { id: string; name: string }
  sprints: Sprint[]
  onCancel: () => void
  onClosed: () => void
}) {
  const [rows, setRows] = useState<Array<{ id: string; key: string; title: string; statusId: string | null }>>([])
  const [dest, setDest] = useState<Record<string, string>>({})
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const next = sprints.find((s) => s.state === 'planned' && s.id !== sprint.id)

  useEffect(() => {
    void api.get<typeof rows>(`/api/sprints/${sprint.id}/incomplete`)
      .then((r) => { setRows(r); setDest(Object.fromEntries(r.map((x) => [x.id, next ? 'sprint' : 'backlog']))) })
      .catch((e) => setErr((e as ApiError).message))
  }, [sprint.id, next])

  const setAll = (to: string) => setDest(Object.fromEntries(rows.map((r) => [r.id, to])))

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-scrim p-4" role="dialog" aria-modal="true" aria-label={`${sprint.name} 종료`}>
      <div className="flex max-h-[80vh] w-full max-w-2xl flex-col rounded-xl border border-line bg-panel p-4">
        <h2 className="m-0 text-body font-semibold text-foreground">{sprint.name} 종료</h2>
        {err && <p className="m-0 mt-1 text-body-sm text-danger">{err}</p>}

        {rows.length === 0
          ? <p className="m-0 mt-2 text-body-sm text-ink-secondary">미완료 이슈가 없습니다. 바로 종료할 수 있습니다.</p>
          : (
            <>
              <p className="m-0 mt-1 text-body-sm text-foreground">
                미완료 {rows.length}건을 어디로 보낼지 먼저 고르세요.
              </p>
              <div className="mt-2 flex gap-2">
                <button
                  onClick={() => setAll('sprint')}
                  disabled={!next}
                  title={next ? undefined : '다음 스프린트가 아직 없습니다.'}
                  className="rounded-md border border-line px-2.5 py-1 text-label text-foreground hover:bg-inset disabled:opacity-60"
                >
                  전부 다음 스프린트로
                </button>
                <button onClick={() => setAll('backlog')} className="rounded-md border border-line px-2.5 py-1 text-label text-foreground hover:bg-inset">
                  전부 백로그로
                </button>
              </div>

              <div className="mt-2 min-h-0 flex-1 overflow-auto">
                <table className="w-full border-collapse text-body-sm">
                  <thead>
                    <tr className="border-b border-line text-left">
                      {['키', '제목', '보낼 곳'].map((h) => (
                        <th key={h} className="px-2 py-1.5 text-label font-semibold uppercase tracking-[0.06em] text-ink-secondary">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => (
                      <tr key={r.id} className="border-b border-line">
                        <td className="px-2 py-1.5 font-mono text-mono-sm text-ink-secondary">{r.key}</td>
                        <td className="px-2 py-1.5 text-foreground">{r.title}</td>
                        <td className="px-2 py-1.5">
                          <select
                            value={dest[r.id] ?? 'backlog'}
                            onChange={(e) => setDest((d) => ({ ...d, [r.id]: e.target.value }))}
                            aria-label={`${r.key} 보낼 곳`}
                            className="rounded-md border border-line bg-canvas px-2 py-0.5 text-label text-foreground"
                          >
                            {next && <option value="sprint">다음 스프린트 ({next.name})</option>}
                            <option value="backlog">백로그</option>
                          </select>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}

        <p className="m-0 mt-2 text-body-sm text-ink-secondary">종료하면 리포트에 남습니다.</p>
        <div className="mt-3 flex justify-end gap-2">
          <button onClick={onCancel} className="rounded-md border border-line px-3 py-1.5 text-label text-foreground hover:bg-inset">취소</button>
          <button
            onClick={async () => {
              setBusy(true)
              try {
                await api.post(`/api/sprints/${sprint.id}/close`, {
                  carryOver: 'backlog',
                  targetSprintId: next?.id,
                  moves: rows.map((r) => ({
                    issueId: r.id,
                    to: dest[r.id] === 'sprint' ? 'sprint' : 'backlog',
                    targetSprintId: next?.id,
                  })),
                })
                onClosed()
              } catch (e) {
                // 거절 사유를 그대로 — `message` 는 403 을 «이 화면을 볼 권한이 없습니다.»로 뭉갠다
                setErr(errorText(e))
              } finally {
                setBusy(false)
              }
            }}
            disabled={busy}
            className="rounded-md bg-accent px-3 py-1.5 text-label font-medium text-accent-fg hover:bg-accent-hover disabled:opacity-60"
          >
            {busy ? '종료하는 중' : '종료'}
          </button>
        </div>
      </div>
    </div>
  )
}
