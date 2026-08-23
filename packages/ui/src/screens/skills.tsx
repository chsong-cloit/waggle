import { useEffect, useState, useCallback, type FormEvent } from 'react'
import { api, ApiError } from '@/lib/api'
import { cn } from '@/lib/cn'
import { SectionHeading } from '@/components/primitives'
import { getMe } from '@/lib/auth'

/**
 * `skills` — 스킬(R-49 ~ R-53).
 *
 * 목록(공통/내 것) · 단계 편집기 · 검사 · 한 번 돌려보기.
 * 공통 배포는 관리자만. 팀원은 복제해서 내 것으로.
 */

interface SkillRow {
  id: string
  name: string
  description: string
  scope: 'common' | 'personal'
  version: number
  runCount: number
  steps: Array<{
    id: string
    name: string
    inputs: Array<{ name: string; type: string }>
    grounds: Array<{ kind: string; refId: string }>
    askPoint?: string
    validate?: string
  }>
  updatedAt: string
}

type View = 'list' | 'edit' | 'validate' | 'test'

export function Skills(): React.JSX.Element {
  const [skills, setSkills] = useState<SkillRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [view, setView] = useState<View>('list')
  const [showCreate, setShowCreate] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const data = await api.get<SkillRow[]>('/api/skills')
      setSkills(data)
    } catch (e) {
      setError((e as ApiError).message)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { void load() }, [load])

  const selected = skills.find((s) => s.id === selectedId) ?? null
  const common = skills.filter((s) => s.scope === 'common')
  const mine = skills.filter((s) => s.scope === 'personal')

  return (
    <div className="flex min-h-0 flex-1">
      {/* 목록 사이드바 */}
      <aside className="flex w-60 flex-none flex-col border-r border-border bg-panel">
        <div className="flex items-center justify-between px-3 py-2">
          <span className="text-sm font-medium text-foreground">스킬</span>
          <button onClick={() => setShowCreate(true)} className="text-xs text-accent hover:text-accent-hover">새 스킬</button>
        </div>
        <div className="flex-1 overflow-auto px-2">
          {loading && <p className="py-4 text-center text-xs text-muted-foreground">불러오는 중…</p>}
          {error && <p className="py-4 px-2 text-xs text-danger">{error}</p>}

          {common.length > 0 && (
            <div className="mb-3">
              <p className="px-1 py-1 text-label font-semibold uppercase tracking-wide text-muted-foreground">공통</p>
              {common.map((s) => (
                <SkillItem key={s.id} skill={s} active={selectedId === s.id} onSelect={() => { setSelectedId(s.id); setView('list') }} />
              ))}
            </div>
          )}
          {mine.length > 0 && (
            <div>
              <p className="px-1 py-1 text-label font-semibold uppercase tracking-wide text-muted-foreground">내 것</p>
              {mine.map((s) => (
                <SkillItem key={s.id} skill={s} active={selectedId === s.id} onSelect={() => { setSelectedId(s.id); setView('list') }} />
              ))}
            </div>
          )}
          {!loading && skills.length === 0 && (
            <p className="py-4 text-center text-xs text-muted-foreground">스킬이 없습니다.</p>
          )}
        </div>
        <div className="border-t border-border px-3 py-2">
          <p className="text-xs text-muted-foreground">같은 걸 세 번쯤 비슷하게 만들었으면 절차로 고정합니다.</p>
        </div>
      </aside>

      {/* 본문 */}
      <div className="flex min-w-0 flex-1 flex-col">
        {showCreate ? (
          <SkillCreate onCreated={(id) => { setShowCreate(false); setSelectedId(id); void load() }} onCancel={() => setShowCreate(false)} />
        ) : !selected ? (
          <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
            스킬을 선택하거나 새 스킬을 만드세요.
          </div>
        ) : view === 'list' ? (
          <SkillDetail skill={selected} onEdit={() => setView('edit')} onValidate={() => setView('validate')} onTest={() => setView('test')} />
        ) : view === 'edit' ? (
          <SkillEditor skill={selected} onSaved={() => { setView('list'); void load() }} onCancel={() => setView('list')} />
        ) : view === 'validate' ? (
          <SkillValidate skill={selected} onBack={() => setView('list')} />
        ) : (
          <SkillTest skill={selected} onBack={() => setView('list')} />
        )}
      </div>
    </div>
  )
}

function SkillItem({ skill, active, onSelect }: { skill: SkillRow; active: boolean; onSelect: () => void }) {
  return (
    <button
      onClick={onSelect}
      className={cn(
        'w-full rounded-md px-2 py-2 text-left transition-colors',
        active ? 'bg-inset' : 'hover:bg-inset/50',
      )}
    >
      <span className="block truncate text-sm text-foreground">{skill.name}</span>
      <span className="text-xs text-muted-foreground">실행 {skill.runCount}회</span>
    </button>
  )
}

function SkillDetail({ skill, onEdit, onValidate, onTest }: {
  skill: SkillRow
  onEdit: () => void
  onValidate: () => void
  onTest: () => void
}) {
  const me = getMe()
  const canEdit = skill.scope === 'personal' || me?.user.role === 'admin'
  return (
    <div className="overflow-auto p-6">
      <div className="mx-auto max-w-2xl space-y-4">
        <div className="flex items-center gap-2">
          <h1 className="flex-1 text-xl font-semibold text-foreground">{skill.name}</h1>
          {canEdit && (
            <button onClick={onEdit} className="rounded-md border border-border px-3 py-1.5 text-sm text-muted-foreground hover:text-foreground">편집</button>
          )}
          <button onClick={onValidate} className="rounded-md border border-border px-3 py-1.5 text-sm text-muted-foreground hover:text-foreground">검사</button>
          <button onClick={onTest} className="rounded-md border border-border px-3 py-1.5 text-sm text-muted-foreground hover:text-foreground">한 번 돌려보기</button>
        </div>
        <p className="text-sm text-muted-foreground">{skill.description}</p>

        <SectionHeading>단계 ({skill.steps.length})</SectionHeading>
        {skill.steps.length === 0 ? (
          <p className="text-sm text-muted-foreground">단계가 없습니다.</p>
        ) : (
          <div className="space-y-2">
            {skill.steps.map((step, i) => (
              <div key={step.id} className="rounded-lg border border-border bg-card px-3 py-2">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-xs text-muted-foreground">{i + 1}</span>
                  <span className="text-sm font-medium text-foreground">{step.name}</span>
                </div>
                {step.inputs.length > 0 && (
                  <p className="mt-1 text-xs text-muted-foreground">입력: {step.inputs.map((inp) => inp.name).join(', ')}</p>
                )}
                {step.grounds.length > 0 && (
                  <p className="text-xs text-muted-foreground">근거: {step.grounds.length}건</p>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

function SkillEditor({ skill, onSaved, onCancel }: { skill: SkillRow; onSaved: () => void; onCancel: () => void }) {
  const [name, setName] = useState(skill.name)
  const [description, setDescription] = useState(skill.description)
  const [saving, setSaving] = useState(false)

  const onSave = async (e: FormEvent) => {
    e.preventDefault()
    setSaving(true)
    try {
      await api.patch(`/api/skills/${skill.id}`, { name, description })
      onSaved()
    } catch { /* 저하 */ } finally { setSaving(false) }
  }

  return (
    <form onSubmit={onSave} className="flex min-h-0 flex-1 flex-col p-6">
      <div className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-3">
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="rounded-md border border-border bg-card px-3 py-2 text-lg font-medium text-foreground focus:border-accent focus:outline-none"
        />
        <textarea
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="설명"
          rows={2}
          className="rounded-md border border-border bg-card px-3 py-2 text-sm text-foreground focus:border-accent focus:outline-none"
        />
        <div className="flex gap-2">
          <button type="submit" disabled={saving} className="rounded-md bg-accent px-4 py-2 text-sm font-medium text-accent-foreground disabled:opacity-50">
            {saving ? '저장 중…' : '저장'}
          </button>
          <button type="button" onClick={onCancel} className="rounded-md border border-border px-4 py-2 text-sm text-muted-foreground">취소</button>
        </div>
      </div>
    </form>
  )
}

function SkillValidate({ skill, onBack }: { skill: SkillRow; onBack: () => void }) {
  const [result, setResult] = useState<{ ok: boolean; errors: Array<{ line: number; message: string }> } | null>(null)
  const [loading, setLoading] = useState(false)

  const run = async () => {
    setLoading(true)
    try {
      const r = await api.post<{ ok: boolean; errors: Array<{ line: number; message: string }> }>(`/api/skills/${skill.id}/validate`)
      setResult(r)
    } catch (e) {
      setResult({ ok: false, errors: [{ line: 0, message: (e as ApiError).message }] })
    } finally { setLoading(false) }
  }

  useEffect(() => { void run() }, [])

  return (
    <div className="overflow-auto p-6">
      <div className="mx-auto max-w-2xl space-y-4">
        <SectionHeading>검사 결과</SectionHeading>
        {loading && <p className="text-sm text-muted-foreground">검사 중…</p>}
        {result?.ok && (
          <div className="rounded-lg border border-success/30 bg-success-surface px-3 py-2 text-sm text-success">통과했습니다.</div>
        )}
        {result && !result.ok && (
          <div className="space-y-2">
            {result.errors.map((err, i) => (
              <div key={i} className="rounded-lg border border-danger/30 bg-danger-surface px-3 py-2">
                <p className="text-sm text-danger">줄 {err.line}: {err.message}</p>
              </div>
            ))}
          </div>
        )}
        <button onClick={onBack} className="rounded-md border border-border px-3 py-1.5 text-sm text-muted-foreground">돌아가기</button>
      </div>
    </div>
  )
}

function SkillTest({ skill, onBack }: { skill: SkillRow; onBack: () => void }) {
  const [result, setResult] = useState<{ summary: string; duration: number; grounds: Array<{ kind: string; refId: string }> } | null>(null)
  const [loading, setLoading] = useState(false)

  const run = async () => {
    setLoading(true)
    try {
      const r = await api.post<{ summary: string; duration: number; grounds: Array<{ kind: string; refId: string }> }>(`/api/skills/${skill.id}/test`)
      setResult(r)
    } catch { /* 저하 */ } finally { setLoading(false) }
  }

  return (
    <div className="overflow-auto p-6">
      <div className="mx-auto max-w-2xl space-y-4">
        <SectionHeading>한 번 돌려보기</SectionHeading>
        <p className="text-xs text-muted-foreground">저장 전에 샘플로 1회 실행해 결과·소요·근거를 봅니다. 시험 결과는 저장되지 않습니다.</p>
        {!result && !loading && (
          <button onClick={run} className="rounded-md bg-accent px-4 py-2 text-sm font-medium text-accent-foreground">실행</button>
        )}
        {loading && <p className="text-sm text-muted-foreground">실행 중…</p>}
        {result && (
          <div className="space-y-3">
            <div className="rounded-lg border border-border bg-card p-3">
              <p className="text-sm text-foreground">{result.summary}</p>
              <p className="mt-1 text-xs text-muted-foreground">소요: {result.duration}ms</p>
            </div>
            {result.grounds.length > 0 && (
              <div>
                <p className="text-xs text-muted-foreground">근거: {result.grounds.length}건</p>
              </div>
            )}
          </div>
        )}
        <button onClick={onBack} className="rounded-md border border-border px-3 py-1.5 text-sm text-muted-foreground">돌아가기</button>
      </div>
    </div>
  )
}

function SkillCreate({ onCreated, onCancel }: { onCreated: (id: string) => void; onCancel: () => void }) {
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [saving, setSaving] = useState(false)

  const onSave = async (e: FormEvent) => {
    e.preventDefault()
    if (!name.trim()) return
    setSaving(true)
    try {
      const r = await api.post<{ id: string }>('/api/skills', { name, description })
      onCreated(r.id)
    } catch { /* 저하 */ } finally { setSaving(false) }
  }

  return (
    <form onSubmit={onSave} className="flex min-h-0 flex-1 flex-col p-6">
      <div className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-3">
        <h1 className="text-xl font-semibold text-foreground">새 스킬</h1>
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="스킬 이름"
          className="rounded-md border border-border bg-card px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:border-accent focus:outline-none"
        />
        <textarea
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="설명"
          rows={3}
          className="rounded-md border border-border bg-card px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:border-accent focus:outline-none"
        />
        <div className="flex gap-2">
          <button type="submit" disabled={saving || !name.trim()} className="rounded-md bg-accent px-4 py-2 text-sm font-medium text-accent-foreground disabled:opacity-50">
            {saving ? '저장 중…' : '저장'}
          </button>
          <button type="button" onClick={onCancel} className="rounded-md border border-border px-4 py-2 text-sm text-muted-foreground">취소</button>
        </div>
      </div>
    </form>
  )
}
