/**
 * **사람이 도는 턴에서 접을 수 있는 것.**
 *
 * 화면의 버튼은 「탐색 중지」·「여기서 멈춰」 둘인데, 접히는 것은 그 버튼이 가리키는
 * **일**이지 도구 이름이 아니다. 그래서 이름표 하나가 도구 여럿을 덮는다 — 접었는데
 * 뒤쪽 도구로 새면 사람은 또 같은 것을 보게 되고, 그건 안 접힌 것과 같다.
 *
 * `verify.ts` 와 같은 자리에 둔다: 판단의 근거가 되는 목록은 에이전트 루프 안이 아니라
 * 밖에 있어야 **시험이 목록만 보고 물어볼 수 있다.**
 */

export type StopLabel = 'probe' | 'verify'

export const STOPPABLE: Record<StopLabel, { tools: string[]; what: string }> = {
  probe: { tools: ['probe'], what: '갈래 조사' },
  verify: { tools: ['run_verify'], what: '검증' },
}

export const STOP_LABELS = Object.keys(STOPPABLE) as StopLabel[]

/** 접힌 이름표를 「전달했다」고 표시할 때 쓰는 키 — 같은 말을 홉마다 되풀이하지 않게. */
export const toldKey = (label: StopLabel): string => `${label}:told`

/**
 * 턴의 `stopped` 를 **이름표만** 골라 읽는다.
 *
 * 같은 칸에 전달 표시(`probe:told`)도 들어 있어서, 아무거나 참이면 접힌 것으로 세면
 * 「전했다」가 「접혔다」로 읽힌다.
 */
export function stopLabelsOf(stopped: unknown): StopLabel[] {
  if (!stopped || typeof stopped !== 'object' || Array.isArray(stopped)) return []
  const map = stopped as Record<string, unknown>
  return STOP_LABELS.filter((k) => !!map[k])
}

/** 접힌 이름표가 덮는 도구 이름 전부 — 유효 집합에서 뺄 것들. */
export function stoppedTools(stopped: unknown): Set<string> {
  const out = new Set<string>()
  for (const label of stopLabelsOf(stopped)) for (const t of STOPPABLE[label].tools) out.add(t)
  return out
}

/** 접혔지만 아직 모델에게 말하지 않은 것. */
export function untoldStops(stopped: unknown): StopLabel[] {
  if (!stopped || typeof stopped !== 'object' || Array.isArray(stopped)) return []
  const map = stopped as Record<string, unknown>
  return stopLabelsOf(stopped).filter((k) => !map[toldKey(k)])
}
