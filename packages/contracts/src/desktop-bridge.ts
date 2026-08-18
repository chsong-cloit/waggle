/**
 * Electron preload 가 renderer 에 노출하는 타입드 IPC 브리지의 **단일 출처**.
 *
 * AD-10: main 프로세스에 비즈니스 로직을 두지 않는다 — 노출 대상은 OS 통합뿐이다
 * (알림·배지·딥링크·자동 업데이트·외부 브라우저 열기). 서버가 유일한 진실이므로
 * 데이터 접근은 전부 REST/SSE 로 간다.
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
   * OIDC 로그인 시작 — **루프백 리디렉션**(RFC 8252).
   *
   * 커스텀 스킴(`waggle://`)을 쓰지 않는 이유: 개발 모드 macOS 에서 스킴은 프로젝트가
   * 아니라 **일반 Electron.app 번들**에 등록된다. 그래서 콜백이 오면 실행 중인 앱이 아니라
   * 빈 Electron 이 새로 뜬다 — 로그인이 개발 환경에서 아예 성립하지 않는다.
   *
   * main 이 `127.0.0.1` 에 1회용 리스너를 띄우고 시스템 브라우저를 연다. 인가 서버가
   * 콜백하면 그 URL 을 `onDeepLink` 로 renderer 에 전달하고 리스너는 닫는다.
   * 임베디드 웹뷰를 쓰지 않는다는 원칙은 그대로다.
   *
   * 돌려주는 값은 인가 요청에 실제로 쓸 `redirect_uri` 다 — 포트가 점유되면 다른 포트로
   * 열리므로 호출부가 이 값을 그대로 써야 한다.
   */
  beginAuth(): Promise<string>

  /**
   * OS 알림. **기본 꺼짐(opt-in)이며 켜져도 포커스를 훔치지 않는다** — 무간섭 계약이
   * 우선이고 앱 내 노티 벨 + 토스트 1회가 주 경로다.
   * 꺼진 상태에서 호출하면 조용히 무시되고 `false` 를 돌려준다.
   */
  notify(input: NotifyInput): Promise<boolean>

  /** OS 알림 opt-in 토글. 기본값은 꺼짐이다. */
  setNotificationsEnabled(enabled: boolean): Promise<void>

  /** 상단 잡 인디케이터와 같은 값 — 트레이/독 배지에 투영한다. */
  setBadgeCount(count: number): Promise<void>

  /** `waggle://` 딥링크 수신. 반환값은 구독 해제 함수. */
  onDeepLink(handler: (url: string) => void): () => void

  /** 자동 업데이트 상태 변화 구독. 반환값은 구독 해제 함수. */
  onUpdateStatus(handler: (status: UpdateStatus) => void): () => void

  /* ── 로컬 실행 평면 브로커 (AD-21) ─────────────────────── */

  /** 로컬 프로젝트 디렉토리 선택 다이얼로그. */
  selectWorkdir(): Promise<string | null>

  /** 로컬 브로커 시작 — workdir 파일 읽기·쓰기·명령 실행. */
  startBroker(workdir: string, apiKey: string): Promise<{ url: string; workdir: string }>

  /** 로컬 브로커 중지. */
  stopBroker(): Promise<boolean>

  /** 로컬 브로커 상태. */
  brokerStatus(): Promise<{ running: boolean; workdir: string | null }>
}

declare global {
  interface Window {
    waggle?: DesktopBridge
  }
}

export const desktop = (): DesktopBridge | undefined =>
  typeof window === 'undefined' ? undefined : window.waggle

export const isDesktop = (): boolean => desktop() !== undefined
