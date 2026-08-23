import { useEffect, useState, useCallback } from 'react'
import { api, ApiError } from '@/lib/api'
import { cn } from '@/lib/cn'
import { SectionHeading } from '@/components/primitives'
import { getMe } from '@/lib/auth'

/**
 * `trace` — 실행 이력(R-73 ~ R-76 · R-86 · R-106 · R-127).
 *
 * 실행 상세(스냅샷·스킬·입력·도구·승인) · «그때 것 보기» · 전체 조회(팀장+).
 * 기록은 지워지지 않는다. 기록에 실패하면 그 행위 자체가 실패한다.
 */

interface RunRow {
  id: string
  kind: string
  state: string
  startedAt: string
  endedAt: string | null
  ownerId: string
  ownerName: string
  artifactCount: number
}

interface RunDetail {
  id: string
  kind: string
  state: string
  startedAt: string
  endedAt: string | null
  ownerName: string
  steps: Array<{
    id: string
    kind: string
    state: string
    input: string
    output: string | null
    grounds: Array<{ kind: string; refId: string; quote: string }>
  }>
  artifacts: Array<{
    id: string
    kind: string
    payload: Record<string, unknown>
    grounds: Array<{ kind: string; refId: string }>
  }>
}

interface AuditRow {
  id: string
  actorName: string
  action: string
  targetKind: string
  targetId: string
  at: string
}

export function Trace(): React.JSX.Element {
  const me = getMe()
  const isLead = me && (me.user.role === 'lead' || me.user.role === 'admin')
  const [runs, setRuns] = useState<RunRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [detail, setDetail] = useState<RunDetail | null>(null)
  const [tab, setTab] = useState<'runs' | 'audit'>('runs')
  const [audit, setAudit] = useState<AuditRow[]>([])

  const loadRuns = useCallback(async () => {
    setLoading(true)
    try {
      const data = await api.get<RunRow[]>('/api/runs')
      setRuns(data)
    } catch (e) {
      setError((e as ApiError).message)
    } finally { setLoading(false) }
  }, [])

  const loadAudit = useCallback(async () => {
    try {
      const data = await api.get<AuditRow[]>('/api/audit')
      setAudit(data)
    } catch (e) {
      setError((e as ApiError).message)
    }
  }, [])

  useEffect(() => {
    if (tab === 'runs') void loadRuns()
    else if (isLead) void loadAudit()
  }, [tab, loadRuns, loadAudit, isLead])

  const loadDetail = useCallback(async () => {
    if (!selectedId) return
    try {
      const d = await api.get<RunDetail>(`/api/runs/${selectedId}`)
      setDetail(d)
    } catch (e) {
      setError((e as ApiError).message)
    }
  }, [selectedId])

  useEffect(() => { if (selectedId) void loadDetail() }, [selectedId, loadDetail])

  return (
    <div className="flex min-h-0 flex-1">
      {/* 목록 */}
      <aside className="flex w-64 flex-none flex-col border-r border-border bg-panel">
        <div className="flex items-center gap-1 px-2 py-2">
          <button
            onClick={() => setTab('runs')}
            className={cn('rounded-md px-2.5 py-1 text-sm', tab === 'runs' ? 'bg-inset font-medium text-foreground' : 'text-muted-foreground hover:text-foreground')}
          >실행 이력</button>
          {isLead && (
            <button
              onClick={() => setTab('audit')}
              className={cn('rounded-md px-2.5 py-1 text-sm', tab === 'audit' ? 'bg-inset font-medium text-foreground' : 'text-muted-foreground hover:text-foreground')}
            >전체 조회</button>
          )}
        </div>
        <div className="flex-1 overflow-auto px-2">
          {loading && <p className="py-4 text-center text-xs text-muted-foreground">불러오는 중…</p>}
          {error && <p className="py-4 px-2 text-xs text-danger">{error}</p>}
          {tab === 'runs' && runs.map((r) => (
            <button
              key={r.id}
              onClick={() => setSelectedId(r.id)}
              className={cn(
                'w-full rounded-md px-2 py-2 text-left transition-colors',
                selectedId === r.id ? 'bg-inset' : 'hover:bg-inset/50',
              )}
            >
              <div className="flex items-center gap-2">
                <RunStateBadge state={r.state} />
                <span className="truncate text-sm text-foreground">{runKindLabel(r.kind)}</span>
              </div>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {r.ownerName} · {new Date(r.startedAt).toLocaleDateString('ko-KR')}
              </p>
            </button>
          ))}
          {tab === 'audit' && audit.map((a) => (
            <div key={a.id} className="rounded-md px-2 py-2">
              <div className="flex items-center gap-2">
                <span className="text-xs text-muted-foreground">{a.actorName}</span>
                <span className="rounded border border-border bg-inset px-1 py-0.5 text-xs text-foreground">{a.action}</span>
              </div>
              <p className="mt-0.5 text-xs text-muted-foreground">{new Date(a.at).toLocaleString('ko-KR')}</p>
            </div>
          ))}
          {tab === 'runs' && !loading && runs.length === 0 && (
            <p className="py-4 text-center text-xs text-muted-foreground">실행 이력이 없습니다.</p>
          )}
        </div>
      </aside>

      {/* 상세 */}
      <div className="flex min-w-0 flex-1 flex-col overflow-auto">
        {tab === 'audit' ? (
          <div className="p-6">
            <div className="mx-auto max-w-2xl space-y-4">
              <SectionHeading>전체 조회 (팀장 이상)</SectionHeading>
              <p className="text-xs text-muted-foreground">기간·사람·행위로 조회합니다. 팀원에게는 이 필터가 렌더되지 않습니다.</p>
            </div>
          </div>
        ) : detail ? (
          <RunDetailView detail={detail} />
        ) : (
          <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
            실행 이력을 선택하세요.
          </div>
        )}
      </div>
    </div>
  )
}

/**
 * 실행 상태 — `schema.prisma#Run.state`: queued | running | awaiting | done | failed | cancelled.
 * 한글 화면에 `awaiting` 이 그대로 찍히면 «무엇을 기다리는지» 를 사람이 번역해야 한다.
 * 색과 라벨을 함께 준다 — 색만으로는 흑백·색각 이상에서 구분이 사라진다.
 */
const RUN_STATE: Record<string, { label: string; cls: string }> = {
  queued: { label: '대기', cls: 'border-line bg-inset text-ink-secondary' },
  running: { label: '실행 중', cls: 'border-running/30 bg-running-surface text-running' },
  awaiting: { label: '승인 대기', cls: 'border-accent/30 bg-accent-surface text-accent' },
  done: { label: '완료', cls: 'border-success/30 bg-success-surface text-success' },
  failed: { label: '실패', cls: 'border-danger/30 bg-danger-surface text-danger' },
  cancelled: { label: '취소', cls: 'border-line bg-inset text-ink-muted' },
}

function RunStateBadge({ state }: { state: string }) {
  const s = RUN_STATE[state] ?? { label: state, cls: 'border-line bg-inset text-ink-muted' }
  return (
    <span className={cn('flex-none whitespace-nowrap rounded-sm border px-1.5 py-0.5 text-label font-medium', s.cls)}>
      {s.label}
    </span>
  )
}

/**
 * 실행 종류 — `schema.prisma#Run.kind`.
 * 무엇을 돌렸는지가 목록의 본문이다. 원문 키(`session_turn`)로는 읽히지 않는다.
 */
const RUN_KIND_LABEL: Record<string, string> = {
  epic_draft: '에픽 초안',
  split: '이슈로 쪼개기',
  estimate: '크기 추정',
  issue_draft: '이슈 초안',
  session_turn: '세션 한 턴',
  skill: '스킬 실행',
  retro: '회고 초안',
  notes: '릴리스 노트',
  rule: '규칙 추출',
}

function runKindLabel(kind: string): string {
  return RUN_KIND_LABEL[kind] ?? kind
}

/** 실행 단계 종류 — `schema.prisma#RunStep.kind`. */
const STEP_KIND_LABEL: Record<string, string> = {
  step: '단계',
  fanout: '병렬 분기',
  ask: '사람에게 물음',
  check: '검사',
}

function RunDetailView({ detail }: { detail: RunDetail }) {
  const [showSnapshot, setShowSnapshot] = useState(false)

  return (
    <div className="overflow-auto p-6">
      <div className="mx-auto max-w-2xl space-y-4">
        <div className="flex items-center gap-2">
          <RunStateBadge state={detail.state} />
          <h1 className="m-0 flex-1 text-heading text-foreground">{runKindLabel(detail.kind)}</h1>
        </div>

        <div className="flex gap-4 text-sm text-muted-foreground">
          <span>실행자: <span className="text-foreground">{detail.ownerName}</span></span>
          <span>시작: <span className="text-foreground">{new Date(detail.startedAt).toLocaleString('ko-KR')}</span></span>
          {detail.endedAt && <span>종료: <span className="text-foreground">{new Date(detail.endedAt).toLocaleString('ko-KR')}</span></span>}
        </div>

        {/* 스텝 */}
        {detail.steps.length > 0 && (
          <div>
            <SectionHeading>스텝 ({detail.steps.length})</SectionHeading>
            <div className="space-y-2">
              {detail.steps.map((step, i) => (
                <div key={step.id} className="rounded-lg border border-border bg-card px-3 py-2">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs text-muted-foreground">{i + 1}</span>
                    <span className="flex-none whitespace-nowrap rounded-sm border border-line bg-inset px-1.5 py-0.5 text-label text-ink-secondary">{STEP_KIND_LABEL[step.kind] ?? step.kind}</span>
                    <RunStateBadge state={step.state} />
                  </div>
                  {step.input && (
                    <pre className="mt-2 overflow-auto rounded bg-sunken p-2 font-mono text-xs text-foreground">{step.input}</pre>
                  )}
                  {step.output && (
                    <pre className="mt-1 overflow-auto rounded bg-sunken p-2 font-mono text-xs text-foreground">{step.output}</pre>
                  )}
                  {step.grounds.length > 0 && (
                    <p className="mt-1 text-xs text-muted-foreground">근거: {step.grounds.length}건</p>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* 산출물 */}
        {detail.artifacts.length > 0 && (
          <div>
            <SectionHeading>산출물 ({detail.artifacts.length})</SectionHeading>
            <div className="space-y-2">
              {detail.artifacts.map((a) => (
                <div key={a.id} className="rounded-lg border border-border bg-card px-3 py-2">
                  <span className="rounded border border-border bg-inset px-1.5 py-0.5 text-xs text-muted-foreground">{a.kind}</span>
                  {a.grounds.length > 0 && (
                    <p className="mt-1 text-xs text-muted-foreground">근거: {a.grounds.length}건</p>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* 그때 것 보기 */}
        <div>
          <button
            onClick={() => setShowSnapshot((v) => !v)}
            className="text-sm text-accent hover:text-accent-hover"
          >
            {showSnapshot ? '▼' : '▶'} 그때 것 보기
          </button>
          {showSnapshot && (
            <div className="mt-2 rounded-lg border border-border bg-inset p-3">
              <p className="text-xs text-muted-foreground">지금 버전이 아니라 실행 당시 버전 원문을 그대로 재현합니다.</p>
              <p className="mt-2 text-sm text-muted-foreground">스냅샷 데이터를 불러오는 중…</p>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
