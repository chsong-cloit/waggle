import { useEffect, useState, useCallback } from 'react'
import { api, ApiError } from '@/lib/api'
import { SectionHeading } from '@/components/primitives'

/**
 * `admin` — 공통 스킬(R-53).
 *
 * 관리자만 — 배포 후보 목록 · «전원에게 배포» · 배포 항목 «내리기».
 * 팀·AI·모델·계정·역할 설정은 전부 없다 — 서버 구축 시점에 고정.
 */

interface SkillRow {
  id: string
  name: string
  description: string
  scope: 'common' | 'personal'
  version: number
  runCount: number
}

export function Admin(): React.JSX.Element {
  const [skills, setSkills] = useState<SkillRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [action, setAction] = useState<string | null>(null)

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

  // 배포 후보 — 개인 스킬 중 아직 공통이 아닌 것
  const candidates = skills.filter((s) => s.scope === 'personal')
  // 배포된 공통 스킬
  const deployed = skills.filter((s) => s.scope === 'common')

  const onDeploy = async (id: string) => {
    setAction(id)
    try {
      await api.post(`/api/skills/${id}/publish`)
      void load()
    } catch (e) {
      setError((e as ApiError).message)
    } finally {
      setAction(null)
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-auto">
      <div className="mx-auto w-full max-w-2xl space-y-6 p-6">
        {error &&<p className="rounded-lg border border-danger/30 bg-danger-surface px-3 py-2 text-sm text-danger">{error}</p>}

        {/* 배포 후보 */}
        <div>
          <SectionHeading>배포 후보 ({candidates.length})</SectionHeading>
          {loading && <p className="text-sm text-muted-foreground">불러오는 중…</p>}
          {candidates.length === 0 && !loading ? (
            <p className="text-sm text-muted-foreground">배포할 스킬이 없습니다.</p>
          ) : (
            <div className="space-y-2">
              {candidates.map((s) => (
                <div key={s.id} className="flex items-center gap-2 rounded-lg border border-border bg-card px-3 py-2">
                  <div className="flex-1">
                    <p className="text-sm font-medium text-foreground">{s.name}</p>
                    <p className="text-xs text-muted-foreground">{s.description}</p>
                    <p className="text-xs text-muted-foreground">실행 {s.runCount}회 · v{s.version}</p>
                  </div>
                  <button
                    onClick={() => onDeploy(s.id)}
                    disabled={action === s.id}
                    className="rounded-md bg-accent px-3 py-1.5 text-sm font-medium text-accent-foreground disabled:opacity-50"
                  >
                    {action === s.id ? '배포 중…' : '전원에게 배포'}
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* 배포된 스킬 */}
        <div>
          <SectionHeading>배포됨 ({deployed.length})</SectionHeading>
          {deployed.length === 0 ? (
            <p className="text-sm text-muted-foreground">배포된 공통 스킬이 없습니다.</p>
          ) : (
            <div className="space-y-2">
              {deployed.map((s) => (
                <div key={s.id} className="flex items-center gap-2 rounded-lg border border-border bg-card px-3 py-2">
                  <div className="flex-1">
                    <p className="text-sm font-medium text-foreground">{s.name}</p>
                    <p className="text-xs text-muted-foreground">실행 {s.runCount}회 · v{s.version}</p>
                  </div>
                  <span className="rounded border border-success/30 bg-success-surface px-2 py-0.5 text-xs text-success">배포됨</span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* 안내 */}
        <p className="rounded-lg border border-border bg-inset px-3 py-2 text-xs text-muted-foreground">
          공통 배포는 관리자만 합니다. 잘못된 절차가 전원에게 퍼지면 산출물이 전부 같은 방향으로 틀어집니다.
        </p>
      </div>
    </div>
  )
}
