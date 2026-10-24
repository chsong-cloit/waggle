import { Priority } from '@waggle/contracts'

/**
 * 이슈 목록의 정렬 — 키마다 **방향과 뜻**을 한 곳에 둔다(DB 없음 · 단위 시험 `issue-order.unit.ts`).
 *
 * 예전에는 받은 키를 그대로 `{ [키]: 'asc' }` 로 넘겼다. 그래서
 *  - «우선순위»는 글자 순(high → highest → low → lowest → normal) — «높음»이 «최고» 위, «보통»이 맨 아래
 *  - «최근 변경»은 가장 오래전에 바뀐 것부터
 *  - «키»는 글자 순(WGL-100 이 WGL-99 앞)
 * 이었다. 같은 값끼리는 늘 «최근에 만든 것 먼저»로 떨어지게 해 차례가 요청마다 흔들리지 않게 한다.
 */
export const ISSUE_SORT_KEYS = ['priority', 'dueOn', 'updatedAt', 'key'] as const

/** Prisma `orderBy` — 우선순위는 여기서 못 세운다(`sortByPriority`). 모르는 키는 기본(최근에 만든 것 먼저). */
export function issueOrder(key: string | undefined): Array<Record<string, unknown>> {
  switch (key) {
    // 마감 — 급한 것부터. 마감 없는 것은 맨 뒤(앞에 서면 «급한 것»을 가린다)
    case 'dueOn': return [{ dueOn: { sort: 'asc', nulls: 'last' } }, { createdAt: 'desc' }, { id: 'asc' }]
    // 최근 변경 — 방금 고친 것이 위
    case 'updatedAt': return [{ updatedAt: 'desc' }, { id: 'asc' }]
    // 키 — 발급 차례(키 번호는 만든 차례로 단조 증가한다). 글자 순으로 세우면 99 와 100 이 뒤집힌다
    case 'key': return [{ createdAt: 'asc' }, { id: 'asc' }]
    default: return [{ createdAt: 'desc' }, { id: 'asc' }]
  }
}

const RANK = new Map<string, number>(Priority.options.map((p, i) => [p, i]))

/** 우선순위 정의 순(contracts `Priority` — 최고 → 최저). 모르는 값은 맨 뒤. 같으면 최근에 만든 것 먼저. */
export function sortByPriority<T extends { id: string; priority: string; createdAt: Date }>(rows: T[]): T[] {
  return [...rows].sort((a, b) =>
    (RANK.get(a.priority) ?? RANK.size) - (RANK.get(b.priority) ?? RANK.size)
    || b.createdAt.getTime() - a.createdAt.getTime()
    || a.id.localeCompare(b.id))
}
