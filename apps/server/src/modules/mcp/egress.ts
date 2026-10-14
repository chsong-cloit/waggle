import { lookup } from 'node:dns/promises'
import { isLinkLocalOrMetadata } from '@waggle/contracts'

/**
 * MCP 서버로 **나가기 직전에** 보는 것 — 이름이 어디로 풀리는가.
 *
 * 규약(`isLinkLocalOrMetadata`)은 글자로 적힌 주소만 본다. 그런데 `mcp.example` 이라는
 * 이름이 169.254.169.254 로 풀리게 해 두면 글자 검사는 그냥 지나간다. 그래서 서버가
 * 부르기 직전에 이름을 한 번 풀어서, **풀린 주소 중 하나라도** 링크 로컬·메타데이터면
 * 나가지 않는다.
 *
 * 사내망·루프백은 그대로 간다 — MCP 서버는 대개 사내에 있다(A-18 의 이그레스 봉투 안).
 *
 * 남는 구멍 하나: 여기서 푼 뒤 `fetch` 가 **다시** 푼다. 그 사이에 답을 바꾸는 이름
 * (DNS 리바인딩)은 이 검사로 못 막는다. 막으려면 연결 단계에 끼어드는 디스패처가
 * 필요한데, 그건 지금 의존성에 없다.
 */
export async function egressProblem(url: string): Promise<string | null> {
  let host: string
  try {
    host = new URL(url).hostname
  } catch {
    return '주소를 읽지 못했습니다.'
  }
  if (isLinkLocalOrMetadata(host)) return BLOCKED
  // 대괄호를 벗긴 IPv6 · 점 네 개 IPv4 는 이미 위에서 봤다 — 풀 이름이 아니다.
  const bare = host.replace(/^\[|\]$/g, '')
  if (/^[\d.]+$/.test(bare) || bare.includes(':')) return null
  try {
    const addresses = await lookup(bare, { all: true })
    return addresses.some((a) => isLinkLocalOrMetadata(a.address)) ? BLOCKED : null
  } catch {
    // 못 풀었으면 여기서 판정하지 않는다 — `fetch` 가 같은 이유로 실패하고,
    // 그 이유(「주소를 찾을 수 없습니다」)가 사람에게 더 정확하다.
    return null
  }
}

const BLOCKED = '링크 로컬·클라우드 메타데이터 주소로는 나가지 않습니다.'
