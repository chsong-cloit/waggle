/**
 * **보는 사람의 하루** — 브라우저 시간대로 읽고 쓴다.
 *
 * `toISOString()` 은 UTC 로 옮기므로, 한국(+9)에서 그걸로 날짜를 자르면 0~9시 동안 «어제»가 오늘이 된다.
 * 달력 제목·«오늘» 표시·일정 시각이 그래서 어긋났다(10:00 을 적으면 UTC 10시로 저장돼 오후 7시로 떴다).
 * 날짜·시각을 사람에게 보이거나 사람이 적은 것을 저장할 때는 이 파일의 함수를 지난다.
 *
 * 날짜만 있는 값(이슈 시작·마감, 스프린트 기간 — 서버가 `YYYY-MM-DDT00:00:00.000Z` 로 준다)은
 * 시각이 아니다. 시간대로 옮기면 서쪽 나라에서 하루 앞당겨진다 — `dateOnly` 로 앞 열 자만 읽는다.
 */

const pad = (n: number) => String(n).padStart(2, '0')

/** 그 순간의 **현지** 날짜 `YYYY-MM-DD`. */
export function localYmd(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** 그 순간의 **현지** 시각 `HH:MM` — `<input type="time">` 의 값. */
export function localHm(d: Date): string {
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** 사람이 적은 현지 날짜·시각(`YYYY-MM-DD` · `HH:MM`) → 그 순간의 ISO(UTC). */
export function localToIso(ymd: string, hm: string): string {
  return new Date(`${ymd}T${hm || '00:00'}`).toISOString()
}

/** `YYYY-MM-DD` 의 현지 0시. */
export function localMidnight(ymd: string): Date {
  return new Date(`${ymd}T00:00`)
}

/** 날짜만 있는 값 — 시간대로 옮기지 않고 앞 열 자(`YYYY-MM-DD`)만 읽는다. */
export function dateOnly(iso: string): string {
  return iso.slice(0, 10)
}

/** 이 브라우저의 시간대 이름(`Asia/Seoul`) — 서버가 «오늘»을 이 사람의 하루로 자르게 실어 보낸다. */
export function browserTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || ''
  } catch {
    return ''
  }
}
