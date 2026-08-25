import { Injectable } from '@nestjs/common'
import { loadConfig } from '../../config.js'

/**
 * 로컬 브로커 클라이언트 — 데스크탑 앱이 사용자의 컴퓨터에서 여는 좁은 창구.
 *
 * **서버는 파일을 직접 만지지 않는다.** 파일은 사용자의 기계에 있고, 서버는 컨테이너
 * 안에 있다. 그 사이를 잇는 것이 브로커이며, 브로커는 **승인된 폴더 밖으로 나가지
 * 않는다**(경로 정규화 후 검사). 그래서 여기서 다시 막을 필요가 없다 —
 * 두 겹으로 막으면 어느 겹이 막았는지 알 수 없어 진단이 어려워진다.
 *
 * 브로커가 없으면(웹으로 열었거나 데스크탑이 안 떠 있으면) **읽기 자체가 불가능**하다.
 * 그 사실을 조용히 빈 결과로 바꾸지 않는다 — 「무엇을 못 하는지」가 화면에 떠야 한다.
 */

export interface BrokerFile { path: string; content: string; bytes: number }
export interface BrokerExec { exitCode: number; stdout: string; stderr: string; durationMs: number }

export class BrokerUnavailable extends Error {
  constructor(cause: string) {
    super(`로컬 브로커에 연결할 수 없습니다. 데스크탑 앱이 켜져 있고 폴더가 승인되어 있어야 합니다. (${cause})`)
  }
}

@Injectable()
export class BrokerClient {
  private async call<T>(path: string, body?: unknown): Promise<T> {
    const config = loadConfig()
    let res: Response
    try {
      res = await fetch(`${config.BROKER_URL}${path}`, {
        method: body === undefined ? 'GET' : 'POST',
        headers: {
          authorization: `Bearer ${config.BROKER_API_KEY}`,
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(config.BROKER_TIMEOUT_MS),
      })
    } catch (e) {
      throw new BrokerUnavailable(e instanceof Error ? e.message : '연결 실패')
    }

    const text = await res.text()
    const parsed = text ? JSON.parse(text) : null
    if (!res.ok) {
      // 브로커가 거절한 이유를 그대로 올린다 — 「작업공간 밖의 경로입니다」 같은 말이
      // 화면까지 가야 사용자가 무엇을 승인해야 하는지 안다.
      throw new Error((parsed as { error?: string } | null)?.error ?? `브로커 오류 ${res.status}`)
    }
    return parsed as T
  }

  available(): Promise<boolean> {
    return this.call<{ status: string }>('/health').then((r) => r.status === 'ok').catch(() => false)
  }

  tree(): Promise<{ tree: Array<{ path: string; kind: string }> }> {
    return this.call('/tree')
  }

  read(path: string): Promise<BrokerFile> {
    return this.call('/read', { path })
  }

  write(path: string, content: string): Promise<{ path: string; created: boolean; before: string | null }> {
    return this.call('/write', { path, content })
  }

  /**
   * 브로커가 **실제로 열어 둔 폴더.**
   *
   * 승인 화면이 보여 주는 경로와 이게 다를 수 있다 — 브로커는 시작할 때 폴더
   * 하나를 잡고 그것만 내준다. 확인하지 않으면 사람은 자기 저장소를 승인해 두고
   * 엉뚱한 폴더의 내용을 설명받는다.
   */
  async workdir(): Promise<string | null> {
    try {
      const r = await this.call<{ status: string; workdir?: string }>('/health')
      return r.workdir ?? null
    } catch {
      return null
    }
  }

  /** @param cwd 작업 폴더 기준 상대 경로. 워크트리 안에서 돌릴 때 쓴다. */
  exec(command: string, args: string[], cwd?: string): Promise<BrokerExec> {
    return this.call('/exec', { command, args, ...(cwd ? { cwd } : {}) })
  }

  /** 끝나지 않는 것을 띄운다 — 개발 서버·감시 모드. 기다리지 않는다. */
  spawn(command: string, args: string[], cwd?: string): Promise<{ pid: number }> {
    return this.call('/spawn', { command, args, ...(cwd ? { cwd } : {}) })
  }

  /** 띄워 둔 것의 지금 상태 · 출력 꼬리. */
  procStatus(pid: number): Promise<{ pid: number; running: boolean; exitCode: number | null; uptimeMs: number; output: string }> {
    return this.call('/proc', { pid })
  }

  procStop(pid: number): Promise<{ pid: number; stopping: boolean }> {
    return this.call('/proc', { pid, action: 'stop' })
  }

  search(query: string): Promise<{ matches: string[] }> {
    return this.call('/search', { query })
  }
}
