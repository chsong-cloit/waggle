import { useEffect, useState } from 'react'
import type { Session } from '@/lib/auth'
import type { ProjectCodingConfig } from '@waggle/contracts'
import { api } from '@/lib/api'
import { useActiveProjectId } from '@/lib/project'
import { desktop } from '@waggle/contracts/desktop'

/**
 * 프로젝트 설정 화면 — 코딩 환경 영구 설정.
 * 한 번 설정하면 모든 코딩 세션에 자동 적용된다.
 */
export function Settings({ session: _session }: { session: Session }) {
  const projectId = useActiveProjectId()
  const [config, setConfig] = useState<ProjectCodingConfig | null>(null)
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)

  // 활성 프로젝트 ID로 설정 로드
  useEffect(() => {
    if (!projectId) return
    void loadConfig(projectId)
  }, [projectId])

  const loadConfig = async (pid: string) => {
    try {
      const c = await api.get<ProjectCodingConfig>(`/api/projects/${pid}/coding-config`)
      setConfig(c)
    } catch {
      // 설정이 없으면 기본값으로 생성
      const c = await api.put<ProjectCodingConfig>(`/api/projects/${pid}/coding-config`, {})
      setConfig(c)
    }
  }

  const update = async (patch: Partial<ProjectCodingConfig>) => {
    if (!projectId) return
    setSaving(true)
    try {
      const updated = await api.put<ProjectCodingConfig>(`/api/projects/${projectId}/coding-config`, patch)
      setConfig(updated)
      setSaved(true)
      setTimeout(() => setSaved(false), 2000)
    } catch (e) {
      console.error('설정 저장 실패:', e)
    } finally {
      setSaving(false)
    }
  }

  const connectLocal = async () => {
    const bridge = desktop()
    if (!bridge) return
    const result = await bridge.selectWorkdir()
    if (result) void update({ localWorkdir: result })
  }

  if (!config) {
    return <div className="flex h-full items-center justify-center text-[13px] text-ink-muted">불러오는 중…</div>
  }

  return (
    <div className="mx-auto max-w-[640px] px-6 py-8">
      <h1 className="mb-1 text-[20px] font-bold text-ink">프로젝트 설정</h1>
      <p className="mb-6 text-[13px] text-ink-muted">한 번 설정하면 모든 코딩 세션에 자동 적용됩니다.</p>

      {/* 로컬 프로젝트 경로 */}
      <section className="mb-6 rounded-xl border border-line bg-card px-4 py-4">
        <h2 className="mb-3 text-[14px] font-bold text-ink">로컬 프로젝트</h2>
        <div className="flex items-center gap-2">
          <code className="flex-1 truncate rounded-md bg-inset px-3 py-2 font-mono text-[12px] text-ink-muted">
            {config.localWorkdir ?? '연결되지 않음'}
          </code>
          <button
            className="rounded-lg bg-accent px-3 py-2 text-[12px] font-bold text-white"
            onClick={() => void connectLocal()}
          >
            폴더 선택
          </button>
        </div>
        {config.brokerUrl && (
          <p className="mt-2 font-mono text-[11px] text-ink-muted/60">브로커: {config.brokerUrl}</p>
        )}
      </section>

      {/* 승인 모드 */}
      <section className="mb-6 rounded-xl border border-line bg-card px-4 py-4">
        <h2 className="mb-3 text-[14px] font-bold text-ink">승인 모드</h2>
        <div className="flex flex-col gap-2">
          <label className="flex items-center gap-2 text-[13px] text-ink">
            <input
              type="radio"
              name="approvalMode"
              checked={config.approvalMode === 'smart'}
              onChange={() => void update({ approvalMode: 'smart' })}
            />
            <span><b>smart</b> — 보조 LLM이 위험도 평가 후 자동 승인/거부</span>
          </label>
          <label className="flex items-center gap-2 text-[13px] text-ink">
            <input
              type="radio"
              name="approvalMode"
              checked={config.approvalMode === 'manual'}
              onChange={() => void update({ approvalMode: 'manual' })}
            />
            <span><b>manual</b> — 모든 쓰기·실행에 승인 필요</span>
          </label>
          <label className="flex items-center gap-2 text-[13px] text-ink">
            <input
              type="radio"
              name="approvalMode"
              checked={config.approvalMode === 'off'}
              onChange={() => void update({ approvalMode: 'off' })}
            />
            <span><b>off</b> — 승인 없이 자율 실행 (위험 명령은 항상 승인)</span>
          </label>
        </div>
        <label className="mt-3 flex items-center gap-2 text-[13px] text-ink">
          <input
            type="checkbox"
            checked={config.autoApproved}
            onChange={(e) => void update({ autoApproved: e.target.checked })}
          />
          자율 코딩 — 승인 생략
        </label>
      </section>

      {/* 모델 파라미터 */}
      <section className="mb-6 rounded-xl border border-line bg-card px-4 py-4">
        <h2 className="mb-3 text-[14px] font-bold text-ink">모델 파라미터</h2>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="mb-1 block text-[11px] text-ink-muted">effort (추론 강도)</label>
            <select
              value={config.effort ?? 'medium'}
              onChange={(e) => void update({ effort: e.target.value as 'low' | 'medium' | 'high' })}
              className="w-full rounded-md border border-line bg-inset px-2 py-1.5 font-mono text-[12px] text-ink"
            >
              <option value="low">low</option>
              <option value="medium">medium</option>
              <option value="high">high</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-[11px] text-ink-muted">temperature</label>
            <input
              type="number"
              step="0.1"
              min="0"
              max="2"
              value={config.temperature ?? ''}
              onChange={(e) => void update({ temperature: e.target.value ? Number(e.target.value) : null })}
              className="w-full rounded-md border border-line bg-inset px-2 py-1.5 font-mono text-[12px] text-ink"
            />
          </div>
          <div>
            <label className="mb-1 block text-[11px] text-ink-muted">max_tokens</label>
            <input
              type="number"
              step="256"
              min="1"
              max="128000"
              value={config.maxTokens ?? ''}
              onChange={(e) => void update({ maxTokens: e.target.value ? Number(e.target.value) : null })}
              className="w-full rounded-md border border-line bg-inset px-2 py-1.5 font-mono text-[12px] text-ink"
            />
          </div>
          <div>
            <label className="mb-1 block text-[11px] text-ink-muted">top_p</label>
            <input
              type="number"
              step="0.05"
              min="0"
              max="1"
              value={config.topP ?? ''}
              onChange={(e) => void update({ topP: e.target.value ? Number(e.target.value) : null })}
              className="w-full rounded-md border border-line bg-inset px-2 py-1.5 font-mono text-[12px] text-ink"
            />
          </div>
          <div>
            <label className="mb-1 block text-[11px] text-ink-muted">top_k</label>
            <input
              type="number"
              step="1"
              min="1"
              value={config.topK ?? ''}
              onChange={(e) => void update({ topK: e.target.value ? Number(e.target.value) : null })}
              className="w-full rounded-md border border-line bg-inset px-2 py-1.5 font-mono text-[12px] text-ink"
            />
          </div>
          <div>
            <label className="mb-1 block text-[11px] text-ink-muted">repetition_penalty</label>
            <input
              type="number"
              step="0.1"
              min="0"
              max="2"
              value={config.repetitionPenalty ?? ''}
              onChange={(e) => void update({ repetitionPenalty: e.target.value ? Number(e.target.value) : null })}
              className="w-full rounded-md border border-line bg-inset px-2 py-1.5 font-mono text-[12px] text-ink"
            />
          </div>
        </div>
      </section>

      {/* 시스템 프롬프트 */}
      <section className="mb-6 rounded-xl border border-line bg-card px-4 py-4">
        <h2 className="mb-3 text-[14px] font-bold text-ink">시스템 프롬프트</h2>
        <textarea
          rows={4}
          value={config.systemPrompt}
          onChange={(e) => void update({ systemPrompt: e.target.value })}
          placeholder="프로젝트 특화 지침 — 코딩 컨벤션, 아키텍처 규칙 등"
          className="w-full resize-none rounded-md border border-line bg-inset px-3 py-2 text-[13px] text-ink outline-none focus:border-accent"
        />
        <label className="mt-3 flex items-center gap-2 text-[13px] text-ink">
          <input
            type="checkbox"
            checked={config.autoContext}
            onChange={(e) => void update({ autoContext: e.target.checked })}
          />
          세션 시작 시 자동 컨텍스트 수집 (git status, 트리, AGENTS.md)
        </label>
      </section>

      {/* 저장 상태 */}
      <div className="flex items-center gap-2">
        {saving && <span className="text-[12px] text-ink-muted">저장 중…</span>}
        {saved && <span className="text-[12px] text-success">저장됨</span>}
      </div>
    </div>
  )
}
