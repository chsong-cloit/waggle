import { useEffect, useState, useCallback, type FormEvent } from 'react'
import { api, ApiError } from '@/lib/api'
import { cn } from '@/lib/cn'

/**
 * `epics` — 에픽(R-12 ~ R-21 · R-87 · R-110).
 *
 * 시간축 + 기간 미정 트레이 + 상세 패널.
 * 겹치는 에픽은 아래 행으로 자동 배치.
 * 진척은 숫자와 함께 (색 채움 단독 금지).
 * 하위 0건은 «하위 이슈 없음» — 0%로 안 그려진다.
 */

interface EpicBar {
  id: string
  key: string
  title: string
  goal: string
  scope: string
  startsOn: string | null
  endsOn: string | null
  progress: { done: number; total: number; size: number; category: string } | null
  delay: boolean
  deps: string[]
  releaseMarkers: Array<{ id: string; name: string; date: string }>
}

interface DraftResult {
  runId: string
  drafts: Array<{ field: string; text: string | null; reason?: string; grounds: Array<{ id: string; kind: string; refId: string; quote: string }> }>
}

interface SplitResult {
  runId: string
  candidates: Array<{ title: string; dod: Array<{ id: string; text: string; checked: boolean }>; size: number | null; type: string; grounds: Array<{ id: string; kind: string; refId: string; quote: string }>; duplicateOf?: string }>
}

type ViewMode = 'quarter' | 'half' | 'year'

export function Epics() {
  const [epics, setEpics] = useState<EpicBar[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [viewMode, setViewMode] = useState<ViewMode>('quarter')
  const [showCreate, setShowCreate] = useState(false)
  const [newTitle, setNewTitle] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const data = await api.get<EpicBar[]>('/api/epics')
      setEpics(data)
    } catch (e) {
      setError((e as ApiError).message)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { void load() }, [load])

  const onCreate = async (e: FormEvent) => {
    e.preventDefault()
    if (!newTitle.trim()) return
    try {
      await api.post('/api/epics', { title: newTitle })
      setNewTitle('')
      setShowCreate(false)
      void load()
    } catch (e) {
      setError((e as ApiError).message)
    }
  }

  const dated = epics.filter((e) => e.startsOn && e.endsOn)
  const undated = epics.filter((e) => !e.startsOn || !e.endsOn)
  const selected = epics.find((e) => e.id === selectedId) ?? null

  // 빈 상태 — 큰 CTA
  if (!loading && epics.length === 0 && !error) {
    return (
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-4">
        <div className="text-center">
          <h1 className="mb-2 text-xl font-semibold text-foreground">첫 에픽을 세우세요.</h1>
          <p className="text-sm text-muted-foreground">에픽은 AI가 볼 맥락의 단위입니다. 에픽이 없으면 AI를 켤 수 없습니다.</p>
        </div>
        <button onClick={() => setShowCreate(true)} className="rounded-lg bg-accent px-6 py-3 text-sm font-medium text-accent-foreground">
          첫 에픽 세우기
        </button>
        {showCreate && <CreateDialog title={newTitle} setTitle={setNewTitle} onSubmit={onCreate} onCancel={() => setShowCreate(false)} />}
      </div>
    )
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* 헤더 */}
      <header className="flex h-12 flex-none items-center gap-3 border-b border-border bg-panel px-4">
        <span className="font-mono text-mono-sm text-ink-secondary">{epics.length}건</span>
        <div className="flex-1" />
        <div className="flex gap-1">
          {(['quarter', 'half', 'year'] as const).map((m) => (
            <button
              key={m}
              onClick={() => setViewMode(m)}
              className={cn('rounded px-2 py-1 text-xs', viewMode === m ? 'bg-accent text-accent-foreground' : 'text-muted-foreground hover:bg-inset')}
            >
              {m === 'quarter' ? '분기' : m === 'half' ? '반기' : '연'}
            </button>
          ))}
        </div>
        <button onClick={() => setShowCreate(true)} className="rounded-lg bg-accent px-3 py-1.5 text-xs text-accent-foreground">
          새 에픽
        </button>
      </header>

      {error && <div className="bg-danger-surface px-4 py-2 text-body-sm text-danger">{error} <button onClick={() => void load()} className="underline">다시 시도</button></div>}

      {/* 기간 미정 트레이 */}
      {undated.length > 0 && (
        <div className="border-b border-border bg-inset px-4 py-2">
          <span className="mb-1 block text-xs text-muted-foreground">기간 미정 ({undated.length})</span>
          <div className="flex flex-wrap gap-2">
            {undated.map((e) => (
              <button
                key={e.id}
                onClick={() => setSelectedId(e.id)}
                className={cn('rounded border px-2 py-1 text-xs', selectedId === e.id ? 'border-accent bg-accent/10' : 'border-border bg-card hover:bg-inset')}
              >
                {e.title}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* 시간축 */}
      <div className="min-h-0 flex-1 overflow-auto p-4">
        {loading ? (
          <p className="text-sm text-muted-foreground">불러오는 중…</p>
        ) : (
          <Timeline epics={dated} viewMode={viewMode} selectedId={selectedId} onSelect={setSelectedId} />
        )}
      </div>

      {/* 상세 패널 */}
      {selected && <DetailPanel epic={selected} onUpdated={load} />}

      {showCreate && <CreateDialog title={newTitle} setTitle={setNewTitle} onSubmit={onCreate} onCancel={() => setShowCreate(false)} />}
    </div>
  )
}

/** 시간축 — 겹침 자동 배치 */
function Timeline({ epics, viewMode, selectedId, onSelect }: {
  epics: EpicBar[]
  viewMode: ViewMode
  selectedId: string | null
  onSelect: (id: string) => void
}) {
  const now = new Date()
  const months = viewMode === 'quarter' ? 3 : viewMode === 'half' ? 6 : 12
  const startMonth = new Date(now.getFullYear(), now.getMonth() - Math.floor(months / 3), 1)
  const endMonth = new Date(startMonth.getFullYear(), startMonth.getMonth() + months, 0)
  const totalDays = (endMonth.getTime() - startMonth.getTime()) / 86_400_000

  // 행 배치 — 겹치면 아래로
  const rows: EpicBar[][] = []
  for (const epic of epics) {
    let placed = false
    for (const row of rows) {
      const last = row[row.length - 1]
      if (last.endsOn && epic.startsOn && new Date(last.endsOn) < new Date(epic.startsOn)) {
        row.push(epic)
        placed = true
        break
      }
    }
    if (!placed) rows.push([epic])
  }

  const monthLabels: Array<{ label: string; left: number }> = []
  for (let i = 0; i < months; i++) {
    const d = new Date(startMonth.getFullYear(), startMonth.getMonth() + i, 1)
    const left = ((d.getTime() - startMonth.getTime()) / 86_400_000) / totalDays * 100
    monthLabels.push({ label: `${d.getMonth() + 1}월`, left })
  }

  const todayLeft = ((now.getTime() - startMonth.getTime()) / 86_400_000) / totalDays * 100

  return (
    <div className="relative min-w-[600px]">
      {/* 월 라벨 */}
      <div className="relative h-6 border-b border-border">
        {monthLabels.map((m, i) => (
          <div key={i} className="absolute top-0 pl-1.5 text-label font-medium text-ink-secondary" style={{ left: `${m.left}%` }}>
            {m.label}
          </div>
        ))}
      </div>

      {/* 월 경계 세로선 — 막대가 어느 달에 걸쳐 있는지 눈으로 읽히게 한다 */}
      {monthLabels.map((m, i) => (
        <div key={`grid-${i}`} className="absolute top-0 bottom-0 w-px bg-line" style={{ left: `${m.left}%` }} aria-hidden="true" />
      ))}

      {/* 오늘 세로선 — 선만으로는 무엇인지 모른다. 라벨을 붙인다 */}
      {todayLeft >= 0 && todayLeft <= 100 && (
        <div className="absolute top-0 bottom-0 w-px bg-accent" style={{ left: `${todayLeft}%` }}>
          <span className="absolute -top-0.5 left-1 whitespace-nowrap rounded-sm bg-accent px-1 text-label font-semibold text-accent-fg">
            오늘
          </span>
        </div>
      )}

      {/* 에픽 막대 */}
      <div className="relative space-y-1 pt-1">
        {rows.map((row, rowIdx) => (
          <div key={rowIdx} className="relative h-10">
            {row.map((epic) => {
              const start = epic.startsOn ? new Date(epic.startsOn) : null
              const end = epic.endsOn ? new Date(epic.endsOn) : null
              if (!start || !end) return null
              const left = Math.max(0, ((start.getTime() - startMonth.getTime()) / 86_400_000) / totalDays * 100)
              const width = Math.min(100 - left, ((end.getTime() - start.getTime()) / 86_400_000) / totalDays * 100)
              const progressPct = epic.progress ? (epic.progress.done / epic.progress.total) * 100 : 0

              return (
                <button
                  key={epic.id}
                  onClick={() => onSelect(epic.id)}
                  className={cn(
                    'absolute top-0 flex h-9 items-center rounded border px-2 text-xs transition-colors',
                    selectedId === epic.id ? 'border-accent ring-1 ring-accent' : 'border-border hover:border-accent/50',
                    epic.delay ? 'bg-danger-surface' : 'bg-card',
                  )}
                  style={{ left: `${left}%`, width: `${Math.max(2, width)}%` }}
                  title={epic.title}
                >
                  <span className="truncate">{epic.title}</span>
                  {epic.progress && (
                    <span className="ml-auto flex-none pl-2 text-muted-foreground">
                      {epic.progress.done}/{epic.progress.total}
                      {epic.progress.total > 0 && ` (${Math.round(progressPct)}%)`}
                    </span>
                  )}
                  {!epic.progress && (
                    <span className="ml-auto flex-none pl-2 text-muted-foreground">하위 이슈 없음</span>
                  )}
                  {epic.delay && <span className="flex-none pl-1 font-medium text-danger">지연</span>}
                </button>
              )
            })}
          </div>
        ))}
      </div>
    </div>
  )
}

/** 상세 패널 */
function DetailPanel({ epic, onUpdated }: { epic: EpicBar; onUpdated: () => void }) {
  const [goal, setGoal] = useState(epic.goal)
  const [scope, setScope] = useState(epic.scope)
  const [version, setVersion] = useState(0)
  const [drafts, setDrafts] = useState<DraftResult | null>(null)
  const [splitResult, setSplitResult] = useState<SplitResult | null>(null)
  const [eligibility, setEligibility] = useState<{ ok: boolean; reason?: string } | null>(null)
  const [aiLoading, setAiLoading] = useState(false)
  const [aiError, setAiError] = useState<string | null>(null)
  const [selectedCandidates, setSelectedCandidates] = useState<Set<number>>(new Set())
  const [undoToken, setUndoToken] = useState<string | null>(null)
  const [saveMsg, setSaveMsg] = useState<string | null>(null)

  useEffect(() => {
    setGoal(epic.goal)
    setScope(epic.scope)
    // eligibility 조회
    api.get<{ ok: boolean; reason?: string }>(`/api/epics/${epic.id}/draft/eligibility`)
      .then(setEligibility)
      .catch(() => setEligibility(null))
  }, [epic.id])

  const onPatch = async (patch: Record<string, unknown>) => {
    try {
      const res = await api.patch<{ version: number }>(`/api/epics/${epic.id}`, { ...patch, version })
      setVersion(res.version)
      onUpdated()
    } catch (e) {
      setAiError((e as ApiError).message)
    }
  }

  const onAiDraft = async () => {
    setAiLoading(true)
    setAiError(null)
    try {
      const res = await api.post<DraftResult>(`/api/epics/${epic.id}/draft`, { fields: ['goal', 'scope', 'dod'] })
      setDrafts(res)
    } catch (e) {
      setAiError((e as ApiError).message)
    } finally {
      setAiLoading(false)
    }
  }

  const onSplit = async () => {
    setAiLoading(true)
    setAiError(null)
    try {
      const res = await api.post<SplitResult>(`/api/epics/${epic.id}/split`)
      setSplitResult(res)
      // 중복 후보는 자동 해제
      const initial = new Set<number>()
      res.candidates.forEach((c, i) => { if (!c.duplicateOf) initial.add(i) })
      setSelectedCandidates(initial)
    } catch (e) {
      setAiError((e as ApiError).message)
    } finally {
      setAiLoading(false)
    }
  }

  const onBulkCreate = async () => {
    if (!splitResult) return
    const items = splitResult.candidates.filter((_, i) => selectedCandidates.has(i))
    if (items.length === 0) return
    try {
      const res = await api.post<{ items: Array<{ id: string; key: string; title: string }>; undoToken: string }>(
        '/api/issues/bulk',
        { epicId: epic.id, items, runId: splitResult.runId },
      )
      setUndoToken(res.undoToken)
      setSaveMsg(`${res.items.length}건을 만들었습니다.`)
      setSplitResult(null)
      onUpdated()
      setTimeout(() => setUndoToken(null), 10_000)
    } catch (e) {
      setAiError((e as ApiError).message)
    }
  }

  const onUndo = async () => {
    if (!undoToken) return
    try {
      await api.post('/api/issues/bulk/undo', { undoToken })
      setUndoToken(null)
      setSaveMsg('되돌렸습니다.')
      onUpdated()
    } catch (e) {
      setAiError((e as ApiError).message)
    }
  }

  const aiDisabled = eligibility ? !eligibility.ok : undefined
  const aiDisabledReason = eligibility?.reason === 'no_team_docs' ? '이 팀에 아직 공유된 문서가 없습니다.' : null

  return (
    <div className="flex-none border-t border-border bg-panel p-4" style={{ maxHeight: '40vh', overflowY: 'auto' }}>
      <div className="mb-3 flex items-center gap-2">
        <h2 className="text-sm font-semibold text-foreground">{epic.title}</h2>
        <span className="font-mono text-xs text-muted-foreground">{epic.key}</span>
      </div>

      <div className="grid grid-cols-2 gap-4">
        {/* 좌: 목표·범 */}
        <div className="space-y-2">
          <div>
            <label className="text-xs text-muted-foreground">목표</label>
            <textarea value={goal} onChange={(e) => setGoal(e.target.value)} onBlur={() => goal !== epic.goal && onPatch({ goal })} rows={2} className="w-full rounded border border-border bg-inset px-2 py-1 text-sm" />
          </div>
          <div>
            <label className="text-xs text-muted-foreground">범위</label>
            <textarea value={scope} onChange={(e) => setScope(e.target.value)} onBlur={() => scope !== epic.scope && onPatch({ scope })} rows={2} className="w-full rounded border border-border bg-inset px-2 py-1 text-sm" />
          </div>
        </div>

        {/* 우: 진척·AI 버튼 */}
        <div className="space-y-2">
          {epic.progress ? (
            <div className="text-xs text-muted-foreground">
              하위 이슈 {epic.progress.total} (완료 {epic.progress.done}) · 크기 {epic.progress.size}%
              {epic.delay && <span className="font-medium text-danger"> · 지연</span>}
            </div>
          ) : (
            <div className="text-xs text-muted-foreground">하위 이슈 없음</div>
          )}

          <div className="flex gap-2">
            <button onClick={onAiDraft} disabled={aiLoading || aiDisabled} className="rounded bg-accent px-3 py-1.5 text-xs text-accent-foreground disabled:opacity-50" title={aiDisabledReason ?? ''}>
              AI로 채우기
            </button>
            <button onClick={onSplit} disabled={aiLoading || aiDisabled} className="rounded border border-border px-3 py-1.5 text-xs disabled:opacity-50" title={aiDisabledReason ?? ''}>
              이슈로 쪼개기
            </button>
          </div>
          {aiDisabledReason && <p className="text-xs text-muted-foreground">{aiDisabledReason}</p>}
          {aiError && <p className="rounded-md bg-danger-surface px-2 py-1 text-label text-danger">{aiError}</p>}
        </div>
      </div>

      {/* 초안 패널 */}
      {drafts && (
        <div className="mt-3 space-y-2 rounded border border-border bg-card p-3">
          <h3 className="text-xs font-medium text-foreground">AI 초안 — 사람 확정 전</h3>
          {drafts.drafts.map((d) => (
            <div key={d.field}>
              <div className="flex items-center gap-2">
                <span className="text-xs text-muted-foreground">{d.field}</span>
                {d.text === null && <span className="text-xs text-muted-foreground">근거 없음</span>}
                {d.grounds.length > 0 && d.grounds.map((g) => (
                  <span key={g.id} className="rounded bg-inset px-1 py-0.5 text-xs text-muted-foreground" title={g.quote}>
                    근거: {g.quote}
                  </span>
                ))}
              </div>
              {d.text !== null && <p className="mt-1 text-sm text-foreground">{d.text}</p>}
            </div>
          ))}
        </div>
      )}

      {/* 쪼개기 후보 */}
      {splitResult && (
        <div className="mt-3 space-y-2 rounded border border-border bg-card p-3">
          <h3 className="text-xs font-medium text-foreground">후보 {splitResult.candidates.length}건 — 아직 만들어지지 않았습니다.</h3>
          {splitResult.candidates.map((c, i) => (
            <div key={i} className="flex items-center gap-2">
              <input type="checkbox" checked={selectedCandidates.has(i)} onChange={(e) => {
                const next = new Set(selectedCandidates)
                if (e.target.checked) { next.add(i) } else { next.delete(i) }
                setSelectedCandidates(next)
              }} disabled={!!c.duplicateOf} />
              <input value={c.title} onChange={(e) => {
                const next = [...splitResult.candidates]
                next[i] = { ...c, title: e.target.value }
                setSplitResult({ ...splitResult, candidates: next })
              }} className="flex-1 rounded border border-border bg-inset px-2 py-1 text-sm" />
              {c.duplicateOf && <span className="text-xs text-muted-foreground">이미 있음</span>}
              <select value={c.type} onChange={(e) => {
                const next = [...splitResult.candidates]
                next[i] = { ...c, type: e.target.value }
                setSplitResult({ ...splitResult, candidates: next })
              }} className="rounded border border-border bg-inset px-1 py-1 text-xs">
                <option value="story">스토리</option>
                <option value="task">태스크</option>
                <option value="bug">버그</option>
              </select>
            </div>
          ))}
          <button onClick={onBulkCreate} disabled={selectedCandidates.size === 0} className="rounded bg-accent px-3 py-1.5 text-xs text-accent-foreground disabled:opacity-50">
            선택한 {selectedCandidates.size}건 만들기
          </button>
        </div>
      )}

      {/* 되돌리기 토스트 */}
      {undoToken && (
        <div className="mt-2 flex items-center gap-2 rounded bg-inset px-3 py-2 text-sm">
          <span>{saveMsg}</span>
          <button onClick={onUndo} className="text-accent underline">되돌리기</button>
        </div>
      )}
      {!undoToken && saveMsg && <div className="mt-2 text-sm text-muted-foreground">{saveMsg}</div>}
    </div>
  )
}

function CreateDialog({ title, setTitle, onSubmit, onCancel }: {
  title: string
  setTitle: (v: string) => void
  onSubmit: (e: FormEvent) => void
  onCancel: () => void
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50" onClick={onCancel}>
      <form onSubmit={onSubmit} onClick={(e) => e.stopPropagation()} className="w-80 space-y-3 rounded-lg bg-panel p-4">
        <h2 className="text-sm font-semibold text-foreground">새 에픽</h2>
        <input
          autoFocus
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="제목"
          className="w-full rounded border border-border bg-inset px-3 py-2 text-sm"
        />
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onCancel} className="rounded px-3 py-1.5 text-sm text-muted-foreground">취소</button>
          <button type="submit" disabled={!title.trim()} className="rounded bg-accent px-3 py-1.5 text-sm text-accent-foreground disabled:opacity-50">만들기</button>
        </div>
      </form>
    </div>
  )
}
