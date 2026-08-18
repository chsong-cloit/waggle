/**
 * OIDC Authorization Code + PKCE.
 *
 * AD-12: 발급 주체는 Keycloak 하나이고 이 SPA 는 **public client** 다 — 클라이언트 시크릿이
 * 없으므로 PKCE(S256)가 인가 코드 가로채기를 막는 유일한 방어선이다.
 * 자격 증명은 Keycloak 로그인 화면만 받고, 여기로는 코드와 토큰만 흐른다.
 */

export const oidcConfig = {
  issuer: import.meta.env.VITE_OIDC_ISSUER ?? 'http://localhost:8080/realms/waggle',
  clientId: import.meta.env.VITE_OIDC_CLIENT_ID ?? 'waggle-spa',
  apiUrl: import.meta.env.VITE_API_URL ?? (import.meta.env.DEV ? '' : 'http://localhost:3000'),
}

export const endpoints = {
  authorize: `${oidcConfig.issuer}/protocol/openid-connect/auth`,
  token: `${oidcConfig.issuer}/protocol/openid-connect/token`,
  endSession: `${oidcConfig.issuer}/protocol/openid-connect/logout`,
}

const VERIFIER_KEY = 'waggle.pkce.verifier'
const STATE_KEY = 'waggle.pkce.state'

export interface TokenSet {
  accessToken: string
  refreshToken?: string
  expiresAt: number
}

/* ── PKCE ──────────────────────────────────────────────── */

function base64url(bytes: ArrayBuffer | Uint8Array): string {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  let s = ''
  for (const b of arr) s += String.fromCharCode(b)
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function randomVerifier(): string {
  return base64url(crypto.getRandomValues(new Uint8Array(48)))
}

async function challengeFor(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
  return base64url(digest)
}

/* ── 인가 요청 ─────────────────────────────────────────── */

export async function buildAuthorizeUrl(redirectUri: string): Promise<string> {
  const verifier = randomVerifier()
  const state = randomVerifier()
  sessionStorage.setItem(VERIFIER_KEY, verifier)
  sessionStorage.setItem(STATE_KEY, state)

  const params = new URLSearchParams({
    client_id: oidcConfig.clientId,
    response_type: 'code',
    redirect_uri: redirectUri,
    scope: 'openid profile email',
    state,
    code_challenge: await challengeFor(verifier),
    code_challenge_method: 'S256',
  })
  return `${endpoints.authorize}?${params.toString()}`
}

/* ── 코드 교환 ─────────────────────────────────────────── */

export async function exchangeCode(code: string, state: string, redirectUri: string): Promise<TokenSet> {
  const expectedState = sessionStorage.getItem(STATE_KEY)
  const verifier = sessionStorage.getItem(VERIFIER_KEY)
  sessionStorage.removeItem(STATE_KEY)
  sessionStorage.removeItem(VERIFIER_KEY)

  // state 불일치는 CSRF 신호다 — 교환하지 않는다.
  if (!expectedState || state !== expectedState) throw new Error('state가 일치하지 않습니다')
  if (!verifier) throw new Error('PKCE verifier가 없습니다')

  return postToken({
    grant_type: 'authorization_code',
    client_id: oidcConfig.clientId,
    code,
    redirect_uri: redirectUri,
    code_verifier: verifier,
  })
}

export async function refresh(refreshToken: string): Promise<TokenSet> {
  return postToken({
    grant_type: 'refresh_token',
    client_id: oidcConfig.clientId,
    refresh_token: refreshToken,
  })
}

async function postToken(body: Record<string, string>): Promise<TokenSet> {
  const res = await fetch(endpoints.token, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(body).toString(),
  })
  if (!res.ok) {
    const detail = await res.text().catch(() => '')
    throw new Error(`토큰 교환에 실패했습니다 (${res.status}) ${detail.slice(0, 200)}`)
  }
  const json = (await res.json()) as {
    access_token: string
    refresh_token?: string
    expires_in: number
  }
  return {
    accessToken: json.access_token,
    refreshToken: json.refresh_token,
    expiresAt: Date.now() + json.expires_in * 1000,
  }
}

export function buildLogoutUrl(redirectUri: string): string {
  const params = new URLSearchParams({
    client_id: oidcConfig.clientId,
    post_logout_redirect_uri: redirectUri,
  })
  return `${endpoints.endSession}?${params.toString()}`
}
