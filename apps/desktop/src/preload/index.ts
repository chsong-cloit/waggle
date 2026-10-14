import { contextBridge, ipcRenderer } from 'electron'
import type { BrowserPaneActivity, BrowserPaneState, DesktopBridge, NotifyInput, UpdateStatus } from '@waggle/contracts/desktop'

/**
 * 타입드 IPC 브리지 — renderer 에 노출되는 유일한 표면.
 *
 * AD-10: 노출 대상은 **OS 통합뿐**(알림·배지·딥링크·자동 업데이트·외부 브라우저 열기)이다.
 * `ipcRenderer` 자체나 Node API 는 절대 노출하지 않는다 — 노출하면 contextIsolation 이 무의미해진다.
 *
 * 계약은 `@waggle/contracts/desktop` 의 `DesktopBridge` 단일 출처다 — 아래 `satisfies` 가
 * 구현과 계약의 드리프트를 컴파일 시점에 잡는다.
 */

function subscribe<T>(channel: string, handler: (value: T) => void): () => void {
  const listener = (_event: unknown, value: T) => handler(value)
  ipcRenderer.on(channel, listener)
  return () => {
    ipcRenderer.removeListener(channel, listener)
  }
}

const bridge = {
  platform: process.platform as 'darwin' | 'win32' | 'linux',
  version: process.versions.electron,

  openExternal: (url: string): Promise<void> => ipcRenderer.invoke('waggle:open-external', url),

  notify: (input: NotifyInput): Promise<boolean> => ipcRenderer.invoke('waggle:notify', input),

  setNotificationsEnabled: (enabled: boolean): Promise<void> =>
    ipcRenderer.invoke('waggle:set-notifications-enabled', enabled),

  setBadgeCount: (count: number): Promise<void> =>
    ipcRenderer.invoke('waggle:set-badge-count', count),

  onDeepLink: (handler: (url: string) => void): (() => void) =>
    subscribe<string>('waggle:deep-link', handler),

  onUpdateStatus: (handler: (status: UpdateStatus) => void): (() => void) =>
    subscribe<UpdateStatus>('waggle:update-status', handler),

  /* ── 로컬 실행 평면 브로커 (AD-21) ─────────────────────── */
  selectWorkdir: (): Promise<string | null> => ipcRenderer.invoke('waggle:select-workdir'),
  startBroker: (baseUrl: string, token: string, workdir: string): Promise<{ workdir: string }> =>
    ipcRenderer.invoke('waggle:start-broker', baseUrl, token, workdir),
  stopBroker: (): Promise<boolean> => ipcRenderer.invoke('waggle:stop-broker'),
  brokerStatus: (): Promise<{ running: boolean; workdir: string | null; workdirs: string[]; error: string | null }> =>
    ipcRenderer.invoke('waggle:broker-status'),

  /* ── 공유 브라우저 ─────────────────────────────────────
   *
   * **사람이 하는 일만** 여기 있다. AI 의 읽기·조작은 브로커 op 로 서버에서 내려온다 —
   * 화면 코드가 그걸 대신 부를 수 있으면, 세션에 남지 않는 조작 경로가 하나 생긴다.
   */
  browserOpen: (url: string): Promise<BrowserPaneState> => ipcRenderer.invoke('waggle:browser-open', url),
  browserClose: (): Promise<void> => ipcRenderer.invoke('waggle:browser-close'),
  browserSetBounds: (rect: { x: number; y: number; width: number; height: number } | null): Promise<void> =>
    ipcRenderer.invoke('waggle:browser-bounds', rect),
  browserGrant: (on: boolean, origin?: string | null): Promise<BrowserPaneState> =>
    ipcRenderer.invoke('waggle:browser-grant', on, origin ?? undefined),
  browserAllowEval: (on: boolean, origin?: string | null): Promise<BrowserPaneState> =>
    ipcRenderer.invoke('waggle:browser-allow-eval', on, origin ?? undefined),
  browserGo: (where: 'back' | 'forward' | 'reload'): Promise<void> => ipcRenderer.invoke('waggle:browser-go', where),
  browserState: (): Promise<BrowserPaneState> => ipcRenderer.invoke('waggle:browser-state'),
  onBrowserState: (handler: (state: BrowserPaneState) => void): (() => void) =>
    subscribe<BrowserPaneState>('waggle:browser-state', handler),
  onBrowserActivity: (handler: (activity: BrowserPaneActivity) => void): (() => void) =>
    subscribe<BrowserPaneActivity>('waggle:browser-activity', handler),
} satisfies DesktopBridge

contextBridge.exposeInMainWorld('waggle', bridge)
