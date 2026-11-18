import { loadConfig } from '../../config.js'

/**
 * 모델이 답하기 전에 «생각» 에 쓰는 정도 — 요청 본문에 실을 조각.
 *
 * 왜 설정인가
 * ───────────
 * 생각하는 모델은 답 앞에 수백~수천 토큰을 생각에 쓴다. 빠른 서버에서는 몇 초지만, 사람 컴퓨터에서 도는
 * 모델(초당 20토큰 안팎)에서는 그게 **분 단위**다 — 문서 세션의 첫 글자가 3분 반 뒤에 나오고, 에픽 쪼개기가
 * 5분을 넘겼다. 그렇다고 끄는 것을 기본으로 삼을 수도 없다: 여러 단계를 밟는 코딩은 생각이 있어야 덜 헤맨다.
 * 그래서 **용도별로** 배포가 정한다(A-3 의 용도 2종과 같은 축).
 *
 * 비워 두면 아무것도 싣지 않는다 — 제공 측의 기본을 따른다. 모르는 칸을 거절하는 서버가 있을 수 있어
 * 기본은 «안 보낸다» 다. OpenAI 호환 `reasoning_effort` 이고, Ollama 는 `none` 을 «생각 끔» 으로 읽는다.
 */
export function reasoningParam(purpose: 'code' | 'text'): { reasoning_effort?: string } {
  const config = loadConfig()
  const effort = purpose === 'code' ? config.LLM_REASONING_CODE : config.LLM_REASONING_TEXT
  return effort ? { reasoning_effort: effort } : {}
}
