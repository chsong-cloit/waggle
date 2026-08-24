import { Injectable } from '@nestjs/common'
import { loadConfig } from '../../config.js'

/**
 * 외부 MCP 서버 클라이언트.
 *
 * **바깥 도구를 붙이는 길.** 코딩 세션이 우리가 만든 도구만 쓸 수 있으면, 팀이
 * 이미 가진 도구(사내 위키·티켓·배포 시스템)를 AI 가 영영 못 본다.
 * MCP 는 그 도구들을 표준 방식으로 얹는 규약이다.
 *
 * ## 왜 네임스페이스를 붙이는가
 *
 * 서버 두 곳이 똑같이 `search` 라는 도구를 주면 모델은 어느 쪽을 부르는지 말할 수 없다.
 * `mcp_{서버}_{도구}` 로 감싸 **부르는 이름 자체를 갈라 놓는다.**
 *
 * ## 승인 정책
 *
 * MCP 도구는 기본적으로 **읽기로 본다** — 대부분 조회다. 다만 서버가 스스로
 * `destructive`·`sideEffect` 를 밝힌 도구는 승인 경로를 태운다. 밝히지 않았는데
 * 부작용이 있는 도구는 우리가 알 길이 없다 — 그래서 MCP 서버 등록 자체가 신뢰 행위다.
 */

export interface McpServer {
  /** 사람이 읽는 이름. 네임스페이스에 쓰이므로 짧고 고유해야 한다. */
  name: string
  url: string
  headers?: Record<string, string>
}

export interface McpTool {
  /** `mcp_{서버}_{도구}` — 모델에게 보이는 이름. */
  name: string
  /** MCP 서버가 아는 원래 이름. */
  originalName: string
  server: string
  description: string
  parameters: Record<string, unknown>
  /** 서버가 부작용을 밝혔는가 — 밝혔으면 승인을 태운다. */
  gated: boolean
}

let nextId = 1

@Injectable()
export class McpClient {
  /** 세션마다 한 번만 붙고 도구 목록은 들고 있는다 — 매 턴 다시 물으면 느려진다. */
  private readonly cache = new Map<string, McpTool[]>()

  private async rpc(server: McpServer, method: string, params: unknown): Promise<unknown> {
    const config = loadConfig()
    const res = await fetch(server.url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        ...(server.headers ?? {}),
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: nextId++, method, params }),
      signal: AbortSignal.timeout(config.MCP_TIMEOUT_MS),
    })
    if (!res.ok) throw new Error(`MCP ${server.name}: HTTP ${res.status}`)

    const text = await res.text()
    // Streamable HTTP 는 SSE 로 올 수 있다 — `data:` 줄에서 JSON 을 꺼낸다
    const body = text.startsWith('event:') || text.startsWith('data:')
      ? text.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).join('')
      : text
    const parsed = JSON.parse(body) as { result?: unknown; error?: { message?: string } }
    if (parsed.error) throw new Error(`MCP ${server.name}: ${parsed.error.message ?? '알 수 없는 오류'}`)
    return parsed.result
  }

  /**
   * 서버가 주는 도구를 모아 **모델이 부를 수 있는 모양**으로 바꾼다.
   *
   * 한 서버가 죽어 있어도 나머지는 쓴다 — 도구 하나 때문에 세션이 안 열리면 곤란하다.
   */
  async load(sessionId: string, servers: McpServer[]): Promise<McpTool[]> {
    if (this.cache.has(sessionId)) return this.cache.get(sessionId)!

    const all: McpTool[] = []
    for (const server of servers) {
      try {
        const result = (await this.rpc(server, 'tools/list', {})) as {
          tools?: Array<{ name: string; description?: string; inputSchema?: Record<string, unknown>; annotations?: Record<string, unknown> }>
        }
        for (const t of result?.tools ?? []) {
          const a = t.annotations ?? {}
          all.push({
            name: `mcp_${server.name}_${t.name}`.replace(/[^\w]/g, '_'),
            originalName: t.name,
            server: server.name,
            description: `[${server.name}] ${t.description ?? t.name}`,
            parameters: t.inputSchema ?? { type: 'object', properties: {} },
            gated: a.destructiveHint === true || a.readOnlyHint === false,
          })
        }
      } catch {
        // 붙지 않는 서버는 건너뛴다. 어느 서버가 빠졌는지는 도구 목록으로 드러난다.
      }
    }
    this.cache.set(sessionId, all)
    return all
  }

  async call(servers: McpServer[], tool: McpTool, args: Record<string, unknown>): Promise<unknown> {
    const server = servers.find((s) => s.name === tool.server)
    if (!server) throw new Error(`MCP 서버 «${tool.server}» 를 찾을 수 없습니다.`)
    return this.rpc(server, 'tools/call', { name: tool.originalName, arguments: args })
  }

  forget(sessionId: string): void {
    this.cache.delete(sessionId)
  }
}
