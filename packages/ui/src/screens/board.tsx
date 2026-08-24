import { useCallback, useEffect, useRef, useState } from 'react'
import { josa } from '@waggle/contracts'
import { api, ApiError } from '@/lib/api'
import { cn } from '@/lib/cn'
import { getMe } from '@/lib/auth'
import { Icon, icons } from '@/components/icon'
import { TypeBadge, PriorityBadge } from '@/components/primitives'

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

interface Check { type: string; label: string; ok: boolean; message: string; goTo?: { kind: string; ref: string } }
interface Deny { card: Card; to: string; toName: string; total: number; failedCount: number; checks: Check[] }

const SWIMLANE_OPTIONS = [
  { id: 'epic', label: '에픽' },
  { id: 'assignee', label: '담당' },
  { id: 'priority', label: '우선순위' },
  { id: 'none', label: '없음' },
] as const

const QUICK_FILTERS = [
  { id: 'mine', label: '내 것' },
  { id: 'due', label: '마감 임박' },
  { id: 'blocked', label: '블로킹됨' },
] as const

export function Board() {
  const [data, setData] = useState<BoardData | null>(null)
  const [sprints, setSprints] = useState<Sprint[]>([])
  const [members, setMembers] = useState<Member[]>([])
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
  const [planning, setPlanning] = useState(false)
  const [closing, setClosing] = useState(false)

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
      const [sp, mem] = await Promise.allSettled([
        api.get<Sprint[]>('/api/sprints'),
        api.get<Member[]>('/api/members'),
      ])
      if (mem.status === 'fulfilled') setMembers(mem.value)
      if (sp.status === 'fulfilled') {
        setSprints(sp.value)
        const active = sp.value.find((s) => s.state === 'active')
        setSprintId(active?.id ?? '')
      }
    })()
  }, [])

  useEffect(() => { void load(sprintId) }, [load, sprintId])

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

  // 진행 중인 스프린트가 없으면 판이 아니라 **계획**을 연다 — 빈 열 넉 장은 아무 말도 하지 않는다
  if (!sprintId && !planning) {
    return (
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3">
        <p className="m-0 text-body text-foreground">진행 중인 스프린트가 없습니다.</p>
        <p className="m-0 text-body-sm text-ink-secondary">담을 것을 고르고 시작하면 판이 열립니다.</p>
        <button onClick={() => setPlanning(true)} className="rounded-lg bg-accent px-4 py-2 text-body-sm font-medium text-accent-fg hover:bg-accent-hover">
          스프린트 계획
        </button>
      </div>
    )
  }

  if (planning) {
    return <Planning sprints={sprints} onDone={(sid) => { setPlanning(false); if (sid) setSprintId(sid); void api.get<Sprint[]>('/api/sprints').then(setSprints) }} />
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="flex h-12 flex-none items-center gap-3 border-b border-border bg-panel px-4">
        <h1 className="m-0 text-heading text-foreground">보드</h1>
        {active && <span className="text-body-sm text-ink-secondary">· {active.name}</span>}
        <div className="flex-1" />
        <label className="flex items-center gap-1.5 text-label text-ink-secondary">
          스윔레인
          <select
            value={swimlaneBy}
            onChange={(e) => setSwimlaneBy(e.target.value)}
            className="rounded-md border border-line bg-canvas px-1.5 py-0.5 text-label text-foreground"
          >
            {SWIMLANE_OPTIONS.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
          </select>
        </label>
        <button onClick={() => setPlanning(true)} className="rounded-md border border-line px-2.5 py-1 text-label text-foreground hover:bg-inset">
          계획
        </button>
        {data?.sprint?.state === 'active' && (
          <button onClick={() => setClosing(true)} className="rounded-md border border-line px-2.5 py-1 text-label text-foreground hover:bg-inset">
            스프린트 닫기
          </button>
        )}
      </header>

      {data?.sprint?.goal && (
        <p className="m-0 flex-none border-b border-line bg-panel px-4 py-1.5 text-body-sm text-ink-secondary">
          목표: {data.sprint.goal}
          {data.sprint.daysLeft !== null && <span> · 남은 {data.sprint.daysLeft}일</span>}
        </p>
      )}

      {offline && (
        <p className="m-0 flex flex-none items-center gap-2 border-b border-line bg-warning-surface px-4 py-2 text-body-sm text-warning">
          <Icon paths={icons.warning} size={14} className="flex-none" />
          오프라인 — 마지막으로 받은 내용입니다. 연결되면 옮길 수 있습니다.
        </p>
      )}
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
              'rounded-md border px-2.5 py-1 text-label',
              quick.has(f.id) ? 'border-line-strong bg-inset font-semibold text-foreground' : 'border-line bg-panel text-ink-secondary hover:bg-inset',
            )}
          >
            {f.label}
          </button>
        ))}
        {quick.size > 0 && data && (
          <span className="font-mono text-mono-sm text-ink-secondary">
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
              <span className="truncate text-body-sm font-semibold text-foreground">{c.name}</span>
              <span className={cn('font-mono text-mono-sm', overLimit ? 'text-danger' : 'text-ink-secondary')}>
                {c.limit !== null ? `${c.count} / ${c.limit}` : c.count}
              </span>
              {overLimit && (
                <span className="inline-flex items-center gap-1 rounded-sm bg-danger-surface px-1.5 py-0.5 text-label text-danger">
                  <Icon paths={icons.warning} size={10} className="flex-none" />
                  상한 {c.limit} 초과
                </span>
              )}
            </div>
          )
        })}
      </div>

      <div className="min-h-0 flex-1 overflow-auto px-4 py-3">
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
                    className="flex items-center gap-1.5 rounded-md px-1.5 py-0.5 text-body-sm font-semibold text-foreground hover:bg-inset"
                  >
                    <Icon paths={icons.chevronRight} size={12} className={cn('flex-none', !isCollapsed && 'rotate-90')} />
                    {lane.label}
                  </button>
                  {lane.progress
                    ? (
                      <span className="font-mono text-mono-sm text-ink-secondary">
                        {lane.progress.done}/{lane.progress.total} ({lane.progress.percent}%)
                      </span>
                    )
                    : <span className="font-mono text-mono-sm text-ink-secondary">{lane.cards.length}건</span>}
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
            void api.get<Sprint[]>('/api/sprints').then((sp) => {
              setSprints(sp)
              setSprintId(sp.find((s) => s.state === 'active')?.id ?? '')
            })
          }}
        />
      )}
    </div>
  )
}

// ─────────────────────────── 카드 ───────────────────────────

function BoardCard({
  card, columns, members, onDragStart, onDragEnd, onMove, denied, onDismissDeny, onAskOverride,
}: {
  card: Card
  columns: Column[]
  members: Member[]
  onDragStart: () => void
  onDragEnd: () => void
  onMove: (to: string) => void
  denied: Deny | null
  onDismissDeny: () => void
  onAskOverride: () => void
}) {
  const [menu, setMenu] = useState(false)
  const who = members.find((m) => m.id === card.assigneeId)?.name

  return (
    <div className="relative">
      <article
        draggable
        onDragStart={onDragStart}
        onDragEnd={onDragEnd}
        className={cn(
          'rounded-lg border border-line bg-panel p-2',
          card.blocked && 'border-l-2 border-l-bar-blocked',
        )}
      >
        <div className="flex items-center gap-1.5">
          <a href={`#/issue?key=${card.key}`} className="font-mono text-mono-sm text-ink-secondary no-underline hover:text-foreground">
            {card.key}
          </a>
          <div className="flex-1" />
          {/* 드래그 말고도 경로가 있다 — 마우스 없이 판을 쓸 수 있어야 한다(R-82) */}
          <button
            onClick={() => setMenu((v) => !v)}
            aria-expanded={menu}
            aria-label={`${card.key} 옮기기`}
            className="rounded p-0.5 text-ink-secondary hover:bg-inset hover:text-foreground"
          >
            <Icon paths={icons.chevronRight} size={12} className="rotate-90" />
          </button>
        </div>

        <a href={`#/issue?key=${card.key}`} className="mt-1 block text-body-sm text-foreground no-underline hover:underline">
          {card.title}
        </a>

        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
          <TypeBadge type={card.type} />
          {card.priority !== 'normal' && <PriorityBadge priority={card.priority} />}
          {card.size !== null && <span className="font-mono text-mono-sm text-ink-secondary">{card.size}</span>}
          {card.blocked && (
            <span className="inline-flex items-center gap-1 rounded-sm bg-danger-surface px-1.5 py-0.5 text-label text-danger">
              <Icon paths={icons.blocked} size={10} className="flex-none" />
              블로킹됨
            </span>
          )}
          {card.overridden && (
            <span className="inline-flex items-center gap-1 rounded-sm border border-line px-1.5 py-0.5 text-label text-ink-secondary">
              예외
            </span>
          )}
          <div className="flex-1" />
          {who && <span className="text-label text-ink-secondary">{who.slice(0, 1)}</span>}
        </div>
      </article>

      {menu && (
        <div className="absolute right-0 z-20 mt-1 w-36 rounded-lg border border-line bg-panel p-1">
          <p className="m-0 px-2 py-1 text-label text-ink-secondary">옮기기</p>
          {columns.filter((c) => c.id !== card.statusId).map((c) => (
            <button
              key={c.id}
              onClick={() => { setMenu(false); onMove(c.id) }}
              className="flex w-full items-center rounded px-2 py-1 text-left text-body-sm text-foreground hover:bg-inset"
            >
              {c.name}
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
          카드에 예외 표식이 남고 리포트에서 예외 건수로 집계됩니다.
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

// ───────────────────────── 스프린트 계획 ─────────────────────────

interface BacklogRow { id: string; key: string; title: string; size: number | null; epicId: string | null }

/**
 * 시안 Board6 — 백로그에서 골라 스프린트로 보낸다.
 * **담을 양을 AI가 조언하지 않는다.** 지난 처리량과 이번에 담긴 양을 나란히 놓을 뿐이다.
 */
function Planning({ sprints, onDone }: { sprints: Sprint[]; onDone: (sprintId?: string) => void }) {
  const [backlog, setBacklog] = useState<BacklogRow[]>([])
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [target, setTarget] = useState<string>(sprints.find((s) => s.state === 'planned')?.id ?? '')
  const [inSprint, setInSprint] = useState<BacklogRow[]>([])
  const [cap, setCap] = useState<{ totalSize: number; issueCount: number; counted: number; pastThroughput: Array<{ sprint: string; count: number }> } | null>(null)
  const [epics, setEpics] = useState<Array<{ id: string; title: string }>>([])
  const [err, setErr] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)

  const loadBacklog = useCallback(async () => {
    const r = await api.post<{ items: BacklogRow[] }>('/api/issues/query', {
      q: { kind: 'group', join: 'and', nodes: [{ kind: 'cond', field: 'sprint', op: 'is empty', values: [] }] },
      limit: 200,
    })
    setBacklog(r.items)
  }, [])

  const loadTarget = useCallback(async (sid: string) => {
    if (!sid) { setInSprint([]); setCap(null); return }
    const [items, c] = await Promise.allSettled([
      api.post<{ items: BacklogRow[] }>('/api/issues/query', {
        q: { kind: 'group', join: 'and', nodes: [{ kind: 'cond', field: 'sprint', op: '=', values: [sprints.find((s) => s.id === sid)?.name ?? ''] }] },
        limit: 200,
      }),
      api.get<{ totalSize: number; issueCount: number; counted: number; pastThroughput: Array<{ sprint: string; count: number }> }>(`/api/sprints/${sid}/capacity`),
    ])
    if (items.status === 'fulfilled') setInSprint(items.value.items)
    if (c.status === 'fulfilled') setCap(c.value)
  }, [sprints])

  useEffect(() => {
    void loadBacklog()
    void api.get<Array<{ id: string; title: string }>>('/api/epics').then(setEpics).catch(() => undefined)
  }, [loadBacklog])
  useEffect(() => { void loadTarget(target) }, [loadTarget, target])

  const send = async () => {
    if (!target || picked.size === 0) return
    try {
      const r = await api.post<{ succeeded: string[]; skipped: Array<{ key: string; reason: string }> }>(
        '/api/issues/bulk-update', { ids: [...picked], patch: { sprintId: target } },
      )
      if (r.skipped.length > 0) setErr(r.skipped.map((s) => `${s.key} — ${s.reason}`).join(' / '))
      else setErr(null)
      setPicked(new Set())
      await loadBacklog()
      await loadTarget(target)
    } catch (e) {
      setErr((e as ApiError).message)
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="flex h-12 flex-none items-center gap-3 border-b border-border bg-panel px-4">
        <h1 className="m-0 text-heading text-foreground">스프린트 계획</h1>
        <div className="flex-1" />
        <button onClick={() => onDone()} className="rounded-md border border-line px-2.5 py-1 text-label text-foreground hover:bg-inset">
          판으로
        </button>
      </header>

      {err && <p className="m-0 flex-none border-b border-line bg-danger-surface px-4 py-2 text-body-sm text-danger">{err}</p>}

      <div className="flex min-h-0 flex-1">
        <section className="flex min-h-0 flex-1 flex-col border-r border-border">
          <div className="flex flex-none items-center gap-2 border-b border-line px-4 py-2">
            <h2 className="m-0 text-label font-semibold uppercase tracking-[0.06em] text-ink-secondary">백로그</h2>
            <span className="font-mono text-mono-sm text-ink-secondary">{backlog.length}</span>
          </div>
          <div className="min-h-0 flex-1 overflow-auto">
            {backlog.length === 0
              ? <p className="m-0 px-4 py-6 text-body-sm text-ink-secondary">백로그가 비었습니다.</p>
              : (
                <table className="w-full border-collapse text-body-sm">
                  <thead>
                    <tr className="border-b border-line text-left">
                      <th className="w-8 px-4 py-1.5" />
                      {['키', '제목', '크기', '에픽'].map((h) => (
                        <th key={h} className="px-2 py-1.5 text-label font-semibold uppercase tracking-[0.06em] text-ink-secondary">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {backlog.map((b) => (
                      <tr key={b.id} className="border-b border-line">
                        <td className="px-4 py-1.5">
                          <input
                            type="checkbox"
                            checked={picked.has(b.id)}
                            onChange={() => setPicked((prev) => {
                              const n = new Set(prev)
                              if (n.has(b.id)) n.delete(b.id)
                              else n.add(b.id)
                              return n
                            })}
                            aria-label={`${b.key} 고르기`}
                          />
                        </td>
                        <td className="px-2 py-1.5">
                          <a href={`#/issue?key=${b.key}`} className="font-mono text-mono-sm text-ink-secondary hover:text-foreground">{b.key}</a>
                        </td>
                        <td className="px-2 py-1.5 text-foreground">{b.title}</td>
                        <td className="px-2 py-1.5 font-mono text-mono-sm text-ink-secondary">{b.size ?? '—'}</td>
                        <td className="px-2 py-1.5 text-ink-secondary">{epics.find((e) => e.id === b.epicId)?.title ?? '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
          </div>
          <div className="flex flex-none items-center gap-2 border-t border-line px-4 py-2">
            <button
              onClick={() => void send()}
              disabled={picked.size === 0 || !target}
              className="rounded-md bg-accent px-3 py-1.5 text-label font-medium text-accent-fg hover:bg-accent-hover disabled:opacity-60"
            >
              스프린트로 보내기 ({picked.size}건)
            </button>
            <span className="text-body-sm text-ink-secondary">드래그 말고도 경로가 있습니다.</span>
          </div>
        </section>

        <section className="flex min-h-0 w-96 flex-none flex-col">
          <div className="flex flex-none items-center gap-2 border-b border-line px-4 py-2">
            <select
              value={target}
              onChange={(e) => setTarget(e.target.value)}
              aria-label="담을 스프린트"
              className="rounded-md border border-line bg-canvas px-2 py-1 text-body-sm text-foreground"
            >
              <option value="">스프린트를 고르세요</option>
              {sprints.filter((s) => s.state !== 'closed').map((s) => (
                <option key={s.id} value={s.id}>{s.name}{s.state === 'active' ? ' (진행 중)' : ''}</option>
              ))}
            </select>
            <button onClick={() => setCreating(true)} className="rounded-md border border-line px-2 py-1 text-label text-foreground hover:bg-inset">
              새로
            </button>
            <span className="font-mono text-mono-sm text-ink-secondary">담긴 {inSprint.length}건</span>
          </div>

          <div className="min-h-0 flex-1 overflow-auto px-4 py-2">
            {inSprint.length === 0
              ? <p className="m-0 text-body-sm text-ink-secondary">아직 담긴 것이 없습니다.</p>
              : (
                <ul className="m-0 list-none">
                  {inSprint.map((i) => (
                    <li key={i.id} className="flex items-center gap-2 border-b border-line py-1.5 text-body-sm">
                      <a href={`#/issue?key=${i.key}`} className="font-mono text-mono-sm text-ink-secondary hover:text-foreground">{i.key}</a>
                      <span className="flex-1 truncate text-foreground">{i.title}</span>
                      <span className="font-mono text-mono-sm text-ink-secondary">{i.size ?? '—'}</span>
                    </li>
                  ))}
                </ul>
              )}
          </div>

          {cap && (
            <div className="flex-none border-t border-line px-4 py-3">
              <p className="m-0 text-label uppercase tracking-[0.06em] text-ink-secondary">담긴 양</p>
              <div className="mt-2 flex items-end gap-3">
                <Bar label="이번" value={cap.totalSize} />
                {cap.pastThroughput.map((p) => <Bar key={p.sprint} label={p.sprint} value={p.count} muted />)}
              </div>
              <p className="m-0 mt-2 text-body-sm text-ink-secondary">
                {cap.counted < cap.issueCount && `크기 미입력 ${cap.issueCount - cap.counted}건. `}
                숫자를 나란히 놓을 뿐, 담을 양을 조언하지 않습니다.
              </p>
            </div>
          )}
        </section>
      </div>

      {creating && (
        <NewSprint onCancel={() => setCreating(false)} onCreated={(s) => { setCreating(false); setTarget(s.id); onDone(undefined) }} />
      )}
    </div>
  )
}

function Bar({ label, value, muted }: { label: string; value: number; muted?: boolean }) {
  return (
    <div className="flex flex-col items-center gap-1">
      <span className="font-mono text-mono-sm text-ink-secondary">{value}</span>
      <span
        className={cn('w-8 rounded-sm', muted ? 'bg-line-strong' : 'bg-bar-doing')}
        style={{ height: Math.max(4, Math.min(48, value * 2)) }}
        aria-hidden="true"
      />
      <span className="max-w-16 truncate text-label text-ink-secondary">{label}</span>
    </div>
  )
}

function NewSprint({ onCancel, onCreated }: { onCancel: () => void; onCreated: (s: Sprint) => void }) {
  const [name, setName] = useState('')
  const [goal, setGoal] = useState('')
  const [startsOn, setStartsOn] = useState(new Date().toISOString().slice(0, 10))
  const [endsOn, setEndsOn] = useState(new Date(Date.now() + 13 * 86_400_000).toISOString().slice(0, 10))
  const [err, setErr] = useState<string | null>(null)

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-scrim p-4" role="dialog" aria-modal="true" aria-label="새 스프린트">
      <div className="w-full max-w-sm rounded-xl border border-line bg-panel p-4">
        <h2 className="m-0 text-body font-semibold text-foreground">새 스프린트</h2>
        {err && <p className="m-0 mt-1 text-body-sm text-danger">{err}</p>}
        <label className="mt-3 block text-label text-ink-secondary">이름</label>
        <input value={name} onChange={(e) => setName(e.target.value)} autoFocus className="mt-1 w-full rounded-md border border-line bg-canvas px-2.5 py-1.5 text-body-sm text-foreground" />
        <label className="mt-2 block text-label text-ink-secondary">목표</label>
        <input value={goal} onChange={(e) => setGoal(e.target.value)} className="mt-1 w-full rounded-md border border-line bg-canvas px-2.5 py-1.5 text-body-sm text-foreground" />
        <div className="mt-2 flex gap-2">
          <div className="flex-1">
            <label className="block text-label text-ink-secondary">시작</label>
            <input type="date" value={startsOn} onChange={(e) => setStartsOn(e.target.value)} className="mt-1 w-full rounded-md border border-line bg-canvas px-2 py-1 text-body-sm text-foreground" />
          </div>
          <div className="flex-1">
            <label className="block text-label text-ink-secondary">종료</label>
            <input type="date" value={endsOn} onChange={(e) => setEndsOn(e.target.value)} className="mt-1 w-full rounded-md border border-line bg-canvas px-2 py-1 text-body-sm text-foreground" />
          </div>
        </div>
        <div className="mt-3 flex justify-end gap-2">
          <button onClick={onCancel} className="rounded-md border border-line px-3 py-1.5 text-label text-foreground hover:bg-inset">취소</button>
          <button
            onClick={async () => {
              if (!name.trim()) { setErr('스프린트 이름을 적어야 합니다.'); return }
              if (endsOn < startsOn) { setErr('종료일이 시작일보다 앞설 수 없습니다.'); return }
              try {
                const s = await api.post<Sprint>('/api/sprints', { name: name.trim(), goal, startsOn, endsOn })
                onCreated(s)
              } catch (e) { setErr((e as ApiError).message) }
            }}
            disabled={!name.trim()}
            className="rounded-md bg-accent px-3 py-1.5 text-label font-medium text-accent-fg hover:bg-accent-hover disabled:opacity-60"
          >
            만들기
          </button>
        </div>
      </div>
    </div>
  )
}

// ───────────────────────── 스프린트 닫기 ─────────────────────────

/**
 * 시안 Board7 — **미완료가 어디로 갈지 먼저 고르게 한다.**
 * 닫고 나서 찾아다니게 하면, 닫는 것이 무서운 일이 된다.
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
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-scrim p-4" role="dialog" aria-modal="true" aria-label={`${sprint.name} 닫기`}>
      <div className="flex max-h-[80vh] w-full max-w-2xl flex-col rounded-xl border border-line bg-panel p-4">
        <h2 className="m-0 text-body font-semibold text-foreground">{sprint.name} 닫기</h2>
        {err && <p className="m-0 mt-1 text-body-sm text-danger">{err}</p>}

        {rows.length === 0
          ? <p className="m-0 mt-2 text-body-sm text-ink-secondary">미완료 이슈가 없습니다. 바로 닫을 수 있습니다.</p>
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

        <p className="m-0 mt-2 text-body-sm text-ink-secondary">닫으면 리포트에서 이 스프린트를 볼 수 있습니다.</p>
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
                setErr((e as ApiError).message)
              } finally {
                setBusy(false)
              }
            }}
            disabled={busy}
            className="rounded-md bg-accent px-3 py-1.5 text-label font-medium text-accent-fg hover:bg-accent-hover disabled:opacity-60"
          >
            {busy ? '닫는 중' : '닫기'}
          </button>
        </div>
      </div>
    </div>
  )
}
