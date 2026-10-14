import { Injectable, Logger } from '@nestjs/common'
import { loadConfig } from '../../config.js'
import { BrokerHub } from '../broker/broker.hub.js'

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
}

let nextId = 1

/** 우리가 무엇인지 밝힌다 — 서버 쪽 로그에 남는 이름이다. */
const CLIENT_INFO = { name: 'waggle', version: '2.0' }
const PROTOCOL = '2025-06-18'

@Injectable()
export class McpClient {
  private readonly log = new Logger('mcp')

  /** 세션마다 한 번만 붙고 도구 목록은 들고 있는다 — 매 턴 다시 물으면 느려진다. */
  private readonly cache = new Map<string, McpTool[]>()

  /** http 서버가 준 세션 — 규약이 요구하면 이후 요청에 얹는다. */
  private readonly httpSession = new Map<string, string>()

  constructor(private readonly hub: BrokerHub) {}

  /* ── 한 번 부르기 ─────────────────────────────────── */

  private async rpc(server: McpServer, method: string, params: unknown): Promise<unknown> {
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
    const config = loadConfig()
    const session = this.httpSession.get(server.id)
    const res = await fetch(server.url!, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        ...(session ? { 'mcp-session-id': session } : {}),
        ...(server.headers ?? {}),
      },
      body: JSON.stringify({ jsonrpc: '2.0', ...(notification ? {} : { id: nextId++ }), method, params }),
      signal: AbortSignal.timeout(config.MCP_TIMEOUT_MS),
    })
    onHeaders?.(res.headers)
    if (!res.ok) throw new Error(`MCP ${server.name} — HTTP ${res.status}`)
    if (notification || res.status === 202) return null

    const text = await res.text()
    return unwrap(parseBody(text), server.name)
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
    const key = `${sessionId}:${servers.map((s) => s.id).join(',')}`
    const hit = this.cache.get(key)
    if (hit) return hit

    const out: McpTool[] = []
    for (const server of servers) {
      try {
        out.push(...(await this.tools(server)))
      } catch (e) {
        this.log.warn(`${server.name} 에 붙지 못했습니다: ${e instanceof Error ? e.message : String(e)}`)
      }
    }
    this.cache.set(key, out)
    return out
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
      }
    })
  }

  async call(servers: McpServer[], tool: McpTool, args: Record<string, unknown>): Promise<unknown> {
    const server = servers.find((s) => s.id === tool.serverId)
    if (!server) throw new Error(`${tool.server} 서버가 이 세션에 없습니다.`)
    return this.rpc(server, 'tools/call', { name: tool.originalName, arguments: args })
  }

  /** 세션이 닫히거나 등록이 바뀌면 다음 턴에 다시 묻는다. */
  forget(sessionId: string): void {
    for (const key of this.cache.keys()) if (key.startsWith(`${sessionId}:`)) this.cache.delete(key)
  }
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
