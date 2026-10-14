import { useSyncExternalStore, useCallback } from 'react'
import { api, setAccessTokenGetter, setSessionExpiredHandler, type ApiError } from '@/lib/api'
import { resetStream } from '@/lib/stream'
import { setTheme } from '@/lib/theme'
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
  preferences: { theme: 'system' | 'light' | 'dark'; presenceOptOut: boolean }
  /** 홈 주 열 절의 차례. 서버가 «나를 기다리는 것»을 맨 앞에 못 박아 준다. */
  homeLayout: string[]
}

let state: AuthState = { user: null, token: null, loading: true, error: null }
let meData: MeResponse | null = null
const listeners = new Set<() => void>()

function emit(next: AuthState): void {
  state = next
  for (const l of listeners) l()
}

setAccessTokenGetter(() => state.token)

/**
 * 어느 화면에서든 **세션이 끝났다**는 401 을 받으면 로그인 화면으로 보낸다(entry §2).
 *
 * 로그아웃과 같이 이 기기의 세션을 지우되 서버에는 묻지 않는다 — 이미 끝난 세션이다.
 * 오류를 `session_expired` 로 남겨 로그인 화면이 「세션 만료」 안내를 띄우게 한다(§7, 정보 톤).
 *
 * **보던 화면은 그대로 둔다.** 셸은 주소(해시)와 표면 상태를 들고 있으므로, 다시 로그인하면
 * 홈으로 튕기지 않고 그 자리로 돌아간다(§9-9 「세션 만료 후 재로그인 → 원래 화면으로 복귀」).
 *
 * 요청이 실어 보낸 토큰이 지금 토큰이 아니면 아무것도 안 한다 — 앞 세션의 늦은 응답이
 * 방금 연 세션을 끊으면 안 된다.
 */
function expireSession(usedToken: string, err: ApiError): void {
  if (state.token !== usedToken) return
  sessionStorage.removeItem('waggle-token')
  // 스트림 커서도 버린다 — 다음에 붙는 세션이 이 세션의 이벤트를 이어받지 않게.
  resetStream()
  meData = null
  emit({ user: null, token: null, loading: false, error: err })
}
setSessionExpiredHandler(expireSession)

/** 부팅 시 세션 확인 — 유효하면 로그인 화면을 렌더하지 않는다(R-1). */
export async function bootstrap(): Promise<void> {
  const token = sessionStorage.getItem('waggle-token')
  if (!token) {
    emit({ user: null, token: null, loading: false, error: null })
    return
  }

  // **토큰을 먼저 상태에 얹는다.**
  // `api` 는 `state.token` 을 읽어 헤더를 붙인다 — 지역 변수에만 담고 `/api/me` 를
  // 부르면 인증 헤더 없이 나가 401 을 받고, 멀쩡한 토큰을 스스로 지운다.
  // 그래서 새로고침할 때마다 로그아웃됐다(기획서 §5 「세션 유효 시 깜빡이지 않는다」 위반).
  state = { ...state, token }

  try {
    const me = await api.get<MeResponse>('/api/me')
    meData = me
    // 테마는 사람 것이지 브라우저 것이 아니다 — 다른 자리에서 바꿔 뒀으면 여기서 따라간다.
    // `persist:false` 로 되돌려 보내지 않는다. 그러면 부팅마다 쓰기가 한 번씩 나간다.
    setTheme(me.preferences.theme, false)
    emit({ user: me.user, token, loading: false, error: null })
  } catch (e) {
    const err = e as ApiError
    // 연결이 안 될 때는 토큰을 버리지 않는다 — 서버가 잠깐 죽었다고
    // 다시 로그인시키면, 돌아왔을 때 사용자는 이유를 모른 채 쫓겨나 있다.
    if (!err.isOffline) sessionStorage.removeItem('waggle-token')
    emit({ user: null, token: err.isOffline ? token : null, loading: false, error: err })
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

/**
 * 초대를 받아 비밀번호를 정한다 — 그리고 **바로 로그인된다.**
 *
 * 정한 다음 로그인 화면으로 돌려보내면 방금 정한 것을 한 번 더 쳐야 하고,
 * 그 한 번이 오타를 만든다. 첫인상이 「비밀번호가 틀렸습니다」가 되지 않게 한다.
 */
export async function acceptInvite(token: string, password: string): Promise<Landing> {
  const res = await api.post<{ token: string; expiresAt: string; user: User; landing: Landing }>(
    '/api/auth/accept-invite',
    { token, password },
  )
  sessionStorage.setItem('waggle-token', res.token)
  state = { ...state, token: res.token }
  meData = await api.get<MeResponse>('/api/me')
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
  // 스트림 커서를 버린다 — 다음 사람이 앞사람의 이벤트를 이어받지 않게.
  resetStream()
  meData = null
  emit({ user: null, token: null, loading: false, error: null })
}

export function getMe(): MeResponse | null {
  return meData
}

/**
 * 부팅 응답을 다시 받는다 — 내 이름·설정을 고친 뒤에.
 *
 * 이름은 이 화면 말고도 레일·헤더·담당 칸에 뜬다. 고친 화면만 새 이름을 들고 나머지가
 * 옛 이름을 들고 있으면, 사람은 저장이 됐는지 알 수 없다.
 */
export async function refreshMe(): Promise<void> {
  if (!state.token) return
  const me = await api.get<MeResponse>('/api/me')
  meData = me
  emit({ ...state, user: me.user })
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
