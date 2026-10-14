/**
 * `path` 하나든 `paths` 여럿이든 **같은 목록으로** 읽는다.
 *
 * 둘 다 받는 이유: 모델은 예전 모양(`path`)으로도 부르고, 그게 틀린 것도 아니다.
 * 한쪽만 받으면 그때마다 「인자가 없습니다」가 돌아가고, 모델은 그걸 고치느라
 * 왕복을 한 번 더 쓴다 — 왕복을 줄이려던 변경이 왕복을 늘리는 셈이 된다.
 */
export function manyArgs(args: Record<string, unknown>, one: string, many: string): string[] {
  const list = [
    ...(Array.isArray(args[many]) ? (args[many] as unknown[]) : []),
    ...(args[one] !== undefined ? [args[one]] : []),
  ].map((x) => String(x ?? '').trim()).filter(Boolean)
  // 중복은 버린다 — 같은 것을 두 번 찾아도 답이 두 배로 좋아지지 않는다
  return [...new Set(list)].slice(0, 8)
}
