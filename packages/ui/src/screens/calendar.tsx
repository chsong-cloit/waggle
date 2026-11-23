import { useCallback, useEffect, useId, useMemo, useState } from 'react'
import { api, ApiError, errorText } from '@/lib/api'
import { cn } from '@/lib/cn'
import { dateOnly, localHm, localMidnight, localToIso, localYmd } from '@/lib/local-date'
import { OfflineNotice } from '@/components/primitives'
import { Icon, icons } from '@/components/icon'

/**
 * `calendar` — 캘린더(R-111 · R-78). 시안 Cal1~3.
 *
 * **한 겹이 아니다.** 팀 일정과 내 이슈 기간은 다른 종류의 것이고, 레이어로 껐다
 * 켤 수 있다. 회사 일정 같은 바깥 겹은 없다 — 여기 있는 것은 이 팀이 만든 것뿐이다.
 *
 * 일정에 이슈를 걸면 **그 이슈의 상세에 «관련 일정»으로 상호 표시된다**(시안 Cal2).
 * 한쪽에서만 보이면 다른 쪽에서 왜 이 날짜가 잡혔는지 알 수 없다.
 *
 * **날짜·시각은 보는 사람의 시간대다**(`lib/local-date`). 예전에는 달력을 UTC 날짜로 그리고
 * 적은 시각을 `…T10:00:00.000Z`(UTC 10시)로 보내, 한국에서 «10:00» 이 오후 7시로 떴고
 * 달 제목·«오늘» 표시가 0~9시 동안 하루 늦었다. 이슈 기간·스프린트처럼 **날짜만 있는 것**은
 * 시간대로 옮기지 않는다(옮기면 서쪽 나라에서 하루 앞당겨진다).
 *
 * 팀 일정은 **만든 사람과 팀장·관리자만** 고친다 — 서버가 일정마다 `canEdit` 을 준다.
 * 고칠 수 없는 일정에는 고치기 창을 여는 단추를 그리지 않는다(서버도 403).
 */

interface CalItem {
  id: string
  kind?: string
  title: string
  subtitle?: string
  startsAt: string | null
  endsAt: string | null
  source?: string
  /** 팀 일정만 — 이 사람이 고치고 지울 수 있나(서버 판정). */
  canEdit?: boolean
}

type Layer = 'event' | 'sprint' | 'issue'

const LAYER_LABEL: Record<Layer, string> = { event: '팀 일정', sprint: '스프린트', issue: '내 이슈 기간' }

const DAY_NAMES = ['월', '화', '수', '목', '금', '토', '일']

/** 그 날에서 `n` 일 — 현지 달력으로 센다(24시간을 더하면 서머타임 날에 날짜가 어긋난다). */
function plusDays(d: Date, n: number): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)
}
/** 그 주의 월요일. */
function mondayOf(d: Date): Date {
  return plusDays(d, -((d.getDay() + 6) % 7))
}

/**
 * 달을 옮긴다 — **날짜는 그 달에 있는 만큼만.**
 * 예전에는 30일을 더해서 1월 31일 → 3월 2일로 2월을 건너뛰었다(29·30·31일에서 짧은 달마다).
 */
function shiftMonth(d: Date, n: number): Date {
  const y = d.getFullYear()
  const m = d.getMonth() + n
  const last = new Date(y, m + 1, 0).getDate()
  return new Date(y, m, Math.min(d.getDate(), last))
}

/** 그 일정이 걸친 첫날·끝날(`YYYY-MM-DD`). 팀 일정은 시각이라 현지 날짜로, 나머지는 날짜 그대로. */
function spanOf(i: CalItem, layer: Layer): { start: string | null; end: string | null } {
  if (layer === 'event') {
    const start = i.startsAt ? localYmd(new Date(i.startsAt)) : null
    return { start, end: i.endsAt ? localYmd(new Date(i.endsAt)) : start }
  }
  const start = i.startsAt ? dateOnly(i.startsAt) : i.endsAt ? dateOnly(i.endsAt) : null
  return { start, end: i.endsAt ? dateOnly(i.endsAt) : start }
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
  /** 일은 됐는데 덧붙일 말이 있을 때(이슈를 못 찾아 일정만 만들었다 등). 창을 닫은 뒤에도 보인다. */
  const [notice, setNotice] = useState<string | null>(null)

  const days = useMemo(() => {
    if (mode === 'week') {
      const start = mondayOf(base)
      return Array.from({ length: 7 }, (_, i) => plusDays(start, i))
    }
    const start = mondayOf(new Date(base.getFullYear(), base.getMonth(), 1)) // 월요일 시작
    return Array.from({ length: 42 }, (_, i) => plusDays(start, i))
  }, [base, mode])

  const load = useCallback(async () => {
    // 보는 사람의 하루 경계를 **시각으로** 보낸다 — 날짜로 보내면 서버가 UTC 자정으로 자른다.
    const from = localMidnight(localYmd(days[0]!)).toISOString()
    const to = new Date(localMidnight(localYmd(plusDays(days[days.length - 1]!, 1))).getTime() - 1).toISOString()
    try {
      setItems(await api.get<CalItem[]>(`/api/calendar?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`))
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
    const key = localYmd(d)
    return items.filter((i) => {
      const layer = layerOf(i)
      if (!layers.has(layer)) return false
      const { start, end } = spanOf(i, layer)
      if (!start) return false
      return key >= start && key <= (end ?? start)
    })
  }

  const title = mode === 'month'
    ? `${base.getFullYear()}년 ${base.getMonth() + 1}월`
    : `${base.getFullYear()}년 ${base.getMonth() + 1}월 ${base.getDate()}일 주`

  const shift = (n: number) => setBase((b) => (mode === 'month' ? shiftMonth(b, n) : plusDays(b, n * 7)))
  const today = localYmd(new Date())
  const openNew = (day: string) => { setNotice(null); setCreating(day) }

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <header className="flex h-12 flex-none items-center gap-3 border-b border-border bg-panel px-4">
        <h1 className="m-0 flex-none text-heading text-foreground">캘린더</h1>
        <div className="flex flex-none items-center gap-1">
          <button onClick={() => shift(-1)} aria-label="이전" className="inline-flex h-7 w-7 items-center justify-center rounded-md text-ink-secondary hover:bg-inset hover:text-foreground"><Icon paths={icons.chevronLeft} size={16} /></button>
          <span className="min-w-32 text-center text-body-sm text-foreground">{title}</span>
          <button onClick={() => shift(1)} aria-label="다음" className="inline-flex h-7 w-7 items-center justify-center rounded-md text-ink-secondary hover:bg-inset hover:text-foreground"><Icon paths={icons.chevronRight} size={16} /></button>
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
          onClick={() => openNew(today)}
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
      {notice && <p role="status" className="m-0 flex-none border-b border-line bg-warning-surface px-4 py-2 text-body-sm text-warning">{notice}</p>}

      <div className="min-h-0 min-w-0 flex-1 overflow-auto p-4">
        <div className="grid grid-cols-7 gap-px rounded-lg border border-line bg-line">
          {DAY_NAMES.map((d) => (
            <div key={d} className="bg-panel px-2 py-1 text-center text-label font-semibold text-ink-secondary">{d}</div>
          ))}
          {days.map((d) => {
            const key = localYmd(d)
            const inMonth = mode === 'week' || d.getMonth() === base.getMonth()
            const isToday = key === today
            const list = onDay(d)
            return (
              /* 칸마다 날짜 이름을 단다 — 화면 낭독기가 숫자 «24» 만 읽으면 몇 월인지 모른다 */
              <div
                key={key}
                role="group"
                aria-label={`${d.getMonth() + 1}월 ${d.getDate()}일`}
                aria-current={isToday ? 'date' : undefined}
                className={cn('group min-h-24 bg-canvas p-1.5', !inMonth && 'opacity-50')}
              >
                <div className="flex items-center gap-1">
                  <span className={cn('font-mono text-mono-sm', isToday ? 'rounded-sm bg-accent px-1 font-semibold text-accent-fg' : 'text-ink-secondary')}>
                    {d.getDate()}
                  </span>
                  <div className="flex-1" />
                  <button
                    onClick={() => openNew(key)}
                    aria-label={`${d.getMonth() + 1}월 ${d.getDate()}일에 일정 추가`}
                    className="rounded px-1 text-label text-ink-secondary opacity-0 transition-opacity hover:bg-inset hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100"
                  >
                    +
                  </button>
                </div>
                <ul className="m-0 mt-1 list-none">
                  {list.slice(0, 4).map((i) => (
                    <DayItem
                      key={`${i.id}-${key}`} item={i} layer={layerOf(i)} day={key}
                      // 고칠 수 있는 일정만 누르면 창이 열린다 — 남의 일정은 글로만 선다
                      onEdit={layerOf(i) === 'event' && i.canEdit ? setEditing : undefined}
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
          onCreated={(note) => { setCreating(null); setNotice(note ?? null); void load() }}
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
  const { start, end } = spanOf(item, layer)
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
    ? isStart ? `${name}, 시작` : isEnd ? `${name}, 종료` : `${name}, 계속`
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
  // 적었던 그대로 — 현지 날짜·시각으로 읽는다(예전에는 UTC 로 읽어 칸과 달력이 다른 시각을 말했다).
  const [day, setDay] = useState(localYmd(at))
  const [time, setTime] = useState(localHm(at))
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const titleId = useId()

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true); setErr(null)
    try { await fn(); onDone() }
    catch (e) { setErr(errorText(e)); setBusy(false) }
  }

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-scrim p-4" role="dialog" aria-modal="true" aria-label="일정 고치기">
      <div className="w-full max-w-sm rounded-xl border border-line bg-panel p-4">
        <h2 className="m-0 text-body font-semibold text-foreground">일정 고치기</h2>
        {err && <p className="m-0 mt-1 text-body-sm text-danger">{err}</p>}
        <label htmlFor={titleId} className="mt-3 block text-label text-ink-secondary">제목</label>
        <input id={titleId} value={title} onChange={(e) => setTitle(e.target.value)} autoFocus className="mt-1 w-full rounded-md border border-line bg-canvas px-2.5 py-1.5 text-body-sm text-foreground" />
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
              title: title.trim(), startsAt: localToIso(day, time),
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

/**
 * 새 일정. 다 되면 `onCreated()`, **일정은 만들었는데 덧붙일 말이 있으면** `onCreated(말)` —
 * 창을 닫으면서 말을 버리면 사람은 이슈가 걸린 줄 안다(예전에는 말을 세운 바로 다음 줄에서 창을 닫았다).
 */
function NewEvent({ date, onCancel, onCreated }: { date: string; onCancel: () => void; onCreated: (note?: string) => void }) {
  const [title, setTitle] = useState('')
  const [day, setDay] = useState(date)
  const [time, setTime] = useState('10:00')
  const [issueKey, setIssueKey] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const titleId = useId()
  const issueId = useId()

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-scrim p-4" role="dialog" aria-modal="true" aria-label="새 일정">
      <div className="w-full max-w-sm rounded-xl border border-line bg-panel p-4">
        <h2 className="m-0 text-body font-semibold text-foreground">새 일정</h2>
        {err && <p className="m-0 mt-1 text-body-sm text-danger">{err}</p>}
        <label htmlFor={titleId} className="mt-3 block text-label text-ink-secondary">제목</label>
        <input id={titleId} value={title} onChange={(e) => setTitle(e.target.value)} autoFocus placeholder="배포 리허설" className="mt-1 w-full rounded-md border border-line bg-canvas px-2.5 py-1.5 text-body-sm text-foreground" />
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
        <label htmlFor={issueId} className="mt-2 block text-label text-ink-secondary">관련 이슈 (키)</label>
        <input id={issueId} value={issueKey} onChange={(e) => setIssueKey(e.target.value)} placeholder="WGL-142" className="mt-1 w-full rounded-md border border-line bg-canvas px-2.5 py-1.5 font-mono text-mono-sm text-foreground" />
        <p className="m-0 mt-1 text-label text-ink-secondary">그 이슈의 상세에도 '관련 일정'으로 함께 뜹니다.</p>
        <div className="mt-3 flex justify-end gap-2">
          <button onClick={onCancel} className="rounded-md border border-line px-3 py-1.5 text-label text-foreground hover:bg-inset">취소</button>
          <button
            onClick={async () => {
              if (!title.trim()) { setErr('일정 제목을 입력하세요.'); return }
              setBusy(true)
              let ev: { id: string }
              try {
                // 적은 시각은 **이 사람의 시각**이다 — 예전에는 `…T10:00:00.000Z`(UTC 10시)로 보냈다.
                ev = await api.post<{ id: string }>('/api/calendar/events', {
                  title: title.trim(),
                  startsAt: localToIso(day, time),
                })
              } catch (e) { setErr(errorText(e)); setBusy(false); return }
              const key = issueKey.trim()
              if (!key) { onCreated(); return }
              // 일정은 이미 생겼다 — 이슈를 못 걸면 창을 닫고 그 사실을 달력 위에 남긴다(다시 누르면 일정이 둘이 된다).
              const missed = `'${key}' 이슈를 찾지 못해 일정만 만들었습니다.`
              const issue = await api.get<{ id: string }>(`/api/issues/${key}`).catch(() => null)
              if (!issue) { onCreated(missed); return }
              try { await api.post(`/api/calendar/events/${ev.id}/links`, { issueId: issue.id }) }
              catch { onCreated(missed); return }
              onCreated()
            }}
            disabled={busy || !title.trim()}
            className="rounded-md bg-accent px-3 py-1.5 text-label font-medium text-accent-fg hover:bg-accent-hover disabled:opacity-60"
          >
            만들기
          </button>
        </div>
      </div>
    </div>
  )
}
