import { useState } from 'react'
import type { TransitionRule, WorkItemStatus } from '@waggle/contracts'
import { Button } from '@/components/button'
import { Icon, icons } from '@/components/icon'
import { OfflineBadge } from '@/components/offline-badge'
import {
  CONDITION_FIELDS,
  CONDITION_OPERATOR_LABEL,
  STATUS_LABEL,
  useWorkflow,
} from '@/lib/use-workflow'

const STATUSES: WorkItemStatus[] = ['backlog', 'in_progress', 'review', 'done']

const CONDITION_OPERATORS = ['eq', 'neq', 'is_null', 'is_not_null'] as const

/**
 * 워크플로 구성 패널 (FR-30).
 *
 * 상태 전이 규칙을 시각적으로 편집한다. Jira 의 Workflow Editor 처럼
 * from → to 전이를 추가/삭제하고, 전이 조건(담당자 있어야 함 등)을 설정한다.
 * 규칙이 비어 있으면 모든 전이 허용(기본).
 */
export function WorkflowPanel() {
  const wf = useWorkflow()
  const [adding, setAdding] = useState(false)

  if (wf.loading) {
    return <p className="m-0 py-8 text-center text-body-sm text-ink-secondary">불러오는 중…</p>
  }
  if (wf.offline) {
    return <OfflineBadge onRetry={() => void wf.reload()} />
  }
  if (wf.error) {
    return <p className="m-0 py-8 text-center text-body-sm text-warning">{wf.error}</p>
  }

  const transitions = wf.workflow.transitions

  /** 전이 규칙 추가. */
  const addRule = (rule: TransitionRule) => {
    void wf.update([...transitions, rule])
    setAdding(false)
  }

  /** 전이 규칙 삭제. */
  const removeRule = (idx: number) => {
    void wf.update(transitions.filter((_, i) => i !== idx))
  }

  /** 전이 규칙의 조건 추가. */
  const addCondition = (ruleIdx: number) => {
    const rule = transitions[ruleIdx]
    const updated: TransitionRule = {
      ...rule,
      conditions: [...rule.conditions, { field: 'assigneeId', operator: 'is_not_null' as const }],
    }
    void wf.update(transitions.map((t, i) => (i === ruleIdx ? updated : t)))
  }

  /** 전이 규칙의 조건 수정. */
  const updateCondition = (ruleIdx: number, condIdx: number, field: string, value: string) => {
    const rule = transitions[ruleIdx]
    const conditions = rule.conditions.map((c, i) => (i === condIdx ? { ...c, [field]: value } : c))
    const updated = { ...rule, conditions }
    void wf.update(transitions.map((t, i) => (i === ruleIdx ? updated : t)))
  }

  /** 전이 규칙의 조건 삭제. */
  const removeCondition = (ruleIdx: number, condIdx: number) => {
    const rule = transitions[ruleIdx]
    const conditions = rule.conditions.filter((_, i) => i !== condIdx)
    const updated = { ...rule, conditions }
    void wf.update(transitions.map((t, i) => (i === ruleIdx ? updated : t)))
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-3">
        <div>
          <h2 className="m-0 text-title">워크플로</h2>
          <p className="m-0 mt-1 text-body-sm text-ink-secondary">
            상태 전이 규칙을 관리합니다. 규칙이 없으면 모든 전이를 허용합니다.
          </p>
        </div>
        <span className="ml-auto font-mono text-mono-sm text-ink-muted">
          {transitions.length}개 규칙
        </span>
      </div>

      {transitions.length === 0 && !adding && (
        <p className="m-0 rounded-lg border border-line bg-panel px-4 py-6 text-center text-body-sm text-ink-secondary">
          전이 규칙이 없습니다 — 모든 상태 전이가 허용됩니다. 규칙을 추가해 전이를 제한할 수 있습니다.
        </p>
      )}

      {/* 전이 규칙 목록 */}
      <div className="flex flex-col gap-2">
        {transitions.map((rule, idx) => (
          <div key={idx} className="rounded-lg border border-line bg-panel px-4 py-3">
            <div className="flex items-center gap-3">
              {/* from → to 표시 */}
              <div className="flex items-center gap-2">
                <span className="rounded-md bg-inset px-2.5 py-1 text-label font-medium text-ink">
                  {STATUS_LABEL[rule.from] ?? rule.from}
                </span>
                <Icon paths={icons.chevronRight} size={14} className="text-ink-muted" />
                <span className="rounded-md bg-inset px-2.5 py-1 text-label font-medium text-ink">
                  {STATUS_LABEL[rule.to] ?? rule.to}
                </span>
              </div>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => removeRule(idx)}
                className="ml-auto"
              >
                삭제
              </Button>
            </div>

            {/* 전이 조건 */}
            {rule.conditions.length > 0 && (
              <div className="mt-3 flex flex-col gap-1.5 border-t border-line pt-3">
                <p className="m-0 text-mono-sm font-semibold uppercase tracking-[0.04em] text-ink-muted">조건</p>
                {rule.conditions.map((cond, ci) => (
                  <div key={ci} className="flex items-center gap-2">
                    <select
                      value={cond.field}
                      onChange={(e) => updateCondition(idx, ci, 'field', e.target.value)}
                      className="rounded-md border border-line bg-card px-2 py-1 text-label text-ink"
                    >
                      {CONDITION_FIELDS.map((f) => (
                        <option key={f.value} value={f.value}>{f.label}</option>
                      ))}
                    </select>
                    <select
                      value={cond.operator}
                      onChange={(e) => updateCondition(idx, ci, 'operator', e.target.value)}
                      className="rounded-md border border-line bg-card px-2 py-1 text-label text-ink"
                    >
                      {CONDITION_OPERATORS.map((op) => (
                        <option key={op} value={op}>{CONDITION_OPERATOR_LABEL[op]}</option>
                      ))}
                    </select>
                    {(cond.operator === 'eq' || cond.operator === 'neq') && (
                      <input
                        value={cond.value ?? ''}
                        onChange={(e) => updateCondition(idx, ci, 'value', e.target.value)}
                        placeholder="값"
                        className="w-32 rounded-md border border-line bg-card px-2 py-1 text-label text-ink"
                      />
                    )}
                    <button
                      type="button"
                      onClick={() => removeCondition(idx, ci)}
                      className="cursor-pointer text-ink-muted hover:text-warning"
                    >
                      <Icon paths={['M6 6l12 12', 'M18 6L6 18']} size={14} />
                    </button>
                  </div>
                ))}
              </div>
            )}

            <button
              type="button"
              onClick={() => addCondition(idx)}
              className="mt-2 cursor-pointer text-label text-ink-secondary hover:text-ink"
            >
              + 조건 추가
            </button>
          </div>
        ))}
      </div>

      {/* 새 규칙 추가 폼 */}
      {adding ? (
        <AddRuleForm onAdd={addRule} onCancel={() => setAdding(false)} />
      ) : (
        <Button variant="ghost" size="sm" onClick={() => setAdding(true)}>
          + 전이 규칙 추가
        </Button>
      )}
    </div>
  )
}

/** 전이 규칙 추가 폼 — from/to 선택 후 추가. */
function AddRuleForm({
  onAdd: _onAdd,
  onCancel,
}: {
  onAdd: (rule: TransitionRule) => void
  onCancel: () => void
}) {
  const [from, setFrom] = useState<WorkItemStatus>('backlog')
  const [to, setTo] = useState<WorkItemStatus>('in_progress')

  const canAdd = from !== to

  return (
    <div className="rounded-lg border border-line bg-panel px-4 py-3">
      <p className="m-0 mb-3 text-label font-semibold text-ink">새 전이 규칙</p>
      <div className="flex items-center gap-2">
        <select
          value={from}
          onChange={(e) => setFrom(e.target.value as WorkItemStatus)}
          className="rounded-md border border-line bg-card px-2.5 py-1.5 text-label text-ink"
        >
          {STATUSES.map((s) => (
            <option key={s} value={s}>{STATUS_LABEL[s]}</option>
          ))}
        </select>
        <Icon paths={icons.chevronRight} size={14} className="text-ink-muted" />
        <select
          value={to}
          onChange={(e) => setTo(e.target.value as WorkItemStatus)}
          className="rounded-md border border-line bg-card px-2.5 py-1.5 text-label text-ink"
        >
          {STATUSES.map((s) => (
            <option key={s} value={s}>{STATUS_LABEL[s]}</option>
          ))}
        </select>
        <div className="ml-auto flex gap-2">
          <Button variant="ghost" size="sm" onClick={onCancel}>취소</Button>
          <Button
            size="sm"
            disabled={!canAdd}
            onClick={() => _onAdd({ from, to, conditions: [] })}
          >
            추가
          </Button>
        </div>
      </div>
      {!canAdd && (
        <p className="m-0 mt-2 text-mono-sm text-warning">같은 상태로의 전이는 추가할 수 없습니다.</p>
      )}
    </div>
  )
}
