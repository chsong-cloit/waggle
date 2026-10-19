import { stat } from 'node:fs/promises'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { homedir } from 'node:os'
import { isAbsolute, join, normalize, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { BrowserWindow, Notification, app, dialog, ipcMain, nativeTheme, net, protocol, session, shell } from 'electron'
import { connectBroker, disconnectBroker, getBrokerStatus, initBrokerInstance } from './broker-agent.js'
import {
  allowBrowserEval, browserState, closeBrowser, goBrowser, grantBrowser, openBrowser,
  registerBrowserIpc, setBrowserBounds, setBrowserHost,
} from './browser-view.js'
import { setIndexDir } from './code-index/index.js'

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

/* ── 서버 주소 · 앱 오리진 ─────────────────────────────── */

/**
 * 앱이 바라볼 서버 — 빌드 시점에 박힌다(A-18: 사용자에게 묻지 않는다).
 * 개발 빌드에서는 빈 문자열이고, 그때는 renderer 가 Vite 프록시를 탄다.
 */
const SERVER_URL = __WAGGLE_SERVER_URL__
const SERVER_ORIGIN = SERVER_URL ? new URL(SERVER_URL).origin : ''

/**
 * 패키징된 renderer 를 **`file://` 이 아니라 전용 스킴**으로 띄운다.
 *
 * 이유는 하나다: `file://` 페이지의 오리진은 불투명(`null`)이라, 원격 API 로 나가는
 * 요청의 `Origin` 이 `null` 로 찍힌다. 서버는 그걸 허용 목록에 올릴 수 없고
 * (올리면 아무 로컬 페이지에나 문을 여는 셈이다) 프리플라이트에서 막힌다 —
 * 사람이 보는 증상은 또 「로그인 실패」다.
 *
 * 전용 스킴은 **진짜 오리진**(`waggle-app://desktop`)을 준다. 서버의
 * `CORS_ORIGINS` 에 이 문자열 하나만 넣으면 끝난다.
 */
const APP_SCHEME = 'waggle-app'
const APP_HOST = 'desktop'
const APP_ORIGIN = `${APP_SCHEME}://${APP_HOST}`

/**
 * 스킴 등록은 **app.whenReady() 전**이어야 한다 — 모듈 최상단이 그 자리다.
 * `standard`(오리진을 갖는다) · `secure`(보안 컨텍스트라 crypto·서비스워커가 산다) ·
 * `supportFetchAPI`+`corsEnabled`(fetch 와 CORS 가 정상 작동한다).
 */
protocol.registerSchemesAsPrivileged([
  {
    scheme: APP_SCHEME,
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true },
  },
])

/** OS 알림은 **기본 꺼짐(opt-in)** — 무간섭 계약이 우선한다. */
let notificationsEnabled = false

let mainWindow: BrowserWindow | null = null
const pendingDeepLinks: string[] = []

/* ── 창 ────────────────────────────────────────────────── */

/**
 * 렌더러가 못 뜬 상황에서도 색은 필요하다 — 스타일시트가 없는 자리라 값을 직접 쓴다.
 * `packages/ui/src/styles/tokens.css` 의 zinc 팔레트를 그대로 옮긴 것이고,
 * 저기가 정본이므로 팔레트를 바꾸면 여기도 같이 바꿔야 한다.
 */
interface ShellColors {
  sunken: string
  ink: string
  inkMuted: string
  code: string
  line: string
}

const SHELL_COLORS: Record<'dark' | 'light', ShellColors> = {
  dark: { sunken: '#09090b', ink: '#f4f4f5', inkMuted: '#a1a1aa', code: '#18181b', line: '#3f3f46' },
  light: { sunken: '#f4f4f5', ink: '#18181b', inkMuted: '#71717a', code: '#ffffff', line: '#e4e4e7' },
}

function shellColors(): ShellColors {
  return nativeTheme.shouldUseDarkColors ? SHELL_COLORS.dark : SHELL_COLORS.light
}

function sunkenColor(): string {
  return shellColors().sunken
}

function failurePage(code: number, description: string, url: string): string {
  const hint = isDev
    ? '개발 서버가 떠 있는지, 그리고 electron-vite 가 알려준 포트와 실제 바인딩된 포트가 같은지 확인하세요.'
    : '앱이 손상되었을 수 있습니다. 다시 설치해 주세요.'
  const c = shellColors()
  return `
    <div style="max-width:640px;margin:14vh auto;padding:0 24px;line-height:1.7;color:${c.ink}">
      <h1 style="font-size:20px;margin:0 0 12px">화면을 불러오지 못했습니다</h1>
      <p style="margin:0 0 16px;color:${c.inkMuted}">${hint}</p>
      <pre style="background:${c.code};border:1px solid ${c.line};border-radius:6px;padding:12px;
        font-size:12px;color:${c.inkMuted};white-space:pre-wrap;word-break:break-all;margin:0"
      >${code} ${description}\n${url}</pre>
    </div>`
}

/** 렌더러가 무엇을 그리고 있든 덮어쓴다 — 진단은 화면에 나와야 한다. */
function paint(win: BrowserWindow, html: string): void {
  if (win.isDestroyed()) return
  win.show()
  const c = shellColors()
  void win.webContents.executeJavaScript(`
    document.documentElement.style.cssText = 'background:${c.sunken};color:${c.ink};font-family:-apple-system,system-ui,sans-serif';
    document.body.innerHTML = ${JSON.stringify(html)};
  `)
}

/** 서버 주소 없이 패키징된 빌드 — 사용자가 아니라 **빌드한 사람**에게 하는 말이다. */
function misconfiguredPage(): string {
  const c = shellColors()
  return `
    <div style="max-width:640px;margin:14vh auto;padding:0 24px;line-height:1.7;color:${c.ink}">
      <h1 style="font-size:20px;margin:0 0 12px">서버 주소가 없는 빌드입니다</h1>
      <p style="margin:0 0 16px;color:${c.inkMuted}">
        이 앱은 어떤 서버를 볼지 모른 채 패키징되었습니다. 빌드할 때 서버를 지정해야 합니다.
      </p>
      <pre style="background:${c.code};border:1px solid ${c.line};border-radius:6px;padding:12px;
        font-size:12px;color:${c.inkMuted};white-space:pre-wrap;word-break:break-all;margin:0"
      >WAGGLE_SERVER_URL=https://waggle.사내주소 pnpm package:desktop</pre>
    </div>`
}

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1520,
    height: 940,
    minWidth: 1024,
    minHeight: 720,
    show: false,
    // 로드 «전»에 깔리는 면 — 렌더러가 뜨기 전 번쩍임을 막는다. 그래서 화면의
    // sunken 표면과 같은 값을 쓴다(tokens.css).
    //
    // 렌더러에 저장된 취향(localStorage)은 main 에서 읽을 수 없다. AD-10 상 여기에
    // 렌더러 상태를 끌어오지 않으므로 OS 설정을 본다 — 기본값이 「시스템 따름」이라
    // 대개 일치하고, 명시적으로 반대 모드를 고른 사람만 첫 프레임을 잠깐 다르게 본다.
    backgroundColor: sunkenColor(),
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

  // OS 테마가 바뀌면 창 배경도 따라간다. 안 하면 다음 새로고침 때 «로드 전 한 프레임»만
  // 예전 모드로 번쩍인다 — 창이 살아 있는 동안 남아 있는 마지막 하드코딩 지점이다.
  const onNativeTheme = () => {
    if (!win.isDestroyed()) win.setBackgroundColor(sunkenColor())
  }
  nativeTheme.on('updated', onNativeTheme)
  win.once('closed', () => nativeTheme.off('updated', onNativeTheme))

  // 로드가 실패해도 **창은 반드시 뜬다**. `show: false` + `ready-to-show` 조합은
  // 로드 실패 시 창이 영원히 보이지 않는 상태로 남아, 어떤 오류든 "아무것도 안 뜬다"로
  // 뭉개진다 — 진단이 화면에 나오도록 강제한다.
  win.webContents.on('did-fail-load', (_e, code, description, url, isMainFrame) => {
    if (!isMainFrame) return
    console.error(`[waggle] 렌더러 로드 실패 ${code} ${description} — ${url}`)
    paint(win, failurePage(code, description, url))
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
    void win.loadURL(`${APP_ORIGIN}/index.html`)
    // 서버 주소 없이 패키징된 앱은 **화면이 뜬 뒤에** 조용히 실패한다 —
    // 로그인 요청이 갈 곳이 없어 「서버에 연결할 수 없습니다」만 남고, 그 말은
    // 서버가 죽은 것처럼 읽힌다. 빌드가 잘못됐다는 사실을 앞에서 말한다.
    if (!SERVER_URL) {
      win.webContents.once('did-finish-load', () => paint(win, misconfiguredPage()))
    }
  }

  // 공유 브라우저가 얹힐 창. 창이 닫히면 브라우저도 같이 내려간다.
  setBrowserHost(win)

  return win
}

/* ── 앱 스킴 핸들러 ────────────────────────────────────── */

/**
 * `waggle-app://desktop/...` 를 패키징된 renderer 디렉터리에 매핑한다.
 *
 * 경로 이탈(`../`)은 **여기서 막는다** — 핸들러가 임의 파일을 읽어 주면
 * contextIsolation·sandbox 를 걸어 둔 의미가 없다.
 */
function registerAppProtocol(): void {
  const rendererDir = normalize(join(__dirname, '../renderer'))

  protocol.handle(APP_SCHEME, async (request) => {
    const url = new URL(request.url)
    if (url.host !== APP_HOST) return new Response('not found', { status: 404 })

    const rel = decodeURIComponent(url.pathname)
    const target = normalize(join(rendererDir, rel === '/' ? '/index.html' : rel))
    if (target !== rendererDir && !target.startsWith(rendererDir + sep)) {
      return new Response('forbidden', { status: 403 })
    }

    // CSP 는 여기서 붙이지 않는다 — `applyCsp()` 의 `onHeadersReceived` 가 이 스킴의
    // 응답까지 덮는 것을 확인했다(Electron 43). 양쪽에서 붙이면 헤더가 두 벌로 나가고,
    // 나중에 한쪽만 고치는 순간 «어느 쪽이 실제 정책인가» 를 아무도 모르게 된다.
    try {
      return await net.fetch(pathToFileURL(target).toString())
    } catch {
      return new Response('not found', { status: 404 })
    }
  })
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

/**
 * `connect-src` 에 **서버 오리진을 명시**한다.
 *
 * renderer 는 `waggle-app://desktop` 에서 돌고 API 는 다른 오리진이므로,
 * `'self'` 만 두면 로그인 요청부터 CSP 에 막힌다 — 그리고 CSP 위반은 화면에
 * 아무 말도 남기지 않는다(콘솔에만 뜬다). 빌드 시점에 아는 값이니 박아 둔다.
 */
const CSP_PROD = [
  ...CSP_BASE,
  "script-src 'self'",
  `connect-src 'self'${SERVER_ORIGIN ? ` ${SERVER_ORIGIN}` : ''}`,
].join('; ')

/**
 * dev 는 Vite 가 요구하는 만큼만 푼다 — React Refresh 프리앰블(인라인 스크립트)과
 * HMR 웹소켓. 이 완화는 **패키징된 앱에는 절대 적용되지 않는다**.
 */
const CSP_DEV = [
  ...CSP_BASE,
  "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
  `connect-src 'self' ws://localhost:* http://localhost:*${SERVER_ORIGIN ? ` ${SERVER_ORIGIN}` : ''}`,
].join('; ')

/**
 * 이 훅은 `waggle-app://` 응답에도 걸린다 — 패키징된 renderer 의 문서가 그 스킴으로
 * 오므로, 여기 한 곳이 앱 전체의 CSP 단일 출처다.
 */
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
    // `file:` 은 더 이상 앱 오리진이 아니다 — 패키징 renderer 는 전용 스킴으로 뜬다.
    if (u.protocol === `${APP_SCHEME}:` && u.host === APP_HOST) return true
    if (isDev && DEV_SERVER_URL && url.startsWith(DEV_SERVER_URL)) return true
    return false
  } catch {
    return false
  }
}

/** 이 컴퓨터에 있는 폴더인가 — 절대 경로(`~` 는 홈으로 편다)이고 실제로 디렉터리여야 한다. */
async function isLocalDirectory(path: string): Promise<boolean> {
  const expanded = path.trim().replace(/^~(?=\/|$)/, homedir())
  if (!isAbsolute(expanded)) return false
  try {
    return (await stat(expanded)).isDirectory()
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

  /**
   * 로컬 브로커 연결 — 승인한 폴더로 **서버에 붙는다.**
   *
   * 주소는 **패키징 빌드가 정한 것이 이긴다.** renderer 가 준 값을 그대로 믿으면,
   * 화면 쪽 결함 하나가 사용자의 파일과 세션 토큰을 임의의 서버로 보내는 길이 된다.
   * 개발 빌드에서만 renderer 의 오리진(Vite dev 서버, `/api` 를 프록시한다)을 받는다.
   */
  ipcMain.handle('waggle:start-broker', async (_event, baseUrl: unknown, token: unknown, workdir: unknown) => {
    if (typeof token !== 'string' || typeof workdir !== 'string' || !token || !workdir) {
      throw new Error('세션 토큰과 workdir 가 필요합니다')
    }
    const base = SERVER_URL || (typeof baseUrl === 'string' ? baseUrl : '')
    if (!isSafeExternal(base)) throw new Error('서버 주소가 올바르지 않습니다')
    // **폴더도 여기서 본다.** 화면이 준 문자열을 그대로 승인 경계로 삼으면, 화면 쪽
    // 결함 하나가 경계를 정한다 — 상대 경로면 앱이 뜬 자리를 기준으로 풀리고, 없는
    // 경로면 폴더를 연 것처럼 붙은 뒤 모든 명령이 이유 없이 실패한다.
    if (!(await isLocalDirectory(workdir))) {
      throw new Error(`승인 폴더 «${workdir}» 가 이 컴퓨터에 없거나 폴더가 아닙니다 — 절대 경로의 폴더여야 합니다`)
    }
    return connectBroker(base, token, workdir)
  })

  ipcMain.handle('waggle:stop-broker', () => {
    disconnectBroker()
    return true
  })

  ipcMain.handle('waggle:broker-status', () => getBrokerStatus())

  /* ── 공유 브라우저 (사람의 손) ─────────────────────────
   *
   * AI 쪽 입구는 여기가 아니다 — 브로커 op `browser` 다. 여기 있는 것은 사람이
   * 화면에서 누르는 것뿐이고, 그래서 **넘기기(`grant`)도 여기에 있다.**
   * 서버가 넘기기를 할 수 있으면 그건 승인이 아니라 통보다.
   */

  ipcMain.handle('waggle:browser-open', (_event, url: unknown) => {
    if (typeof url !== 'string' || !url.trim()) throw new Error('주소가 필요합니다')
    return openBrowser(url.trim())
  })

  ipcMain.handle('waggle:browser-close', () => {
    closeBrowser()
  })

  ipcMain.handle('waggle:browser-bounds', (_event, rect: unknown) => {
    if (rect === null || rect === undefined) {
      setBrowserBounds(null)
      return
    }
    const r = rect as Record<string, unknown>
    const nums = ['x', 'y', 'width', 'height'].map((k) => r[k])
    if (!nums.every((n) => typeof n === 'number' && Number.isFinite(n))) {
      throw new Error('자리 값이 올바르지 않습니다')
    }
    setBrowserBounds({ x: r.x as number, y: r.y as number, width: r.width as number, height: r.height as number })
  })

  // 두 번째 인자는 **화면이 보여 주던 오리진**이다. 누르는 사이 페이지가 옮겨 갔으면
  // 사람이 본 것과 넘어가는 것이 다르다 — 그때는 넘기지 않는다(`grantBrowser`).
  ipcMain.handle('waggle:browser-grant', (_event, on: unknown, origin: unknown) =>
    grantBrowser(on === true, typeof origin === 'string' ? origin : undefined))
  ipcMain.handle('waggle:browser-allow-eval', (_event, on: unknown, origin: unknown) =>
    allowBrowserEval(on === true, typeof origin === 'string' ? origin : undefined))

  ipcMain.handle('waggle:browser-go', (_event, where: unknown) => {
    if (where !== 'back' && where !== 'forward' && where !== 'reload') throw new Error('알 수 없는 이동입니다')
    goBrowser(where)
  })

  ipcMain.handle('waggle:browser-state', () => browserState())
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
    // 코드 지도를 둘 자리. 큰 저장소를 앱 켤 때마다 처음부터 훑으면
    // 첫 질문이 몇 분씩 걸린다 — 껐다 켜도 남게 디스크에 적어 둔다.
    setIndexDir(join(app.getPath('userData'), 'code-index'))
    // 이 앱 한 대의 브로커 id — 서버가 같은 사람의 앱 두 대를 가른다. 껐다 켜도 같아야 하므로
    // userData 에 적어 둔다. 브로커 IPC 보다 **먼저** — 첫 연결부터 이 id 로 붙게.
    initBrokerInstance(app.getPath('userData'))
    applyCsp()
    // 창을 만들기 «전»에 등록한다 — 창이 먼저 뜨면 첫 로드가 ERR_UNKNOWN_URL_SCHEME 로 죽는다.
    registerAppProtocol()
    registerProtocol()
    registerIpc()
    // 탐침이 보내오는 것을 받는 자리 — 창보다 먼저 열어 둔다.
    registerBrowserIpc()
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

  // 서버가 기다리던 명령을 타임아웃까지 붙잡고 있지 않도록 나가면서 알린다.
  app.on('before-quit', () => disconnectBroker())

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })
}
