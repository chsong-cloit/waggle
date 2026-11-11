import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  QUERY_FIELDS, OP_LABEL, PRIORITY_LABEL, TYPE_LABEL,
  condLabel, findField, formatQuery, opTakesValue, parseQuery,
  type QueryCond, type QueryError, type QueryGroup, type QueryNode, type QueryOp,
} from '@waggle/contracts'
import { api, ApiError } from '@/lib/api'
import { getMe } from '@/lib/auth'
import { cn } from '@/lib/cn'
import { Icon, icons } from '@/components/icon'
import { DueChip, OfflineNotice, TypeBadge } from '@/components/primitives'

/**
 * `issues` — 이슈 목록(R-22~R-28 · R-39 · R-122).
 *
 * **빌더와 텍스트는 같은 것의 두 표현이다**(시안 Issues2). 둘 다 `@waggle/contracts`
 * 의 파서 하나를 쓰므로 어느 쪽에서 고쳐도 다른 쪽이 즉시 따라온다 — 서버를 거치지
 * 않으므로 오프라인에서도 조건을 고칠 수 있다.
 *
 * 일괄 편집은 **막힌 건의 이유를 감추지 않는다**(시안 Issues4). 「성공 2 · 제외 1」만
 * 보여 주면 무엇을 고쳐야 할지 알 수 없다.
 */

interface IssueRow {
  id: string
  key: string
  type: string
  title: string
  statusId: string | null
  assigneeId: string | null
  epicId: string | null
  sprintId: string | null
  priority: string
  size: number | null
  dueOn: string | null
  version: number
}

interface QueryResult {
  items: IssueRow[]
  total: number
  grandTotal: number
  nextCursor: string | null
  notices: string[]
}

interface Member { id: string; name: string; loginId: string; role: string; active: boolean }
interface Status { id: string; name: string; category: string }
interface EpicRow { id: string; title: string }
interface SprintRow { id: string; name: string; state: string }
interface SavedFilter { id: string; name: string; where: unknown; shared: boolean; ownerId: string; subscribed: boolean }

const EMPTY: QueryGroup = { kind: 'group', join: 'and', nodes: [] }

/** 표의 열 — 순서가 곧 화면 순서다. `key`·`title` 은 끌 수 없다(끄면 행을 지목할 수 없다). */
const COLUMNS = [
  { id: 'key', label: '키', fixed: true },
  { id: 'type', label: '타입', fixed: false },
  { id: 'title', label: '제목', fixed: true },
  { id: 'status', label: '상태', fixed: false },
  { id: 'assignee', label: '담당', fixed: false },
  { id: 'size', label: '크기', fixed: false },
  { id: 'due', label: '마감', fixed: false },
] as const
type ColumnId = (typeof COLUMNS)[number]['id']

/**
 * 정렬 — 방향은 서버가 키마다 정한다(`issue-order.ts`: 우선순위 최고→최저 · 마감 급한 것부터 · 최근 변경 방금 고친 것부터 · 키 발급 차례).
 * «우선순위»를 «순위»라 부르지 않는다 — 백로그의 순위(사람이 정한 차례)와 다른 축이다.
 */
const SORTS = [
  { id: 'priority', label: '우선순위' },
  { id: 'dueOn', label: '마감' },
  { id: 'updatedAt', label: '최근 변경' },
  { id: 'key', label: '키' },
] as const

const COLS_KEY = 'waggle.issues.columns'

/** 권한 스킴의 행위를 이 사람이 하나 — `/me` 의 `permissions`(서버가 막는 표와 같은 것, A-13.1). */
const may = (action: string): boolean => !!getMe()?.permissions?.some((p) => p === '*' || p === action)

export function Issues() {
  // `#/issues?epic=<id>` — 에픽 화면의 진척 링크가 그 에픽으로 걸러 연다.
  const [node, setNode] = useState<QueryGroup>(() => {
    const epic = new URLSearchParams(window.location.hash.split('?')[1] || '').get('epic')
    return epic ? { ...EMPTY, nodes: [{ kind: 'cond', field: 'epic', op: '=', values: [epic] }] } : EMPTY
  })
  const [mode, setMode] = useState<'chips' | 'text' | 'nl'>('chips')

  const [items, setItems] = useState<IssueRow[]>([])
  const [total, setTotal] = useState(0)
  const [grandTotal, setGrandTotal] = useState(0)
  const [notices, setNotices] = useState<string[]>([])
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState<string | null>(null)
  const [offline, setOffline] = useState(false)

  const [sort, setSort] = useState<string>('priority')
  const [cols, setCols] = useState<Set<ColumnId>>(() => {
    try {
      const raw = window.localStorage.getItem(COLS_KEY)
      if (raw) return new Set(JSON.parse(raw) as ColumnId[])
    } catch { /* 저장된 열 구성이 깨졌으면 기본으로 */ }
    return new Set(COLUMNS.map((c) => c.id))
  })
  const [colsOpen, setColsOpen] = useState(false)

  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [bulkResult, setBulkResult] = useState<BulkOutcome | null>(null)

  const [creating, setCreating] = useState(false)
  /** 방금 만든 이슈 — 목록에서 강조하고 바로 열 수 있게 한다. */
  const [created, setCreated] = useState<{ key: string; title: string } | null>(null)

  // 사전 — 담당·상태·에픽·스프린트를 이름으로 그린다. id 를 보여 주는 칸은 없다.
  const [members, setMembers] = useState<Member[]>([])
  const [statuses, setStatuses] = useState<Status[]>([])
  const [epics, setEpics] = useState<EpicRow[]>([])
  const [sprints, setSprints] = useState<SprintRow[]>([])
  const [filters, setFilters] = useState<SavedFilter[]>([])

  const memberName = useCallback((id: string | null) => members.find((m) => m.id === id)?.name ?? null, [members])
  const statusOf = useCallback((id: string | null) => statuses.find((s) => s.id === id) ?? null, [statuses])

  /**
   * **늦게 온 옛 응답이 새 조건의 결과를 덮지 않게** 요청마다 번호를 붙인다(판의 `load` 와 같은 무늬).
   * 조건을 빨리 두 번 바꾸면 먼저 나간 질의가 뒤에 도착해, 칩은 둘인데 표는 칩 하나일 때의 결과가 됐다.
   */
  const seq = useRef(0)
  const run = useCallback(async (q: QueryGroup, orderBy: string) => {
    const mine = ++seq.current
    setLoading(true)
    setFailed(null)
    try {
      const data = await api.post<QueryResult>('/api/issues/query', {
        q: q.nodes.length ? q : undefined,
        orderBy,
        limit: 100,
      })
      if (mine !== seq.current) return
      setItems(data.items)
      /*
        선택은 **지금 보이는 줄로 좁힌다.** 조건을 바꾼 순간에만 비우면, 새 결과가 오기 전(옛 줄이 아직 보일 때)
        «이 목록 전체 선택»으로 고른 옛 줄이 새 결과 뒤에도 남아 «100건을 삭제합니다»가 안 보이는 줄에 걸렸다.
      */
      const visible = new Set(data.items.map((i) => i.id))
      setSelected((prev) => {
        const next = new Set([...prev].filter((id) => visible.has(id)))
        return next.size === prev.size ? prev : next
      })
      setTotal(data.total)
      setGrandTotal(data.grandTotal)
      setNotices(data.notices ?? [])
      setOffline(false)
    } catch (e) {
      if (mine !== seq.current) return
      const err = e as ApiError
      setOffline(err.isOffline)
      setFailed(err.message)
    } finally {
      if (mine === seq.current) setLoading(false)
    }
  }, [])

  useEffect(() => { void run(node, sort) }, [run, node, sort])

  /** 목록을 다시 받는다 — 이름을 바꾸거나 지운 뒤. 칩 줄이 옛 이름을 들고 있으면 안 된다. */
  const reloadFilters = useCallback(async () => {
    try { setFilters(await api.get<SavedFilter[]>('/api/saved-filters')) } catch { /* 칩 줄은 없어도 목록은 쓴다 */ }
  }, [])

  useEffect(() => {
    void (async () => {
      const projectId = getMe()?.projectId
      const [m, st, ep, sp, sf] = await Promise.allSettled([
        api.get<Member[]>('/api/members'),
        projectId ? api.get<Status[]>(`/api/projects/${projectId}/statuses`) : Promise.reject(new Error('no project')),
        api.get<EpicRow[]>('/api/epics'),
        api.get<SprintRow[]>('/api/sprints'),
        api.get<SavedFilter[]>('/api/saved-filters'),
      ])
      if (m.status === 'fulfilled') setMembers(m.value)
      if (st.status === 'fulfilled') setStatuses(st.value)
      if (ep.status === 'fulfilled') setEpics(ep.value)
      if (sp.status === 'fulfilled') setSprints(sp.value)
      if (sf.status === 'fulfilled') setFilters(sf.value)
    })()
  }, [])

  useEffect(() => {
    try { window.localStorage.setItem(COLS_KEY, JSON.stringify([...cols])) } catch { /* 저장 실패는 이번 세션만 */ }
  }, [cols])

  // 조건이 바뀌면 선택은 사라진다 — 안 보이는 행에 일괄을 걸 수 없다
  useEffect(() => { setSelected(new Set()); setBulkResult(null) }, [node])

  const conds = node.nodes.filter((n): n is QueryCond => n.kind === 'cond')
  const hasGroups = node.nodes.some((n) => n.kind === 'group')

  const setConds = (next: QueryNode[]) => setNode({ kind: 'group', join: 'and', nodes: next })

  const allOnPage = items.length > 0 && items.every((i) => selected.has(i.id))
  const toggleAll = () => {
    setSelected(allOnPage ? new Set() : new Set(items.map((i) => i.id)))
  }
  const toggleOne = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const visibleCols = COLUMNS.filter((c) => c.fixed || cols.has(c.id))

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <header className="flex h-12 flex-none items-center gap-3 border-b border-border bg-panel px-4">
        <h1 className="m-0 text-heading text-foreground">이슈</h1>
        <div className="flex-1" />
        <ExportButton node={node} disabled={offline} />
        <button
          onClick={() => setCreating(true)}
          disabled={offline}
          className="rounded-md bg-accent px-3 py-1.5 text-label font-medium text-accent-fg hover:bg-accent-hover disabled:opacity-60"
        >
          새 이슈
        </button>
      </header>

      {offline && <OfflineNotice />}

      {/* ── 조건 ── */}
      <div className="flex-none border-b border-border bg-panel px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          {mode === 'chips' && conds.map((c, i) => (
            <span
              key={`${c.field}-${i}`}
              className="inline-flex items-center gap-1.5 rounded-md border border-line-strong bg-inset py-1 pl-2.5 pr-1 text-label text-ink"
            >
              {condLabel(c)}
              <button
                onClick={() => setConds(node.nodes.filter((n) => n !== c))}
                aria-label={`${condLabel(c)} 조건 빼기`}
                className="rounded p-0.5 text-ink-secondary hover:bg-panel hover:text-foreground"
              >
                <Icon paths={icons.close} size={12} />
              </button>
            </span>
          ))}
          {mode === 'chips' && hasGroups && (
            <span className="inline-flex items-center rounded-md border border-line bg-panel px-2.5 py-1 text-label text-ink-secondary">
              괄호 조건 {node.nodes.filter((n) => n.kind === 'group').length}개 — 텍스트로 봅니다
            </span>
          )}

          {mode === 'chips' && <CondAdder onAdd={(c) => setConds([...node.nodes, c])} statuses={statuses} epics={epics} sprints={sprints} members={members} />}

          <div className="flex-1" />

          <ModeTabs mode={mode} onChange={setMode} />
          {conds.length + (hasGroups ? 1 : 0) > 0 && (
            <SaveCondition node={node} onSaved={(f) => setFilters((p) => [...p, f])} disabled={offline} />
          )}
        </div>

        {mode === 'text' && <TextMode node={node} onChange={setNode} />}
        {mode === 'nl' && <NaturalMode onApply={(n) => { setNode(n); setMode('chips') }} disabled={offline} />}

        {filters.length > 0 && mode === 'chips' && (
          <SavedFilters
            filters={filters}
            onPick={(f) => setNode(toGroup(f.where))}
            onChanged={() => void reloadFilters()}
          />
        )}
      </div>

      {notices.length > 0 && (
        <ul className="m-0 flex-none list-none border-b border-line bg-warning-surface px-4 py-2 text-body-sm text-warning">
          {notices.map((n) => <li key={n}>{n}</li>)}
        </ul>
      )}

      {/* ── 결과 머리 ── */}
      <div className="flex flex-none items-center gap-3 border-b border-line px-4 py-2">
        <span className="font-mono text-mono-sm text-ink-secondary">
          전체 {grandTotal}건 중 {total}건
        </span>
        <div className="flex-1" />
        <label className="flex items-center gap-1.5 text-label text-ink-secondary">
          정렬
          <select
            value={sort}
            onChange={(e) => setSort(e.target.value)}
            className="rounded-md border border-line bg-panel px-1.5 py-0.5 text-label text-foreground"
          >
            {SORTS.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
          </select>
        </label>
        <div className="relative">
          <button
            onClick={() => setColsOpen((v) => !v)}
            aria-expanded={colsOpen}
            className="rounded-md px-2 py-1 text-label text-ink-secondary hover:bg-inset hover:text-foreground"
          >
            열 구성
          </button>
          {colsOpen && (
            <div className="absolute right-0 z-20 mt-1 w-40 rounded-lg border border-line bg-panel p-2">
              {COLUMNS.map((c) => (
                <label key={c.id} className={cn('flex items-center gap-2 rounded px-1.5 py-1 text-label', c.fixed ? 'text-ink-secondary' : 'text-foreground hover:bg-inset')}>
                  <input
                    type="checkbox"
                    checked={c.fixed || cols.has(c.id)}
                    disabled={c.fixed}
                    onChange={() => setCols((prev) => {
                      const next = new Set(prev)
                      if (next.has(c.id)) next.delete(c.id)
                      else next.add(c.id)
                      return next
                    })}
                  />
                  {c.label}
                  {c.fixed && <span className="ml-auto text-ink-secondary">고정</span>}
                </label>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* ── 목록 ── */}
      <div className="min-h-0 min-w-0 flex-1 overflow-auto">
        {loading && items.length === 0 && (
          <p className="m-0 px-4 py-6 text-body-sm text-ink-secondary">불러오는 중입니다.</p>
        )}

        {failed && !offline && (
          <div className="px-4 py-6">
            <p className="m-0 text-body-sm text-danger">{failed}</p>
            <button onClick={() => void run(node, sort)} className="mt-2 rounded-md border border-line px-2.5 py-1 text-label text-foreground hover:bg-inset">
              다시 시도
            </button>
          </div>
        )}

        {!loading && !failed && items.length === 0 && (
          <EmptyResult
            grandTotal={grandTotal}
            hasCond={node.nodes.length > 0}
            onReset={() => setNode(EMPTY)}
            onDropLast={() => setConds(node.nodes.slice(0, -1))}
          />
        )}

        {items.length > 0 && (
          <table className="w-full border-collapse text-body-sm">
            <thead>
              <tr className="border-b border-line text-left">
                <th className="w-8 px-4 py-2">
                  <input
                    type="checkbox"
                    checked={allOnPage}
                    onChange={toggleAll}
                    aria-label={allOnPage ? '전체 선택 해제' : '이 목록 전체 선택'}
                  />
                </th>
                {visibleCols.map((c) => (
                  <th key={c.id} className="px-2 py-2 text-label font-semibold uppercase tracking-[0.06em] text-ink-secondary">
                    {c.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {items.map((it) => {
                const st = statusOf(it.statusId)
                const on = selected.has(it.id)
                return (
                  <tr key={it.id} className={cn('border-b border-line', on && 'bg-inset')}>
                    <td className="px-4 py-1.5">
                      <input type="checkbox" checked={on} onChange={() => toggleOne(it.id)} aria-label={`${it.key} 선택`} />
                    </td>
                    {visibleCols.map((c) => (
                      <td key={c.id} className="px-2 py-1.5 align-middle">
                        {c.id === 'key' && (
                          <a href={`#/issue?key=${it.key}`} className="font-mono text-mono-sm text-ink-secondary hover:text-foreground">
                            {it.key}
                          </a>
                        )}
                        {c.id === 'type' && <TypeBadge type={it.type} />}
                        {c.id === 'title' && (
                          <a href={`#/issue?key=${it.key}`} className="text-foreground no-underline hover:underline">
                            {it.title}
                          </a>
                        )}
                        {c.id === 'status' && (st
                          ? <StatusPill name={st.name} category={st.category} />
                          : <span className="text-ink-secondary">—</span>)}
                        {c.id === 'assignee' && (memberName(it.assigneeId) ?? <span className="text-ink-secondary">—</span>)}
                        {c.id === 'size' && (it.size ?? <span className="text-ink-secondary">—</span>)}
                        {c.id === 'due' && <DueChip due={it.dueOn} />}
                      </td>
                    ))}
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </div>

      {created && (
        <p className="m-0 flex flex-none items-center gap-2 border-t border-line bg-inset px-4 py-2 text-body-sm text-foreground" aria-live="polite">
          <span className="font-mono text-mono-sm text-ink-secondary">{created.key}</span>
          <span className="min-w-0 flex-1 truncate">{created.title}</span>
          {/* 지금 걸린 조건에 안 맞으면 목록에 안 나타난다 — 그래서 여는 길을 여기 둔다 */}
          <a href={`#/issue?key=${created.key}`} className="flex-none rounded-md border border-line px-2 py-0.5 text-label text-foreground no-underline hover:bg-panel">
            열기
          </a>
          <button onClick={() => setCreated(null)} className="flex-none rounded px-1.5 text-label text-ink-secondary hover:text-foreground">
            닫기
          </button>
        </p>
      )}

      {bulkResult && <BulkResultPanel result={bulkResult} onClose={() => setBulkResult(null)} />}

      {selected.size > 0 && !bulkResult && (
        <BulkBar
          count={selected.size}
          statuses={statuses}
          epics={epics}
          sprints={sprints}
          members={members}
          disabled={offline}
          canDelete={may('issue_delete')}
          onApply={async (patch, label) => {
            const ids = [...selected]
            const keyOf = new Map(items.map((i) => [i.id, i.key]))
            const res = await api.post<{ succeeded: string[]; skipped: Array<{ id: string; key: string; reason: string }> }>(
              '/api/issues/bulk-update', { ids, patch },
            )
            setBulkResult({
              label,
              succeeded: res.succeeded.length,
              skipped: res.skipped.map((s) => ({ key: s.key || keyOf.get(s.id) || '', reason: s.reason })),
            })
            setSelected(new Set())
            void run(node, sort)
          }}
          onCancel={() => setSelected(new Set())}
        />
      )}

      {creating && (
        <NewIssue
          epics={epics}
          sprints={sprints}
          onCancel={() => setCreating(false)}
          onCreated={(issue) => {
            setCreating(false)
            setCreated(issue)
            void run(node, sort)
          }}
        />
      )}
    </div>
  )
}

// ───────────────────────────── 조각 ─────────────────────────────

function toGroup(where: unknown): QueryGroup {
  const n = where as QueryNode | null
  if (n && typeof n === 'object' && 'kind' in n) {
    return n.kind === 'group' ? n : { kind: 'group', join: 'and', nodes: [n] }
  }
  return EMPTY
}

function StatusPill({ name, category }: { name: string; category: string }) {
  // 범주는 **형태**로도 구별한다 — 색만으로 완료를 말하지 않는다.
  return (
    <span className="inline-flex items-center gap-1.5 text-body-sm text-foreground">
      <span
        className={cn(
          'size-2 flex-none',
          category === 'done' ? 'rounded-full bg-bar-done'
          : category === 'doing' ? 'rounded-sm bg-bar-doing'
          : 'rounded-sm border border-bar-todo',
        )}
        aria-hidden="true"
      />
      {name}
    </span>
  )
}

function ModeTabs({ mode, onChange }: { mode: 'chips' | 'text' | 'nl'; onChange: (m: 'chips' | 'text' | 'nl') => void }) {
  const tabs = [
    { id: 'chips', label: '골라서' },
    { id: 'text', label: '직접 써서' },
    { id: 'nl', label: '말로' },
  ] as const
  return (
    <div className="flex gap-1" role="group" aria-label="조건 편집 방식">
      {tabs.map((t) => (
        <button
          key={t.id}
          onClick={() => onChange(t.id)}
          aria-pressed={mode === t.id}
          className={cn(
            'rounded-md px-2 py-1 text-label',
            mode === t.id ? 'bg-inset font-semibold text-foreground' : 'text-ink-secondary hover:bg-inset',
          )}
        >
          {t.label}
        </button>
      ))}
    </div>
  )
}

/** 조건 하나 추가 — 필드 → 연산자 → 값. 값이 없는 연산자는 값 칸을 그리지 않는다. */
function CondAdder({
  onAdd, statuses, epics, sprints, members,
}: {
  onAdd: (c: QueryCond) => void
  statuses: Status[]; epics: EpicRow[]; sprints: SprintRow[]; members: Member[]
}) {
  const [open, setOpen] = useState(false)
  const [field, setField] = useState(QUERY_FIELDS[0].name)
  const [op, setOp] = useState<QueryOp>('=')
  const [value, setValue] = useState('')

  const def = findField(field)
  const choices = useMemo((): string[] | null => {
    if (!def) return null
    if (def.kind === 'enum' && def.values) return Object.keys(def.values)
    if (field === 'status') return statuses.map((s) => s.name)
    if (field === 'epic') return epics.map((e) => e.title)
    if (field === 'sprint') return ['현재', ...sprints.map((s) => s.name)]
    if (field === 'assignee' || field === 'reporter') return ['나', ...members.filter((m) => m.active).map((m) => m.name)]
    return null
  }, [def, field, statuses, epics, sprints, members])

  if (!open) {
    return (
      <button
        onClick={() => setOpen(true)}
        className="rounded-md border border-dashed border-line-strong px-2.5 py-1 text-label text-ink-secondary hover:bg-inset hover:text-foreground"
      >
        조건 추가
      </button>
    )
  }

  const submit = () => {
    if (!def) return
    if (opTakesValue(op) && !value.trim()) return
    onAdd({ kind: 'cond', field: def.name, op, values: opTakesValue(op) ? [value.trim()] : [] })
    setValue('')
    setOpen(false)
  }

  return (
    <span className="inline-flex items-center gap-1 rounded-md border border-line-strong bg-panel p-1">
      <select
        value={field}
        onChange={(e) => {
          setField(e.target.value)
          const d = findField(e.target.value)
          setOp((d?.ops[0] ?? '=') as QueryOp)
          setValue('')
        }}
        aria-label="필드"
        className="rounded border border-line bg-panel px-1.5 py-0.5 text-label text-foreground"
      >
        {QUERY_FIELDS.map((f) => <option key={f.name} value={f.name}>{f.label}</option>)}
      </select>
      <select
        value={op}
        onChange={(e) => setOp(e.target.value as QueryOp)}
        aria-label="연산자"
        className="rounded border border-line bg-panel px-1.5 py-0.5 text-label text-foreground"
      >
        {(def?.ops ?? []).map((o) => <option key={o} value={o}>{OP_LABEL[o]}</option>)}
      </select>
      {opTakesValue(op) && (
        choices
          ? (
            <select
              value={value}
              onChange={(e) => setValue(e.target.value)}
              aria-label="값"
              className="rounded border border-line bg-panel px-1.5 py-0.5 text-label text-foreground"
            >
              <option value="">고르세요</option>
              {choices.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          )
          : (
            <input
              value={value}
              onChange={(e) => setValue(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') submit() }}
              aria-label="값"
              placeholder={def?.kind === 'date' ? '2026-09-01' : ''}
              className="w-32 rounded border border-line bg-panel px-1.5 py-0.5 text-label text-foreground"
            />
          )
      )}
      <button onClick={submit} className="rounded bg-inset px-2 py-0.5 text-label font-medium text-foreground hover:bg-line">
        넣기
      </button>
      <button onClick={() => setOpen(false)} aria-label="취소" className="rounded p-0.5 text-ink-secondary hover:text-foreground">
        <Icon paths={icons.close} size={12} />
      </button>
    </span>
  )
}

/**
 * 조건식 — 칩과 **양방향**.
 * 오류는 어느 토큰이 왜 틀렸는지 지목한다(시안 Issues2).
 */
function TextMode({ node, onChange }: { node: QueryGroup; onChange: (n: QueryGroup) => void }) {
  const formatted = formatQuery(node)
  const [text, setText] = useState(formatted)
  const [errors, setErrors] = useState<QueryError[]>([])
  const lastPushed = useRef(formatted)

  // 빌더에서 바뀐 것이 텍스트로 내려온다 — 단, 사람이 지금 친 것을 덮지 않는다
  useEffect(() => {
    if (formatted !== lastPushed.current) {
      setText(formatted)
      setErrors([])
      lastPushed.current = formatted
    }
  }, [formatted])

  const onEdit = (next: string) => {
    setText(next)
    const r = parseQuery(next)
    setErrors(r.errors)
    if (r.errors.length === 0 && r.node) {
      lastPushed.current = formatQuery(r.node)
      onChange(r.node)
    }
  }

  return (
    <div className="mt-3">
      <label className="block text-label text-ink-secondary" htmlFor="wg-q">조건식</label>
      <input
        id="wg-q"
        value={text}
        onChange={(e) => onEdit(e.target.value)}
        spellCheck={false}
        placeholder='epic = "온보딩 개선" AND (status != 완료 OR priority in (최고, 높음))'
        className={cn(
          'mt-1 w-full rounded-md border bg-canvas px-2.5 py-1.5 font-mono text-mono-sm text-foreground',
          errors.length > 0 ? 'border-danger' : 'border-line',
        )}
      />
      {errors.length > 0 && (
        <>
          {/* 어느 글자가 문제인지 그대로 보여 준다 — 「어딘가 틀렸다」로는 고칠 수 없다 */}
          <pre className="m-0 mt-1 overflow-x-auto whitespace-pre-wrap px-2.5 font-mono text-mono-sm text-ink-secondary">
            {text.slice(0, errors[0].from)}
            <mark className="rounded-sm bg-danger-surface px-0.5 text-danger underline decoration-danger decoration-wavy">
              {text.slice(errors[0].from, errors[0].to) || '␣'}
            </mark>
            {text.slice(errors[0].to)}
          </pre>
          <ul className="m-0 mt-1 list-none px-2.5 text-body-sm text-danger">
            {errors.map((e, i) => <li key={i}>{e.message}</li>)}
          </ul>
        </>
      )}
    </div>
  )
}

/** 자연어 → 조건 초안. **사람이 확정하기 전에는 실행하지 않는다**(시안 Issues3). */
function NaturalMode({ onApply, disabled }: { onApply: (n: QueryGroup) => void; disabled: boolean }) {
  const [prompt, setPrompt] = useState('')
  const [draft, setDraft] = useState<{ text: string; explain: Array<{ phrase: string; expr: string }> } | null>(null)
  const [busy, setBusy] = useState(false)
  const [reason, setReason] = useState<string | null>(null)

  const ask = async () => {
    if (!prompt.trim()) return
    setBusy(true); setReason(null); setDraft(null)
    try {
      const r = await api.post<{ text: string; explain: Array<{ phrase: string; expr: string }>; reason?: string }>(
        '/api/issues/query/draft', { prompt },
      )
      if (r.reason === 'ai_unavailable') setReason('AI가 연결되지 않았습니다. 관리자에게 문의하세요.')
      else if (r.reason) setReason('조건을 만들지 못했습니다. 문장을 바꿔 다시 시도하세요.')
      else setDraft({ text: r.text, explain: r.explain ?? [] })
    } catch (e) {
      setReason((e as ApiError).message)
    } finally {
      setBusy(false)
    }
  }

  /** 읽지 못하는 초안은 **말없이 지나가지 않는다** — 아무 일도 안 일어나면 사람은 단추가 고장 난 줄 안다. */
  const apply = () => {
    if (!draft) return
    const r = parseQuery(draft.text)
    if (r.node && r.errors.length === 0 && r.node.nodes.length > 0) onApply(r.node)
    else { setDraft(null); setReason('조건을 만들지 못했습니다. 문장을 바꿔 다시 시도하세요.') }
  }

  return (
    <div className="mt-3">
      <div className="flex gap-2">
        <input
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') void ask() }}
          disabled={disabled}
          placeholder="이번 스프린트에서 내가 맡은 것 중 아직 안 끝난 버그"
          aria-label="자연어로 조건 만들기"
          className="flex-1 rounded-md border border-line bg-canvas px-2.5 py-1.5 text-body-sm text-foreground disabled:opacity-60"
        />
        <button
          onClick={() => void ask()}
          disabled={disabled || busy || !prompt.trim()}
          className="rounded-md border border-line px-3 py-1.5 text-label text-foreground hover:bg-inset disabled:opacity-60"
        >
          {busy ? '만드는 중' : '조건 만들기'}
        </button>
      </div>

      {disabled && <p className="m-0 mt-1 text-body-sm text-ink-secondary">오프라인에서는 조건을 만들 수 없습니다.</p>}
      {reason && <p className="m-0 mt-1 text-body-sm text-warning">{reason}</p>}

      {draft && (
        <div className="mt-2 rounded-lg border border-dashed border-ai-line bg-ai-surface p-3">
          <span className="inline-flex items-center gap-1 rounded-full border border-ai-line px-2 py-0.5 text-label text-ai">
            초안 — 사람 확정 전
          </span>
          <pre className="m-0 mt-2 overflow-x-auto font-mono text-mono-sm text-foreground">{draft.text}</pre>
          {draft.explain.length > 0 && (
            <>
              <p className="m-0 mt-2 text-label text-ink-secondary">근거 · 필드 정의</p>
              <ul className="m-0 mt-1 list-none">
                {draft.explain.map((x, i) => (
                  <li key={i} className="flex gap-2 py-0.5 text-body-sm">
                    <span className="text-foreground">{x.phrase}</span>
                    <span className="text-ink-secondary">→</span>
                    <span className="font-mono text-mono-sm text-ink-secondary">{x.expr}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
          <div className="mt-3 flex items-center gap-2">
            <button onClick={apply} className="rounded-md bg-accent px-3 py-1 text-label font-medium text-accent-fg hover:bg-accent-hover">
              적용
            </button>
            <button
              onClick={() => { setPrompt(draft.text); setDraft(null) }}
              className="rounded-md border border-line px-3 py-1 text-label text-foreground hover:bg-inset"
            >
              고치기
            </button>
            
          </div>
        </div>
      )}
    </div>
  )
}

/**
 * 저장한 조건 — 고르는 것 **말고도** 관리한다.
 *
 * 지금까지 저장은 되는데 그 뒤가 없었다. 이름을 잘못 지어도 못 고치고, 안 쓰는 것을
 * 못 지우고, 남의 팀 조건을 내 것으로 가져올 수도 없었다. 조건은 쌓이기만 하는데
 * 줄일 방법이 없으면 칩 줄이 금방 못 읽는 상태가 된다.
 *
 * **할 수 있는 일이 소유에 따라 갈린다.** 내 것은 고치고 지운다. 남의 팀 조건은
 * 구독하거나 복제한다 — 남의 조건을 내가 고치면 그 사람 화면이 말없이 바뀐다.
 */
function SavedFilters({ filters, onPick, onChanged }: {
  filters: SavedFilter[]
  onPick: (f: SavedFilter) => void
  onChanged: () => void
}) {
  const myId = getMe()?.user.id
  const [openId, setOpenId] = useState<string | null>(null)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true); setErr(null)
    try {
      await fn()
      onChanged()
      setOpenId(null); setRenaming(null)
    } catch (e) {
      setErr((e as ApiError).text)
    } finally {
      setBusy(false)
    }
  }

  const mine = filters.filter((f) => !f.shared)
  const team = filters.filter((f) => f.shared)

  const group = (label: string, list: SavedFilter[]) => list.length > 0 && (
    <div className="flex items-center gap-2">
      <span className="text-label uppercase tracking-[0.06em] text-ink-secondary">{label}</span>
      {list.map((f) => (
        <span key={f.id} className="inline-flex items-stretch overflow-hidden rounded-md border border-line bg-panel">
          <button
            onClick={() => onPick(f)}
            className="px-2.5 py-1 text-label text-ink-secondary hover:bg-inset hover:text-foreground"
          >
            {f.name}
            {f.subscribed && <span className="ml-1.5 text-ink-secondary">구독 중</span>}
          </button>
          <button
            aria-label={`${f.name} 관리`}
            aria-expanded={openId === f.id}
            onClick={() => { setOpenId(openId === f.id ? null : f.id); setRenaming(null); setErr(null) }}
            className="border-l border-line px-1.5 text-label text-ink-secondary hover:bg-inset hover:text-foreground"
          >
            ⋯
          </button>
        </span>
      ))}
    </div>
  )

  const open = filters.find((f) => f.id === openId)
  const isOwner = open ? open.ownerId === myId : false

  return (
    <div className="mt-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        {group('내 조건', mine)}
        {group('팀 공유', team)}
      </div>

      {open && (
        <div className="mt-2 max-w-lg rounded-md border border-line bg-panel p-2.5">
          <div className="flex items-center gap-2">
            <span className="text-body-sm font-semibold text-foreground">{open.name}</span>
            <span className="text-label text-ink-secondary">{isOwner ? '내 조건' : '남이 공유한 조건'}</span>
            <div className="flex-1" />
            <button onClick={() => setOpenId(null)} className="rounded-md px-2 py-0.5 text-label text-ink-secondary hover:text-foreground">닫기</button>
          </div>

          {err && <p className="m-0 mt-1.5 text-label text-danger">{err}</p>}

          {renaming === open.id ? (
            <div className="mt-2 flex gap-2">
              <input
                autoFocus
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && draft.trim()) void run(() => api.patch(`/api/saved-filters/${open.id}`, { name: draft.trim() }))
                  if (e.key === 'Escape') setRenaming(null)
                }}
                className="flex-1 rounded-md border border-line bg-canvas px-2 py-1 text-body-sm text-foreground"
              />
              <button
                disabled={busy || !draft.trim()}
                onClick={() => void run(() => api.patch(`/api/saved-filters/${open.id}`, { name: draft.trim() }))}
                className="rounded-md bg-accent px-2 py-1 text-label text-accent-fg disabled:opacity-50"
              >
                저장
              </button>
            </div>
          ) : (
            <div className="mt-2 flex flex-wrap gap-2">
              {isOwner ? (
                <>
                  <Act disabled={busy} onClick={() => { setRenaming(open.id); setDraft(open.name) }}>이름 바꾸기</Act>
                  <Act disabled={busy} onClick={() => void run(() => api.patch(`/api/saved-filters/${open.id}`, { shared: !open.shared }))}>
                    {open.shared ? '팀 공유 끄기' : '팀에 공유'}
                  </Act>
                  <Act disabled={busy} tone="danger" onClick={() => void run(() => api.delete(`/api/saved-filters/${open.id}`))}>삭제</Act>
                </>
              ) : (
                <Act disabled={busy} onClick={() => void run(() =>
                  open.subscribed
                    ? api.delete(`/api/saved-filters/${open.id}/subscribe`)
                    : api.post(`/api/saved-filters/${open.id}/subscribe`),
                )}>
                  {open.subscribed ? '구독 끄기' : '구독'}
                </Act>
              )}
              <Act disabled={busy} onClick={() => void run(() => api.post(`/api/saved-filters/${open.id}/clone`))}>내 것으로 복제</Act>
            </div>
          )}

          {!isOwner && (
            <p className="m-0 mt-2 text-label text-ink-secondary">
              바꿔서 쓰려면 복제하세요.
            </p>
          )}
        </div>
      )}
    </div>
  )
}

/** 관리 패널의 작은 버튼 하나. 지우는 것만 색이 다르다 — 되돌릴 수 없는 것은 눈에 띄어야 한다. */
function Act({ children, onClick, disabled, tone }: {
  children: React.ReactNode
  onClick: () => void
  disabled?: boolean
  tone?: 'danger'
}) {
  return (
    <button
      disabled={disabled}
      onClick={onClick}
      className={cn(
        'rounded-md border px-2 py-1 text-label disabled:opacity-50',
        tone === 'danger'
          ? 'border-line text-danger hover:bg-danger-surface'
          : 'border-line text-foreground hover:bg-inset',
      )}
    >
      {children}
    </button>
  )
}

function SaveCondition({ node, onSaved, disabled }: { node: QueryGroup; onSaved: (f: SavedFilter) => void; disabled: boolean }) {
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [shared, setShared] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  const save = async () => {
    if (!name.trim()) { setErr('조건 이름을 입력하세요.'); return }
    try {
      // **서버가 준 것을 그대로 쓴다.** 예전에는 응답을 `{id,name,shared}` 로만 받고
      // `ownerId: ''` 를 지어내 붙였다. 그러면 방금 저장한 조건이 «남의 것»이 되어
      // 이름 바꾸기·삭제·팀 공유가 사라진다 — 새로고침해야 돌아오는 종류의 버그라
      // 사람은 「내가 뭘 잘못 눌렀나」로 읽는다. 없는 값을 채워 넣지 않는다.
      const saved = await api.post<SavedFilter>('/api/saved-filters', {
        name: name.trim(), where: node, shared,
      })
      onSaved(saved)
      setOpen(false); setName(''); setErr(null)
    } catch (e) {
      setErr((e as ApiError).message)
    }
  }

  if (!open) {
    return (
      <button
        onClick={() => setOpen(true)}
        disabled={disabled}
        title={disabled ? '오프라인에서는 저장할 수 없습니다.' : undefined}
        className="rounded-md border border-line px-2.5 py-1 text-label text-foreground hover:bg-inset disabled:opacity-60"
      >
        조건 저장
      </button>
    )
  }
  return (
    <span className="inline-flex items-center gap-2 rounded-md border border-line-strong bg-panel p-1">
      <input
        value={name}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') void save() }}
        autoFocus
        aria-label="조건 이름"
        placeholder="내 미완료"
        className="w-32 rounded border border-line bg-canvas px-1.5 py-0.5 text-label text-foreground"
      />
      <label className="flex items-center gap-1 text-label text-ink-secondary">
        <input type="checkbox" checked={shared} onChange={(e) => setShared(e.target.checked)} />
        팀 공유
      </label>
      <button onClick={() => void save()} className="rounded bg-inset px-2 py-0.5 text-label font-medium text-foreground hover:bg-line">저장</button>
      <button onClick={() => { setOpen(false); setErr(null) }} aria-label="취소" className="rounded p-0.5 text-ink-secondary hover:text-foreground">
        <Icon paths={icons.close} size={12} />
      </button>
      {err && <span className="text-label text-danger">{err}</span>}
    </span>
  )
}

function ExportButton({ node, disabled }: { node: QueryGroup; disabled: boolean }) {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  return (
    <>
      {err && <span className="text-label text-danger">{err}</span>}
      <button
        disabled={disabled || busy}
        onClick={async () => {
          setBusy(true); setErr(null)
          try {
            const r = await api.post<{ csv: string; count: number }>('/api/issues/export', { q: node })
            const url = URL.createObjectURL(new Blob([`﻿${r.csv}`], { type: 'text/csv;charset=utf-8' }))
            const a = document.createElement('a')
            a.href = url
            a.download = 'issues.csv'
            a.click()
            URL.revokeObjectURL(url)
          } catch (e) {
            setErr((e as ApiError).message)
          } finally {
            setBusy(false)
          }
        }}
        className="rounded-md border border-line px-2.5 py-1 text-label text-foreground hover:bg-inset disabled:opacity-60"
      >
        내보내기
      </button>
    </>
  )
}

function EmptyResult({
  grandTotal, hasCond, onReset, onDropLast,
}: { grandTotal: number; hasCond: boolean; onReset: () => void; onDropLast: () => void }) {
  if (!hasCond) {
    return (
      <div className="flex flex-col items-center justify-center gap-2 py-16 text-center">
        <p className="m-0 text-body text-foreground">아직 이슈가 없습니다.</p>
        <p className="m-0 text-body-sm text-ink-secondary">에픽을 세우고 이슈로 쪼개면 여기에 쌓입니다.</p>
      </div>
    )
  }
  return (
    <div className="flex flex-col items-center justify-center gap-3 py-16 text-center">
      <p className="m-0 text-body text-foreground">조건에 맞는 이슈가 없습니다.</p>
      <p className="m-0 font-mono text-mono-sm text-ink-secondary">전체 {grandTotal}건 중 0건</p>
      <div className="flex gap-2">
        <button onClick={onDropLast} className="rounded-md border border-line px-3 py-1.5 text-label text-foreground hover:bg-inset">
          마지막 조건 제외
        </button>
        <button onClick={onReset} className="rounded-md border border-line px-3 py-1.5 text-label text-foreground hover:bg-inset">
          조건 초기화
        </button>
      </div>
    </div>
  )
}

// ───────────────────────── 일괄 편집 ─────────────────────────

interface BulkOutcome {
  label: string
  succeeded: number
  skipped: Array<{ key: string; reason: string }>
}

const BULK_AXES = [
  { id: 'assigneeId', label: '담당' },
  { id: 'statusId', label: '상태' },
  { id: 'epicId', label: '에픽' },
  { id: 'sprintId', label: '스프린트' },
  { id: 'priority', label: '우선순위' },
  { id: 'dueOn', label: '마감' },
  { id: 'deleted', label: '삭제' },
] as const
type BulkAxis = (typeof BULK_AXES)[number]['id']

function BulkBar({
  count, statuses, epics, sprints, members, disabled, canDelete, onApply, onCancel,
}: {
  count: number
  statuses: Status[]; epics: EpicRow[]; sprints: SprintRow[]; members: Member[]
  disabled: boolean
  /** 권한 스킴의 «이슈 삭제» — 없으면 단추를 그리지 않는다(눌러 봐야 서버가 거절한다). */
  canDelete: boolean
  onApply: (patch: Record<string, unknown>, label: string) => Promise<void>
  onCancel: () => void
}) {
  const [axis, setAxis] = useState<BulkAxis | null>(null)
  const [value, setValue] = useState('__none__')
  const [busy, setBusy] = useState(false)

  const options = (): Array<{ v: string; label: string }> => {
    switch (axis) {
      case 'assigneeId': return [{ v: '', label: '담당 없음' }, ...members.filter((m) => m.active).map((m) => ({ v: m.id, label: m.name }))]
      case 'statusId': return statuses.map((s) => ({ v: s.id, label: s.name }))
      case 'epicId': return [{ v: '', label: '에픽 없음' }, ...epics.map((e) => ({ v: e.id, label: e.title }))]
      case 'sprintId': return [{ v: '', label: '스프린트 없음' }, ...sprints.map((s) => ({ v: s.id, label: s.name }))]
      case 'priority': return Object.entries(PRIORITY_LABEL).map(([v, label]) => ({ v, label }))
      default: return []
    }
  }

  const axisLabel = BULK_AXES.find((a) => a.id === axis)?.label ?? ''
  const valueLabel = axis === 'dueOn' ? value : (options().find((o) => o.v === value)?.label ?? '')

  const apply = async () => {
    if (!axis) return
    setBusy(true)
    try {
      if (axis === 'deleted') {
        await onApply({ deleted: true }, `${count}건 삭제`)
      } else if (axis === 'dueOn') {
        const d = value === '__none__' ? '' : value
        await onApply({ dueOn: d || null }, `«마감 → ${d || '없음'}» 적용 결과`)
      } else {
        await onApply({ [axis]: value === '' ? null : value }, `«${axisLabel} → ${valueLabel}» 적용 결과`)
      }
      setAxis(null); setValue('__none__')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-none flex-wrap items-center gap-2 border-t border-border bg-panel px-4 py-2">
      <span className="text-body-sm font-semibold text-foreground">{count}건 선택됨</span>
      <span className="h-4 w-px bg-line" />
      {BULK_AXES.filter((a) => a.id !== 'deleted' || canDelete).map((a) => (
        <button
          key={a.id}
          onClick={() => { setAxis(a.id === axis ? null : a.id); setValue('__none__') }}
          aria-pressed={axis === a.id}
          disabled={disabled}
          className={cn(
            'rounded-md px-2.5 py-1 text-label disabled:opacity-60',
            axis === a.id ? 'bg-inset font-semibold text-foreground' : 'text-ink-secondary hover:bg-inset hover:text-foreground',
            a.id === 'deleted' && 'text-danger hover:text-danger',
          )}
        >
          {a.label}
        </button>
      ))}

      {axis && axis !== 'deleted' && (
        <>
          {axis === 'dueOn'
            ? (
              <input
                type="date"
                value={value === '__none__' ? '' : value}
                onChange={(e) => setValue(e.target.value)}
                aria-label="마감"
                className="rounded-md border border-line bg-canvas px-2 py-1 text-label text-foreground"
              />
            )
            : (
              <select
                value={value}
                onChange={(e) => setValue(e.target.value)}
                aria-label={axisLabel}
                className="rounded-md border border-line bg-canvas px-2 py-1 text-label text-foreground"
              >
                <option value="__none__">고르세요</option>
                {options().map((o) => <option key={o.v} value={o.v}>{o.label}</option>)}
              </select>
            )}
          <button
            onClick={() => void apply()}
            disabled={busy || value === '__none__'}
            className="rounded-md bg-accent px-3 py-1 text-label font-medium text-accent-fg hover:bg-accent-hover disabled:opacity-60"
          >
            {busy ? '적용 중' : '적용'}
          </button>
        </>
      )}

      {axis === 'deleted' && (
        <>
          <span className="text-body-sm text-danger">{count}건을 삭제합니다. 되돌릴 수 없습니다.</span>
          <button
            onClick={() => void apply()}
            disabled={busy}
            className="rounded-md bg-danger px-3 py-1 text-label font-medium text-danger-fg disabled:opacity-60"
          >
            {busy ? '삭제 중' : '삭제'}
          </button>
        </>
      )}

      <div className="flex-1" />
      <button onClick={onCancel} className="rounded-md px-2 py-1 text-label text-ink-secondary hover:bg-inset hover:text-foreground">
        선택 해제
      </button>
    </div>
  )
}

/** 적용 결과 — **제외된 건의 이유를 그대로 보여 준다**(시안 Issues4). */
function BulkResultPanel({ result, onClose }: { result: BulkOutcome; onClose: () => void }) {
  return (
    <div className="flex-none border-t border-border bg-panel px-4 py-3" role="status">
      <div className="flex items-center gap-2">
        <span className="text-body-sm font-semibold text-foreground">{result.label}</span>
        <span className="font-mono text-mono-sm text-ink-secondary">
          성공 {result.succeeded} · 제외 {result.skipped.length}
        </span>
        <div className="flex-1" />
        <button onClick={onClose} className="rounded-md px-2 py-1 text-label text-ink-secondary hover:bg-inset hover:text-foreground">
          닫기
        </button>
      </div>
      {result.skipped.length > 0 && (
        <ul className="m-0 mt-2 list-none">
          {result.skipped.map((s, i) => (
            <li key={i} className="flex items-center gap-2 border-l-2 border-l-accent-bar py-1 pl-2 text-body-sm">
              <span className="font-mono text-mono-sm text-ink-secondary">{s.key}</span>
              <span className="text-foreground">{s.reason}</span>
              {s.key && (
                <a href={`#/issue?key=${s.key}`} className="ml-auto text-label text-ink-secondary hover:text-foreground">
                  열기
                </a>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

interface SimilarIssue { id: string; key: string; title: string; status: string | null; done: boolean }

/** 치다 멈춘 뒤 이만큼 지나야 묻는다 — 글자마다 서버를 부르지 않는다. */
const SIMILAR_WAIT_MS = 350

/**
 * 비슷한 이슈 (R-142) — 제목을 쓰는 동안, 같은 일이 이미 서 있거나 앞서 끝낸 적이 있으면 만들기 전에 보인다.
 *
 * **막지 않는다.** 비슷해 보여도 다른 일일 수 있다 — 보여 주기만 하고 만들지 말지는 사람이 정한다.
 * 끝난 이슈도 보인다(«완료» 라고 적는다): 「이건 전에 고쳤다」 가 중복만큼 쓸모 있다.
 * 못 물었으면(오프라인 등) 조용히 없다 — 이슈를 만드는 일을 이 줄이 막지 않는다.
 */
function SimilarIssues({ title }: { title: string }) {
  const [rows, setRows] = useState<SimilarIssue[]>([])
  useEffect(() => {
    const asked = title.trim()
    if (asked.length < 4) { setRows([]); return }
    let stale = false
    const timer = window.setTimeout(() => {
      void api.get<SimilarIssue[]>(`/api/search/similar-issues?title=${encodeURIComponent(asked)}`)
        // 늦게 온 답이 그사이 고친 제목의 결과를 덮지 않게
        .then((got) => { if (!stale) setRows(got) })
        .catch(() => { if (!stale) setRows([]) })
    }, SIMILAR_WAIT_MS)
    return () => { stale = true; window.clearTimeout(timer) }
  }, [title])

  if (rows.length === 0) return null
  return (
    <section aria-label="비슷한 이슈" aria-live="polite" className="rounded-md border border-line bg-inset px-3 py-2">
      <p className="m-0 text-label text-ink-secondary">비슷한 이슈가 있습니다 — 같은 일이면 그 이슈를 여세요.</p>
      <ul className="m-0 mt-1 list-none">
        {rows.map((r) => (
          <li key={r.id} className="flex items-center gap-2 py-0.5 text-body-sm">
            <span className="flex-none font-mono text-mono-sm text-ink-secondary">{r.key}</span>
            <a href={`#/issue?key=${r.key}`} className="min-w-0 flex-1 truncate text-foreground no-underline hover:underline">{r.title}</a>
            {r.status && (
              <span className={cn('flex-none rounded-sm px-1.5 py-0.5 text-label', r.done ? 'bg-success-surface text-success' : 'bg-panel text-ink-secondary')}>
                {r.status}
              </span>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}

/**
 * 새 이슈 — 목록에서 바로 만든다.
 *
 * 여기서 받는 것은 **처음에 정해야 하는 것뿐**이다(타입·제목, 그리고 지금 알고 있다면
 * 에픽·스프린트). 담당·크기·설명은 이슈 한 장에서 채운다 — 만들기 전에 다 물으면
 * 만들다 말고 닫는다.
 *
 * 실패하면 **닫지 않고 이유를 말한다.** 조용히 닫히면 만들어진 줄 알고 넘어간다.
 */
function NewIssue({
  epics, sprints, onCancel, onCreated,
}: {
  epics: EpicRow[]
  sprints: SprintRow[]
  onCancel: () => void
  onCreated: (issue: { key: string; title: string }) => void
}) {
  const [type, setType] = useState('task')
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [epicId, setEpicId] = useState('')
  const [sprintId, setSprintId] = useState('')
  const [again, setAgain] = useState(false)
  const [made, setMade] = useState<{ key: string; title: string } | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const titleRef = useRef<HTMLInputElement>(null)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!title.trim() || busy) return
    setBusy(true)
    setErr(null)
    try {
      const issue = await api.post<{ key: string; title: string }>('/api/issues', {
        type,
        title: title.trim(),
        description,
        epicId: epicId || null,
        sprintId: sprintId || null,
      })
      // 「하나 더 만들기」 — 타입·에픽·스프린트는 그대로 두고 제목·설명만 비운다.
      // 이슈는 대개 **같은 자리에 여러 개**를 만든다.
      if (again) {
        setMade({ key: issue.key, title: issue.title })
        setTitle('')
        setDescription('')
      } else {
        onCreated({ key: issue.key, title: issue.title })
      }
    } catch (e2) {
      setErr((e2 as ApiError).message)
      /*
        보내는 동안 «만들기»가 꺼지며 거기 있던 포커스가 창 밖(body)으로 빠진다. 창의 Escape 는 창 요소의
        `onKeyDown` 이라 그대로면 실패를 읽고 Escape 를 쳐도 안 닫히고, Tab 은 창 뒤 화면부터 돈다 — 제목 칸으로 돌려놓는다.
      */
      titleRef.current?.focus()
    } finally {
      setBusy(false)
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-scrim p-4"
      role="dialog"
      aria-modal="true"
      aria-label="새 이슈"
      onKeyDown={(e) => { if (e.key === 'Escape') onCancel() }}
    >
      <form onSubmit={submit} className="flex w-96 flex-col gap-3 rounded-xl border border-line bg-panel p-4">
        <h2 className="m-0 text-body font-semibold text-foreground">새 이슈</h2>

        {err && (
          <p className="m-0 flex items-center gap-2 rounded-md border border-border bg-danger-surface px-3 py-1.5 text-body-sm text-danger">
            <Icon paths={icons.warning} size={14} className="flex-none" />
            {err}
          </p>
        )}

        <div className="flex gap-1">
          {(['story', 'task', 'bug'] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setType(t)}
              aria-pressed={type === t}
              className={cn(
                'rounded-md border px-2.5 py-1 text-label',
                type === t ? 'border-accent bg-inset font-medium text-foreground' : 'border-line text-ink-secondary hover:bg-inset',
              )}
            >
              {TYPE_LABEL[t] ?? t}
            </button>
          ))}
        </div>

        {made && (
          <p className="m-0 flex items-center gap-2 rounded-md border border-line bg-inset px-3 py-1.5 text-body-sm text-foreground" aria-live="polite">
            <Icon paths={icons.check} size={14} className="flex-none text-success" />
            <span className="font-mono text-mono-sm text-ink-secondary">{made.key}</span> 만들었습니다.
          </p>
        )}

        <label className="flex flex-col gap-1">
          <span className="text-label text-ink-secondary">제목</span>
          <input
            ref={titleRef} autoFocus value={title} onChange={(e) => setTitle(e.target.value)}
            className="rounded-md border border-line bg-canvas px-2.5 py-1.5 text-body-sm text-foreground focus:border-accent focus:outline-none"
          />
        </label>
        <SimilarIssues title={title} />

        <label className="flex flex-col gap-1">
          <span className="text-label text-ink-secondary">설명</span>
          <textarea
            rows={3} value={description} onChange={(e) => setDescription(e.target.value)}
            className="resize-y rounded-md border border-line bg-canvas px-2.5 py-1.5 text-body-sm text-foreground focus:border-accent focus:outline-none"
          />
        </label>

        <div className="flex gap-2">
          <label className="flex flex-1 flex-col gap-1">
            <span className="text-label text-ink-secondary">에픽</span>
            <select
              value={epicId} onChange={(e) => setEpicId(e.target.value)}
              className="rounded-md border border-line bg-canvas px-2 py-1.5 text-body-sm text-foreground"
            >
              <option value="">없음</option>
              {epics.map((ep) => <option key={ep.id} value={ep.id}>{ep.title}</option>)}
            </select>
          </label>
          <label className="flex flex-1 flex-col gap-1">
            <span className="text-label text-ink-secondary">스프린트</span>
            <select
              value={sprintId} onChange={(e) => setSprintId(e.target.value)}
              className="rounded-md border border-line bg-canvas px-2 py-1.5 text-body-sm text-foreground"
            >
              <option value="">백로그</option>
              {sprints.filter((sp) => sp.state !== 'closed').map((sp) => (
                <option key={sp.id} value={sp.id}>{sp.name}</option>
              ))}
            </select>
          </label>
        </div>

        <label className="flex items-center gap-1.5 text-label text-ink-secondary">
          <input type="checkbox" checked={again} onChange={(e) => setAgain(e.target.checked)} />
          하나 더 만들기
        </label>

        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={() => (made ? onCreated(made) : onCancel())}
            className="rounded-md border border-line px-3 py-1.5 text-label text-foreground hover:bg-inset"
          >
            {made ? '닫기' : '취소'}
          </button>
          <button
            type="submit" disabled={!title.trim() || busy}
            className="rounded-md bg-accent px-3 py-1.5 text-label font-medium text-accent-fg hover:bg-accent-hover disabled:opacity-60"
          >
            {busy ? '만드는 중' : '만들기'}
          </button>
        </div>
      </form>
    </div>
  )
}
