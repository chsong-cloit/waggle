import { useEffect, useState, useCallback } from 'react'
import { api, ApiError } from '@/lib/api'
import { cn } from '@/lib/cn'
import { SectionHeading } from '@/components/primitives'
import { getMe } from '@/lib/auth'

/**
 * `flow` — 흐름(R-64 · R-67 ~ R-70 · R-115 · R-129 ~ R-131).
 *
 * 남은 양 추이 / 상태별 정체 / 처리량 · 7종 지표 탭 전환 · 꺾인 구간 표식 · 회고 초안(사실만).
 * 개인별 집계 금지. 평가·해석 금지.
 */

type MetricKind = 'burndown' | 'throughput' | 'cfd' | 'control' | 'epic' | 'version' | 'sprint'

const METRICS: Array<{ id: MetricKind; label: string }> = [
  { id: 'burndown', label: '남은 양 추이' },
  { id: 'throughput', label: '처리량' },
  { id: 'cfd', label: '누적 흐름' },
  { id: 'control', label: '리드타임' },
  { id: 'epic', label: '에픽 진척' },
  { id: 'version', label: '버전 번다운' },
  { id: 'sprint', label: '스프린트 비교' },
]

interface ReportData {
  [key: string]: unknown
}

/**
 * `GET /api/reports/events` 응답 — 서버는 `AuditEvent` 행을 그대로 준다
 * (`report-release.service.ts#getEvents`). `kind`·`title`·`at` 이 아니라
 * `action`·`targetId`·`createdAt` 이다. 화면이 없는 필드를 읽으면 «꺾인 구간»이
 * 통째로 `undefined` 로 그려진다.
 */
interface EventRow {
  id: string
  action: string
  targetId: string
  detail: unknown
  createdAt: string
}

/** 감사 이벤트 `action` → 사람 말. 모르는 값은 원문을 남긴다 — 지어내지 않는다. */
const ACTION_LABEL: Record<string, string> = {
  'issue.created': '이슈 생김',
  'issue.transitioned': '상태 옮김',
  'issue.transition_override': '차단 무시하고 옮김',
}

export function Flow(): React.JSX.Element {
  const me = getMe()
  const [metric, setMetric] = useState<MetricKind>('burndown')
  const [data, setData] = useState<ReportData | null>(null)
  const [events, setEvents] = useState<EventRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [retroDraft, setRetroDraft] = useState<string | null>(null)
  const [drafting, setDrafting] = useState(false)

  const pid = me?.projectId ?? ''

  const load = useCallback(async () => {
    if (!pid) return
    setLoading(true)
    setError(null)
    try {
      const [d, ev] = await Promise.all([
        api.get<ReportData>(`/api/reports/${metric}?projectId=${pid}`),
        api.get<EventRow[]>(`/api/reports/events?projectId=${pid}`).catch(() => []),
      ])
      setData(d)
      setEvents(ev)
    } catch (e) {
      setError((e as ApiError).message)
    } finally {
      setLoading(false)
    }
  }, [pid, metric])

  useEffect(() => { void load() }, [load])

  const onRetroDraft = async () => {
    setDrafting(true)
    try {
      const r = await api.post<{ text: string }>(`/api/projects/${pid}/retro-draft`)
      setRetroDraft(r.text)
    } catch (e) {
      setError((e as ApiError).message)
    } finally { setDrafting(false) }
  }

  const isEmpty = !data || (
    !Array.isArray((data as any).points) || (data as any).points.length === 0
  ) && (
    !Array.isArray((data as any).byDay) || (data as any).byDay.length === 0
  ) && !Array.isArray((data as any).items) || (data as any).items?.length === 0

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-auto">
      <div className="mx-auto w-full max-w-3xl space-y-4 p-6">
        <p className="m-0 text-body-sm text-ink-muted">스프린트가 어떻게 흘렀나</p>

        {error && <p className="rounded-lg border border-danger/30 bg-danger-surface px-3 py-2 text-sm text-danger">{error}</p>}

        {/* 지표 탭 */}
        <div className="flex flex-wrap gap-1 border-b border-border">
          {METRICS.map((m) => (
            <button
              key={m.id}
              onClick={() => setMetric(m.id)}
              className={cn(
                'rounded-t-md px-3 py-1.5 text-sm transition-colors',
                metric === m.id ? 'border-b-2 border-accent text-foreground font-medium' : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {m.label}
            </button>
          ))}
        </div>

        {/* 지표 본문 */}
        {loading ? (
          <p className="text-sm text-muted-foreground">불러오는 중…</p>
        ) : isEmpty ? (
          <div className="rounded-lg border border-border bg-inset p-6 text-center">
            <p className="text-sm text-muted-foreground">스프린트가 한 번도 안 돌았으면 비교할 것이 없습니다.</p>
          </div>
        ) : (
          <MetricView metric={metric} data={data} />
        )}

        {/* 꺾임 사건 */}
        {events.length > 0 && (
          <div className="space-y-2">
            <SectionHeading>꺾인 구간</SectionHeading>
            {events.length === 0 && (
              <p className="px-1 text-body-sm text-ink-muted">이 스프린트에서 꺾인 구간이 없습니다.</p>
            )}
            {events.map((ev) => (
              <div key={ev.id} className="flex items-center gap-3 rounded-lg border border-border bg-card px-3 py-2">
                <span className="flex-none whitespace-nowrap rounded-sm bg-inset px-1.5 py-0.5 text-label font-medium text-ink-secondary">
                  {ACTION_LABEL[ev.action] ?? ev.action}
                </span>
                <span className="min-w-0 flex-1 truncate font-mono text-mono-sm text-ink-muted">{ev.targetId}</span>
                <span className="flex-none font-mono text-mono-sm text-ink-muted">
                  {new Date(ev.createdAt).toLocaleString('ko-KR')}
                </span>
              </div>
            ))}
          </div>
        )}

        {/* 회고 초안 */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <SectionHeading>회고 초안</SectionHeading>
            <button
              onClick={onRetroDraft}
              disabled={drafting}
              className="rounded-md border border-border px-3 py-1.5 text-sm text-muted-foreground hover:text-foreground disabled:opacity-50"
            >
              {drafting ? '생성 중…' : '초안 생성'}
            </button>
          </div>
          {retroDraft ? (
            <div className="rounded-lg border border-border bg-card p-3">
              <p className="text-xs text-muted-foreground">사실까지만 쓴 초안입니다. 평가·해석은 하지 않습니다.</p>
              <pre className="mt-2 whitespace-pre-wrap text-sm text-foreground">{retroDraft}</pre>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">초안을 생성하려면 «초안 생성»을 누르세요.</p>
          )}
        </div>
      </div>
    </div>
  )
}

function MetricView({ metric, data }: { metric: MetricKind; data: ReportData | null }) {
  if (!data) return null

  // burndown — total, done, remaining
  if (metric === 'burndown') {
    const d = data as any
    return (
      <div className="rounded-lg border border-border bg-card p-4 space-y-3">
        <div className="flex gap-6 text-sm">
          <span className="text-muted-foreground">전체: <span className="font-mono text-foreground">{d.total ?? 0}</span></span>
          <span className="text-muted-foreground">완료: <span className="font-mono text-success">{d.done ?? 0}</span></span>
          <span className="text-muted-foreground">남은: <span className="font-mono text-foreground">{d.remaining ?? 0}</span></span>
        </div>
        {/* 간단 바 차트 */}
        {d.total > 0 && (
          <div className="h-4 rounded-full bg-inset overflow-hidden">
            <div className="h-full bg-success" style={{ width: `${((d.done / d.total) * 100).toFixed(0)}%` }} />
          </div>
        )}
      </div>
    )
  }

  // throughput — byDay array
  if (metric === 'throughput') {
    const byDay = (data as any).byDay as Array<{ date: string; count: number }> | undefined
    if (!byDay || byDay.length === 0) return <EmptyMetric />
    const max = Math.max(...byDay.map((d) => d.count), 1)
    return (
      <div className="rounded-lg border border-border bg-card p-4 space-y-2">
        {byDay.map((d) => (
          <div key={d.date} className="flex items-center gap-2">
            <span className="w-20 text-xs text-muted-foreground">{d.date}</span>
            <div className="flex-1 h-5 bg-inset rounded">
              <div className="h-full bg-running rounded" style={{ width: `${(d.count / max) * 100}%` }} />
            </div>
            <span className="w-8 text-right font-mono text-xs text-foreground">{d.count}</span>
          </div>
        ))}
      </div>
    )
  }

  // cfd — points array
  if (metric === 'cfd') {
    const points = (data as any).points as Array<{ date: string; [k: string]: string | number }> | undefined
    if (!points || points.length === 0) return <EmptyMetric />
    return (
      <div className="rounded-lg border border-border bg-card p-4">
        <p className="text-sm text-muted-foreground">누적 흐름 — {points.length}개 포인트</p>
      </div>
    )
  }

  // control — average, p50, p90
  if (metric === 'control') {
    const d = data as any
    return (
      <div className="rounded-lg border border-border bg-card p-4 space-y-2">
        <div className="flex gap-6 text-sm">
          <span className="text-muted-foreground">평균: <span className="font-mono text-foreground">{d.average ?? 0}</span></span>
          <span className="text-muted-foreground">중앙값: <span className="font-mono text-foreground">{d.p50 ?? 0}</span></span>
          <span className="text-muted-foreground">P90: <span className="font-mono text-foreground">{d.p90 ?? 0}</span></span>
        </div>
        {(!d.average && !d.p50 && !d.p90) && (
          <p className="text-sm text-muted-foreground">완료된 이슈가 없어 리드타임을 계산할 수 없습니다.</p>
        )}
      </div>
    )
  }

  // epic/version/sprint — items array
  const items = (data as any).items as Array<{ name: string; done: number; total: number }> | undefined
  if (!items || items.length === 0) return <EmptyMetric />
  return (
    <div className="rounded-lg border border-border bg-card p-4 space-y-2">
      {items.map((item, i) => (
        <div key={i} className="flex items-center gap-2">
          <span className="flex-1 text-sm text-foreground">{item.name}</span>
          <span className="font-mono text-xs text-muted-foreground">{item.done}/{item.total}</span>
          {item.total > 0 && (
            <div className="w-24 h-3 bg-inset rounded">
              <div className="h-full bg-success rounded" style={{ width: `${(item.done / item.total) * 100}%` }} />
            </div>
          )}
        </div>
      ))}
    </div>
  )
}

function EmptyMetric() {
  return (
    <div className="rounded-lg border border-border bg-inset p-6 text-center">
      <p className="text-sm text-muted-foreground">데이터가 없습니다.</p>
    </div>
  )
}
