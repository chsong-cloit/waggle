import { useSyncExternalStore, useCallback } from 'react'
import { api, setAccessTokenGetter, type ApiError } from '@/lib/api'
import type { User, Landing } from '@waggle/contracts'

/**
 * v2 인증 훅 — 서버 발급 계정 + 세션 토큰.
 *
 * A-18: 서버 주소·팀·AI·모델·계정은 배포 형상에 고정. 앱이 설정하는 화면이 없다.
 * 토큰은 메모리에만 저장한다 — 새로고침하면 세션 확인(`/api/me`)을 다시 한다.
 */

export interface AuthState {
  user: User | null
  token: string | null
  loading: boolean
  /** 세션 확인 실패 (만료·서버 정지). 로그인 화면에서만 의미 있다. */
  error: ApiError | null
}

export interface MeResponse {
  user: User
  team: { id: string; name: string }
  aiConnected: boolean
  permissions: string[]
  projectId: string
}

let state: AuthState = { user: null, token: null, loading: true, error: null }
let meData: MeResponse | null = null
const listeners = new Set<() => void>()

function emit(next: AuthState): void {
  state = next
  for (const l of listeners) l()
}

setAccessTokenGetter(() => state.token)

/** 부팅 시 세션 확인 — 유효하면 로그인 화면을 렌더하지 않는다(R-1). */
export async function bootstrap(): Promise<void> {
  const token = sessionStorage.getItem('waggle-token')
  if (!token) {
    emit({ user: null, token: null, loading: false, error: null })
    return
  }

  try {
    const me = await api.get<MeResponse>('/api/me')
    meData = me
    emit({ user: me.user, token, loading: false, error: null })
  } catch (e) {
    sessionStorage.removeItem('waggle-token')
    const err = e as ApiError
    emit({ user: null, token: null, loading: false, error: err })
  }
}

/** 로그인 */
export async function login(loginId: string, password: string): Promise<Landing> {
  const res = await api.post<{ token: string; expiresAt: string; user: User; landing: Landing }>(
    '/api/auth/login',
    { loginId, password },
  )
  sessionStorage.setItem('waggle-token', res.token)
  // /me 호출 전에 토큰을 state에 먼저 넣는다 — 그래야 api.get이 Authorization 헤더를 붙인다
  state = { ...state, token: res.token }
  // /me 조회로 권한·프로젝트 보충
  const me = await api.get<MeResponse>('/api/me')
  meData = me
  emit({ user: res.user, token: res.token, loading: false, error: null })
  return res.landing
}

/** 로그아웃 */
export async function logout(): Promise<void> {
  try {
    await api.post('/api/auth/logout')
  } catch {
    // 오프라인이어도 로컬 세션은 지운다
  }
  sessionStorage.removeItem('waggle-token')
  meData = null
  emit({ user: null, token: null, loading: false, error: null })
}

export function getMe(): MeResponse | null {
  return meData
}

function subscribe(onChange: () => void): () => void {
  listeners.add(onChange)
  return () => listeners.delete(onChange)
}

const SERVER_SNAPSHOT: AuthState = { user: null, token: null, loading: true, error: null }

export function useAuth(): AuthState & {
  login: (loginId: string, password: string) => Promise<Landing>
  logout: () => Promise<void>
} {
  const snapshot = useSyncExternalStore(subscribe, () => state, () => SERVER_SNAPSHOT)
  return {
    ...snapshot,
    login: useCallback(login, []),
    logout: useCallback(logout, []),
  }
}
