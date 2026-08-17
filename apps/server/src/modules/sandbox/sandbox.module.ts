import {
  BadRequestException,
  Global,
  Injectable,
  Logger,
  Module,
  ServiceUnavailableException,
} from '@nestjs/common'
import type { CodeArtifact, SandboxPolicy } from '@waggle/contracts'
import { loadConfig } from '../../config.js'

export interface TreeEntry {
  path: string
  kind: 'file' | 'dir'
  bytes?: number
}

export interface SandboxResult {
  exitCode: number | null
  timedOut: boolean
  stdout: string
  stderr: string
  artifacts: CodeArtifact[]
  durationMs: number
}

/**
 * 샌드박스 경계 어댑터 (AD-13).
 *
 * 이 클래스가 하는 일은 **HTTP 호출 하나**다. 격리는 여기서 강제되지 않는다 —
 * `sandbox-net`(internal) 위의 별도 컨테이너가 강제하고, 이 어댑터는 그 경계를
 * 넘는 유일한 통로일 뿐이다. 격리 로직을 서버 프로세스로 끌어오면 "일회용 격리
 * 컨테이너에서만 실행"이 무너지므로, 여기에 실행 로직을 추가하지 않는다.
 */
@Injectable()
export class SandboxClient {
  private readonly logger = new Logger(SandboxClient.name)
  private readonly config = loadConfig()

  /** 화면이 승인 전에 보여주는 정책. 서버가 정하고 사용자는 읽기만 한다. */
  policy(): SandboxPolicy {
    return {
      networkBlocked: true,
      cpuSeconds: this.config.SANDBOX_CPU_SECONDS,
      memoryMb: this.config.SANDBOX_MEMORY_MB,
      wallSeconds: this.config.SANDBOX_WALL_SECONDS,
      workdirIsolated: true,
    }
  }

  /* ── 코딩 세션 작업공간 (FR-26) ─────────────────────── */

  private async session<T>(id: string, action: string, body?: unknown): Promise<T> {
    const url = `${this.config.SANDBOX_URL}/session/${id}${action}`
    let response: Response
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body ?? {}),
        signal: AbortSignal.timeout((this.config.SANDBOX_SESSION_WALL_SECONDS + 15) * 1000),
      })
    } catch (error) {
      this.logger.error(`샌드박스 세션 호출 실패 — ${url}: ${String(error)}`)
      throw new ServiceUnavailableException('샌드박스에 연결할 수 없습니다')
    }
    const payload = (await response.json()) as { error?: string } & T
    if (!response.ok) throw new BadRequestException(payload.error ?? `샌드박스 오류 ${response.status}`)
    return payload
  }

  openSession(id: string, files: Array<{ path: string; content: string }> = []) {
    return this.session<{ root: string; tree: TreeEntry[] }>(id, '/open', { files })
  }

  readFile(id: string, path: string) {
    return this.session<{ path: string; content: string; bytes: number }>(id, '/read', { path })
  }

  writeFile(id: string, path: string, content: string) {
    return this.session<{ path: string; created: boolean; before: string | null }>(id, '/write', {
      path,
      content,
    })
  }

  exec(id: string, command: string, args: string[]) {
    return this.session<{
      exitCode: number | null
      timedOut: boolean
      stdout: string
      stderr: string
      durationMs: number
    }>(id, '/exec', { command, args })
  }

  tree(id: string) {
    return this.session<{ tree: TreeEntry[] }>(id, '/tree', {})
  }

  closeSession(id: string) {
    return this.session<{ closed: boolean }>(id, '/close', {}).catch(() => ({ closed: false }))
  }

  async execute(code: string): Promise<SandboxResult> {
    const url = `${this.config.SANDBOX_URL}/execute`
    // 러너의 벽시계 상한보다 넉넉히 잡는다 — 여기서 먼저 끊으면 러너의 정리 경로가
    // 돌기 전에 연결이 죽어 산출물·오류 메시지를 잃는다.
    const timeout = AbortSignal.timeout((this.config.SANDBOX_WALL_SECONDS + 15) * 1000)

    let response: Response
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code }),
        signal: timeout,
      })
    } catch (error) {
      this.logger.error(`샌드박스 호출 실패 — ${url}: ${String(error)}`)
      throw new ServiceUnavailableException('샌드박스에 연결할 수 없습니다')
    }
    if (!response.ok) {
      throw new ServiceUnavailableException(`샌드박스 오류 ${response.status}`)
    }
    return (await response.json()) as SandboxResult
  }
}

@Global()
@Module({ providers: [SandboxClient], exports: [SandboxClient] })
export class SandboxModule {}
