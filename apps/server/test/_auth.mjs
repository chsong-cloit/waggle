/**
 * v2 인증 — 시험이 토큰을 받는 **유일한 길**.
 *
 * v1 에서는 스위트마다 Keycloak 붙는 코드를 복사해 들고 있었다(19벌). 인증이 바뀌자
 * 19벌이 한꺼번에 죽었고, 한 벌만 고치는 일이 불가능했다. 그래서 여기 하나만 둔다.
 *
 * v2 에는 외부 인증 발급 주체가 없다 — 서버가 계정을 갖고 세션 토큰을 발급한다(A-18).
 */

export const API = process.env.WAGGLE_E2E_API ?? 'http://localhost:53000'

/** 시드가 발급하는 계정. 비밀번호는 셋 다 같다(`SEED_PASSWORD`, 기본 `waggle-dev`). */
export const ACCOUNTS = ['admin', 'lead', 'member']
const PASSWORD = process.env.WAGGLE_E2E_PASSWORD ?? 'waggle-dev'

/** 로그인해서 세션 토큰을 받는다. */
export async function login(loginId, password = PASSWORD) {
  const res = await fetch(`${API}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ loginId, password }),
  })
  const body = await res.json().catch(() => null)
  if (!res.ok || !body?.token) {
    throw new Error(`로그인 실패 (${loginId}) ${res.status} ${JSON.stringify(body)}`)
  }
  return body.token
}

/**
 * 인증된 호출 한 번. 실패도 **던지지 않고 돌려준다** — 시험이 「거절되는가」를
 * 단언하는 자리가 많은데, 던지면 그 단언을 쓸 수 없다.
 */
export async function call(token, method, path, body) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  })
  const text = await res.text()
  let json = null
  try { json = text ? JSON.parse(text) : null } catch { /* 본문이 JSON 이 아닐 수 있다 */ }
  return { status: res.status, body: json, text, headers: res.headers }
}

/* ── 단언 ─────────────────────────────────────────────────────────────── */

let failures = 0

export const pass = (m) => console.log(`  ✅ ${m}`)
export const fail = (m, detail) => {
  failures += 1
  console.log(`  ❌ ${m}${detail ? `\n       ${detail}` : ''}`)
  process.exitCode = 1
}
export const check = (cond, m, detail) => (cond ? pass(m) : fail(m, detail))

/** 스위트 끝에서 부른다 — 하나라도 틀렸으면 러너가 실패로 본다. */
export function done(name) {
  console.log(failures === 0 ? `\n${name} — 전부 통과` : `\n${name} — ${failures}건 실패`)
}

/**
 * 스택이 살아 있는지 먼저 본다.
 *
 * 없으면 **건너뛰지 않고 실패한다.** 「스택이 없어서 건너뜀」이 초록으로 보이면
 * CI 에서 아무도 안 돌린 채 통과가 쌓인다 — v1 이 「18스위트 통과」를 적게 된 경로다.
 */
export async function requireStack() {
  try {
    const res = await fetch(`${API}/api/health`, { signal: AbortSignal.timeout(3_000) })
    if (res.ok) return
    throw new Error(`health ${res.status}`)
  } catch (e) {
    console.error(
      `\n스택에 닿지 못했습니다 (${API}) — ${e instanceof Error ? e.message : e}\n` +
        '  먼저 띄우세요:  pnpm e2e:up\n',
    )
    process.exit(1)
  }
}
