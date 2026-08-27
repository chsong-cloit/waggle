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
   */
  startBroker(baseUrl: string, token: string, workdir: string): Promise<{ workdir: string }>

  /** 로컬 브로커 연결 해제. */
  stopBroker(): Promise<boolean>

  /** 로컬 브로커 상태. `error` 는 끊긴 이유 — 화면이 그대로 보여 준다. */
  brokerStatus(): Promise<{ running: boolean; workdir: string | null; error: string | null }>
}

declare global {
  interface Window {
    waggle?: DesktopBridge
  }
}

export const desktop = (): DesktopBridge | undefined =>
  typeof window === 'undefined' ? undefined : window.waggle

export const isDesktop = (): boolean => desktop() !== undefined
