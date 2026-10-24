import { useCallback, useEffect, useRef, useState } from 'react'
import { SIZES, josa } from '@waggle/contracts'
import { api, ApiError, errorText } from '@/lib/api'
import { cn } from '@/lib/cn'
import { useStream } from '@/lib/use-stream'
import { getMe } from '@/lib/auth'
import { Icon, icons } from '@/components/icon'
import { DueChip, OfflineNotice, TypeBadge } from '@/components/primitives'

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
  dueOn: string | null
  rank: number
  version: number
  /**
   * 이 줄에 딸린 하위 이슈. 목록은 **이슈 단계만** 세우므로(자식이 부모와 나란히 서면
   * 계층이 평평해진다), 딸린 것이 있다는 사실은 이 숫자로 남긴다.
   */
  children?: { total: number; done: number }
}

interface Capacity {
  totalSize: number
  issueCount: number
  counted: number
  pastThroughput: Array<{ sprint: string; points: number; count: number; unsized: number }>
  avgThroughput: number
}

interface StatusRow { id: string; name: string; category: string }
interface Member { id: string; name: string; active: boolean }
interface EpicRow { id: string; title: string }

const BACKLOG = '__backlog__'

/**
 * 백로그에서 그 자리로 바꿀 수 있는 칸.
 *
 * 순위를 정하다 보면 「이건 누가 하지」·「이건 저 에픽이지」가 같이 떠오른다. 그때마다
 * 이슈 한 장을 열었다 돌아오면 정하던 차례를 놓친다 — 목록에서 정하는 것들은 목록에서 바꾼다.
 *
 * 바꾸는 길은 **하나**다(`POST /api/issues/bulk-update`). 한 줄이든 고른 여러 줄이든 같은
 * 경로를 타므로, 상태는 언제나 전이 규칙을 지나고 막히면 **같은 이유**가 돌아온다.
 */
type Axis = 'statusId' | 'assigneeId' | 'size' | 'epicId'

const AXES: Array<{ id: Axis; label: string }> = [
  { id: 'statusId', label: '진행 상태' },
  { id: 'assigneeId', label: '담당' },
  { id: 'size', label: '크기' },
  { id: 'epicId', label: '에픽' },
]

/** 빈 문자열은 «없음»이다 — 서버로는 `null` 로 보낸다. */
const NONE = ''

function axisOptions(
  axis: Axis,
  src: { statuses: StatusRow[]; members: Member[]; epics: EpicRow[] },
): Array<{ v: string; label: string }> {
  switch (axis) {
    case 'statusId': return src.statuses.map((s) => ({ v: s.id, label: s.name }))
    // 비활성 멤버는 새로 배정하지 않는다 — 이미 배정된 사람은 행에 그대로 보인다
    case 'assigneeId': return [{ v: NONE, label: '담당 없음' }, ...src.members.filter((m) => m.active).map((m) => ({ v: m.id, label: m.name }))]
    case 'size': return [{ v: NONE, label: '미입력' }, ...SIZES.map((n) => ({ v: String(n), label: String(n) }))]
    case 'epicId': return [{ v: NONE, label: '에픽 없음' }, ...src.epics.map((e) => ({ v: e.id, label: e.title }))]
  }
}

/** 화면의 값(문자열) → 서버가 받는 값. 크기만 숫자다. */
function axisValue(axis: Axis, v: string): unknown {
  if (v === NONE) return null
  return axis === 'size' ? Number(v) : v
}

/**
 * 스프린트를 만들고·시작하고·고치고·지우고·종료할 수 있나 — 권한 스킴의 `sprint_manage`(기본 팀장·관리자, A-13.1).
 * 서버가 막는 표와 같은 `/me` 의 `permissions` 다. 못 하는 사람에게 단추를 보이면 눌러 봐야 거절이다.
 * 담기·빼기·순위는 이슈 편집이라 그대로 둔다.
 */
const canManageSprints = (): boolean => !!getMe()?.permissions?.some((p) => p === '*' || p === 'sprint_manage')

const STATE_LABEL: Record<string, string> = { planned: '계획', active: '진행 중', closed: '종료' }

/** 진행 중 → 계획(시작이 가까운 순). 백로그는 언제나 맨 아래다. */
const STATE_ORDER: Record<string, number> = { active: 0, planned: 1 }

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
  /**
   * 안내 줄. `load` 가 쓴 것(목록을 못 받았다)과 사람이 한 일의 결과를 가른다 — 다시 읽기가 성공하면
   * **자기가 쓴 실패만** 지운다. 남이 낸 `issue`·`sprint` 이벤트마다 다시 읽으므로, 예전처럼 다 지우면
   * 방금 한 일의 결과·막힌 이유가 닫기를 누르기 전에 사라졌다.
   */
  const [note, setNote] = useState<{ tone: 'ok' | 'bad'; text: string; from?: 'load' } | null>(null)
  const sprintManager = canManageSprints()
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
      // 닫힌 스프린트는 계획 화면에 남지 않는다 — 담을 수 없는 곳이다.
      // 차례는 **지금 도는 것이 맨 위**다. 서버는 시작일 내림차순으로 주므로
      // 그대로 두면 아직 시작도 안 한 스프린트가 도는 스프린트 위에 앉는다.
      const open = list
        .filter((s) => s.state !== 'closed')
        .sort((a, b) => (STATE_ORDER[a.state] ?? 9) - (STATE_ORDER[b.state] ?? 9) || a.startsOn.localeCompare(b.startsOn))
      setSprints(open)
      setBacklog(back)
      const entries = await Promise.all(
        open.map(async (s) => [s.id, await api.get<Row[]>(`/api/sprints/${s.id}/issues`)] as const),
      )
      setBySprint(Object.fromEntries(entries))
      setOffline(false); setNote((n) => (n?.from === 'load' ? null : n))

      // 포인트는 있으면 보여 주고 없으면 넘어간다 — 목록이 이것 때문에 막히지 않는다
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
      setNote({ tone: 'bad', text: err.message, from: 'load' })
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { void load() }, [load])

  // 남이 담거나 뺀 것이 바로 보인다. 두 사람이 서로 다른 목록을 보고 스프린트를 짜지 않게.
  useStream(['issue', 'sprint'], () => { void load() })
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
      await load()
      setNote(r.skipped.length === 0
        ? { tone: 'ok', text: `${r.succeeded.length}건을 «${where}»${josa(where, '으로/로')} 옮겼습니다.` }
        : { tone: 'bad', text: r.skipped.map((s) => `${s.key} — ${s.reason}`).join(' / ') })
    } catch (e) {
      setNote({ tone: 'bad', text: errorText(e) })
    }
  }

  /**
   * 값 하나를 바꾼다. 한 줄이든 고른 여러 줄이든 **같은 길**이다.
   *
   * 상태는 서버에서 전이 서비스를 지난다 — 규칙에 막히면 그 줄만 건너뛰고
   * **막은 이유가 그대로** 돌아온다. 여기서 규칙을 다시 판정하지 않는다.
   */
  const patchRows = async (rows: Row[], axis: Axis, value: string) => {
    if (rows.length === 0) return
    const axisLabel = AXES.find((a) => a.id === axis)?.label ?? ''
    const valueLabel = axisOptions(axis, { statuses, members, epics }).find((o) => o.v === value)?.label ?? '없음'
    try {
      const r = await api.post<{ succeeded: string[]; skipped: Array<{ key: string; reason: string }> }>(
        '/api/issues/bulk-update', { ids: rows.map((x) => x.id), patch: { [axis]: axisValue(axis, value) } },
      )
      setPicked(new Set())
      await load()
      const done = `${r.succeeded.length}건의 ${axisLabel}${josa(axisLabel, '을/를')} «${valueLabel}»${josa(valueLabel, '으로/로')} 바꿨습니다.`
      const why = r.skipped.map((x) => `${x.key} ${x.reason}`).join(' / ')
      // 한 건도 못 바꿨으면 «0건 바꿨습니다»로 시작하지 않는다 — 안 된 이유가 먼저다
      setNote(r.skipped.length === 0
        ? { tone: 'ok', text: done }
        : r.succeeded.length === 0
          ? { tone: 'bad', text: `바꾸지 못했습니다 — ${why}` }
          : { tone: 'bad', text: `${done} ${r.skipped.length}건은 안 됐습니다 — ${why}` })
    } catch (e) {
      setNote({ tone: 'bad', text: errorText(e) })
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
      setNote({ tone: 'bad', text: `순서를 저장하지 못했습니다 — ${errorText(e)}` })
    }
  }

  const act = async (path: string, ok: string) => {
    try {
      await api.post(path, {})
      await load()
      setNote({ tone: 'ok', text: ok })
    } catch (e) {
      setNote({ tone: 'bad', text: errorText(e) })
    }
  }

  /** 스프린트를 지운다 — 담긴 것은 사라지지 않고 백로그로 돌아간다(서버가 보장). */
  const removeSprint = async (sprint: Sprint) => {
    try {
      const r = await api.delete<{ movedToBacklog: number }>(`/api/sprints/${sprint.id}`)
      setConfirmDelete(null)
      await load()
      setNote({ tone: 'ok', text: `«${sprint.name}»${josa(sprint.name, '을/를')} 지웠습니다. 담겨 있던 ${r.movedToBacklog}건은 백로그로 돌아갔습니다.` })
    } catch (e) {
      setNote({ tone: 'bad', text: errorText(e) })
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
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <header className="flex h-12 flex-none items-center gap-3 border-b border-border bg-panel px-4">
        <h1 className="m-0 text-heading text-foreground">백로그</h1>
        <div className="flex-1" />
        {sprintManager && (
          <button
            onClick={() => setCreating(true)}
            disabled={offline}
            className="rounded-md bg-accent px-3 py-1 text-label font-medium text-accent-fg hover:bg-accent-hover disabled:opacity-60"
          >
            스프린트 만들기
          </button>
        )}
      </header>

      {offline && <OfflineNotice />}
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

      <div className="min-h-0 min-w-0 flex-1 overflow-auto px-4 py-4">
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
                <div className="flex-1" />

                {!isBacklog && g.sprint!.state === 'planned' && sprintManager && (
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
                        삭제
                      </button>
                      <button onClick={() => setConfirmDelete(null)} className="rounded-md border border-line px-2 py-1 text-label text-foreground hover:bg-inset">
                        취소
                      </button>
                    </>
                  ) : (
                    <>
                      {(hasActive || g.rows.length === 0) && (
                        <span className="text-label text-ink-secondary">
                          {hasActive ? '진행 중인 스프린트를 먼저 종료하세요' : '담긴 이슈가 없습니다'}
                        </span>
                      )}
                      <button
                        onClick={() => void act(`/api/sprints/${g.sprint!.id}/start`, `«${g.sprint!.name}»${josa(g.sprint!.name, '을/를')} 시작했습니다.`)}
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
                        삭제
                      </button>
                    </>
                  )
                )}
                {/* 도는 스프린트의 다음 한 수는 «종료»다 — 계획 스프린트의 «시작»과 같은 자리에 둔다.
                    종료 자체는 판이 한다(미완료를 어디로 보낼지 먼저 고르게 해야 한다). 여기서는 그 창을 연다. */}
                {!isBacklog && g.sprint!.state === 'active' && (
                  <>
                    <a href="#/board" className="rounded-md border border-line px-2.5 py-1 text-label text-foreground no-underline hover:bg-inset">
                      보드로
                    </a>
                    {sprintManager && (
                      <a href="#/board?close=1" className="rounded-md bg-accent px-2.5 py-1 text-label font-medium text-accent-fg no-underline hover:bg-accent-hover">
                        스프린트 종료
                      </a>
                    )}
                  </>
                )}
              </div>

              {!isBacklog && g.sprint!.goal && (
                <p className="m-0 border-b border-line px-3 py-1 text-body-sm text-ink-secondary">목표: {g.sprint!.goal}</p>
              )}

              {!shut && (
                g.rows.length === 0
                  ? (
                    <p className="m-0 px-3 py-4 text-center text-body-sm text-ink-secondary">
                      {isBacklog ? '백로그가 비었습니다.' : '아직 담긴 것이 없습니다.'}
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
                          onPatch={(axis, value) => void patchRows([r], axis, value)}
                        />
                      ))}
                    </ul>
                  )
              )}

              {/*
                이번 담긴 포인트와 지난에 끝낸 포인트를 **나란히 놓기만 한다**(시안 Board6).
                「이만큼 담으세요」라고 조언하지 않는다 — 그 규칙은 화면에 문장으로 적지 않고
                여기 컨트롤이 없다는 것으로 지킨다.

                **단위는 하나다.** 예전에는 이번만 포인트고 지난은 건수였다 —
                나란히 놓은 것끼리 단위가 다르면 그건 비교가 아니다.
              */}
              {!shut && cap && (cap.totalSize > 0 || cap.pastThroughput.length > 0) && (
                <div className="flex flex-wrap items-end gap-3 border-t border-line px-3 py-2">
                  <span className="self-center text-label uppercase tracking-[0.06em] text-ink-secondary">포인트</span>
                  <Bar label="이번" value={cap.totalSize} />
                  {cap.pastThroughput.map((p) => <Bar key={p.sprint} label={p.sprint} value={p.points} muted />)}
                  {/* 무엇끼리 견주는지는 막대마다 적지 않고 여기서 한 번 말한다 */}
                  {cap.pastThroughput.length > 0 ? (
                    <span className="self-center text-label text-ink-secondary">이번은 담긴 포인트 · 지난은 완료 포인트</span>
                  ) : (
                    /*
                      막대가 하나뿐일 때 «비교가 없는 것»과 «비교가 고장 난 것»은 화면에서
                      똑같이 보인다. 첫 스프린트라 견줄 것이 없다는 사실을 적어 둔다 —
                      적지 않으면 이 자리를 보고 기능이 빠졌다고 읽는다.
                    */
                    <span className="self-center text-label text-ink-secondary">끝난 스프린트가 아직 없어 견줄 값이 없습니다</span>
                  )}
                  {/* 크기 없는 이슈는 0으로 들어간다 — 막대가 낮은 이유를 숨기지 않는다 */}
                  {cap.pastThroughput.some((p) => p.unsized > 0) && (
                    <span className="self-center text-label text-ink-secondary">
                      크기 미입력 {cap.pastThroughput.reduce((n, p) => n + p.unsized, 0)}건은 0으로 셉니다
                    </span>
                  )}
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
          {/* 한 줄에서 하던 것을 고른 줄 전부에 — 행 메뉴와 **같은 축·같은 길**이다 */}
          <span className="text-label text-ink-secondary">바꾸기</span>
          {AXES.map((a) => (
            <CellMenu
              key={a.id}
              label={`고른 ${picked.size}건의 ${a.label}`}
              value="__multi__"
              disabled={offline}
              options={axisOptions(a.id, { statuses, members, epics })}
              onPick={(v) => void patchRows(pickedRows, a.id, v)}
              up
              className="border border-line px-2.5 py-1 text-label text-foreground"
            >
              {a.label}
            </CellMenu>
          ))}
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

/** 포인트 막대. 값은 숫자로도 적는다 — 막대 길이만으로는 읽을 수 없다. */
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
  onPick, onDragStart, onDragEnd, onDragOverRow, onDropRow, onMove, onRank, onPatch,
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
  onPatch: (axis: Axis, value: string) => void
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
      {/* 하위는 이 줄 밖에 세우지 않는다 — 대신 몇 개가 딸려 있는지는 여기서 말한다 */}
      {row.children && row.children.total > 0 && (
        <a
          href={`#/issue?key=${row.key}`}
          title={`하위 이슈 ${row.children.done} / ${row.children.total}`}
          className="flex flex-none items-center gap-1 rounded-sm border border-line px-1.5 py-0.5 font-mono text-mono-sm text-ink-secondary no-underline hover:text-foreground"
        >
          <Icon paths={icons.decompose} size={10} className="flex-none" />
          {row.children.done}/{row.children.total}
        </a>
      )}
      {/*
        에픽·상태·담당·크기는 **누르면 바로 바뀐다.** 값을 보는 자리와 고치는 자리가
        같아야 「어디서 바꾸지」를 찾지 않는다. 자리는 값이 없어도 고정한다 —
        값이 없는 줄에서 칸이 접히면 세로로 안 읽히고, 없는 칸은 누를 수도 없다.
      */}
      <CellMenu
        label={`${row.key} 에픽`} value={row.epicId ?? NONE} disabled={offline}
        options={axisOptions('epicId', { statuses, members, epics })}
        onPick={(v) => onPatch('epicId', v)}
        className={cn('w-24 truncate rounded-sm border px-1.5 py-0.5 text-left text-label', epic ? 'border-line text-ink-secondary' : 'border-transparent text-ink-muted')}
      >
        {epic ?? '에픽 없음'}
      </CellMenu>

      <CellMenu
        label={`${row.key} 진행 상태`} value={row.statusId ?? NONE} disabled={offline}
        options={axisOptions('statusId', { statuses, members, epics })}
        onPick={(v) => onPatch('statusId', v)}
        className="flex w-20 items-center gap-1.5 text-body-sm text-ink-secondary"
      >
        <span
          className={cn(
            'size-2 flex-none',
            st?.category === 'done' ? 'rounded-full bg-bar-done'
            : st?.category === 'doing' ? 'rounded-sm bg-bar-doing'
            : 'rounded-sm border border-bar-todo',
          )}
          aria-hidden="true"
        />
        <span className="min-w-0 truncate">{st?.name ?? '상태 없음'}</span>
      </CellMenu>

      <CellMenu
        label={`${row.key} 담당`} value={row.assigneeId ?? NONE} disabled={offline}
        options={axisOptions('assigneeId', { statuses, members, epics })}
        onPick={(v) => onPatch('assigneeId', v)}
        className={cn('w-16 truncate text-right text-label', who ? 'text-ink-secondary' : 'text-ink-muted')}
      >
        {who ?? '담당 없음'}
      </CellMenu>

      <span className="w-14 flex-none text-right"><DueChip due={row.dueOn} compact /></span>

      <CellMenu
        label={`${row.key} 크기`} value={row.size === null ? NONE : String(row.size)} disabled={offline}
        options={axisOptions('size', { statuses, members, epics })}
        onPick={(v) => onPatch('size', v)}
        className="w-8 text-right font-mono text-mono-sm text-ink-secondary"
      >
        {row.size ?? '—'}
      </CellMenu>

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

/**
 * 값을 보여 주면서 **그 자리에서 바꾸는** 칸.
 *
 * 지금 값이 보이는 자리를 그대로 누른다 — 연필 아이콘이나 «편집» 모드를 따로 두면
 * 목록에서 값을 바꾸는 일이 두 단계가 된다. 지금 값에는 표시를 해 둔다.
 */
function CellMenu({
  label, value, options, disabled, onPick, className, up, children,
}: {
  label: string
  value: string
  options: Array<{ v: string; label: string }>
  disabled: boolean
  onPick: (v: string) => void
  className?: string
  /** 화면 아래쪽에 붙은 단추는 **위로** 펼친다 — 아래로 펼치면 화면 밖으로 나가 안 보인다. */
  up?: boolean
  children: React.ReactNode
}) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)

  // 바깥을 누르거나 Esc 로 닫힌다 — 행 메뉴와 같은 규칙이다
  useEffect(() => {
    if (!open) return
    const away = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', away)
    document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc) }
  }, [open])

  return (
    <div className="relative flex-none" ref={box}>
      <button
        onClick={() => setOpen((v) => !v)}
        disabled={disabled}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`${label} 바꾸기`}
        className={cn('rounded-sm hover:bg-panel hover:text-foreground disabled:opacity-60', className)}
      >
        {children}
      </button>
      {open && (
        <div
          role="menu"
          className={cn(
            'absolute right-0 z-20 max-h-56 w-40 overflow-auto rounded-lg border border-line bg-panel p-1 shadow-lg',
            up ? 'bottom-full mb-1' : 'mt-1',
          )}
        >
          {options.map((o) => (
            <button
              key={o.v || '__none__'}
              role="menuitemradio"
              aria-checked={o.v === value}
              onClick={() => { setOpen(false); if (o.v !== value) onPick(o.v) }}
              className={cn(
                'flex w-full items-center gap-1.5 rounded px-2 py-1 text-left text-body-sm hover:bg-inset',
                o.v === value ? 'font-semibold text-foreground' : 'text-ink-secondary',
              )}
            >
              <span className="w-3 flex-none text-center" aria-hidden="true">{o.v === value ? '·' : ''}</span>
              <span className="min-w-0 flex-1 truncate">{o.label}</span>
            </button>
          ))}
        </div>
      )}
    </div>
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
    if (!name.trim()) { setErr('스프린트 이름을 입력하세요.'); return }
    if (endsOn < startsOn) { setErr('종료일이 시작일보다 앞설 수 없습니다.'); return }
    setBusy(true)
    try {
      if (editing) await api.patch(`/api/sprints/${sprint!.id}`, { name: name.trim(), goal, startsOn, endsOn })
      else await api.post('/api/sprints', { name: name.trim(), goal, startsOn, endsOn })
      onDone()
    } catch (e) {
      // 거절 사유를 그대로 — `message` 는 403 을 «이 화면을 볼 권한이 없습니다.»로 뭉갠다
      setErr(errorText(e))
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
