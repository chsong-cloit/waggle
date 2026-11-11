/**
 * **사람의 시간대로 자른 하루** — DB 도 Nest 도 모른다(`zoned-day.unit.ts` 가 함께 본다).
 *
 * 서버는 UTC 로 돈다(컨테이너 기본값). 그래서 «오늘 끝»을 `setHours(0,0,0,0)` 으로 잡으면
 * UTC 자정이 오늘 끝이 됐다 — 한국 시각 0~9시에 홈을 열면 오늘 오후 일정이 «내일»로 빠졌다.
 * 하루의 경계는 화면을 보는 사람의 것이다. 화면이 시간대 이름(`Asia/Seoul` 같은 IANA 이름)을
 * 실어 보내고, 서버는 그 이름으로 자른다. 시간대를 박아 두지 않는다 — 안 오면 이 런타임의 기본값이다.
 */

/** 이 런타임이 아는 시간대 이름이면 그대로, 아니면 `null`. 모르는 이름을 그대로 쓰면 `Intl` 이 던진다. */
export function knownTimeZone(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const tz = raw.trim()
  if (!tz || tz.length > 64) return null
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz })
    return tz
  } catch {
    return null
  }
}

/** 화면이 시간대를 안 보냈을 때 — 이 런타임의 기본 시간대(박아 둔 값이 아니다). */
export function runtimeTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
}

interface Wall { y: number; m: number; d: number; hh: number; mm: number; ss: number }

/** 그 순간, 그 시간대의 벽시계. */
function wallClock(at: Date, tz: string): Wall {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(at)
  const n = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0)
  return { y: n('year'), m: n('month'), d: n('day'), hh: n('hour') % 24, mm: n('minute'), ss: n('second') }
}

/** 그 순간 그 시간대가 UTC 보다 몇 ms 앞서 있나(서울은 +9시간). */
function offsetMs(at: Date, tz: string): number {
  const w = wallClock(at, tz)
  const asUtc = Date.UTC(w.y, w.m - 1, w.d, w.hh, w.mm, w.ss)
  return asUtc - (at.getTime() - at.getUTCMilliseconds())
}

/**
 * 그 시간대에서 그날 0시가 되는 순간.
 * 서머타임이 바뀌는 날에는 첫 어림의 오프셋이 틀릴 수 있어 한 번 더 잰다.
 */
function zonedMidnight(y: number, m: number, d: number, tz: string): Date {
  const guess = Date.UTC(y, m - 1, d)
  const first = guess - offsetMs(new Date(guess), tz)
  return new Date(guess - offsetMs(new Date(first), tz))
}

const pad = (n: number) => String(n).padStart(2, '0')

/** 그 시간대에서 그 날짜(`YYYY-MM-DD`)가 시작하는 순간. */
export function zonedStartOf(ymd: string, tz: string): Date {
  const [y, m, d] = ymd.split('-').map(Number)
  return zonedMidnight(y!, m!, d!, tz)
}

/** 그 시간대의 날짜 `YYYY-MM-DD`. */
export function zonedYmd(at: Date, tz: string): string {
  const w = wallClock(at, tz)
  return `${w.y}-${pad(w.m)}-${pad(w.d)}`
}

/** 그 순간이 속한 그 시간대의 하루 — `[start, end)` 와 그날의 날짜. */
export function zonedDay(at: Date, tz: string): { start: Date; end: Date; ymd: string } {
  const w = wallClock(at, tz)
  // 다음 날의 연·월·일 — 달·해 넘김은 UTC 달력 셈에 맡긴다(벽시계 날짜끼리의 셈이라 시간대와 무관).
  const next = new Date(Date.UTC(w.y, w.m - 1, w.d + 1))
  return {
    start: zonedMidnight(w.y, w.m, w.d, tz),
    end: zonedMidnight(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate(), tz),
    ymd: `${w.y}-${pad(w.m)}-${pad(w.d)}`,
  }
}
