import { Injectable, Logger } from '@nestjs/common'
import { loadConfig } from '../../config.js'
import { BrokerHub } from '../broker/broker.hub.js'
import { guardedPost, type GuardedReply } from './egress.js'

/**
 * 외부 MCP 서버 클라이언트.
 *
 * **팀이 이미 쓰는 도구를 붙이는 길.** 코딩 세션이 우리가 만든 도구만 쓸 수 있으면, 팀이
 * 이미 가진 도구(사내 위키·티켓·배포 시스템)를 AI 가 영영 못 본다.
 * MCP 는 그 도구들을 표준 방식으로 얹는 규약이다.
 *
 * ## 어디서 부르나
 *
 * - `http` — **서버가** 부른다. 사내망에 있는 서버용이다(A-18 의 이그레스 봉투 안).
 * - `stdio` — **그 사람 컴퓨터의 앱이** 띄운다(브로커). 파일을 서버에 두지 않는 것과
 *   같은 이유다 — 개인이 자기 컴퓨터에서 돌리는 도구는 자기 컴퓨터에서 돈다(A-14).
 *
 * ## 왜 네임스페이스를 붙이는가
 *
 * 서버 두 곳이 똑같이 `search` 라는 도구를 주면 모델은 어느 쪽을 부르는지 말할 수 없다.
 * `mcp_{서버}_{도구}` 로 감싸 **부르는 이름 자체를 갈라 놓는다.**
 *
 * ## 승인
 *
 * MCP 규약에서 도구는 `readOnlyHint` 로 **스스로** 읽기 전용임을 밝힌다. 밝히지 않은
 * 도구는 부작용이 있다고 본다 — 밝히지 않은 쓰기 도구를 조용히 부르는 것이 제일 나쁜
 * 결과다. 조회만 하는 서버라는 걸 아는 사람은 등록할 때 «승인 없이»를 켠다.
 */

export interface McpServer {
  /** 등록 id. `stdio` 는 이 값으로 앱이 프로세스를 하나만 띄운다. */
  id: string
  /** 사람이 읽는 이름. 네임스페이스에 쓰이므로 짧고 고유해야 한다. */
  name: string
  transport: 'http' | 'stdio'
  url?: string
  headers?: Record<string, string>
  command?: string
  args?: string[]
  env?: Record<string, string>
  /** 이 서버의 도구를 승인 없이 부를지. */
  autoApprove: boolean
  /** `stdio` 를 띄울 사람 — 그 사람 컴퓨터의 앱에 시킨다. */
  ownerId?: string
  /**
   * 등록의 판 — 고치면 바뀐다(`updatedAt`). 도구 목록 캐시가 이 값으로 갈린다:
   * 주소나 토큰을 고쳤는데 옛 도구 목록이 그대로 남으면 「고쳤는데 그대로다」가 된다.
   */
  version?: string
  /** 배포 설정(`MCP_SERVERS`)에서 온 것 — 나가는 길을 배포가 정했으므로 이그레스 검사를 하지 않는다(A-18). */
  managed?: boolean
  /**
   * 부를 수 없는 이유 — 저장된 비밀을 열지 못한 경우.
   *
   * 예전에는 그때 빈 헤더로 **조용히 인증 없이** 불렀다. 증상은 「401」이고, 인증 없이도
   * 답하는 서버라면 등록한 사람이 넣은 권한이 아닌 채로 결과가 돌아온다 — 둘 다 이유가 안 남는다.
   */
  unusable?: string
}

export interface McpTool {
  /** `mcp_{서버}_{도구}` — 모델에게 보이는 이름. */
  name: string
  /** MCP 서버가 아는 원래 이름. */
  originalName: string
  server: string
  serverId: string
  description: string
  parameters: Record<string, unknown>
  /** 부르기 전에 사람이 눌러야 하는가. */
  gated: boolean
  /**
   * 도구가 읽기 전용이라고 **스스로 밝혔는가**(`readOnlyHint`). `gated` 가 꺼진 까닭이 이것인지
   * 등록의 «자동 승인»인지 가른다 — 뒤의 것은 사람 없이 부작용이 나가는 길이라 감사 기록에 남는다.
   */
  readOnly: boolean
}

let nextId = 1

/** 우리가 무엇인지 밝힌다 — 서버 쪽 로그에 남는 이름이다. */
const CLIENT_INFO = { name: 'waggle', version: '2.0' }
const PROTOCOL = '2025-06-18'

/**
 * 도구 목록을 들고 있는 시간. MCP 서버도 도구를 더하고 뺀다 — 영영 들고 있으면
 * 서버를 새로 올려도 세션은 옛 목록으로 부른다.
 */
const CACHE_TTL_MS = 10 * 60_000
/**
 * 들고 있는 목록의 상한. 키에 세션이 들어가므로 상한이 없으면 서버가 사는 동안
 * 연 세션 수만큼 자란다 — 세션을 닫을 때 지워 주는 자리가 따로 없다.
 */
const CACHE_CAP = 500

interface CacheEntry { sessionId: string; serverId: string; version: string; at: number; tools: McpTool[] }

@Injectable()
export class McpClient {
  private readonly log = new Logger('mcp')

  /**
   * 세션마다 한 번만 붙고 도구 목록은 들고 있는다 — 매 턴 다시 물으면 느려진다.
   *
   * **서버 하나씩** 들고, **성공한 것만** 든다. 예전에는 세션의 목록을 통째로 들었고,
   * 그 순간 실패한 서버(앱이 잠깐 꺼져 있었다)는 빠진 채로 고정됐다 — 다시 켜도 그
   * 세션에서는 그 도구가 영영 안 보였다.
   */
  private readonly cache = new Map<string, CacheEntry>()

  /** http 서버가 준 세션 — 규약이 요구하면 이후 요청에 얹는다. */
  private readonly httpSession = new Map<string, string>()

  constructor(private readonly hub: BrokerHub) {}

  /* ── 한 번 부르기 ─────────────────────────────────── */

  private async rpc(server: McpServer, method: string, params: unknown): Promise<unknown> {
    if (server.unusable) throw new Error(`MCP ${server.name} — ${server.unusable}`)
    return server.transport === 'stdio' ? this.viaBroker(server, method, params) : this.viaHttp(server, method, params)
  }

  /**
   * Streamable HTTP.
   *
   * **`initialize` 를 먼저 한다.** 전에는 곧장 `tools/list` 를 불렀는데, 규약을 지키는
   * 서버는 그걸 거절한다 — 증상은 「도구가 하나도 없다」였고 이유는 어디에도 안 남았다.
   */
  private async viaHttp(server: McpServer, method: string, params: unknown): Promise<unknown> {
    if (!this.httpSession.has(server.id) && method !== 'initialize') {
      await this.handshake(server)
    }
    return this.post(server, method, params)
  }

  private async handshake(server: McpServer): Promise<void> {
    const res = await this.post(server, 'initialize', {
      protocolVersion: PROTOCOL,
      capabilities: {},
      clientInfo: CLIENT_INFO,
    }, (headers) => {
      // 세션을 주는 서버는 이 헤더로 준다. 안 주는 서버도 있다 — 그때는 빈 값으로 표시만 해 둔다.
      this.httpSession.set(server.id, headers.get('mcp-session-id') ?? '')
    })
    void res
    // 규약상 알림이다 — 응답을 기다리지 않는다. 실패해도 이어 간다(세션은 이미 열렸다).
    await this.post(server, 'notifications/initialized', {}, undefined, true).catch(() => undefined)
  }

  private async post(
    server: McpServer,
    method: string,
    params: unknown,
    onHeaders?: (h: Headers) => void,
    notification = false,
  ): Promise<unknown> {
    const session = this.httpSession.get(server.id)
    const res = await this.send(server, {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      ...(session ? { 'mcp-session-id': session } : {}),
      ...(server.headers ?? {}),
    }, JSON.stringify({ jsonrpc: '2.0', ...(notification ? {} : { id: nextId++ }), method, params }))
    try {
      onHeaders?.(res.headers)
      if (res.status >= 300 && res.status < 400) {
        throw new Error(`MCP ${server.name} — 주소가 다른 곳으로 넘깁니다(HTTP ${res.status}). 넘어간 최종 주소로 등록해 주세요.`)
      }
      if (!res.ok) throw new Error(`MCP ${server.name} — HTTP ${res.status}`)
      if (notification || res.status === 202) return null

      const text = await res.text().catch((e: unknown) => {
        throw new Error(`MCP ${server.name} — ${e instanceof Error ? e.message : String(e)}`)
      })
      return unwrap(parseBody(text), server.name)
    } finally {
      // 읽지 않고 끝낸 본문(오류 응답·알림)은 흘려보낸다 — 연결이 시간 상한까지 묶이지 않게.
      res.release()
    }
  }

  /**
   * 요청 한 번 — **어느 길로 나가는가.**
   *
   * 화면에서 등록한 주소는 `guardedPost` 로 간다: 소켓이 붙는 그 순간의 주소를 본다
   * (DNS 리바인딩 — `egress.ts` 머리말). 넘겨주는 주소도 따라가지 않는다 — 따라가면 검사는
   * 첫 주소에만 걸리고, 그 서버가 「메타데이터로 가라」고 답하는 순간 헤더를 단 채 그리로 간다.
   *
   * 배포가 적은 서버(`MCP_SERVERS`)는 나가는 길을 배포가 책임진다(A-18) — 예전 그대로
   * `fetch` 로, 넘기는 주소도 따라간다.
   */
  private async send(server: McpServer, headers: Record<string, string>, body: string): Promise<GuardedReply> {
    const timeoutMs = loadConfig().MCP_TIMEOUT_MS
    if (server.managed) {
      const r = await fetch(server.url!, { method: 'POST', headers, body, signal: AbortSignal.timeout(timeoutMs), redirect: 'follow' })
      // 같은 꼴로 돌려준다 — `post` 는 어느 길로 왔는지 모른다.
      return { status: r.status, ok: r.ok, headers: r.headers, text: () => r.text(), release: () => undefined }
    }
    try {
      return await guardedPost(server.url!, { headers, body, timeoutMs })
    } catch (e) {
      throw new Error(`MCP ${server.name} — ${e instanceof Error ? e.message : String(e)}`)
    }
  }

  /** `stdio` — 앱이 프로세스를 들고 있고, 우리는 한 번씩 물어본다. */
  private async viaBroker(server: McpServer, method: string, params: unknown): Promise<unknown> {
    if (!server.ownerId) throw new Error(`MCP ${server.name} — 누구 컴퓨터에서 띄울지 모릅니다.`)
    const broker = this.hub.for(server.ownerId)
    if (!this.hub.online(server.ownerId)) {
      throw new Error(`MCP ${server.name} — 데스크탑 앱이 꺼져 있어 이 도구를 띄울 수 없습니다.`)
    }
    const out = await broker.mcp({
      key: server.id,
      command: server.command!,
      args: server.args ?? [],
      env: server.env ?? {},
      method,
      params,
    })
    return unwrap(out, server.name)
  }

  /* ── 도구 목록 ─────────────────────────────────────── */

  /**
   * 세션이 쓸 도구를 모은다. **한 서버가 안 붙어도 나머지는 돈다** — 붙지 않은 것은
   * 기록에 남기고 넘어간다(조용히 사라지면 「도구가 왜 없지」로 끝난다).
   */
  async load(sessionId: string, servers: McpServer[]): Promise<McpTool[]> {
    const out: McpTool[] = []
    for (const server of servers) {
      const key = `${sessionId}|${server.id}`
      const version = server.version ?? ''
      const hit = this.cache.get(key)
      if (hit && hit.version === version && Date.now() - hit.at < CACHE_TTL_MS) {
        // 쓴 것은 뒤로 — 넘칠 때 나가는 것은 **가장 오래 안 쓴 것**이어야 한다.
        this.cache.delete(key)
        this.cache.set(key, hit)
        out.push(...hit.tools)
        continue
      }
      try {
        const tools = await this.tools(server)
        this.remember(key, { sessionId, serverId: server.id, version, at: Date.now(), tools })
        out.push(...tools)
      } catch (e) {
        // 실패는 **들고 있지 않는다** — 다음 턴에 다시 묻는다.
        this.cache.delete(key)
        this.log.warn(`${server.name} 에 붙지 못했습니다: ${e instanceof Error ? e.message : String(e)}`)
      }
    }
    return out
  }

  private remember(key: string, entry: CacheEntry): void {
    // 맨 뒤에 둔다. `Map` 은 넣은 차례를 지키므로 맨 앞이 가장 오래 안 쓴 것이다.
    this.cache.delete(key)
    this.cache.set(key, entry)
    while (this.cache.size > CACHE_CAP) {
      const oldest = this.cache.keys().next().value
      if (oldest === undefined) break
      this.cache.delete(oldest)
    }
  }

  /** 서버 하나의 도구 목록. 등록 화면의 «연결 확인» 도 이걸 쓴다. */
  async tools(server: McpServer): Promise<McpTool[]> {
    const listed = await this.rpc(server, 'tools/list', {})
    const tools = (listed as { tools?: unknown[] })?.tools ?? []
    return tools.map((raw) => {
      const t = raw as { name: string; description?: string; inputSchema?: Record<string, unknown>; annotations?: Record<string, unknown> }
      const readOnly = t.annotations?.readOnlyHint === true
      return {
        name: `mcp_${server.name}_${t.name}`.replace(/[^\w]/g, '_'),
        originalName: t.name,
        server: server.name,
        serverId: server.id,
        description: `[${server.name}] ${t.description ?? ''}`.trim(),
        parameters: t.inputSchema ?? { type: 'object', properties: {} },
        // 읽기 전용이라고 **밝힌** 것만 그냥 돈다. 나머지는 사람이 누르거나,
        // 서버를 통째로 믿기로 한 경우(`autoApprove`)에만 지나간다.
        gated: !(readOnly || server.autoApprove),
        readOnly,
      }
    })
  }

  async call(servers: McpServer[], tool: McpTool, args: Record<string, unknown>): Promise<unknown> {
    const server = servers.find((s) => s.id === tool.serverId)
    if (!server) throw new Error(`${tool.server} 서버가 이 세션에 없습니다.`)
    const out = await this.rpc(server, 'tools/call', { name: tool.originalName, arguments: args })
    // **도구가 「실패했다」고 말한 것은 실패다.** MCP 는 도구 실행 오류를 JSON-RPC 오류가
    // 아니라 결과 안의 `isError` 로 알린다. 그걸 성공으로 넘기면 단계는 «완료» 로 서고,
    // 사람이 승인한 호출도 «실행됨» 으로 남는다 — 실제로는 아무 일도 안 일어났는데.
    const result = out as { isError?: unknown; content?: unknown } | null
    if (result?.isError === true) {
      throw new Error(`MCP ${server.name} · ${tool.originalName} — ${toolErrorText(result.content)}`)
    }
    return out
  }

  /** 세션이 닫히면 다음에 다시 묻는다. */
  forget(sessionId: string): void {
    for (const [key, entry] of this.cache) if (entry.sessionId === sessionId) this.cache.delete(key)
  }

  /**
   * 등록이 바뀌거나 지워졌다 — 그 서버에 대해 들고 있던 것을 **전부** 버린다.
   *
   * 도구 목록만이 아니다. http 서버가 준 세션 id(`mcp-session-id`)도 버린다 — 주소가
   * 바뀌었는데 옛 서버가 준 세션 id 를 새 서버에 내밀 이유가 없다.
   */
  forgetServer(serverId: string): void {
    for (const [key, entry] of this.cache) if (entry.serverId === serverId) this.cache.delete(key)
    this.httpSession.delete(serverId)
  }
}

/** `isError` 결과의 글 — 모델과 사람이 읽을 이유. 글이 없으면 없다고 말한다. */
function toolErrorText(content: unknown): string {
  const text = Array.isArray(content)
    ? content
      .map((c) => (c && typeof c === 'object' && (c as { type?: unknown }).type === 'text' ? String((c as { text?: unknown }).text ?? '') : ''))
      .filter(Boolean)
      .join('\n')
    : ''
  return text ? text.slice(0, 2_000) : '도구가 실패를 알렸지만 이유를 적지 않았습니다.'
}

/** Streamable HTTP 는 같은 자리에서 JSON 으로도, SSE 로도 답한다. */
function parseBody(text: string): unknown {
  const trimmed = text.trim()
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) return JSON.parse(trimmed)
  for (const line of trimmed.split('\n')) {
    if (line.startsWith('data:')) return JSON.parse(line.slice(5).trim())
  }
  throw new Error('응답을 읽지 못했습니다.')
}

/** JSON-RPC 봉투를 벗긴다. **오류를 결과처럼 돌려주지 않는다.** */
function unwrap(body: unknown, serverName: string): unknown {
  const env = body as { error?: { message?: string; code?: number }; result?: unknown }
  if (env?.error) throw new Error(`MCP ${serverName} — ${env.error.message ?? `오류 ${env.error.code}`}`)
  return env?.result ?? env
}
