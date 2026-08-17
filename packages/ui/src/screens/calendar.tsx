import { useState } from 'react'
import type { CalendarEvent } from '@waggle/contracts'
import { Button } from '@/components/button'
import { OfflineBadge } from '@/components/offline-badge'
import { cn } from '@/lib/cn'
import { color } from '@/lib/tokens'
import { HOURS, useCalendar } from '@/lib/use-calendar'

/**
 * 캘린더 (FR-11·12).
 *
 * 일정 가시성 3단(`public` / `busy_only` 기본 / `private`)은 **서버가 투영해** 내려보낸다 —
 * 클라이언트 측 필터링은 금지다(AD-16). 화면에 "바쁨"만 있는 셀은 서버가 이미 필드를
 * 잘라 보낸 결과이지, 여기서 감춘 것이 아니다. `projected: true` 가 그 증거다.
 */
export function Calendar() {
  const cal = useCalendar()
  const [busy, setBusy] = useState(false)
  const today = new Date().toDateString()

  const addEvent = async (day: Date, hour: number) => {
    setBusy(true)
    try {
      const startsAt = new Date(day)
      startsAt.setHours(hour, 0, 0, 0)
      await cal.create(`새 일정 ${hour}시`, startsAt)
    } finally {
      setBusy(false)
    }
  }

  return (
    <main
      aria-label="캘린더"
      className="flex flex-1 flex-col gap-4 overflow-auto bg-canvas px-6 pb-7 pt-[22px]"
    >
      <div className="flex flex-wrap items-end gap-3.5">
        <div>
          <h1 className="m-0 text-display">캘린더</h1>
          <p className="mb-0 mt-1 text-body-sm text-ink-secondary">{cal.rangeLabel}</p>
        </div>
        {cal.offline && <OfflineBadge onRetry={() => void cal.reload()} />}
        <div className="ml-auto flex items-center gap-2">
          <Button variant="ghost" size="sm" onClick={() => cal.setWeekOffset((w) => w - 1)}>
            ← 이전 주
          </Button>
          <Button variant="ghost" size="sm" onClick={() => cal.setWeekOffset(0)}>
            이번 주
          </Button>
          <Button variant="ghost" size="sm" onClick={() => cal.setWeekOffset((w) => w + 1)}>
            다음 주 →
          </Button>
        </div>
      </div>

      <p className="m-0 text-mono-sm text-ink-muted">
        내 일정은 공개 / 바쁨만 / 비공개 중에 고를 수 있습니다
      </p>

      <div className="grid min-h-[520px] flex-1 grid-cols-[56px_repeat(7,minmax(0,1fr))] gap-px overflow-hidden rounded-lg border border-line bg-line">
        <div className="bg-panel" />
        {cal.days.map((d) => {
          const isToday = d.toDateString() === today
          return (
            <div key={d.toISOString()} className="flex items-baseline gap-1.5 bg-panel px-3 py-[11px]">
              <span
                className={cn('text-label font-semibold', isToday ? 'text-ink' : 'text-ink-secondary')}
              >
                {d.toLocaleDateString('ko-KR', { weekday: 'short' })}
              </span>
              <span className="font-mono text-mono-sm text-ink-muted">
                {d.getMonth() + 1}/{d.getDate()}
              </span>
              {isToday && (
                <span className="ml-auto rounded-full bg-accent px-[7px] text-[0.625rem] font-semibold text-accent-fg">
                  오늘
                </span>
              )}
            </div>
          )
        })}

        {HOURS.map((hour) => (
          <div key={hour} className="contents">
            <div className="bg-panel px-2 pt-2 text-right font-mono text-mono-sm text-ink-muted">
              {String(hour).padStart(2, '0')}:00
            </div>
            {cal.days.map((day, dayIndex) => {
              const events = cal.grid.get(`${dayIndex}:${hour}`) ?? []
              return (
                <div key={`${hour}-${dayIndex}`} className="min-h-[82px] bg-card p-1.5">
                  {events.length > 0 ? (
                    events.map((e) => <EventCell key={e.id} event={e} />)
                  ) : (
                    <button
                      type="button"
                      aria-label={`${day.getMonth() + 1}월 ${day.getDate()}일 ${hour}시에 일정 추가`}
                      aria-disabled={busy}
                      onClick={() => void addEvent(day, hour)}
                      className="size-full cursor-pointer rounded-md text-mono-sm text-transparent transition-colors hover:bg-inset hover:text-ink-muted"
                    >
                      +
                    </button>
                  )}
                </div>
              )
            })}
          </div>
        ))}
      </div>

      <p className="m-0 text-mono-sm text-ink-muted">
        팀원이 비공개로 둔 일정은 “바쁨”으로만 보입니다. 회의에 작업을 연결하면 작업 상세에도 회의가 표시됩니다.
      </p>
    </main>
  )
}

function EventCell({ event }: { event: CalendarEvent }) {
  const start = new Date(event.startsAt)
  const end = new Date(event.endsAt)
  const fmt = (d: Date) =>
    `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`

  return (
    <div
      className={cn(
        'flex h-full flex-col gap-1.5 rounded-md border border-line border-l-2 px-2.5 py-2',
        event.projected ? 'bg-card' : 'bg-panel',
      )}
      style={{
        borderLeftColor: color(event.projected ? '--w-border-strong' : '--w-solid-running'),
      }}
    >
      <span className="font-mono text-[0.625rem] text-ink-muted">
        {fmt(start)}–{fmt(end)}
      </span>
      <span
        className={cn(
          'text-label font-medium leading-[1.45]',
          event.projected ? 'text-ink-muted' : 'text-ink',
        )}
      >
        {event.title}
      </span>
      {event.workItems.map((w) => (
        <span
          key={w.id}
          className="mt-auto self-start rounded-sm bg-sunken px-1.5 py-0.5 font-mono text-[0.625rem] text-ink-secondary"
        >
          {w.displayId}
        </span>
      ))}
    </div>
  )
}
