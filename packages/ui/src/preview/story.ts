/**
 * 스토리의 준비 도구 — 미리보기(`main.tsx`)가 표면마다 하던 준비를 **스토리마다** 한다.
 *
 * 스토리는 화면 코드를 그대로 그린다. 여기서 바꾸는 것은 화면 «밖» 뿐이다 — 가짜 서버의 답
 * (`mock-api.ts` 의 덮어쓰기), 주소(해시), 데스크탑 앱 브리지(`window.waggle`).
 */
import type { DesktopBridge } from '@waggle/contracts/desktop'
import { bootstrap } from '@/lib/auth'
import { setMockOverrides, type MockRoute } from './mock-api'

/** `lib/theme.ts` 의 키 — 테마는 스토리북 도구 막대가 정하므로 비우지 않는다. */
const THEME_KEY = 'waggle-theme'

let routes: MockRoute[] = []

/**
 * 스토리 하나를 처음 상태로 — 덮어쓰기 · 주소 · 앱 브리지 · 이 기기에 남는 화면 설정(열어 둔 판 등)을 비우고
 * 로그인된 상태로 둔다. 앞 스토리가 남긴 것이 다음 스토리의 «상태» 가 되면 안 된다.
 */
export async function resetStory(): Promise<void> {
  routes = []
  setMockOverrides(routes)
  delete window.waggle
  openAt('')
  try {
    for (const key of Object.keys(window.localStorage)) {
      if (key.startsWith('waggle') && key !== THEME_KEY) window.localStorage.removeItem(key)
    }
  } catch { /* 저장소가 막힌 환경 — 비울 것이 없다 */ }
  sessionStorage.setItem('waggle-token', 'preview')
  await bootstrap()
}

/** 이 스토리의 답을 더한다 — 나중에 더한 것이 먼저 맞는다(묶음의 기본 위에 스토리가 덧댄다). */
export function mock(...more: MockRoute[]): void {
  routes = [...more, ...routes]
  setMockOverrides(routes)
}

/**
 * 화면이 읽는 주소를 놓는다 — `#/code-session?session=se-1` · `#/issue?key=WGL-118`.
 * `replaceState` 라 스토리북의 주소(쿼리)는 그대로이고 `hashchange` 도 일지 않는다.
 */
export function openAt(hash: string): void {
  window.history.replaceState(window.history.state, '', `${window.location.pathname}${window.location.search}${hash}`)
}

/**
 * 데스크탑 앱에서 연 것처럼 — 브리지를 세운다. 폴더 고르기는 정해 둔 경로를 돌려주고, 브로커는 늘 붙어 있다.
 * 화면이 «앱인가» 로 갈리는 자리(폴더 선택 단추 · 머리줄 폴더 칩)를 띄워 보는 데만 쓴다.
 */
export function asDesktop(over: Partial<DesktopBridge> = {}): void {
  const closed = {
    open: false, url: null, title: null, origin: null, loading: false,
    canGoBack: false, canGoForward: false, granted: false, auto: false, grantedOrigins: [], evalAllowed: false,
  }
  let workdir: string | null = null
  window.waggle = {
    platform: 'darwin',
    version: 'storybook',
    openExternal: async () => undefined,
    notify: async () => false,
    setNotificationsEnabled: async () => undefined,
    setBadgeCount: async () => undefined,
    onDeepLink: () => () => undefined,
    onUpdateStatus: () => () => undefined,
    selectWorkdir: async () => '/Users/chsong/work/waggle',
    startBroker: async (_base, _token, dir) => { workdir = dir; return { workdir: dir } },
    stopBroker: async () => true,
    brokerStatus: async () => ({ running: workdir !== null, workdir, workdirs: workdir ? [workdir] : [], error: null }),
    browserOpen: async () => closed,
    browserClose: async () => undefined,
    browserSetBounds: async () => undefined,
    browserGrant: async () => closed,
    browserAllowEval: async () => closed,
    browserGo: async () => undefined,
    browserState: async () => closed,
    onBrowserState: () => () => undefined,
    onBrowserActivity: () => () => undefined,
    ...over,
  }
}

/** 로그인 전으로 — 로그인 화면이 실제로 뜨는 상태다(`resetStory` 는 로그인된 상태로 둔다). */
export async function signOut(): Promise<void> {
  sessionStorage.removeItem('waggle-token')
  await bootstrap()
}
