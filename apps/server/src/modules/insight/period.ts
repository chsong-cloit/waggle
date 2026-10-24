/**
 * 기간 거르개(`from`·`to`) → Prisma 시각 조건. DB 도 Nest 도 모른다(`ground-compare.unit.ts` 가 함께 본다).
 *
 * 날짜로 읽히지 않는 값을 그대로 `new Date()` 에 넣으면 `Invalid Date` 가 쿼리까지 가서 500 이 된다 —
 * 사람이 고칠 수 있는 입력 실수가 서버 고장으로 보인다. 그래서 여기서 먼저 가른다.
 *
 * - 둘 다 없으면 `{}`(조건 없음) · 하나라도 날짜가 아니면 `null`(부르는 쪽이 400) ·
 *   아니면 `{ range: { gte?, lte? } }`.
 */
export function periodRange(from?: string, to?: string): { range?: { gte?: Date; lte?: Date } } | null {
  if (!from && !to) return {}
  const range: { gte?: Date; lte?: Date } = {}
  if (from) {
    const d = new Date(from)
    if (Number.isNaN(d.getTime())) return null
    range.gte = d
  }
  if (to) {
    const d = new Date(to)
    if (Number.isNaN(d.getTime())) return null
    range.lte = d
  }
  return { range }
}
