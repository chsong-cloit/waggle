import { useEffect, useState, useCallback } from 'react'
import { api, ApiError } from '@/lib/api'
import { cn } from '@/lib/cn'
import { Icon, icons } from '@/components/icon'

/**
 * 워크플로 편집기 — 프로젝트 설정의 「워크플로」 탭(R-22~R-25).
 *
 * **이 화면은 탭 본문이지 표면이 아니다.** 예전에는 자기 머리(`h-12` 헤더)와 자기
 * 스크롤 영역을 들고 있었는데, 프로젝트 설정이 이미 「워크플로」라는 제목과 설명을
 * 그 위에 그리고 있어서 **머리가 두 개 쌓였다.** 게다가 `flex-1`·`overflow-auto`·
 * `sticky top-0` 은 전부 «내가 창을 채운다»는 전제인데 실제로는 폭 `max-w-3xl`
 * 세로 흐름 안에 들어 있어서, 표 오른쪽에 붙던 `w-80` 상세 칸이 표를 짓눌렀다.
 *
 * 그래서 머리를 지우고, 상세는 표 아래로 내린다 — 좁은 칸에서는 위아래가 옆보다 낫다.
 * 글자 크기·색도 다른 화면과 같은 토큰을 쓴다(`text-sm`·`text-muted-foreground` 는
 * 이 파일에만 있던 방언이었다).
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

/** 세 칸의 이름 — 표 머리와 상세 탭이 **같은 말**을 쓴다. */
const TAB_LABEL: Record<Tab, string> = {
  conditions: '옮길 수 있는 사람',
  validators: '채워져야 하는 것',
  postFunctions: '옮긴 뒤 할 일',
}

const inputCls = 'w-full rounded-md border border-line bg-canvas px-2 py-1 text-body-sm text-foreground'
const btnCls = 'rounded-md border border-line px-2.5 py-1 text-label text-foreground hover:bg-inset disabled:opacity-60'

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
    // 저장이 무엇을 바꾸는지 저장 «전»에 말한다.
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
    setSelectedIdx(workflow.transitions.length)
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

  if (loading) return <p className="m-0 text-body-sm text-ink-secondary">불러오는 중입니다.</p>
  if (error && !workflow) {
    return (
      <p className="m-0 flex items-center gap-2 rounded-lg border border-border bg-danger-surface px-3 py-2 text-body-sm text-danger">
        <Icon paths={icons.warning} size={15} className="flex-none" />
        {error}
        <button onClick={() => void load()} className="underline">다시 시도</button>
      </p>
    )
  }
  if (!workflow) return null

  const selected = selectedIdx >= 0 ? workflow.transitions[selectedIdx] : null
  const statusMap = new Map(workflow.statuses.map((s) => [s.id, s.name]))

  return (
    <div className="flex flex-col gap-3">
      {error && (
        <p className="m-0 flex items-center gap-2 rounded-lg border border-border bg-danger-surface px-3 py-2 text-body-sm text-danger">
          <Icon paths={icons.warning} size={14} className="flex-none" />
          {error}
        </p>
      )}

      {/* 어느 상태로도 오갈 수 없는 상태 — 저장 전에 이름으로 짚어 준다 */}
      {workflow.orphanedStatusIds.length > 0 && (
        <p className="m-0 flex items-start gap-2 rounded-lg border border-border bg-warning-surface px-3 py-2 text-body-sm text-warning">
          <Icon paths={icons.warning} size={14} className="mt-0.5 flex-none" />
          <span>
            {workflow.orphanedStatusIds.map((id) => statusMap.get(id) ?? id).join(' · ')}
            {' '}— 드나드는 전이가 없어 이슈가 들어가면 나올 수 없습니다.
          </span>
        </p>
      )}

      <div className="flex items-center gap-2">
        <span className="font-mono text-mono-sm text-ink-secondary">전이 {workflow.transitions.length}개</span>
        <div className="flex-1" />
        <button onClick={addTransition} className={btnCls}>전이 추가</button>
        <button
          onClick={() => void onSave()}
          disabled={!dirty || saving}
          className="rounded-md bg-accent px-3 py-1 text-label font-medium text-accent-fg hover:bg-accent-hover disabled:opacity-50"
        >
          {saving ? '저장 중' : '저장'}
        </button>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-body-sm">
          <thead>
            <tr className="border-b border-line text-left">
              {['이름', '시작', '도착', TAB_LABEL.conditions, TAB_LABEL.validators, TAB_LABEL.postFunctions, ''].map((h, i) => (
                <th key={i} className="whitespace-nowrap px-2 py-1.5 text-label font-semibold uppercase tracking-[0.06em] text-ink-secondary">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {workflow.transitions.map((t, idx) => (
              <tr
                key={idx}
                onClick={() => setSelectedIdx(idx)}
                aria-selected={selectedIdx === idx}
                className={cn('cursor-pointer border-b border-line', selectedIdx === idx ? 'bg-inset' : 'hover:bg-inset')}
              >
                <td className="px-2 py-1.5">
                  <input
                    value={t.name}
                    onChange={(e) => updateTransition(idx, { name: e.target.value })}
                    aria-label={`전이 ${idx + 1} 이름`}
                    className={inputCls}
                  />
                </td>
                <td className="whitespace-nowrap px-2 py-1.5 text-ink-secondary">{statusMap.get(t.fromStatusId) ?? t.fromStatusId}</td>
                <td className="whitespace-nowrap px-2 py-1.5 text-ink-secondary">{statusMap.get(t.toStatusId) ?? t.toStatusId}</td>
                <td className="px-2 py-1.5 text-center font-mono text-mono-sm text-ink-secondary">{t.conditions.length}</td>
                <td className="px-2 py-1.5 text-center font-mono text-mono-sm text-ink-secondary">{t.validators.length}</td>
                <td className="px-2 py-1.5 text-center font-mono text-mono-sm text-ink-secondary">{t.postFunctions.length}</td>
                <td className="px-2 py-1.5">
                  <button
                    onClick={(e) => { e.stopPropagation(); removeTransition(idx) }}
                    aria-label={`전이 ${idx + 1} 삭제`}
                    className="rounded-md px-1.5 py-0.5 text-label text-ink-secondary hover:bg-danger-surface hover:text-danger"
                  >
                    삭제
                  </button>
                </td>
              </tr>
            ))}
            {workflow.transitions.length === 0 && (
              <tr>
                <td colSpan={7} className="px-2 py-6 text-center text-body-sm text-ink-secondary">
                  전이가 없습니다. «전이 추가»로 시작하세요.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/*
        상세는 표 **아래**다. 옆에 붙이면 이 탭의 폭(max-w-3xl)에서 표가 반으로
        줄어 상태 이름이 잘린다.
      */}
      {selected && (
        <section className="rounded-lg border border-line bg-panel p-3">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="m-0 text-body-sm font-semibold text-foreground">«{selected.name}» 상세</h3>
            <div className="flex-1" />
            <button onClick={() => setSelectedIdx(-1)} className={btnCls}>닫기</button>
          </div>

          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            <label className="block">
              <span className="text-label text-ink-secondary">시작 상태</span>
              <select
                value={selected.fromStatusId}
                onChange={(e) => updateTransition(selectedIdx, { fromStatusId: e.target.value })}
                className={cn(inputCls, 'mt-1')}
              >
                {workflow.statuses.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </label>
            <label className="block">
              <span className="text-label text-ink-secondary">도착 상태</span>
              <select
                value={selected.toStatusId}
                onChange={(e) => updateTransition(selectedIdx, { toStatusId: e.target.value })}
                className={cn(inputCls, 'mt-1')}
              >
                {workflow.statuses.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </label>
          </div>

          <div className="mt-3 flex gap-1" role="group" aria-label="전이 상세">
            {(Object.keys(TAB_LABEL) as Tab[]).map((t) => (
              <button
                key={t}
                onClick={() => setTab(t)}
                aria-pressed={tab === t}
                className={cn(
                  'rounded-md px-2.5 py-1 text-label',
                  tab === t ? 'bg-inset font-semibold text-foreground' : 'text-ink-secondary hover:bg-inset',
                )}
              >
                {TAB_LABEL[t]}
              </button>
            ))}
          </div>

          {tab === 'conditions' && (
            <div className="mt-2 flex flex-col gap-2">
              {selected.conditions.map((c, i) => (
                <div key={i} className="flex flex-wrap items-center gap-2">
                  <select
                    value={c.type}
                    onChange={(e) => {
                      const next = [...selected.conditions]
                      // 역할 칸은 고르기 전에도 «관리자»를 보여 준다 — 보이는 값을 실제로 담는다.
                      // 안 담으면 저장이 «역할이 없다»로 거절된다.
                      next[i] = e.target.value === 'role'
                        ? { ...c, type: e.target.value, role: c.role ?? 'admin' }
                        : { ...c, type: e.target.value }
                      updateTransition(selectedIdx, { conditions: next })
                    }}
                    aria-label={`조건 ${i + 1}`}
                    className={cn(inputCls, 'flex-1')}
                  >
                    <option value="role">이 역할인 사람</option>
                    <option value="assignee_self">담당자 본인</option>
                    <option value="reporter_self">보고자 본인</option>
                    <option value="has_assignee">담당자가 있을 때</option>
                  </select>
                  {c.type === 'role' && (
                    <select
                      value={c.role ?? 'admin'}
                      onChange={(e) => {
                        const next = [...selected.conditions]
                        next[i] = { ...c, role: e.target.value }
                        updateTransition(selectedIdx, { conditions: next })
                      }}
                      aria-label={`조건 ${i + 1} 역할`}
                      className="rounded-md border border-line bg-canvas px-2 py-1 text-body-sm text-foreground"
                    >
                      <option value="admin">관리자</option>
                      <option value="lead">팀장</option>
                      <option value="member">팀원</option>
                    </select>
                  )}
                  <button
                    onClick={() => updateTransition(selectedIdx, { conditions: selected.conditions.filter((_, j) => j !== i) })}
                    aria-label={`조건 ${i + 1} 삭제`}
                    className={btnCls}
                  >
                    삭제
                  </button>
                </div>
              ))}
              <button
                onClick={() => updateTransition(selectedIdx, { conditions: [...selected.conditions, { type: 'role', role: 'member' }] })}
                className={cn(btnCls, 'self-start')}
              >
                조건 추가
              </button>
              <p className="m-0 text-label text-ink-secondary">
                하나라도 어긋나면 이 전이가 선택지에 보이지 않습니다.
              </p>
            </div>
          )}

          {tab === 'validators' && (
            <div className="mt-2 flex flex-col gap-2">
              {selected.validators.map((v, i) => (
                <div key={i} className="flex flex-wrap items-center gap-2">
                  <select
                    value={v.type}
                    onChange={(e) => {
                      const next = [...selected.validators]
                      // 칸 선택은 고르기 전에도 «담당»을 보여 준다 — 보이는 값을 실제로 담는다.
                      next[i] = e.target.value === 'field_required'
                        ? { ...v, type: e.target.value, field: v.field ?? 'assigneeId' }
                        : { ...v, type: e.target.value }
                      updateTransition(selectedIdx, { validators: next })
                    }}
                    aria-label={`검사 ${i + 1}`}
                    className={cn(inputCls, 'flex-1')}
                  >
                    <option value="field_required">이 값이 채워져 있을 것</option>
                    <option value="dod_checked">완료 조건이 모두 체크되어 있을 것</option>
                    <option value="size_required">크기가 정해져 있을 것</option>
                  </select>
                  {v.type === 'field_required' && (
                    <select
                      value={v.field ?? 'assigneeId'}
                      onChange={(e) => {
                        const next = [...selected.validators]
                        next[i] = { ...v, field: e.target.value }
                        updateTransition(selectedIdx, { validators: next })
                      }}
                      aria-label={`검사 ${i + 1} 필드`}
                      className="rounded-md border border-line bg-canvas px-2 py-1 text-body-sm text-foreground"
                    >
                      <option value="assigneeId">담당</option>
                      <option value="size">크기</option>
                      <option value="description">설명</option>
                    </select>
                  )}
                  <button
                    onClick={() => updateTransition(selectedIdx, { validators: selected.validators.filter((_, j) => j !== i) })}
                    aria-label={`검사 ${i + 1} 삭제`}
                    className={btnCls}
                  >
                    삭제
                  </button>
                </div>
              ))}
              <button
                onClick={() => updateTransition(selectedIdx, { validators: [...selected.validators, { type: 'field_required', field: 'assigneeId' }] })}
                className={cn(btnCls, 'self-start')}
              >
                검사 추가
              </button>
              <p className="m-0 text-label text-ink-secondary">
                채워지지 않으면 옮기기가 막힙니다.
              </p>
            </div>
          )}

          {tab === 'postFunctions' && (
            <div className="mt-2 flex flex-col gap-2">
              {selected.postFunctions.map((p, i) => (
                <div key={i} className="flex flex-wrap items-center gap-2">
                  <select
                    value={p.type}
                    onChange={(e) => {
                      const next = [...selected.postFunctions]
                      next[i] = { ...p, type: e.target.value }
                      updateTransition(selectedIdx, { postFunctions: next })
                    }}
                    aria-label={`할 일 ${i + 1}`}
                    className={cn(inputCls, 'flex-1')}
                  >
                    <option value="set_done_at">완료 일시를 남긴다</option>
                    <option value="clear_assignee">담당을 비운다</option>
                  </select>
                  <button
                    onClick={() => updateTransition(selectedIdx, { postFunctions: selected.postFunctions.filter((_, j) => j !== i) })}
                    aria-label={`할 일 ${i + 1} 삭제`}
                    className={btnCls}
                  >
                    삭제
                  </button>
                </div>
              ))}
              <button
                onClick={() => updateTransition(selectedIdx, { postFunctions: [...selected.postFunctions, { type: 'set_done_at' }] })}
                className={cn(btnCls, 'self-start')}
              >
                할 일 추가
              </button>
              <p className="m-0 text-label text-ink-secondary">
                실패하면 상태도 옮겨지지 않습니다.
              </p>
            </div>
          )}
        </section>
      )}

      {showImpact && impact && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-scrim p-4"
          role="dialog" aria-modal="true" aria-label="저장 전 영향"
          onClick={() => setShowImpact(false)}
        >
          <div className="w-full max-w-md rounded-xl border border-line bg-panel p-4" onClick={(e) => e.stopPropagation()}>
            <h3 className="m-0 text-body font-semibold text-foreground">저장하면 이렇게 됩니다</h3>
            <p className="m-0 mt-2 text-body-sm text-foreground">{impact.message}</p>
            {impact.strandedCount > 0 && (
              <p className="m-0 mt-2 flex items-center gap-2 rounded-md bg-warning-surface px-3 py-2 text-body-sm text-warning">
                <Icon paths={icons.warning} size={14} className="flex-none" />
                이슈 {impact.strandedCount}건이 갈 곳이 없어집니다.
              </p>
            )}
            <div className="mt-3 flex justify-end gap-2">
              <button onClick={() => setShowImpact(false)} className={btnCls}>취소</button>
              <button
                onClick={() => void confirmSave()}
                disabled={saving}
                className="rounded-md bg-accent px-3 py-1.5 text-label font-medium text-accent-fg hover:bg-accent-hover disabled:opacity-50"
              >
                {saving ? '저장 중' : '저장'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
