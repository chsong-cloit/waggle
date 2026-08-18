import { useEffect, useState } from 'react'
import type { Run } from '@waggle/contracts'
import { Button } from '@/components/button'
import { DocStatusBadge } from '@/components/doc-status-badge'
import { SkillRunCard } from '@/components/skill-run-card'
import { useSkills } from '@/lib/use-skills'
import { cn } from '@/lib/cn'

/** params 스펙 — contracts ParamSpec 의 UI 표시용 필드 포함. */
interface ParamSpec {
  type: string
  required?: boolean
  default?: unknown
  enum?: unknown[]
  items?: { type?: string; enum?: unknown[] }
  /** UI 폼 라벨 — 없으면 params 키를 그대로 쓴다. */
  label?: string
  /** UI 폼 도움말 — 필드 아래 부 설명. */
  help?: string
  /** UI 입력 placeholder. */
  placeholder?: string
}

/** 스텝 미리보기 — manifest.steps 의 화이트리스트 필드. */
interface StepPreview {
  id: string
  kind: string
  persona?: string
  as?: string
  action?: string
  prompt?: string
  rules?: string[]
}

const STEP_KIND_LABEL: Record<string, string> = {
  step: '실행',
  fanout: '분할',
  verify: '검증',
  approval: '승인',
  input: '질문',
}

/**
 * 스킬 런처 — "스킬로 생성" (Story 14.2).
 *
 * 문서 허브에서 스킬을 고르고 params를 채워 실행한다.
 * 스킬이 선언한 스텝 트리가 잡 레일에서 실행되고 보드·문서 허브 사용이 막히지 않는다(NFR-2).
 * skill-run-card가 단계별 진행을 job-status-chip과 함께 보여준다.
 */
export function SkillLauncher({ onClose }: { onClose: () => void }) {
  const { skills, manifest, running, loadManifest, run, cancel, retry } = useSkills()
  const [selected, setSelected] = useState<string | null>(null)
  const [params, setParams] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<Run | null>(null)

  useEffect(() => {
    if (selected) void loadManifest(selected)
  }, [selected, loadManifest])

  const paramSpecs = manifest?.params as Record<string, ParamSpec> | null
  const stepPreviews = (manifest?.steps as StepPreview[] | undefined) ?? []

  const handleSubmit = async () => {
    if (!selected) return
    setBusy(true)
    setError(null)
    // 문자열 입력을 params 타입에 맞게 변환
    const typed: Record<string, unknown> = {}
    if (paramSpecs) {
      for (const [key, spec] of Object.entries(paramSpecs)) {
        const raw = params[key] ?? ''
        if (raw === '' && spec.default !== undefined) continue
        if (spec.type === 'number') typed[key] = Number(raw)
        else if (spec.type === 'boolean') typed[key] = raw === 'true'
        else if (spec.type === 'array') typed[key] = raw.split(',').map((s) => s.trim()).filter(Boolean)
        else typed[key] = raw
      }
    }
    const res = await run(selected, typed)
    setBusy(false)
    if (res) {
      setResult(res)
    } else {
      setError('실행에 실패했습니다')
    }
  }

  // 실행 완료 후 — skill-run-card 표시
  if (result || running) {
    const runData = result ?? running!
    return (
      <div className="flex flex-col gap-3 rounded-lg border border-line bg-panel p-4">
        <div className="flex items-center justify-between">
          <h3 className="m-0 text-body-sm font-semibold text-ink">스킬 실행</h3>
          <button
            type="button"
            onClick={onClose}
            className="text-label text-ink-muted hover:text-ink"
          >
            닫기
          </button>
        </div>
        <SkillRunCard
          run={runData}
          busy={busy}
          onCancel={() => { void cancel(runData.id) }}
          onRetry={() => { void retry(runData.id) }}
        />
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-3 rounded-lg border border-line bg-panel p-4">
      <div className="flex items-center justify-between">
        <h3 className="m-0 text-body-sm font-semibold text-ink">스킬로 생성</h3>
        <button
          type="button"
          onClick={onClose}
          className="text-label text-ink-muted hover:text-ink"
        >
          닫기
        </button>
      </div>

      {skills.length === 0 ? (
        <p className="m-0 text-body-sm text-ink-secondary">사용 가능한 스킬이 없습니다.</p>
      ) : (
        <>
          {/* 1단계: 스킬 선택 */}
          <div className="flex flex-col gap-px overflow-hidden rounded-md border border-line bg-line">
            {skills.map((s) => (
              <button
                key={s.name}
                type="button"
                onClick={() => { setSelected(s.name); setResult(null); setParams({}) }}
                className={cn(
                  'flex cursor-pointer flex-col gap-0.5 bg-panel px-3 py-2.5 text-left hover:bg-card',
                  selected === s.name && 'ring-1 ring-accent',
                )}
              >
                <div className="flex items-center gap-2">
                  <span className="font-mono text-mono-sm font-medium text-ink">{s.name}</span>
                  <DocStatusBadge
                    grade={
                      s.status === 'builtin' ? 'team'
                        : s.status === 'team' ? 'team'
                        : s.status === 'in_review' ? 'review'
                        : 'draft'
                    }
                  />
                </div>
                <span className="text-label text-ink-secondary">{s.description}</span>
                {s.allowedTools.length > 0 && (
                  <span className="font-mono text-mono-sm text-ink-muted">
                    도구: {s.allowedTools.join(', ')}
                  </span>
                )}
              </button>
            ))}
          </div>

          {/* 스텝 트리 미리보기 — 스킬 선택 시 이 스킬이 거칠 단계를 보여준다 */}
          {selected && stepPreviews.length > 0 && (
            <div className="flex flex-col gap-1.5 rounded-md border border-line bg-inset px-3 py-2.5">
              <span className="text-label font-semibold uppercase tracking-[0.06em] text-ink-muted">
                실행 단계
              </span>
              <ol className="flex flex-col gap-px">
                {stepPreviews.map((step, i) => (
                  <li key={step.id} className="flex items-center gap-2 text-label text-ink">
                    <span className="flex size-4.5 flex-none items-center justify-center rounded-sm bg-card font-mono text-mono-sm text-ink-muted">
                      {i + 1}
                    </span>
                    <span className="font-medium">{STEP_KIND_LABEL[step.kind] ?? step.kind}</span>
                    <span className="font-mono text-mono-sm text-ink-muted">{step.id}</span>
                    {step.as && (
                      <span className="text-ink-muted">→ {step.as}</span>
                    )}
                    {step.action && (
                      <span className="text-ink-muted">· {step.action}</span>
                    )}
                  </li>
                ))}
              </ol>
            </div>
          )}

          {/* 2단계: params 폼 */}
          {selected && paramSpecs && Object.keys(paramSpecs).length > 0 && (
            <div className="flex flex-col gap-2.5">
              <span className="text-label font-semibold uppercase tracking-[0.06em] text-ink-muted">매개변수</span>
              {Object.entries(paramSpecs).map(([key, spec]) => (
                <div key={key} className="flex flex-col gap-1">
                  <label htmlFor={`param-${key}`} className="text-label font-medium text-ink">
                    {/* label이 있으면 우선 표시, 없으면 params 키 fallback */}
                    {spec.label ?? key}
                    {spec.required && <span className="text-danger"> *</span>}
                    <span className="ml-1.5 text-ink-muted">{spec.type}</span>
                  </label>
                  {spec.enum ? (
                    <select
                      id={`param-${key}`}
                      value={params[key] ?? ''}
                      onChange={(e) => setParams((p) => ({ ...p, [key]: e.target.value }))}
                      className="rounded-md border border-line bg-card px-2.5 py-1.5 text-body-sm text-ink outline-none focus:border-accent"
                    >
                      <option value="">선택…</option>
                      {spec.enum.map((v) => (
                        <option key={String(v)} value={String(v)}>{String(v)}</option>
                      ))}
                    </select>
                  ) : (
                    <input
                      id={`param-${key}`}
                      type={spec.type === 'number' ? 'number' : spec.type === 'array' ? 'text' : 'text'}
                      placeholder={spec.placeholder ?? (spec.default !== undefined ? String(spec.default) : '')}
                      value={params[key] ?? ''}
                      onChange={(e) => setParams((p) => ({ ...p, [key]: e.target.value }))}
                      className="rounded-md border border-line bg-card px-2.5 py-1.5 text-body-sm text-ink outline-none focus:border-accent"
                    />
                  )}
                  {/* 도움말 — 필드 아래 부 설명 */}
                  {spec.help && (
                    <p className="m-0 text-label text-ink-muted">{spec.help}</p>
                  )}
                </div>
              ))}
            </div>
          )}

          {/* 에러 */}
          {error && (
            <div role="alert" className="rounded-md border border-line bg-danger-surface px-3 py-2 text-body-sm text-danger">
              {error}
            </div>
          )}

          {/* 실행 버튼 */}
          <Button
            variant="primary"
            aria-disabled={!selected || busy}
            onClick={() => void handleSubmit()}
          >
            {busy ? '실행 중…' : '실행'}
          </Button>
        </>
      )}
    </div>
  )
}
