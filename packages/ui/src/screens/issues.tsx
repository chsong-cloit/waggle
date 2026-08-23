import { useEffect, useState, useCallback } from 'react'
import { api, ApiError } from '@/lib/api'
import { cn } from '@/lib/cn'
import { PriorityBadge, TypeBadge } from '@/components/primitives'

/**
 * `issues` — 이슈 목록(R-22~R-28 · R-39).
 *
 * 조건 칩 · 빌더 · 목록 · 다중 선택 · 일괄 바 · 0건.
 */
interface IssueRow {
  id: string
  key: string
  type: string
  level: string
  title: string
  statusId: string
  assigneeId: string | null
  priority: string
  size: number | null
  sprintId: string | null
  epicId: string | null
  version: number
}

interface QueryResult {
  items: IssueRow[]
  total: number
  nextCursor: string | null
}

export function Issues() {
  const [items, setItems] = useState<IssueRow[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [searchText, setSearchText] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const data = await api.post<QueryResult>('/api/issues/query', { limit: 50 })
      setItems(data.items)
      setTotal(data.total)
    } catch (e) {
      setError((e as ApiError).message)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { void load() }, [load])

  const onSearch = async () => {
    if (!searchText.trim()) { void load(); return }
    try {
      const parsed = await api.post<{ where: Record<string, unknown>; errors: Array<{ token: string; message: string }> }>('/api/issues/query/parse', { text: searchText })
      if (parsed.errors.length > 0) {
        setError(`오류: ${parsed.errors.map((e) => e.message).join(', ')}`)
        return
      }
      const data = await api.post<QueryResult>('/api/issues/query', { where: parsed.where, limit: 50 })
      setItems(data.items)
      setTotal(data.total)
      setError(null)
    } catch (e) {
      setError((e as ApiError).message)
    }
  }

  const toggleSelect = (id: string) => {
    const next = new Set(selected)
    if (next.has(id)) { next.delete(id) } else { next.add(id) }
    setSelected(next)
  }

  const onBulkUpdate = async (patch: Record<string, unknown>) => {
    if (selected.size === 0) return
    try {
      await api.post('/api/issues/bulk-update', { ids: [...selected], patch })
      setSelected(new Set())
      void load()
    } catch (e) {
      setError((e as ApiError).message)
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* 헤더 */}
      <header className="flex h-12 flex-none items-center gap-2 border-b border-border bg-panel px-4">
        <span className="font-mono text-mono-sm text-ink-secondary">{total}건</span>
        <div className="flex-1" />
        <input
          value={searchText}
          onChange={(e) => setSearchText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') void onSearch() }}
          placeholder="key:WGL-1 AND type:story"
          className="w-64 rounded border border-border bg-inset px-3 py-1 text-sm"
        />
        <button onClick={() => void onSearch()} className="rounded border border-border px-3 py-1 text-xs">검색</button>
        <button onClick={() => void load()} className="rounded border border-border px-3 py-1 text-xs">새로고침</button>
      </header>

      {error && <div className="bg-danger-surface px-4 py-2 text-body-sm text-danger">{error}</div>}

      {/* 일괄 바 */}
      {selected.size > 0 && (
        <div className="flex items-center gap-2 border-b border-border bg-inset px-4 py-2">
          <span className="text-xs text-muted-foreground">{selected.size}건 선택</span>
          <select onChange={(e) => { if (e.target.value) void onBulkUpdate({ priority: e.target.value }); e.target.value = '' }} className="rounded border border-border bg-card px-2 py-1 text-xs">
            <option value="">우선순위 변경</option>
            <option value="highest">최상</option>
            <option value="high">높음</option>
            <option value="normal">보통</option>
            <option value="low">낮음</option>
            <option value="lowest">최하</option>
          </select>
          <button onClick={() => setSelected(new Set())} className="text-xs text-muted-foreground">해제</button>
        </div>
      )}

      {/* 목록 */}
      <div className="min-h-0 flex-1 overflow-auto">
        {loading ? (
          <p className="p-4 text-sm text-muted-foreground">불러오는 중…</p>
        ) : items.length === 0 ? (
          <div className="flex h-full items-center justify-center">
            <div className="text-center">
              <p className="text-sm font-medium text-foreground">이슈가 없습니다</p>
              <p className="text-xs text-muted-foreground">새 이슈를 만들거나 검색 조건을 바꿔보세요</p>
            </div>
          </div>
        ) : (
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-panel">
              <tr className="border-b border-border text-xs text-muted-foreground">
                <th className="w-8 px-2 py-2"><input type="checkbox" onChange={(e) => { if (e.target.checked) setSelected(new Set(items.map((i) => i.id))); else setSelected(new Set()) }} /></th>
                <th className="px-2 py-2 text-left">키</th>
                <th className="px-2 py-2 text-left">타입</th>
                <th className="px-2 py-2 text-left">제목</th>
                <th className="px-2 py-2 text-left">우선순위</th>
                <th className="px-2 py-2 text-left">크기</th>
                <th className="px-2 py-2 text-left">버전</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr
                  key={item.id}
                  className={cn('border-b border-border hover:bg-inset', selected.has(item.id) && 'bg-accent/5')}
                >
                  <td className="px-2 py-2"><input type="checkbox" checked={selected.has(item.id)} onChange={() => toggleSelect(item.id)} /></td>
                  <td className="px-2 py-2 font-mono text-xs text-ink-muted">{item.key}</td>
                  <td className="px-2 py-2"><TypeBadge type={item.type} /></td>
                  <td className="px-2 py-2"><a href={`/issue/${item.key}`} className="text-foreground hover:text-accent">{item.title}</a></td>
                  <td className="px-2 py-2"><PriorityBadge priority={item.priority} /></td>
                  <td className="px-2 py-2 text-xs">{item.size ?? '-'}</td>
                  <td className="px-2 py-2 text-xs text-muted-foreground">{item.version}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  )
}
