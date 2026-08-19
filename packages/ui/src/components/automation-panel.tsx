import { useEffect, useState } from 'react'
import type { AutomationActionType, AutomationExecution, AutomationRule, AutomationRuleDraft, CreateAutomationRule, TriggerType } from '@waggle/contracts'
import { Button } from '@/components/button'
import { cn } from '@/lib/cn'
import {
  AUTOMATION_ACTION_LABEL,
  TRIGGER_LABEL,
  useAutomation,
} from '@/lib/use-automation'
import { useMyPermissions } from '@/lib/use-permissions'

const TRIGGERS = Object.keys(TRIGGER_LABEL) as TriggerType[]
const ACTIONS = Object.keys(AUTOMATION_ACTION_LABEL) as AutomationActionType[]

/**
 * FR-34: 자동화 규칙 패널 — 트리거·조건·액션.
 *
 * 보드 화면에서 "자동화" 버튼으로 열린다. 규칙 목록, 생성 폼, 토글, 실행 이력을 제공한다.
 * AI 초안 규칙은 사람이 활성화해야 한다 — draft 표시와 함께 비활성 상태로 표시된다.
 */
export function AutomationPanel({ onClose }: { onClose: () => void }) {
  const automation = useAutomation()
  const perms = useMyPermissions()
  const canManage = perms.can('automation_manage')
  const [showForm, setShowForm] = useState(false)
  const [expandedRule, setExpandedRule] = useState<string | null>(null)

  return (
    <div className="flex flex-col gap-4 rounded-lg border border-line bg-panel p-4">
      <div className="flex items-center gap-2">
        <h2 className="m-0 text-heading-sm">자동화 규칙</h2>
        <span className="font-mono text-mono-sm text-ink-muted">
          {automation.rules.length}개
        </span>
        {canManage && (
          <Button
            variant="outline"
            size="sm"
            className="ml-auto"
            onClick={() => setShowForm(!showForm)}
          >
            {showForm ? '취소' : '+ 규칙 추가'}
          </Button>
        )}
        <Button variant="ghost" size="sm" className={canManage ? '' : 'ml-auto'} onClick={onClose}>
          닫기
        </Button>
      </div>

      <p className="m-0 text-body-sm text-ink-secondary">
        트리거(이벤트)가 발생하면 조건을 검사하고 액션을 수행합니다.
        AI가 제안한 규칙은 검토 후 활성화해야 합니다.
      </p>

      {showForm && (
        <RuleForm
          onCreate={async (input) => {
            await automation.createRule(input)
            setShowForm(false)
          }}
          onCancel={() => setShowForm(false)}
          onDraft={automation.draftRule}
        />

      )}

      {automation.loading ? (
        <p className="m-0 text-body-sm text-ink-muted">불러오는 중…</p>
      ) : automation.rules.length === 0 ? (
        <p className="m-0 rounded-md border border-dashed border-line bg-card px-4 py-6 text-center text-body-sm text-ink-secondary">
          자동화 규칙이 없습니다. "규칙 추가"로 만들어 보세요.
        </p>
      ) : (
        <div className="flex flex-col gap-px overflow-hidden rounded-lg border border-line bg-line">
          {automation.rules.map((rule) => (
            <RuleRow
              key={rule.id}
              rule={rule}
              expanded={expandedRule === rule.id}
              onToggleExpand={() =>
                setExpandedRule(expandedRule === rule.id ? null : rule.id)
              }
              onToggle={(enabled) => automation.toggleRule(rule.id, enabled)}
              loadExecutions={automation.loadExecutions}
              canManage={canManage}
            />
          ))}
        </div>
      )}

      {automation.offline && (
        <p className="m-0 text-mono-sm text-ink-muted">서버에 연결할 수 없습니다. 나중에 다시 시도하세요.</p>
      )}
    </div>
  )
}

/** 규칙 행 — 토글, 조건·액션 요약, 실행 이력 펼치기. */
function RuleRow({
  rule,
  expanded,
  onToggleExpand,
  onToggle,
  loadExecutions,
  canManage,
}: {
  rule: AutomationRule
  expanded: boolean
  onToggleExpand: () => void
  onToggle: (enabled: boolean) => void
  loadExecutions: (ruleId: string) => Promise<AutomationExecution[]>
  canManage: boolean
}) {
  const [executions, setExecutions] = useState<AutomationExecution[]>([])
  const [loadingHistory, setLoadingHistory] = useState(false)

  useEffect(() => {
    if (!expanded) return
    let cancelled = false
    setLoadingHistory(true)
    void loadExecutions(rule.id).then((rows) => {
      if (!cancelled) {
        setExecutions(rows)
        setLoadingHistory(false)
      }
    })
    return () => {
      cancelled = true
    }
  }, [expanded, rule.id, loadExecutions])

  return (
    <div className="flex flex-col bg-panel">
      <div className="flex flex-wrap items-center gap-3 px-3.5 py-3">
        {/* 토글 스위치 — 관리 권한자만 조작할 수 있다(권한 없으면 상태 표시만). */}
        <button
          type="button"
          role="switch"
          aria-checked={rule.enabled}
          aria-label={`${rule.name} ${rule.enabled ? '비활성화' : '활성화'}`}
          disabled={!canManage}
          onClick={() => canManage && onToggle(!rule.enabled)}
          className={cn(
            'relative h-5 w-9 flex-none rounded-full transition-colors',
            canManage ? 'cursor-pointer' : 'cursor-not-allowed opacity-60',
            rule.enabled ? 'bg-accent' : 'bg-inset',
          )}
        >
          <span
            className={cn(
              'absolute top-0.5 h-4 w-4 rounded-full bg-white shadow-sm transition-transform',
              rule.enabled ? 'left-[18px]' : 'left-0.5',
            )}
          />
        </button>

        <span className="min-w-0 flex-1 text-body-sm font-medium text-ink">
          {rule.name}
          {rule.draft && (
            <span className="ml-2 rounded-sm bg-warning-surface px-1.5 py-px text-[0.625rem] font-semibold text-warning">
              AI 초안
            </span>
          )}
        </span>

        <span className="text-mono-sm text-ink-secondary">
          {TRIGGER_LABEL[rule.trigger]} → {AUTOMATION_ACTION_LABEL[rule.action]}
        </span>

        {rule.conditions.length > 0 && (
          <span className="text-mono-sm text-ink-muted">
            조건 {rule.conditions.length}개
          </span>
        )}

        <button
          type="button"
          onClick={onToggleExpand}
          className="cursor-pointer text-label text-ink-muted hover:text-ink"
        >
          {expanded ? '숨기기' : '이력'}
        </button>
      </div>

      {expanded && (
        <div className="border-t border-line bg-card px-3.5 py-3">
          {loadingHistory ? (
            <p className="m-0 text-mono-sm text-ink-muted">이력을 불러오는 중…</p>
          ) : executions.length === 0 ? (
            <p className="m-0 text-mono-sm text-ink-muted">실행 이력이 없습니다.</p>
          ) : (
            <div className="flex flex-col gap-1.5">
              {executions.map((exec) => (
                <div
                  key={exec.id}
                  className="flex flex-wrap items-center gap-2 rounded-md border border-line bg-panel px-2.5 py-1.5"
                >
                  <span
                    className={cn(
                      'rounded-sm px-1.5 py-px text-[0.625rem] font-semibold',
                      exec.state === 'done'
                        ? 'bg-success-surface text-success'
                        : exec.state === 'failed'
                          ? 'bg-danger-surface text-danger'
                          : 'bg-inset text-ink-secondary',
                    )}
                  >
                    {exec.state === 'done' ? '완료' : exec.state === 'failed' ? '실패' : exec.state === 'running' ? '실행 중' : '대기'}
                  </span>
                  {exec.gatePassed && (
                    <span className="text-[0.625rem] text-ink-muted">게이트 통과</span>
                  )}
                  {exec.result && (
                    <span className="truncate text-mono-sm text-ink-secondary" title={exec.result}>
                      {exec.result}
                    </span>
                  )}
                  <span className="ml-auto font-mono text-mono-sm text-ink-muted">
                    {new Date(exec.createdAt).toLocaleString('ko-KR')}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

/** 규칙 생성 폼 — 이름, 트리거, 액션, 액션 파라미터. */
function RuleForm({
  onCreate,
  onCancel,
  onDraft,
}: {
  onCreate: (input: Omit<CreateAutomationRule, 'projectId'>) => Promise<void>
  onCancel: () => void
  onDraft: (
    description: string,
  ) => Promise<{ rule: AutomationRuleDraft | null; raw: string } | null>
}) {
  const [name, setName] = useState('')
  const [trigger, setTrigger] = useState<TriggerType>('item_created')
  const [action, setAction] = useState<AutomationActionType>('send_notification')
  const [actionParamKey, setActionParamKey] = useState('')
  const [actionParamValue, setActionParamValue] = useState('')
  const [actionParams, setActionParams] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [nlText, setNlText] = useState('')
  const [nlBusy, setNlBusy] = useState(false)
  const [nlError, setNlError] = useState<string | null>(null)

  // 자연어 → 초안. 파싱된 규칙이 오면 폼을 채운다(사람이 검토·확정한다).
  const applyDraft = async () => {
    const desc = nlText.trim()
    if (!desc) return
    setNlBusy(true)
    setNlError(null)
    try {
      const result = await onDraft(desc)
      if (result?.rule) {
        setName(result.rule.name)
        setTrigger(result.rule.trigger)
        setAction(result.rule.action)
        setActionParams(result.rule.actionParams)
      } else {
        setNlError('설명을 규칙으로 옮기지 못했습니다. 아래에서 직접 채워 주세요.')
      }
    } catch {
      setNlError('초안 생성에 실패했습니다.')
    } finally {
      setNlBusy(false)
    }
  }

  const addParam = () => {
    const k = actionParamKey.trim()
    const v = actionParamValue.trim()
    if (!k) return
    setActionParams({ ...actionParams, [k]: v })
    setActionParamKey('')
    setActionParamValue('')
  }

  const removeParam = (k: string) => {
    const next = { ...actionParams }
    delete next[k]
    setActionParams(next)
  }

  const submit = async () => {
    const n = name.trim()
    if (!n) return
    setBusy(true)
    try {
      await onCreate({ name: n, trigger, conditions: [], action, actionParams, enabled: true })
    } finally {
      setBusy(false)
    }
  }

  // 액션별 추천 파라미터 키
  const paramHint: Record<AutomationActionType, string> = {
    transition: 'status (예: in_progress)',
    assign: 'userId',
    add_label: 'label',
    send_notification: 'message',
    set_points: 'points',
  }

  return (
    <div className="flex flex-col gap-3 rounded-md border border-line bg-card p-3">
      <h3 className="m-0 text-label font-semibold text-ink-secondary">새 규칙</h3>

      {/* 자연어 → 규칙 초안 (AI) */}
      <div className="flex flex-col gap-1.5 rounded-md border border-line bg-panel p-2.5">
        <span className="text-label text-ink-muted">
          자연어로 설명하면 AI가 아래 폼을 채웁니다 (검토 후 저장).
        </span>
        <div className="flex items-center gap-2">
          <input
            aria-label="자연어 규칙 설명"
            value={nlText}
            onChange={(e) => setNlText(e.target.value)}
            placeholder="예: 버그가 생성되면 라벨 triage 를 붙여줘"
            className="min-w-0 flex-1 rounded-md border border-line bg-canvas px-2.5 py-1.5 text-body-sm text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none"
          />
          <Button
            variant="outline"
            size="sm"
            disabled={nlBusy || !nlText.trim()}
            onClick={() => void applyDraft()}
          >
            {nlBusy ? '작성 중…' : 'AI 초안'}
          </Button>
        </div>
        {nlError && <span className="text-label text-danger">{nlError}</span>}
      </div>

      <input
        aria-label="규칙 이름"
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder="규칙 이름 (예: 담당자 배정 시 워처 추가)"
        className="rounded-md border border-line bg-panel px-2.5 py-1.5 text-body-sm text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none"
      />

      <div className="flex flex-wrap gap-3">
        <label className="flex flex-col gap-1">
          <span className="text-label text-ink-muted">트리거</span>
          <select
            aria-label="트리거 종류"
            value={trigger}
            onChange={(e) => setTrigger(e.target.value as TriggerType)}
            className="cursor-pointer rounded-md border border-line bg-panel px-2 py-1.5 text-body-sm text-ink focus:border-accent focus:outline-none"
          >
            {TRIGGERS.map((t) => (
              <option key={t} value={t}>
                {TRIGGER_LABEL[t]}
              </option>
            ))}
          </select>
        </label>

        <label className="flex flex-col gap-1">
          <span className="text-label text-ink-muted">액션</span>
          <select
            aria-label="액션 종류"
            value={action}
            onChange={(e) => setAction(e.target.value as AutomationActionType)}
            className="cursor-pointer rounded-md border border-line bg-panel px-2 py-1.5 text-body-sm text-ink focus:border-accent focus:outline-none"
          >
            {ACTIONS.map((a) => (
              <option key={a} value={a}>
                {AUTOMATION_ACTION_LABEL[a]}
              </option>
            ))}
          </select>
        </label>
      </div>

      {/* 액션 파라미터 */}
      <div className="flex flex-col gap-1.5">
        <span className="text-label text-ink-muted">
          액션 파라미터 (추천 키: <span className="font-mono">{paramHint[action]}</span>)
        </span>
        {Object.entries(actionParams).length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {Object.entries(actionParams).map(([k, v]) => (
              <span
                key={k}
                className="inline-flex items-center gap-1 rounded-md border border-line bg-panel px-2 py-0.5 text-label text-ink-secondary"
              >
                <span className="font-mono">{k}</span>
                <span className="text-ink-muted">=</span>
                <span>{v}</span>
                <button
                  type="button"
                  onClick={() => removeParam(k)}
                  className="cursor-pointer text-ink-muted hover:text-danger"
                >
                  ✕
                </button>
              </span>
            ))}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-1.5">
          <input
            aria-label="파라미터 키"
            value={actionParamKey}
            onChange={(e) => setActionParamKey(e.target.value)}
            placeholder="키"
            className="w-28 rounded-md border border-line bg-panel px-2 py-1 text-label text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none"
          />
          <input
            aria-label="파라미터 값"
            value={actionParamValue}
            onChange={(e) => setActionParamValue(e.target.value)}
            placeholder="값"
            className="w-40 rounded-md border border-line bg-panel px-2 py-1 text-label text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none"
          />
          <Button variant="outline" size="sm" onClick={addParam} aria-disabled={!actionParamKey.trim()}>
            + 추가
          </Button>
        </div>
      </div>

      <div className="flex items-center gap-2">
        <Button variant="primary" size="sm" onClick={() => void submit()} aria-disabled={!name.trim() || busy}>
          생성
        </Button>
        <Button variant="ghost" size="sm" onClick={onCancel}>
          취소
        </Button>
      </div>
    </div>
  )
}
