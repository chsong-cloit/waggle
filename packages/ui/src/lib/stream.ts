import { oidcConfig } from '@/lib/oidc'

type Handler = (payload: unknown) => void

/**
 * SSE 클라이언트 (AD-11) — **사용자당 스트림 하나**.
 *
 * `EventSource` 를 쓰지 않는 이유: 헤더를 붙일 수 없어 토큰을 쿼리스트링에 실어야 하고,
 * 그러면 접근 토큰이 프록시 로그·브라우저 이력에 남는다. `fetch` + 스트림 파싱이면
 * `Authorization` 헤더도, 재접속 시 `Last-Event-ID` 커서도 정상적으로 보낼 수 있다.
 *
 * 재접속은 **커서 리플레이**다(AD-11) — 마지막으로 본 이벤트 id 를 보내면 서버가 그 뒤부터
 * 다시 보낸다. 기능별 폴링을 만들지 않는 것이 이 설계의 목적이므로, 여기서 실패했다고
 * 폴링으로 우회하지 않는다.
 */
export class WaggleStream {
  private controller: AbortController | null = null
  private lastEventId: string | null = null
  private closed = false
  private retryMs = 1000
  private readonly handlers = new Map<string, Set<Handler>>()
  private readonly statusHandlers = new Set<(connected: boolean) => void>()

  constructor(private readonly token: () => string | null) {}

  on(type: string, handler: Handler): () => void {
    const set = this.handlers.get(type) ?? new Set()
    set.add(handler)
    this.handlers.set(type, set)
    return () => set.delete(handler)
  }

  onStatus(handler: (connected: boolean) => void): () => void {
    this.statusHandlers.add(handler)
    return () => this.statusHandlers.delete(handler)
  }

  start(): void {
    if (this.closed) return
    void this.loop()
  }

  close(): void {
    this.closed = true
    this.controller?.abort()
  }

  private emitStatus(connected: boolean): void {
    for (const h of this.statusHandlers) h(connected)
  }

  private async loop(): Promise<void> {
    while (!this.closed) {
      try {
        await this.connect()
        // 서버가 정상 종료했다 — 즉시 재접속하되 폭주하지 않게 최소 간격을 둔다.
        this.retryMs = 1000
      } catch {
        this.emitStatus(false)
      }
      if (this.closed) return
      await new Promise((r) => setTimeout(r, this.retryMs))
      // 지수 백오프 상한 30초 — 서버가 오래 죽어 있어도 재접속 시도가 부하가 되지 않는다.
      this.retryMs = Math.min(this.retryMs * 2, 30_000)
    }
  }

  private async connect(): Promise<void> {
    const token = this.token()
    if (!token) throw new Error('토큰 없음')

    this.controller = new AbortController()
    const res = await fetch(`${oidcConfig.apiUrl}/api/stream`, {
      headers: {
        authorization: `Bearer ${token}`,
        accept: 'text/event-stream',
        ...(this.lastEventId ? { 'last-event-id': this.lastEventId } : {}),
      },
      signal: this.controller.signal,
    })
    if (!res.ok || !res.body) throw new Error(`스트림 연결 실패 ${res.status}`)

    this.emitStatus(true)
    this.retryMs = 1000

    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader()
    let buffer = ''
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += value
      // SSE 는 빈 줄로 이벤트를 가른다. 마지막 조각은 다음 청크와 이어지므로 남겨 둔다.
      const chunks = buffer.split('\n\n')
      buffer = chunks.pop() ?? ''
      for (const chunk of chunks) this.dispatch(chunk)
    }
  }

  private dispatch(chunk: string): void {
    let id: string | null = null
    let type = 'message'
    const data: string[] = []
    for (const line of chunk.split('\n')) {
      if (line.startsWith(':')) continue // 하트비트 주석
      const sep = line.indexOf(':')
      const field = sep === -1 ? line : line.slice(0, sep)
      const value = sep === -1 ? '' : line.slice(sep + 1).trimStart()
      if (field === 'id') id = value
      else if (field === 'event') type = value
      else if (field === 'data') data.push(value)
    }
    if (id) this.lastEventId = id
    if (data.length === 0) return

    let payload: unknown = null
    try {
      payload = JSON.parse(data.join('\n'))
    } catch {
      payload = data.join('\n')
    }
    for (const h of this.handlers.get(type) ?? []) h(payload)
    // 와일드카드 — 화면이 "무엇이든 바뀌면 새로고침" 만 원할 때 쓴다.
    for (const h of this.handlers.get('*') ?? []) h(payload)
  }
}
