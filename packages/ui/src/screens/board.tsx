import { useEffect, useState, useCallback } from 'react'
import { api, ApiError } from '@/lib/api'
import { cn } from '@/lib/cn'
import { PriorityBadge } from '@/components/primitives'

/**
 * `board` — 스프린트 보드(R-37~R-42).
 * 스윔레인 · WIP · 퀵필터 · 이동 · 차단 · 예외.
 */

interface Sprint {
  id: string
  name: string
  state: string
  startsOn: string
  endsOn: string
}

interface BoardColumn {
  id: string
  name: string
  category: string
  wip: number
}

interface BoardCard {
  id: string
  key: string
  title: string
  statusId: string
  assigneeId: string | null
  size: number | null
  priority: string
}

interface BoardData {
  columns: BoardColumn[]
  swimlanes: Array<{ lane: string; cards: BoardCard[] }>
}

export function Board() {
  const [sprints, setSprints] = useState<Sprint[]>([])
  const [sprintId, setSprintId] = useState<string>('')
  const [board, setBoard] = useState<BoardData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const loadSprints = useCallback(async () => {
    try {
      const data = await api.get<Sprint[]>('/api/sprints')
      setSprints(data)
      const active = data.find((s) => s.state === 'active')
      if (active) setSprintId(active.id)
      else if (data.length > 0) setSprintId(data[0].id)
    } catch (e) {
      setError((e as ApiError).message)
    }
  }, [])

  const loadBoard = useCallback(async () => {
    if (!sprintId) return
    setLoading(true)
    try {
      const data = await api.get<BoardData>(`/api/board?sprintId=${sprintId}`)
      setBoard(data)
    } catch (e) {
      setError((e as ApiError).message)
    } finally {
      setLoading(false)
    }
  }, [sprintId])

  useEffect(() => { void loadSprints() }, [loadSprints])
  useEffect(() => { void loadBoard() }, [loadBoard])

  const onMove = async (cardId: string, toStatusId: string) => {
    try {
      await api.post(`/api/issues/${cardId}/transition`, { to: toStatusId, version: 0 })
      void loadBoard()
    } catch (e) {
      setError((e as ApiError).message)
    }
  }

  if (sprints.length === 0 && !loading) {
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center">
        <div className="text-center">
          <p className="text-sm font-medium text-foreground">스프린트가 없습니다</p>
          <p className="text-xs text-muted-foreground">먼저 스프린트를 생성하세요</p>
        </div>
      </div>
    )
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* 헤더 */}
      <header className="flex h-12 flex-none items-center gap-2 border-b border-border bg-panel px-4">
        {/* 제목은 상단 브레드크럼이 이미 말한다 — 여기선 «어느 스프린트냐»만 고른다 */}
        <select
          value={sprintId}
          onChange={(e) => setSprintId(e.target.value)}
          className="rounded border border-border bg-inset px-2 py-1 text-sm"
        >
          {sprints.map((s) => (
            <option key={s.id} value={s.id}>{s.name} ({s.state})</option>
          ))}
        </select>
        <div className="flex-1" />
      </header>

      {error && <div className="bg-danger-surface px-4 py-2 text-body-sm text-danger">{error} <button onClick={() => void loadBoard()} className="underline">다시 시도</button></div>}

      {/* 보드 */}
      <div className="min-h-0 flex-1 overflow-auto">
        {loading || !board ? (
          <p className="p-4 text-sm text-muted-foreground">불러오는 중…</p>
        ) : (
          <div className="min-w-fit">
            {/* 열 헤더 */}
            <div className="flex gap-2 border-b border-border bg-panel p-2">
              <div className="w-32 flex-none" />
              {board.columns.map((col) => {
                // 헤더 숫자는 그 열에 실제로 놓인 카드 수다.
                // 예전에는 `wip`(WIP 상한)을 그렸다 — 상한을 안 건 프로젝트에서 전 열이 0으로 보였다.
                const count = board.swimlanes.reduce(
                  (n, lane) => n + lane.cards.filter((c) => c.statusId === col.id).length,
                  0,
                )
                const overWip = col.wip > 0 && count > col.wip
                return (
                  <div key={col.id} className="w-56 flex-none">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-medium text-foreground">{col.name}</span>
                      <span className="rounded-full bg-inset px-1.5 font-mono text-mono-sm text-ink-secondary">{count}</span>
                      {col.wip > 0 && (
                        <span
                          className={cn(
                            'rounded-sm px-1 text-label',
                            overWip ? 'bg-warning-surface text-warning' : 'text-ink-muted',
                          )}
                          title={overWip ? `WIP 상한 ${col.wip}건을 넘었습니다` : `WIP 상한 ${col.wip}건`}
                        >
                          {overWip ? `상한 ${col.wip} 초과` : `상한 ${col.wip}`}
                        </span>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>

            {/* 스윔레인 */}
            {board.swimlanes.map((lane) => (
              <div key={lane.lane} className="flex gap-2 border-b border-border p-2">
                <div className="w-32 flex-none truncate py-1 text-xs text-muted-foreground">{lane.lane}</div>
                {board.columns.map((col) => (
                  <div key={col.id} className="w-56 flex-none space-y-1">
                    {lane.cards.filter((c) => c.statusId === col.id).map((card) => (
                      <div
                        key={card.id}
                        className="cursor-pointer rounded border border-border bg-card p-2 text-sm hover:border-accent/50"
                        onClick={() => void onMove(card.id, board.columns[board.columns.findIndex((c) => c.id === col.id) + 1]?.id ?? col.id)}
                        title="다음 상태로 이동"
                      >
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono text-mono-sm text-ink-muted">{card.key}</span>
                          <span className="ml-auto font-mono text-mono-sm text-ink-secondary">{card.size ?? '-'}</span>
                        </div>
                        <p className="mt-1 truncate text-foreground">{card.title}</p>
                        <div className="mt-1.5 flex items-center gap-2">
                          <PriorityBadge priority={card.priority} />
                        </div>
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
