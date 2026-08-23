import { useEffect, useState, type FormEvent } from 'react'
import { api, ApiError } from '@/lib/api'
import { getMe } from '@/lib/auth'
import type { StatusCategory } from '@waggle/contracts'
import { WorkflowEditor } from './workflow-editor'

/**
 * `project-settings` — 프로젝트 설정(R-7 · R-83).
 * 일반·상태·워크플로 3탭.
 */

interface StatusRow {
  id?: string
  name: string
  category: StatusCategory
  order: number
}

interface ProjectInfo {
  id: string
  key: string
  name: string
  description: string
  version: number
}

interface ImpactResponse {
  columnsBefore: number
  columnsAfter: number
  strandedIssues: Array<{ id: string; key: string; statusId: string }>
  isolatedStatuses: string[]
}

type Tab = 'general' | 'statuses' | 'workflow'

export function ProjectSettings() {
  const me = getMe()
  const [tab, setTab] = useState<Tab>('general')

  if (!me) return null
  const projectId = me.projectId

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-auto">
      <div className="mx-auto w-full max-w-3xl space-y-4 p-6">
        {/* 3탭만 렌더 — 나머지는 준비 중 표시도 없음 */}
        <div className="flex gap-1 border-b border-border">
          <TabButton active={tab === 'general'} onClick={() => setTab('general')}>일반</TabButton>
          <TabButton active={tab === 'statuses'} onClick={() => setTab('statuses')}>상태</TabButton>
          <TabButton active={tab === 'workflow'} onClick={() => setTab('workflow')}>워크플로</TabButton>
        </div>

        {tab === 'general' && <GeneralTab projectId={projectId} />}
        {tab === 'statuses' && <StatusesTab projectId={projectId} />}
        {tab === 'workflow' && <WorkflowEditor projectId={projectId} />}
      </div>
    </div>
  )
}

function TabButton({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      className={`border-b-2 px-3 py-2 text-sm transition-colors ${
        active ? 'border-accent text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground'
      }`}
    >
      {children}
    </button>
  )
}

function GeneralTab({ projectId }: { projectId: string }) {
  const [project, setProject] = useState<ProjectInfo | null>(null)
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    api.get<ProjectInfo>(`/api/projects/${projectId}`).then((p) => {
      setProject(p)
      setName(p.name)
      setDescription(p.description)
    }).catch(() => setError('불러오지 못했습니다.'))
  }, [projectId])

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault()
    if (!project) return
    setSaving(true)
    setError(null)
    try {
      const updated = await api.patch<ProjectInfo>(`/api/projects/${projectId}`, {
        name, description, version: project.version,
      })
      setProject(updated)
      setName(updated.name)
      setDescription(updated.description)
    } catch (e) {
      setError((e as ApiError).message)
    } finally {
      setSaving(false)
    }
  }

  if (!project) return <p className="text-sm text-muted-foreground">불러오는 중…</p>

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <div>
        <label className="mb-1 block text-xs text-muted-foreground">이름</label>
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="w-full rounded-lg border border-border bg-inset px-3 py-2 text-sm focus:border-accent focus:outline-none"
        />
      </div>
      <div>
        <label className="mb-1 block text-xs text-muted-foreground">설명</label>
        <textarea
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          rows={4}
          className="w-full rounded-lg border border-border bg-inset px-3 py-2 text-sm focus:border-accent focus:outline-none"
        />
      </div>
      <div>
        <label className="mb-1 block text-xs text-muted-foreground">키</label>
        <input value={project.key} disabled className="w-full rounded-lg border border-border bg-inset px-3 py-2 text-sm text-muted-foreground" />
      </div>
      {error && <p className="rounded-md bg-danger-surface px-3 py-2 text-body-sm text-danger">{error}</p>}
      <button type="submit" disabled={saving || !name} className="rounded-lg bg-accent px-4 py-2 text-sm text-accent-foreground disabled:opacity-50">
        {saving ? '저장 중…' : '저장'}
      </button>
    </form>
  )
}

function StatusesTab({ projectId }: { projectId: string }) {
  const [statuses, setStatuses] = useState<StatusRow[]>([])
  const [version] = useState(0)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [impact, setImpact] = useState<ImpactResponse | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    api.get<StatusRow[]>(`/api/projects/${projectId}/statuses`).then((s) => {
      setStatuses(s)
      setLoading(false)
    })
  }, [projectId])

  const addStatus = () => {
    setStatuses([...statuses, { name: '새 상태', category: 'todo', order: statuses.length }])
  }

  const removeStatus = (idx: number) => {
    setStatuses(statuses.filter((_, i) => i !== idx).map((s, i) => ({ ...s, order: i })))
  }

  const updateStatus = (idx: number, patch: Partial<StatusRow>) => {
    setStatuses(statuses.map((s, i) => (i === idx ? { ...s, ...patch } : s)))
  }

  const showImpact = async () => {
    try {
      const res = await api.post<ImpactResponse>(`/api/projects/${projectId}/statuses/impact`, { statuses })
      setImpact(res)
    } catch (e) {
      setError((e as ApiError).message)
    }
  }

  const save = async () => {
    setSaving(true)
    setError(null)
    setImpact(null)
    try {
      const res = await api.put<StatusRow[]>(`/api/projects/${projectId}/statuses`, { statuses, version })
      setStatuses(res)
    } catch (e) {
      setError((e as ApiError).message)
    } finally {
      setSaving(false)
    }
  }

  if (loading) return <p className="text-sm text-muted-foreground">불러오는 중…</p>

  return (
    <div className="space-y-4">
      {statuses.map((s, idx) => (
        <div key={idx} className="flex items-center gap-2">
          <input
            value={s.name}
            onChange={(e) => updateStatus(idx, { name: e.target.value })}
            className="flex-1 rounded-lg border border-border bg-inset px-3 py-2 text-sm focus:border-accent focus:outline-none"
          />
          <select
            value={s.category}
            onChange={(e) => updateStatus(idx, { category: e.target.value as StatusCategory })}
            className="rounded-lg border border-border bg-inset px-2 py-2 text-sm focus:border-accent focus:outline-none"
          >
            <option value="todo">할 일</option>
            <option value="doing">진행 중</option>
            <option value="done">완료</option>
          </select>
          <button onClick={() => removeStatus(idx)} className="rounded-md px-2 py-1 text-body-sm text-danger hover:bg-danger-surface">삭제</button>
        </div>
      ))}

      <button onClick={addStatus} className="text-sm text-accent hover:underline">+ 상태 추가</button>

      {impact && (
        <div className="rounded-lg border border-border bg-card p-3 text-sm">
          <p className="text-foreground">열 {impact.columnsBefore}개 → {impact.columnsAfter}개</p>
          {impact.strandedIssues.length > 0 && (
            <p className="mt-1 rounded-md bg-danger-surface px-2 py-1 text-danger">{impact.strandedIssues.length}건이 갈 곳이 없습니다. 이동 대상을 지정하세요.</p>
          )}
        </div>
      )}

      {error && <p className="rounded-md bg-danger-surface px-3 py-2 text-body-sm text-danger">{error}</p>}

      <div className="flex gap-2">
        <button onClick={showImpact} className="rounded-lg border border-border px-4 py-2 text-sm hover:bg-inset">영향 미리보기</button>
        <button onClick={save} disabled={saving} className="rounded-lg bg-accent px-4 py-2 text-sm text-accent-foreground disabled:opacity-50">
          {saving ? '저장 중…' : '상태 저장'}
        </button>
      </div>
    </div>
  )
}
