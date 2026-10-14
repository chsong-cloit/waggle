import { useCallback, useEffect, useMemo, useState } from 'react'
import { api, ApiError } from '@/lib/api'
import { cn } from '@/lib/cn'
import { OfflineNotice } from '@/components/primitives'

/**
 * `calendar` — 캘린더(R-111 · R-78). 시안 Cal1~3.
 *
 * **한 겹이 아니다.** 팀 일정과 내 이슈 기간은 다른 종류의 것이고, 레이어로 껐다
 * 켤 수 있다. 회사 일정 같은 바깥 겹은 없다 — 여기 있는 것은 이 팀이 만든 것뿐이다.
 *
 * 일정에 이슈를 걸면 **그 이슈의 상세에 «관련 일정»으로 상호 표시된다**(시안 Cal2).
 * 한쪽에서만 보이면 다른 쪽에서 왜 이 날짜가 잡혔는지 알 수 없다.
 */

interface CalItem {
  id: string
  kind?: string
  title: string
  subtitle?: string
  startsAt: string | null
  endsAt: string | null
  source?: string
}

type Layer = 'event' | 'sprint' | 'issue'

const LAYER_LABEL: Record<Layer, string> = { event: '팀 일정', sprint: '스프린트', issue: '내 이슈 기간' }

const DAY_NAMES = ['월', '화', '수', '목', '금', '토', '일']

function ymd(d: Date): string { return d.toISOString().slice(0, 10) }
function startOfMonthGrid(base: Date): Date {
  const first = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth(), 1))
  const shift = (first.getUTCDay() + 6) % 7 // 월요일 시작
  return new Date(first.getTime() - shift * 86_400_000)
}

export function Calendar() {
  const [base, setBase] = useState(() => new Date())
  const [mode, setMode] = useState<'month' | 'week'>('month')
  const [items, setItems] = useState<CalItem[]>([])
  const [editing, setEditing] = useState<CalItem | null>(null)
  const [layers, setLayers] = useState<Set<Layer>>(new Set(['event', 'sprint', 'issue']))
  const [failed, setFailed] = useState<string | null>(null)
  const [offline, setOffline] = useState(false)
  const [creating, setCreating] = useState<string | null>(null)

  const days = useMemo(() => {
    if (mode === 'week') {
      const shift = (base.getUTCDay() + 6) % 7
      const start = new Date(base.getTime() - shift * 86_400_000)
      return Array.from({ length: 7 }, (_, i) => new Date(start.getTime() + i * 86_400_000))
    }
    const start = startOfMonthGrid(base)
    return Array.from({ length: 42 }, (_, i) => new Date(start.getTime() + i * 86_400_000))
  }, [base, mode])

  const load = useCallback(async () => {
    const from = ymd(days[0])
    const to = ymd(days[days.length - 1])
    try {
      setItems(await api.get<CalItem[]>(`/api/calendar?from=${from}&to=${to}`))
      setOffline(false); setFailed(null)
    } catch (e) {
      const err = e as ApiError
      setOffline(err.isOffline); setFailed(err.message)
    }
  }, [days])

  useEffect(() => { void load() }, [load])

  const layerOf = (i: CalItem): Layer =>
    i.kind === 'sprint' ? 'sprint' : i.kind === 'issue' ? 'issue' : 'event'

  const onDay = (d: Date): CalItem[] => {
    const key = ymd(d)
    return items.filter((i) => {
      if (!layers.has(layerOf(i))) return false
      const s = i.startsAt ? ymd(new Date(i.startsAt)) : null
      const e = i.endsAt ? ymd(new Date(i.endsAt)) : s
      if (!s) return false
      return key >= s && key <= (e ?? s)
    })
  }

  const title = mode === 'month'
    ? `${base.getUTCFullYear()}년 ${base.getUTCMonth() + 1}월`
    : `${base.getUTCFullYear()}년 ${base.getUTCMonth() + 1}월 ${base.getUTCDate()}일 주`

  const shift = (n: number) => setBase((b) => new Date(b.getTime() + n * (mode === 'month' ? 30 : 7) * 86_400_000))

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <header className="flex h-12 flex-none items-center gap-3 border-b border-border bg-panel px-4">
        <h1 className="m-0 flex-none text-heading text-foreground">캘린더</h1>
        <div className="flex flex-none items-center gap-1">
          <button onClick={() => shift(-1)} aria-label="이전" className="rounded-md px-2 py-1 text-label text-ink-secondary hover:bg-inset hover:text-foreground">←</button>
          <span className="min-w-32 text-center text-body-sm text-foreground">{title}</span>
          <button onClick={() => shift(1)} aria-label="다음" className="rounded-md px-2 py-1 text-label text-ink-secondary hover:bg-inset hover:text-foreground">→</button>
          <button onClick={() => setBase(new Date())} className="rounded-md border border-line px-2 py-0.5 text-label text-foreground hover:bg-inset">오늘</button>
        </div>
        <div className="flex flex-none gap-1" role="group" aria-label="보기 단위">
          {([['month', '월'], ['week', '주']] as const).map(([id, label]) => (
            <button
              key={id}
              onClick={() => setMode(id)}
              aria-pressed={mode === id}
              className={cn('rounded-md px-2.5 py-1 text-label', mode === id ? 'bg-inset font-semibold text-foreground' : 'text-ink-secondary hover:bg-inset')}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="flex-1" />
        <button
          onClick={() => setCreating(ymd(new Date()))}
          disabled={offline}
          className="flex-none rounded-md bg-accent px-3 py-1 text-label font-medium text-accent-fg hover:bg-accent-hover disabled:opacity-60"
        >
          새 일정
        </button>
      </header>

      {/*
        겹 고르기는 머리에서 내려온다. 제목·이동·보기 단위·새 일정까지 한 줄에
        얹으니 좁은 창에서 체크박스 셋이 버튼을 밀어냈다 — 머리는 높이가 고정이라
        밀린 것이 줄바꿈되지 않고 잘린다.
      */}
      <div className="flex flex-none flex-wrap items-center gap-x-4 gap-y-1 border-b border-line px-4 py-1.5">
        <span className="text-label text-ink-secondary">표시할 겹</span>
        {(Object.keys(LAYER_LABEL) as Layer[]).map((l) => (
          <label key={l} className="flex items-center gap-1.5 text-label text-foreground">
            <input
              type="checkbox"
              checked={layers.has(l)}
              onChange={() => setLayers((p) => {
                const n = new Set(p)
                if (n.has(l)) n.delete(l)
                else n.add(l)
                return n
              })}
            />
            {LAYER_LABEL[l]}
          </label>
        ))}
      </div>

      {offline && <OfflineNotice />}
      {failed && !offline && <p className="m-0 flex-none border-b border-line bg-danger-surface px-4 py-2 text-body-sm text-danger">{failed}</p>}

      <div className="min-h-0 min-w-0 flex-1 overflow-auto p-4">
        <div className="grid grid-cols-7 gap-px rounded-lg border border-line bg-line">
          {DAY_NAMES.map((d) => (
            <div key={d} className="bg-panel px-2 py-1 text-center text-label font-semibold text-ink-secondary">{d}</div>
          ))}
          {days.map((d) => {
            const inMonth = mode === 'week' || d.getUTCMonth() === base.getUTCMonth()
            const isToday = ymd(d) === ymd(new Date())
            const list = onDay(d)
            return (
              <div
                key={ymd(d)}
                className={cn('group min-h-24 bg-canvas p-1.5', !inMonth && 'opacity-50')}
              >
                <div className="flex items-center gap-1">
                  <span className={cn('font-mono text-mono-sm', isToday ? 'rounded-sm bg-accent px-1 font-semibold text-accent-fg' : 'text-ink-secondary')}>
                    {d.getUTCDate()}
                  </span>
                  <div className="flex-1" />
                  <button
                    onClick={() => setCreating(ymd(d))}
                    aria-label={`${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일에 일정 추가`}
                    className="rounded px-1 text-label text-ink-secondary opacity-0 transition-opacity hover:bg-inset hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100"
                  >
                    +
                  </button>
                </div>
                <ul className="m-0 mt-1 list-none">
                  {list.slice(0, 4).map((i) => (
                    <DayItem
                      key={`${i.id}-${ymd(d)}`} item={i} layer={layerOf(i)} day={ymd(d)}
                      onEdit={layerOf(i) === 'event' ? setEditing : undefined}
                    />
                  ))}
                  {list.length > 4 && (
                    <li className="px-1 text-label text-ink-secondary">+{list.length - 4}건</li>
                  )}
                </ul>
              </div>
            )
          })}
        </div>

        <p className="m-0 mt-3 text-body-sm text-ink-secondary">
          이슈 기간은 이슈에서 정합니다.
        </p>
      </div>

      {creating && (
        <NewEvent
          date={creating}
          onCancel={() => setCreating(null)}
          onCreated={() => { setCreating(null); void load() }}
        />
      )}

      {editing && (
        <EditEvent
          item={editing}
          onCancel={() => setEditing(null)}
          onDone={() => { setEditing(null); void load() }}
        />
      )}
    </div>
  )
}

/** 겹마다 **형태가 다르다** — 색만으로 갈라 놓으면 흑백·색각 이상에서 사라진다. */
function DayItem({ item, layer, day, onEdit }: { item: CalItem; layer: Layer; day: string; onEdit?: (i: CalItem) => void }) {
  const start = item.startsAt ? ymd(new Date(item.startsAt)) : null
  const end = item.endsAt ? ymd(new Date(item.endsAt)) : start
  const isStart = day === start
  const isEnd = day === end
  const spans = start !== end

  const time = item.startsAt && layer === 'event'
    ? new Date(item.startsAt).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' })
    : null

  // 이슈 겹은 `title` 이 이슈 키이고 제목은 `subtitle` 로 온다 — 키만 띄우면
  // 달력에서 «WGL-142» 여덟 줄을 보고 어느 것이 무엇인지 알 수 없다.
  const name = layer === 'issue' && item.subtitle ? `${item.title} ${item.subtitle}` : item.title
  const label = spans
    ? isStart ? `${name} · 시작` : isEnd ? `${name} · 종료` : `${name} · 계속`
    : name

  const href = layer === 'issue' ? `#/issue?key=${item.title}` : layer === 'sprint' ? '#/board' : undefined
  const body = (
    <span className="flex items-center gap-1 truncate">
      <span
        className={cn(
          'size-1.5 flex-none',
          layer === 'sprint' ? 'rounded-full bg-series-3'
          : layer === 'issue' ? 'rounded-sm bg-series-2'
          : 'rotate-45 bg-accent-bar',
        )}
        aria-hidden="true"
      />
      {time && <span className="flex-none font-mono text-mono-sm text-ink-secondary">{time}</span>}
      <span className="truncate">{label}</span>
    </span>
  )

  return (
    <li className="px-0.5 py-0.5 text-label text-foreground">
      {href
        ? <a href={href} className="block truncate text-foreground no-underline hover:underline">{body}</a>
        /*
          팀 일정은 **누르면 고칠 수 있다.** 예전에는 만들기만 되고 고치거나 지울 길이
          없었다 — 시각을 잘못 적으면 그 줄이 그대로 굳었다. 스프린트·이슈 층은 여기서
          만든 것이 아니므로 각자의 화면으로 보낸다(위의 `href`).
        */
        : onEdit
          ? (
            <button
              onClick={() => onEdit(item)}
              className="block w-full truncate rounded px-0 text-left text-foreground hover:bg-inset"
            >
              {body}
            </button>
          )
          : body}
    </li>
  )
}

/**
 * 있는 일정을 고치거나 지운다.
 *
 * 예전에는 «새 일정» 만 있었다. 시각을 잘못 적거나 취소된 회의가 생기면 그 줄이
 * 달력에 그대로 굳었고, 사람은 달력을 못 믿게 된다 — 안 지워지는 일정이 하나라도
 * 있으면 나머지도 의심한다.
 */
function EditEvent({ item, onCancel, onDone }: { item: CalItem; onCancel: () => void; onDone: () => void }) {
  const at = item.startsAt ? new Date(item.startsAt) : new Date()
  const [title, setTitle] = useState(item.title)
  const [day, setDay] = useState(ymd(at))
  const [time, setTime] = useState(at.toISOString().slice(11, 16))
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true); setErr(null)
    try { await fn(); onDone() }
    catch (e) { setErr((e as ApiError).message); setBusy(false) }
  }

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-scrim p-4" role="dialog" aria-modal="true" aria-label="일정 고치기">
      <div className="w-full max-w-sm rounded-xl border border-line bg-panel p-4">
        <h2 className="m-0 text-body font-semibold text-foreground">일정 고치기</h2>
        {err && <p className="m-0 mt-1 text-body-sm text-danger">{err}</p>}
        <label className="mt-3 block text-label text-ink-secondary">제목</label>
        <input value={title} onChange={(e) => setTitle(e.target.value)} autoFocus className="mt-1 w-full rounded-md border border-line bg-canvas px-2.5 py-1.5 text-body-sm text-foreground" />
        <div className="mt-2 flex gap-2">
          <label className="flex-1">
            <span className="block text-label text-ink-secondary">날짜</span>
            <input type="date" value={day} onChange={(e) => setDay(e.target.value)} className="mt-1 w-full rounded-md border border-line bg-canvas px-2 py-1.5 text-body-sm text-foreground" />
          </label>
          <label className="flex-1">
            <span className="block text-label text-ink-secondary">시각</span>
            <input type="time" value={time} onChange={(e) => setTime(e.target.value)} className="mt-1 w-full rounded-md border border-line bg-canvas px-2 py-1.5 text-body-sm text-foreground" />
          </label>
        </div>
        <div className="mt-3 flex items-center gap-2">
          <button
            onClick={() => void run(() => api.delete(`/api/calendar/events/${item.id}`))}
            disabled={busy}
            className="rounded-md border border-line px-3 py-1.5 text-label text-danger hover:bg-inset disabled:opacity-60"
          >
            삭제
          </button>
          <div className="flex-1" />
          <button onClick={onCancel} disabled={busy} className="rounded-md border border-line px-3 py-1.5 text-label text-foreground hover:bg-inset disabled:opacity-60">취소</button>
          <button
            onClick={() => void run(() => api.patch(`/api/calendar/events/${item.id}`, {
              title: title.trim(), startsAt: `${day}T${time}:00.000Z`,
            }))}
            disabled={busy || !title.trim()}
            className="rounded-md bg-accent px-3 py-1.5 text-label font-medium text-accent-fg hover:bg-accent-hover disabled:opacity-60"
          >
            저장
          </button>
        </div>
      </div>
    </div>
  )
}

function NewEvent({ date, onCancel, onCreated }: { date: string; onCancel: () => void; onCreated: () => void }) {
  const [title, setTitle] = useState('')
  const [day, setDay] = useState(date)
  const [time, setTime] = useState('10:00')
  const [issueKey, setIssueKey] = useState('')
  const [err, setErr] = useState<string | null>(null)

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-scrim p-4" role="dialog" aria-modal="true" aria-label="새 일정">
      <div className="w-full max-w-sm rounded-xl border border-line bg-panel p-4">
        <h2 className="m-0 text-body font-semibold text-foreground">새 일정</h2>
        {err && <p className="m-0 mt-1 text-body-sm text-danger">{err}</p>}
        <label className="mt-3 block text-label text-ink-secondary">제목</label>
        <input value={title} onChange={(e) => setTitle(e.target.value)} autoFocus placeholder="배포 리허설" className="mt-1 w-full rounded-md border border-line bg-canvas px-2.5 py-1.5 text-body-sm text-foreground" />
        <div className="mt-2 flex gap-2">
          <label className="flex-1">
            <span className="block text-label text-ink-secondary">날짜</span>
            <input type="date" value={day} onChange={(e) => setDay(e.target.value)} className="mt-1 w-full rounded-md border border-line bg-canvas px-2 py-1.5 text-body-sm text-foreground" />
          </label>
          <label className="flex-1">
            <span className="block text-label text-ink-secondary">시각</span>
            <input type="time" value={time} onChange={(e) => setTime(e.target.value)} className="mt-1 w-full rounded-md border border-line bg-canvas px-2 py-1.5 text-body-sm text-foreground" />
          </label>
        </div>
        <label className="mt-2 block text-label text-ink-secondary">관련 이슈 (키)</label>
        <input value={issueKey} onChange={(e) => setIssueKey(e.target.value)} placeholder="WGL-142" className="mt-1 w-full rounded-md border border-line bg-canvas px-2.5 py-1.5 font-mono text-mono-sm text-foreground" />
        <p className="m-0 mt-1 text-label text-ink-secondary">그 이슈의 상세에도 «관련 일정»으로 함께 뜹니다.</p>
        <div className="mt-3 flex justify-end gap-2">
          <button onClick={onCancel} className="rounded-md border border-line px-3 py-1.5 text-label text-foreground hover:bg-inset">취소</button>
          <button
            onClick={async () => {
              if (!title.trim()) { setErr('일정 제목을 입력하세요.'); return }
              try {
                const ev = await api.post<{ id: string }>('/api/calendar/events', {
                  title: title.trim(),
                  startsAt: `${day}T${time}:00.000Z`,
                })
                if (issueKey.trim()) {
                  const issue = await api.get<{ id: string }>(`/api/issues/${issueKey.trim()}`).catch(() => null)
                  if (!issue) { setErr(`«${issueKey.trim()}» 이슈를 찾지 못해 일정만 만들었습니다.`); onCreated(); return }
                  await api.post(`/api/calendar/events/${ev.id}/links`, { issueId: issue.id })
                }
                onCreated()
              } catch (e) { setErr((e as ApiError).message) }
            }}
            disabled={!title.trim()}
            className="rounded-md bg-accent px-3 py-1.5 text-label font-medium text-accent-fg hover:bg-accent-hover disabled:opacity-60"
          >
            만들기
          </button>
        </div>
      </div>
    </div>
  )
}
