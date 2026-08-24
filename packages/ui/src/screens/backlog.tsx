import { useCallback, useEffect, useRef, useState } from 'react'
import { josa } from '@waggle/contracts'
import { api, ApiError } from '@/lib/api'
import { cn } from '@/lib/cn'
import { getMe } from '@/lib/auth'
import { Icon, icons } from '@/components/icon'
import { TypeBadge } from '@/components/primitives'

/**
 * `backlog` — 백로그와 스프린트 계획(시안 Board6).
 *
 * **보드와 다른 일이다.** 보드는 지금 도는 것을 보는 곳이고, 여기는 다음에 무엇을
 * 담을지 정하는 곳이다. 한 화면에 겹치면 둘 다 좁아진다 — 그래서 보드의 «계획»도
 * 이 화면으로 온다. 계획을 두 벌로 두면 한쪽만 고쳐지는 날이 온다.
 *
 * 스프린트와 백로그가 **한 화면에 함께** 있어야 옮기는 일이 성립한다. 목록을
 * 오가며 옮기게 하면 무엇을 어디로 보냈는지 매번 되짚어야 한다.
 *
 * 길은 언제나 **둘 이상**이다 — 끌어 놓기와 메뉴·버튼. 드래그로만 되는 조작을 두면
 * 키보드로는 완주할 수 없다(R-82).
 *
 * **순위는 우선순위가 아니다.** 여기서 정하는 것은 「다음에 무엇을 담나」의 차례이고
 * 「높음·보통」은 다른 축이다. 예전 서버는 순서 번호를 `priority` 에 덮어써서
 * 백로그를 정렬하면 우선순위가 사라졌다 — 지금은 `rank` 가 따로 있다.
 */

interface Sprint {
  id: string
  name: string
  goal: string
  state: 'planned' | 'active' | 'closed' | string
  startsOn: string
  endsOn: string
  version: number
}

interface Row {
  id: string
  key: string
  title: string
  typeKey: string
  statusId: string | null
  assigneeId: string | null
  epicId: string | null
  size: number | null
  priority: string
  rank: number
  version: number
}

interface Capacity {
  totalSize: number
  issueCount: number
  counted: number
  pastThroughput: Array<{ sprint: string; count: number }>
  avgThroughput: number
}

interface StatusRow { id: string; name: string; category: string }
interface Member { id: string; name: string; active: boolean }
interface EpicRow { id: string; title: string }

const BACKLOG = '__backlog__'

const STATE_LABEL: Record<string, string> = { planned: '계획', active: '진행 중', closed: '닫힘' }

export function Backlog() {
  const [sprints, setSprints] = useState<Sprint[]>([])
  const [bySprint, setBySprint] = useState<Record<string, Row[]>>({})
  const [backlog, setBacklog] = useState<Row[]>([])
  const [caps, setCaps] = useState<Record<string, Capacity>>({})
  const [statuses, setStatuses] = useState<StatusRow[]>([])
  const [members, setMembers] = useState<Member[]>([])
  const [epics, setEpics] = useState<EpicRow[]>([])

  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set())
  const [dragging, setDragging] = useState<{ row: Row; from: string } | null>(null)
  const [over, setOver] = useState<string | null>(null)
  const [overRow, setOverRow] = useState<string | null>(null)

  const [loading, setLoading] = useState(true)
  const [note, setNote] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null)
  const [offline, setOffline] = useState(false)
  const [creating, setCreating] = useState(false)
  const [editing, setEditing] = useState<Sprint | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null)

  const projectId = getMe()?.projectId ?? ''

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const [list, back] = await Promise.all([
        api.get<Sprint[]>('/api/sprints'),
        api.get<Row[]>('/api/backlog'),
      ])
      // 닫힌 스프린트는 계획 화면에 남지 않는다 — 담을 수 없는 곳이다
      const open = list.filter((s) => s.state !== 'closed')
      setSprints(open)
      setBacklog(back)
      const entries = await Promise.all(
        open.map(async (s) => [s.id, await api.get<Row[]>(`/api/sprints/${s.id}/issues`)] as const),
      )
      setBySprint(Object.fromEntries(entries))
      setOffline(false); setNote(null)

      // 담긴 양은 있으면 보여 주고 없으면 넘어간다 — 목록이 이것 때문에 막히지 않는다
      const got = await Promise.all(
        open.map(async (s) => {
          try {
            return [s.id, await api.get<Capacity>(`/api/sprints/${s.id}/capacity`)] as const
          } catch {
            return null
          }
        }),
      )
      setCaps(Object.fromEntries(got.filter((c): c is readonly [string, Capacity] => c !== null)))
    } catch (e) {
      const err = e as ApiError
      setOffline(err.isOffline)
      setNote({ tone: 'bad', text: err.message })
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { void load() }, [load])
  useEffect(() => {
    if (!projectId) return
    void api.get<StatusRow[]>(`/api/projects/${projectId}/statuses`).then(setStatuses).catch(() => undefined)
    void api.get<Member[]>('/api/members').then(setMembers).catch(() => undefined)
    void api.get<EpicRow[]>('/api/epics').then(setEpics).catch(() => undefined)
  }, [projectId])

  const doneIds = new Set(statuses.filter((s) => s.category === 'done').map((s) => s.id))

  const rowsOf = (gid: string): Row[] => (gid === BACKLOG ? backlog : bySprint[gid] ?? [])
  const setRowsOf = (gid: string, rows: Row[]) => {
    if (gid === BACKLOG) setBacklog(rows)
    else setBySprint((p) => ({ ...p, [gid]: rows }))
  }

  /** 고른 것(또는 끈 것 하나)을 옮긴다. 실패한 건은 이유를 그대로 말한다. */
  const move = async (rows: Row[], to: string) => {
    if (rows.length === 0) return
    const sprintId = to === BACKLOG ? null : to
    try {
      const r = await api.post<{ succeeded: string[]; skipped: Array<{ key: string; reason: string }> }>(
        '/api/issues/bulk-update', { ids: rows.map((x) => x.id), patch: { sprintId } },
      )
      const where = to === BACKLOG ? '백로그' : sprints.find((s) => s.id === to)?.name ?? '스프린트'
      setPicked(new Set())
      // 다시 읽은 **다음에** 말한다 — load 가 알림을 지우므로 순서가 뒤바뀌면 결과가 사라진다
      await load()
      setNote(r.skipped.length === 0
        ? { tone: 'ok', text: `${r.succeeded.length}건을 «${where}»${josa(where, '으로/로')} 옮겼습니다.` }
        : { tone: 'bad', text: r.skipped.map((s) => `${s.key} — ${s.reason}`).join(' / ') })
    } catch (e) {
      setNote({ tone: 'bad', text: (e as ApiError).message })
    }
  }

  /**
   * 순서를 바꾼다 — **화면을 먼저 바꾸고**, 서버가 거절하면 되돌린다.
   * 한 칸 올리는 데 왕복을 기다리면 순서를 정하는 리듬이 끊긴다.
   */
  const reorder = async (gid: string, from: number, to: number) => {
    const rows = rowsOf(gid)
    if (from < 0 || from >= rows.length) return
    const at = Math.max(0, Math.min(rows.length - 1, to))
    if (from === at) return
    const next = [...rows]
    const [moved] = next.splice(from, 1)
    next.splice(at, 0, moved)
    setRowsOf(gid, next)
    try {
      await api.post('/api/backlog/reorder', { items: next.map((r, i) => ({ id: r.id, order: i + 1 })) })
    } catch (e) {
      setRowsOf(gid, rows)
      setNote({ tone: 'bad', text: `순서를 저장하지 못했습니다 — ${(e as ApiError).message}` })
    }
  }

  const act = async (path: string, ok: string) => {
    try {
      await api.post(path, {})
      await load()
      setNote({ tone: 'ok', text: ok })
    } catch (e) {
      setNote({ tone: 'bad', text: (e as ApiError).message })
    }
  }

  /** 스프린트를 지운다 — 담긴 것은 사라지지 않고 백로그로 돌아간다(서버가 보장). */
  const removeSprint = async (sprint: Sprint) => {
    try {
      const r = await api.delete<{ movedToBacklog: number }>(`/api/sprints/${sprint.id}`)
      setConfirmDelete(null)
      await load()
      setNote({ tone: 'ok', text: `«${sprint.name}»을 지웠습니다. 담겨 있던 ${r.movedToBacklog}건은 백로그로 돌아갔습니다.` })
    } catch (e) {
      setNote({ tone: 'bad', text: (e as ApiError).message })
    }
  }

  const allRows = [...Object.values(bySprint).flat(), ...backlog]
  const pickedRows = allRows.filter((r) => picked.has(r.id))
  const hasActive = sprints.some((s) => s.state === 'active')

  const groups: Array<{ id: string; sprint: Sprint | null; rows: Row[] }> = [
    ...sprints.map((s) => ({ id: s.id, sprint: s, rows: bySprint[s.id] ?? [] })),
    { id: BACKLOG, sprint: null, rows: backlog },
  ]

  if (loading && sprints.length === 0 && backlog.length === 0) {
    return <p className="m-0 p-4 text-body-sm text-ink-secondary">불러오는 중입니다.</p>
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="flex h-12 flex-none items-center gap-3 border-b border-border bg-panel px-4">
        <h1 className="m-0 text-heading text-foreground">백로그</h1>
        <span className="text-body-sm text-ink-secondary">다음에 무엇을 담을지 정합니다</span>
        <div className="flex-1" />
        <button
          onClick={() => setCreating(true)}
          disabled={offline}
          className="rounded-md bg-accent px-3 py-1 text-label font-medium text-accent-fg hover:bg-accent-hover disabled:opacity-60"
        >
          스프린트 만들기
        </button>
      </header>

      {offline && (
        <p className="m-0 flex flex-none items-center gap-2 border-b border-line bg-warning-surface px-4 py-2 text-body-sm text-warning">
          <Icon paths={icons.warning} size={14} className="flex-none" />
          오프라인 — 마지막으로 받은 내용입니다. 연결되면 옮길 수 있습니다.
        </p>
      )}
      {note && (
        <p
          aria-live="polite"
          className={cn(
            'm-0 flex flex-none items-center gap-2 border-b border-line px-4 py-2 text-body-sm',
            note.tone === 'ok' ? 'bg-inset text-foreground' : 'bg-danger-surface text-danger',
          )}
        >
          <span className="flex-1">{note.text}</span>
          <button onClick={() => setNote(null)} className="flex-none rounded px-1.5 text-label text-ink-secondary hover:text-foreground">
            닫기
          </button>
        </p>
      )}

      <div className="min-h-0 flex-1 overflow-auto px-4 py-4">
        {groups.map((g) => {
          const isBacklog = g.id === BACKLOG
          const shut = collapsed.has(g.id)
          const size = g.rows.reduce((n, r) => n + (r.size ?? 0), 0)
          const done = g.rows.filter((r) => r.statusId && doneIds.has(r.statusId)).length
          const unsized = g.rows.filter((r) => r.size === null).length
          const cap = isBacklog ? null : caps[g.id]

          return (
            <section
              key={g.id}
              onDragOver={(e) => { e.preventDefault(); setOver(g.id) }}
              onDragLeave={() => setOver((k) => (k === g.id ? null : k))}
              onDrop={(e) => {
                e.preventDefault(); setOver(null); setOverRow(null)
                if (!dragging) return
                // 같은 묶음의 빈 자리에 떨어뜨린 것은 «맨 뒤로»다 — 옮기기가 아니다
                if (dragging.from === g.id) void reorder(g.id, g.rows.findIndex((r) => r.id === dragging.row.id), g.rows.length - 1)
                else void move([dragging.row], g.id)
              }}
              className={cn(
                'mb-3 rounded-lg border',
                over === g.id ? 'border-drop-line bg-drop-surface' : 'border-line',
              )}
            >
              <div className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-2">
                <button
                  onClick={() => setCollapsed((p) => {
                    const n = new Set(p)
                    if (n.has(g.id)) n.delete(g.id)
                    else n.add(g.id)
                    return n
                  })}
                  aria-expanded={!shut}
                  className="flex items-center gap-1.5 rounded-md px-1 py-0.5 text-body-sm font-semibold text-foreground hover:bg-inset"
                >
                  <Icon paths={icons.chevronRight} size={12} className={cn('flex-none', !shut && 'rotate-90')} />
                  {isBacklog ? '백로그' : g.sprint!.name}
                </button>

                {!isBacklog && (
                  <>
                    <span className={cn(
                      'rounded-sm px-1.5 py-0.5 text-label',
                      g.sprint!.state === 'active' ? 'bg-inset font-semibold text-foreground' : 'border border-line text-ink-secondary',
                    )}>
                      {STATE_LABEL[g.sprint!.state] ?? g.sprint!.state}
                    </span>
                    <span className="font-mono text-mono-sm text-ink-secondary">
                      {g.sprint!.startsOn.slice(5).replace('-', '/')}~{g.sprint!.endsOn.slice(5).replace('-', '/')}
                    </span>
                  </>
                )}

                <span className="font-mono text-mono-sm text-ink-secondary">
                  {g.rows.length}건{size > 0 ? ` · 크기 ${size}` : ''}{!isBacklog && done > 0 ? ` · 완료 ${done}` : ''}
                </span>
                {unsized > 0 && (
                  <span className="text-label text-ink-secondary">크기 미입력 {unsized}건</span>
                )}
                {/* 무엇으로 정렬돼 있는지 말한다 — 순서가 뒤바뀐 것처럼 보이는 첫 번째 이유다 */}
                <span className="text-label text-ink-secondary">정렬: 순위</span>

                <div className="flex-1" />

                {!isBacklog && g.sprint!.state === 'planned' && (
                  confirmDelete === g.id ? (
                    <>
                      {/* 지우기 전에 **무슨 일이 일어나는지** 먼저 말한다 */}
                      <span className="text-label text-danger">
                        지우면 담긴 {g.rows.length}건은 백로그로 돌아갑니다.
                      </span>
                      <button
                        onClick={() => void removeSprint(g.sprint!)}
                        className="rounded-md border border-danger px-2 py-1 text-label font-medium text-danger hover:bg-danger-surface"
                      >
                        지웁니다
                      </button>
                      <button onClick={() => setConfirmDelete(null)} className="rounded-md border border-line px-2 py-1 text-label text-foreground hover:bg-inset">
                        취소
                      </button>
                    </>
                  ) : (
                    <>
                      {(hasActive || g.rows.length === 0) && (
                        <span className="text-label text-ink-secondary">
                          {hasActive ? '진행 중인 스프린트를 먼저 닫으세요' : '담긴 이슈가 없습니다'}
                        </span>
                      )}
                      <button
                        onClick={() => void act(`/api/sprints/${g.sprint!.id}/start`, `«${g.sprint!.name}»을 시작했습니다.`)}
                        disabled={offline || hasActive || g.rows.length === 0}
                        className="rounded-md bg-accent px-2.5 py-1 text-label font-medium text-accent-fg hover:bg-accent-hover disabled:opacity-60"
                      >
                        시작
                      </button>
                      <button onClick={() => setEditing(g.sprint)} disabled={offline} className="rounded-md border border-line px-2 py-1 text-label text-foreground hover:bg-inset disabled:opacity-60">
                        고치기
                      </button>
                      <button
                        onClick={() => setConfirmDelete(g.id)}
                        disabled={offline}
                        className="rounded-md border border-line px-2 py-1 text-label text-foreground hover:bg-inset disabled:opacity-60"
                      >
                        지우기
                      </button>
                    </>
                  )
                )}
                {!isBacklog && g.sprint!.state === 'active' && (
                  <a href="#/board" className="rounded-md border border-line px-2.5 py-1 text-label text-foreground no-underline hover:bg-inset">
                    판으로
                  </a>
                )}
              </div>

              {!isBacklog && g.sprint!.goal && (
                <p className="m-0 border-b border-line px-3 py-1 text-body-sm text-ink-secondary">목표: {g.sprint!.goal}</p>
              )}

              {!shut && (
                g.rows.length === 0
                  ? (
                    <p className="m-0 px-3 py-4 text-center text-body-sm text-ink-secondary">
                      {isBacklog ? '백로그가 비었습니다.' : '여기로 이슈를 끌어 놓거나 «옮기기»로 담으세요.'}
                    </p>
                  )
                  : (
                    <ul className="m-0 list-none">
                      {g.rows.map((r, i) => (
                        <IssueRow
                          key={r.id}
                          row={r}
                          index={i}
                          count={g.rows.length}
                          groups={groups}
                          current={g.id}
                          statuses={statuses}
                          members={members}
                          epics={epics}
                          picked={picked.has(r.id)}
                          offline={offline}
                          dropBefore={overRow === `${g.id}:${r.id}`}
                          onPick={() => setPicked((p) => {
                            const n = new Set(p)
                            if (n.has(r.id)) n.delete(r.id)
                            else n.add(r.id)
                            return n
                          })}
                          onDragStart={() => setDragging({ row: r, from: g.id })}
                          onDragEnd={() => { setDragging(null); setOver(null); setOverRow(null) }}
                          onDragOverRow={() => { if (dragging && dragging.row.id !== r.id) setOverRow(`${g.id}:${r.id}`) }}
                          onDropRow={() => {
                            setOver(null); setOverRow(null)
                            if (!dragging || dragging.row.id === r.id) return
                            if (dragging.from === g.id) void reorder(g.id, g.rows.findIndex((x) => x.id === dragging.row.id), i)
                            else void move([dragging.row], g.id)
                          }}
                          onMove={(to) => void move([r], to)}
                          onRank={(to) => void reorder(g.id, i, to)}
                        />
                      ))}
                    </ul>
                  )
              )}

              {/*
                담긴 양과 지난 처리량을 **나란히 놓기만 한다**(시안 Board6).
                「이만큼 담으세요」라고 말하지 않는다 — 팀의 사정은 숫자에 없다.
              */}
              {!shut && cap && (cap.totalSize > 0 || cap.pastThroughput.length > 0) && (
                <div className="flex flex-wrap items-end gap-3 border-t border-line px-3 py-2">
                  <span className="self-center text-label uppercase tracking-[0.06em] text-ink-secondary">담긴 양</span>
                  <Bar label="이번" value={cap.totalSize} />
                  {cap.pastThroughput.map((p) => <Bar key={p.sprint} label={p.sprint} value={p.count} muted />)}
                  <p className="m-0 self-center text-body-sm text-ink-secondary">
                    {cap.counted < cap.issueCount && `크기 미입력 ${cap.issueCount - cap.counted}건. `}
                    숫자를 나란히 놓을 뿐, 담을 양을 조언하지 않습니다.
                  </p>
                </div>
              )}
            </section>
          )
        })}
      </div>

      {/* 여러 건을 한 번에 — 끌어 놓기 말고도 길이 있어야 한다 */}
      {picked.size > 0 && (
        <div className="flex flex-none flex-wrap items-center gap-2 border-t border-border bg-panel px-4 py-2">
          <span className="text-body-sm font-semibold text-foreground">{picked.size}건 선택됨</span>
          <span className="h-4 w-px bg-line" />
          <span className="text-label text-ink-secondary">옮길 곳</span>
          {sprints.map((s) => (
            <button
              key={s.id}
              onClick={() => void move(pickedRows, s.id)}
              disabled={offline}
              className="rounded-md border border-line px-2.5 py-1 text-label text-foreground hover:bg-inset disabled:opacity-60"
            >
              {s.name}
            </button>
          ))}
          <button
            onClick={() => void move(pickedRows, BACKLOG)}
            disabled={offline}
            className="rounded-md border border-line px-2.5 py-1 text-label text-foreground hover:bg-inset disabled:opacity-60"
          >
            백로그
          </button>
          <div className="flex-1" />
          <button onClick={() => setPicked(new Set())} className="rounded-md px-2 py-1 text-label text-ink-secondary hover:bg-inset hover:text-foreground">
            선택 해제
          </button>
        </div>
      )}

      {creating && (
        <SprintDialog
          onCancel={() => setCreating(false)}
          onDone={() => { setCreating(false); void load() }}
        />
      )}
      {editing && (
        <SprintDialog
          sprint={editing}
          onCancel={() => setEditing(null)}
          onDone={() => { setEditing(null); void load() }}
        />
      )}
    </div>
  )
}

/** 담긴 양 막대. 값은 숫자로도 적는다 — 막대 길이만으로는 읽을 수 없다. */
function Bar({ label, value, muted }: { label: string; value: number; muted?: boolean }) {
  return (
    <div className="flex flex-col items-center gap-1">
      <span className="font-mono text-mono-sm text-ink-secondary">{value}</span>
      <span
        className={cn('w-8 rounded-sm', muted ? 'bg-line-strong' : 'bg-bar-doing')}
        style={{ height: Math.max(4, Math.min(40, value * 2)) }}
        aria-hidden="true"
      />
      <span className="max-w-16 truncate text-label text-ink-secondary">{label}</span>
    </div>
  )
}

function IssueRow({
  row, index, count, groups, current, statuses, members, epics, picked, offline, dropBefore,
  onPick, onDragStart, onDragEnd, onDragOverRow, onDropRow, onMove, onRank,
}: {
  row: Row
  index: number
  count: number
  groups: Array<{ id: string; sprint: Sprint | null }>
  current: string
  statuses: StatusRow[]
  members: Member[]
  epics: EpicRow[]
  picked: boolean
  offline: boolean
  dropBefore: boolean
  onPick: () => void
  onDragStart: () => void
  onDragEnd: () => void
  onDragOverRow: () => void
  onDropRow: () => void
  onMove: (to: string) => void
  onRank: (to: number) => void
}) {
  const [menu, setMenu] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const st = statuses.find((s) => s.id === row.statusId)
  const who = members.find((m) => m.id === row.assigneeId)?.name
  const epic = epics.find((e) => e.id === row.epicId)?.title

  // 메뉴는 바깥을 누르거나 Esc 로 닫힌다 — 열어 둔 채 화면을 가리지 않는다
  useEffect(() => {
    if (!menu) return
    const away = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setMenu(false) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenu(false) }
    document.addEventListener('mousedown', away)
    document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc) }
  }, [menu])

  return (
    <li
      draggable={!offline}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onDragOver={(e) => { e.preventDefault(); onDragOverRow() }}
      onDrop={(e) => { e.preventDefault(); e.stopPropagation(); onDropRow() }}
      className={cn(
        'flex items-center gap-2 border-b border-line px-3 py-1.5 last:border-b-0',
        picked && 'bg-inset',
        dropBefore && 'border-t-2 border-t-drop-line',
      )}
    >
      <input type="checkbox" checked={picked} onChange={onPick} aria-label={`${row.key} 고르기`} />
      {/* 순위는 사람이 정한 차례다 — 자리 번호를 숨기지 않는다 */}
      <span className="w-6 flex-none text-right font-mono text-mono-sm text-ink-muted">{index + 1}</span>
      <a href={`#/issue?key=${row.key}`} className="flex-none font-mono text-mono-sm text-ink-secondary no-underline hover:text-foreground">
        {row.key}
      </a>
      <TypeBadge type={row.typeKey} />
      <a href={`#/issue?key=${row.key}`} className="min-w-0 flex-1 truncate text-body-sm text-foreground no-underline hover:underline">
        {row.title}
      </a>
      {epic && <span className="flex-none truncate rounded-sm border border-line px-1.5 py-0.5 text-label text-ink-secondary">{epic}</span>}
      {st && (
        <span className="flex flex-none items-center gap-1.5 text-body-sm text-ink-secondary">
          <span
            className={cn(
              'size-2 flex-none',
              st.category === 'done' ? 'rounded-full bg-bar-done'
              : st.category === 'doing' ? 'rounded-sm bg-bar-doing'
              : 'rounded-sm border border-bar-todo',
            )}
            aria-hidden="true"
          />
          {st.name}
        </span>
      )}
      {who && <span className="flex-none text-label text-ink-secondary">{who}</span>}
      <span className="w-6 flex-none text-right font-mono text-mono-sm text-ink-secondary">{row.size ?? '—'}</span>

      {/* 한 칸씩 올리고 내리기 — 끌지 않고도 되는 길(R-82) */}
      <button
        onClick={() => onRank(index - 1)}
        disabled={offline || index === 0}
        aria-label={`${row.key} 위로`}
        className="flex-none rounded p-0.5 text-ink-secondary hover:bg-panel hover:text-foreground disabled:opacity-30"
      >
        <Icon paths={icons.chevronRight} size={12} className="-rotate-90" />
      </button>
      <button
        onClick={() => onRank(index + 1)}
        disabled={offline || index === count - 1}
        aria-label={`${row.key} 아래로`}
        className="flex-none rounded p-0.5 text-ink-secondary hover:bg-panel hover:text-foreground disabled:opacity-30"
      >
        <Icon paths={icons.chevronRight} size={12} className="rotate-90" />
      </button>

      <div className="relative flex-none" ref={box}>
        <button
          onClick={() => setMenu((v) => !v)}
          aria-expanded={menu}
          aria-label={`${row.key} 더 보기`}
          disabled={offline}
          className="rounded p-0.5 text-ink-secondary hover:bg-panel hover:text-foreground disabled:opacity-60"
        >
          <Icon paths={icons.more} size={12} />
        </button>
        {menu && (
          <div className="absolute right-0 z-20 mt-1 w-44 rounded-lg border border-line bg-panel p-1">
            <p className="m-0 px-2 py-1 text-label text-ink-secondary">순서</p>
            <button
              onClick={() => { setMenu(false); onRank(0) }}
              disabled={index === 0}
              className="flex w-full items-center rounded px-2 py-1 text-left text-body-sm text-foreground hover:bg-inset disabled:opacity-40"
            >
              맨 위로
            </button>
            <button
              onClick={() => { setMenu(false); onRank(count - 1) }}
              disabled={index === count - 1}
              className="flex w-full items-center rounded px-2 py-1 text-left text-body-sm text-foreground hover:bg-inset disabled:opacity-40"
            >
              맨 아래로
            </button>
            <p className="m-0 mt-1 border-t border-line px-2 py-1 text-label text-ink-secondary">옮기기</p>
            {groups.filter((g) => g.id !== current).map((g) => (
              <button
                key={g.id}
                onClick={() => { setMenu(false); onMove(g.id) }}
                className="flex w-full items-center rounded px-2 py-1 text-left text-body-sm text-foreground hover:bg-inset"
              >
                {g.sprint ? g.sprint.name : '백로그'}
              </button>
            ))}
          </div>
        )}
      </div>
    </li>
  )
}

/** 만들기와 고치기가 같은 폼이다 — 두 벌로 두면 검증이 갈라진다. */
function SprintDialog({
  sprint, onCancel, onDone,
}: { sprint?: Sprint; onCancel: () => void; onDone: () => void }) {
  const editing = !!sprint
  const [name, setName] = useState(sprint?.name ?? '')
  const [goal, setGoal] = useState(sprint?.goal ?? '')
  const [startsOn, setStartsOn] = useState(sprint?.startsOn ?? new Date().toISOString().slice(0, 10))
  const [endsOn, setEndsOn] = useState(sprint?.endsOn ?? new Date(Date.now() + 13 * 86_400_000).toISOString().slice(0, 10))
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const submit = async () => {
    if (!name.trim()) { setErr('스프린트 이름을 적어야 합니다.'); return }
    if (endsOn < startsOn) { setErr('종료일이 시작일보다 앞설 수 없습니다.'); return }
    setBusy(true)
    try {
      if (editing) await api.patch(`/api/sprints/${sprint!.id}`, { name: name.trim(), goal, startsOn, endsOn })
      else await api.post('/api/sprints', { name: name.trim(), goal, startsOn, endsOn })
      onDone()
    } catch (e) {
      setErr((e as ApiError).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-scrim p-4"
      role="dialog"
      aria-modal="true"
      aria-label={editing ? '스프린트 고치기' : '스프린트 만들기'}
      onKeyDown={(e) => { if (e.key === 'Escape') onCancel() }}
    >
      <div className="w-full max-w-sm rounded-xl border border-line bg-panel p-4">
        <h2 className="m-0 text-body font-semibold text-foreground">{editing ? '스프린트 고치기' : '스프린트 만들기'}</h2>
        {err && <p className="m-0 mt-1 text-body-sm text-danger">{err}</p>}

        <label className="mt-3 block text-label text-ink-secondary" htmlFor="wg-sp-name">이름</label>
        <input
          id="wg-sp-name" value={name} onChange={(e) => setName(e.target.value)} autoFocus
          placeholder="2026-09 1주차"
          className="mt-1 w-full rounded-md border border-line bg-canvas px-2.5 py-1.5 text-body-sm text-foreground"
        />

        <label className="mt-2 block text-label text-ink-secondary" htmlFor="wg-sp-goal">목표</label>
        <input
          id="wg-sp-goal" value={goal} onChange={(e) => setGoal(e.target.value)}
          placeholder="로그인과 홈을 붙인다"
          className="mt-1 w-full rounded-md border border-line bg-canvas px-2.5 py-1.5 text-body-sm text-foreground"
        />

        <div className="mt-2 flex gap-2">
          <label className="flex-1">
            <span className="block text-label text-ink-secondary">시작</span>
            <input type="date" value={startsOn} onChange={(e) => setStartsOn(e.target.value)} className="mt-1 w-full rounded-md border border-line bg-canvas px-2 py-1.5 font-mono text-mono-sm text-foreground" />
          </label>
          <label className="flex-1">
            <span className="block text-label text-ink-secondary">종료</span>
            <input type="date" value={endsOn} onChange={(e) => setEndsOn(e.target.value)} className="mt-1 w-full rounded-md border border-line bg-canvas px-2 py-1.5 font-mono text-mono-sm text-foreground" />
          </label>
        </div>

        <div className="mt-3 flex justify-end gap-2">
          <button onClick={onCancel} className="rounded-md border border-line px-3 py-1.5 text-label text-foreground hover:bg-inset">취소</button>
          <button
            onClick={() => void submit()}
            disabled={busy || !name.trim()}
            className="rounded-md bg-accent px-3 py-1.5 text-label font-medium text-accent-fg hover:bg-accent-hover disabled:opacity-60"
          >
            {busy ? '저장 중' : editing ? '저장' : '만들기'}
          </button>
        </div>
      </div>
    </div>
  )
}
