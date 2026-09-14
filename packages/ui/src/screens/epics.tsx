import { useCallback, useEffect, useMemo, useState, type FormEvent, useRef } from 'react'
import { api, ApiError } from '@/lib/api'
import { cn } from '@/lib/cn'
import { getMe } from '@/lib/auth'
import { Icon, icons } from '@/components/icon'
import { CandidateCard, type SplitCandidate } from '@/components/split-candidate'

/**
 * `epics` — 에픽 (T-21 · R-12 ~ R-21 · R-87 · R-110).
 *
 * **이 화면이 제품의 관문이다.** 에픽이 AI 의 맥락 경계이므로 에픽이 없으면 AI 를 켤 수 없다.
 *
 * 시간축이 주인공이고, 겹치는 에픽은 아래 행으로 자동 배치된다.
 * 진척은 **숫자와 함께** 그린다 — 채움 단독 금지. 하위 0건은 0% 가 아니라 «하위 이슈 없음».
 *
 * AI 가 만들고 사람이 확정하기 «전»인 것(초안·후보)은 바이올렛 + 파선 + 배지 3중이고,
 * 넣기·만들기로 확정되면 그 세 흔적이 모두 사라진다.
 *
 * 드래그(막대 끝·본체)에는 상세 패널의 **날짜 입력**이 키보드 대체 경로로 붙는다.
 */

type ViewMode = 'quarter' | 'half' | 'year'
const MONTHS: Record<ViewMode, number> = { quarter: 3, half: 6, year: 12 }
const MODE_LABEL: Record<ViewMode, string> = { quarter: '분기', half: '반기', year: '연' }

interface Ground { id: string; kind: string; refId: string; quote: string; label?: string }
interface DodItem { id: string; text: string; checked: boolean }
interface EpicBar {
  id: string; key: string; title: string; goal: string; scope: string
  startsOn: string | null; endsOn: string | null
  progress: { done: number; total: number; size: number; category: string } | null
  delay: boolean
  deps: string[]
  releaseMarkers: Array<{ id: string; name: string; date: string }>
  version?: number
  /** 과거에 문자열로 오염된 행이 있어 unknown — 쓰는 쪽에서 Array.isArray 로 거른다 */
  dod?: unknown
}
interface DraftResult {
  runId: string
  drafts: Array<{
    field: string
    text: string | null
    /** 완료 조건만 항목 배열로 온다 — 문장 하나로 받던 때에는 체크할 수 없는 줄이 생겼다. */
    items?: DodItem[]
    reason?: string
    /** «넣기» 를 누르면 이 id 로 되짚기에 «반영됨»을 남긴다. */
    artifactId?: string
    grounds: Ground[]
  }>
}
interface SplitResult {
  runId: string
  /** 후보 한 장의 모양은 하위 이슈 쪼개기와 **같다** — 카드도 같은 것을 쓴다. */
  candidates: SplitCandidate[]
  /** 비었을 때 **왜** 비었는가. 서버가 갈래를 구분해 준다. */
  reason?: string
  /** 근거를 못 대 버려진 후보 수(`no_cites`). */
  dropped?: number
}

/**
 * 후보가 왜 비었는지를 사람 말로.
 *
 * 예전에는 무엇이 일어났든 「후보 0건 — 아직 만들어지지 않았습니다」였다.
 * **«아직»이 아니라 끝난 것이다.** 2분을 기다린 사람이 그 문장을 보고 또 기다렸다.
 */
function emptyReason(r: SplitResult): string {
  switch (r.reason) {
    case 'llm_failed': return 'AI 호출이 실패했습니다 — 잠시 뒤 다시 시도하세요.'
    case 'unparsable': return 'AI 응답을 후보 목록으로 읽지 못했습니다 — 다시 시도하면 대개 풀립니다.'
    case 'no_cites': return `후보 ${r.dropped ?? 0}건이 나왔지만 근거를 대지 못해 전부 버렸습니다 — 에픽의 «AI에게 줄 근거»를 더 구체적으로 적으면 붙습니다.`
    case 'no_sections': return '근거가 없어 후보를 만들지 않았습니다 — «AI에게 줄 근거»를 채우거나 이 에픽의 팀 문서를 먼저 승인하세요.'
    case 'empty': return 'AI 가 후보를 하나도 내지 않았습니다 — 에픽의 목표·범위를 채우고 다시 시도하세요.'
    default: return '후보가 없습니다.'
  }
}

const DAY = 86_400_000

/**
 * AI 초안이 비어 돌아온 **이유**.
 *
 * 「근거 없음」 하나로 뭉개면 문서를 아무리 올려도 안 되는 이유를 알 수 없다 —
 * 문서가 없는 것과 모델이 답을 못 낸 것은 고치는 방법이 다르다.
 */
const DRAFT_REASON: Record<string, string> = {
  no_grounds: '근거 없음 — 승인된 팀 문서에 이 내용을 뒷받침할 절이 없습니다.',
  llm_format: 'AI가 형식을 지키지 않아 초안을 쓰지 않았습니다. 다시 시도해 보세요.',
  llm_empty: 'AI가 답을 내지 못했습니다. 다시 시도해 보세요.',
  llm_error: 'AI 호출이 실패했습니다. 관리자에게 문의하세요.',
  echo: '적어 준 말을 그대로 되풀이해서 버렸습니다 — 아래 세 칸을 나눠 적으면 칸마다 다른 답이 나옵니다.',
  unknown_field: '알 수 없는 칸입니다.',
}

/**
 * AI 에게 줄 근거를 **나눠서** 묻는다.
 *
 * 자유 서술 한 칸이던 때 가장 많이 들어온 말은 「전체적인 프로세스를 개선하고 실제
 * 팀원들이 쓸 수 있도록 고도화합니다」 같은 문장이었다. 검증 가능한 정보가 하나도
 * 없으니 어떤 프롬프트를 써도 살릴 수 없다 — 목표·범위·완료 조건이 서로 달라지려면
 * **묻는 것부터 달라야** 한다. 세 칸이 각각 그 세 칸의 재료다.
 */
type InsKey = 'problem' | 'change' | 'done'
const INSTRUCTION_FIELDS: Array<{ key: InsKey; label: string; placeholder: string }> = [
  { key: 'problem', label: '지금 무엇이 문제인가', placeholder: '예) 검색이 3초 걸려서 결과를 보기 전에 나갑니다. 지난달 이탈이 40%였습니다.' },
  { key: 'change', label: '무엇을 바꾸려는가', placeholder: '예) 색인을 형태소 기반으로 바꿉니다. 검색 화면 자체는 손대지 않습니다.' },
  { key: 'done', label: '무엇이 되면 끝인가', placeholder: '예) 검색이 0.5초 안에 끝나고 이탈이 20% 아래로 내려갑니다.' },
]

/** 초안 칸 이름 — 서버 필드명(goal)을 그대로 내보내지 않는다 */
const FIELD_LABEL: Record<string, string> = { goal: '목표', scope: '범위', dod: '완료 조건' }

/**
 * 기간 미정은 **분류가 아니라 미완성**이다.
 *
 * 미정이면 지연 판정이 영구히 꺼지고(두 날짜가 있어야 계산된다) 릴리스 마커도
 * 붙지 않는다. 그런데 화면은 그 사실을 말하지 않아서, 트레이의 칩이 그냥 하나의
 * 갈래처럼 보였다 — 절반이 미정인 채로 잊혀지는 이유다.
 *
 * 만들 때 날짜를 강요하지는 **않는다.** 폼을 통과하려고 지어낸 날짜는 null 보다
 * 나쁘다(가짜 기준선으로 지연 감지가 켜진다). 대신 **날짜를 알 수 있게 된 시점** —
 * 하위 이슈가 붙은 때 — 에 요구한다.
 */
function undatedState(e: EpicBar): { level: 'none' | 'hint' | 'warn'; text: string } {
  if (e.startsOn && e.endsOn) return { level: 'none', text: '' }
  const half = !!e.startsOn !== !!e.endsOn
  if (half) {
    return {
      level: 'warn',
      text: `${e.startsOn ? '종료' : '시작'}일이 비어 있습니다 — 한쪽만으로는 지연을 감지하지 못합니다.`,
    }
  }
  if (e.progress && e.progress.total > 0) {
    return {
      level: 'warn',
      text: `하위 이슈 ${e.progress.total}건이 붙었는데 기간이 없습니다 — 지금 정하지 않으면 지연을 감지하지 못합니다.`,
    }
  }
  return { level: 'hint', text: '기간을 정해야 시간축에 오르고 지연을 감지합니다.' }
}

/** 검색·딥링크로 들어오면 그 에픽이 이미 골라져 있어야 한다 — 목록에 떨궈 놓지 않는다. */
export function Epics({ initialEpicId }: { initialEpicId?: string } = {}) {
  const me = getMe()
  const [epics, setEpics] = useState<EpicBar[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [offline, setOffline] = useState(false)
  const [mode, setMode] = useState<ViewMode>('quarter')
  const [selectedId, setSelectedId] = useState<string | null>(initialEpicId ?? null)
  const [creating, setCreating] = useState(false)

  const load = useCallback(async () => {
    setFailed(false)
    try {
      setEpics(await api.get<EpicBar[]>('/api/epics'))
      setOffline(false)
    } catch (e) {
      const err = e as ApiError
      if (err.isOffline) setOffline(true)
      else { setFailed(true); setEpics((cur) => cur ?? []) }
    }
  }, [])

  useEffect(() => { void load() }, [load])

  const selected = epics?.find((e) => e.id === selectedId) ?? null
  const dated = epics?.filter((e) => e.startsOn && e.endsOn) ?? []
  // 기간을 «정할 수 있게 된» 것이 앞에 온다 — 하위가 붙었으면 이제 기간을 안다
  const undated = (epics?.filter((e) => !e.startsOn || !e.endsOn) ?? [])
    .slice()
    .sort((a, b) => Number(undatedState(b).level === 'warn') - Number(undatedState(a).level === 'warn'))
  const needDates = undated.filter((e) => undatedState(e).level === 'warn')

  if (epics === null) {
    return <div className="m-6 h-40 animate-w-pulse rounded-lg border border-border bg-card" aria-hidden="true" />
  }

  // 빈 상태 — 빈 표가 아니라 화면 중앙 큰 CTA 하나
  if (epics.length === 0 && !failed) {
    return (
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-4">
        <div className="text-center">
          <h1 className="m-0 text-display text-foreground">첫 에픽을 세우세요.</h1>
          <p className="m-0 mt-2 text-body-sm text-ink-secondary">
            에픽은 AI가 볼 맥락의 단위입니다. 에픽이 없으면 AI를 켤 수 없습니다.
          </p>
        </div>
        <button
          onClick={() => setCreating(true)}
          className="rounded-lg bg-accent px-6 py-3 text-body font-medium text-accent-fg hover:bg-accent-hover"
        >
          첫 에픽 세우기
        </button>
        {creating && <CreateDialog onDone={() => { setCreating(false); void load() }} onCancel={() => setCreating(false)} />}
      </div>
    )
  }

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <header className="flex h-12 flex-none items-center gap-3 border-b border-border bg-panel px-4">
        <h1 className="m-0 text-heading text-foreground">에픽</h1>
        <span className="font-mono text-mono-sm text-ink-secondary">{epics.length}건</span>
        <div className="flex-1" />
        <div className="flex gap-1" role="group" aria-label="기간 범위">
          {(Object.keys(MONTHS) as ViewMode[]).map((m) => (
            <button
              key={m}
              onClick={() => setMode(m)}
              aria-pressed={mode === m}
              className={cn(
                'rounded-md px-2 py-1 text-label',
                mode === m ? 'bg-inset font-semibold text-foreground' : 'text-ink-secondary hover:bg-inset',
              )}
            >
              {MODE_LABEL[m]}
            </button>
          ))}
        </div>
        <button
          onClick={() => setCreating(true)}
          className="rounded-md bg-accent px-3 py-1.5 text-label font-medium text-accent-fg hover:bg-accent-hover"
        >
          새 에픽
        </button>
      </header>

      {offline && (
        <p className="m-0 flex flex-none items-center gap-2 border-b border-line bg-warning-surface px-4 py-2 text-body-sm text-warning">
          <Icon paths={icons.warning} size={15} className="flex-none" />
          오프라인 — 마지막으로 받은 내용입니다.
        </p>
      )}
      {failed && (
        <p className="m-0 flex flex-none items-center gap-2 border-b border-line bg-card px-4 py-2 text-body-sm text-ink-secondary">
          <Icon paths={icons.warning} size={14} className="flex-none text-warning" />
          불러오지 못했습니다.
          <button onClick={() => void load()} className="text-accent-strong underline">다시 시도</button>
        </p>
      )}

      {/*
        기간 미정 트레이 — 제목만 만든 에픽이 축에서 사라지지 않게 축 «위»에 상주한다.
        **왜 정해야 하는지 함께 말한다.** 개수만 세면 그냥 한 갈래로 읽힌다.
        기간을 정할 수 있게 된 것(하위가 붙은 것)이 앞에 온다 — 그게 지금 할 일이다.
      */}
      {undated.length > 0 && (
        <div className="flex flex-none flex-wrap items-center gap-2 border-b border-border bg-inset px-4 py-2">
          <span className="text-label text-ink-secondary">기간 미정 {undated.length}</span>
          {undated.map((e) => {
            const st = undatedState(e)
            return (
              <button
                key={e.id}
                onClick={() => setSelectedId(e.id)}
                title={st.text}
                className={cn(
                  'flex items-center gap-1 rounded-md border px-2 py-1 text-label',
                  selectedId === e.id ? 'border-accent-bar bg-card text-foreground' : 'border-border bg-card text-ink-secondary hover:text-foreground',
                )}
              >
                {st.level === 'warn' && <Icon paths={icons.warning} size={12} className="flex-none text-warning" />}
                {e.title}
              </button>
            )
          })}
          <span className="text-label text-ink-secondary">
            {needDates.length > 0
              ? `· ${needDates.length}건은 하위 이슈가 이미 붙었습니다 — 기간을 정해야 지연을 감지합니다.`
              : '· 기간을 정해야 시간축에 오르고 지연을 감지합니다.'}
          </span>
        </div>
      )}

      <div className="min-h-0 min-w-0 flex-1 overflow-auto p-4">
        <Timeline epics={dated} mode={mode} selectedId={selectedId} onSelect={setSelectedId} />
      </div>

      {selected && (
        <DetailPanel
          key={selected.id}
          epic={selected}
          epics={epics ?? []}
          aiConnected={me?.aiConnected ?? false}
          offline={offline}
          onChanged={load}
          onClose={() => setSelectedId(null)}
        />
      )}

      {creating && <CreateDialog onDone={() => { setCreating(false); void load() }} onCancel={() => setCreating(false)} />}
    </div>
  )
}

/** 시간축 — 겹치면 아래 행으로 자동 배치. 오늘 세로선이 항상 보인다. */
function Timeline({ epics, mode, selectedId, onSelect }: {
  epics: EpicBar[]; mode: ViewMode; selectedId: string | null; onSelect: (id: string) => void
}) {
  const { start, totalDays, months } = useMemo(() => {
    const now = new Date()
    const n = MONTHS[mode]
    const s = new Date(now.getFullYear(), now.getMonth() - Math.floor(n / 3), 1)
    const e = new Date(s.getFullYear(), s.getMonth() + n, 0)
    const days = (e.getTime() - s.getTime()) / DAY
    const ms = Array.from({ length: n }, (_, i) => {
      const d = new Date(s.getFullYear(), s.getMonth() + i, 1)
      return { label: `${d.getMonth() + 1}월`, left: ((d.getTime() - s.getTime()) / DAY / days) * 100 }
    })
    return { start: s, totalDays: days, months: ms }
  }, [mode])

  const rows = useMemo(() => {
    const out: EpicBar[][] = []
    for (const epic of epics) {
      const row = out.find((r) => {
        const last = r[r.length - 1]
        return last.endsOn && epic.startsOn && new Date(last.endsOn) < new Date(epic.startsOn)
      })
      if (row) row.push(epic)
      else out.push([epic])
    }
    return out
  }, [epics])

  const todayLeft = ((Date.now() - start.getTime()) / DAY / totalDays) * 100

  return (
    <div className="relative min-w-[40rem]">
      <div className="relative h-6 border-b border-border">
        {months.map((m, i) => (
          <span key={i} className="absolute top-0 pl-1.5 text-label font-medium text-ink-secondary" style={{ left: `${m.left}%` }}>
            {m.label}
          </span>
        ))}
      </div>
      {months.map((m, i) => (
        <span key={`g-${i}`} className="absolute bottom-0 top-0 w-px bg-line" style={{ left: `${m.left}%` }} aria-hidden="true" />
      ))}
      {todayLeft >= 0 && todayLeft <= 100 && (
        <span className="absolute bottom-0 top-0 w-px bg-accent-bar" style={{ left: `${todayLeft}%` }}>
          <span className="absolute -top-0.5 left-1 whitespace-nowrap rounded-sm bg-accent px-1 text-label font-semibold text-accent-fg">
            오늘
          </span>
        </span>
      )}

      <div className="relative flex flex-col gap-1 pt-1">
        {rows.map((row, ri) => (
          <div key={ri} className="relative h-10">
            {row.map((epic) => {
              const s = new Date(epic.startsOn!).getTime()
              const e = new Date(epic.endsOn!).getTime()
              const left = Math.max(0, ((s - start.getTime()) / DAY / totalDays) * 100)
              const width = Math.min(100 - left, ((e - s) / DAY / totalDays) * 100)
              const pct = epic.progress && epic.progress.total > 0
                ? Math.round((epic.progress.done / epic.progress.total) * 100) : 0
              return (
                <button
                  key={epic.id}
                  onClick={() => onSelect(epic.id)}
                  aria-pressed={selectedId === epic.id}
                  className={cn(
                    'absolute top-0 flex h-9 items-center gap-2 overflow-hidden rounded-md border px-2 text-label',
                    epic.delay ? 'bg-danger-surface' : 'bg-card',
                    selectedId === epic.id ? 'border-accent-bar ring-1 ring-accent-bar' : 'border-border hover:border-border-strong',
                  )}
                  style={{ left: `${left}%`, width: `${Math.max(4, width)}%` }}
                >
                  <span className="truncate text-foreground">{epic.title}</span>
                  <span className="ml-auto flex-none font-mono text-mono-sm text-ink-secondary">
                    {epic.progress
                      ? `${epic.progress.done}/${epic.progress.total} (${pct}%)`
                      : '하위 이슈 없음'}
                  </span>
                  {epic.delay && (
                    <span className="flex flex-none items-center gap-0.5 font-medium text-danger">
                      <Icon paths={icons.warning} size={12} />지연
                    </span>
                  )}
                </button>
              )
            })}
          </div>
        ))}
      </div>
    </div>
  )
}

/**
 * 새 에픽 — **제목만 받는다**(R-28). 기간은 미정인 채로 트레이에 올라가고,
 * 목표·범위·완료 조건은 만든 뒤 상세에서 채운다.
 *
 * 실패하면 닫지 않고 이유를 말한다. 예전에는 실패를 삼켜서, 만들기를 눌러도
 * **아무 일도 안 일어나는 것처럼** 보였다.
 */
function CreateDialog({ onDone, onCancel }: { onDone: () => void; onCancel: () => void }) {
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [again, setAgain] = useState(false)
  const [made, setMade] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!title.trim() || busy) return
    setBusy(true)
    setErr(null)
    try {
      const epic = await api.post<{ key?: string; title?: string }>('/api/epics', { title: title.trim(), description })
      // 「하나 더 만들기」를 켜 두면 닫지 않고 칸만 비운다 — 에픽은 몰아서 만든다
      if (again) {
        setMade(epic.key ?? title.trim())
        setTitle('')
        setDescription('')
      } else {
        onDone()
      }
    } catch (e2) {
      setErr((e2 as ApiError).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-scrim" onClick={onCancel}>
      <form
        onSubmit={submit}
        onClick={(e) => e.stopPropagation()}
        className="flex w-80 flex-col gap-3 rounded-lg border border-border-strong bg-card p-4"
      >
        <h2 className="m-0 text-heading-sm text-foreground">새 에픽</h2>
        {err && (
          <p className="m-0 flex items-center gap-2 rounded-md border border-border bg-danger-surface px-3 py-1.5 text-body-sm text-danger">
            <Icon paths={icons.warning} size={14} className="flex-none" />
            {err}
          </p>
        )}
        {made && (
          <p className="m-0 flex items-center gap-2 rounded-md border border-border bg-inset px-3 py-1.5 text-body-sm text-foreground" aria-live="polite">
            <Icon paths={icons.check} size={14} className="flex-none text-success" />
            <span className="font-mono text-mono-sm text-ink-secondary">{made}</span> 만들었습니다.
          </p>
        )}

        <label className="text-label text-ink-secondary" htmlFor="wg-ep-title">제목</label>
        <input
          id="wg-ep-title"
          autoFocus value={title} onChange={(e) => setTitle(e.target.value)}
          placeholder="검색 고도화"
          className="rounded-md border border-border bg-inset px-3 py-2 text-body text-foreground focus:border-accent focus:outline-none"
        />

        {/*
          설명은 **만들 때 받는다.** 지금 머릿속에 있는 한 문단을 적어 두지 못하면
          화면을 옮겨 다시 적게 된다. 목표·범위·완료 조건은 여기서 묻지 않는다 —
          그건 이 에픽을 놓고 이야기한 뒤에 정해지는 것들이다.
        */}
        <label className="text-label text-ink-secondary" htmlFor="wg-ep-desc">설명</label>
        <textarea
          id="wg-ep-desc" rows={3} value={description} onChange={(e) => setDescription(e.target.value)}
          placeholder="무엇을 왜 하는지 한두 문단"
          className="resize-y rounded-md border border-border bg-inset px-3 py-2 text-body-sm text-foreground focus:border-accent focus:outline-none"
        />

        <div className="flex items-center gap-2">
          <label className="flex items-center gap-1.5 text-label text-ink-secondary">
            <input type="checkbox" checked={again} onChange={(e) => setAgain(e.target.checked)} />
            하나 더 만들기
          </label>
          <div className="flex-1" />
        </div>

        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={made ? onDone : onCancel}
            className="rounded-md px-3 py-1.5 text-body-sm text-ink-secondary hover:bg-inset"
          >
            {made ? '닫기' : '취소'}
          </button>
          <button
            type="submit" disabled={!title.trim() || busy}
            className="rounded-md bg-accent px-3 py-1.5 text-body-sm font-medium text-accent-fg disabled:opacity-50"
          >
            만들기
          </button>
        </div>
      </form>
    </div>
  )
}

function DetailPanel({ epic, epics, aiConnected, offline, onChanged, onClose }: {
  epic: EpicBar; epics: EpicBar[]; aiConnected: boolean; offline: boolean; onChanged: () => void; onClose: () => void
}) {
  const [goal, setGoal] = useState(epic.goal ?? '')
  const [scope, setScope] = useState(epic.scope ?? '')
  const [startsOn, setStartsOn] = useState(epic.startsOn ?? '')
  const [endsOn, setEndsOn] = useState(epic.endsOn ?? '')
  const [version, setVersion] = useState(epic.version ?? 0)
  const [eligible, setEligible] = useState<{ ok: boolean; reason?: string; needsInstruction?: boolean } | null>(null)
  /** 사용자가 적어 주는 자연어 — 팀 문서가 없어도 이 말이 근거가 된다(`INSTRUCTION_FIELDS`) */
  const [ins, setIns] = useState<Record<InsKey, string>>({ problem: '', change: '', done: '' })
  const [draft, setDraft] = useState<DraftResult | null>(null)
  const [split, setSplit] = useState<SplitResult | null>(null)
  const [picked, setPicked] = useState<Set<number>>(new Set())
  const [undoToken, setUndoToken] = useState<string | null>(null)
  const [depErr, setDepErr] = useState<string | null>(null)
  const redupeAt = useRef(0)

  /** 제목이 바뀔 때마다 부르되 **마지막 것만 반영한다** — 타이핑 한 글자마다 답이 엇갈리지 않게. */
  const redupe = async (cands: SplitCandidate[]) => {
    const mine = ++redupeAt.current
    try {
      const r = await api.post<{ candidates: Array<{ title: string; duplicateOf?: string }> }>(
        `/api/epics/${epic.id}/split/dedupe`, { candidates: cands.map((c) => ({ title: c.title })) },
      )
      if (mine !== redupeAt.current) return
      setSplit((prev) => prev && ({
        ...prev,
        candidates: prev.candidates.map((c, i) => ({ ...c, duplicateOf: r.candidates[i]?.duplicateOf })),
      }))
    } catch { /* 못 물었으면 표식을 그대로 둔다 — 지어내지 않는다 */ }
  }

  /** 선후를 걸거나 끊는다. 순환은 서버가 거절하고, 그 말을 그대로 보여 준다. */
  const changeDep = async (method: 'POST' | 'DELETE', dependsOn: string) => {
    setDepErr(null)
    try {
      if (method === 'POST') await api.post(`/api/epics/${epic.id}/deps`, { dependsOn })
      else await api.delete(`/api/epics/${epic.id}/deps`, { dependsOn })
      onChanged()
    } catch (e) { setDepErr((e as ApiError).message) }
  }
  const [busy, setBusy] = useState(false)
  /** 어떤 AI 작업이 도는 중인지 — 30초쯤 걸리므로 버튼 라벨로 말한다 */
  const [running, setRunning] = useState<'draft' | 'split' | null>(null)
  const [dod, setDod] = useState<DodItem[]>(Array.isArray(epic.dod) ? (epic.dod as DodItem[]) : [])
  const [openGround, setOpenGround] = useState<string | null>(null)
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'failed'>('idle')
  const [saveError, setSaveError] = useState<string | null>(null)
  const [title, setTitle] = useState(epic.title)

  useEffect(() => { setTitle(epic.title) }, [epic.title])
  useEffect(() => { setDod(Array.isArray(epic.dod) ? (epic.dod as DodItem[]) : []) }, [epic.id, epic.dod])

  /**
   * 다른 에픽을 고르면 **전부 그 에픽 것으로 갈아끼운다.**
   * 예전에는 제목만 바꿔서, 에픽을 옮겨도 목표·범위·초안이 이전 에픽 것 그대로 남았다.
   */
  useEffect(() => {
    setGoal(epic.goal ?? ''); setScope(epic.scope ?? '')
    setStartsOn(epic.startsOn ?? ''); setEndsOn(epic.endsOn ?? '')
    setVersion(epic.version ?? 0)
    setIns({ problem: '', change: '', done: '' })
    setDraft(null); setSplit(null); setSaveError(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [epic.id])

  useEffect(() => {
    api.get<{ ok: boolean; reason?: string }>(`/api/epics/${epic.id}/draft/eligibility`)
      .then(setEligible).catch(() => setEligible(null))
  }, [epic.id])

  /**
   * 칸을 떠나면 저장한다 — 저장 버튼을 따로 두지 않는 대신 **저장됐다고 말한다.**
   * 아무 신호가 없으면 사용자는 저장된 줄 모르고, 실패하면 더더욱 모른다.
   * 예전에는 실패를 통째로 삼켰다(`catch { }`) — 조용히 사라지는 편집이었다.
   */
  const patch = async (p: Record<string, unknown>) => {
    setSaveState('saving')
    try {
      const res = await api.patch<{ version: number }>(`/api/epics/${epic.id}`, { ...p, version })
      setVersion(res.version)
      setSaveState('saved')
      setSaveError(null)
      onChanged()
      window.setTimeout(() => setSaveState((cur) => (cur === 'saved' ? 'idle' : cur)), 2000)
    } catch (e) {
      const err = e as ApiError
      setSaveState('failed')
      setSaveError(
        err.code === 'conflict'
          ? '다른 사람이 먼저 고쳤습니다. 새로고침해 최신 내용을 받으세요.'
          : err.isOffline
            ? '오프라인 — 저장하지 못했습니다. 연결되면 다시 시도하세요.'
            : err.message,
      )
    }
  }

  /**
   * AI 를 켤 수 없는 사유는 «비활성 + 사유» 로 함께 말한다. 회색 버튼만 남기지 않는다.
   *
   * **팀 문서 0건은 더 이상 «못 한다»가 아니다.** 사용자가 원하는 내용을 적어 주면
   * 그 문장이 근거가 된다 — 그래서 막는 대신 «적어 달라»고 한다.
   */
  const needsInstruction = !!eligible?.needsInstruction
  const said = INSTRUCTION_FIELDS
    .map(({ key, label }) => (ins[key].trim() ? `${label}: ${ins[key].trim()}` : ''))
    .filter((l) => l !== '')
    .join('\n')
  const aiReason = offline ? '오프라인 — 마지막으로 받은 내용입니다.'
    : !aiConnected ? 'AI가 연결되지 않았습니다. 관리자에게 문의하세요.'
    : needsInstruction && !said ? '이 팀에 공유된 문서가 없습니다 — 무엇을 하려는지 적어 주세요.'
    : eligible && !eligible.ok ? '지금은 AI를 켤 수 없습니다.'
    : null

  const runDraft = async () => {
    setBusy(true); setRunning('draft')
    try {
      setDraft(await api.post<DraftResult>(`/api/epics/${epic.id}/draft`, {
        fields: ['goal', 'scope', 'dod'],
        ...(said ? { instruction: said } : {}),
      }))
      setSaveError(null)
    } catch (e) {
      setSaveError(`AI로 채우지 못했습니다 — ${(e as ApiError).text}`)
    } finally { setBusy(false); setRunning(null) }
  }

  const runSplit = async () => {
    setBusy(true); setRunning('split')
    try {
      const res = await api.post<SplitResult>(`/api/epics/${epic.id}/split`, said ? { instruction: said } : {})
      setSplit(res)
      // 중복은 자동으로 체크 해제된다
      setPicked(new Set(res.candidates.map((c, i) => (c.duplicateOf ? -1 : i)).filter((i) => i >= 0)))
      setSaveError(null)
    } catch (e) {
      setSaveError(`이슈 후보를 만들지 못했습니다 — ${(e as ApiError).text}`)
    } finally { setBusy(false); setRunning(null) }
  }

  /** 완료 조건 저장 — 화면 먼저 바꾸고 서버에 적는다 */
  const saveDod = (next: DodItem[]) => {
    setDod(next)
    void patch({ dod: next })
  }

  const dateState = undatedState(epic)

  /**
   * Escape 로 닫는다 — **안쪽부터.** AI 초안·후보 창이 떠 있으면 그것을 먼저 닫는다.
   * 한 번에 전부 닫으면 초안을 보다 실수로 판 전체를 잃는다.
   */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      // 제목 칸의 Escape(되돌리기)는 그 칸이 알아서 처리한다
      if ((e.target as HTMLElement)?.tagName === 'INPUT') return
      if (draft) setDraft(null)
      else if (split) setSplit(null)
      else onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [draft, split, onClose])

  /**
   * 기간을 «지금 정하는» 한 수. 미정 에픽의 대부분은 날짜를 몰라서가 아니라
   * 두 칸을 찍는 일이 귀찮아서 미정으로 남는다 — 흔한 답 하나를 버튼으로 준다.
   * 고른 뒤에도 두 칸은 그대로 고칠 수 있다.
   */
  const setThisQuarter = async () => {
    const now = new Date()
    const q = Math.floor(now.getMonth() / 3)
    /**
     * **현지 날짜 그대로** 찍는다. `toISOString()` 은 UTC 로 옮기므로 KST(+9)에서는
     * 자정이 전날로 당겨져 3분기가 «6/30 ~ 9/29» 로 하루씩 밀렸다.
     */
    const iso = (d: Date) =>
      `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    const s = iso(new Date(now.getFullYear(), q * 3, 1))
    // 다음 분기 0일 = 이번 분기 마지막 날
    const e = iso(new Date(now.getFullYear(), q * 3 + 3, 0))
    setStartsOn(s); setEndsOn(e)
    await patch({ startsOn: s, endsOn: e })
  }

  /**
   * 초안 «넣기» — **넣은 것이 화면에 보여야 한다.**
   * 예전에는 서버에만 적어서, goal·scope 는 입력칸이 안 바뀌고 dod 는 문자열로
   * 저장돼 보이는 곳조차 없었다(이슈 화면은 그 문자열에 크래시했다).
   */
  const applyDraft = (d: { field: string; text: string | null; items?: DodItem[]; artifactId?: string }) => {
    if (d.field === 'dod') {
      /*
        완료 조건은 **항목 여러 개**다. 예전에는 문장 하나를 통째로 한 줄에 밀어
        넣어서 「…고도화되어야 한다」처럼 아무도 체크할 수 없는 줄이 생겼다 —
        판정할 수 없는 줄은 전이 검증에서 영원히 안 끝난다.
      */
      const add = d.items ?? []
      if (add.length === 0) return
      saveDod([...dod, ...add])
    } else {
      if (d.text === null) return
      if (d.field === 'goal') setGoal(d.text)
      if (d.field === 'scope') setScope(d.text)
      void patch({ [d.field]: d.text })
    }
    /*
      **쓴 것은 썼다고 남긴다.** 반영은 에픽 PATCH 로 하므로 서버는 그 초안이
      쓰였는지 모른다 — 남기지 않으면 되짚기가 영영 «반영 안 됨»이라고 적는다.
      실패해도 반영을 되돌리지 않는다: 기록이 안 남은 것이 반영을 취소할 이유는 아니다.
    */
    if (draft && d.artifactId) {
      void api.post(`/api/runs/${draft.runId}/artifacts/${d.artifactId}/accept`, {}).catch(() => undefined)
    }
    dismissDraft(d.field)
  }

  /** 초안 한 칸을 지운다 — 마지막 칸이면 창도 닫는다 */
  const dismissDraft = (field: string) => {
    setDraft((cur) => {
      if (!cur) return cur
      const rest = cur.drafts.filter((x) => x.field !== field)
      return rest.length === 0 ? null : { ...cur, drafts: rest }
    })
  }

  const createPicked = async () => {
    if (!split || picked.size === 0) return
    setBusy(true)
    try {
      const items = split.candidates.filter((_, i) => picked.has(i))
      const res = await api.post<{ items: unknown[]; undoToken: string }>('/api/issues/bulk', {
        epicId: epic.id, items, runId: split.runId,
      })
      setUndoToken(res.undoToken)
      setSplit(null)
      setSaveError(null)
      onChanged()
      window.setTimeout(() => setUndoToken(null), 10_000)
    } catch (e) {
      setSaveError(`이슈를 만들지 못했습니다 — ${(e as ApiError).message}`)
    } finally { setBusy(false) }
  }

  const undo = async () => {
    if (!undoToken) return
    try {
      await api.post('/api/issues/bulk/undo', { undoToken })
      setUndoToken(null)
      onChanged()
    } catch (e) {
      // 되돌리기가 실패했는데 토큰을 지우면 **다시 시도할 길이 사라진다**
      setSaveError(`되돌리지 못했습니다 — ${(e as ApiError).message}`)
    }
  }

  const field = 'w-full rounded-md border border-border bg-inset px-2 py-1 text-body-sm text-foreground focus:border-accent focus:outline-none disabled:opacity-50'

  return (
    /*
      상세는 **모달이다.** 예전에는 화면 아래 40vh 트레이였는데, 목표·범위·기간·
      완료 조건·AI 가 다 들어가는 판을 그 높이에 밀어 넣으니 늘 잘렸다 —
      기간 안내처럼 «지금 읽어야 하는 말»이 접힌 스크롤 밑에 숨었다.
    */
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-scrim p-4"
      role="dialog" aria-modal="true" aria-label={`에픽 ${epic.title}`}
      onClick={onClose}
    >
      <div
        className="flex max-h-[85vh] w-[860px] max-w-full flex-col overflow-hidden rounded-xl border border-border-strong bg-panel"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex flex-none items-center gap-2 border-b border-line px-4 py-2.5">
          {/* 제목도 여기서 고친다 — 만들 때 한 번 적고 끝나는 값이 아니다 */}
          <input
            value={title}
            disabled={offline}
            onChange={(e) => setTitle(e.target.value)}
            onBlur={() => { if (title.trim() && title !== epic.title) void patch({ title: title.trim() }) }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
              if (e.key === 'Escape') { setTitle(epic.title); (e.target as HTMLInputElement).blur() }
            }}
            aria-label="에픽 제목"
            className="min-w-0 flex-1 rounded-md border border-transparent bg-transparent px-2 py-1 text-heading-sm text-foreground hover:border-border focus:border-accent focus:bg-inset focus:outline-none disabled:opacity-50"
          />
          <span className="flex-none font-mono text-mono-sm text-ink-secondary">{epic.key}</span>
          <span className="flex-none text-label text-ink-secondary" aria-live="polite">
            {saveState === 'saving' ? '저장 중' : saveState === 'saved' ? '저장했습니다' : ''}
          </span>
          <button
            onClick={onClose}
            aria-label="닫기"
            className="flex-none rounded-md border border-line px-2 py-0.5 text-label text-ink-secondary hover:bg-inset hover:text-foreground"
          >
            닫기
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-4">

      {saveError && (
        <p className="m-0 mb-2 flex items-center gap-2 rounded-md border border-border bg-danger-surface px-3 py-1.5 text-body-sm text-danger">
          <Icon paths={icons.warning} size={14} className="flex-none" />
          {saveError}
        </p>
      )}

      <div className="grid grid-cols-2 gap-4">
        <div className="flex flex-col gap-2">
          <div>
            <label className="text-label text-ink-secondary">목표</label>
            <textarea rows={2} value={goal} disabled={offline}
              onChange={(e) => setGoal(e.target.value)}
              onBlur={() => goal !== (epic.goal ?? '') && void patch({ goal })}
              className={cn(field, 'resize-none')} />
          </div>
          <div>
            <label className="text-label text-ink-secondary">범위</label>
            <textarea rows={2} value={scope} disabled={offline}
              onChange={(e) => setScope(e.target.value)}
              onBlur={() => scope !== (epic.scope ?? '') && void patch({ scope })}
              className={cn(field, 'resize-none')} />
          </div>
          {/* 막대 드래그의 키보드 대체 경로 — 드래그만으로 되는 조작을 두지 않는다 */}
          <div className="flex gap-2">
            <div className="flex-1">
              <label htmlFor={`s-${epic.id}`} className="text-label text-ink-secondary">시작</label>
              <input id={`s-${epic.id}`} type="date" value={startsOn} disabled={offline}
                onChange={(e) => setStartsOn(e.target.value)}
                onBlur={() => startsOn !== (epic.startsOn ?? '') && void patch({ startsOn: startsOn || null })}
                className={cn(field, 'font-mono', dateState.level === 'warn' && !startsOn && 'border-warning')} />
            </div>
            <div className="flex-1">
              <label htmlFor={`e-${epic.id}`} className="text-label text-ink-secondary">종료</label>
              <input id={`e-${epic.id}`} type="date" value={endsOn} disabled={offline}
                onChange={(e) => setEndsOn(e.target.value)}
                onBlur={() => endsOn !== (epic.endsOn ?? '') && void patch({ endsOn: endsOn || null })}
                className={cn(field, 'font-mono', dateState.level === 'warn' && !endsOn && 'border-warning')} />
            </div>
          </div>

          {/*
            미정이면 **무엇이 꺼지는지** 말한다. 빈 칸만 남기면 «아직 안 정했다»가
            아니라 «안 정해도 되는 칸»으로 읽힌다.
          */}
          {dateState.level !== 'none' && (
            <p className={cn(
              'm-0 flex items-start gap-1.5 text-label',
              dateState.level === 'warn' ? 'text-warning' : 'text-ink-secondary',
            )}>
              {dateState.level === 'warn' && <Icon paths={icons.warning} size={12} className="mt-0.5 flex-none" />}
              <span className="min-w-0">
                {dateState.text}
                {!offline && (
                  <button
                    onClick={() => void setThisQuarter()}
                    className="ml-1.5 underline hover:text-foreground"
                  >
                    이번 분기로 잡기
                  </button>
                )}
              </span>
            </p>
          )}
        </div>

        <div className="flex flex-col gap-2">
          <p className="m-0 text-label text-ink-secondary">
            {epic.progress
              ? <>하위 이슈 <span className="font-mono text-foreground">{epic.progress.total}</span> (완료 <span className="font-mono text-foreground">{epic.progress.done}</span>) · 크기 <span className="font-mono text-foreground">{epic.progress.size}</span>
                {epic.delay && <span className="ml-1 font-medium text-danger">· 지연</span>}
                {/* 지연이 «없다»와 «못 잰다»는 다르다 — 미정이면 판정 자체가 안 돈다 */}
                {dateState.level !== 'none' && <span className="ml-1">· 지연 감지 꺼짐(기간 미정)</span>}</>
              : '하위 이슈 없음'}
          </p>

          {/* 완료 조건 — AI 초안 «넣기»가 착지하는 곳. 이 칸이 없으면 넣어도 안 보인다. */}
          <div>
            <p className="m-0 text-label text-ink-secondary">
              완료 조건
              {dod.length > 0 && (
                <span className="ml-1.5 font-mono text-mono-sm">{dod.filter((d) => d.checked).length} / {dod.length}</span>
              )}
            </p>
            {dod.length === 0
              ? <p className="m-0 mt-0.5 text-body-sm text-ink-secondary">아직 없습니다.</p>
              : (
                <ul className="m-0 mt-0.5 list-none">
                  {dod.map((d) => (
                    <li key={d.id} className="flex items-center gap-2 py-0.5 text-body-sm">
                      <input
                        type="checkbox" checked={d.checked} disabled={offline} id={`ep-dod-${d.id}`}
                        onChange={() => saveDod(dod.map((x) => (x.id === d.id ? { ...x, checked: !x.checked } : x)))}
                      />
                      <label htmlFor={`ep-dod-${d.id}`} className={cn('min-w-0 flex-1', d.checked && 'text-ink-secondary line-through')}>{d.text}</label>
                      <button
                        onClick={() => saveDod(dod.filter((x) => x.id !== d.id))} disabled={offline}
                        aria-label={`«${d.text}» 지우기`}
                        className="flex-none rounded p-0.5 text-ink-secondary hover:text-foreground disabled:opacity-50"
                      >
                        <Icon paths={icons.close} size={12} />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
          </div>

          {/*
            **선행 에픽.**

            R-33 의 접점표는 「의존 화살표 추가·제거」를 이 화면의 컨트롤로 적어 두었고,
            수용 기준은 「선행 에픽이 밀리면 후행에 경고가 붙는다」였다. 서버에는 라우트도
            순환 거부도 있었는데 **화면에 거는 자리가 없었다** — 그래서 아무 에픽도
            선후를 갖지 못했고, 경고가 붙을 일도 없었다.

            화살표를 그리지는 않는다. 선후는 「무엇보다 먼저」라는 **한 줄의 사실**이고,
            목록이 그걸 더 정확히 말한다 — 에픽이 열 개를 넘으면 선이 겹쳐 읽히지 않는다.
          */}
          <div className="flex flex-col gap-1.5">
            <p className="m-0 text-label text-ink-secondary">선행 에픽</p>
            {depErr && <p className="m-0 text-body-sm text-danger">{depErr}</p>}
            {epic.deps.length === 0
              ? <p className="m-0 text-body-sm text-ink-secondary">없습니다 — 이 에픽은 다른 것을 기다리지 않습니다.</p>
              : (
                <ul className="m-0 list-none">
                  {epic.deps.map((id) => {
                    const dep = epics.find((e) => e.id === id)
                    return (
                      <li key={id} className="flex items-center gap-2 border-b border-line py-1 text-body-sm last:border-b-0">
                        <span className="min-w-0 flex-1 truncate text-foreground">{dep?.title ?? id}</span>
                        <button
                          onClick={() => void changeDep('DELETE', id)}
                          disabled={offline}
                          aria-label={`«${dep?.title ?? id}» 선후 관계 끊기`}
                          className="flex-none rounded-md border border-line px-2 py-0.5 text-label text-ink-secondary hover:bg-inset hover:text-foreground disabled:opacity-50"
                        >
                          끊기
                        </button>
                      </li>
                    )
                  })}
                </ul>
              )}
            {/* 자기 자신과 이미 건 것은 고를 수 없다. 순환은 서버가 거절한다. */}
            <select
              value=""
              disabled={offline}
              onChange={(e) => { if (e.target.value) void changeDep('POST', e.target.value) }}
              aria-label="선행 에픽 추가"
              className={field}
            >
              <option value="">선행 에픽 추가…</option>
              {epics
                .filter((e) => e.id !== epic.id && !epic.deps.includes(e.id))
                .map((e) => <option key={e.id} value={e.id}>{e.title}</option>)}
            </select>
          </div>

          {/*
            **AI 에게 줄 근거.** 팀 문서만 근거로 삼으면 새 에픽은 채울 수가 없다 —
            읽을 게 없으니 「이 에픽의 목표를 정의한다」 같은 동어반복이 나온다.
            무엇을 하려는지는 이 에픽을 세운 사람이 알고 있고, 그 문장이 곧 근거다.

            다만 **한 칸으로 물으면 한 문장이 온다.** 「…고도화합니다」 한 줄로는
            목표도 범위도 완료 조건도 같은 말이 될 수밖에 없어서, 물음을 셋으로
            나눈다(`INSTRUCTION_FIELDS`). 셋 다 채우라고 강요하지는 않는다 —
            채운 칸만 근거로 실린다.
          */}
          <div className="flex flex-col gap-1.5">
            <p className="m-0 text-label text-ink-secondary">
              AI에게 줄 근거 {needsInstruction && <span className="text-warning">· 문서가 없어 이 칸들이 필요합니다</span>}
            </p>
            {INSTRUCTION_FIELDS.map((f) => (
              <div key={f.key}>
                <label htmlFor={`ins-${f.key}-${epic.id}`} className="text-label text-ink-secondary">{f.label}</label>
                <textarea
                  id={`ins-${f.key}-${epic.id}`}
                  rows={2}
                  value={ins[f.key]}
                  disabled={offline}
                  onChange={(e) => setIns({ ...ins, [f.key]: e.target.value })}
                  placeholder={f.placeholder}
                  className={cn(field, 'resize-y', needsInstruction && !said && 'border-warning')}
                />
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button onClick={() => void runDraft()} disabled={busy || !!aiReason}
              className="rounded-md bg-accent px-3 py-1.5 text-label font-medium text-accent-fg hover:bg-accent-hover disabled:opacity-50">
              {running === 'draft' ? 'AI가 읽는 중…' : 'AI로 채우기'}
            </button>
            <button onClick={() => void runSplit()} disabled={busy || !!aiReason}
              className="rounded-md border border-border px-3 py-1.5 text-label text-foreground hover:bg-inset disabled:opacity-50">
              {running === 'split' ? '후보를 만드는 중…' : '이슈로 쪼개기'}
            </button>
            {running && (
              <span className="text-label text-ink-secondary" aria-live="polite">1~3분 걸립니다 — 끝나면 창이 뜹니다. 창을 떠나도 실행은 계속됩니다.</span>
            )}
            {!running && aiReason && <span className="text-label text-ink-secondary">{aiReason}</span>}
          </div>
        </div>
      </div>

      {/*
        AI 초안 — 면 + 파선 + 배지 3중. 넣으면 이 흔적이 사라진다.
        **모달로 띄운다.** 40vh 트레이 안에 그리면 스크롤 밑에 숨어서,
        30초를 기다린 사용자에게는 «아무 일도 안 일어난 것»이 된다.
      */}
      {draft && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-scrim p-4"
          role="dialog" aria-modal="true" aria-label="AI 초안"
          onClick={() => setDraft(null)}
          onKeyDown={(e) => { if (e.key === 'Escape') setDraft(null) }}
        >
          <div
            className="flex max-h-[75vh] w-[600px] max-w-full flex-col overflow-hidden rounded-xl border border-dashed border-ai-line bg-panel"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex flex-none items-center gap-2 border-b border-line bg-ai-surface px-4 py-2.5">
              <span className="rounded-sm border border-ai-line px-1.5 py-0.5 text-label font-medium text-ai">AI 초안 · 사람 확정 전</span>
              <span className="min-w-0 flex-1 truncate text-body-sm text-ink-secondary">{epic.title}</span>
              <button
                onClick={() => setDraft(null)}
                className="flex-none rounded-md border border-line px-2 py-0.5 text-label text-ink-secondary hover:bg-inset hover:text-foreground"
              >
                닫기
              </button>
            </div>
            <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-3">
              {draft.drafts.map((d) => (
                <div key={d.field} className="rounded-md border border-border bg-card px-3 py-2">
                  <div className="flex items-center gap-2">
                    <span className="text-label text-ink-secondary">{FIELD_LABEL[d.field] ?? d.field}</span>
                    {d.grounds.length > 0 ? (
                      d.grounds.map((g) => (
                        <button key={g.id} onClick={() => setOpenGround(openGround === g.id ? null : g.id)}
                          className="rounded-sm border border-line bg-panel px-1.5 py-0.5 font-mono text-mono-sm text-ink-secondary hover:text-foreground">
                          {/* 서버가 사람 말로 된 이름을 같이 준다. ULID 는 마지막 수단이다 — 읽을 수 없다. */}
                          근거 · {g.label ?? (g.kind === 'user_input' ? '내가 적은 내용' : g.refId)}
                        </button>
                      ))
                    ) : (
                      <span className="rounded-sm border border-dashed border-border-strong px-1.5 py-0.5 font-mono text-mono-sm text-ink-secondary">
                        근거 없음
                      </span>
                    )}
                    <span className="flex-1" />
                    {(d.text !== null || (d.items?.length ?? 0) > 0) && (
                      <>
                        <button
                          onClick={() => applyDraft(d)}
                          className="rounded-md border border-border px-2 py-0.5 text-label font-medium text-success hover:bg-success-surface">넣기</button>
                        <button
                          onClick={() => dismissDraft(d.field)}
                          className="rounded-md border border-border px-2 py-0.5 text-label font-medium text-danger hover:bg-danger-surface">버리기</button>
                      </>
                    )}
                  </div>
                  {d.items && d.items.length > 0 ? (
                    <ul className="m-0 mt-1 list-none">
                      {d.items.map((it) => (
                        <li key={it.id} className="text-body-sm text-foreground">· {it.text}</li>
                      ))}
                    </ul>
                  ) : d.text !== null
                    ? <p className="m-0 mt-1 text-body-sm text-foreground">{d.text}</p>
                    : (
                      <p className={cn('m-0 mt-1 text-body-sm', d.reason === 'no_grounds' ? 'text-ink-secondary' : 'text-warning')}>
                        {DRAFT_REASON[d.reason ?? 'no_grounds'] ?? DRAFT_REASON.no_grounds}
                      </p>
                    )}
                  {d.grounds.filter((g) => g.id === openGround).map((g) => (
                    <p key={g.id} className="m-0 mt-2 rounded-md bg-panel px-2 py-1 text-body-sm text-ink-secondary">{g.quote}</p>
                  ))}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* 쪼개기 후보 — 아직 만들어지지 않았다. 초안과 같은 이유로 모달이다. */}
      {split && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-scrim p-4"
          role="dialog" aria-modal="true" aria-label="이슈 후보"
          onClick={() => setSplit(null)}
          onKeyDown={(e) => { if (e.key === 'Escape') setSplit(null) }}
        >
          <div
            className="flex max-h-[75vh] w-[640px] max-w-full flex-col overflow-hidden rounded-xl border border-dashed border-ai-line bg-panel"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex flex-none items-center gap-2 border-b border-line bg-ai-surface px-4 py-2.5">
              <span className="rounded-sm border border-ai-line px-1.5 py-0.5 text-label font-medium text-ai">AI 후보 · 사람 확정 전</span>
              <p className="m-0 min-w-0 flex-1 text-body-sm text-foreground">
                {split.candidates.length > 0
                  ? <><b>후보 {split.candidates.length}건</b> — 아직 만들어지지 않았습니다.</>
                  : emptyReason(split)}
              </p>
              <button
                onClick={() => setSplit(null)}
                className="flex-none rounded-md border border-line px-2 py-0.5 text-label text-ink-secondary hover:bg-inset hover:text-foreground"
              >
                닫기
              </button>
            </div>
            <div className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto p-3">
            {split.candidates.map((c, i) => (
              <CandidateCard
                key={i}
                index={i}
                candidate={c}
                picked={picked.has(i)}
                onToggle={(on) => {
                  const n = new Set(picked)
                  if (on) n.add(i); else n.delete(i)
                  setPicked(n)
                }}
                onPatch={(patch) => {
                  const next = [...split.candidates]; next[i] = { ...c, ...patch }
                  setSplit({ ...split, candidates: next })
                  /*
                    **제목을 고치면 중복 판정을 다시 받는다.**

                    판정은 처음 만들 때 한 번만 했다. 그래서 「이미 있음」이 붙은 후보의
                    제목을 바꿔도 표식이 그대로 남고, 반대로 이미 있는 것과 같게 고쳐도
                    아무 말이 없었다 — 사람은 그 표식을 믿고 누른다.
                  */
                  if (patch.title !== undefined) void redupe(next)
                }}
              />
            ))}
            </div>
            <div className="flex flex-none justify-end border-t border-line px-3 py-2">
              <button onClick={() => void createPicked()} disabled={picked.size === 0 || busy}
                className="rounded-md bg-accent px-3 py-1.5 text-label font-medium text-accent-fg disabled:opacity-50">
                {busy ? '만드는 중…' : `선택한 ${picked.size}건 만들기`}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 10초 되돌리기 — 트레이 안이면 접혀서 못 본다. 화면에 고정해 띄운다. */}
        </div>
      </div>

      {undoToken && (
        <div
          className="fixed bottom-4 left-1/2 z-50 flex -translate-x-1/2 items-center gap-2 rounded-lg border border-border-strong bg-card px-4 py-2.5 text-body-sm text-foreground shadow-lg"
          role="status" aria-live="polite"
          onClick={(e) => e.stopPropagation()}
        >
          만들었습니다.
          <button onClick={() => void undo()} className="text-accent-strong underline">되돌리기</button>
        </div>
      )}
    </div>
  )
}
