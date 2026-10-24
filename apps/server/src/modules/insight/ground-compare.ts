/**
 * «승인 당시 / 지금» 대조의 판정 — DB 도 Nest 도 모른다(`ground-compare.unit.ts` 가 그대로 부른다).
 *
 * 그때 판의 절이 **지금 판의 어느 절인가**를 정한다. 절 앵커(`s0`·`s1` …)는 승인본 안의
 * 순서라서, 앞에 절 하나가 끼면 같은 앵커가 다른 절을 가리킨다. 앵커로만 맞추면 «지금» 칸에
 * 엉뚱한 절이 뜨고, 사람은 그것을 «이 절이 이렇게 바뀌었다»로 읽는다. 그래서 **제목**으로
 * 맞추고, 같은 제목이 여럿이면 같은 앵커를 고른다. 제목이 같은 절이 없으면 «없음» 이다 —
 * 비슷한 자리의 다른 절을 대신 보여 주지 않는다.
 */

export interface SectionHead {
  anchor: string
  heading: string
}

/**
 * 지금 판에서 그때 절에 해당하는 절.
 *
 * - `{ anchor: null }` — 그때도 절을 특정하지 않았다(앵커 없는 옛 근거) → 지금도 승인본 머리.
 * - `{ anchor }` — 지금 판의 그 절.
 * - `null` — 지금 판에는 그 절이 없다.
 */
export function matchSection(
  then: { anchor: string | null; heading: string | null },
  current: readonly SectionHead[],
): { anchor: string | null } | null {
  if (!then.anchor || then.heading == null) return { anchor: null }
  const heading = then.heading.trim()
  const same = current.filter((s) => s.heading.trim() === heading)
  if (same.length === 0) return null
  return { anchor: (same.find((s) => s.anchor === then.anchor) ?? same[0]!).anchor }
}
