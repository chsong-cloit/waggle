/**
 * 코딩 세션의 **맥락 관리 정책**.
 *
 * 에이전트 루프에서 떼어 둔 이유는 둘이다. 하나는 이 규칙이 «모델을 어떻게 부르는가»
 * 와 별개로 검증돼야 하기 때문이고(테스트가 NestJS 를 끌고 오지 않아도 된다),
 * 다른 하나는 여기 있는 숫자들이 **모델을 바꾸면 같이 바뀌는 것들**이라 한군데
 * 모여 있어야 하기 때문이다.
 */

/* ═══ 맥락 관리 3단계 ══════════════════════════════════════
 * 이것이 없으면 **긴 세션 자체가 불가능하다.** 도구 결과는 금방 수만 자가 되고,
 * 전량을 계속 실으면 몇 턴 만에 모델 창이 넘친다.
 *   ① Budget Reduction  — 도구 출력을 잘라 싣는다
 *   ② Tool Result Clearing — 오래된 도구 결과를 플레이스홀더로 치환 (**전송본만**)
 *   ③ Full Compaction   — 그보다 더 길어지면 앞부분을 접는다 (**DB까지**)
 *
 * ②와 ③을 가르는 선이 중요하다. ②는 되돌릴 수 있어야 하므로 원본을 남기고 모델에
 * 보내는 배열만 갈아 끼운다. ③은 그럴 여유가 없을 때 쓰는 마지막 수단이라 DB에
 * 표시를 남긴다 — 그래야 다음 턴이 같은 것을 다시 싣지 않는다.
 */
/** 도구 출력 1건의 상한 — 이건 길이로 재는 게 맞다(한 건이 창을 다 먹지 않게). */
export const TOOL_OUTPUT_BUDGET = 30_000

/**
 * **턴 수로 재지 않는다.**
 *
 * 턴 하나의 크기는 들쭉날쭉하다 — 「응」 한 마디도 한 턴이고, 큰 파일 셋을 읽은 것도
 * 한 턴이다. 40턴이라는 숫자는 창이 얼마나 찼는지를 **아무것도 말해 주지 않는다.**
 * 실제로 이 모델의 창은 327,680 토큰이라, 작은 턴 40개는 24%에서 접고 큰 턴 하나는
 * 10만 토큰인데도 안 접힌다.
 *
 * 그래서 **모델이 돌려주는 `usage.prompt_tokens` 를 쓴다.** 추정이 아니라 측정이다.
 * 임계는 창 크기에서 뺀다 — 창이 바뀌면 임계도 따라 바뀐다.
 */
/** 접기(요약)를 위해 남겨 두는 여유. 이만큼은 답을 쓸 자리로 비워 둔다. */
const COMPACT_BUFFER_TOKENS = 13_000
/** 치우기(도구 결과 비우기)는 접기보다 먼저 온다 — 싸고 덜 잃는 쪽을 먼저 쓴다. */
const CLEAR_BUFFER_TOKENS = 26_000
/** 창을 모를 때 쓰는 보수적 기본값. */
export const FALLBACK_CONTEXT_TOKENS = 32_000
/** 치울 때 원본 그대로 남기는 최근 도구 결과 수. */
const CLEAR_KEEP_RECENT = 5
/** 접을 때 남기는 최근 메시지 수. */
const COMPACT_KEEP_MESSAGES = 20
/** DB 에서 접을 때 남기는 최근 턴 수. */
export const COMPACT_KEEP_TURNS = 5
/** 한 번에 되살릴 지난 턴의 최대 수 — 토큰으로 다시 걸러지므로 넉넉히 잡는다. */
export const HISTORY_WINDOW = 200

/**
 * 창 크기에서 **두 개의 선**을 뽑는다 — 치울 선과 접을 선.
 *
 *   · 답을 쓸 자리는 남겨야 하므로 접는 선은 `창 - 13k`.
 *   · 치우는 선은 그보다 앞. 창이 작으면 `창 - 26k` 가 음수에 가까워지므로
 *     **40% 를 바닥으로** 깔고, 창이 크면 반대로 92% 까지 기다리게 되는데
 *     그때 치워 봐야 남는 자리가 없다(한 홉에 도구 결과가 여럿 오면 그 사이를
 *     그냥 뛰어넘는다). 그래서 **85% 로 덮는다.**
 */
export function contextThresholds(limit: number): { clearAt: number; compactAt: number } {
  // 여유는 «답을 쓸 자리»라 절대량이지만, 창이 그 여유보다 작으면 절대량이 음수가 된다.
  // 그러면 첫 호출부터 모든 게 넘친 것으로 잡혀 **매번 접는다.** 비율로 바닥을 깐다.
  const compactAt = Math.max(limit - COMPACT_BUFFER_TOKENS, Math.floor(limit * 0.9))
  const clearAt = Math.min(
    Math.max(limit - CLEAR_BUFFER_TOKENS, Math.floor(limit * 0.4)),
    Math.floor(limit * 0.85),
    compactAt,
  )
  return { clearAt, compactAt }
}

/**
 * 정한 단계를 **보낼 배열에만** 적용한다.
 *
 * 원본(`messages`)은 건드리지 않는다 — 이 턴이 무엇을 했는지는 그대로 저장되어야
 * 하고, 다음 호출에서 단계가 오르면 원본에서 다시 계산해야 하기 때문이다.
 *
 * 1단계는 오래된 **도구 결과의 내용만** 비운다. 「무엇을 불렀는지」는 남으므로
 * 모델이 필요하면 다시 부를 수 있다 — 되돌릴 수 있는 손실이다.
 * 2단계는 앞부분을 한 줄로 갈음한다. 되돌릴 수 없어 마지막에 쓴다.
 */
export function applyTrim(
  messages: Array<Record<string, unknown>>,
  level: 0 | 1 | 2,
  /**
   * 접히는 자리에 무엇을 남길지 — **밖에서 준다.**
   *
   * 이 파일은 「언제 얼마나 접을까」만 안다. 「접힌 자리에 무엇을 적을까」는 다른
   * 관심사고, 그걸 여기서 끌어오면 이 정책을 검증하는 데 그 모듈까지 끌려온다.
   * 안 주면 개수만 적는다.
   */
  summarize?: (folded: Array<Record<string, unknown>>, count: number) => string | null,
): Array<Record<string, unknown>> {
  if (level === 0) return messages

  const toolIdx = messages.map((m, i) => (m.role === 'tool' ? i : -1)).filter((i) => i >= 0)
  const keepFrom = toolIdx.length > CLEAR_KEEP_RECENT ? toolIdx[toolIdx.length - CLEAR_KEEP_RECENT] : Infinity
  const cleared = messages.map((m, i) =>
    m.role === 'tool' && i < keepFrom
      ? { ...m, content: JSON.stringify({ cleared: true, note: '오래된 도구 결과입니다. 필요하면 다시 부르세요.' }) }
      : m,
  )
  if (level === 1) return cleared

  // 2단계 — system 은 언제나 남긴다. 규칙을 잃으면 접은 의미가 없다.
  const tail = cleared.slice(-COMPACT_KEEP_MESSAGES)
  const folded = cleared.length - 1 - tail.length
  if (folded <= 0) return cleared

  // **접히는 자리에 무엇을 했는지를 남긴다.** 「30개가 접혔습니다」만 남기면
  // 「그 함수는 안 건드리기로 했다」 같은 결정이 같이 사라지고, 모델은 곧장
  // 다시 건드린다. 요약이 아니라 기록이라 지어낼 여지도 없다.
  const note = summarize?.(cleared.slice(1, cleared.length - tail.length), folded)
  return [
    cleared[0],
    { role: 'user', content: note ?? `[이 턴의 앞부분 ${folded}개가 접혔습니다. **아래 보이는 것이 처음이 아닙니다.**]` },
    ...tail,
  ]
}

/**
 * 창이 얼마나 찼는지 **모델이 말해 주지 않을 때만** 쓰는 대략치.
 *
 * 4글자≈1토큰은 영어 기준이고 한국어는 그보다 훨씬 촘촘하다. 그래서 **작게 잡는다** —
 * 틀리더라도 «덜 찼다»가 아니라 «더 찼다»로 틀려야 정리가 늦지 않는다.
 */
export function roughTokens(messages: Array<Record<string, unknown>>): number {
  return Math.ceil(JSON.stringify(messages).length / 2.5)
}

/**
 * 다음 호출에 쓸 정리 단계 — 0 그대로 · 1 치우기 · 2 접기.
 *
 * **단계는 한 턴 안에서 내려가지 않는다.** 내려갈 수 있게 두면 이렇게 된다 —
 * 접어서 토큰이 줄고, 줄었으니 «괜찮네» 하고 원본을 다시 싣고, 다시 넘치고, 또 접는다.
 * 오르내리며 같은 자리를 맴돌면서 호출만 쌓인다. 그래서 한 번 올라간 단계는
 * 그 턴이 끝날 때까지 유지한다.
 */
export function nextTrimLevel(promptTokens: number, current: 0 | 1 | 2, limit: number): 0 | 1 | 2 {
  const { clearAt, compactAt } = contextThresholds(limit)
  const want: 0 | 1 | 2 = promptTokens >= compactAt ? 2 : promptTokens >= clearAt ? 1 : 0
  return want > current ? want : current
}
