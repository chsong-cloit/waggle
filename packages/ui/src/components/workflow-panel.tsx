import { useState } from 'react'
import {
  validateWorkflowStates,
  type StatusCategory,
  type TransitionRule,
  type WorkflowState,
} from '@waggle/contracts'
import { Button } from '@/components/button'
import { Icon, icons } from '@/components/icon'
import { OfflineBadge } from '@/components/offline-badge'
import { color } from '@/lib/tokens'
import { CATEGORY_TONE } from '@/lib/work-item-meta'
import {
  CATEGORY_OPTIONS,
  CONDITION_FIELDS,
  CONDITION_OPERATOR_LABEL,
  nextStateId,
  statusLabel,
  useWorkflow,
} from '@/lib/use-workflow'

const CONDITION_OPERATORS = ['eq', 'neq', 'is_null', 'is_not_null'] as const

/** ID 는 URL·질의에 실리므로 소문자 스네이크로 좁힌다(계약과 같은 규칙). */
const slugify = (name: string): string =>
  name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9가-힣]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/^[^a-z]/, 's')
    .slice(0, 32) || 'state'

/**
 * 워크플로 구성 패널 (FR-30).
 *
 * 두 가지를 편집한다:
 *  ① **상태(영역)** — 보드의 열 자체. 추가·이름 변경·순서 이동·삭제.
 *  ② **전이 규칙** — 어느 상태에서 어느 상태로 갈 수 있는지와 그 조건.
 *
 * 상태 편집은 **초안을 만들고 한 번에 저장**한다. 열을 하나 옮길 때마다 서버에 쓰면
 * 중간 상태(순서가 뒤엉킨 집합)가 저장되고, 그 사이 보드를 연 사람이 이상한 열 배치를 본다.
 * 반면 전이 규칙은 항목 단위라 즉시 저장해도 중간 상태가 생기지 않는다.
 */
export function WorkflowPanel() {
  const wf = useWorkflow()
  const [draft, setDraft] = useState<WorkflowState[] | null>(null)
  const [addingRule, setAddingRule] = useState(false)

  if (wf.loading) {
    return <p className="m-0 py-8 text-center text-body-sm text-ink-secondary">불러오는 중…</p>
  }
  if (wf.offline) {
    return <OfflineBadge onRetry={() => void wf.reload()} />
  }

  const states = draft ?? wf.states
  const transitions = wf.workflow.transitions
  const dirty = draft !== null
  const reasons = dirty ? validateWorkflowStates(states) : []

  /* ── 상태(영역) 편집 ───────────────────────────────── */

  const edit = (next: WorkflowState[]) => setDraft(next.map((s, i) => ({ ...s, order: i })))

  const addState = () =>
    edit([
      ...states,
      {
        id: nextStateId(states, 'state'),
        name: '새 상태',
        category: 'in_progress' as StatusCategory,
        order: states.length,
      },
    ])

  const renameState = (idx: number, name: string) =>
    edit(
      states.map((s, i) => {
        if (i !== idx) return s
        // 아직 저장 전인 새 상태만 ID 를 이름에 맞춰 다시 딴다. 이미 저장된 상태의 ID 를
        // 바꾸면 그 상태에 있던 이슈가 정의에서 사라진 상태를 가리키게 된다.
        const isNew = !wf.states.some((o) => o.id === s.id)
        return { ...s, name, ...(isNew ? { id: nextStateId(states.filter((_, j) => j !== idx), slugify(name)) } : {}) }
      }),
    )

  const setCategory = (idx: number, category: StatusCategory) =>
    edit(states.map((s, i) => (i === idx ? { ...s, category } : s)))

  const moveState = (idx: number, delta: number) => {
    const target = idx + delta
    if (target < 0 || target >= states.length) return
    const next = [...states]
    ;[next[idx], next[target]] = [next[target], next[idx]]
    edit(next)
  }

  const removeState = (idx: number) => edit(states.filter((_, i) => i !== idx))

  const saveStates = async () => {
    if (!draft) return
    const ok = await wf.updateStates(draft)
    if (ok) setDraft(null)
  }

  /* ── 전이 규칙 ─────────────────────────────────────── */

  const addRule = (rule: TransitionRule) => {
    void wf.updateTransitions([...transitions, rule])
    setAddingRule(false)
  }
  const removeRule = (idx: number) =>
    void wf.updateTransitions(transitions.filter((_, i) => i !== idx))

  const patchRule = (ruleIdx: number, updated: TransitionRule) =>
    void wf.updateTransitions(transitions.map((t, i) => (i === ruleIdx ? updated : t)))

  const addCondition = (ruleIdx: number) =>
    patchRule(ruleIdx, {
      ...transitions[ruleIdx],
      conditions: [
        ...transitions[ruleIdx].conditions,
        { field: 'assigneeId', operator: 'is_not_null' as const },
      ],
    })

  const updateCondition = (ruleIdx: number, condIdx: number, field: string, value: string) =>
    patchRule(ruleIdx, {
      ...transitions[ruleIdx],
      conditions: transitions[ruleIdx].conditions.map((c, i) =>
        i === condIdx ? { ...c, [field]: value } : c,
      ),
    })

  const removeCondition = (ruleIdx: number, condIdx: number) =>
    patchRule(ruleIdx, {
      ...transitions[ruleIdx],
      conditions: transitions[ruleIdx].conditions.filter((_, i) => i !== condIdx),
    })

  return (
    <div className="flex flex-col gap-6">
      {wf.error && (
        <p className="m-0 whitespace-pre-line rounded-lg border border-danger bg-danger-surface px-3 py-2 text-body-sm text-danger">
          {wf.error}
        </p>
      )}

      {/* ── 상태(영역) ────────────────────────────────── */}
      <section className="flex flex-col gap-3">
        <div className="flex items-center gap-3">
          <div>
            <h2 className="m-0 text-title">상태</h2>
            <p className="m-0 mt-1 text-body-sm text-ink-secondary">
              보드의 열입니다. 순서대로 왼쪽부터 그려집니다. 범주는 번다운·벨로시티가
              “완료”를 판정하는 기준이라 이름을 바꿔도 집계가 흔들리지 않습니다.
            </p>
          </div>
          <span className="ml-auto font-mono text-mono-sm text-ink-muted">{states.length}개</span>
        </div>

        <div className="flex flex-col gap-1.5">
          {states.map((s, idx) => (
            <div
              key={s.id}
              className="flex items-center gap-2 rounded-lg border border-line bg-panel px-3 py-2"
            >
              <span
                className="inline-block size-2.5 shrink-0 rounded-full"
                style={{ background: color(CATEGORY_TONE[s.category]) }}
                aria-hidden="true"
              />
              <input
                aria-label={`${s.name} 이름`}
                value={s.name}
                onChange={(e) => renameState(idx, e.target.value)}
                className="w-40 rounded-md border border-transparent bg-transparent px-1.5 py-1 text-body-sm text-ink hover:border-line focus:border-accent focus:outline-none"
              />
              <code className="font-mono text-mono-sm text-ink-muted">{s.id}</code>

              <select
                aria-label={`${s.name} 범주`}
                value={s.category}
                onChange={(e) => setCategory(idx, e.target.value as StatusCategory)}
                className="ml-auto cursor-pointer rounded-md border border-line bg-card px-2 py-1 text-label text-ink focus:border-accent focus:outline-none"
              >
                {CATEGORY_OPTIONS.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </select>

              <Button
                variant="ghost"
                size="sm"
                aria-label={`${s.name} 왼쪽으로`}
                onClick={() => moveState(idx, -1)}
                disabled={idx === 0}
              >
                ←
              </Button>
              <Button
                variant="ghost"
                size="sm"
                aria-label={`${s.name} 오른쪽으로`}
                onClick={() => moveState(idx, 1)}
                disabled={idx === states.length - 1}
              >
                →
              </Button>
              <Button
                variant="ghost"
                size="sm"
                aria-label={`${s.name} 삭제`}
                onClick={() => removeState(idx)}
              >
                삭제
              </Button>
            </div>
          ))}
        </div>

        {reasons.length > 0 && (
          <ul className="m-0 flex list-none flex-col gap-1 rounded-lg border border-warning bg-warning-surface px-3 py-2 pl-3">
            {reasons.map((r) => (
              <li key={r} className="text-body-sm text-warning">
                {r}
              </li>
            ))}
          </ul>
        )}

        <div className="flex items-center gap-2">
          <Button variant="secondary" size="sm" onClick={addState}>
            + 상태 추가
          </Button>
          {dirty && (
            <>
              <Button size="sm" onClick={() => void saveStates()} disabled={reasons.length > 0}>
                저장
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setDraft(null)}>
                되돌리기
              </Button>
              <span className="text-mono-sm text-ink-muted">저장하지 않은 변경이 있습니다</span>
            </>
          )}
        </div>
      </section>

      {/* ── 전이 규칙 ─────────────────────────────────── */}
      <section className="flex flex-col gap-3 border-t border-line pt-5">
        <div className="flex items-center gap-3">
          <div>
            <h2 className="m-0 text-title">이슈 흐름</h2>
            <p className="m-0 mt-1 text-body-sm text-ink-secondary">
              어느 상태에서 어느 상태로 갈 수 있는지 정합니다. 규칙이 하나도 없으면 모든
              전이가 허용됩니다.
            </p>
          </div>
          <span className="ml-auto font-mono text-mono-sm text-ink-muted">
            {transitions.length}개 규칙
          </span>
        </div>

        {transitions.length === 0 && !addingRule && (
          <p className="m-0 rounded-lg border border-line bg-panel px-4 py-6 text-center text-body-sm text-ink-secondary">
            전이 규칙이 없습니다 — 모든 상태 전이가 허용됩니다. 규칙을 추가하면 그때부터
            허용 목록으로 동작합니다.
          </p>
        )}

        <div className="flex flex-col gap-2">
          {transitions.map((rule, idx) => (
            <div key={`${rule.from}-${rule.to}-${idx}`} className="rounded-lg border border-line bg-panel px-4 py-3">
              <div className="flex items-center gap-3">
                <div className="flex items-center gap-2">
                  <span className="rounded-md bg-inset px-2.5 py-1 text-label font-medium text-ink">
                    {statusLabel(wf.states, rule.from)}
                  </span>
                  <Icon paths={icons.chevronRight} size={14} className="text-ink-muted" />
                  <span className="rounded-md bg-inset px-2.5 py-1 text-label font-medium text-ink">
                    {statusLabel(wf.states, rule.to)}
                  </span>
                </div>
                <Button variant="ghost" size="sm" onClick={() => removeRule(idx)} className="ml-auto">
                  삭제
                </Button>
              </div>

              {rule.conditions.length > 0 && (
                <div className="mt-3 flex flex-col gap-1.5 border-t border-line pt-3">
                  <p className="m-0 text-mono-sm font-semibold uppercase tracking-[0.04em] text-ink-muted">
                    조건
                  </p>
                  {rule.conditions.map((cond, ci) => (
                    <div key={ci} className="flex items-center gap-2">
                      <select
                        aria-label="조건 필드"
                        value={cond.field}
                        onChange={(e) => updateCondition(idx, ci, 'field', e.target.value)}
                        className="rounded-md border border-line bg-card px-2 py-1 text-label text-ink"
                      >
                        {CONDITION_FIELDS.map((f) => (
                          <option key={f.value} value={f.value}>
                            {f.label}
                          </option>
                        ))}
                      </select>
                      <select
                        aria-label="조건 연산자"
                        value={cond.operator}
                        onChange={(e) => updateCondition(idx, ci, 'operator', e.target.value)}
                        className="rounded-md border border-line bg-card px-2 py-1 text-label text-ink"
                      >
                        {CONDITION_OPERATORS.map((op) => (
                          <option key={op} value={op}>
                            {CONDITION_OPERATOR_LABEL[op]}
                          </option>
                        ))}
                      </select>
                      {(cond.operator === 'eq' || cond.operator === 'neq') && (
                        <input
                          aria-label="조건 값"
                          value={cond.value ?? ''}
                          onChange={(e) => updateCondition(idx, ci, 'value', e.target.value)}
                          className="w-32 rounded-md border border-line bg-card px-2 py-1 text-label text-ink focus:border-accent focus:outline-none"
                        />
                      )}
                      <Button variant="ghost" size="sm" onClick={() => removeCondition(idx, ci)}>
                        ×
                      </Button>
                    </div>
                  ))}
                </div>
              )}

              <Button variant="ghost" size="sm" onClick={() => addCondition(idx)} className="mt-2">
                + 조건
              </Button>
            </div>
          ))}
        </div>

        {addingRule ? (
          <AddRuleForm
            states={wf.states}
            onAdd={addRule}
            onCancel={() => setAddingRule(false)}
          />
        ) : (
          <Button variant="secondary" size="sm" onClick={() => setAddingRule(true)}>
            + 전이 규칙 추가
          </Button>
        )}
      </section>
    </div>
  )
}

/** 전이 규칙 추가 폼 — 저장된 상태 집합 안에서만 고를 수 있다. */
function AddRuleForm({
  states,
  onAdd,
  onCancel,
}: {
  states: readonly WorkflowState[]
  onAdd: (rule: TransitionRule) => void
  onCancel: () => void
}) {
  const [from, setFrom] = useState(states[0]?.id ?? '')
  const [to, setTo] = useState(states[1]?.id ?? states[0]?.id ?? '')

  return (
    <div className="flex items-center gap-2 rounded-lg border border-line bg-panel px-4 py-3">
      <select
        aria-label="출발 상태"
        value={from}
        onChange={(e) => setFrom(e.target.value)}
        className="rounded-md border border-line bg-card px-2 py-1 text-label text-ink"
      >
        {states.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
          </option>
        ))}
      </select>
      <Icon paths={icons.chevronRight} size={14} className="text-ink-muted" />
      <select
        aria-label="도착 상태"
        value={to}
        onChange={(e) => setTo(e.target.value)}
        className="rounded-md border border-line bg-card px-2 py-1 text-label text-ink"
      >
        {states.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
          </option>
        ))}
      </select>
      <Button
        size="sm"
        className="ml-auto"
        disabled={!from || !to || from === to}
        onClick={() => onAdd({ from, to, conditions: [] })}
      >
        추가
      </Button>
      <Button variant="ghost" size="sm" onClick={onCancel}>
        취소
      </Button>
    </div>
  )
}
