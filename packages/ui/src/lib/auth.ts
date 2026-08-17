import { useCallback, useEffect, useRef, useState } from 'react'
import { desktop } from '@waggle/contracts/desktop'
import { setAccessTokenGetter } from '@/lib/api'
import {
  buildAuthorizeUrl,
  buildLogoutUrl,
  exchangeCode,
  oidcConfig,
  refresh,
  type TokenSet,
} from '@/lib/oidc'

/**
 * 인증 상태.
 *
 * AD-12: 발급 주체는 번들된 Keycloak 하나이고 플랫폼은 **리소스 서버**다. 이 훅은
 * 자격 증명을 절대 다루지 않는다 — 인가 서버로 보내고, 돌아온 코드를 토큰으로 바꾸고,
 * 그 토큰을 API 에 실어 `/api/me` 로 신원을 확인할 뿐이다.
 *
 * 접근 토큰은 **메모리에만** 둔다. 리프레시 토큰은 새로고침 후 세션 복원을 위해
 * sessionStorage 에 두는데, 이건 개발 단계의 절충이다 — 하드닝 경로는 BFF(서버 세션 +
 * httpOnly 쿠키)이며 서버 에픽에서 재검토한다.
 */
export interface Session {
  id: string
  name: string
  initial: string
  username: string
  email?: string
  role: 'admin' | 'member'
}

const REFRESH_KEY = 'waggle.refresh_token'

/** 브라우저는 자기 오리진으로 돌아온다. */
const redirectUri = (): string => `${window.location.origin}/`

/**
 * 데스크톱 로그인에 실제로 쓴 `redirect_uri`.
 *
 * 토큰 교환은 인가 요청과 **정확히 같은 값**을 보내야 한다(OAuth 2.1). 루프백 포트는
 * 점유 여부에 따라 달라지므로 여기 기억해 두지 않으면 교환이 `invalid_grant` 로 실패한다.
 */
let desktopRedirectUri: string | null = null

/**
 * 부팅 시 토큰 확보는 **페이지 로드당 정확히 한 번**만 일어나야 한다.
 *
 * 인가 코드와 PKCE verifier 는 일회용이라 두 번째 시도는 반드시 실패한다. React StrictMode 는
 * 개발 모드에서 effect 를 두 번 실행하므로, 모듈 스코프에서 프라미스를 기억해 두 번째 호출이
 * 같은 결과를 받게 한다(리마운트·중복 구독에도 안전하다).
 */
let bootstrapPromise: Promise<TokenSet | null> | null = null

function bootstrapTokens(): Promise<TokenSet | null> {
  bootstrapPromise ??= (async () => {
    const params = new URLSearchParams(window.location.search)

    const authError = params.get('error')
    if (authError) {
      history.replaceState({}, '', window.location.pathname)
      throw new Error(params.get('error_description') ?? authError)
    }

    const code = params.get('code')
    const state = params.get('state')
    if (code && state) {
      const tokens = await exchangeCode(code, state, redirectUri())
      // 인가 코드를 주소창에 남기지 않는다.
      history.replaceState({}, '', window.location.pathname)
      return tokens
    }

    const stored = sessionStorage.getItem(REFRESH_KEY)
    return stored ? await refresh(stored) : null
  })()
  return bootstrapPromise
}

async function fetchMe(accessToken: string): Promise<Session> {
  const res = await fetch(`${oidcConfig.apiUrl}/api/me`, {
    headers: { authorization: `Bearer ${accessToken}` },
  })
  if (!res.ok) throw new Error(`세션 확인에 실패했습니다 (${res.status})`)
  const me = (await res.json()) as Omit<Session, 'initial'>
  return { ...me, initial: me.name.slice(0, 1) }
}

export function useSession() {
  const [session, setSession] = useState<Session | null>(null)
  const [pending, setPending] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const accessToken = useRef<string | null>(null)

  // API 클라이언트가 토큰을 게터로 읽게 한다 — 모듈 전역에 굳히면 로그아웃 후에도 남는다.
  useEffect(() => {
    setAccessTokenGetter(() => accessToken.current)
  }, [])

  const adopt = useCallback(async (tokens: Awaited<ReturnType<typeof exchangeCode>>) => {
    accessToken.current = tokens.accessToken
    if (tokens.refreshToken) sessionStorage.setItem(REFRESH_KEY, tokens.refreshToken)
    const me = await fetchMe(tokens.accessToken)
    // 보드의 "내 작업만" 필터가 읽는다 — 매번 서버에 묻지 않기 위해 남긴다.
    try {
      localStorage.setItem('waggle.me', me.id)
    } catch {
      /* 스토리지가 없으면 필터가 비활성될 뿐이다 */
    }
    setSession(me)
  }, [])

  /** 인가 서버로 나간다. 데스크톱은 임베디드 웹뷰가 아니라 시스템 브라우저로. */
  const signIn = useCallback(async () => {
    setError(null)
    setPending(true)
    try {
      const bridge = desktop()
      // 데스크톱은 main 이 루프백 리스너를 띄우고 **실제** redirect_uri 를 돌려준다 —
      // 포트가 점유되면 다른 포트로 열리므로 여기서 하드코딩하면 어긋난다(RFC 8252).
      const redirect = bridge ? await bridge.beginAuth() : redirectUri()
      if (bridge) desktopRedirectUri = redirect
      const url = await buildAuthorizeUrl(redirect)
      if (bridge) await bridge.openExternal(url)
      else window.location.assign(url)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setPending(false)
    }
  }, [])

  const signOut = useCallback(() => {
    accessToken.current = null
    sessionStorage.removeItem(REFRESH_KEY)
    setSession(null)
    const url = buildLogoutUrl(redirectUri())
    const bridge = desktop()
    if (bridge) void bridge.openExternal(url)
    else window.location.assign(url)
  }, [])

  /** 부팅: 콜백 코드 처리 → 없으면 리프레시 토큰으로 복원 → 둘 다 없으면 로그아웃 상태. */
  useEffect(() => {
    let cancelled = false

    void (async () => {
      try {
        const tokens = await bootstrapTokens()
        if (tokens && !cancelled) await adopt(tokens)
      } catch (e) {
        sessionStorage.removeItem(REFRESH_KEY)
        if (!cancelled) setError(e instanceof Error ? e.message : String(e))
      } finally {
        if (!cancelled) setPending(false)
      }
    })()

    return () => {
      cancelled = true
    }
  }, [adopt])

  /** 데스크톱: `waggle://auth/callback?code=…` 딥링크로 인가 코드가 돌아온다. */
  useEffect(() => {
    const bridge = desktop()
    if (!bridge) return
    return bridge.onDeepLink((url) => {
      void (async () => {
        try {
          const parsed = new URL(url)
          const code = parsed.searchParams.get('code')
          const state = parsed.searchParams.get('state')
          if (!code || !state) return
          await adopt(await exchangeCode(code, state, desktopRedirectUri ?? redirectUri()))
        } catch (e) {
          setError(e instanceof Error ? e.message : String(e))
        } finally {
          setPending(false)
        }
      })()
    })
  }, [adopt])

  return { session, pending, error, signIn, signOut }
}
