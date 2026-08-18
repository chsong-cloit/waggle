import { useCallback, useMemo, useState } from 'react'
import type {
  QueryCondition,
  QueryField,
  QueryOperator,
  SavedFilter,
  WorkflowState,
  WorkItem,
  WorkItemPriority,
  WorkItemStatus,
} from '@waggle/contracts'
import { Icon, icons } from '@/components/icon'
import { OfflineBadge } from '@/components/offline-badge'
import { api } from '@/lib/api'
import { cn } from '@/lib/cn'
import { selectWorkItem } from '@/lib/selection'
import { useBoard, type BoardItem } from '@/lib/use-board'
import { useMembers } from '@/lib/use-members'
import { useSavedFilters } from '@/lib/use-saved-filters'
import { statusLabel, statusTone, useWorkflow } from '@/lib/use-workflow'
import {
  KIND_LABEL,
  PRIORITIES,
  PRIORITY_CLASS,
  PRIORITY_GLYPH,
  PRIORITY_LABEL,
  PRIORITY_RANK,

  initialOf,
} from '@/lib/work-item-meta'
import { color } from '@/lib/tokens'
import type { ScreenId } from '@/lib/screens'

/** 페이지당 행 수. */
const PAGE_SIZE = 25

/** JQL 필드 라벨. */
const QUERY_FIELD_LABEL: Record<QueryField, string> = {
  status: '상태',
  priority: '우선순위',
  assignee: '담당자',
  kind: '종류',
  label: '라벨',
  sprint: '스프린트',
  points: '포인트',
  createdAt: '생성일',
  updatedAt: '갱신일',
  parentId: '부모',
  epicId: '에픽',
}

const QUERY_FIELDS: QueryField[] = [
  'status', 'priority', 'assignee', 'kind', 'label', 'sprint', 'points', 'epicId',
]

/** JQL 연산자 라벨. */
const QUERY_OPERATOR_LABEL: Record<QueryOperator, string> = {
  eq: '같음',
  neq: '다름',
  in: '포함',
  not_in: '미포함',
  contains: '포함함',
  gt: '초과',
  lt: '미만',
  gte: '이상',
  lte: '이하',
  is_null: '비어있음',
  is_not_null: '값 있음',
}

const QUERY_OPERATORS: QueryOperator[] = [
  'eq', 'neq', 'in', 'not_in', 'contains', 'gt', 'lt', 'gte', 'lte', 'is_null', 'is_not_null',
]

/** 값 입력이 필요한 연산자. */
const VALUE_REQUIRED: ReadonlySet<QueryOperator> = new Set([
  'eq', 'neq', 'in', 'not_in', 'contains', 'gt', 'lt', 'gte', 'lte',
])

/**
 * 이슈 트래킹 화면 — Jira Issues.
 *
 * 전체 워크 아이템을 테이블로 보여준다. 상단 필터 바(상태·우선순위·담당자·라벨·텍스트 검색)
 * 와 저장 필터(FR-29) 적용, 하단 테이블, 페이지네이션. 보드 훅(useBoard)과 저장 필터
 * 훅(useSavedFilters)을 재사용 — 별도의 API 호출 로직을 두지 않는다.
 */
export function Issues({ onNavigate }: { onNavigate: (id: ScreenId) => void }) {
  const board = useBoard()
  const members = useMembers()
  const savedFilters = useSavedFilters()
  // 상태 목록·색은 프로젝트 워크플로에서 온다(FR-30).
  const workflow = useWorkflow()
  const states = workflow.states

  // 필터 상태
  const [statusFilter, setStatusFilter] = useState<WorkItemStatus | ''>('')
  const [priorityFilter, setPriorityFilter] = useState<WorkItemPriority | ''>('')
  const [assigneeFilter, setAssigneeFilter] = useState<string>('')
  const [labelFilter, setLabelFilter] = useState<string>('')
  const [query, setQuery] = useState('')
  const [activeSavedFilter, setActiveSavedFilter] = useState<string | null>(null)

  // JQL 조건 빌더 상태
  const [showBuilder, setShowBuilder] = useState(false)
  const [builderConditions, setBuilderConditions] = useState<QueryCondition[]>([])
  const [builderName, setBuilderName] = useState('')
  const [builderShared, setBuilderShared] = useState(false)
  const [builderSaving, setBuilderSaving] = useState(false)

  // 페이지네이션
  const [page, setPage] = useState(0)

  // 저장 필터 쿼리 결과 (서버에서 받은 경우)
  const [queriedItems, setQueriedItems] = useState<BoardItem[] | null>(null)
  const [queryLoading, setQueryLoading] = useState(false)

  const openItem = useCallback(
    (id: string) => {
      selectWorkItem(id)
      onNavigate('detail')
    },
    [onNavigate],
  )

  // 프로젝트의 모든 라벨 (필터 드롭다운용)
  const allLabels = useMemo(() => {
    const set = new Set<string>()
    for (const item of board.items) for (const l of item.labels) set.add(l)
    return Array.from(set).sort()
  }, [board.items])

  // 기본 데이터 소스: 저장 필터 쿼리 결과가 있으면 그것을, 없으면 useBoard items
  const sourceItems = queriedItems ?? board.items

  // 필터 적용
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return sourceItems
      .filter((i) => !statusFilter || i.status === statusFilter)
      .filter((i) => !priorityFilter || i.priority === priorityFilter)
      .filter((i) => !assigneeFilter || i.assigneeId === assigneeFilter)
      .filter((i) => !labelFilter || i.labels.includes(labelFilter))
      .filter((i) => !q || i.title.toLowerCase().includes(q) || i.displayId.toLowerCase().includes(q))
      .sort((a, b) => PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || b.number - a.number)
  }, [sourceItems, statusFilter, priorityFilter, assigneeFilter, labelFilter, query])

  // 페이지네이션
  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE))
  const currentPage = Math.min(page, totalPages - 1)
  const pageItems = useMemo(
    () => filtered.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE),
    [filtered, currentPage],
  )

  // 필터 변경 시 첫 페이지로
  const resetPage = () => setPage(0)

  // 저장 필터 적용 — POST /api/projects/:id/query 로 서버 쿼리 실행
  const applySavedFilter = async (filter: SavedFilter | null) => {
    if (!filter) {
      setActiveSavedFilter(null)
      setQueriedItems(null)
      resetPage()
      return
    }
    setActiveSavedFilter(filter.id)
    setQueryLoading(true)
    try {
      const results = await api.post<WorkItem[]>(`/api/projects/${board.projectId}/query`, {
        projectId: board.projectId,
        conditions: filter.conditions,
        orderBy: 'priority',
        orderDir: 'asc',
      })
      // BoardItem 에 필요한 필드 보정 — 쿼리 결과는 WorkItem 이므로 displayId 등이 있을 수도 없을 수도 있음
      setQueriedItems(
        results.map((r) => ({
          ...r,
          displayId: (r as BoardItem).displayId ?? `WGL-${r.number}`,
          blockedByIds: (r as BoardItem).blockedByIds ?? [],
          blocksIds: (r as BoardItem).blocksIds ?? [],
        })),
      )
    } catch {
      // 실패하면 클라이언트 필터로 폴백
      setQueriedItems(null)
    } finally {
      setQueryLoading(false)
      resetPage()
    }
  }

  // 저장 필터 해제
  const clearSavedFilter = () => {
    setActiveSavedFilter(null)
    setQueriedItems(null)
    resetPage()
  }

  // 저장 필터 삭제 — 지금 적용 중이던 필터면 먼저 해제한다(사라진 필터가 계속 적용된 척하지 않게).
  const removeFilter = async (filterId: string) => {
    if (activeSavedFilter === filterId) clearSavedFilter()
    await savedFilters.remove(filterId)
  }

  // 내 필터만 공유·삭제 컨트롤을 보인다 — 남의 공유 필터에 실패할 버튼을 노출하지 않는다.
  // (보드의 "내 작업만" 필터와 같은 출처를 읽는다.)
  const myUserId = localStorage.getItem('waggle.me')

  /** JQL 조건 추가 — 기본값은 status eq backlog. */
  const addCondition = () => {
    setBuilderConditions((cs) => [
      ...cs,
      { field: 'status' as QueryField, operator: 'eq' as QueryOperator, value: '' },
    ])
  }

  /** JQL 조건 수정. */
  const updateCondition = (idx: number, field: 'field' | 'operator' | 'value', val: string) => {
    setBuilderConditions((cs) =>
      cs.map((c, i) => {
        if (i !== idx) return c
        if (field === 'field') return { ...c, field: val as QueryField, value: undefined }
        if (field === 'operator') return { ...c, operator: val as QueryOperator, value: undefined }
        return { ...c, value: val }
      }),
    )
  }

  /** JQL 조건 삭제. */
  const removeCondition = (idx: number) => {
    setBuilderConditions((cs) => cs.filter((_, i) => i !== idx))
  }

  /** 빌더 조건으로 서버 쿼리 실행. */
  const runBuilderQuery = async () => {
    if (builderConditions.length === 0 || !board.projectId) return
    setQueryLoading(true)
    try {
      const results = await api.post<WorkItem[]>(`/api/projects/${board.projectId}/query`, {
        projectId: board.projectId,
        conditions: builderConditions,
        orderBy: 'priority',
        orderDir: 'asc',
      })
      setQueriedItems(
        results.map((r) => ({
          ...r,
          displayId: (r as BoardItem).displayId ?? `WGL-${r.number}`,
          blockedByIds: (r as BoardItem).blockedByIds ?? [],
          blocksIds: (r as BoardItem).blocksIds ?? [],
        })),
      )
      setActiveSavedFilter(null)
      setShowBuilder(false)
    } catch {
      setQueriedItems(null)
    } finally {
      setQueryLoading(false)
      resetPage()
    }
  }

  /** 빌더 조건을 저장 필터로 저장. */
  const saveAsFilter = async () => {
    if (!builderName.trim() || builderConditions.length === 0) return
    setBuilderSaving(true)
    try {
      await savedFilters.create({
        name: builderName.trim(),
        shared: builderShared,
        conditions: builderConditions,
      })
      setBuilderName('')
      setBuilderShared(false)
      setBuilderConditions([])
      setShowBuilder(false)
    } finally {
      setBuilderSaving(false)
    }
  }

  const activeFilter = activeSavedFilter
    ? savedFilters.filters.find((f) => f.id === activeSavedFilter) ?? null
    : null

  return (
    <main aria-label="이슈 트래킹" className="flex min-h-0 flex-1 flex-col bg-canvas">
      <header className="flex flex-none flex-col gap-3 px-6 pt-4 pb-3">
        <div className="flex items-center gap-3">
          <h1 className="m-0 text-[1.375rem] font-bold leading-tight tracking-[-0.015em]">이슈</h1>
          {board.offline && <OfflineBadge onRetry={() => void board.reload()} />}
          <span className="font-mono text-mono-sm text-ink-muted">{filtered.length} 항목</span>
        </div>

        {/* 필터 바 */}
        <div className="flex flex-wrap items-center gap-2 border-b border-line pb-2">
          {/* 텍스트 검색 */}
          <div className="relative">
            <Icon
              paths={icons.search}
              size={14}
              strokeWidth={2}
              className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-ink-muted"
            />
            <input
              aria-label="이슈 검색"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value)
                resetPage()
              }}
              placeholder="제목 · WGL-12"
              className="w-48 rounded-md border border-line bg-panel py-1 pl-7 pr-2.5 text-label text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none"
            />
          </div>

          {/* 상태 필터 */}
          <select
            aria-label="상태 필터"
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value as WorkItemStatus | '')
              resetPage()
            }}
            className="cursor-pointer rounded-md border border-line bg-panel px-2 py-1 text-label text-ink-secondary focus:border-accent focus:outline-none"
          >
            <option value="">모든 상태</option>
            {workflow.states.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>

          {/* 우선순위 필터 */}
          <select
            aria-label="우선순위 필터"
            value={priorityFilter}
            onChange={(e) => {
              setPriorityFilter(e.target.value as WorkItemPriority | '')
              resetPage()
            }}
            className="cursor-pointer rounded-md border border-line bg-panel px-2 py-1 text-label text-ink-secondary focus:border-accent focus:outline-none"
          >
            <option value="">모든 우선순위</option>
            {PRIORITIES.map((p) => (
              <option key={p} value={p}>
                {PRIORITY_LABEL[p]}
              </option>
            ))}
          </select>

          {/* 담당자 필터 */}
          <select
            aria-label="담당자 필터"
            value={assigneeFilter}
            onChange={(e) => {
              setAssigneeFilter(e.target.value)
              resetPage()
            }}
            className="cursor-pointer rounded-md border border-line bg-panel px-2 py-1 text-label text-ink-secondary focus:border-accent focus:outline-none"
          >
            <option value="">모든 담당자</option>
            {members.map((m) => (
              <option key={m.userId} value={m.userId}>
                {m.name}
              </option>
            ))}
          </select>

          {/* 라벨 필터 */}
          <select
            aria-label="라벨 필터"
            value={labelFilter}
            onChange={(e) => {
              setLabelFilter(e.target.value)
              resetPage()
            }}
            className="cursor-pointer rounded-md border border-line bg-panel px-2 py-1 text-label text-ink-secondary focus:border-accent focus:outline-none"
          >
            <option value="">모든 라벨</option>
            {allLabels.map((l) => (
              <option key={l} value={l}>
                {l}
              </option>
            ))}
          </select>

          {/* 필터 초기화 */}
          {(statusFilter || priorityFilter || assigneeFilter || labelFilter || query) && (
            <button
              type="button"
              onClick={() => {
                setStatusFilter('')
                setPriorityFilter('')
                setAssigneeFilter('')
                setLabelFilter('')
                setQuery('')
                resetPage()
              }}
              className="cursor-pointer text-label text-ink-muted hover:text-ink"
            >
              ✕ 필터 초기화
            </button>
          )}
        </div>

        {/* 저장 필터 바 */}
        {savedFilters.filters.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-label text-ink-muted">저장 필터:</span>
            {savedFilters.filters.map((f) => {
              const mine = f.createdBy === myUserId
              return (
                <span key={f.id} className="inline-flex items-center gap-0.5">
                  <button
                    type="button"
                    onClick={() => void applySavedFilter(activeSavedFilter === f.id ? null : f)}
                    className={cn(
                      'cursor-pointer rounded-md border px-2 py-0.5 text-label transition-colors',
                      activeSavedFilter === f.id
                        ? 'border-accent bg-accent-surface text-accent-strong'
                        : 'border-line bg-panel text-ink-secondary hover:text-ink',
                    )}
                  >
                    {f.name}
                    {f.shared && !mine && (
                      <span className="ml-1 text-mono-sm text-ink-muted">공유</span>
                    )}
                  </button>
                  {mine && (
                    <button
                      type="button"
                      title={f.shared ? '팀 공유 해제' : '팀과 공유'}
                      onClick={() => void savedFilters.setShared(f.id, !f.shared)}
                      className={cn(
                        'cursor-pointer rounded px-1 text-mono-sm transition-colors',
                        f.shared ? 'text-accent hover:text-ink-muted' : 'text-ink-muted hover:text-accent',
                      )}
                    >
                      {f.shared ? '공유중' : '비공유'}
                    </button>
                  )}
                  {mine && (
                    <button
                      type="button"
                      aria-label={`저장 필터 «${f.name}» 삭제`}
                      title="저장 필터 삭제"
                      onClick={() => void removeFilter(f.id)}
                      className="cursor-pointer rounded px-1 text-label text-ink-muted transition-colors hover:text-danger"
                    >
                      ✕
                    </button>
                  )}
                </span>
              )
            })}
            {activeSavedFilter && (
              <button
                type="button"
                onClick={clearSavedFilter}
                className="cursor-pointer text-label text-ink-muted hover:text-ink"
              >
                ✕ 저장 필터 해제
              </button>
            )}
          </div>
        )}

        {/* JQL 조건 빌더 토글 버튼 */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowBuilder((v) => !v)}
            className="cursor-pointer text-label text-ink-secondary hover:text-ink"
          >
            {showBuilder ? '▼ 조건 빌더 닫기' : '▶ 조건 빌더 열기'}
          </button>
        </div>

        {/* JQL 조건 빌더 패널 */}
        {showBuilder && (
          <div className="flex flex-col gap-3 rounded-lg border border-line bg-panel px-4 py-3">
            <p className="m-0 text-label font-semibold text-ink">조건 빌더 — 필드·연산자·값을 조합해 검색하고 저장합니다.</p>

            {/* 조건 목록 */}
            {builderConditions.map((cond, idx) => (
              <div key={idx} className="flex items-center gap-2">
                <select
                  value={cond.field}
                  onChange={(e) => updateCondition(idx, 'field', e.target.value)}
                  className="rounded-md border border-line bg-card px-2 py-1 text-label text-ink"
                >
                  {QUERY_FIELDS.map((f) => (
                    <option key={f} value={f}>{QUERY_FIELD_LABEL[f]}</option>
                  ))}
                </select>
                <select
                  value={cond.operator}
                  onChange={(e) => updateCondition(idx, 'operator', e.target.value)}
                  className="rounded-md border border-line bg-card px-2 py-1 text-label text-ink"
                >
                  {QUERY_OPERATORS.map((op) => (
                    <option key={op} value={op}>{QUERY_OPERATOR_LABEL[op]}</option>
                  ))}
                </select>
                {VALUE_REQUIRED.has(cond.operator) && (
                  <input
                    value={cond.value === undefined ? '' : String(cond.value)}
                    onChange={(e) => updateCondition(idx, 'value', e.target.value)}
                    placeholder="값"
                    className="w-40 rounded-md border border-line bg-card px-2 py-1 text-label text-ink"
                  />
                )}
                <button
                  type="button"
                  onClick={() => removeCondition(idx)}
                  className="cursor-pointer text-ink-muted hover:text-warning"
                >
                  <Icon paths={['M6 6l12 12', 'M18 6L6 18']} size={14} />
                </button>
              </div>
            ))}

            {/* 조건 추가 버튼 */}
            <button
              type="button"
              onClick={addCondition}
              className="cursor-pointer text-label text-ink-secondary hover:text-ink"
            >
              + 조건 추가
            </button>

            {/* 실행 + 저장 */}
            {builderConditions.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 border-t border-line pt-2">
                <button
                  type="button"
                  onClick={() => void runBuilderQuery()}
                  disabled={queryLoading}
                  className="cursor-pointer rounded-md border border-accent bg-accent-surface px-3 py-1 text-label font-semibold text-accent-strong disabled:opacity-40"
                >
                  {queryLoading ? '실행 중…' : '검색 실행'}
                </button>
                <div className="flex items-center gap-1.5">
                  <input
                    value={builderName}
                    onChange={(e) => setBuilderName(e.target.value)}
                    placeholder="필터 이름"
                    className="w-32 rounded-md border border-line bg-card px-2 py-1 text-label text-ink"
                  />
                  <label className="flex items-center gap-1 text-label text-ink-secondary">
                    <input
                      type="checkbox"
                      checked={builderShared}
                      onChange={(e) => setBuilderShared(e.target.checked)}
                    />
                    공유
                  </label>
                  <button
                    type="button"
                    onClick={() => void saveAsFilter()}
                    disabled={builderSaving || !builderName.trim()}
                    className="cursor-pointer rounded-md border border-line bg-card px-3 py-1 text-label text-ink disabled:opacity-40"
                  >
                    {builderSaving ? '저장 중…' : '저장'}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </header>

      {/* 테이블 */}
      <div className="flex min-h-0 flex-1 flex-col overflow-auto px-6 pb-6">
        {board.loading || queryLoading ? (
          <div className="flex min-h-0 flex-1 items-center justify-center">
            <p className="m-0 text-body-sm text-ink-secondary">불러오는 중…</p>
          </div>
        ) : !board.projectId ? (
          <div className="flex min-h-0 flex-1 items-center justify-center">
            <p className="m-0 rounded-lg border border-line bg-panel px-4 py-8 text-center text-body-sm text-ink-secondary">
              프로젝트가 없습니다. 문서 허브에서 먼저 프로젝트를 만드세요.
            </p>
          </div>
        ) : pageItems.length === 0 ? (
          <div className="flex min-h-0 flex-1 items-center justify-center">
            <p className="m-0 text-body-sm text-ink-muted">
              {activeFilter
                ? `"${activeFilter.name}" 필터 결과가 없습니다.`
                : '조건에 맞는 이슈가 없습니다.'}
            </p>
          </div>
        ) : (
          <div className="overflow-auto rounded-lg border border-line">
            <table className="w-full border-collapse text-body-sm">
              <thead className="sticky top-0 bg-panel">
                <tr className="border-b border-line">
                  <Th className="w-20">ID</Th>
                  <Th>제목</Th>
                  <Th className="w-20">종류</Th>
                  <Th className="w-20">상태</Th>
                  <Th className="w-20">우선순위</Th>
                  <Th className="w-28">담당자</Th>
                  <Th className="w-16 text-right">포인트</Th>
                  <Th className="w-28">스프린트</Th>
                </tr>
              </thead>
              <tbody>
                {pageItems.map((item) => (
                  <IssueRow
                    key={item.id}
                    item={item}
                    states={states}
                    sprintName={
                      item.sprintId
                        ? board.sprints.find((s) => s.id === item.sprintId)?.name ?? null
                        : null
                    }
                    onOpen={() => openItem(item.id)}
                  />
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* 페이지네이션 */}
        {filtered.length > PAGE_SIZE && (
          <div className="flex flex-none items-center justify-center gap-2 pt-3">
            <button
              type="button"
              onClick={() => setPage(Math.max(0, currentPage - 1))}
              disabled={currentPage === 0}
              className="cursor-pointer rounded-md border border-line bg-panel px-3 py-1 text-label text-ink-secondary disabled:opacity-40 disabled:cursor-default hover:text-ink"
            >
              이전
            </button>
            <span className="text-label text-ink-muted">
              {currentPage + 1} / {totalPages}
            </span>
            <button
              type="button"
              onClick={() => setPage(Math.min(totalPages - 1, currentPage + 1))}
              disabled={currentPage >= totalPages - 1}
              className="cursor-pointer rounded-md border border-line bg-panel px-3 py-1 text-label text-ink-secondary disabled:opacity-40 disabled:cursor-default hover:text-ink"
            >
              다음
            </button>
          </div>
        )}
      </div>
    </main>
  )
}

/** 테이블 헤더 셀. */
function Th({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <th
      className={cn(
        'px-3 py-2 text-left text-label font-semibold uppercase tracking-[0.04em] text-ink-muted',
        className,
      )}
    >
      {children}
    </th>
  )
}

/** 이슈 테이블 행. */
function IssueRow({
  item,
  sprintName,
  states,
  onOpen,
}: {
  item: BoardItem
  sprintName: string | null
  /** 상태 이름·색은 프로젝트 워크플로에서 온다 — 행이 스스로 알 수 없다. */
  states: readonly WorkflowState[]
  onOpen: () => void
}) {
  return (
    <tr
      onClick={onOpen}
      className="cursor-pointer border-b border-line bg-card transition-colors last:border-b-0 hover:bg-panel"
    >
      {/* ID */}
      <td className="px-3 py-2 font-mono text-mono-sm text-ink-muted">{item.displayId}</td>
      {/* 제목 */}
      <td className="px-3 py-2 text-ink">
        {item.blockedByIds.length > 0 && (
          <span className="mr-1 inline-flex items-center rounded-[3px] bg-danger-surface px-1 py-px text-[0.625rem] font-semibold text-danger">
            막힘
          </span>
        )}
        {item.title}
      </td>
      {/* 종류 */}
      <td className="px-3 py-2">
        <span className="text-label text-ink-secondary">{KIND_LABEL[item.kind]}</span>
      </td>
      {/* 상태 */}
      <td className="px-3 py-2">
        <span className="flex items-center gap-1.5">
          <span
            className="inline-block size-2 rounded-full"
            style={{ background: color(statusTone(states, item.status)) }}
            aria-hidden="true"
          />
          <span className="text-label text-ink-secondary">{statusLabel(states, item.status)}</span>
        </span>
      </td>
      {/* 우선순위 */}
      <td className="px-3 py-2">
        <span
          className={cn('inline-flex items-center gap-1 text-label font-medium', PRIORITY_CLASS[item.priority])}
        >
          <span aria-hidden="true" className="font-bold">
            {PRIORITY_GLYPH[item.priority]}
          </span>
          {PRIORITY_LABEL[item.priority]}
        </span>
      </td>
      {/* 담당자 */}
      <td className="px-3 py-2">
        <span className="flex items-center gap-1.5">
          <span
            className={cn(
              'flex size-5 flex-none items-center justify-center rounded-full text-[0.625rem] font-semibold',
              item.assignee
                ? 'bg-accent-surface text-accent-strong'
                : 'border border-dashed border-line-strong text-ink-muted',
            )}
            aria-hidden="true"
          >
            {initialOf(item.assignee)}
          </span>
          <span className="truncate text-label text-ink-secondary">
            {item.assignee ?? '미배정'}
          </span>
        </span>
      </td>
      {/* 포인트 */}
      <td className="px-3 py-2 text-right font-mono text-mono-sm text-ink-secondary">
        {item.points ?? '—'}
      </td>
      {/* 스프린트 */}
      <td className="px-3 py-2">
        <span className="text-label text-ink-muted">{sprintName ?? '백로그'}</span>
      </td>
    </tr>
  )
}
