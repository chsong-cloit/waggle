/**
 * 로컬 브로커 클라이언트 (AD-21).
 *
 * 데스크톱 브로커가 루프백에서 돌고 있을 때, 코딩 에이전트 세션이
 * 샌드박스 대신 로컬 프로젝트 디렉토리에서 직접 파일을 읽고 쓴다.
 *
 * Claude Desktop · Hermes Agent 의 workdir 방식과 같다 —
 * 격리된 tmpfs가 아니라 실제 프로젝트에서 코딩한다.
 *
 * 인터페이스는 SandboxClient와 동일하다 — coding-agent.service.ts에서
 * brokerUrl이 있으면 브로커를, 없으면 샌드박스를 쓰는 분기만 추가하면 된다.
 */
import { Injectable, BadRequestException } from '@nestjs/common'

export interface TreeEntry {
  path: string
  kind: 'file' | 'dir'
  bytes?: number
}

export interface BrokerFileResult {
  path: string
  content: string
  bytes: number
}

export interface BrokerWriteResult {
  path: string
  created: boolean
  before: string | null
}

export interface BrokerExecResult {
  exitCode: number
  stdout: string
  stderr: string
  durationMs: number
}

@Injectable()
export class LocalBrokerClient {
  /** 세션에 연결된 로컬 브로커 URL과 API 키. */
  private sessions = new Map<string, { url: string; apiKey: string }>()

  /** 세션에 브로커 연결 정보를 등록한다. */
  register(sessionId: string, url: string, apiKey: string): void {
    this.sessions.set(sessionId, { url, apiKey })
  }

  /** 세션 브로커 연결을 해제한다. */
  unregister(sessionId: string): void {
    this.sessions.delete(sessionId)
  }

  /** 세션이 브로커에 연결되어 있는가. */
  isRegistered(sessionId: string): boolean {
    return this.sessions.has(sessionId)
  }

  private conn(sessionId: string): { url: string; apiKey: string } {
    const conn = this.sessions.get(sessionId)
    if (!conn) throw new BadRequestException('로컬 브로커에 연결되지 않은 세션입니다')
    return conn
  }

  private async request<T>(
    sessionId: string,
    path: string,
    method: string = 'POST',
    body?: unknown,
  ): Promise<T> {
    const { url, apiKey } = this.conn(sessionId)
    const res = await fetch(`${url}${path}`, {
      method,
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${apiKey}`,
        ...(body !== undefined ? {} : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(30_000),
    })
    if (!res.ok) {
      throw new BadRequestException(`로컬 브로커 오류 (${res.status})`)
    }
    return (await res.json()) as T
  }

  async tree(sessionId: string): Promise<{ tree: TreeEntry[] }> {
    return this.request<{ tree: TreeEntry[] }>(sessionId, '/tree', 'GET')
  }

  async readFile(sessionId: string, path: string): Promise<BrokerFileResult> {
    return this.request<BrokerFileResult>(sessionId, '/read', 'POST', { path })
  }

  async writeFile(sessionId: string, path: string, content: string): Promise<BrokerWriteResult> {
    return this.request<BrokerWriteResult>(sessionId, '/write', 'POST', { path, content })
  }

  async exec(
    sessionId: string,
    command: string,
    args: string[],
  ): Promise<BrokerExecResult> {
    return this.request<BrokerExecResult>(sessionId, '/exec', 'POST', { command, args })
  }

  async search(sessionId: string, query: string): Promise<{ matches: string[] }> {
    return this.request<{ matches: string[] }>(sessionId, '/search', 'POST', { query })
  }
}
