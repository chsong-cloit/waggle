import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import type { ReportExport, ReportExportInput } from '@waggle/contracts'
import { api, ApiError, errorText } from '@/lib/api'
import { cn } from '@/lib/cn'
import { getMe } from '@/lib/auth'
import { Icon, icons } from '@/components/icon'
import { OfflineNotice } from '@/components/primitives'

/**
 * `flow` — 리포트(R-100~R-109). 시안 Flow1~4.
 *
 * **지표는 블랙박스가 아니다.** 점 하나를 누르면 그 점을 만든 이슈로 간다.
 * 숫자만 주고 어떻게 나왔는지 감추면 그 숫자로 회고를 할 수 없다.
 *
 * 회고 초안은 **평가·해석을 쓰지 않는다**(시안 Flow3).
 * 「속도가 느렸다」가 아니라 「8일차에 이슈 5건이 추가되었다」까지다.
 *
 * 지표 요청에는 **프로젝트를 늘 싣는다**(`projectId`) — 비워 보내면 서버가 프로젝트 구분 없이 셌다.
 * 스프린트를 바꾸면 **앞 스프린트의 늦은 응답은 버린다**(`seq`) — 안 버리면 고른 칸은 B 인데
 * 표와 그래프는 A 의 숫자를 그린다.
 */

interface Sprint { id: string; name: string; state: string; startsOn: string; endsOn: string }

interface Burndown {
  kind: 'burndown'
  total: number; done: number; remaining: number; unsized: number
  points: Array<{ day: number; date: string; scope: number; remaining: number }>
}
interface Throughput { kind: 'throughput'; total: number; byDay: Array<{ date: string; created: number; done: number }> }
interface EpicReport {
  kind: 'epic'
  epics: Array<{
    id: string; key: string; title: string
    progress: { done: number; total: number; percent: number } | null
    remaining: number | null
    late: boolean
  }>
}
interface RetroDraft {
  sprintName: string
  facts: Array<{ text: string; ground: string }>
  note: string
}
interface DayEvent {
  id: string; action: string; targetId: string; createdAt: string
  key?: string; title?: string
  /** 전이일 때만 — 어디서 어디로, 그리고 완료에서 되돌아온 것인가. */
  detail?: { from?: string | null; to?: string | null; back?: boolean } | null
}

/** 누적 흐름 — 각 날에 어느 상태에 몇 건이 쌓여 있었나. 층이 두꺼워지면 거기서 막힌 것이다. */
interface Cfd { kind: 'cfd'; points: Array<{ date: string; counts: Record<string, number> }> }
interface SprintCompare {
  kind: 'sprint'
  sprints: Array<{
    id: string; name: string; state: string; startsOn: string | null; endsOn: string | null
    issueCount: number; doneCount: number; committed: number; done: number; rate: number | null
  }>
}

const TABS = [
  { id: 'burndown', label: '남은 양' },
  { id: 'throughput', label: '처리량' },
  { id: 'cfd', label: '상태별 정체' },
  { id: 'sprint', label: '스프린트 비교' },
  { id: 'epic', label: '에픽' },
] as const
type TabId = (typeof TABS)[number]['id']

const ACTION_LABEL: Record<string, string> = {
  'issue.created': '이슈 추가',
  'issue.transitioned': '상태 전이',
  'issue.transition_override': '예외 완료',
}

export function Flow() {
  const [sprints, setSprints] = useState<Sprint[]>([])
  const [sprintId, setSprintId] = useState('')
  const [tab, setTab] = useState<TabId>('burndown')
  const [cfd, setCfd] = useState<Cfd | null>(null)
  const [compare, setCompare] = useState<SprintCompare | null>(null)
  /** 상태 id → 이름. 없으면 누적 흐름표가 ULID 를 보여 준다. */
  const [statuses, setStatuses] = useState<Array<{ id: string; name: string }>>([])
  const [burndown, setBurndown] = useState<Burndown | null>(null)
  const [throughput, setThroughput] = useState<Throughput | null>(null)
  const [epicReport, setEpicReport] = useState<EpicReport | null>(null)
  const [retro, setRetro] = useState<RetroDraft | null>(null)
  const [dayEvents, setDayEvents] = useState<{ date: string; rows: DayEvent[] } | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const [offline, setOffline] = useState(false)

  const projectId = getMe()?.projectId ?? ''
  /** 지표 요청 순번 — 마지막으로 보낸 것의 답만 그린다. */
  const seq = useRef(0)
  /** 지금 고른 스프린트 — 늦게 온 회고 초안·그날 사건이 다른 스프린트 위에 앉지 않게 견준다. */
  const current = useRef(sprintId)
  current.current = sprintId
  const tabsId = useId()

  useEffect(() => {
    void api.get<Sprint[]>('/api/sprints')
      .then((list) => {
        setSprints(list)
        setSprintId((cur) => cur || list.find((s) => s.state === 'active')?.id || list[0]?.id || '')
      })
      .catch((e) => { const err = e as ApiError; setOffline(err.isOffline); setFailed(err.message) })
  }, [])

  const load = useCallback(async () => {
    if (!projectId) return
    const mine = ++seq.current
    const p = `projectId=${encodeURIComponent(projectId)}`
    const q = sprintId ? `?${p}&sprintId=${encodeURIComponent(sprintId)}` : `?${p}`
    const [b, t, e, c, sp] = await Promise.allSettled([
      api.get<Burndown>(`/api/reports/burndown${q}`),
      api.get<Throughput>(`/api/reports/throughput${q}`),
      api.get<EpicReport>(`/api/reports/epic?${p}`),
      api.get<Cfd>(`/api/reports/cfd${q}`),
      api.get<SprintCompare>(`/api/reports/sprint?${p}`),
    ])
    // 그 사이 스프린트를 바꿨다 — 이 답은 앞 스프린트의 것이다. 그리지 않는다.
    if (mine !== seq.current) return
    void api.get<Array<{ id: string; name: string }>>(`/api/projects/${projectId}/statuses`)
      .then(setStatuses).catch(() => undefined)
    if (b.status === 'fulfilled') setBurndown(b.value)
    if (t.status === 'fulfilled') setThroughput(t.value)
    if (e.status === 'fulfilled') setEpicReport(e.value)
    if (c.status === 'fulfilled') setCfd(c.value)
    if (sp.status === 'fulfilled') setCompare(sp.value)
  }, [projectId, sprintId])

  useEffect(() => { void load() }, [load])

  const closedCount = sprints.filter((s) => s.state === 'closed').length
  const hasHistory = closedCount > 0 || (burndown?.points.length ?? 0) > 1

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <header className="flex h-12 flex-none items-center gap-3 border-b border-border bg-panel px-4">
        <h1 className="m-0 flex-none text-heading text-foreground">리포트</h1>
        <div className="flex-1" />
        <select
          value={sprintId}
          onChange={(e) => { setSprintId(e.target.value); setRetro(null); setDayEvents(null) }}
          aria-label="스프린트"
          className="rounded-md border border-line bg-canvas px-2 py-1 text-label text-foreground"
        >
          {sprints.map((s) => <option key={s.id} value={s.id}>{s.name}{s.state === 'active' ? ' (진행 중)' : s.state === 'closed' ? ' (종료)' : ''}</option>)}
        </select>
        <button
          onClick={async () => {
            try {
              // 본문은 지표 조회와 같은 이름의 칸이다(contracts `ReportExportInput`) — 고른 스프린트가 파일에도 실린다.
              const body: ReportExportInput = { projectId, ...(sprintId ? { sprintId } : {}) }
              const r = await api.post<ReportExport>(`/api/reports/${tab}/export`, body)
              // 앞의 BOM — 엑셀이 한글을 깨뜨리지 않고 UTF-8 로 읽는다.
              const url = URL.createObjectURL(new Blob([`\uFEFF${r.csv}`], { type: 'text/csv;charset=utf-8' }))
              const a = document.createElement('a')
              a.href = url; a.download = `${tab}.csv`; a.click()
              URL.revokeObjectURL(url)
            } catch (e) { setFailed(errorText(e)) }
          }}
          disabled={offline}
          className="rounded-md border border-line px-2.5 py-1 text-label text-foreground hover:bg-inset disabled:opacity-60"
        >
          내보내기
        </button>
        <button
          onClick={async () => {
            if (!sprintId) return
            const asked = sprintId
            try {
              const draft = await api.post<RetroDraft>('/api/reports/retro-draft', { projectId, sprintId: asked })
              if (current.current === asked) setRetro(draft)
            } catch (e) { setFailed(errorText(e)) }
          }}
          disabled={offline || !sprintId}
          className="rounded-md border border-line px-2.5 py-1 text-label text-foreground hover:bg-inset disabled:opacity-60"
        >
          회고 초안
        </button>
      </header>

      {offline && <OfflineNotice />}
      {failed && !offline && <p className="m-0 flex-none border-b border-line bg-danger-surface px-4 py-2 text-body-sm text-danger">{failed}</p>}

      {/*
        **탭이다** — 탭 목록 · 탭 · 탭 패널. 예전에는 «이동»(nav) 안의 단추에 «현재 쪽»(`aria-current`)을
        달아서 화면 낭독기가 쪽 이동으로 읽었다. 탭 사이는 ←→(Home·End)로 옮기고, Tab 은 패널로 간다.
      */}
      <div role="tablist" aria-label="지표" className="flex flex-none gap-1 border-b border-border px-4" onKeyDown={(e) => onTabKey(e, tab, setTab)}>
        {TABS.map((t) => (
          <button
            key={t.id}
            id={`${tabsId}-${t.id}`}
            role="tab"
            aria-selected={tab === t.id}
            aria-controls={`${tabsId}-panel`}
            tabIndex={tab === t.id ? 0 : -1}
            onClick={() => setTab(t.id)}
            className={cn(
              'border-b-2 px-3 py-2 text-body-sm',
              tab === t.id ? 'border-b-accent-bar font-semibold text-foreground' : 'border-b-transparent text-ink-secondary hover:text-foreground',
            )}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div
        id={`${tabsId}-panel`}
        role="tabpanel"
        aria-labelledby={`${tabsId}-${tab}`}
        className="min-h-0 min-w-0 flex-1 overflow-auto px-4 py-4"
      >
        {/* 회고 초안 — 사실만 */}
        {retro && (
          <section aria-labelledby={`${tabsId}-retro`} className="mb-4 rounded-lg border border-dashed border-ai-line bg-ai-surface p-3">
            <div className="flex items-center gap-2">
              <h2 id={`${tabsId}-retro`} className="m-0 text-body-sm font-semibold text-foreground">회고 초안 — {retro.sprintName}</h2>
              <div className="flex-1" />
              <button
                onClick={async () => {
                  try {
                    await api.post('/api/docs', {
                      title: `${retro.sprintName} 회고 초안`,
                      content: retro.facts.map((f) => `- ${f.text} (근거 · ${f.ground})`).join('\n'),
                    })
                    setRetro(null)
                  } catch (e) { setFailed(errorText(e)) }
                }}
                className="rounded-md border border-line px-2 py-0.5 text-label text-foreground hover:bg-panel"
              >
                개인 문서로 저장
              </button>
              <button onClick={() => setRetro(null)} className="rounded-md px-2 py-0.5 text-label text-ink-secondary hover:text-foreground">닫기</button>
            </div>
            <ul className="m-0 mt-2 list-none">
              {retro.facts.map((f, i) => (
                <li key={i} className="flex items-start gap-2 py-1 text-body-sm">
                  <span className="flex-1 text-foreground">{f.text}</span>
                  <span className="flex-none rounded-md border border-line bg-canvas px-2 py-0.5 text-label text-ink-secondary">근거 · {f.ground}</span>
                </li>
              ))}
            </ul>
            <p className="m-0 mt-2 text-label text-ink-secondary">{retro.note}</p>
          </section>
        )}

        {/* 비교할 데이터가 없을 때 — 빈 차트를 그리지 않는다 */}
        {!hasHistory && tab !== 'epic' && (
          <div className="flex flex-col items-center justify-center gap-2 py-14 text-center">
            <p className="m-0 text-body text-foreground">비교할 데이터가 아직 없습니다.</p>
            <p className="m-0 text-body-sm text-ink-secondary">스프린트를 한 번 종료하면 추이·처리량을 볼 수 있습니다.</p>
            <a href="#/board" className="mt-1 rounded-md border border-line px-3 py-1.5 text-label text-foreground no-underline hover:bg-inset">
              이번 스프린트 현황 보기
            </a>
          </div>
        )}

        {hasHistory && tab === 'burndown' && burndown && (
          <BurndownChart
            data={burndown}
            onPick={async (date) => {
              const asked = sprintId
              try {
                const rows = await api.get<DayEvent[]>(`/api/reports/events?projectId=${encodeURIComponent(projectId)}&on=${date}`)
                if (current.current === asked) setDayEvents({ date, rows })
              } catch (e) { setFailed(errorText(e)) }
            }}
          />
        )}

        {hasHistory && tab === 'throughput' && throughput && <ThroughputChart data={throughput} />}

        {tab === 'cfd' && cfd && <CfdTable data={cfd} statuses={statuses} />}

        {tab === 'sprint' && compare && <SprintCompareTable data={compare} />}

        {tab === 'epic' && epicReport && <EpicTable data={epicReport} />}

        {/* 지표 점 → 그날 있었던 일 */}
        {dayEvents && (
          <section aria-labelledby={`${tabsId}-day`} className="mt-4 rounded-lg border border-line bg-panel p-3">
            <div className="flex items-center gap-2">
              <h2 id={`${tabsId}-day`} className="m-0 text-body-sm font-semibold text-foreground">{dayEvents.date}에 있었던 일</h2>
              <div className="flex-1" />
              <button onClick={() => setDayEvents(null)} className="rounded-md px-2 py-0.5 text-label text-ink-secondary hover:text-foreground">닫기</button>
            </div>
            {dayEvents.rows.length === 0
              ? <p className="m-0 mt-2 text-body-sm text-ink-secondary">기록된 사건이 없습니다.</p>
              : (
                <ul className="m-0 mt-2 list-none">
                  {dayEvents.rows.map((e) => (
                    <li key={e.id} className="flex items-center gap-2 border-b border-line py-1 last:border-b-0 text-body-sm">
                      <span className="text-foreground">{ACTION_LABEL[e.action] ?? e.action}</span>
                      {/* 어느 카드인지 말하지 않으면 «무슨 일이 있었나»에 답한 것이 아니다 */}
                      {e.key && <span className="font-mono text-mono-sm text-ink-secondary">{e.key}</span>}
                      {e.title && <span className="min-w-0 truncate text-ink-secondary">{e.title}</span>}
                      {e.detail?.from && e.detail?.to && (
                        <span className="flex-none text-label text-ink-secondary">{e.detail.from} → {e.detail.to}</span>
                      )}
                      {/* 추이가 꺾이는 진짜 이유 — 눈에 띄게 둔다 */}
                      {e.detail?.back && (
                        <span className="flex-none rounded-sm border border-warning bg-warning-surface px-1.5 py-0.5 text-label text-warning">되돌아감</span>
                      )}
                      <div className="flex-1" />
                      <span className="font-mono text-mono-sm text-ink-secondary">
                        {new Date(e.createdAt).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' })}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
          </section>
        )}
      </div>
    </div>
  )
}

/** 탭 목록의 ←→ · Home · End — 옮긴 탭을 고르고 그리로 포커스를 옮긴다(자동 활성). */
function onTabKey(e: KeyboardEvent<HTMLDivElement>, tab: TabId, setTab: (t: TabId) => void) {
  const at = TABS.findIndex((t) => t.id === tab)
  const to = e.key === 'ArrowRight' ? (at + 1) % TABS.length
    : e.key === 'ArrowLeft' ? (at - 1 + TABS.length) % TABS.length
    : e.key === 'Home' ? 0
    : e.key === 'End' ? TABS.length - 1
    : -1
  if (to < 0) return
  e.preventDefault()
  setTab(TABS[to]!.id)
  const list = e.currentTarget
  requestAnimationFrame(() => list.querySelectorAll<HTMLElement>('[role="tab"]')[to]?.focus())
}

/** 점을 누르면 그날로 간다 — 블랙박스 금지. */
function BurndownChart({ data, onPick }: { data: Burndown; onPick: (date: string) => void }) {
  const pts = data.points
  if (pts.length === 0) return <p className="m-0 text-body-sm text-ink-secondary">그릴 점이 없습니다.</p>

  const w = 640, h = 220, pad = 28
  const maxY = Math.max(...pts.map((p) => Math.max(p.scope, p.remaining)), 1)
  const x = (i: number) => pad + (i * (w - pad * 2)) / Math.max(1, pts.length - 1)
  const y = (v: number) => h - pad - (v * (h - pad * 2)) / maxY

  return (
    <>
      <div className="flex items-baseline gap-3">
        <h2 className="m-0 text-label font-semibold uppercase tracking-[0.06em] text-ink-secondary">남은 양 추이</h2>
        <span className="text-label text-ink-secondary">기준 · 크기</span>
        {data.unsized > 0 && <span className="text-label text-warning">크기 미입력 {data.unsized}건은 1로 셌습니다</span>}
      </div>

      <svg viewBox={`0 0 ${w} ${h}`} className="mt-2 w-full max-w-3xl" role="img" aria-label={`남은 양 추이 — ${pts.length}일`}>
        <line x1={pad} y1={h - pad} x2={w - pad} y2={h - pad} stroke="var(--color-chart-axis)" strokeWidth="1" />
        <line x1={pad} y1={pad} x2={pad} y2={h - pad} stroke="var(--color-chart-axis)" strokeWidth="1" />
        {/* 담긴 양 — 늘어나면 그것도 사실이다 */}
        <polyline
          points={pts.map((p, i) => `${x(i)},${y(p.scope)}`).join(' ')}
          fill="none" stroke="var(--color-series-1)" strokeWidth="1.5" strokeDasharray="4 3"
        />
        <polyline
          points={pts.map((p, i) => `${x(i)},${y(p.remaining)}`).join(' ')}
          fill="none" stroke="var(--color-series-2)" strokeWidth="2"
        />
        {pts.map((p, i) => (
          <circle
            key={p.date}
            cx={x(i)} cy={y(p.remaining)} r="4"
            fill="var(--color-series-2)"
            className="cursor-pointer"
            onClick={() => onPick(p.date)}
          >
            <title>{`${p.date} · 남은 ${p.remaining} / 담긴 ${p.scope}`}</title>
          </circle>
        ))}
      </svg>

      <div className="mt-1 flex gap-4 text-label text-ink-secondary">
        <span className="flex items-center gap-1.5">
          <span className="h-0.5 w-4 flex-none bg-series-2" aria-hidden="true" /> 남은 양
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-0 w-4 flex-none border-t border-dashed border-series-1" aria-hidden="true" /> 담긴 양
        </span>
        <span>점을 누르면 그날 있었던 일로 갑니다.</span>
      </div>

      {/* 표로도 읽을 수 있어야 한다 — 그래프만으로는 낭독이 안 된다 */}
      <table className="mt-3 w-full max-w-3xl border-collapse text-body-sm">
        <thead>
          <tr className="border-b border-line text-left">
            {['일차', '날짜', '담긴 양', '남은 양'].map((th) => (
              <th key={th} className="px-2 py-1 text-label font-semibold uppercase tracking-[0.06em] text-ink-secondary">{th}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {pts.map((p) => (
            <tr key={p.date} className="border-b border-line">
              <td className="px-2 py-1 font-mono text-mono-sm text-ink-secondary">{p.day}</td>
              <td className="px-2 py-1 font-mono text-mono-sm text-ink-secondary">{p.date}</td>
              <td className="px-2 py-1 text-foreground">{p.scope}</td>
              <td className="px-2 py-1 text-foreground">
                <button onClick={() => onPick(p.date)} className="text-foreground hover:underline">{p.remaining}</button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  )
}

function ThroughputChart({ data }: { data: Throughput }) {
  const max = Math.max(...data.byDay.map((d) => Math.max(d.created, d.done)), 1)
  return (
    <>
      <h2 className="m-0 text-label font-semibold uppercase tracking-[0.06em] text-ink-secondary">처리량</h2>
      {data.byDay.length === 0
        ? <p className="m-0 mt-2 text-body-sm text-ink-secondary">아직 집계할 날이 없습니다.</p>
        : (
          <table className="mt-2 w-full max-w-2xl border-collapse text-body-sm">
            <thead>
              <tr className="border-b border-line text-left">
                {['날짜', '추가', '완료', ''].map((th, i) => (
                  <th key={i} className="px-2 py-1 text-label font-semibold uppercase tracking-[0.06em] text-ink-secondary">{th}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.byDay.map((d) => (
                <tr key={d.date} className="border-b border-line">
                  <td className="px-2 py-1 font-mono text-mono-sm text-ink-secondary">{d.date}</td>
                  <td className="px-2 py-1 text-foreground">{d.created}</td>
                  <td className="px-2 py-1 text-foreground">{d.done}</td>
                  <td className="w-40 px-2 py-1">
                    {/* 막대는 혼자 서지 않는다 — 숫자가 옆에 있다 */}
                    <span className="flex h-2 w-full items-center gap-0.5" aria-hidden="true">
                      <span className="h-2 rounded-sm bg-series-1" style={{ width: `${(d.created / max) * 50}%` }} />
                      <span className="h-2 rounded-sm bg-series-3" style={{ width: `${(d.done / max) * 50}%` }} />
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
    </>
  )
}

/**
 * 누적 흐름 — **어디서 막혔나.**
 *
 * 층이 날마다 두꺼워지는 상태가 병목이다. 「느리다」가 아니라 「검토 중이 4일째
 * 안 줄었다」까지 말해야 다음 회고에서 할 말이 생긴다.
 *
 * 그림 대신 표로 둔다. 상태가 셋이면 그림이 읽히지만 여덟이면 색을 못 가린다 —
 * 그리고 이 표는 그대로 CSV 로 나간다.
 */
function CfdTable({ data, statuses }: { data: Cfd; statuses: Array<{ id: string; name: string }> }) {
  const nameOf = (id: string) => statuses.find((s) => s.id === id)?.name ?? (id === 'none' ? '상태 없음' : id)
  const cols = [...new Set(data.points.flatMap((p) => Object.keys(p.counts)))]

  if (data.points.length === 0 || cols.length === 0) {
    return <p className="m-0 mt-3 text-body-sm text-ink-secondary">이슈가 상태를 오간 뒤에 그려집니다.</p>
  }

  return (
    <section className="mt-3">
      <p className="m-0 mb-2 text-body-sm text-ink-secondary">
        한 열의 숫자가 며칠째 안 줄면 거기가 막힌 자리입니다.
      </p>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-body-sm">
          <thead>
            <tr className="border-b border-line text-left">
              <th className="px-2 py-1.5 text-label uppercase tracking-[0.06em] text-ink-secondary">날짜</th>
              {cols.map((c) => (
                <th key={c} className="px-2 py-1.5 text-right text-label uppercase tracking-[0.06em] text-ink-secondary">{nameOf(c)}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.points.map((p) => (
              <tr key={p.date} className="border-b border-line last:border-b-0">
                <td className="whitespace-nowrap px-2 py-1.5 font-mono text-mono-sm text-ink-secondary">{p.date}</td>
                {cols.map((c) => (
                  <td key={c} className="px-2 py-1.5 text-right font-mono text-mono-sm text-foreground">{p.counts[c] ?? 0}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}

/**
 * 스프린트 간 비교 — 「지난번보다 나아졌나」에 답한다.
 *
 * 예전에는 서버가 이름만 돌려줬다. 다섯 개를 나열해 봐야 비교가 아니다.
 * 담은 것·끝낸 것·비율을 나란히 둔다. 담은 것이 0이면 «—» 다 — 안 담은 것과
 * 못 끝낸 것은 다르다.
 */
function SprintCompareTable({ data }: { data: SprintCompare }) {
  if (data.sprints.length === 0) {
    return <p className="m-0 mt-3 text-body-sm text-ink-secondary">비교할 스프린트가 없습니다.</p>
  }
  return (
    <section className="mt-3">
      <table className="w-full border-collapse text-body-sm">
        <thead>
          <tr className="border-b border-line text-left">
            {['스프린트', '기간', '담긴 크기', '끝낸 크기', '끝낸 비율', '이슈'].map((h) => (
              <th key={h} className="px-2 py-1.5 text-label uppercase tracking-[0.06em] text-ink-secondary">{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {data.sprints.map((s) => (
            <tr key={s.id} className="border-b border-line last:border-b-0">
              <td className="px-2 py-1.5 text-foreground">
                {s.name}
                {s.state === 'active' && <span className="ml-1.5 text-label text-ink-secondary">진행 중</span>}
              </td>
              <td className="whitespace-nowrap px-2 py-1.5 font-mono text-mono-sm text-ink-secondary">
                {s.startsOn?.slice(0, 10) ?? '—'} ~ {s.endsOn?.slice(0, 10) ?? '—'}
              </td>
              <td className="px-2 py-1.5 font-mono text-mono-sm text-foreground">{s.committed}</td>
              <td className="px-2 py-1.5 font-mono text-mono-sm text-foreground">{s.done}</td>
              <td className="px-2 py-1.5 font-mono text-mono-sm text-foreground">{s.rate === null ? '—' : `${s.rate}%`}</td>
              <td className="px-2 py-1.5 font-mono text-mono-sm text-ink-secondary">{s.doneCount} / {s.issueCount}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  )
}

function EpicTable({ data }: { data: EpicReport }) {
  return (
    <>
      <h2 className="m-0 text-label font-semibold uppercase tracking-[0.06em] text-ink-secondary">에픽 리포트</h2>
      {data.epics.length === 0
        ? <p className="m-0 mt-2 text-body-sm text-ink-secondary">에픽이 없습니다.</p>
        : (
          <table className="mt-2 w-full border-collapse text-body-sm">
            <thead>
              <tr className="border-b border-line text-left">
                {['에픽', '진척', '잔여', ''].map((th, i) => (
                  <th key={i} className="px-2 py-1.5 text-label font-semibold uppercase tracking-[0.06em] text-ink-secondary">{th}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.epics.map((e) => (
                <tr key={e.id} className="border-b border-line">
                  <td className="px-2 py-1.5">
                    {/* `#/epics` 만 주면 목록으로만 가고 어느 에픽인지 사라진다 —
                        에픽 화면은 `?epic=<id>` 로 그 에픽을 열어 준다. */}
                    <a href={`#/epics?epic=${e.id}`} className="text-foreground no-underline hover:underline">{e.title}</a>
                  </td>
                  <td className="px-2 py-1.5">
                    {/* 하위가 없으면 0% 가 아니다 — 0% 는 «시작 안 함»이라는 뜻이 된다 */}
                    {e.progress
                      ? <span className="font-mono text-mono-sm text-foreground">{e.progress.done}/{e.progress.total} ({e.progress.percent}%)</span>
                      : <span className="text-ink-secondary">하위 이슈 없음</span>}
                  </td>
                  <td className="px-2 py-1.5 font-mono text-mono-sm text-ink-secondary">{e.remaining ?? '—'}</td>
                  <td className="px-2 py-1.5">
                    {e.late && (
                      <span className="inline-flex items-center gap-1 rounded-sm bg-warning-surface px-1.5 py-0.5 text-label text-warning">
                        <Icon paths={icons.warning} size={10} className="flex-none" />
                        지연
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
    </>
  )
}
