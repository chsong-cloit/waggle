import { contextBridge, ipcRenderer } from 'electron'
import type { DesktopBridge, NotifyInput, UpdateStatus } from '@waggle/contracts/desktop'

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

  beginAuth: (): Promise<string> => ipcRenderer.invoke('waggle:begin-auth'),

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
  startBroker: (workdir: string, apiKey: string): Promise<{ url: string; workdir: string }> =>
    ipcRenderer.invoke('waggle:start-broker', workdir, apiKey),
  stopBroker: (): Promise<boolean> => ipcRenderer.invoke('waggle:stop-broker'),
  brokerStatus: (): Promise<{ running: boolean; workdir: string | null }> =>
    ipcRenderer.invoke('waggle:broker-status'),
} satisfies DesktopBridge

contextBridge.exposeInMainWorld('waggle', bridge)
