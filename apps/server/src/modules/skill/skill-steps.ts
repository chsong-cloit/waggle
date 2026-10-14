/**
 * 저장된 판의 `steps` 를 **읽을 수 있는 모양으로** 꺼낸다.
 *
 * `SkillVersion.steps` 는 jsonb 칸이고, 예전 편집기 라우트는 검사 없이 무엇이든 넣었다.
 * 그래서 객체가 든 판이 있을 수 있고, 그 판을 «검사»하면 `steps.forEach is not a function`,
 * `/이름` 으로 부르면 `steps.flatMap …` 으로 500 이 났다. 받는 자리는 이제 계약
 * (`SkillVersionRequest`)이 막지만, 이미 들어간 것은 읽는 자리가 견뎌야 한다.
 *
 * DB·Nest 를 모른다 — 단위 시험이 그대로 읽는다.
 */
export function stepList(raw: unknown): Array<Record<string, unknown>> {
  if (!Array.isArray(raw)) return []
  return raw.map((st) => (st && typeof st === 'object' && !Array.isArray(st) ? (st as Record<string, unknown>) : {}))
}
