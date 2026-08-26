import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { BrowserWindow, Notification, app, dialog, ipcMain, session, shell } from 'electron'
import { startLocalBroker, stopLocalBroker, getBrokerStatus } from './local-broker.js'

/**
 * Waggle 데스크톱 셸 — main 프로세스.
 *
 * AD-10: 서버가 유일한 진실이고 이 셸은 **씬 셸**이다.
 * main 프로세스에 비즈니스 로직을 두지 않는다 — 여기 있는 것은 창 수명주기, OS 통합,
 * 그리고 보안 하드닝뿐이다. 데이터 접근은 renderer 가 REST/SSE 로 직접 한다.
 * (v1.x 컨텍스트 메시 노드가 이 원칙의 유일한 예정 예외다.)
 */

const DEV_SERVER_URL = process.env.ELECTRON_RENDERER_URL
const isDev = !app.isPackaged

/** OS 알림은 **기본 꺼짐(opt-in)** — 무간섭 계약이 우선한다. */
let notificationsEnabled = false

let mainWindow: BrowserWindow | null = null
const pendingDeepLinks: string[] = []

/* ── 창 ────────────────────────────────────────────────── */

function failurePage(code: number, description: string, url: string): string {
  const hint = isDev
    ? '개발 서버가 떠 있는지, 그리고 electron-vite 가 알려준 포트와 실제 바인딩된 포트가 같은지 확인하세요.'
    : '앱이 손상되었을 수 있습니다. 다시 설치해 주세요.'
  return `
    <div style="max-width:640px;margin:14vh auto;padding:0 24px;line-height:1.7">
      <h1 style="font-size:20px;margin:0 0 12px">화면을 불러오지 못했습니다</h1>
      <p style="margin:0 0 16px;color:#94A3B8">${hint}</p>
      <pre style="background:#0F172A;border:1px solid #1E293B;border-radius:6px;padding:12px;
        font-size:12px;color:#CBD5E1;white-space:pre-wrap;word-break:break-all;margin:0"
      >${code} ${description}\n${url}</pre>
    </div>`
}

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1520,
    height: 940,
    minWidth: 1024,
    minHeight: 720,
    show: false,
    // 시안의 sunken 표면 — 로드 전 흰 화면 번쩍임을 막는다.
    backgroundColor: '#020617',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      // AD-10 하드 요건.
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: false,
    },
  })

  win.once('ready-to-show', () => win.show())

  // 로드가 실패해도 **창은 반드시 뜬다**. `show: false` + `ready-to-show` 조합은
  // 로드 실패 시 창이 영원히 보이지 않는 상태로 남아, 어떤 오류든 "아무것도 안 뜬다"로
  // 뭉개진다 — 진단이 화면에 나오도록 강제한다.
  win.webContents.on('did-fail-load', (_e, code, description, url, isMainFrame) => {
    if (!isMainFrame) return
    console.error(`[waggle] 렌더러 로드 실패 ${code} ${description} — ${url}`)
    win.show()
    void win.webContents.executeJavaScript(`
      document.documentElement.style.cssText = 'background:#020617;color:#F1F5F9;font-family:-apple-system,system-ui,sans-serif';
      document.body.innerHTML = ${JSON.stringify(failurePage(code, description, url))};
    `)
  })

  // 최후 안전망: ready-to-show 도 did-fail-load 도 오지 않는 경우.
  setTimeout(() => {
    if (!win.isDestroyed() && !win.isVisible()) win.show()
  }, 10_000)

  // 외부 링크는 항상 시스템 브라우저로 — 앱 창을 브라우저로 쓰지 않는다.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isSafeExternal(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })

  // 앱 창이 허용된 오리진 밖으로 항해하는 것을 막는다(탈취된 링크 방어).
  win.webContents.on('will-navigate', (event, url) => {
    if (!isAllowedAppOrigin(url)) {
      event.preventDefault()
      if (isSafeExternal(url)) void shell.openExternal(url)
    }
  })

  if (isDev && DEV_SERVER_URL) {
    void win.loadURL(DEV_SERVER_URL)
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'))
  }

  return win
}

/* ── 콘텐츠 보안 정책 ──────────────────────────────────── */

/**
 * 앱 세션에만 CSP를 씌운다(브라우저 빌드는 reverse-proxy가 담당).
 *
 * `style-src` 의 `unsafe-inline` 은 React 의 `style` prop(인라인 스타일) 때문에 필요하다.
 * `script-src` 에는 넣지 않는다 — 스크립트는 번들 파일만 실행된다.
 *
 * ⚠ 서체 CDN(jsdelivr·Google Fonts)이 허용 목록에 있는 것은 **현재 구현이 그렇기 때문**이며,
 *   AD-15의 이그레스 기본 차단·NFR-1(사내망 배포)과 어긋난다. 서체는 자체 호스팅으로
 *   옮기고 이 두 오리진을 제거해야 한다.
 */
const CSP_BASE = [
  "default-src 'self'",
  // 외부 호스트를 허용하지 않는다 — 폰트는 자체 호스팅이고(AD-15 이그레스 차단),
  // CSP 에 CDN 을 남겨 두면 나중에 누군가 외부 자원을 다시 끌어와도 막히지 않는다.
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self' data:",
  "img-src 'self' data:",
  "object-src 'none'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
  "form-action 'none'",
]

const CSP_PROD = [...CSP_BASE, "script-src 'self'", "connect-src 'self'"].join('; ')

/**
 * dev 는 Vite 가 요구하는 만큼만 푼다 — React Refresh 프리앰블(인라인 스크립트)과
 * HMR 웹소켓. 이 완화는 **패키징된 앱에는 절대 적용되지 않는다**.
 */
const CSP_DEV = [
  ...CSP_BASE,
  "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
  "connect-src 'self' ws://localhost:* http://localhost:*",
].join('; ')

function applyCsp(): void {
  const policy = isDev ? CSP_DEV : CSP_PROD
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    callback({
      responseHeaders: { ...details.responseHeaders, 'Content-Security-Policy': [policy] },
    })
  })
}

/* ── 오리진 정책 ───────────────────────────────────────── */

function isAllowedAppOrigin(url: string): boolean {
  try {
    const u = new URL(url)
    if (u.protocol === 'file:') return true
    if (isDev && DEV_SERVER_URL && url.startsWith(DEV_SERVER_URL)) return true
    return false
  } catch {
    return false
  }
}

function isSafeExternal(url: string): boolean {
  try {
    return ['https:', 'http:'].includes(new URL(url).protocol)
  } catch {
    return false
  }
}

/* ── 딥링크 (`waggle://`) ──────────────────────────────── */

function registerProtocol(): void {
  if (isDev && process.platform === 'win32') {
    app.setAsDefaultProtocolClient('waggle', process.execPath, [join(process.argv[1] ?? '')])
  } else {
    app.setAsDefaultProtocolClient('waggle')
  }
}

function deliverDeepLink(url: string): void {
  // `waggle://` 은 패키징 빌드의 딥링크, `http://127.0.0.1:` 은 루프백 인증 콜백이다.
  if (!url.startsWith('waggle://') && !url.startsWith('http://127.0.0.1:')) return
  if (mainWindow && !mainWindow.webContents.isLoading()) {
    mainWindow.webContents.send('waggle:deep-link', url)
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.focus()
  } else {
    pendingDeepLinks.push(url)
  }
}

/* ── 루프백 인증 리스너 (RFC 8252) ─────────────────────── */

/** 기본 포트. 점유돼 있으면 임의 포트로 열고 실제 주소를 renderer 에 돌려준다. */
const AUTH_PORT = 5279
let authServer: Server | null = null

function closeAuthServer(): void {
  authServer?.close()
  authServer = null
}

/**
 * 1회용 콜백 리스너를 띄우고 실제 `redirect_uri` 를 돌려준다.
 *
 * 커스텀 스킴 대신 루프백을 쓰는 이유는 `DesktopBridge.beginAuth` 주석에 있다 —
 * 요약하면 개발 모드 macOS 에서 `waggle://` 은 프로젝트가 아니라 일반 Electron 번들로 간다.
 *
 * `127.0.0.1` 에만 바인딩한다. `localhost` 나 `0.0.0.0` 으로 열면 같은 네트워크의 다른
 * 기기가 인가 코드를 가로챌 수 있는 창이 생긴다.
 */
async function beginAuth(): Promise<string> {
  // 이전 시도가 남아 있으면 닫는다 — 리스너가 쌓이면 어느 쪽이 코드를 받을지 불확실해진다.
  closeAuthServer()

  const server = createServer((req, res) => {
    const url = req.url ?? '/'
    if (!url.startsWith('/auth/callback')) {
      res.writeHead(404).end()
      return
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    res.end(
      '<!doctype html><meta charset="utf-8">' +
        '<title>로그인 완료</title>' +
        '<body style="font-family:system-ui;background:#0B1112;color:#E4EDED;' +
        'display:grid;place-items:center;height:100vh;margin:0">' +
        '<p>로그인이 끝났습니다. Waggle 앱으로 돌아가세요.</p>',
    )

    const port = (server.address() as AddressInfo | null)?.port ?? AUTH_PORT
    deliverDeepLink(`http://127.0.0.1:${port}${url}`)
    mainWindow?.show()
    mainWindow?.focus()
    // 코드는 1회용이다 — 받았으면 즉시 닫아 재사용 창을 없앤다.
    closeAuthServer()
  })

  await new Promise<void>((resolve) => {
    server.once('error', () => {
      // 포트 점유(다른 인스턴스·다른 앱) — 임의 포트로 물러선다.
      server.listen(0, '127.0.0.1', resolve)
    })
    server.listen(AUTH_PORT, '127.0.0.1', resolve)
  })

  authServer = server
  const port = (server.address() as AddressInfo | null)?.port ?? AUTH_PORT
  return `http://127.0.0.1:${port}/auth/callback`
}

/* ── IPC — OS 통합만 ───────────────────────────────────── */

function registerIpc(): void {
  ipcMain.handle('waggle:open-external', async (_event, url: unknown) => {
    if (typeof url !== 'string' || !isSafeExternal(url)) {
      throw new Error('허용되지 않는 URL입니다')
    }
    await shell.openExternal(url)
  })

  ipcMain.handle('waggle:begin-auth', () => beginAuth())

  ipcMain.handle('waggle:set-notifications-enabled', (_event, enabled: unknown) => {
    notificationsEnabled = enabled === true
  })

  ipcMain.handle('waggle:notify', (_event, input: unknown) => {
    if (!notificationsEnabled || !Notification.isSupported()) return false
    const { title, body, deepLink } = (input ?? {}) as Record<string, unknown>
    if (typeof title !== 'string' || typeof body !== 'string') return false

    const notification = new Notification({ title, body, silent: true })
    notification.on('click', () => {
      // 사용자가 직접 누른 경우에만 창을 올린다 — 알림 도착이 포커스를 훔치지 않는다.
      mainWindow?.show()
      if (typeof deepLink === 'string') deliverDeepLink(deepLink)
    })
    notification.show()
    return true
  })

  ipcMain.handle('waggle:set-badge-count', (_event, count: unknown) => {
    if (typeof count !== 'number' || !Number.isFinite(count)) return
    app.setBadgeCount(Math.max(0, Math.trunc(count)))
  })

  /* ── 로컬 실행 평면 브로커 (AD-21) ─────────────────────── */

  /** 디렉토리 선택 다이얼로그 — 사용자가 로컬 프로젝트를 지목한다. */
  ipcMain.handle('waggle:select-workdir', async () => {
    const result = await dialog.showOpenDialog(mainWindow!, {
      title: '코딩 세션에 연결할 프로젝트 디렉토리를 선택하세요',
      properties: ['openDirectory'],
    })
    if (result.canceled || result.filePaths.length === 0) return null
    return result.filePaths[0]
  })

  /** 로컬 브로커 시작 — 선택한 workdir 에서 파일 읽기·쓰기·명령 실행. */
  ipcMain.handle('waggle:start-broker', async (_event, workdir: unknown, apiKey: unknown) => {
    if (typeof workdir !== 'string' || typeof apiKey !== 'string') {
      throw new Error('workdir와 apiKey가 필요합니다')
    }
    const url = await startLocalBroker(workdir, apiKey)
    return { url, workdir }
  })

  ipcMain.handle('waggle:stop-broker', () => {
    stopLocalBroker()
    return true
  })

  ipcMain.handle('waggle:broker-status', () => getBrokerStatus())
}

/* ── 수명주기 ──────────────────────────────────────────── */

if (!app.requestSingleInstanceLock()) {
  // **조용히 죽지 않는다.**
  //
  // 이미 떠 있는 창이 있으면 두 번째는 필요 없다 — 거기까지는 맞다. 그런데
  // 아무 말 없이 `quit()` 만 하면, 터미널에서 띄운 사람은 **「바로 죽는데?」**
  // 만 보게 된다. 창이 이미 있는 건지, 뭐가 깨진 건지 알 방법이 없다.
  //
  // 특히 창이 다른 데스크탑이나 최소화 상태로 있으면 눈에 띄지도 않는다.
  console.error(
    '[waggle] 이미 실행 중인 창이 있어 새로 띄우지 않았습니다.\n' +
    '         그 창을 앞으로 가져옵니다. 정말 새로 띄우려면 먼저 종료하세요.',
  )
  app.quit()
} else {
  app.on('second-instance', (_event, argv) => {
    const link = argv.find((a) => a.startsWith('waggle://'))
    if (link) deliverDeepLink(link)
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.focus()
    }
  })

  app.on('open-url', (event, url) => {
    event.preventDefault()
    deliverDeepLink(url)
  })

  void app.whenReady().then(() => {
    applyCsp()
    registerProtocol()
    registerIpc()
    mainWindow = createWindow()

    mainWindow.webContents.on('did-finish-load', () => {
      // 자동 업데이트는 아직 배선 전이다 — 채널만 유지해 renderer 가 상태를 구독할 수 있게 한다.
      mainWindow?.webContents.send('waggle:update-status', 'none')
      while (pendingDeepLinks.length > 0) {
        const url = pendingDeepLinks.shift()
        if (url) mainWindow?.webContents.send('waggle:deep-link', url)
      }
    })

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) mainWindow = createWindow()
    })
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })
}
