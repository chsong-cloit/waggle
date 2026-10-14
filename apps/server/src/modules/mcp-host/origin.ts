/**
 * 브라우저에서 온 MCP 요청의 **오리진** 판정 — DNS 리바인딩 방어(MCP 명세가 HTTP 서버에 요구한다).
 *
 * DB 도 Nest 도 모른다 — 단위 시험(`mcp-host.unit.ts`)이 그대로 부른다.
 */

/**
 * 허락한 오리진인가 — 설정의 `CORS_ORIGINS`(그대로 같은 글자), 또는 **이 서버와 같은 오리진**.
 *
 * 「같은 오리진」은 스킴 · 호스트 · 포트 셋이 다 같다는 뜻이다. 예전에는 호스트 이름만 봤다 —
 * 그러면 같은 컴퓨터의 다른 포트에서 도는 아무 페이지(`http://localhost:5555`)나, 같은 이름의
 * `http` 페이지가 `https` 서버에 붙을 수 있었다. 허락 목록은 API 의 CORS 와 같은 규칙(정확히
 * 같은 글자)이다 — 두 자리가 다른 규칙이면 화면에서는 막히는 오리진이 여기서는 열린다.
 *
 * `self` 는 이 서버가 받은 요청의 `스킴://호스트[:포트]` 다.
 */
export function originAllowed(origin: string, self: string, allowed: readonly string[]): boolean {
  if (allowed.includes(origin)) return true
  try {
    return new URL(origin).origin === new URL(self).origin
  } catch {
    return false
  }
}
