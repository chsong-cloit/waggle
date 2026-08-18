/**
 * 외부 MCP 서버 클라이언트 (FR-26 확장).
 *
 * 코딩 에이전트 세션이 외부 MCP 서버(예: filesystem, github MCP)에 연결하여
 * 해당 서버의 도구를 도구 목록에 동적으로 주입한다.
 *
 * MCP 프로토콜은 JSON-RPC 2.0 기반이며, HTTP Streamable HTTP 전송을 사용한다:
 *  - `tools/list` 요청으로 도구 목록을 조회한다.
 *  - `tools/call` 요청으로 도구를 실행한다.
 *
 * 단순화 정책:
 *  - 연결은 세션 start 시점에만, 도구 목록은 캐시한다.
 *  - HTTP 기반 MCP (fetch로 list_tools/call_tool).
 *  - MCP 도구는 읽기 도구로 간주 (승인 불필요). 단 sideEffect가 명시된 경우만 게이트.
 */
import { Injectable } from '@nestjs/common'
import type { ToolSchema } from '../llm-gateway/llm-gateway.module.js'

/** MCP 서버 연결 정보. */
export interface McpServerConfig {
  url: string
  name: string
  apiKey?: string
}

/** MCP 서버가 반환하는 도구 정의 (JSON-RPC `tools/list` 결과 항목). */
export interface McpToolDefinition {
  name: string
  description?: string
  inputSchema?: Record<string, unknown>
}

/** MCP 도구 호출 결과 (JSON-RPC `tools/call` 결과). */
export interface McpToolCallResult {
  content: Array<{ type: string; text?: string; [k: string]: unknown }>
  isError?: boolean
}

/** 캐시된 MCP 서버 도구 — 네임스페이스가 적용된 도구명과 원본 도구명을 함께 보관. */
export interface CachedMcpTool {
  /** 네임스페이스 도구명: `mcp_{서버명}_{도구명}` */
  namespacedName: string
  /** 원본 도구명 (MCP 서버에 call_tool 요청 시 사용) */
  originalName: string
  /** 서버 식별용 이름 */
  serverName: string
  /** LLM 도구 스키마 */
  schema: ToolSchema
}

/** JSON-RPC 2.0 요청/응답 타입. */
interface JsonRpcRequest {
  jsonrpc: '2.0'
  id: number
  method: string
  params?: Record<string, unknown>
}

interface JsonRpcResponse<T> {
  jsonrpc: '2.0'
  id: number
  result?: T
  error?: { code: number; message: string; data?: unknown }
}

@Injectable()
export class McpClient {
  /** 세션별 MCP 서버 도구 캐시: sessionId → CachedMcpTool[] */
  private cache = new Map<string, CachedMcpTool[]>()

  /** 세션에 연결된 MCP 서버 설정: sessionId → McpServerConfig[] */
  private servers = new Map<string, McpServerConfig[]>()

  /**
   * 세션 시작 시 MCP 서버 목록을 저장하고 각 서버의 도구 목록을 캐시한다.
   * 연결 실패한 서버는 건너뛴다 — 세션 자체는 계속 진행된다.
   */
  async connectServers(
    sessionId: string,
    mcpServers: McpServerConfig[],
  ): Promise<CachedMcpTool[]> {
    this.servers.set(sessionId, mcpServers)
    const tools: CachedMcpTool[] = []

    for (const server of mcpServers) {
      try {
        const serverTools = await this.listTools(server)
        for (const tool of serverTools) {
          const namespacedName = this.namespacedName(server.name, tool.name)
          tools.push({
            namespacedName,
            originalName: tool.name,
            serverName: server.name,
            schema: {
              type: 'function',
              function: {
                name: namespacedName,
                description:
                  tool.description ?? `[MCP ${server.name}] ${tool.name}`,
                parameters: tool.inputSchema ?? {
                  type: 'object',
                  properties: {},
                  required: [],
                },
              },
            },
          })
        }
      } catch (error) {
        // 개별 MCP 서버 연결 실패는 세션을 중단하지 않는다 — 저하 모드.
      }
    }

    this.cache.set(sessionId, tools)
    return tools
  }

  /** 세션의 캐시된 MCP 도구 목록을 반환한다. */
  getCachedTools(sessionId: string): CachedMcpTool[] {
    return this.cache.get(sessionId) ?? []
  }

  /** 세션에 MCP 서버가 등록되어 있는가. */
  hasServers(sessionId: string): boolean {
    return this.cache.has(sessionId) && (this.cache.get(sessionId)!.length > 0)
  }

  /**
   * MCP 도구를 호출한다.
   * @param sessionId 세션 ID
   * @param namespacedName 네임스페이스 도구명 (`mcp_{서버명}_{도구명}`)
   * @param args 도구 인자
   */
  async callTool(
    sessionId: string,
    namespacedName: string,
    args: Record<string, unknown>,
  ): Promise<McpToolCallResult> {
    const cached = this.cache
      .get(sessionId)
      ?.find((t) => t.namespacedName === namespacedName)
    if (!cached) {
      throw new Error(`알 수 없는 MCP 도구입니다: ${namespacedName}`)
    }

    const server = this.servers
      .get(sessionId)
      ?.find((s) => s.name === cached.serverName)
    if (!server) {
      throw new Error(`MCP 서버를 찾을 수 없습니다: ${cached.serverName}`)
    }

    return this.callToolInternal(server, cached.originalName, args)
  }

  /** 세션 종료 시 캐시와 서버 목록을 정리한다. */
  disconnect(sessionId: string): void {
    this.cache.delete(sessionId)
    this.servers.delete(sessionId)
  }

  /* ── 내부 구현 ────────────────────────────────────────── */

  /** 네임스페이스 도구명 생성: `mcp_{서버명}_{도구명}` */
  private namespacedName(serverName: string, toolName: string): string {
    // 서버명의 특수문자를 정규화 — 도구명은 알파뉴머릭 + 언더스코어만 허용.
    const safeName = serverName.replace(/[^a-zA-Z0-9_]/g, '_')
    return `mcp_${safeName}_${toolName}`
  }

  /** MCP 서버에 `tools/list` 요청을 보내 도구 목록을 조회한다. */
  private async listTools(
    server: McpServerConfig,
  ): Promise<McpToolDefinition[]> {
    const response = await this.rpcCall<{ tools?: McpToolDefinition[] }>(
      server,
      'tools/list',
    )
    return response.tools ?? []
  }

  /** MCP 서버에 `tools/call` 요청을 보내 도구를 실행한다. */
  private async callToolInternal(
    server: McpServerConfig,
    toolName: string,
    args: Record<string, unknown>,
  ): Promise<McpToolCallResult> {
    return this.rpcCall<McpToolCallResult>(server, 'tools/call', {
      name: toolName,
      arguments: args,
    })
  }

  /**
   * MCP 서버에 JSON-RPC 2.0 요청을 보낸다.
   * HTTP Streamable HTTP 전송 — 단일 POST 요청으로 JSON-RPC 응답을 받는다.
   */
  private async rpcCall<T>(
    server: McpServerConfig,
    method: string,
    params?: Record<string, unknown>,
  ): Promise<T> {
    const id = Math.floor(Math.random() * 1_000_000)
    const requestBody: JsonRpcRequest = {
      jsonrpc: '2.0',
      id,
      method,
      ...(params ? { params } : {}),
    }

    const headers: Record<string, string> = {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
    }
    if (server.apiKey) {
      headers.authorization = `Bearer ${server.apiKey}`
    }

    const res = await fetch(server.url, {
      method: 'POST',
      headers,
      body: JSON.stringify(requestBody),
      signal: AbortSignal.timeout(30_000),
    })

    if (!res.ok) {
      const text = await res.text().catch(() => '')
      throw new Error(
        `MCP 서버 '${server.name}' 응답 오류 (${res.status}): ${text.slice(0, 200)}`,
      )
    }

    // Streamable HTTP는 JSON 또는 SSE(text/event-stream)로 응답할 수 있다.
    const contentType = res.headers.get('content-type') ?? ''
    let jsonStr: string

    if (contentType.includes('text/event-stream')) {
      // SSE 응답 — data: 라인에서 JSON을 추출한다.
      const text = await res.text()
      const dataLine = text
        .split('\n')
        .find((l) => l.startsWith('data:'))
      if (!dataLine) {
        throw new Error(
          `MCP 서버 '${server.name}' SSE 응답에서 data를 찾을 수 없습니다`,
        )
      }
      jsonStr = dataLine.slice('data:'.length).trim()
    } else {
      jsonStr = await res.text()
    }

    const parsed = JSON.parse(jsonStr) as JsonRpcResponse<T>
    if (parsed.error) {
      throw new Error(
        `MCP 서버 '${server.name}' JSON-RPC 오류 (${parsed.error.code}): ${parsed.error.message}`,
      )
    }
    if (parsed.result === undefined) {
      throw new Error(
        `MCP 서버 '${server.name}' 응답에 result가 없습니다`,
      )
    }
    return parsed.result
  }
}
