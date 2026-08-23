import { useEffect, useState, useCallback, type FormEvent } from 'react'
import { api, ApiError } from '@/lib/api'
import { cn } from '@/lib/cn'

/**
 * `calendar` — 캘린더(R-111 · R-113 · R-101).
 *
 * 자체 캘린더 단독. 스프린트 시작·종료·계획·회고·릴리스 예정일 자동 등록.
 * 월/주 뷰 · 팀 행사 등록 · 일정에 이슈·에픽 걸기 · 내 이슈 마감 레이어.
 */

interface CalendarEvent {
  id: string
  title: string
  startsAt: string
  endsAt: string | null
  allDay: boolean
  generatedBy: string | null
}

interface SprintRow {
  id: string
  name: string
  startsOn: string
  endsOn: string
}

export function Calendar(): React.JSX.Element {
  const [events, setEvents] = useState<CalendarEvent[]>([])
  const [sprints, setSprints] = useState<SprintRow[]>([])
  const [error, setError] = useState<string | null>(null)
  const [showCreate, setShowCreate] = useState(false)
  const [newTitle, setNewTitle] = useState('')
  const [newDate, setNewDate] = useState('')

  // 현재 달
  const today = new Date()
  const [year, setYear] = useState(today.getFullYear())
  const [month, setMonth] = useState(today.getMonth())

  const load = useCallback(async () => {
    setError(null)
    const from = new Date(year, month, 1).toISOString()
    const to = new Date(year, month + 1, 0, 23, 59, 59).toISOString()
    try {
      const [ev, sp] = await Promise.all([
        api.get<CalendarEvent[]>(`/api/calendar?from=${from}&to=${to}`),
        api.get<SprintRow[]>('/api/sprints').catch(() => []),
      ])
      setEvents(ev)
      setSprints(sp)
    } catch (e) {
      setError((e as ApiError).message)
    }
  }, [year, month])

  useEffect(() => { void load() }, [load])

  const onCreate = async (e: FormEvent) => {
    e.preventDefault()
    if (!newTitle.trim() || !newDate) return
    try {
      await api.post('/api/calendar/events', { title: newTitle, startsAt: newDate + 'T00:00:00Z' })
      setNewTitle('')
      setNewDate('')
      setShowCreate(false)
      void load()
    } catch (e) {
      setError((e as ApiError).message)
    }
  }

  // 달력 생성
  const firstDay = new Date(year, month, 1)
  const lastDay = new Date(year, month + 1, 0)
  const startWeekday = firstDay.getDay()
  const daysInMonth = lastDay.getDate()
  const weeks: Array<Array<number | null>> = []
  let currentDay = 1
  for (let w = 0; w < 6; w++) {
    const week: Array<number | null> = []
    for (let d = 0; d < 7; d++) {
      if (w === 0 && d < startWeekday) {
        week.push(null)
      } else if (currentDay > daysInMonth) {
        week.push(null)
      } else {
        week.push(currentDay)
        currentDay++
      }
    }
    if (week.some((d) => d !== null)) weeks.push(week)
  }

  // 이벤트를 날짜별로 매핑
  const eventsByDay = new Map<number, CalendarEvent[]>()
  events.forEach((ev) => {
    const d = new Date(ev.startsAt)
    if (d.getFullYear() === year && d.getMonth() === month) {
      const day = d.getDate()
      if (!eventsByDay.has(day)) eventsByDay.set(day, [])
      eventsByDay.get(day)!.push(ev)
    }
  })

  // 스프린트를 날짜별로 매핑 (시작·종료)
  const sprintMarkers = new Map<number, SprintRow[]>()
  sprints.forEach((sp) => {
    const start = new Date(sp.startsOn)
    const end = new Date(sp.endsOn)
    if (start.getFullYear() === year && start.getMonth() === month) {
      const day = start.getDate()
      if (!sprintMarkers.has(day)) sprintMarkers.set(day, [])
      sprintMarkers.get(day)!.push({ ...sp, name: sp.name + ' ▸시작' })
    }
    if (end.getFullYear() === year && end.getMonth() === month) {
      const day = end.getDate()
      if (!sprintMarkers.has(day)) sprintMarkers.set(day, [])
      sprintMarkers.get(day)!.push({ ...sp, name: sp.name + ' ▸종료' })
    }
  })

  const monthName = `${year}년 ${month + 1}월`
  const prevMonth = () => { if (month === 0) { setYear(year - 1); setMonth(11) } else setMonth(month - 1) }
  const nextMonth = () => { if (month === 11) { setYear(year + 1); setMonth(0) } else setMonth(month + 1) }

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-auto">
      <div className="mx-auto w-full max-w-4xl space-y-4 p-6">
        <div className="flex items-center gap-2">
          <h2 className="m-0 text-heading-sm text-foreground">{monthName}</h2>
          <div className="flex gap-1">
            <button onClick={prevMonth} className="rounded-md border border-border px-2 py-1 text-sm text-muted-foreground hover:text-foreground">‹</button>
            <button onClick={nextMonth} className="rounded-md border border-border px-2 py-1 text-sm text-muted-foreground hover:text-foreground">›</button>
          </div>
          <div className="flex-1" />
          <button onClick={() => setShowCreate(true)} className="rounded-md bg-accent px-3 py-1.5 text-sm font-medium text-accent-foreground">일정 등록</button>
        </div>

        {error && <p className="rounded-lg border border-danger/30 bg-danger-surface px-3 py-2 text-sm text-danger">{error}</p>}

        {showCreate && (
          <form onSubmit={onCreate} className="flex gap-2 rounded-lg border border-border bg-card p-3">
            <input
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder="일정 제목"
              className="flex-1 rounded-md border border-border bg-inset px-3 py-1.5 text-sm focus:border-accent focus:outline-none"
            />
            <input
              type="date"
              value={newDate}
              onChange={(e) => setNewDate(e.target.value)}
              className="rounded-md border border-border bg-inset px-3 py-1.5 text-sm focus:border-accent focus:outline-none"
            />
            <button type="submit" className="rounded-md bg-accent px-3 py-1.5 text-sm text-accent-foreground">추가</button>
            <button type="button" onClick={() => setShowCreate(false)} className="rounded-md border border-border px-3 py-1.5 text-sm text-muted-foreground">취소</button>
          </form>
        )}

        {/* 월 달력 */}
        <div className="rounded-lg border border-border bg-card overflow-hidden">
          {/* 요일 헤더 */}
          <div className="grid grid-cols-7 border-b border-border bg-inset">
            {['일', '월', '화', '수', '목', '금', '토'].map((d, i) => (
              <div key={d} className={cn('px-2 py-1.5 text-center text-xs font-medium', i === 0 ? 'text-danger' : 'text-muted-foreground')}>{d}</div>
            ))}
          </div>
          {/* 날짜 */}
          {weeks.map((week, wi) => (
            <div key={wi} className="grid grid-cols-7 border-b border-border last:border-0">
              {week.map((day, di) => {
                const dayEvents = day ? eventsByDay.get(day) ?? [] : []
                const daySprints = day ? sprintMarkers.get(day) ?? [] : []
                const isToday = day === today.getDate() && month === today.getMonth() && year === today.getFullYear()
                return (
                  <div key={di} className={cn('min-h-20 border-r border-border last:border-0 p-1', di === 0 && 'bg-danger-surface/30')}>
                    {day && (
                      <>
                        <div className={cn('mb-1 text-xs', isToday ? 'font-bold text-accent' : 'text-muted-foreground')}>{day}</div>
                        <div className="space-y-0.5">
                          {daySprints.map((sp) => (
                            <div key={sp.id} className="truncate rounded bg-running-surface px-1 py-0.5 text-xs text-running">{sp.name}</div>
                          ))}
                          {dayEvents.map((ev) => (
                            <div key={ev.id} className="truncate rounded bg-accent-surface px-1 py-0.5 text-xs text-accent" title={ev.title}>{ev.title}</div>
                          ))}
                        </div>
                      </>
                    )}
                  </div>
                )
              })}
            </div>
          ))}
        </div>

        {/* 안내 */}
        <p className="text-xs text-muted-foreground">스프린트 시작·종료·계획·회고·릴리스 예정일이 자동으로 등록됩니다. 사람이 옮겨 적지 않습니다.</p>
      </div>
    </div>
  )
}
