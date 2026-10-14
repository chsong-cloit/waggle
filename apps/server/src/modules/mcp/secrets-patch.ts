/**
 * MCP 등록을 고칠 때 **비밀(헤더·환경값)이 어떻게 되는가** — 판단만 둔다.
 *
 * `McpServerService` 에서 떼어 낸 이유는 `paths.ts` 와 같다: 서비스는 Nest 데코레이터가
 * 붙어 있어 단위 시험으로 못 부른다. 그런데 여기가 «남의 토큰이 새 주소로 따라가는가»를
 * 정하는 자리라, 시험 없이 두기에는 무겁다(`test/mcp-egress.unit.ts`).
 */

export interface McpSecrets {
  headers: Record<string, string>
  env: Record<string, string>
}

export interface SecretsChange {
  url?: string
  /** `null` 을 준 이름은 지운다. */
  headers?: Record<string, string | null>
  env?: Record<string, string | null>
}

export function originOf(url: string | null | undefined): string | null {
  if (!url) return null
  try {
    return new URL(url).origin
  } catch {
    return null
  }
}

/**
 * 고친 뒤의 비밀. **바꿀 이유가 없으면 `null`** — 부르는 쪽은 봉투를 건드리지 않는다.
 *
 * 비밀은 준 것만 갈아 끼운다. 안 보내면 그대로 둔다 — 화면은 값을 모르므로 매번 다시
 * 적게 하면 이름 하나 고칠 때마다 토큰을 다시 찾아 오게 된다. `null` 을 준 이름은 지운다.
 *
 * 예전과 다른 것 둘:
 *  ① **주소의 오리진이 바뀌면 저장된 헤더를 버린다.** 헤더는 «그 서버에 내미는 열쇠» 다.
 *    주소만 바꾸면 남이 넣어 둔 `Authorization` 이 새 주소로 따라갔다 — 프로젝트 등록은
 *    팀장이면 누구나 고칠 수 있다. 새 주소의 열쇠는 같은 요청에 함께 준다.
 *    같은 오리진 안에서 경로만 바꾸는 것은 같은 서버라 그대로 둔다.
 *  ② 이름·켜기만 고치는 요청은 봉투를 **열지도 않는다**(`open` 을 안 부른다). 예전에는 매번
 *    열었다 다시 봉했고, 봉투를 못 연 날(서버 열쇠가 바뀌었다)에는 빈 값으로 덮어 비밀이
 *    조용히 사라졌다.
 *
 * @param open 지금 저장된 비밀. 못 열었으면 `null` — 되살릴 길이 없으니 준 것만으로 새로 봉한다.
 */
export function patchSecrets(rowUrl: string | null, change: SecretsChange, open: () => McpSecrets | null): McpSecrets | null {
  const moved = change.url !== undefined && originOf(change.url) !== originOf(rowUrl)
  if (!moved && change.headers === undefined && change.env === undefined) return null

  const prev = open() ?? { headers: {}, env: {} }
  return {
    headers: apply(moved ? {} : prev.headers, change.headers),
    env: apply(prev.env, change.env),
  }
}

function apply(into: Record<string, string>, change?: Record<string, string | null>): Record<string, string> {
  const out = { ...into }
  for (const [k, v] of Object.entries(change ?? {})) {
    if (v === null) delete out[k]
    else out[k] = v
  }
  return out
}
