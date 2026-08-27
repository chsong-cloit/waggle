import { useEffect, useState, useCallback } from 'react'
import { api, ApiError } from '@/lib/api'
import { cn } from '@/lib/cn'

/**
 * 워크플로 편집기 — `project-settings` 워크플로 탭(R-22~R-25).
 * 전이 표(키보드 경로) + 조건/검증/후처리 3탭 + 영향 요약 + 되돌리기.
 */

interface WfStatus {
  id: string
  name: string
  category: string
  order: number
  orphaned: boolean
}

interface WfTransition {
  id?: string
  fromStatusId: string
  toStatusId: string
  name: string
  conditions: Array<{ type: string; role?: string }>
  validators: Array<{ type: string; field?: string; message?: string }>
  postFunctions: Array<{ type: string; field?: string; value?: unknown }>
}

interface Workflow {
  statuses: WfStatus[]
  transitions: WfTransition[]
  orphanedStatusIds: string[]
}

interface ImpactResult {
  affectedCount: number
  strandedCount: number
  message: string
}

type Tab = 'conditions' | 'validators' | 'postFunctions'

export function WorkflowEditor({ projectId }: { projectId: string }) {
  const [workflow, setWorkflow] = useState<Workflow | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [selectedIdx, setSelectedIdx] = useState<number>(-1)
  const [tab, setTab] = useState<Tab>('conditions')
  const [impact, setImpact] = useState<ImpactResult | null>(null)
  const [showImpact, setShowImpact] = useState(false)
  const [saving, setSaving] = useState(false)
  const [dirty, setDirty] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const data = await api.get<Workflow>(`/api/projects/${projectId}/workflow`)
      setWorkflow(data)
      setDirty(false)
    } catch (e) {
      setError((e as ApiError).message)
    } finally {
      setLoading(false)
    }
  }, [projectId])

  useEffect(() => { void load() }, [load])

  const onSave = async () => {
    if (!workflow) return
    // 영향 요약 먼저
    try {
      const imp = await api.post<ImpactResult>(`/api/projects/${projectId}/workflow/impact`, {
        transitions: workflow.transitions,
      })
      setImpact(imp)
      setShowImpact(true)
    } catch (e) {
      setError((e as ApiError).message)
    }
  }

  const confirmSave = async () => {
    if (!workflow) return
    setSaving(true)
    try {
      await api.put(`/api/projects/${projectId}/workflow`, { transitions: workflow.transitions })
      setShowImpact(false)
      setDirty(false)
      void load()
    } catch (e) {
      setError((e as ApiError).message)
    } finally {
      setSaving(false)
    }
  }

  const addTransition = () => {
    if (!workflow || workflow.statuses.length < 2) return
    setWorkflow({
      ...workflow,
      transitions: [...workflow.transitions, {
        fromStatusId: workflow.statuses[0].id,
        toStatusId: workflow.statuses[1].id,
        name: '새 전이',
        conditions: [],
        validators: [],
        postFunctions: [],
      }],
    })
    setDirty(true)
  }

  const updateTransition = (idx: number, patch: Partial<WfTransition>) => {
    if (!workflow) return
    const next = [...workflow.transitions]
    next[idx] = { ...next[idx], ...patch }
    setWorkflow({ ...workflow, transitions: next })
    setDirty(true)
  }

  const removeTransition = (idx: number) => {
    if (!workflow) return
    setWorkflow({ ...workflow, transitions: workflow.transitions.filter((_, i) => i !== idx) })
    setSelectedIdx(-1)
    setDirty(true)
  }

  if (loading) return <div className="p-4 text-sm text-muted-foreground">불러오는 중…</div>
  if (error) return <div className="m-4 rounded-md bg-danger-surface px-3 py-2 text-body-sm text-danger">{error} <button onClick={() => void load()} className="underline">다시 시도</button></div>
  if (!workflow) return null

  const selected = selectedIdx >= 0 ? workflow.transitions[selectedIdx] : null
  const statusMap = new Map(workflow.statuses.map((s) => [s.id, s.name]))

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      {/* 헤더 */}
      <header className="flex h-12 flex-none items-center gap-2 border-b border-border bg-panel px-4">
        <h2 className="text-sm font-semibold text-foreground">워크플로</h2>
        <span className="text-xs text-muted-foreground">전이 {workflow.transitions.length}개</span>
        {workflow.orphanedStatusIds.length > 0 && (
          <span className="rounded-sm bg-warning-surface px-1.5 py-0.5 text-label font-medium text-warning">고립 상태 {workflow.orphanedStatusIds.length}개</span>
        )}
        <div className="flex-1" />
        <button onClick={addTransition} className="rounded border border-border px-3 py-1 text-xs">전이 추가</button>
        <button
          onClick={onSave}
          disabled={!dirty || saving}
          className="rounded bg-accent px-3 py-1 text-xs text-accent-foreground disabled:opacity-50"
        >
          {saving ? '저장 중…' : '저장'}
        </button>
      </header>

      {/* 고립 상태 경고 */}
      {workflow.orphanedStatusIds.length > 0 && (
        <div className="border-b border-border bg-warning-surface px-4 py-2 text-body-sm text-warning">
          고립 상태: {workflow.orphanedStatusIds.map((id) => statusMap.get(id) ?? id).join(', ')} — 전입·전출 전이가 없습니다.
        </div>
      )}

      <div className="flex min-h-0 min-w-0 flex-1">
        {/* 전이 표 */}
        <div className="min-h-0 min-w-0 flex-1 overflow-auto p-4">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-panel">
              <tr className="border-b border-border text-xs text-muted-foreground">
                <th className="px-2 py-2 text-left">전이명</th>
                <th className="px-2 py-2 text-left">시작</th>
                <th className="px-2 py-2 text-left">도착</th>
                <th className="px-2 py-2 text-left">조건</th>
                <th className="px-2 py-2 text-left">검증</th>
                <th className="px-2 py-2 text-left">후처리</th>
                <th className="px-2 py-2"></th>
              </tr>
            </thead>
            <tbody>
              {workflow.transitions.map((t, idx) => (
                <tr
                  key={idx}
                  onClick={() => setSelectedIdx(idx)}
                  className={cn('cursor-pointer border-b border-border hover:bg-inset', selectedIdx === idx && 'bg-accent/5')}
                >
                  <td className="px-2 py-2">
                    <input
                      value={t.name}
                      onChange={(e) => updateTransition(idx, { name: e.target.value })}
                      className="w-full rounded border border-border bg-inset px-2 py-1 text-sm"
                    />
                  </td>
                  <td className="px-2 py-2 text-xs">{statusMap.get(t.fromStatusId) ?? t.fromStatusId}</td>
                  <td className="px-2 py-2 text-xs">{statusMap.get(t.toStatusId) ?? t.toStatusId}</td>
                  <td className="px-2 py-2 text-xs">{t.conditions.length}</td>
                  <td className="px-2 py-2 text-xs">{t.validators.length}</td>
                  <td className="px-2 py-2 text-xs">{t.postFunctions.length}</td>
                  <td className="px-2 py-2"><button onClick={(e) => { e.stopPropagation(); removeTransition(idx) }} className="text-label text-ink-muted hover:text-danger">삭제</button></td>
                </tr>
              ))}
              {workflow.transitions.length === 0 && (
                <tr><td colSpan={7} className="px-2 py-4 text-center text-xs text-muted-foreground">전이가 없습니다. «전이 추가»로 시작하세요.</td></tr>
              )}
            </tbody>
          </table>
        </div>

        {/* 상세 — 조건/검증/후처리 3탭 */}
        {selected && (
          <aside className="w-80 flex-none border-l border-border bg-panel p-4" style={{ maxHeight: '60vh', overflowY: 'auto' }}>
            <div className="mb-3 flex gap-1">
              {(['conditions', 'validators', 'postFunctions'] as const).map((t) => (
                <button
                  key={t}
                  onClick={() => setTab(t)}
                  className={cn('rounded px-2 py-1 text-xs', tab === t ? 'bg-accent text-accent-foreground' : 'text-muted-foreground hover:bg-inset')}
                >
                  {t === 'conditions' ? '조건' : t === 'validators' ? '검증' : '후처리'}
                </button>
              ))}
            </div>

            {/* 시작·도착 상태 선택 */}
            <div className="mb-3 space-y-2">
              <div>
                <label className="text-xs text-muted-foreground">시작 상태</label>
                <select
                  value={selected.fromStatusId}
                  onChange={(e) => updateTransition(selectedIdx, { fromStatusId: e.target.value })}
                  className="w-full rounded border border-border bg-inset px-2 py-1 text-sm"
                >
                  {workflow.statuses.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              </div>
              <div>
                <label className="text-xs text-muted-foreground">도착 상태</label>
                <select
                  value={selected.toStatusId}
                  onChange={(e) => updateTransition(selectedIdx, { toStatusId: e.target.value })}
                  className="w-full rounded border border-border bg-inset px-2 py-1 text-sm"
                >
                  {workflow.statuses.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              </div>
            </div>

            {/* 조건 탭 */}
            {tab === 'conditions' && (
              <div className="space-y-2">
                {selected.conditions.map((c, i) => (
                  <div key={i} className="flex items-center gap-2">
                    <select
                      value={c.type}
                      onChange={(e) => {
                        const next = [...selected.conditions]
                        next[i] = { ...c, type: e.target.value }
                        updateTransition(selectedIdx, { conditions: next })
                      }}
                      className="flex-1 rounded border border-border bg-inset px-2 py-1 text-xs"
                    >
                      <option value="role">역할</option>
                      <option value="assignee_self">담당자 본인</option>
                      <option value="reporter_self">보고자 본인</option>
                      <option value="has_assignee">담당자 있음</option>
                    </select>
                    {c.type === 'role' && (
                      <select
                        value={c.role ?? 'admin'}
                        onChange={(e) => {
                          const next = [...selected.conditions]
                          next[i] = { ...c, role: e.target.value }
                          updateTransition(selectedIdx, { conditions: next })
                        }}
                        className="rounded border border-border bg-inset px-1 py-1 text-xs"
                      >
                        <option value="admin">관리자</option>
                        <option value="lead">팀장</option>
                        <option value="member">팀원</option>
                      </select>
                    )}
                    <button onClick={() => {
                      updateTransition(selectedIdx, { conditions: selected.conditions.filter((_, j) => j !== i) })
                    }} className="text-xs text-muted-foreground">✕</button>
                  </div>
                ))}
                <button onClick={() => updateTransition(selectedIdx, { conditions: [...selected.conditions, { type: 'role', role: 'member' }] })} className="text-xs text-accent">+ 조건 추가</button>
                <p className="text-xs text-muted-foreground">조건은 AND로 결합됩니다. 미충족 시 전이가 선택지에 보이지 않습니다.</p>
              </div>
            )}

            {/* 검증 탭 */}
            {tab === 'validators' && (
              <div className="space-y-2">
                {selected.validators.map((v, i) => (
                  <div key={i} className="flex items-center gap-2">
                    <select
                      value={v.type}
                      onChange={(e) => {
                        const next = [...selected.validators]
                        next[i] = { ...v, type: e.target.value }
                        updateTransition(selectedIdx, { validators: next })
                      }}
                      className="flex-1 rounded border border-border bg-inset px-2 py-1 text-xs"
                    >
                      <option value="field_required">필수 필드</option>
                      <option value="dod_checked">완료 조건 체크</option>
                      <option value="size_required">크기 추정</option>
                    </select>
                    {v.type === 'field_required' && (
                      <select
                        value={v.field ?? 'assigneeId'}
                        onChange={(e) => {
                          const next = [...selected.validators]
                          next[i] = { ...v, field: e.target.value }
                          updateTransition(selectedIdx, { validators: next })
                        }}
                        className="rounded border border-border bg-inset px-1 py-1 text-xs"
                      >
                        <option value="assigneeId">담당자</option>
                        <option value="size">크기</option>
                        <option value="description">설명</option>
                      </select>
                    )}
                    <button onClick={() => {
                      updateTransition(selectedIdx, { validators: selected.validators.filter((_, j) => j !== i) })
                    }} className="text-xs text-muted-foreground">✕</button>
                  </div>
                ))}
                <button onClick={() => updateTransition(selectedIdx, { validators: [...selected.validators, { type: 'field_required', field: 'assigneeId' }] })} className="text-xs text-accent">+ 검증 추가</button>
                <p className="text-xs text-muted-foreground">검증 미충족 시 차단 + 사유 목록이 표시됩니다. (422)</p>
              </div>
            )}

            {/* 후처리 탭 */}
            {tab === 'postFunctions' && (
              <div className="space-y-2">
                {selected.postFunctions.map((p, i) => (
                  <div key={i} className="flex items-center gap-2">
                    <select
                      value={p.type}
                      onChange={(e) => {
                        const next = [...selected.postFunctions]
                        next[i] = { ...p, type: e.target.value }
                        updateTransition(selectedIdx, { postFunctions: next })
                      }}
                      className="flex-1 rounded border border-border bg-inset px-2 py-1 text-xs"
                    >
                      <option value="set_done_at">완료 일시 설정</option>
                      <option value="clear_assignee">담당자 제거</option>
                    </select>
                    <button onClick={() => {
                      updateTransition(selectedIdx, { postFunctions: selected.postFunctions.filter((_, j) => j !== i) })
                    }} className="text-xs text-muted-foreground">✕</button>
                  </div>
                ))}
                <button onClick={() => updateTransition(selectedIdx, { postFunctions: [...selected.postFunctions, { type: 'set_done_at' }] })} className="text-xs text-accent">+ 후처리 추가</button>
                <p className="text-xs text-muted-foreground">후처리 실패 시 전이 자체가 롤백됩니다.</p>
              </div>
            )}
          </aside>
        )}
      </div>

      {/* 영향 요약 모달 */}
      {showImpact && impact && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-scrim" onClick={() => setShowImpact(false)}>
          <div className="w-96 space-y-3 rounded-lg bg-panel p-4" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-sm font-semibold text-foreground">저장 전 영향 요약</h3>
            <p className="text-sm text-foreground">{impact.message}</p>
            {impact.strandedCount > 0 && (
              <p className="rounded-md bg-warning-surface px-3 py-2 text-body-sm text-warning">⚠ {impact.strandedCount}건이 갈 곳이 없어집니다.</p>
            )}
            <div className="flex justify-end gap-2">
              <button onClick={() => setShowImpact(false)} className="rounded px-3 py-1.5 text-sm text-muted-foreground">취소</button>
              <button onClick={() => void confirmSave()} className="rounded bg-accent px-3 py-1.5 text-sm text-accent-foreground">저장</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
