import { join } from 'node:path'
import { WebContentsView, ipcMain, session as electronSession, type BrowserWindow, type Session, type WebContents } from 'electron'
import {
  BROWSER_ACTION_TIMEOUT_MS, BROWSER_LOG_CAP, BROWSER_SHOT_BYTE_CAP,
  BROWSER_SNAPSHOT_NODE_CAP,
  BrowserArgs,
  type BrowserConsoleLine, type BrowserNetworkLine, type BrowserSnapshot,
  type BrowserStorageLine, type BrowserUserEvent,
} from '@waggle/contracts'
import type { BrowserPaneActivity, BrowserPaneState } from '@waggle/contracts/desktop'

/**
 * 공유 브라우저 — **사람과 AI 가 같은 창을 본다.**
 *
 * 규약과 그 «왜» 는 `packages/contracts/src/browser.ts` 에 있다. 여기는 그 규약을
 * 실제 크로미움 화면(`WebContentsView`)에 옮기는 자리다.
 *
 * ## 왜 CDP(`webContents.debugger`)를 안 쓰나
 *
 * 처음 설계는 CDP 였다 — 콘솔·네트워크·쿠키가 한 줄기로 나오니까. 그런데 CDP 를
 * 붙이면 **사람이 개발자 도구를 못 연다**(「다른 디버거가 이미 붙어 있습니다」).
 * 이 기능은 「사람과 AI 가 같이 본다」가 요점인데, 사람 쪽 도구를 뺏는 셈이다.
 * 게다가 증상은 「어느 순간부터 콘솔이 안 읽힌다」로 나와서 원인을 못 찾는다.
 *
 * 필요한 것은 전부 Electron 의 제 API 에 있다:
 *   콘솔 → `console-message` · 네트워크 → `webRequest` · 쿠키 → `session.cookies`
 *   스토리지 → 탐침 · 그림 → `capturePage` · 입력 → `sendInputEvent`(신뢰받는 입력)
 *
 * 하나만 못 가져온다: **응답 본문.** `webRequest` 는 헤더까지만 준다. 본문을 보려면
 * 요청이 도는 «동안» CDP 가 붙어 있어야 하므로, 나중에 필요해지면 그때만 붙이는
 * 스위치를 따로 만든다. 지금은 못 한다고 말한다(`network` 의 note).
 *
 * ## 경계는 여기서 강제한다
 *
 * 서버가 보내는 오리진을 믿고 열면, 서버 쪽 결함 하나가 그 사람의 로그인된 세션
 * 전체가 된다. 그래서 «어디까지 넘겼는가» 는 **이 파일이 들고 있고**, 서버는
 * 물어볼 수만 있다. 브로커의 `safePath` 와 같은 자리다.
 */

/* ── 탐침과의 전선 ──────────────────────────────────────── */

const REQ = 'waggle-browser:req'
const RES = 'waggle-browser:res'
const EVENT = 'waggle-browser:event'

/** 화면(renderer)으로 올려 보내는 것. */
const CH_STATE = 'waggle:browser-state'
const CH_ACTIVITY = 'waggle:browser-activity'

const PARTITION = 'persist:waggle-browser'

/** 탐침 한 번 물어보기의 상한. 페이지가 멈춰 있어도 브로커 호출은 끝나야 한다. */
const PROBE_TIMEOUT_MS = 5_000
/** 조작 뒤 페이지가 움직이는지 지켜보는 시간. */
const SETTLE_MS = 400

/* ── 상태 ───────────────────────────────────────────────── */

let host: BrowserWindow | null = null
let view: WebContentsView | null = null
let hidden = false

/**
 * 사람이 넘긴 오리진.
 *
 * 세션이 아니라 **앱 수명**을 산다. 세션마다 다시 넘기게 하면 세션을 새로 열 때마다
 * 같은 사이트를 다시 승인해야 하고, 그러면 사람은 읽지 않고 누르게 된다.
 * 앱을 끄면 사라진다 — 디스크에 남기지 않는다.
 */
const granted = new Set<string>()
/** 스크립트까지 허용한 오리진. 넘기기를 거두면 같이 빠진다. */
const evalAllowed = new Set<string>()

/**
 * 이 오리진을 AI 가 읽고 만질 수 있나.
 *
 * 루프백은 **묻지 않는다.** 처음 설계는 모든 오리진을 사람이 넘기게 했는데, 그러면
 * 「방금 만든 화면 좀 봐 줘」 한 마디에도 사람이 창을 열고 버튼을 눌러야 한다 —
 * AI 가 주체가 되어야 할 자리에서 사람이 주체가 된다. 자기 컴퓨터에서 도는 자기
 * 개발 서버에는 지킬 남의 자격증명이 없으므로, 거기서는 AI 가 스스로 연다.
 *
 * 바깥 오리진은 그대로다. 사내 위키도 운영 콘솔도 그 사람의 로그인 뒤에 있다.
 */
function isGranted(origin: string): boolean {
  return isLoopbackHost(new URL(origin).hostname) || granted.has(origin)
}

/**
 * 값까지 볼 수 있나 — **루프백이어도 이건 따로다.**
 *
 * 자기 개발 서버라도 `localhost` 에는 Waggle 자신의 세션 쿠키가 앉아 있을 수 있다.
 * 그 값이 모델의 맥락에 들어가면 대화 기록에 토큰이 남는다. 읽고 만지는 것과
 * **자격증명을 읽는 것**은 같은 크기의 허락이 아니다.
 */
function isRevealAllowed(origin: string): boolean {
  return evalAllowed.has(origin)
}

const consoleLog: BrowserConsoleLine[] = []
const netLog: BrowserNetworkLine[] = []
const userEvents: BrowserUserEvent[] = []

/** AI 가 지금 손을 대고 있나 — 탐침이 이벤트에 표를 달고, 내려받기를 막는 데 쓴다. */
let acting = false

function ring<T>(buf: T[], item: T): void {
  buf.push(item)
  if (buf.length > BROWSER_LOG_CAP) buf.splice(0, buf.length - BROWSER_LOG_CAP)
}

/**
 * **자기 컴퓨터인가.**
 *
 * 이 판정이 경계를 가른다. 루프백은 그 사람이 지금 만들고 있는 것이지 남의 서비스가
 * 아니다 — 남의 자격증명도, 남의 데이터도 없다. 그래서 여기서는 AI 가 **사람 손을
 * 빌리지 않고** 열고 만진다. 바깥 오리진만 사람이 넘긴다.
 *
 * 127.0.0.0/8 을 통째로 본다. `127.0.0.2` 도 같은 기계이고, `127.0.0.1` 만 글자로
 * 비교하면 그 사실이 규칙에서 빠진다.
 */
function isLoopbackHost(host: string): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, '')
  if (h === 'localhost' || h.endsWith('.localhost')) return true
  if (h === '::1' || h === '0:0:0:0:0:0:0:1') return true
  return /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h)
}

/**
 * 사람이 친 것을 주소로.
 *
 * **스킴이 없으면 «어디인가» 로 정한다.** 무조건 `https` 를 붙였다가
 * `localhost:3000` 이 `https://localhost:3000` 이 되어 `ERR_SSL_PROTOCOL_ERROR` 로
 * 끝났다 — 개발 서버는 http 로 뜬다. 그리고 그 주소가 바로 이 기능을 제일 많이 쓸
 * 자리다(자기가 방금 만든 화면).
 */
function toUrl(raw: string): string | null {
  const s = raw.trim()
  if (!s) return null
  if (/^https?:\/\//i.test(s)) return originOf(s) ? s : null
  let probe: URL
  try {
    probe = new URL(`http://${s}`)
  } catch {
    return null
  }
  const guess = `${isLoopbackHost(probe.hostname) ? 'http' : 'https'}://${s}`
  return originOf(guess) ? guess : null
}

function originOf(url: string | null | undefined): string | null {
  if (!url) return null
  try {
    const u = new URL(url)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null
    return u.origin
  } catch {
    return null
  }
}

/* ── 프로필 · 하드닝 ────────────────────────────────────── */

let browserSession: Session | null = null

/**
 * 브라우저 전용 프로필.
 *
 * **앱 세션과 섞지 않는다.** 섞으면 사람이 방문한 사이트의 쿠키와 Waggle 로그인
 * 쿠키가 한 저장소에 앉는다. 그리고 앱 세션에는 CSP 훅이 걸려 있어서(`applyCsp`),
 * 섞으면 열어 본 사이트가 전부 우리 CSP 를 뒤집어쓰고 깨진다.
 */
function ensureSession(): Session {
  if (browserSession) return browserSession
  const sess = electronSession.fromPartition(PARTITION)

  /**
   * 권한 요청은 **전부 거절**한다 — 카메라·마이크·위치·알림.
   *
   * 브라우저를 여는 목적은 사내 화면을 보고 만지는 것이지, 이 앱에 카메라를 주는
   * 것이 아니다. 필요해지는 날이 오면 그때 사람이 켜는 자리를 만든다.
   */
  sess.setPermissionRequestHandler((_wc, _permission, callback) => callback(false))
  sess.setPermissionCheckHandler(() => false)

  /**
   * AI 가 움직이는 동안의 내려받기는 **막는다.**
   *
   * 사람이 누른 내려받기는 그 사람의 뜻이다. AI 가 누른 링크가 디스크에 파일을
   * 남기는 것은 다른 이야기고, 그건 이 기능이 약속한 범위 밖이다.
   */
  sess.on('will-download', (event, item) => {
    if (!acting) return
    event.preventDefault()
    pushActivity({ at: Date.now(), action: 'download', detail: item.getFilename(), blocked: 'file' })
  })

  wireNetworkLog(sess)
  browserSession = sess
  return sess
}

/**
 * 네트워크 기록 — `webRequest` 로 훑는다.
 *
 * 한 이벤트에 리스너는 하나만 걸린다(나중 것이 앞의 것을 덮는다). 그래서 이 함수는
 * 프로필을 만들 때 **딱 한 번** 불린다.
 */
function wireNetworkLog(sess: Session): void {
  const started = new Map<number, number>()

  sess.webRequest.onBeforeRequest((details, callback) => {
    started.set(details.id, Date.now())
    ring(netLog, {
      requestId: String(details.id),
      at: Date.now(),
      method: details.method,
      url: details.url.slice(0, 2_000),
    })
    callback({})
  })

  sess.webRequest.onCompleted((details) => {
    const line = netLog.find((l) => l.requestId === String(details.id))
    if (!line) return
    line.status = details.statusCode
    const startedAt = started.get(details.id)
    if (startedAt) line.durationMs = Date.now() - startedAt
    started.delete(details.id)
    const headers = details.responseHeaders ?? {}
    const pick = (name: string): string | undefined => {
      const key = Object.keys(headers).find((k) => k.toLowerCase() === name)
      const value = key ? headers[key] : undefined
      return Array.isArray(value) ? value[0] : value
    }
    line.mimeType = pick('content-type')?.split(';')[0]
    const len = Number(pick('content-length'))
    if (Number.isFinite(len)) line.bytes = len
  })

  sess.webRequest.onErrorOccurred((details) => {
    const line = netLog.find((l) => l.requestId === String(details.id))
    if (line) line.failed = details.error
    started.delete(details.id)
  })
}

/* ── 창 ─────────────────────────────────────────────────── */

export function setBrowserHost(win: BrowserWindow): void {
  host = win
  win.once('closed', () => {
    host = null
    destroyView()
  })
}

function destroyView(): void {
  if (!view) return
  const v = view
  view = null
  try {
    host?.contentView.removeChildView(v)
  } catch {
    // 창이 이미 내려갔으면 뗄 것도 없다.
  }
  if (!v.webContents.isDestroyed()) v.webContents.close()
}

function ensureView(): WebContentsView {
  if (view && !view.webContents.isDestroyed()) return view
  if (!host) throw new Error('앱 창이 없습니다.')

  const created = new WebContentsView({
    webPreferences: {
      // 탐침은 **격리 세상**에서 돈다 — 페이지가 우리 표를 못 만진다.
      preload: join(__dirname, '../preload/browser-probe.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webviewTag: false,
      session: ensureSession(),
      // `alert` 연타로 창을 잠그는 페이지를 막는다.
      safeDialogs: true,
    },
  })

  const wc = created.webContents

  /**
   * 콘솔. **첫 인자만 본다** — 뒤의 `level`·`message` 는 예전 모양이고 deprecated 다.
   * 둘 다 읽으면 Electron 이 옛 인자를 떼는 날 조용히 빈 줄이 쌓인다.
   */
  wc.on('console-message', (details) => {
    const level = ({ debug: 'debug', info: 'info', warning: 'warn', error: 'error' } as const)[details.level] ?? 'log'
    ring(consoleLog, {
      at: Date.now(),
      level,
      text: String(details.message).slice(0, 2_000),
      ...(details.sourceId ? { source: `${details.sourceId}:${details.lineNumber}` } : {}),
    })
  })

  /**
   * 새 창은 열지 않고 **같은 화면에서 연다.**
   *
   * 창이 따로 뜨면 그 창은 사람도 AI 도 안 보는 화면이 된다 — 공유 브라우저에서
   * 제일 나쁜 결과다. 넘기지 않은 오리진이면 사람이 판단하도록 그대로 둔다.
   */
  wc.setWindowOpenHandler(({ url }) => {
    if (originOf(url)) void wc.loadURL(url)
    return { action: 'deny' }
  })

  const announce = () => emitState()
  wc.on('did-navigate', announce)
  wc.on('did-navigate-in-page', announce)
  wc.on('did-start-loading', announce)
  wc.on('did-stop-loading', announce)
  wc.on('page-title-updated', announce)
  wc.on('did-fail-load', (_e, code, description, url, isMainFrame) => {
    if (!isMainFrame) return
    ring(consoleLog, { at: Date.now(), level: 'error', text: `로드 실패 ${code} ${description} — ${url}` })
    announce()
  })

  host.contentView.addChildView(created)
  view = created

  /**
   * **크기를 먼저 주고, 감춰 둔다.**
   *
   * AI 가 사람보다 먼저 브라우저를 열 수 있게 되면서 필요해졌다. 자리를 알려 주는 것은
   * 화면 코드인데(패널이 떠 있을 때만), 패널이 없는 동안 뷰가 0×0 이면 페이지가
   * **레이아웃을 못 한다** — 모든 요소가 「화면 밖」이 되고 클릭 좌표가 (0,0) 으로
   * 몰린다. 증상은 「AI 가 눌렀다는데 아무 일도 안 난다」다.
   *
   * 그래서 창 크기만큼 깔아 두되 보이지는 않게 한다. 사람이 «브라우저» 탭을 열면
   * 그때 진짜 자리가 오고(`setBrowserBounds`) 보이기 시작한다.
   */
  const content = host.getContentBounds()
  created.setBounds({ x: 0, y: 0, width: Math.max(800, content.width), height: Math.max(600, content.height) })
  created.setVisible(false)
  hidden = true
  return created
}

/* ── 탐침에게 묻기 ──────────────────────────────────────── */

interface Pending { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }
const pending = new Map<string, Pending>()
let probeSeq = 0

/** 탐침에서 오는 것만 받는다 — 어느 창이든 이 채널로 말을 걸 수 있으면 안 된다. */
function fromProbe(sender: WebContents): boolean {
  return view != null && !view.webContents.isDestroyed() && sender.id === view.webContents.id
}

export function registerBrowserIpc(): void {
  ipcMain.on(RES, (event, payload: { id: string; ok: boolean; data?: unknown; error?: string }) => {
    if (!fromProbe(event.sender)) return
    const waiter = pending.get(payload?.id)
    if (!waiter) return
    pending.delete(payload.id)
    clearTimeout(waiter.timer)
    if (payload.ok) waiter.resolve(payload.data)
    else waiter.reject(new Error(payload.error ?? '탐침이 실패했습니다.'))
  })

  ipcMain.on(EVENT, (event, payload: BrowserUserEvent) => {
    if (!fromProbe(event.sender)) return
    if (!payload || typeof payload.at !== 'number') return
    ring(userEvents, payload)
  })
}

function probe<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const v = view
  if (!v || v.webContents.isDestroyed()) return Promise.reject(new Error('브라우저가 열려 있지 않습니다.'))
  const id = `p${++probeSeq}`
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id)
      reject(new Error('페이지가 응답하지 않습니다(탐침 시간 초과).'))
    }, PROBE_TIMEOUT_MS)
    pending.set(id, { resolve: resolve as (v: unknown) => void, reject, timer })
    v.webContents.send(REQ, { id, fn, args })
  })
}

/* ── 화면에 알리기 ──────────────────────────────────────── */

export function browserState(): BrowserPaneState {
  const wc = view && !view.webContents.isDestroyed() ? view.webContents : null
  const url = wc?.getURL() || null
  const origin = originOf(url)
  return {
    open: wc != null,
    url,
    title: wc?.getTitle() || null,
    origin,
    loading: wc?.isLoading() ?? false,
    canGoBack: wc?.navigationHistory.canGoBack() ?? false,
    canGoForward: wc?.navigationHistory.canGoForward() ?? false,
    granted: origin != null && isGranted(origin),
    auto: origin != null && isLoopbackHost(new URL(origin).hostname),
    grantedOrigins: [...granted],
    evalAllowed: origin != null && isRevealAllowed(origin),
  }
}

function emitState(): void {
  if (host && !host.isDestroyed()) host.webContents.send(CH_STATE, browserState())
}

function pushActivity(activity: BrowserPaneActivity): void {
  if (host && !host.isDestroyed()) host.webContents.send(CH_ACTIVITY, activity)
}

/* ── 사람이 하는 일 ─────────────────────────────────────── */

export async function openBrowser(url: string): Promise<BrowserPaneState> {
  const target = toUrl(url)
  if (!target) throw new Error('http · https 주소만 열 수 있습니다.')
  const v = ensureView()
  await v.webContents.loadURL(target)
  emitState()
  return browserState()
}

export function closeBrowser(): void {
  destroyView()
  emitState()
}

/**
 * 자리 잡기. `null` 이면 감춘다.
 *
 * 네이티브 면이라 renderer 위에 **언제나** 얹힌다 — 탭을 떠났는데 그대로 두면
 * 대화 위에 웹페이지가 떠 있는 꼴이 된다. 그래서 화면 코드가 자리를 계산해 주고,
 * 가려야 할 때는 `null` 을 준다.
 */
export function setBrowserBounds(rect: { x: number; y: number; width: number; height: number } | null): void {
  if (!view) return
  if (!rect) {
    view.setVisible(false)
    hidden = true
    return
  }
  view.setBounds({
    x: Math.round(rect.x), y: Math.round(rect.y),
    width: Math.max(1, Math.round(rect.width)), height: Math.max(1, Math.round(rect.height)),
  })
  if (hidden) {
    view.setVisible(true)
    hidden = false
  }
}

export function grantBrowser(on: boolean): BrowserPaneState {
  const origin = originOf(view?.webContents.getURL())
  if (origin) {
    if (on) granted.add(origin)
    else {
      granted.delete(origin)
      // 넘기기를 거두면 스크립트 허용도 같이 빠진다 — 남아 있으면 다음에 넘겼을 때
      // 사람은 끈 적 없는 스위치가 켜져 있는 것을 보게 된다.
      evalAllowed.delete(origin)
    }
  }
  emitState()
  return browserState()
}

export function allowBrowserEval(on: boolean): BrowserPaneState {
  const origin = originOf(view?.webContents.getURL())
  // 넘기지 않은 오리진에 스크립트만 켤 수는 없다 — 순서가 뒤집히면 경계가 아니다.
  // **`isGranted` 로 본다.** `granted.has` 로 보던 때는 루프백에서 스위치가 조용히
  // 아무 일도 안 했다 — 자동으로 넘어간 오리진은 그 집합에 없기 때문이다.
  if (origin && isGranted(origin)) {
    if (on) evalAllowed.add(origin)
    else evalAllowed.delete(origin)
  }
  emitState()
  return browserState()
}

export function goBrowser(where: 'back' | 'forward' | 'reload'): void {
  const wc = view?.webContents
  if (!wc || wc.isDestroyed()) return
  if (where === 'reload') wc.reload()
  else if (where === 'back') wc.navigationHistory.goBack()
  else wc.navigationHistory.goForward()
}

/* ── AI 가 하는 일 ──────────────────────────────────────── */

/** 사람이 눌러야 하는 자리. **실패가 아니라 대기다** — 모델이 그 차이를 알아야 한다. */
function needs(reason: string, note: string, origin?: string): { ok: false; needs: string; origin?: string; note: string } {
  pushActivity({ at: Date.now(), action: reason, blocked: reason, ...(origin ? { detail: origin } : {}) })
  return { ok: false, needs: reason, ...(origin ? { origin } : {}), note }
}

function requireGrant(): { ok: false; needs: string; note: string; origin?: string } | null {
  const wc = view?.webContents
  if (!wc || wc.isDestroyed()) {
    return needs(
      'open',
      '브라우저가 열려 있지 않습니다. 자기 컴퓨터의 주소(localhost · 127.0.0.1)는 ' +
      'browser_act 의 navigate 로 **직접 열 수 있습니다.** 바깥 주소는 사람이 «브라우저» 탭에서 열어야 합니다.',
    )
  }
  const origin = originOf(wc.getURL())
  if (!origin) return needs('open', '열려 있는 페이지가 없습니다.')
  if (!isGranted(origin)) {
    return needs(
      'cross-origin',
      `${origin} 은 아직 넘겨받지 않았습니다. 사람이 «브라우저» 탭에서 «AI에 넘기기» 를 눌러야 읽고 만질 수 있습니다.`,
      origin,
    )
  }
  return null
}

/**
 * AI 가 움직이는 동안임을 탐침에 알린다 — 타임라인이 사람 것과 섞이지 않게.
 *
 * **왕복으로 알린다.** 처음에는 단방향 `send` 였는데, 통보를 보내고 곧바로 입력
 * 사건을 쏘면 **클릭이 통보를 앞질렀다.** 결과는 조용한 거짓말이었다 — AI 가 누른
 * 것이 「사람이 눌렀다」로 기록됐고, 그 타임라인을 근거로 삼는 것이 이 기능의
 * 요점이다. 응답을 기다리면 표가 선 뒤에 입력이 나가는 것이 보장된다.
 */
async function setActing(on: boolean): Promise<void> {
  acting = on
  try {
    await probe('acting', { on })
  } catch {
    // 페이지가 막 갈리는 중이면 탐침이 없다. 표를 못 달 뿐, 행위는 진행한다.
  }
}

async function withActing<T>(run: () => Promise<T>): Promise<T> {
  await setActing(true)
  try {
    return await run()
  } finally {
    await setActing(false)
  }
}

/**
 * 입력 한 건 — **표시를 «가라앉을 때까지» 켜 둔다.**
 *
 * 입력 사건과 IPC 는 다른 길로 간다. 입력을 쏘자마자 「끝났다」고 알리면 그 말이
 * 먼저 도착해서, 뒤늦게 도착한 클릭이 사람 것으로 기록된다. 그래서 끄는 시점은
 * 사건을 쏜 직후가 아니라 **페이지가 반응을 마친 뒤**다.
 *
 * @returns 페이지가 옮겨 갔는가 — 모델이 스냅샷을 다시 뜰지 판단한다.
 */
async function acted(before: string, dispatch: () => void | Promise<void>): Promise<boolean> {
  await setActing(true)
  try {
    await dispatch()
    return await settle(before)
  } finally {
    await setActing(false)
  }
}

/** 조작 뒤 페이지가 옮겨 갔는지. 모델이 스냅샷을 다시 뜰지 판단한다. */
async function settle(before: string): Promise<boolean> {
  await new Promise((r) => setTimeout(r, SETTLE_MS))
  const wc = view?.webContents
  if (!wc || wc.isDestroyed()) return false
  if (wc.isLoading()) {
    await new Promise<void>((resolve) => {
      const done = () => resolve()
      wc.once('did-stop-loading', done)
      setTimeout(done, BROWSER_ACTION_TIMEOUT_MS / 2)
    })
  }
  return wc.getURL() !== before
}

interface Point { ok: true; x: number; y: number; tag: string; type: string }

/**
 * 참조를 실제 자리로. **던지지 않는다.**
 *
 * 사라진 `ref` 는 흔한 일이다 — 페이지가 스스로 다시 그리기만 해도 그렇게 된다.
 * 그걸 예외로 올리면 브로커 호출 자체가 실패로 떨어져 「도구가 고장났다」처럼
 * 읽히고, 모델은 다시 스냅샷을 뜨는 대신 포기한다. 고칠 수 있는 실수는
 * **고칠 수 있는 말**로 돌려준다.
 */
async function point(ref: string): Promise<Point | { error: string }> {
  const r = await probe<Point | { ok: false; error: string }>('resolve', { ref })
  if (!r || (r as { ok?: unknown }).ok !== true) {
    return { error: (r as { error?: string })?.error ?? `${ref} 를 찾을 수 없습니다. browser_snapshot 을 다시 뜨세요.` }
  }
  return r as Point
}

function sendMouse(x: number, y: number, button: 'left' | 'right', clickCount: number): void {
  const wc = view!.webContents
  wc.sendInputEvent({ type: 'mouseMove', x, y })
  wc.sendInputEvent({ type: 'mouseDown', x, y, button, clickCount })
  wc.sendInputEvent({ type: 'mouseUp', x, y, button, clickCount })
}

function sendKey(key: string): void {
  const wc = view!.webContents
  wc.sendInputEvent({ type: 'keyDown', keyCode: key })
  if (key.length === 1) wc.sendInputEvent({ type: 'char', keyCode: key })
  wc.sendInputEvent({ type: 'keyUp', keyCode: key })
}

/**
 * 진짜 키로 치는 상한.
 *
 * 한 글자마다 사건 셋이라, 긴 글을 이 길로 치면 이벤트 수만 수만 개가 된다.
 * 짧은 것은 진짜 키로(자동완성·유효성 검사가 그래야 반응한다), 긴 것은 값으로 넣는다.
 */
const REAL_TYPING_CAP = 200

async function cookies(reveal: boolean): Promise<BrowserStorageLine[]> {
  const url = view?.webContents.getURL()
  if (!url) return []
  const all = await ensureSession().cookies.get({ url })
  return all.map((c) => ({
    name: c.name,
    domain: c.domain,
    path: c.path,
    httpOnly: c.httpOnly,
    secure: c.secure,
    sameSite: c.sameSite,
    expires: c.expirationDate,
    size: c.value.length,
    ...(reveal ? { value: c.value } : {}),
  }))
}

/**
 * 브로커 op `browser` 의 입구 — **서버가 시키는 것은 전부 여기를 지난다.**
 *
 * 인자는 규약으로 파싱한다. 닫힌 DSL 위반이 별도 검사 없이 파싱 실패로 떨어지고,
 * 그게 곧 「여기 없는 것은 서버가 시킬 수 없다」의 강제다.
 */
export async function browserOp(raw: unknown): Promise<unknown> {
  const args = BrowserArgs.parse(raw)

  /**
   * `state` 만 넘기기 없이 답한다 — 그런데 **주소는 말하지 않는다.**
   *
   * 모델은 「열려 있는가·넘겨받았는가」를 알아야 다음 말을 정할 수 있다. 하지만
   * 넘기지 않은 페이지의 주소는 그 사람의 사적인 열람 기록이다. 열려 있다는 사실과
   * 주소는 다른 크기의 정보다.
   */
  if (args.action === 'state') {
    const s = browserState()
    return s.granted ? s : {
      open: s.open, url: null, title: null, origin: null, loading: s.loading,
      granted: false, grantedOrigins: s.grantedOrigins,
      note: s.open
        ? '페이지가 열려 있지만 아직 넘겨받지 않았습니다. 사람이 «AI에 넘기기» 를 눌러야 주소부터 보입니다.'
        : '브라우저가 열려 있지 않습니다.',
    }
  }

  /**
   * `navigate` 만 **브라우저가 닫혀 있어도 설 수 있다.**
   *
   * 나머지 행위는 열려 있는 페이지가 있어야 뜻이 있지만, 이동은 그 자체가 «열기»다.
   * 자기 컴퓨터 주소면 AI 가 스스로 연다 — 「방금 만든 화면 좀 봐 줘」 한 마디에
   * 사람이 창을 열고 버튼을 누르는 일이 없도록.
   */
  if (args.action === 'navigate' && !['back', 'forward', 'reload'].includes(args.url)) {
    const full = toUrl(args.url)
    const target = originOf(full)
    if (!full || !target) return { error: 'http · https 주소만 열 수 있습니다.' }
    if (!isGranted(target)) {
      return needs(
        'cross-origin',
        `${target} 은 넘겨받지 않은 오리진입니다. 사람이 «브라우저» 탭에서 그 주소를 열고 ` +
        '«AI에 넘기기» 를 눌러야 갈 수 있습니다. (자기 컴퓨터 주소는 넘기기 없이 바로 갑니다.)',
        target,
      )
    }
    const before = view && !view.webContents.isDestroyed() ? view.webContents.getURL() : ''
    await withActing(async () => { await openBrowser(full) })
    pushActivity({ at: Date.now(), action: 'navigate', detail: full })
    return { ok: true, action: 'navigate', url: view!.webContents.getURL(), navigated: before !== full }
  }

  const blocked = requireGrant()
  if (blocked) return blocked

  const wc = view!.webContents
  const url = wc.getURL()

  switch (args.action) {
    case 'snapshot': {
      const snap = await probe<BrowserSnapshot>('snapshot', {
        maxNodes: Math.min(args.maxNodes, BROWSER_SNAPSHOT_NODE_CAP),
        ...(args.ref ? { ref: args.ref } : {}),
      })
      pushActivity({ at: Date.now(), action: 'snapshot', detail: `${snap.nodes.length}개` })
      return snap
    }

    case 'text':
      return probe('text', { maxChars: args.maxChars })

    case 'screenshot': {
      // `fullPage` 는 크로미움이 창 밖까지 그려 주지 않는다 — 보이는 만큼이 전부다.
      // 거짓으로 「전체」라고 말하지 않고, 대신 무엇을 찍었는지 밝힌다.
      let image = await wc.capturePage()
      let png = image.toPNG()
      if (png.byteLength > BROWSER_SHOT_BYTE_CAP) {
        image = image.resize({ width: 1_280 })
        png = image.toPNG()
      }
      pushActivity({ at: Date.now(), action: 'screenshot' })
      return {
        url,
        bytes: png.byteLength,
        note: args.fullPage
          ? '보이는 화면만 찍었습니다 — 창 밖은 찍을 수 없습니다. 아래를 보려면 scroll 후 다시 찍으세요.'
          : undefined,
        __image: { path: url, mimeType: 'image/png', base64: png.toString('base64') },
      }
    }

    case 'console': {
      const lines = consoleLog.filter((l) => args.level === 'all' || l.level === 'error')
      return { lines: lines.slice(-args.limit), total: consoleLog.length }
    }

    case 'network': {
      if (args.requestId) {
        const line = netLog.find((l) => l.requestId === args.requestId)
        return line
          ? { ...line, note: '응답 본문은 볼 수 없습니다 — 헤더까지만 기록합니다(browser-view.ts 의 CDP 설명 참고).' }
          : { error: `${args.requestId} 를 찾을 수 없습니다.` }
      }
      const rows = args.urlLike ? netLog.filter((l) => l.url.includes(args.urlLike!)) : netLog
      return { requests: rows.slice(-args.limit), total: netLog.length }
    }

    case 'storage': {
      if (args.reveal && !isRevealAllowed(originOf(url)!)) {
        return needs(
          'reveal',
          '값까지 보려면 사람이 «브라우저» 탭에서 «값·스크립트 허용» 을 켜야 합니다. ' +
          '이름·도메인·플래그·길이는 reveal 없이 볼 수 있습니다.',
        )
      }
      const entries = args.kind === 'cookie'
        ? await cookies(args.reveal)
        : (await probe<{ entries: BrowserStorageLine[] }>('storage', { kind: args.kind, reveal: args.reveal })).entries
      return { kind: args.kind, entries, revealed: args.reveal }
    }

    case 'events': {
      const rows = userEvents.filter((e) => (args.since ? e.at > args.since : true))
      return {
        events: rows.slice(-args.limit),
        note: '`by` 가 `user` 인 것이 사람이 한 조작입니다. `ai` 는 이 세션이 한 것입니다.',
      }
    }

    /* 절대 주소는 위에서 처리했다 — 여기 오는 것은 앞뒤·새로고침뿐이다. */
    case 'navigate': {
      goBrowser(args.url as 'back' | 'forward' | 'reload')
      const navigated = await settle(url)
      pushActivity({ at: Date.now(), action: 'navigate', detail: args.url })
      return { ok: true, action: 'navigate', url: wc.getURL(), navigated }
    }

    case 'click': {
      const p = await point(args.ref)
      if ('error' in p) return p
      // 파일 고르기는 그 사람 디스크가 바깥으로 나가는 길이다 — AI 가 열지 않는다.
      if (p.tag === 'input' && p.type === 'file') {
        return needs('file', '파일 선택은 사람이 합니다. 무엇을 고를지 말씀드릴 테니 직접 눌러 주세요.')
      }
      const navigated = await acted(url, () => sendMouse(p.x, p.y, args.button, args.clickCount))
      pushActivity({ at: Date.now(), action: 'click', detail: args.ref })
      return { ok: true, action: 'click', url: wc.getURL(), navigated }
    }

    case 'type': {
      const p = await point(args.ref)
      if ('error' in p) return p
      if (p.tag === 'input' && p.type === 'file') {
        return needs('file', '파일 선택은 사람이 합니다.')
      }
      const navigated = await acted(url, async () => {
        await probe('focus', { ref: args.ref })
        await probe('setValue', { ref: args.ref, value: '' })
        if (args.text.length <= REAL_TYPING_CAP) {
          for (const ch of args.text) sendKey(ch)
        } else {
          await probe('setValue', { ref: args.ref, value: args.text })
        }
        if (args.submit) sendKey('Enter')
      })
      pushActivity({ at: Date.now(), action: 'type', detail: `${args.ref} · ${args.text.length}자` })
      return { ok: true, action: 'type', url: wc.getURL(), navigated }
    }

    case 'press': {
      const navigated = await acted(url, () => sendKey(args.key))
      pushActivity({ at: Date.now(), action: 'press', detail: args.key })
      return { ok: true, action: 'press', url: wc.getURL(), navigated }
    }

    /*
     * 아래 둘은 **탐침의 대답을 본다.**
     *
     * 처음에는 부르고 나서 무조건 `ok: true` 를 돌려줬다. 그러면 사라진 `ref` 에
     * 대고 굴리거나 고른 것이 «했습니다» 로 보고되고, 모델은 다음 줄을 그 위에
     * 쌓는다 — 조용한 거짓말이 제일 비싸다.
     */
    case 'scroll': {
      const r = await probe<{ ok: boolean; error?: string }>(
        'scroll',
        { direction: args.direction, amount: args.amount, ...(args.ref ? { ref: args.ref } : {}) },
      )
      if (!r.ok) return { error: r.error ?? '스크롤하지 못했습니다.' }
      return { ok: true, action: 'scroll', url: wc.getURL() }
    }

    case 'select': {
      const r = await withActing(() => probe<{ ok: boolean; error?: string }>('setValue', { ref: args.ref, value: args.value }))
      if (!r.ok) return { error: r.error ?? '고르지 못했습니다.' }
      pushActivity({ at: Date.now(), action: 'select', detail: `${args.ref} = ${args.value}` })
      return { ok: true, action: 'select', url: wc.getURL() }
    }

    case 'eval': {
      if (!isRevealAllowed(originOf(url)!)) {
        return needs(
          'eval',
          '페이지 안에서 스크립트를 돌리려면 사람이 «브라우저» 탭에서 «값·스크립트 허용» 을 켜야 합니다. ' +
          '스크립트는 다른 모든 경계를 넘을 수 있어 넘기기와 따로 둡니다.',
        )
      }
      const out = await withActing(() => wc.executeJavaScript(args.script, true))
      pushActivity({ at: Date.now(), action: 'eval', detail: args.script.slice(0, 60) })
      // 돌려줄 수 없는 것(순환 참조·DOM 노드)이 오면 «실행은 됐다» 를 잃지 않게 문자열로.
      try {
        return { ok: true, action: 'eval', url: wc.getURL(), result: JSON.parse(JSON.stringify(out ?? null)) }
      } catch {
        return { ok: true, action: 'eval', url: wc.getURL(), result: String(out) }
      }
    }
  }
}
