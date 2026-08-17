import { useMemo, useState } from 'react'
import type { WorkItemKind, WorkItemPriority, WorkItemStatus } from '@waggle/contracts'
import { BoardCard } from '@/components/board-card'
import { Button } from '@/components/button'
import { DraftReview } from '@/components/draft-review'
import { Icon, icons } from '@/components/icon'
import { OfflineBadge } from '@/components/offline-badge'
import { Dot } from '@/components/primitives'
import { api } from '@/lib/api'
import { cn } from '@/lib/cn'
import { selectWorkItem } from '@/lib/selection'
import { COLUMNS, useBoard, type BoardItem } from '@/lib/use-board'
import { useDrafts } from '@/lib/use-drafts'
import { useMembers } from '@/lib/use-members'
import {
  KINDS,
  KIND_LABEL,
  PRIORITIES,
  PRIORITY_LABEL,
  PRIORITY_RANK,
  STATUS_TONE,
} from '@/lib/work-item-meta'
import type { ScreenId } from '@/lib/screens'

type Tab = 'board' | 'backlog'

/**
 * 스프린트 보드.
 *
 * Jira 를 쓰던 사람이 그대로 앉을 수 있어야 한다: 스프린트/백로그 분리, 드래그로 상태 이동,
 * 카드에서 담당자·우선순위 즉시 변경, 열 하단 인라인 추가, 빠른 필터.
 * 보드에서 흔한 조작은 **화면 이동 없이** 끝나야 한다 — 상세를 여닫게 만들면 보드를 안 쓴다.
 */
export function SprintBoard({ onNavigate }: { onNavigate: (id: ScreenId) => void }) {
  const board = useBoard()
  const review = useDrafts(board.projectId)
  const members = useMembers()

  const [tab, setTab] = useState<Tab>('board')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [dragId, setDragId] = useState<string | null>(null)
  const [dropTarget, setDropTarget] = useState<WorkItemStatus | null>(null)

  const [mine, setMine] = useState(false)
  const [priority, setPriority] = useState<WorkItemPriority | null>(null)
  const [query, setQuery] = useState('')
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

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    const base = tab === 'backlog' ? inBacklog : board.activeSprint ? inSprint : board.items
    return base
      .filter((i) => !mine || i.assigneeId === me)
      .filter((i) => !priority || i.priority === priority)
      .filter((i) => !q || i.title.toLowerCase().includes(q) || i.displayId.toLowerCase().includes(q))
  }, [board.activeSprint, board.items, inBacklog, inSprint, me, mine, priority, query, tab])

  const byStatus = useMemo(() => {
    const map = new Map<WorkItemStatus, BoardItem[]>()
    for (const col of COLUMNS) map.set(col.status, [])
    for (const item of visible) map.get(item.status)?.push(item)
    // 급한 것이 위로. 같은 등급이면 최신이 위.
    for (const list of map.values()) {
      list.sort(
        (a, b) => PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || b.number - a.number,
      )
    }
    return map
  }, [visible])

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

        {board.loading ? (
          <div className="grid grid-cols-4 gap-3">
            {COLUMNS.map((c) => (
              <div key={c.status} className="h-64 animate-pulse rounded-lg border border-line bg-panel" />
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

            {tab === 'board' && !board.activeSprint ? (
              <NoSprint
                busy={busy}
                sprints={board.sprints}
                onCreate={(name, goal) => void run(() => board.createSprint(name, goal))}
                onStart={(id) => void run(() => board.startSprint(id))}
              />
            ) : (
              <div className="grid flex-none grid-cols-4 items-start gap-3 [&>*]:min-w-[250px]">
                {COLUMNS.map((col) => {
                  const items = byStatus.get(col.status) ?? []
                  return (
                    <section
                      key={col.status}
                      onDragOver={(e) => {
                        e.preventDefault()
                        e.dataTransfer.dropEffect = 'move'
                        setDropTarget(col.status)
                      }}
                      onDragLeave={() => setDropTarget((t) => (t === col.status ? null : t))}
                      onDrop={(e) => {
                        e.preventDefault()
                        void drop(col.status)
                      }}
                      className="flex min-w-0 flex-col gap-2"
                    >
                      <div className="flex items-center gap-2 px-0.5">
                        <Dot colorVar={STATUS_TONE[col.status]} />
                        <span className="text-label font-semibold uppercase tracking-[0.04em] text-ink-secondary">
                          {col.name}
                        </span>
                        <span className="font-mono text-mono-sm text-ink-muted">{items.length}</span>
                      </div>

                      <div
                        className={cn(
                          'flex min-h-[280px] flex-col gap-2 rounded-lg border p-2 transition-colors',
                          dropTarget === col.status && dragId
                            ? 'border-accent bg-accent-surface'
                            : 'border-line bg-panel',
                        )}
                      >
                        {items.map((item) => (
                          <BoardCard
                            key={item.id}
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
                          inSprint={tab !== 'backlog' && board.activeSprint !== null}
                          onCreate={(title, kind) =>
                            void run(() =>
                              board.create(title, {
                                kind,
                                status: col.status,
                                sprintId: tab === 'backlog' ? null : board.activeSprint?.id,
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
          {KINDS.map((k) => (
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
}: {
  sprints: Array<{ id: string; name: string; state: string }>
  busy: boolean
  onCreate: (name: string, goal: string) => void
  onStart: (id: string) => void
}) {
  const [name, setName] = useState('')
  const [goal, setGoal] = useState('')
  const planned = sprints.filter((s) => s.state === 'planned')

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
