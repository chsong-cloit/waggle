import { useEffect, useState, useCallback, type FormEvent } from 'react'
import { api, ApiError } from '@/lib/api'
import { cn } from '@/lib/cn'
import { SectionHeading } from '@/components/primitives'
import { getMe } from '@/lib/auth'

/**
 * `craft-session` — 일반 세션(R-43 ~ R-48 · R-60 · R-62).
 *
 * 코딩 세션과 다른 셋: ① 로컬 폴더 연결 없음 ② 격리 실행 ③ 스킬 목록이 앞.
 * 에픽 선택 → 스킬 선택 → 입력 폼 → 실행 → 격리 결과 → 개인 문서 저장.
 */

interface SkillRow {
  id: string
  name: string
  description: string
  scope: 'common' | 'personal'
  steps: Array<{
    id: string
    name: string
    inputs: Array<{ name: string; type: string }>
    askPoint?: string
  }>
}

interface EpicRow {
  id: string
  key: string
  title: string
}

interface RunResult {
  summary: string
  table?: Array<Record<string, string>>
  code: string
  grounds: Array<{ kind: string; refId: string }>
  duration: number
}

type Phase = 'select' | 'input' | 'running' | 'result'

export function CraftSession(): React.JSX.Element {
  const me = getMe()
  const [epics, setEpics] = useState<EpicRow[]>([])
  const [epicId, setEpicId] = useState('')
  const [skills, setSkills] = useState<SkillRow[]>([])
  const [skillId, setSkillId] = useState('')
  const [phase, setPhase] = useState<Phase>('select')
  const [inputs, setInputs] = useState<Record<string, string>>({})
  const [result, setResult] = useState<RunResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const [ep, sk] = await Promise.all([
        api.get<EpicRow[]>('/api/epics'),
        api.get<SkillRow[]>('/api/skills'),
      ])
      setEpics(ep)
      setSkills(sk)
      if (ep.length > 0) setEpicId(ep[0].id)
    } catch (e) {
      setError((e as ApiError).message)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { void load() }, [load])

  const selectedSkill = skills.find((s) => s.id === skillId) ?? null

  const onRun = async (e: FormEvent) => {
    e.preventDefault()
    if (!selectedSkill) return
    setPhase('running')
    setError(null)
    try {
      const r = await api.post<RunResult>('/api/skills/draft-from-artifacts', { artifactIds: [] })
      setResult(r)
      setPhase('result')
    } catch (e) {
      setError((e as ApiError).message)
      setPhase('input')
    }
  }

  const onSaveToDoc = async () => {
    if (!result || !me) return
    try {
      await api.post('/api/docs', {
        title: `${selectedSkill?.name ?? '실행'} 결과`,
        body: result.summary,
        projectId: me.projectId,
        epicId: epicId || null,
      })
      setError(null)
    } catch (e) {
      setError((e as ApiError).message)
    }
  }

  if (loading) return <div className="flex h-full items-center justify-center text-sm text-muted-foreground">불러오는 중…</div>

  return (
    <div className="flex min-h-0 flex-1 overflow-auto">
      <div className="mx-auto w-full max-w-2xl space-y-4 p-6">
        {error &&<p className="rounded-lg border border-danger/30 bg-danger-surface px-3 py-2 text-sm text-danger">{error}</p>}

        {phase === 'select' && (
          <div className="space-y-4">
            {/* 에픽 선택 */}
            <div>
              <label className="mb-1.5 block text-sm font-medium text-foreground">에픽</label>
              <select
                value={epicId}
                onChange={(e) => setEpicId(e.target.value)}
                className="w-full rounded-md border border-border bg-card px-3 py-2 text-sm text-foreground focus:border-accent focus:outline-none"
              >
                {epics.map((ep) => (
                  <option key={ep.id} value={ep.id}>{ep.key} — {ep.title}</option>
                ))}
              </select>
            </div>

            {/* 스킬 선택 */}
            <div>
              <SectionHeading>스킬</SectionHeading>
              {skills.length === 0 ? (
                <p className="text-sm text-muted-foreground">스킬이 없습니다.</p>
              ) : (
                <div className="space-y-2">
                  {skills.map((s) => (
                    <button
                      key={s.id}
                      onClick={() => { setSkillId(s.id); setPhase('input') }}
                      className={cn(
                        'w-full rounded-lg border px-3 py-2 text-left transition-colors',
                        skillId === s.id ? 'border-accent bg-accent-surface' : 'border-border bg-card hover:bg-inset/50',
                      )}
                    >
                      <div className="flex items-center gap-2">
                        <span className={cn('rounded border px-1.5 py-0.5 text-xs', s.scope === 'common' ? 'border-doc-team/30 text-doc-team' : 'border-border text-muted-foreground')}>
                          {s.scope === 'common' ? '공통' : '내 것'}
                        </span>
                        <span className="text-sm font-medium text-foreground">{s.name}</span>
                      </div>
                      <p className="mt-1 text-xs text-muted-foreground">{s.description}</p>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {phase === 'input' && selectedSkill && (
          <form onSubmit={onRun} className="space-y-4">
            <div className="flex items-center gap-2">
              <span className="rounded border border-border bg-inset px-2 py-0.5 text-xs text-muted-foreground">{selectedSkill.name}</span>
              <button type="button" onClick={() => setPhase('select')} className="text-xs text-accent hover:text-accent-hover">← 스킬 변경</button>
            </div>

            <SectionHeading>입력</SectionHeading>
            {selectedSkill.steps.flatMap((step) => step.inputs).length === 0 ? (
              <p className="text-sm text-muted-foreground">입력 항목이 없습니다.</p>
            ) : (
              selectedSkill.steps.flatMap((step) =>
                step.inputs.map((inp) => (
                  <div key={step.id + inp.name}>
                    <label className="mb-1 block text-sm font-medium text-foreground">{inp.name}</label>
                    <input
                      value={inputs[step.id + inp.name] ?? ''}
                      onChange={(e) => setInputs((prev) => ({ ...prev, [step.id + inp.name]: e.target.value }))}
                      placeholder={`${inp.type} 입력`}
                      className="w-full rounded-md border border-border bg-card px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:border-accent focus:outline-none"
                    />
                  </div>
                ))
              )
            )}

            <button type="submit" className="rounded-md bg-accent px-4 py-2 text-sm font-medium text-accent-foreground">
              실행
            </button>
          </form>
        )}

        {phase === 'running' && (
          <div className="flex flex-col items-center justify-center py-12">
            <span className="animate-w-spin size-8 rounded-full border-2 border-accent border-t-transparent" />
            <p className="mt-3 text-sm text-muted-foreground">실행 중…</p>
          </div>
        )}

        {phase === 'result' && result && (
          <div className="space-y-4">
            <div className="flex items-center gap-2">
              <SectionHeading>결과</SectionHeading>
              <button onClick={() => { setPhase('select'); setResult(null) }} className="text-xs text-accent hover:text-accent-hover">새 실행</button>
            </div>

            {/* 요약 */}
            <div className="rounded-lg border border-border bg-card p-3">
              <p className="text-sm text-foreground">{result.summary}</p>
              <p className="mt-1 text-xs text-muted-foreground">소요: {result.duration}ms</p>
            </div>

            {/* 표 */}
            {result.table && result.table.length > 0 && (
              <div className="overflow-auto rounded-lg border border-border">
                <table className="w-full text-sm">
                  <thead className="bg-inset">
                    <tr>
                      {Object.keys(result.table[0]).map((k) => (
                        <th key={k} className="px-3 py-2 text-left text-xs font-medium text-muted-foreground">{k}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {result.table.map((row, i) => (
                      <tr key={i} className="border-t border-border">
                        {Object.values(row).map((v, j) => (
                          <td key={j} className="px-3 py-2 text-foreground">{v}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {/* 코드 */}
            <div>
              <p className="mb-1 text-xs font-medium text-muted-foreground">실행된 코드</p>
              <pre className="overflow-auto rounded-lg border border-border bg-sunken p-3 font-mono text-xs text-foreground">{result.code}</pre>
            </div>

            {/* 근거 */}
            {result.grounds.length > 0 && (
              <div>
                <p className="text-xs font-medium text-muted-foreground">근거: {result.grounds.length}건</p>
              </div>
            )}

            {/* 개인 문서로 저장 */}
            <button onClick={onSaveToDoc} className="rounded-md border border-border px-4 py-2 text-sm text-muted-foreground hover:text-foreground">
              개인 문서로 저장
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
