/**
 * **스프린트는 저절로 열리고 넘어간다** — 사람이 만들고 시작하고 닫지 않아도, 코딩을 하면 그 일이 담길 스프린트가 있다.
 *
 * 이 파일은 «무엇을 할지» 만 정한다(DB·Nest 없음 — 단위 시험 `sprint-auto.unit.ts` 가 그대로 부른다).
 * 실제로 열고 닫는 것은 `SprintService.ensureActive` 다.
 *
 * 규칙:
 * - 진행 중인 스프린트가 있고 끝날 날이 안 지났으면 **아무것도 하지 않는다.** 사람이 정한 기간을 건드리지 않는다.
 * - 끝날 날이 지났으면 **넘긴다** — 닫고, 안 끝난 이슈를 다음 스프린트로 옮기고, 다음 것을 시작한다.
 * - 진행 중인 것이 없으면, 오늘이 기간에 드는 «계획 중» 스프린트를 시작한다(사람이 미리 세워 둔 계획이 이긴다).
 *   그런 것도 없으면 새로 연다.
 * - 새 스프린트의 길이는 **앞 스프린트의 길이**를 따른다(팀이 2주로 돌리고 있었으면 2주). 처음이면 2주.
 */

export interface SprintSpan { id: string; name: string; state: string; startsOn: Date; endsOn: Date }

export type SprintMove =
  /** 지금 것이 유효하다. */
  | { kind: 'keep'; sprintId: string }
  /** 사람이 세워 둔 계획 중 스프린트를 시작한다. `closeId` — 먼저 닫을 진행 중 스프린트(기간이 지난 것). */
  | { kind: 'start'; sprintId: string; closeId: string | null }
  /** 새로 연다. `closeId` — 먼저 닫을 진행 중 스프린트(기간이 지난 것). */
  | { kind: 'open'; name: string; startsOn: string; endsOn: string; closeId: string | null }

const DAY = 86_400_000
const DEFAULT_DAYS = 14
const MIN_DAYS = 7
const MAX_DAYS = 28

/** 날짜만(UTC 자정) — 스프린트의 시작·끝은 날짜 칸이다. */
const dayOf = (d: Date): number => Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())
const iso = (ms: number): string => new Date(ms).toISOString().slice(0, 10)

/** 스프린트 길이(일) — 양 끝을 다 센다. 이상한 값(하루짜리 · 석 달짜리)은 본보기로 삼지 않는다. */
export function sprintDays(s: { startsOn: Date; endsOn: Date } | null | undefined): number {
  if (!s) return DEFAULT_DAYS
  const days = Math.round((dayOf(s.endsOn) - dayOf(s.startsOn)) / DAY) + 1
  return days >= MIN_DAYS && days <= MAX_DAYS ? days : DEFAULT_DAYS
}

/**
 * 다음 이름 — 「스프린트 N」. 지금까지의 이름에서 가장 큰 번호 다음이다(「스프린트 24」 · 「Sprint 7」 모두 읽는다).
 * 번호가 하나도 없으면 스프린트 개수 + 1.
 */
export function nextSprintName(names: string[]): string {
  const nums = names.map((n) => n.match(/(\d+)\s*$/)).filter((m): m is RegExpMatchArray => !!m).map((m) => Number(m[1]))
  const next = nums.length > 0 ? Math.max(...nums) + 1 : names.length + 1
  return `스프린트 ${next}`
}

/** 오늘 기준으로 무엇을 할지. `sprints` 는 이 프로젝트의 스프린트 전부(닫힌 것 포함 — 이름과 길이의 본보기). */
export function planSprint(today: Date, sprints: SprintSpan[]): SprintMove {
  const now = dayOf(today)
  const active = sprints.find((s) => s.state === 'active') ?? null
  if (active && dayOf(active.endsOn) >= now) return { kind: 'keep', sprintId: active.id }
  const closeId = active?.id ?? null

  // 사람이 미리 세워 둔 계획이 이긴다 — 오늘이 그 기간에 들면 그걸 시작한다(가장 먼저 시작하는 것부터)
  const planned = sprints
    .filter((s) => s.state === 'planned' && dayOf(s.startsOn) <= now && dayOf(s.endsOn) >= now)
    .sort((a, b) => dayOf(a.startsOn) - dayOf(b.startsOn))[0]
  if (planned) return { kind: 'start', sprintId: planned.id, closeId }

  // 길이의 본보기 — 방금 끝난 것, 없으면 가장 최근에 끝난 것
  const last = active ?? [...sprints].sort((a, b) => dayOf(b.endsOn) - dayOf(a.endsOn))[0] ?? null
  const days = sprintDays(last)
  return {
    kind: 'open',
    name: nextSprintName(sprints.map((s) => s.name)),
    startsOn: iso(now),
    endsOn: iso(now + (days - 1) * DAY),
    closeId,
  }
}
