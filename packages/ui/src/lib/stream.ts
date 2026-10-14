import { API_BASE, ApiError, getAccessToken, reportSessionExpired, type ApiErrorResponse } from '@/lib/api'

/**
 * 서버 이벤트 스트림 — `GET /api/stream` (A-16: 사용자당 하나).
 *
 * **왜 `EventSource` 가 아닌가**
 * 브라우저의 `EventSource` 는 헤더를 못 싣는다. 이 서버의 인증은 `Authorization: Bearer`
 * 라서, `EventSource` 를 쓰려면 토큰을 주소에 붙여야 한다 — 주소는 프록시 로그·브라우저
 * 이력·리퍼러에 남는다. 세션 토큰을 그런 데 흘릴 수는 없으므로 `fetch` 로 직접 읽는다.
 *
 * **왜 연결이 하나인가**
 * 화면마다 열면 사람 수 × 화면 수만큼 연결이 생기고, 서버는 그 하나하나를 2초마다
 * DB로 확인한다. 그래서 셸이 하나만 열고 화면들은 그 하나를 나눠 듣는다.
 *
 * **끊겨도 버리지 않는다**
 * 끊기면 마지막으로 받은 `id` 를 들고 다시 붙는다. 서버가 그 뒤부터 다시 보내 준다 —
 * 끊긴 동안 일어난 일이 사라지지 않는다. 처음 붙을 때는 서버가 «지금부터»의 `id` 를
 * 여는 줄에 실어 준다(이벤트 없이 `id:` 만) — 첫 이벤트 전에 끊겨도 그 자리부터 잇는다.
 *
 * **세션이 끝났으면 두드리지 않는다**
 * `401 session_expired` 는 다시 붙어도 같은 답이다. 재시도를 멈추고 로그인 화면으로
 * 보내는 길(`reportSessionExpired`)에 넘긴다. 서버는 열린 연결도 세션이 끝나면 닫는다.
 */

export interface StreamEvent {
  id: string
  type: string
  data: unknown
}

export type StreamStatus = 'idle' | 'connecting' | 'open' | 'retrying'

type Listener = (e: StreamEvent) => void
type StatusListener = (s: StreamStatus) => void

const listeners = new Set<Listener>()
const statusListeners = new Set<StatusListener>()

let controller: AbortController | null = null
let lastEventId: string | null = null
let status: StreamStatus = 'idle'
let retryTimer: number | undefined
/** 재연결 간격 — 붙을 때까지 늘린다. 서버가 죽어 있을 때 2초마다 두드리지 않는다. */
let retryMs = 1_000
const RETRY_MAX_MS = 30_000

function setStatus(next: StreamStatus): void {
  if (status === next) return
  status = next
  for (const l of statusListeners) l(next)
}

export function streamStatus(): StreamStatus {
  return status
}

/**
 * SSE 본문 한 덩어리(`\n\n` 로 끝나는 것)를 읽는다.
 *
 * `id` 와 이벤트를 따로 돌려준다. SSE 규칙대로 `data` 가 없는 덩어리는 이벤트가 아니지만,
 * 그 안의 `id:` 는 커서로 받는다 — 서버가 여는 줄에 «지금부터»를 그렇게 싣는다.
 */
function parseChunk(raw: string): { id: string | null; event: StreamEvent | null } {
  let id: string | null = null
  let type = 'message'
  const dataLines: string[] = []
  for (const line of raw.split('\n')) {
    if (line.startsWith(':')) continue // 하트비트
    const colon = line.indexOf(':')
    if (colon < 0) continue
    const field = line.slice(0, colon)
    const value = line.slice(colon + 1).replace(/^ /, '')
    if (field === 'id') id = value
    else if (field === 'event') type = value
    else if (field === 'data') dataLines.push(value)
  }
  if (dataLines.length === 0) return { id, event: null }
  let data: unknown = dataLines.join('\n')
  try {
    data = JSON.parse(data as string)
  } catch {
    // 문자열 그대로 둔다 — 못 읽는 payload 때문에 스트림을 끊지 않는다
  }
  return { id, event: { id: id ?? '', type, data } }
}

async function connect(): Promise<void> {
  const token = getAccessToken()
  if (!token) { setStatus('idle'); return }

  const mine = new AbortController()
  controller = mine
  setStatus(status === 'retrying' ? 'retrying' : 'connecting')

  try {
    const res = await fetch(`${API_BASE}/api/stream`, {
      headers: {
        authorization: `Bearer ${token}`,
        accept: 'text/event-stream',
        ...(lastEventId ? { 'last-event-id': lastEventId } : {}),
      },
      signal: mine.signal,
    })
    if (res.status === 401) {
      const body = (await res.json().catch(() => null)) as ApiErrorResponse | null
      // 서버가 «세션 만료» 라고 말한 것만 믿는다. 본문 없는 401(앞단 프록시 등)은 평소처럼 다시 붙는다.
      const err = new ApiError(401, body ?? { code: 'unreachable', message: '' })
      // 붙는 사이 다른 세션으로 바뀌었으면 끝난 것은 앞 토큰이다 — 새 토큰으로 다시 붙는다.
      if (err.code === 'session_expired' && getAccessToken() === token) {
        controller = null
        setStatus('idle')
        reportSessionExpired(token, err)
        return
      }
    }
    if (!res.ok || !res.body) throw new Error(`stream ${res.status}`)

    setStatus('open')
    retryMs = 1_000

    const reader = res.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      // 이벤트 경계는 빈 줄이다. 마지막 조각은 아직 덜 온 것이라 남겨 둔다.
      let boundary = buffer.indexOf('\n\n')
      while (boundary >= 0) {
        const chunk = buffer.slice(0, boundary)
        buffer = buffer.slice(boundary + 2)
        const { id, event } = parseChunk(chunk)
        if (id) lastEventId = id
        if (event) {
          for (const l of listeners) {
            try { l(event) } catch { /* 한 화면의 실수로 스트림을 끊지 않는다 */ }
          }
        }
        boundary = buffer.indexOf('\n\n')
      }
    }
    throw new Error('stream closed')
  } catch {
    if (mine.signal.aborted) { setStatus('idle'); return }
    setStatus('retrying')
    if (listeners.size > 0) {
      retryTimer = window.setTimeout(() => { void connect() }, retryMs)
      retryMs = Math.min(retryMs * 2, RETRY_MAX_MS)
    }
  }
}

function start(): void {
  if (controller) return
  void connect()
}

function stop(): void {
  controller?.abort()
  controller = null
  if (retryTimer) window.clearTimeout(retryTimer)
  retryTimer = undefined
  setStatus('idle')
}

/** 이벤트를 듣는다. 반환값을 부르면 그만 듣는다. 마지막 청취자가 떠나면 연결도 닫힌다. */
export function onStreamEvent(listener: Listener): () => void {
  listeners.add(listener)
  start()
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0) stop()
  }
}

/** 연결 상태를 듣는다 — 「지금 실시간인가」를 화면이 말할 수 있게. */
export function onStreamStatus(listener: StatusListener): () => void {
  statusListeners.add(listener)
  listener(status)
  return () => { statusListeners.delete(listener) }
}

/** 로그아웃·재로그인 때 커서를 버린다 — 남의 커서로 이어 붙지 않게. */
export function resetStream(): void {
  stop()
  lastEventId = null
  retryMs = 1_000
}
