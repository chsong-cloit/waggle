/**
 * 에픽 판정 — DB·모델 없이 도는 순수 함수(단위 시험 `epic-rules.unit.ts`).
 *
 * 화면(`epics.tsx`)과 서버가 같은 규칙을 말해야 하는 것들이다. 화면이 막아도 API 를 직접 부르면
 * 지나가므로(실제로 종료일이 시작일보다 앞선 에픽이 200 으로 저장됐다) 서버가 마지막 문이다.
 */

/** 기획서 §7 「종료일 오류」 — 화면과 서버가 같은 문장을 쓴다. */
export const DATE_ORDER_MESSAGE = '종료일이 시작일보다 앞설 수 없습니다.'

/** `YYYY-MM-DD` 이고 실제로 있는 날인가. `new Date('2026-02-31')` 은 3월로 넘어가므로 되돌려 대조한다. */
export function isIsoDay(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false
  const d = new Date(`${s}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s
}

/** 두 날짜가 다 있고 종료가 시작보다 앞이면 참. 같은 날은 하루짜리 에픽이라 허용한다. */
export function datesOutOfOrder(startsOn: string | null, endsOn: string | null): boolean {
  return !!startsOn && !!endsOn && endsOn < startsOn
}

/**
 * 제목이 «같다» — 앞뒤 공백과 겹친 공백만 무시한다.
 * 대소문자·문장부호까지 접으면 일부러 나눈 «로그인(웹)»·«로그인(앱)» 같은 것을 중복으로 잡는다.
 */
export function sameTitle(a: string, b: string): boolean {
  const norm = (s: string) => s.trim().replace(/\s+/g, ' ')
  return norm(a) === norm(b)
}

/** 이미 있는 하위 이슈 중 제목이 같은 것 — 쪼개기 후보 판정·재판정·만들기가 **이 한 벌**을 쓴다. */
export function findDuplicate<T extends { title: string }>(title: string, existing: T[]): T | undefined {
  return existing.find((e) => sameTitle(e.title, title))
}

/**
 * 진척 — 건수 기준과 크기 기준을 함께 낸다(기획서 §6 「진척 계산」 · §4-9 기준 전환).
 *
 * 크기 기준은 «크기 미입력 N건»을 같이 세야 한다 — 크기를 안 적은 이슈는 크기 합에서 조용히 빠져
 * 진척이 실제보다 앞서 보인다. `size` 는 예전부터 내려가던 크기 기준 백분율이다(쓰는 화면이 있어 둔다).
 */
export function epicProgress(children: Array<{ size: number | null; done: boolean }>): {
  done: number
  total: number
  size: number
  sizeDone: number
  sizeTotal: number
  unsized: number
  category: 'todo' | 'doing' | 'done'
} {
  const total = children.length
  const done = children.filter((c) => c.done).length
  const sizeTotal = children.reduce((sum, c) => sum + (c.size ?? 0), 0)
  const sizeDone = children.filter((c) => c.done).reduce((sum, c) => sum + (c.size ?? 0), 0)
  return {
    done,
    total,
    size: sizeTotal > 0 ? Math.round((sizeDone / sizeTotal) * 100) : 0,
    sizeDone,
    sizeTotal,
    unsized: children.filter((c) => c.size === null || c.size === undefined).length,
    category: done === total ? 'done' : done > 0 ? 'doing' : 'todo',
  }
}
