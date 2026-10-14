/**
 * Electron preload가 renderer에 노출하는 타입드 IPC 브리지의 **단일 출처**.
 *
 * v2: 인증은 서버 발급 계정(아이디·비밀번호)이므로 `beginAuth`(OIDC 루프백)가 없다.
 * 노출 대상은 OS 통합(알림·배지·딥링크·자동 업데이트·외부 브라우저)과
 * 로컬 실행 평면 브로커(A-14)뿐이다.
 *
 * 이 타입은 zod 스키마가 아니다 — IPC 경계는 런타임 파싱 대상이 아니라 컴파일 계약이고,
 * 값 검증은 main 프로세스의 IPC 핸들러가 한다.
 */
export type DesktopPlatform = 'darwin' | 'win32' | 'linux'

export type UpdateStatus = 'checking' | 'available' | 'ready' | 'none'

export interface NotifyInput {
  title: string
  body: string
  deepLink?: string
}

export interface DesktopBridge {
  readonly platform: DesktopPlatform
  readonly version: string

  /** 외부 링크를 시스템 브라우저로 연다. */
  openExternal(url: string): Promise<void>

  /**
   * OS 알림. **기본 꺼짐(opt-in)**이며 켜져도 포커스를 훔치지 않는다.
   * 꺼진 상태에서 호출하면 조용히 무시되고 `false`를 돌려준다.
   */
  notify(input: NotifyInput): Promise<boolean>

  /** OS 알림 opt-in 토글. 기본값은 꺼짐이다. */
  setNotificationsEnabled(enabled: boolean): Promise<void>

  /** 상단 대기 인디케이터와 같은 값 — 트레이/독 배지에 투영한다. */
  setBadgeCount(count: number): Promise<void>

  /** 딥링크 수신. 반환값은 구독 해제 함수. */
  onDeepLink(handler: (url: string) => void): () => void

  /** 자동 업데이트 상태 변화 구독. 반환값은 구독 해제 함수. */
  onUpdateStatus(handler: (status: UpdateStatus) => void): () => void

  /* ── 로컬 실행 평면 브로커 (A-14) ─────────────────────── */

  /** 로컬 프로젝트 디렉토리 선택 다이얼로그. */
  selectWorkdir(): Promise<string | null>

  /**
   * 로컬 브로커 연결 — 승인한 폴더로 **서버에 붙는다.**
   *
   * `baseUrl` 은 개발 빌드에서만 쓰인다. 패키징된 앱은 빌드 시점에 박힌 서버 주소를
   * 쓰고 여기 값은 무시한다 — 화면이 서버 주소를 정할 수 있으면 그 자체가 통로다.
   * `token` 은 로그인 세션 토큰이고, **이것이 «누구의 컴퓨터인가» 를 정한다.**
   *
   * **여러 번 불러도 된다.** 이미 붙어 있으면 연결은 그대로 두고 폴더만 더한다 —
   * 세션을 옮겨 다녀도 앞 세션의 폴더가 닫히지 않는다(예전에는 닫혔고, 그래서
   * 에픽이 다른 세션 두 개를 번갈아 열면 양쪽 다 「승인 폴더가 바뀌었습니다」로 막혔다).
   */
  startBroker(baseUrl: string, token: string, workdir: string): Promise<{ workdir: string }>

  /** 로컬 브로커 연결 해제 — **열어 둔 폴더 전부**를 닫는다. */
  stopBroker(): Promise<boolean>

  /**
   * 로컬 브로커 상태. `error` 는 끊긴 이유 — 화면이 그대로 보여 준다.
   * `workdir` 는 가장 최근에 연 폴더, `workdirs` 는 지금 열어 둔 것 전부.
   */
  brokerStatus(): Promise<{ running: boolean; workdir: string | null; workdirs?: string[]; error: string | null }>

  /* ── 공유 브라우저 ─────────────────────────────────────
   *
   * 여기 있는 것은 **사람이 하는 일**뿐이다 — 열고, 넘기고, 거두고, 자리를 잡아 준다.
   * AI 가 하는 일(읽기·조작)은 이 다리를 타지 않는다. 그건 브로커 op `browser` 로
   * 서버에서 내려온다. 화면 코드가 AI 의 조작을 대신 부를 수 있으면, 세션에 남지
   * 않는 조작 경로가 하나 생기는 셈이다(A-14 「보고 실패 = 실행 실패」).
   */

  /**
   * 브라우저 화면을 띄우고 주소를 연다. 이미 떠 있으면 그 주소로 옮긴다.
   *
   * **여는 것은 언제나 사람이다.** 넘기지 않은 오리진은 AI 가 읽지도 만지지도 못한다.
   */
  browserOpen(url: string): Promise<BrowserPaneState>

  /** 화면을 닫는다. 쿠키는 프로필에 남는다 — 다음에 열면 로그인이 유지된다. */
  browserClose(): Promise<void>

  /**
   * 브라우저가 앉을 자리. `null` 이면 감춘다(탭을 떠났을 때).
   *
   * 크로미움 화면은 renderer 위에 **얹히는 네이티브 면**이라 스크롤·모달과 겹칠 수
   * 있다. 그래서 자리를 화면 코드가 계산해 알려 주고, 가려야 할 때는 `null` 을 준다.
   */
  browserSetBounds(rect: { x: number; y: number; width: number; height: number } | null): Promise<void>

  /**
   * 지금 오리진을 세션에 **넘긴다**(또는 거둔다).
   *
   * 이 한 번이 그 오리진에서의 읽기·조작 승인이다. 폴더 승인과 같은 모양이고,
   * 같은 이유로 **앱이 경계를 강제한다** — 서버가 보내는 오리진을 믿고 열면
   * 서버 쪽 결함 하나가 그 사람의 로그인된 세션 전체가 된다.
   *
   * `origin` 은 **화면이 보여 주고 있던 오리진**이다(`BrowserPaneState.origin`). 사람이
   * 버튼을 읽는 사이 페이지가 다른 오리진으로 옮겨 갔으면, 앱은 그 순간의 주소를 넘기는
   * 대신 **아무것도 넘기지 않고** 지금 상태를 돌려준다 — 화면은 새 오리진을 다시 그리고,
   * 사람은 무엇을 넘기는지 보고 다시 누른다. 거둘 때는 화면이 보여 주던 오리진을 거둔다.
   * 안 주면 예전처럼 누른 순간의 오리진이다.
   */
  browserGrant(on: boolean, origin?: string | null): Promise<BrowserPaneState>

  /**
   * 페이지 안에서 **임의 스크립트를 돌리는 것**을 따로 켠다.
   *
   * 넘기기와 나눠 둔 이유: `eval` 은 다른 모든 경계를 우회한다. 넘긴 오리진에서
   * 읽고 누르는 것과, 그 페이지 안에서 아무 코드나 도는 것은 같은 크기의 승인이
   * 아니다. 기본은 꺼짐이고, 넘기기를 거두면 같이 꺼진다.
   *
   * `origin` 은 `browserGrant` 와 같다 — 화면이 보여 주던 오리진과 다르면 켜지 않는다.
   */
  browserAllowEval(on: boolean, origin?: string | null): Promise<BrowserPaneState>

  /** 뒤로 · 앞으로 · 새로고침 — 사람의 손. */
  browserGo(where: 'back' | 'forward' | 'reload'): Promise<void>

  browserState(): Promise<BrowserPaneState>

  /** 주소·제목·넘김 여부가 바뀔 때. 반환값은 구독 해제 함수. */
  onBrowserState(handler: (state: BrowserPaneState) => void): () => void

  /**
   * AI 가 방금 무엇을 했는지 — 같은 창을 보고 있으니 **보여야 한다.**
   * 세션 타임라인에도 남지만, 그건 대화 쪽이고 이건 창 쪽이다.
   */
  onBrowserActivity(handler: (activity: BrowserPaneActivity) => void): () => void
}

/** 화면이 그리는 데 필요한 것 전부. `@waggle/contracts` 의 `BrowserState` 와 같은 값이다. */
export interface BrowserPaneState {
  open: boolean
  url: string | null
  title: string | null
  origin: string | null
  loading: boolean
  canGoBack: boolean
  canGoForward: boolean
  granted: boolean
  /**
   * 사람이 넘겨서가 아니라 **자기 컴퓨터라서** 열린 것인가.
   *
   * 화면이 이걸 알아야 «넘기기 거두기» 버튼을 안 그린다 — 루프백은 거둘 수 없고,
   * 눌러도 아무 일 없는 버튼은 사람에게 「고장났다」로 읽힌다.
   */
  auto: boolean
  grantedOrigins: string[]
  /** 값·스크립트까지 허용했나. 넘기기를 거두면 같이 꺼진다. */
  evalAllowed: boolean
}

export interface BrowserPaneActivity {
  at: number
  /** `BrowserAction` 과 같은 값 — 규약 패키지를 데스크탑 타입이 끌어오지 않으려고 문자열로 둔다. */
  action: string
  detail?: string
  /** 사람이 눌러야 막힌 것인가. 그러면 화면이 그 자리를 짚어 준다. */
  blocked?: string
}

declare global {
  interface Window {
    waggle?: DesktopBridge
  }
}

export const desktop = (): DesktopBridge | undefined =>
  typeof window === 'undefined' ? undefined : window.waggle

export const isDesktop = (): boolean => desktop() !== undefined
