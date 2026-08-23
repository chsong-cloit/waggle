import { useEffect, useState, useCallback, type FormEvent } from 'react'
import { api, ApiError } from '@/lib/api'
import { cn } from '@/lib/cn'
import { getMe } from '@/lib/auth'

/**
 * `knowledge` — 팀 문서(R-54 ~ R-62).
 *
 * 목록(팀/개인/검토 탭) · 작성 · 승격 · 변경 대조 · 반려 · 스냅샷 이력.
 * AI가 읽는 것은 승인 시점의 스냅샷이다. 문서가 바뀌어도 승인 전까지 근거는 바뀌지 않는다.
 */

interface DocRow {
  id: string
  title: string
  state: 'personal' | 'review' | 'team'
  epicId: string | null
  body: string
  updatedAt: string
}

interface DocSnapshot {
  id: string
  approvedAt: string
  approverName: string
  body: string
}

interface EpicRow {
  id: string
  key: string
  title: string
}

type Tab = 'team' | 'review' | 'personal'

const STATE_LABEL: Record<string, string> = {
  personal: '개인',
  review: '검토 중',
  team: '팀',
}

export function Knowledge(): React.JSX.Element {
  const [tab, setTab] = useState<Tab>('team')
  const [docs, setDocs] = useState<DocRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [editing, setEditing] = useState(false)
  const [epics, setEpics] = useState<EpicRow[]>([])

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const all = await api.get<DocRow[]>('/api/docs')
      setDocs(all)
    } catch (e) {
      setError((e as ApiError).message)
    } finally {
      setLoading(false)
    }
  }, [])

  const loadEpics = useCallback(async () => {
    try {
      const data = await api.get<EpicRow[]>('/api/epics')
      setEpics(data)
    } catch { /* 저하 */ }
  }, [])

  useEffect(() => { void load(); void loadEpics() }, [load, loadEpics])

  const filtered = docs.filter((d) => {
    if (tab === 'team') return d.state === 'team'
    if (tab === 'review') return d.state === 'review'
    return d.state === 'personal'
  })

  const selected = docs.find((d) => d.id === selectedId) ?? null

  return (
    <div className="flex min-h-0 flex-1">
      {/* 목록 사이드바 */}
      <aside className="flex w-64 flex-none flex-col border-r border-border bg-panel">
        <div className="flex items-center gap-1 px-2 py-2">
          {(['team', 'review', 'personal'] as Tab[]).map((t) => (
            <button
              key={t}
              onClick={() => setTab(t)}
              className={cn(
                'rounded-md px-2.5 py-1 text-sm transition-colors',
                tab === t ? 'bg-inset text-foreground font-medium' : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {STATE_LABEL[t]}
            </button>
          ))}
        </div>
        <div className="flex items-center justify-between px-3 py-1">
          <span className="text-xs text-muted-foreground">{filtered.length}건</span>
          <button
            onClick={() => { setSelectedId(null); setEditing(true) }}
            className="text-xs text-accent hover:text-accent-hover"
          >
            새 문서
          </button>
        </div>
        <div className="flex-1 overflow-auto px-2">
          {loading && <p className="py-4 text-center text-xs text-muted-foreground">불러오는 중…</p>}
          {error && <p className="py-4 px-2 text-xs text-danger">{error}</p>}
          {filtered.map((d) => (
            <button
              key={d.id}
              onClick={() => { setSelectedId(d.id); setEditing(false) }}
              className={cn(
                'w-full rounded-md px-2 py-2 text-left transition-colors',
                selectedId === d.id ? 'bg-inset' : 'hover:bg-inset/50',
              )}
            >
              <div className="flex items-center gap-2">
                <StateBadge state={d.state} />
                <span className="truncate text-sm text-foreground">{d.title}</span>
              </div>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {new Date(d.updatedAt).toLocaleDateString('ko-KR')}
              </p>
            </button>
          ))}
          {!loading && filtered.length === 0 && (
            <p className="py-4 text-center text-xs text-muted-foreground">문서가 없습니다.</p>
          )}
        </div>
      </aside>

      {/* 본문 */}
      <div className="flex min-w-0 flex-1 flex-col">
        {editing ? (
          <DocEditor
            doc={selected}
            epics={epics}
            onSaved={() => { setEditing(false); void load() }}
            onCancel={() => setEditing(false)}
          />
        ) : selected ? (
          <DocViewer doc={selected} onEdit={() => setEditing(true)} onChanged={load} />
        ) : (
          <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
            문서를 선택하거나 새 문서를 만드세요.
          </div>
        )}
      </div>
    </div>
  )
}

function StateBadge({ state }: { state: string }) {
  const cls: Record<string, string> = {
    team: 'border-doc-team/30 bg-doc-team-surface text-doc-team',
    review: 'border-accent/30 bg-accent-surface text-accent',
    personal: 'border-border bg-inset text-muted-foreground',
  }
  return (
    <span className={cn('rounded border px-1.5 py-0.5 text-xs font-medium', cls[state] ?? cls.personal)}>
      {STATE_LABEL[state] ?? state}
    </span>
  )
}

function DocEditor({ doc, epics, onSaved, onCancel }: {
  doc: DocRow | null
  epics: EpicRow[]
  onSaved: () => void
  onCancel: () => void
}) {
  const [title, setTitle] = useState(doc?.title ?? '')
  const [body, setBody] = useState(doc?.body ?? '')
  const [epicId, setEpicId] = useState(doc?.epicId ?? '')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const onSave = async (e: FormEvent) => {
    e.preventDefault()
    if (!title.trim()) return
    setSaving(true)
    setError(null)
    try {
      if (doc) {
        await api.patch(`/api/docs/${doc.id}`, { title, body, epicId: epicId || null })
      } else {
        await api.post('/api/docs', { title, body, projectId: getMe()?.projectId, epicId: epicId || null })
      }
      onSaved()
    } catch (e) {
      setError((e as ApiError).message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <form onSubmit={onSave} className="flex min-h-0 flex-1 flex-col p-4">
      <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-3">
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="문서 제목"
          className="rounded-md border border-border bg-card px-3 py-2 text-lg font-medium text-foreground placeholder:text-muted-foreground focus:border-accent focus:outline-none"
        />
        <select
          value={epicId}
          onChange={(e) => setEpicId(e.target.value)}
          className="rounded-md border border-border bg-card px-3 py-2 text-sm text-foreground focus:border-accent focus:outline-none"
        >
          <option value="">소속 에픽 없음</option>
          {epics.map((ep) => (
            <option key={ep.id} value={ep.id}>{ep.key} — {ep.title}</option>
          ))}
        </select>
        <textarea
          value={body}
          onChange={(e) => setBody(e.target.value)}
          placeholder="마크다운으로 작성하세요."
          className="min-h-0 flex-1 resize-none rounded-md border border-border bg-card px-3 py-2 font-mono text-sm text-foreground placeholder:text-muted-foreground focus:border-accent focus:outline-none"
        />
        {error && <p className="text-sm text-danger">{error}</p>}
        <div className="flex gap-2">
          <button type="submit" disabled={saving} className="rounded-md bg-accent px-4 py-2 text-sm font-medium text-accent-foreground disabled:opacity-50">
            {saving ? '저장 중…' : '저장'}
          </button>
          <button type="button" onClick={onCancel} className="rounded-md border border-border px-4 py-2 text-sm text-muted-foreground hover:text-foreground">
            취소
          </button>
        </div>
      </div>
    </form>
  )
}

function DocViewer({ doc, onEdit, onChanged }: {
  doc: DocRow
  onEdit: () => void
  onChanged: () => void
}) {
  const [snapshots, setSnapshots] = useState<DocSnapshot[]>([])
  const [showSnapshots, setShowSnapshots] = useState(false)
  const [promoting, setPromoting] = useState(false)
  const [rejectReason, setRejectReason] = useState('')
  const [showReject, setShowReject] = useState(false)

  const loadSnapshots = useCallback(async () => {
    try {
      const data = await api.get<DocSnapshot[]>(`/api/docs/${doc.id}/snapshots`)
      setSnapshots(data)
    } catch { /* 저하 */ }
  }, [doc.id])

  useEffect(() => {
    if (showSnapshots) void loadSnapshots()
  }, [showSnapshots, loadSnapshots])

  const onPromote = async () => {
    setPromoting(true)
    try {
      await api.post(`/api/docs/${doc.id}/promote`)
      void onChanged()
    } catch { /* 저하 */ } finally { setPromoting(false) }
  }

  const onApprove = async () => {
    try {
      await api.post(`/api/docs/${doc.id}/approve`)
      void onChanged()
    } catch { /* 저하 */ }
  }

  const onReject = async () => {
    if (!rejectReason.trim()) return
    try {
      await api.post(`/api/docs/${doc.id}/reject`, { reason: rejectReason })
      setShowReject(false)
      setRejectReason('')
      void onChanged()
    } catch { /* 저하 */ }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-auto">
      <div className="mx-auto w-full max-w-3xl space-y-4 p-6">
        <div className="flex items-center gap-2">
          <StateBadge state={doc.state} />
          <h1 className="flex-1 text-xl font-semibold text-foreground">{doc.title}</h1>
          <button onClick={onEdit} className="rounded-md border border-border px-3 py-1.5 text-sm text-muted-foreground hover:text-foreground">편집</button>
        </div>

        {/* 승인된 문서만 안내 */}
        <p className="rounded-lg border border-border bg-inset px-3 py-2 text-xs text-muted-foreground">
          승인된 문서만 전원의 세션에 흐릅니다.
        </p>

        {/* 본문 */}
        <div className="rounded-lg border border-border bg-card p-4">
          <pre className="whitespace-pre-wrap text-sm text-foreground">{doc.body}</pre>
        </div>

        {/* 상태별 액션 */}
        {doc.state === 'personal' && (
          <button
            onClick={onPromote}
            disabled={promoting}
            className="rounded-md bg-accent px-4 py-2 text-sm font-medium text-accent-foreground disabled:opacity-50"
          >
            {promoting ? '요청 중…' : '팀에 올리기'}
          </button>
        )}

        {doc.state === 'review' && (
          <div className="flex gap-2">
            <button onClick={onApprove} className="rounded-md bg-success px-4 py-2 text-sm font-medium text-white">승인</button>
            <button onClick={() => setShowReject(true)} className="rounded-md border border-danger px-4 py-2 text-sm text-danger">반려</button>
          </div>
        )}

        {showReject && (
          <div className="rounded-lg border border-border bg-card p-3">
            <p className="mb-2 text-sm font-medium text-foreground">반려 사유 (필수)</p>
            <textarea
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              className="mb-2 w-full rounded-md border border-border bg-inset px-3 py-2 text-sm focus:border-accent focus:outline-none"
              rows={2}
            />
            <div className="flex gap-2">
              <button onClick={onReject} disabled={!rejectReason.trim()} className="rounded-md bg-danger px-3 py-1.5 text-sm text-white disabled:opacity-50">반려 확정</button>
              <button onClick={() => setShowReject(false)} className="rounded-md border border-border px-3 py-1.5 text-sm text-muted-foreground">취소</button>
            </div>
          </div>
        )}

        {/* 스냅샷 이력 */}
        <div>
          <button
            onClick={() => setShowSnapshots((v) => !v)}
            className="text-sm text-accent hover:text-accent-hover"
          >
            {showSnapshots ? '▼' : '▶'} 스냅샷 이력
          </button>
          {showSnapshots && (
            <div className="mt-2 space-y-2">
              {snapshots.length === 0 ? (
                <p className="text-sm text-muted-foreground">스냅샷이 없습니다.</p>
              ) : (
                snapshots.map((s) => (
                  <div key={s.id} className="rounded-lg border border-border bg-card px-3 py-2">
                    <div className="flex items-center gap-2 text-xs text-muted-foreground">
                      <span>{new Date(s.approvedAt).toLocaleString('ko-KR')}</span>
                      <span>·</span>
                      <span>{s.approverName}</span>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
