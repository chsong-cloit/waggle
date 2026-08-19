import { useMemo, useState } from 'react'
import type { QuickFilter, Sprint, SwimlaneField, WorkItemKind, WorkItemPriority, WorkItemStatus } from '@waggle/contracts'
import { AutomationPanel } from '@/components/automation-panel'
import { BoardCard } from '@/components/board-card'
import { Button } from '@/components/button'
import { DraftReview } from '@/components/draft-review'
import { Icon, icons } from '@/components/icon'
import { OfflineBadge } from '@/components/offline-badge'
import { Dot } from '@/components/primitives'
import { api } from '@/lib/api'
import { cn } from '@/lib/cn'
import { selectWorkItem } from '@/lib/selection'
import { SWIMLANE_LABEL, swimlaneValue, useBoard, type BoardItem } from '@/lib/use-board'
import { statusTone } from '@/lib/use-workflow'
import { useDrafts } from '@/lib/use-drafts'
import { useMembers } from '@/lib/use-members'
import { useMyPermissions } from '@/lib/use-permissions'
import {
  BACKLOG_KINDS,
  KIND_LABEL,
  PRIORITIES,
  PRIORITY_CLASS,
  PRIORITY_GLYPH,
  PRIORITY_LABEL,
  PRIORITY_RANK,
} from '@/lib/work-item-meta'
import type { ScreenId } from '@/lib/screens'

type Tab = 'board' | 'backlog'

/**
 * 스프린트 보드.
 *
 * Jira 를 쓰던 사람이 그대로 앉을 수 있어야 한다: 스프린트/백로그 분리, 드래그로 상태 이동,
 * 카드에서 담당자·우선순위 즉시 변경, 열 하단 인라인 추가, 빠른 필터.
 * **스윔레인**(담당자·우선순위·종류·라벨별 행 분리), **WIP 제한**(열별 최대 개수 경고),
 * **퀵필터**(저장된 필터 1클릭 적용) — Jira 보드 패리티 (FR-32).
 * 보드에서 흔한 조작은 **화면 이동 없이** 끝나야 한다 — 상세를 여닫게 만들면 보드를 안 쓴다.
 */
export function SprintBoard({ onNavigate }: { onNavigate: (id: ScreenId) => void }) {
  const board = useBoard()
  const perms = useMyPermissions()
  const canManageSprint = perms.can('sprint_manage')
  const canEditBoard = perms.can('board_edit')
  const review = useDrafts(board.projectId)
  const members = useMembers()
  // 보드 열 = 프로젝트 워크플로 상태(FR-30). 화면이 4종을 가정하지 않는다.
  const columns = board.columns
  /** 열 개수가 프로젝트마다 다르므로 트랙을 계산한다 — Tailwind 의 grid-cols-4 로는 못 잡는다. */
  const gridTracks = { gridTemplateColumns: `repeat(${columns.length}, minmax(0, 1fr))` }
  /** 스윔레인 보드는 맨 앞에 레인 이름 열이 하나 더 붙는다. */
  const laneTracks = { gridTemplateColumns: `140px repeat(${columns.length}, minmax(0, 1fr))` }

  const [tab, setTab] = useState<Tab>('board')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [dragId, setDragId] = useState<string | null>(null)
  const [dropTarget, setDropTarget] = useState<WorkItemStatus | null>(null)

  const [mine, setMine] = useState(false)
  const [priority, setPriority] = useState<WorkItemPriority | null>(null)
  const [query, setQuery] = useState('')
  const [activeQuickFilter, setActiveQuickFilter] = useState<string | null>(null)
  const [showConfig, setShowConfig] = useState(false)
  const [showAutomation, setShowAutomation] = useState(false)

  const me = useMemo(() => {
    try {
      return localStorage.getItem('waggle.me') ?? ''
    } catch {
      return ''
    }
  }, [])

  const openItem = (id: string) => {
    selectWorkItem(id)
    onNavigate('detail')
  }

  const inSprint = useMemo(() => board.items.filter((i) => i.sprintId !== null), [board.items])
  const inBacklog = useMemo(() => board.items.filter((i) => i.sprintId === null), [board.items])

  // 퀵필터 적용
  const quickFilterItem = useMemo(() => {
    if (!activeQuickFilter) return null
    return board.boardConfig.quickFilters.find((f) => f.id === activeQuickFilter) ?? null
  }, [activeQuickFilter, board.boardConfig.quickFilters])

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    // 백로그 탭은 전체 이슈를 전달 — BacklogView가 sprintId로 각 섹션에 분배한다.
    // 보드 탭은 활성 스프린트 이슈만, 활성 스프린트 없으면 전체.
    const base =
      tab === 'backlog'
        ? board.items
        : board.activeSprint
          ? inSprint
          : board.items
    return base
      .filter((i) => !mine || i.assigneeId === me)
      .filter((i) => !priority || i.priority === priority)
      .filter((i) => !q || i.title.toLowerCase().includes(q) || i.displayId.toLowerCase().includes(q))
      .filter((i) => {
        if (!quickFilterItem) return true
        if (quickFilterItem.mine && i.assigneeId !== me) return false
        if (quickFilterItem.priority && i.priority !== quickFilterItem.priority) return false
        if (quickFilterItem.assigneeId && i.assigneeId !== quickFilterItem.assigneeId) return false
        if (quickFilterItem.label && !i.labels.includes(quickFilterItem.label)) return false
        return true
      })
  }, [board.activeSprint, board.items, inBacklog, inSprint, me, mine, priority, query, tab, quickFilterItem])

  // 스윔레인 그룹화
  const swimlanes = useMemo(() => {
    if (!board.boardConfig.swimlaneField) return null
    const field = board.boardConfig.swimlaneField
    const laneMap = new Map<string, BoardItem[]>()
    for (const item of visible) {
      const key = swimlaneValue(item, field)
      const list = laneMap.get(key) ?? []
      list.push(item)
      laneMap.set(key, list)
    }
    // 스윔레인 순서: 항목 수 역순 (많은 것이 위)
    return Array.from(laneMap.entries()).sort((a, b) => b[1].length - a[1].length)
  }, [visible, board.boardConfig.swimlaneField])

  const byStatus = useMemo(() => {
    const map = new Map<WorkItemStatus, BoardItem[]>()
    for (const col of columns) map.set(col.id, [])
    for (const item of visible) map.get(item.status)?.push(item)
    // 급한 것이 위로. 같은 등급이면 최신이 위.
    for (const list of map.values()) {
      list.sort(
        (a, b) => PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || b.number - a.number,
      )
    }
    return map
  }, [visible, columns])

  // 스윔레인별 + 상태별 그룹화
  const byLaneAndStatus = useMemo(() => {
    if (!swimlanes) return null
    const result = new Map<string, Map<WorkItemStatus, BoardItem[]>>()
    for (const [laneName, laneItems] of swimlanes) {
      const statusMap = new Map<WorkItemStatus, BoardItem[]>()
      for (const col of columns) statusMap.set(col.id, [])
      for (const item of laneItems) {
        statusMap.get(item.status)?.push(item)
      }
      for (const list of statusMap.values()) {
        list.sort(
          (a, b) => PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || b.number - a.number,
        )
      }
      result.set(laneName, statusMap)
    }
    return result
  }, [swimlanes, columns])

  const points = useMemo(() => {
    const total = inSprint.reduce((sum, i) => sum + (i.points ?? 0), 0)
    const done = inSprint
      .filter((i) => i.status === 'done')
      .reduce((sum, i) => sum + (i.points ?? 0), 0)
    return { total, done }
  }, [inSprint])

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true)
    try {
      await fn()
    } finally {
      setBusy(false)
    }
  }

  const epic = useMemo(() => board.items.find((i) => i.kind === 'epic') ?? null, [board.items])

  /** AI 분해는 백그라운드로 돈다 — 화면을 잡아두지 않는다. */
  const runDecompose = async () => {
    if (!board.projectId || !epic) return
    setNotice(null)
    try {
      await api.post('/api/runs', {
        projectId: board.projectId,
        skillName: 'epic-decompose',
        params: { epicId: epic.id },
      })
      setNotice(`${epic.displayId} 나누기를 시작했습니다. 끝나면 위쪽 검토 영역에 나타납니다.`)
    } catch (e) {
      setNotice(
        `AI 나누기를 시작하지 못했습니다 (${e instanceof Error ? e.message : String(e)}). 보드는 그대로 쓸 수 있습니다.`,
      )
    }
  }

  const drop = async (status: WorkItemStatus) => {
    const id = dragId
    setDragId(null)
    setDropTarget(null)
    if (!id) return
    const item = board.items.find((i) => i.id === id)
    if (!item || item.status === status) return
    await run(() => board.move(id, status))
  }

  // WIP 제한 초과 여부
  const wipExceeded = (status: WorkItemStatus, count: number): boolean => {
    const limit = board.boardConfig.wipLimits[status]
    return limit !== null && limit !== undefined && count > limit
  }

  return (
    <main aria-label="스프린트 보드" className="flex min-h-0 flex-1 flex-col bg-canvas">
      <header className="flex flex-none flex-col gap-3 px-6 pt-4">
        <div className="flex flex-wrap items-end gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2.5">
              <h1 className="m-0 text-[1.375rem] font-bold leading-tight tracking-[-0.015em]">
                {board.activeSprint?.name ?? '진행 중인 스프린트 없음'}
              </h1>
              {board.activeSprint && (
                <span className="rounded-full bg-success-surface px-2.5 py-0.5 text-label font-medium text-success">
                  진행 중
                </span>
              )}
              {board.offline && <OfflineBadge onRetry={() => void board.reload()} />}
            </div>
            <p className="mb-0 mt-1 text-body-sm text-ink-secondary">
              {board.activeSprint?.goal || '백로그에서 할 일을 골라 스프린트를 시작하세요.'}
            </p>
          </div>

          <div className="ml-auto flex flex-wrap items-center gap-4">
            {board.activeSprint && points.total > 0 && (
              <div className="flex min-w-[200px] flex-col gap-1.5">
                <div className="flex items-baseline gap-2">
                  <span className="text-label text-ink-muted">완료</span>
                  <span className="ml-auto font-mono text-mono-sm text-ink-secondary">
                    {points.done} / {points.total} pt
                  </span>
                </div>
                <div className="flex h-1.5 overflow-hidden rounded-full bg-panel">
                  <div
                    style={{ width: `${(points.done / points.total) * 100}%` }}
                    className="bg-success"
                    aria-hidden="true"
                  />
                </div>
              </div>
            )}
            <Button
              variant="outline"
              aria-disabled={!epic || busy}
              onClick={() => void runDecompose()}
              title={epic ? `${epic.displayId} 나누기` : '나눌 에픽이 없습니다'}
            >
              <Icon paths={icons.decompose} size={13} className="mr-1.5 inline-block align-[-1px]" />
              AI로 잘게 나누기
            </Button>
            {canEditBoard && (
              <Button
                variant="outline"
                onClick={() => setShowConfig(!showConfig)}
                title="보드 설정"
              >
                <Icon paths={icons.board} size={13} className="mr-1.5 inline-block align-[-1px]" />
                보드 설정
              </Button>
            )}
            <Button
              variant="outline"
              onClick={() => setShowAutomation(!showAutomation)}
              title="자동화 규칙"
            >
              <Icon paths={icons.jobs} size={13} className="mr-1.5 inline-block align-[-1px]" />
              자동화
            </Button>
          </div>
        </div>

        {/* 스프린트와 대기열을 분리한다 — 섞어 두면 이번에 할 일이 무엇인지 안 보인다. */}
        <div className="flex flex-wrap items-center gap-2 border-b border-line">
          {[
            { id: 'board' as const, label: '보드', count: inSprint.length },
            { id: 'backlog' as const, label: '백로그', count: inBacklog.length },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={cn(
                '-mb-px cursor-pointer border-b-2 px-3 py-2 text-body-sm transition-colors',
                tab === t.id
                  ? 'border-accent font-semibold text-ink'
                  : 'border-transparent text-ink-secondary hover:text-ink',
              )}
            >
              {t.label}
              <span className="ml-1.5 font-mono text-mono-sm text-ink-muted">{t.count}</span>
            </button>
          ))}

          <div className="ml-auto flex flex-wrap items-center gap-2 pb-1.5">
            <input
              aria-label="검색"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="제목 · WGL-12"
              className="w-40 rounded-md border border-line bg-panel px-2.5 py-1 text-label text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none"
            />
            <button
              type="button"
              onClick={() => setMine(!mine)}
              className={cn(
                'cursor-pointer rounded-md border px-2.5 py-1 text-label transition-colors',
                mine
                  ? 'border-accent bg-accent-surface text-accent-strong'
                  : 'border-line bg-panel text-ink-secondary hover:text-ink',
              )}
            >
              내 작업만
            </button>
            <select
              aria-label="우선순위 필터"
              value={priority ?? ''}
              onChange={(e) => setPriority((e.target.value || null) as WorkItemPriority | null)}
              className="cursor-pointer rounded-md border border-line bg-panel px-2 py-1 text-label text-ink-secondary focus:border-accent focus:outline-none"
            >
              <option value="">모든 우선순위</option>
              {PRIORITIES.map((p) => (
                <option key={p} value={p}>
                  {PRIORITY_LABEL[p]}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* 퀵필터 버튼 — Jira 의 저장된 필터. 클릭 한 번으로 보드를 좁힌다. */}
        {board.boardConfig.quickFilters.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 pt-1">
            <span className="text-label text-ink-muted">퀵필터:</span>
            {board.boardConfig.quickFilters.map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setActiveQuickFilter(activeQuickFilter === f.id ? null : f.id)}
                className={cn(
                  'cursor-pointer rounded-md border px-2 py-0.5 text-label transition-colors',
                  activeQuickFilter === f.id
                    ? 'border-accent bg-accent-surface text-accent-strong'
                    : 'border-line bg-panel text-ink-secondary hover:text-ink',
                )}
              >
                {f.name}
              </button>
            ))}
            {activeQuickFilter && (
              <button
                type="button"
                onClick={() => setActiveQuickFilter(null)}
                className="cursor-pointer text-label text-ink-muted hover:text-ink"
              >
                ✕ 필터 해제
              </button>
            )}
          </div>
        )}
      </header>

      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-auto px-6 pb-6 pt-3">
        {notice && (
          <p
            role="status"
            className="m-0 rounded-md border border-line bg-panel px-3 py-2 text-body-sm text-ink-secondary"
          >
            {notice}
          </p>
        )}

        {showConfig && (
          <BoardConfigPanel
            config={board.boardConfig}
            columns={columns}
            members={members}
            onUpdate={(input) => void board.updateBoardConfig(input)}
            onClose={() => setShowConfig(false)}
          />
        )}

        {showAutomation && (
          <AutomationPanel onClose={() => setShowAutomation(false)} />
        )}

        {board.loading ? (
          <div className="grid gap-3" style={gridTracks}>
            {columns.map((c) => (
              <div key={c.id} className="h-64 animate-pulse rounded-lg border border-line bg-panel" />
            ))}
          </div>
        ) : !board.projectId ? (
          <p className="m-0 rounded-lg border border-line bg-panel px-4 py-8 text-center text-body-sm text-ink-secondary">
            프로젝트가 없습니다. 문서 허브에서 먼저 프로젝트를 만드세요.
          </p>
        ) : (
          <>
            <DraftReview
              drafts={review.drafts}
              estimates={review.estimates}
              busy={busy}
              onResolveDrafts={(ids, d) =>
                void run(async () => {
                  await review.resolveDrafts(ids, d)
                  if (d === 'approve') await board.reload(board.projectId ?? undefined)
                })
              }
              onResolveEstimate={(id, d) =>
                void run(async () => {
                  await review.resolveEstimate(id, d)
                  if (d === 'accept') await board.reload(board.projectId ?? undefined)
                })
              }
              onOpen={openItem}
            />

            {tab === 'backlog' ? (
              <BacklogView
                items={visible}
                sprints={board.sprints}
                activeSprint={board.activeSprint}
                onOpen={openItem}
                onCreate={(title, kind, sprintId) =>
                  void run(() =>
                    board.create(title, {
                      kind,
                      ...(sprintId !== undefined ? { sprintId } : {}),
                    }),
                  )
                }
                onAssignSprint={(itemId, sprintId) =>
                  void run(() => board.patch(itemId, { sprintId }))
                }
                onCreateSprint={(name, goal) => void run(() => board.createSprint(name, goal))}
                onStartSprint={(id) => void run(() => board.startSprint(id))}
                onCloseSprint={async (id) => {
                  await api.post(`/api/sprints/${id}/close`, {})
                  await board.reload(board.projectId ?? undefined)
                }}
                canManageSprint={canManageSprint}
                dragId={dragId}
                setDragId={setDragId}
                dropTarget={dropTarget as string | null}
                setDropTarget={(s) => setDropTarget(s as WorkItemStatus | null)}
              />
            ) : tab === 'board' && !board.activeSprint ? (
              <NoSprint
                busy={busy}
                sprints={board.sprints}
                onCreate={(name, goal) => void run(() => board.createSprint(name, goal))}
                onStart={(id) => void run(() => board.startSprint(id))}
                canManageSprint={canManageSprint}
              />
            ) : swimlanes && byLaneAndStatus ? (
              // ── 스윔레인 보드 ──
              <div className="flex flex-col gap-px overflow-hidden rounded-lg border border-line">
                {/* 열 헤더 */}
                <div className="grid bg-panel" style={laneTracks}>
                  <div className="px-2 py-1.5 text-label font-semibold text-ink-muted">
                    {SWIMLANE_LABEL[board.boardConfig.swimlaneField!]}
                  </div>
                  {columns.map((col) => {
                    const allInCol = visible.filter((i) => i.status === col.id)
                    const limit = board.boardConfig.wipLimits[col.id]
                    const exceeded = wipExceeded(col.id, allInCol.length)
                    return (
                      <div key={col.id} className="flex items-center gap-2 px-2 py-1.5">
                        <Dot colorVar={statusTone(columns, col.id)} />
                        <span className="text-label font-semibold uppercase tracking-[0.04em] text-ink-secondary">
                          {col.name}
                        </span>
                        <span
                          className={cn(
                            'font-mono text-mono-sm',
                            exceeded ? 'font-bold text-danger' : 'text-ink-muted',
                          )}
                        >
                          {allInCol.length}
                          {limit !== null && limit !== undefined && `/${limit}`}
                        </span>
                      </div>
                    )
                  })}
                </div>
                {/* 스윔레인 행 */}
                {swimlanes.map(([laneName, laneItems]) => {
                  const statusMap = byLaneAndStatus.get(laneName)!
                  return (
                    <div
                      key={laneName}
                      className="grid border-t border-line bg-canvas"
                      style={laneTracks}
                    >
                      <div className="flex items-center border-r border-line bg-panel px-2 py-1.5">
                        <span className="text-label font-medium text-ink-secondary">{laneName}</span>
                        <span className="ml-auto font-mono text-mono-sm text-ink-muted">
                          {laneItems.length}
                        </span>
                      </div>
                      {columns.map((col) => {
                        const items = statusMap.get(col.id) ?? []
                        return (
                          <div
                            key={col.id}
                            onDragOver={(e) => {
                              e.preventDefault()
                              e.dataTransfer.dropEffect = 'move'
                              setDropTarget(col.id)
                            }}
                            onDragLeave={() => setDropTarget((t) => (t === col.id ? null : t))}
                            onDrop={(e) => {
                              e.preventDefault()
                              void drop(col.id)
                            }}
                            className={cn(
                              'flex min-h-[120px] flex-col gap-1.5 p-1.5 transition-colors',
                              dropTarget === col.id && dragId
                                ? 'bg-accent-surface'
                                : 'bg-canvas',
                            )}
                          >
                            {items.map((item) => (
                              <BoardCard
                                key={item.id}
                                statusTone={statusTone(columns, item.status)}
                                item={item}
                                members={members}
                                dragging={dragId === item.id}
                                onOpen={() => openItem(item.id)}
                                onDragStart={() => setDragId(item.id)}
                                onDragEnd={() => {
                                  setDragId(null)
                                  setDropTarget(null)
                                }}
                                onPatch={(input) => void run(() => board.patch(item.id, input))}
                              />
                            ))}
                            {items.length === 0 && (
                              <p className="m-0 px-2 py-3 text-center text-mono-sm text-ink-muted">
                                {dragId ? '여기에 놓기' : '—'}
                              </p>
                            )}
                          </div>
                        )
                      })}
                    </div>
                  )
                })}
              </div>
            ) : (
              // ── 평면 보드 (스윔레인 없음) ──
              <div className="grid flex-none items-start gap-3 [&>*]:min-w-[250px]" style={gridTracks}>
                {columns.map((col) => {
                  const items = byStatus.get(col.id) ?? []
                  const limit = board.boardConfig.wipLimits[col.id]
                  const exceeded = wipExceeded(col.id, items.length)
                  return (
                    <section
                      key={col.id}
                      onDragOver={(e) => {
                        e.preventDefault()
                        e.dataTransfer.dropEffect = 'move'
                        setDropTarget(col.id)
                      }}
                      onDragLeave={() => setDropTarget((t) => (t === col.id ? null : t))}
                      onDrop={(e) => {
                        e.preventDefault()
                        void drop(col.id)
                      }}
                      className="flex min-w-0 flex-col gap-2"
                    >
                      <div className="flex items-center gap-2 px-0.5">
                        <Dot colorVar={statusTone(columns, col.id)} />
                        <span className="text-label font-semibold uppercase tracking-[0.04em] text-ink-secondary">
                          {col.name}
                        </span>
                        <span
                          className={cn(
                            'font-mono text-mono-sm',
                            exceeded ? 'font-bold text-danger' : 'text-ink-muted',
                          )}
                        >
                          {items.length}
                          {limit !== null && limit !== undefined && `/${limit}`}
                        </span>
                        {exceeded && (
                          <span className="text-label font-semibold text-danger">WIP 초과</span>
                        )}
                      </div>

                      <div
                        className={cn(
                          'flex min-h-[280px] flex-col gap-2 rounded-lg border p-2 transition-colors',
                          dropTarget === col.id && dragId
                            ? 'border-accent bg-accent-surface'
                            : 'border-line bg-panel',
                        )}
                      >
                        {items.map((item) => (
                          <BoardCard
                            key={item.id}
                            statusTone={statusTone(columns, item.status)}
                            item={item}
                            members={members}
                            dragging={dragId === item.id}
                            onOpen={() => openItem(item.id)}
                            onDragStart={() => setDragId(item.id)}
                            onDragEnd={() => {
                              setDragId(null)
                              setDropTarget(null)
                            }}
                            onPatch={(input) => void run(() => board.patch(item.id, input))}
                          />
                        ))}

                        {items.length === 0 && (
                          <p className="m-0 px-2 py-5 text-center text-mono-sm text-ink-muted">
                            {dragId ? '여기에 놓기' : '비어 있음'}
                          </p>
                        )}

                        <QuickAdd
                          columnName={col.name}
                          inSprint={tab === 'board' && board.activeSprint !== null}
                          onCreate={(title, kind) =>
                            void run(() =>
                              board.create(title, {
                                kind,
                                status: col.id,
                                sprintId: board.activeSprint?.id,
                              }),
                            )
                          }
                        />
                      </div>
                    </section>
                  )
                })}
              </div>
            )}
          </>
        )}
      </div>
    </main>
  )
}

/**
 * 백로그 뷰 (FR-32) — Jira 백로그와 같은 레이아웃.
 *
 * 좌측에 스프린트 목록(생성·시작·종료), 우측에 선택된 스프린트 또는 미배정 백로그의
 * 아이템 목록. 드래그로 스프린트에 배정하거나 드롭다운으로 배정한다.
 */
function BacklogView({
  items,
  sprints,
  activeSprint,
  onOpen,
  onCreate,
  onAssignSprint,
  onCreateSprint,
  onStartSprint,
  onCloseSprint,
  canManageSprint,
  dragId,
  setDragId,
  dropTarget,
  setDropTarget,
}: {
  items: BoardItem[]
  sprints: Sprint[]
  activeSprint: Sprint | null
  onOpen: (id: string) => void
  onCreate: (title: string, kind: WorkItemKind, sprintId?: string | null) => void
  onAssignSprint: (itemId: string, sprintId: string | null) => void
  onCreateSprint: (name: string, goal: string) => void
  onStartSprint: (id: string) => void
  onCloseSprint: (id: string) => void
  canManageSprint: boolean
  dragId: string | null
  setDragId: (id: string | null) => void
  dropTarget: string | null
  setDropTarget: (s: string | null) => void
}) {
  const [newSprintName, setNewSprintName] = useState('')
  const [newSprintGoal, setNewSprintGoal] = useState('')
  const [showCreate, setShowCreate] = useState(false)

  /** 스프린트별 아이템 정렬 — 우선순위 → 번호 내림차순. */
  const sortedItems = useMemo(
    () =>
      [...items].sort(
        (a, b) => PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || b.number - a.number,
      ),
    [items],
  )

  /** 드래그 드롭으로 스프린트 배정. */
  const dropOnSprint = (sprintId: string | null) => {
    const id = dragId
    setDragId(null)
    setDropTarget(null)
    if (!id) return
    onAssignSprint(id, sprintId)
  }

  /** 이슈 행 렌더. */
  const renderItem = (item: BoardItem) => (
    <div
      key={item.id}
      draggable
      onDragStart={() => setDragId(item.id)}
      onDragEnd={() => {
        setDragId(null)
        setDropTarget(null)
      }}
      onClick={() => onOpen(item.id)}
      className={cn(
        'flex cursor-pointer items-center gap-3 rounded-md border border-line bg-panel px-3 py-2 transition-colors hover:border-line-strong',
        dragId === item.id && 'opacity-40',
      )}
    >
      <span className="font-mono text-mono-sm text-ink-muted">{item.displayId}</span>
      <span className="min-w-0 flex-1 truncate text-body-sm text-ink">{item.title}</span>
      <span className={cn('text-label', PRIORITY_CLASS[item.priority])}>
        {PRIORITY_GLYPH[item.priority]} {PRIORITY_LABEL[item.priority]}
      </span>
      <span className="text-label text-ink-muted">{KIND_LABEL[item.kind]}</span>
      {item.points !== null && (
        <span className="font-mono text-mono-sm text-ink-muted">{item.points}pt</span>
      )}
    </div>
  )

  /** 스프린트 섹션 렌더 — 헤더 + 이슈 목록을 감싸는 단일 블록. */
  const renderSprintSection = (sprint: Sprint) => {
    const isActive = sprint.id === activeSprint?.id
    const sprintItems = sortedItems.filter((i) => i.sprintId === sprint.id)
    const dropKey = `sprint:${sprint.id}`

    return (
      <section
        key={sprint.id}
        onDragOver={(e) => {
          e.preventDefault()
          e.dataTransfer.dropEffect = 'move'
          setDropTarget(dropKey)
        }}
        onDrop={(e) => {
          e.preventDefault()
          dropOnSprint(sprint.id)
        }}
        className={cn(
          'rounded-lg border bg-panel transition-colors',
          dropTarget === dropKey && dragId ? 'border-accent bg-accent-surface' : 'border-line',
        )}
      >
        {/* 스프린트 헤더 */}
        <div className="flex items-center gap-2.5 border-b border-line px-4 py-2.5">
          <span className="text-body-sm font-semibold text-ink">{sprint.name}</span>
          {isActive && (
            <span className="rounded-full bg-success-surface px-1.5 py-0.5 text-[0.625rem] font-semibold text-success">
              진행 중
            </span>
          )}
          {sprint.state === 'planned' && (
            <span className="rounded-full bg-inset px-1.5 py-0.5 text-[0.625rem] font-semibold text-ink-muted">
              계획됨
            </span>
          )}
          <span className="font-mono text-mono-sm text-ink-muted">{sprintItems.length} 이슈</span>
          {sprint.goal && (
            <span className="truncate text-mono-sm text-ink-secondary">· {sprint.goal}</span>
          )}
          <div className="ml-auto flex items-center gap-2">
            {canManageSprint && sprint.state === 'planned' && (
              <button
                type="button"
                onClick={() => onStartSprint(sprint.id)}
                className="cursor-pointer text-label text-accent hover:underline"
              >
                스프린트 시작
              </button>
            )}
            {canManageSprint && sprint.state === 'active' && (
              <button
                type="button"
                onClick={() => onCloseSprint(sprint.id)}
                className="cursor-pointer text-label text-ink-secondary hover:text-ink"
              >
                스프린트 종료
              </button>
            )}
          </div>
        </div>

        {/* 스프린트 이슈 목록 */}
        <div className="flex flex-col gap-1 p-2">
          {sprintItems.length === 0 ? (
            <p className="m-0 px-3 py-4 text-center text-body-sm text-ink-muted">
              이슈가 없습니다. 백로그에서 드래그하세요.
            </p>
          ) : (
            sprintItems.map(renderItem)
          )}
        </div>
      </section>
    )
  }

  const backlogItems = sortedItems.filter((i) => i.sprintId === null)

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-auto">
      {/* 각 스프린트 — 펼쳐진 상태로 이슈를 감싸는 블록 */}
      {sprints.map(renderSprintSection)}

      {/* 백로그 섹션 — 미배정 이슈 */}
      <section
        onDragOver={(e) => {
          e.preventDefault()
          e.dataTransfer.dropEffect = 'move'
          setDropTarget('backlog')
        }}
        onDrop={(e) => {
          e.preventDefault()
          dropOnSprint(null)
        }}
        className={cn(
          'rounded-lg border bg-panel transition-colors',
          dropTarget === 'backlog' && dragId ? 'border-accent bg-accent-surface' : 'border-line',
        )}
      >
        <div className="flex items-center gap-2.5 border-b border-line px-4 py-2.5">
          <span className="text-body-sm font-semibold text-ink">백로그</span>
          <span className="font-mono text-mono-sm text-ink-muted">{backlogItems.length} 이슈</span>
        </div>
        <div className="flex flex-col gap-1 p-2">
          {backlogItems.length === 0 ? (
            <p className="m-0 px-3 py-4 text-center text-body-sm text-ink-muted">
              백로그에 이슈가 없습니다.
            </p>
          ) : (
            backlogItems.map(renderItem)
          )}
          {/* 인라인 추가 */}
          <BacklogQuickAdd
            placeholder="백로그에 이슈 추가…"
            onCreate={(title, kind) => onCreate(title, kind, null)}
          />
        </div>
      </section>

      {/* 스프린트 생성 — sprint_manage 권한자만. */}
      {canManageSprint && (showCreate ? (
        <div className="rounded-lg border border-line bg-panel p-3">
          <input
            value={newSprintName}
            onChange={(e) => setNewSprintName(e.target.value)}
            placeholder="스프린트 이름"
            className="mb-2 w-full rounded-md border border-line bg-card px-2 py-1 text-label text-ink"
          />
          <input
            value={newSprintGoal}
            onChange={(e) => setNewSprintGoal(e.target.value)}
            placeholder="목표"
            className="mb-2 w-full rounded-md border border-line bg-card px-2 py-1 text-label text-ink"
          />
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => {
                if (newSprintName.trim()) {
                  onCreateSprint(newSprintName.trim(), newSprintGoal.trim())
                  setNewSprintName('')
                  setNewSprintGoal('')
                  setShowCreate(false)
                }
              }}
              className="cursor-pointer rounded-md border border-accent bg-accent-surface px-3 py-1 text-label font-semibold text-accent-strong"
            >
              생성
            </button>
            <button
              type="button"
              onClick={() => setShowCreate(false)}
              className="cursor-pointer text-label text-ink-muted hover:text-ink"
            >
              취소
            </button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setShowCreate(true)}
          className="cursor-pointer text-label text-ink-secondary hover:text-ink"
        >
          + 스프린트 생성
        </button>
      ))}
    </div>
  )
}

/**
 * 백로그 인라인 추가 — 타입을 함께 고른다.
 *
 * 백로그에 담기는 것은 **표준 레벨**뿐이다(스토리·태스크·버그). 에픽은 이슈를 묶는
 * 상위이고 하위 태스크는 부모 안에서만 만들어지므로 여기 후보에 넣지 않는다.
 */
function BacklogQuickAdd({
  placeholder,
  onCreate,
}: {
  placeholder: string
  onCreate: (title: string, kind: WorkItemKind) => void
}) {
  const [title, setTitle] = useState('')
  const [kind, setKind] = useState<WorkItemKind>('story')
  const submit = () => {
    if (!title.trim()) return
    onCreate(title.trim(), kind)
    setTitle('')
  }
  return (
    <div className="flex items-center gap-2 pt-1">
      <select
        aria-label="이슈 타입"
        value={kind}
        onChange={(e) => setKind(e.target.value as WorkItemKind)}
        className="cursor-pointer rounded-md border border-line bg-card px-2 py-1 text-label text-ink-secondary focus:border-accent focus:outline-none"
      >
        {BACKLOG_KINDS.map((k) => (
          <option key={k} value={k}>
            {KIND_LABEL[k]}
          </option>
        ))}
      </select>
      <input
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        placeholder={placeholder}
        className="flex-1 rounded-md border border-line bg-card px-2.5 py-1 text-label text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none"
        onKeyDown={(e) => {
          if (e.key === 'Enter') submit()
        }}
      />
      {title.trim() && (
        <button
          type="button"
          onClick={submit}
          className="cursor-pointer rounded-md border border-accent bg-accent-surface px-3 py-1 text-label font-semibold text-accent-strong"
        >
          추가
        </button>
      )}
    </div>
  )
}

/**
 * 보드 설정 패널 — 스윔레인 필드 선택, WIP 제한 입력, 퀵필터 관리 (FR-32).
 *
 * Jira 의 보드 설정(Board settings)과 같다 — 보드의 표현 방식을 프로젝트에 저장한다.
 */
function BoardConfigPanel({
  config,
  columns: boardColumns,
  members,
  onUpdate,
  onClose,
}: {
  config: import('@waggle/contracts').BoardConfig
  /** WIP 제한을 걸 열 목록 — 프로젝트 워크플로에서 온다. */
  columns: readonly import('@waggle/contracts').WorkflowState[]
  members: Array<{ userId: string; name: string }>
  onUpdate: (input: Partial<Pick<import('@waggle/contracts').BoardConfig, 'swimlaneField' | 'wipLimits' | 'quickFilters'>>) => void
  onClose: () => void
}) {
  const [swimlaneField, setSwimlaneField] = useState<SwimlaneField | null>(config.swimlaneField)
  const [wipLimits, setWipLimits] = useState(config.wipLimits)
  const [quickFilters, setQuickFilters] = useState<QuickFilter[]>(config.quickFilters)
  const [newFilterName, setNewFilterName] = useState('')
  const [newFilterMine, setNewFilterMine] = useState(false)
  const [newFilterPriority, setNewFilterPriority] = useState<WorkItemPriority | ''>('')

  const save = () => {
    onUpdate({
      swimlaneField,
      wipLimits,
      quickFilters,
    })
    onClose()
  }

  const addFilter = () => {
    const name = newFilterName.trim()
    if (!name) return
    const id = crypto.randomUUID().slice(0, 26)
    const filter: QuickFilter = {
      id,
      name,
      mine: newFilterMine || undefined,
      priority: (newFilterPriority || undefined) as QuickFilter['priority'],
    }
    setQuickFilters([...quickFilters, filter])
    setNewFilterName('')
    setNewFilterMine(false)
    setNewFilterPriority('')
  }

  const removeFilter = (id: string) => {
    setQuickFilters(quickFilters.filter((f) => f.id !== id))
  }

  return (
    <div className="flex flex-col gap-4 rounded-lg border border-line bg-panel p-4">
      <div className="flex items-center gap-2">
        <h2 className="m-0 text-heading-sm">보드 설정</h2>
        <Button variant="outline" size="sm" className="ml-auto" onClick={onClose}>
          닫기
        </Button>
        <Button variant="primary" size="sm" onClick={save}>
          저장
        </Button>
      </div>

      {/* 스윔레인 설정 */}
      <section className="flex flex-col gap-1.5">
        <h3 className="m-0 text-label font-semibold text-ink-secondary">스윔레인</h3>
        <p className="m-0 text-mono-sm text-ink-muted">
          보드를 기준 필드별로 행으로 나눕니다. Jira 의 스윔레인과 같습니다.
        </p>
        <select
          aria-label="스윔레인 기준 필드"
          value={swimlaneField ?? ''}
          onChange={(e) => setSwimlaneField((e.target.value || null) as SwimlaneField | null)}
          className="cursor-pointer rounded-md border border-line bg-card px-2 py-1.5 text-body-sm text-ink focus:border-accent focus:outline-none"
        >
          <option value="">사용 안 함</option>
          <option value="assignee">담당자</option>
          <option value="priority">우선순위</option>
          <option value="kind">종류</option>
          <option value="label">라벨</option>
        </select>
      </section>

      {/* WIP 제한 설정 */}
      <section className="flex flex-col gap-1.5">
        <h3 className="m-0 text-label font-semibold text-ink-secondary">WIP 제한 (열별 최대 개수)</h3>
        <p className="m-0 text-mono-sm text-ink-muted">
          열에 너무 많은 항목이 쌓이면 경고합니다. 비워두면 제한 없음.
        </p>
        <div className="flex flex-wrap gap-3">
          {boardColumns.map((col) => (
            <div key={col.id} className="flex items-center gap-1.5">
              <label className="text-label text-ink-secondary">{col.name}</label>
              <input
                type="number"
                min={0}
                max={999}
                value={wipLimits[col.id] ?? ''}
                placeholder="—"
                onChange={(e) => {
                  const v = e.target.value
                  setWipLimits({
                    ...wipLimits,
                    [col.id]: v === '' ? null : Number(v),
                  })
                }}
                className="w-16 rounded-md border border-line bg-card px-2 py-1 text-body-sm text-ink focus:border-accent focus:outline-none"
              />
            </div>
          ))}
        </div>
      </section>

      {/* 퀵필터 관리 */}
      <section className="flex flex-col gap-1.5">
        <h3 className="m-0 text-label font-semibold text-ink-secondary">퀵필터</h3>
        <p className="m-0 text-mono-sm text-ink-muted">
          클릭 한 번으로 보드를 좁히는 저장된 필터. Jira 의 퀵필터와 같습니다.
        </p>

        {quickFilters.length > 0 && (
          <div className="flex flex-col gap-1">
            {quickFilters.map((f) => (
              <div
                key={f.id}
                className="flex items-center gap-2 rounded-md border border-line bg-card px-2.5 py-1.5"
              >
                <span className="text-body-sm">{f.name}</span>
                <span className="text-mono-sm text-ink-muted">
                  {[
                    f.mine && '내 작업',
                    f.priority && PRIORITY_LABEL[f.priority],
                    f.assigneeId && members.find((m) => m.userId === f.assigneeId)?.name,
                    f.label,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
                <button
                  type="button"
                  onClick={() => removeFilter(f.id)}
                  className="ml-auto cursor-pointer text-label text-ink-muted hover:text-danger"
                >
                  삭제
                </button>
              </div>
            ))}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2 border-t border-line pt-2">
          <input
            aria-label="필터 이름"
            value={newFilterName}
            onChange={(e) => setNewFilterName(e.target.value)}
            placeholder="필터 이름 (예: 내 긴급 작업)"
            className="w-44 rounded-md border border-line bg-card px-2 py-1 text-body-sm text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none"
          />
          <label className="flex items-center gap-1.5 text-label text-ink-secondary">
            <input
              type="checkbox"
              checked={newFilterMine}
              onChange={(e) => setNewFilterMine(e.target.checked)}
            />
            내 작업만
          </label>
          <select
            aria-label="필터 우선순위"
            value={newFilterPriority}
            onChange={(e) => setNewFilterPriority(e.target.value as WorkItemPriority | '')}
            className="cursor-pointer rounded-md border border-line bg-card px-2 py-1 text-label text-ink-secondary"
          >
            <option value="">모든 우선순위</option>
            {PRIORITIES.map((p) => (
              <option key={p} value={p}>
                {PRIORITY_LABEL[p]}
              </option>
            ))}
          </select>
          <Button variant="outline" size="sm" onClick={addFilter} aria-disabled={!newFilterName.trim()}>
            + 필터 추가
          </Button>
        </div>
      </section>
    </div>
  )
}

/** 열 하단 인라인 추가 — 새 작업 만들기가 모달이면 아무도 보드에서 안 만든다. */
function QuickAdd({
  columnName,
  inSprint,
  onCreate,
}: {
  columnName: string
  inSprint: boolean
  onCreate: (title: string, kind: WorkItemKind) => void
}) {
  const [open, setOpen] = useState(false)
  const [title, setTitle] = useState('')
  const [kind, setKind] = useState<WorkItemKind>('story')

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="cursor-pointer rounded-md border border-dashed border-line px-2 py-1.5 text-label text-ink-muted transition-colors hover:border-line-strong hover:text-ink-secondary"
      >
        + 추가
      </button>
    )
  }

  const submit = () => {
    const t = title.trim()
    if (t) onCreate(t, kind)
    setTitle('')
    setOpen(false)
  }

  return (
    <div className="flex flex-col gap-1.5 rounded-md border border-accent bg-card p-2">
      <input
        aria-label={`${columnName}에 새 작업 제목`}
        autoFocus
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return
          if (e.key === 'Enter') submit()
          if (e.key === 'Escape') {
            setTitle('')
            setOpen(false)
          }
        }}
        placeholder="무엇을 할까요?"
        className="rounded-sm border border-line bg-panel px-2 py-1 text-body-sm text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none"
      />
      <div className="flex items-center gap-1.5">
        <select
          aria-label="종류"
          value={kind}
          onChange={(e) => setKind(e.target.value as WorkItemKind)}
          className="cursor-pointer rounded-sm border border-line bg-panel px-1.5 py-0.5 text-label text-ink-secondary"
        >
          {/* 보드 열에 바로 담기는 것은 표준 레벨뿐 — 에픽은 묶음이고 하위 태스크는 부모가 필요하다. */}
          {BACKLOG_KINDS.map((k) => (
            <option key={k} value={k}>
              {KIND_LABEL[k]}
            </option>
          ))}
        </select>
        <span className="text-mono-sm text-ink-muted">{inSprint ? '스프린트' : '백로그'}</span>
        <Button variant="primary" size="sm" className="ml-auto" onClick={submit}>
          추가
        </Button>
      </div>
    </div>
  )
}

function NoSprint({
  sprints,
  busy,
  onCreate,
  onStart,
  canManageSprint,
}: {
  sprints: Array<{ id: string; name: string; state: string }>
  busy: boolean
  onCreate: (name: string, goal: string) => void
  onStart: (id: string) => void
  canManageSprint: boolean
}) {
  const [name, setName] = useState('')
  const [goal, setGoal] = useState('')
  const planned = sprints.filter((s) => s.state === 'planned')

  // 스프린트 관리 권한이 없으면 시작·생성 컨트롤 대신 안내만 보인다 — 눌러야 403 을 만나는 UX 를 피한다.
  if (!canManageSprint) {
    return (
      <div className="flex max-w-[36rem] flex-col gap-3 rounded-lg border border-line bg-panel p-5">
        <h2 className="m-0 text-heading-sm">진행 중인 스프린트가 없습니다</h2>
        <p className="m-0 text-body-sm text-ink-secondary">
          스프린트 시작·생성은 스프린트 관리 권한이 있는 구성원이 합니다.
        </p>
      </div>
    )
  }

  return (
    <div className="flex max-w-[36rem] flex-col gap-3 rounded-lg border border-line bg-panel p-5">
      <h2 className="m-0 text-heading-sm">스프린트를 시작하세요</h2>
      <p className="m-0 text-body-sm text-ink-secondary">
        시작하면 백로그의 작업을 이 보드로 옮겨 진행합니다.
      </p>

      {planned.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <span className="text-label text-ink-muted">준비된 스프린트</span>
          {planned.map((s) => (
            <div
              key={s.id}
              className="flex items-center gap-2 rounded-md border border-line bg-card px-3 py-2"
            >
              <span className="text-body-sm">{s.name}</span>
              <Button
                variant="primary"
                size="sm"
                className="ml-auto"
                aria-disabled={busy}
                onClick={() => onStart(s.id)}
              >
                시작
              </Button>
            </div>
          ))}
        </div>
      )}

      <div className="flex flex-col gap-2 border-t border-line pt-3">
        <input
          aria-label="스프린트 이름"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="스프린트 13"
          className="rounded-md border border-line bg-card px-3 py-1.5 text-body-sm text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none"
        />
        <input
          aria-label="스프린트 목표"
          value={goal}
          onChange={(e) => setGoal(e.target.value)}
          placeholder="이번에 무엇을 끝낼까요?"
          className="rounded-md border border-line bg-card px-3 py-1.5 text-body-sm text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none"
        />
        <Button
          variant="outline"
          className="self-start"
          aria-disabled={busy || name.trim().length === 0}
          onClick={() => {
            if (!name.trim()) return
            onCreate(name.trim(), goal.trim())
            setName('')
            setGoal('')
          }}
        >
          스프린트 만들기
        </Button>
      </div>
    </div>
  )
}
