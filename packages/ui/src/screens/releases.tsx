import { useEffect, useState, useCallback } from 'react'
import { api, ApiError } from '@/lib/api'
import { cn } from '@/lib/cn'
import { SectionHeading } from '@/components/primitives'
import { getMe } from '@/lib/auth'

/**
 * `releases` — 내보내기(R-71 · R-72 · R-130 · R-133).
 *
 * 이번에 끝난 이슈로 목록 구성 · 설명 초안(완료 이슈 근거) · 사람이 고쳐 확정 · 지난 내보내기 이력.
 */

interface ReleaseRow {
  id: string
  name: string
  state: 'planned' | 'in_progress' | 'released'
  releasedAt: string | null
  description: string
  issueCount: number
}

interface IssueRow {
  id: string
  key: string
  title: string
  statusCategory: string
  alreadyInRelease: string | null
}

export function Releases(): React.JSX.Element {
  const me = getMe()
  const pid = me?.projectId ?? ''
  const [releases, setReleases] = useState<ReleaseRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [showCreate, setShowCreate] = useState(false)
  const [newName, setNewName] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const data = await api.get<ReleaseRow[]>(`/api/projects/${pid}/releases`)
      setReleases(data)
      if (data.length > 0 && !selectedId) setSelectedId(data[0].id)
    } catch (e) {
      setError((e as ApiError).message)
    } finally {
      setLoading(false)
    }
  }, [pid, selectedId])

  useEffect(() => { void load() }, [load])

  const onCreate = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!newName.trim()) return
    try {
      const r = await api.post<{ id: string }>(`/api/projects/${pid}/releases`, { name: newName })
      setNewName('')
      setShowCreate(false)
      setSelectedId(r.id)
      void load()
    } catch (e) {
      setError((e as ApiError).message)
    }
  }

  const selected = releases.find((r) => r.id === selectedId) ?? null

  return (
    <div className="flex min-h-0 flex-1">
      {/* 목록 */}
      <aside className="flex w-56 flex-none flex-col border-r border-border bg-panel">
        <div className="flex items-center justify-between px-3 py-2">
          <span className="text-sm font-medium text-foreground">릴리스</span>
          <button onClick={() => setShowCreate(true)} className="text-xs text-accent hover:text-accent-hover">새 릴리스</button>
        </div>
        {showCreate && (
          <form onSubmit={onCreate} className="px-2 py-2">
            <input
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="버전명"
              className="mb-2 w-full rounded-md border border-border bg-card px-2 py-1.5 text-sm focus:border-accent focus:outline-none"
            />
            <div className="flex gap-1">
              <button type="submit" className="rounded bg-accent px-2 py-1 text-xs text-accent-foreground">추가</button>
              <button type="button" onClick={() => setShowCreate(false)} className="rounded border border-border px-2 py-1 text-xs text-muted-foreground">취소</button>
            </div>
          </form>
        )}
        <div className="flex-1 overflow-auto px-2">
          {loading && <p className="py-4 text-center text-xs text-muted-foreground">불러오는 중…</p>}
          {error && <p className="py-4 px-2 text-xs text-danger">{error}</p>}
          {releases.map((r) => (
            <button
              key={r.id}
              onClick={() => setSelectedId(r.id)}
              className={cn(
                'w-full rounded-md px-2 py-2 text-left transition-colors',
                selectedId === r.id ? 'bg-inset' : 'hover:bg-inset/50',
              )}
            >
              <span className="block truncate text-sm text-foreground">{r.name}</span>
              <div className="flex items-center gap-2">
                <ReleaseStateBadge state={r.state} />
                <span className="text-xs text-muted-foreground">{r.issueCount}건</span>
              </div>
            </button>
          ))}
          {!loading && releases.length === 0 && (
            <p className="py-4 text-center text-xs text-muted-foreground">릴리스가 없습니다.</p>
          )}
        </div>
      </aside>

      {/* 상세 */}
      <div className="flex min-w-0 flex-1 flex-col overflow-auto">
        {selected ? (
          <ReleaseDetail release={selected} pid={pid} onChanged={load} />
        ) : (
          <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
            릴리스를 선택하거나 새 릴리스를 만드세요.
          </div>
        )}
      </div>
    </div>
  )
}

function ReleaseStateBadge({ state }: { state: string }) {
  const cls: Record<string, string> = {
    planned: 'border-border bg-inset text-muted-foreground',
    in_progress: 'border-running/30 bg-running-surface text-running',
    released: 'border-success/30 bg-success-surface text-success',
  }
  const label: Record<string, string> = { planned: '계획', in_progress: '진행', released: '릴리스됨' }
  return <span className={cn('rounded border px-1.5 py-0.5 text-xs', cls[state] ?? cls.planned)}>{label[state] ?? state}</span>
}

function ReleaseDetail({ release, pid, onChanged }: {
  release: ReleaseRow
  pid: string
  onChanged: () => void
}) {
  const [issues, setIssues] = useState<IssueRow[]>([])
  const [description, setDescription] = useState(release.description)
  const [drafting, setDrafting] = useState(false)
  const [saving, setSaving] = useState(false)

  const loadIssues = useCallback(async () => {
    try {
      const data = await api.get<IssueRow[]>(`/api/projects/${pid}/releases/${release.id}/candidates`)
      setIssues(data)
    } catch { /* 저하 */ }
  }, [pid, release.id])

  useEffect(() => { void loadIssues() }, [loadIssues])
  useEffect(() => { setDescription(release.description) }, [release.description])

  const onDraft = async () => {
    setDrafting(true)
    try {
      const r = await api.post<{ text: string }>(`/api/projects/${pid}/releases/${release.id}/notes-draft`)
      setDescription(r.text)
    } catch { /* 저하 */ } finally { setDrafting(false) }
  }

  const onSaveNotes = async () => {
    setSaving(true)
    try {
      await api.patch(`/api/projects/${pid}/releases/${release.id}`, { description })
    } catch { /* 저하 */ } finally { setSaving(false) }
  }

  const onRelease = async () => {
    try {
      await api.post(`/api/projects/${pid}/releases/${release.id}/release`)
      void onChanged()
    } catch { /* 저하 */ }
  }

  return (
    <div className="overflow-auto p-6">
      <div className="mx-auto max-w-2xl space-y-4">
        <div className="flex items-center gap-2">
          <h1 className="flex-1 text-xl font-semibold text-foreground">{release.name}</h1>
          <ReleaseStateBadge state={release.state} />
        </div>

        {/* 완료 이슈 후보 */}
        <div>
          <SectionHeading>완료 이슈 ({issues.length}건)</SectionHeading>
          <p className="text-xs text-muted-foreground">완료 이슈가 후보로 제시됩니다. 다른 릴리스에 이미 담긴 것은 중복 표시됩니다.</p>
          <div className="mt-2 space-y-1">
            {issues.length === 0 ? (
              <p className="text-sm text-muted-foreground">담을 수 있는 이슈가 없습니다.</p>
            ) : (
              issues.map((issue) => (
                <div key={issue.id} className="flex items-center gap-2 rounded-md border border-border bg-card px-3 py-1.5">
                  <span className="font-mono text-xs text-muted-foreground">{issue.key}</span>
                  <span className="flex-1 text-sm text-foreground">{issue.title}</span>
                  {issue.alreadyInRelease && (
                    <span className="rounded border border-warning/30 bg-warning-surface px-1.5 py-0.5 text-xs text-warning">
                      {issue.alreadyInRelease}에 있음
                    </span>
                  )}
                </div>
              ))
            )}
          </div>
        </div>

        {/* 설명 초안 */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <SectionHeading>설명</SectionHeading>
            <button
              onClick={onDraft}
              disabled={drafting}
              className="rounded-md border border-border px-3 py-1.5 text-sm text-muted-foreground hover:text-foreground disabled:opacity-50"
            >
              {drafting ? '초안 생성 중…' : '설명 초안'}
            </button>
          </div>
          <textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="릴리스 노트를 작성하거나 초안을 생성하세요."
            rows={5}
            className="w-full rounded-md border border-border bg-card px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:border-accent focus:outline-none"
          />
          <div className="flex gap-2">
            <button onClick={onSaveNotes} disabled={saving} className="rounded-md bg-accent px-3 py-1.5 text-sm font-medium text-accent-foreground disabled:opacity-50">
              {saving ? '저장 중…' : '저장'}
            </button>
            {release.state !== 'released' && (
              <button onClick={onRelease} className="rounded-md border border-success px-3 py-1.5 text-sm text-success">
                릴리스 확정
              </button>
            )}
          </div>
        </div>

        {/* 릴리스 정보 */}
        {release.releasedAt && (
          <p className="text-xs text-muted-foreground">릴리스 일시: {new Date(release.releasedAt).toLocaleString('ko-KR')}</p>
        )}
      </div>
    </div>
  )
}
