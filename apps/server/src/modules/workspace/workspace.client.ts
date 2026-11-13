import { Injectable } from '@nestjs/common'
import type { Readable } from 'node:stream'
import { loadConfig } from '../../config.js'

/** 작업 공간이 말한 바뀐 파일 하나. `D` 는 지워진 것이라 내용이 없다. */
export interface WorkspaceChange {
  path: string
  status: 'A' | 'M' | 'D'
  executable?: boolean
  contentBase64?: string
}

export interface WorkspaceChanges {
  files: WorkspaceChange[]
  /** 올리지 않는 것(심볼릭 링크 등)과 그 사유 */
  skipped: Array<{ path: string; reason: string }>
  count: number
  /** 너무 많거나 너무 커서 하나도 내주지 않았다 — 사유가 그대로 맡김 줄에 뜬다 */
  refused?: string
}

/** 작업 공간에 닿지 못했거나 작업 공간이 거절했다 — `message` 가 화면에 그대로 뜬다. */
export class WorkspaceError extends Error {
  readonly status: number | null
  constructor(message: string, status: number | null = null) {
    super(message)
    this.status = status
  }
}

/**
 * 서버 작업 공간 컨테이너에 말을 거는 **유일한 자리**(T-20).
 *
 * 작업 공간은 저장소 호스트도 토큰도 모른다 — 여기서 넘기는 것은 받은 소스(보관 파일)와 명령뿐이고,
 * 돌려받는 것은 명령의 결과와 바뀐 파일이다. 열쇠(`WORKSPACE_KEY`)가 없으면 이 기능은 꺼져 있다.
 */
@Injectable()
export class WorkspaceClient {
  /** 배포가 이 기능을 켰는가 — 열쇠가 있어야 켜진다(A-18). */
  enabled(): boolean {
    return !!loadConfig().WORKSPACE_KEY
  }

  /** 받은 소스(tar.gz)를 흘려 넘겨 작업 공간을 세운다. */
  async create(id: string, source: Readable, branch: string): Promise<{ files: number }> {
    const res = await this.fetch(`/ws/${id}/source?branch=${encodeURIComponent(branch)}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/gzip' },
      body: source as never,
      // 흘려 보내는 본문에는 이것이 있어야 한다(Node 의 fetch)
      duplex: 'half',
      signal: AbortSignal.timeout(loadConfig().WORKSPACE_SOURCE_TIMEOUT_MS),
    } as RequestInit)
    return (await this.read(res)) as { files: number }
  }

  /** 앱의 브로커와 같은 명령 하나. 실패한 명령은 `{ ok: false, error }` 로 돌아온다(던지지 않는다). */
  async op(id: string, op: string, args: unknown, budgetMs: number): Promise<{ ok: true; data: unknown } | { ok: false; error: string }> {
    const res = await this.fetch(`/ws/${id}/op`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ op, args, budgetMs }),
      signal: AbortSignal.timeout(budgetMs + 15_000),
    })
    return (await this.read(res)) as { ok: true; data: unknown } | { ok: false; error: string }
  }

  /** 마지막으로 올린 뒤에 바뀐 파일 — 내용까지. */
  async changes(id: string): Promise<WorkspaceChanges> {
    const res = await this.fetch(`/ws/${id}/changes`, { method: 'POST', signal: AbortSignal.timeout(360_000) })
    return (await this.read(res)) as WorkspaceChanges
  }

  /** 방금 물어 간 것을 «올렸다» 로 적는다 — 다음 `changes` 는 그 뒤의 것만 말한다. */
  async commit(id: string, message: string): Promise<void> {
    const res = await this.fetch(`/ws/${id}/commit`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ message }),
      signal: AbortSignal.timeout(120_000),
    })
    await this.read(res)
  }

  async exists(id: string): Promise<boolean> {
    const res = await this.fetch(`/ws/${id}`, { method: 'GET', signal: AbortSignal.timeout(15_000) })
    return ((await this.read(res)) as { exists?: boolean }).exists === true
  }

  /** 지금 작업 공간 컨테이너에 있는 작업 공간의 id 전부 — 주인(맡김) 없는 것을 찾아 지울 때 쓴다. */
  async list(): Promise<string[]> {
    const res = await this.fetch('/ws', { method: 'GET', signal: AbortSignal.timeout(15_000) })
    const ids = ((await this.read(res)) as { ids?: unknown }).ids
    return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : []
  }

  /** 프로세스를 내리고 폴더를 지운다. 이미 없으면 그대로 성공이다. */
  async remove(id: string): Promise<void> {
    const res = await this.fetch(`/ws/${id}`, { method: 'DELETE', signal: AbortSignal.timeout(60_000) })
    await this.read(res)
  }

  private async fetch(path: string, init: RequestInit): Promise<Response> {
    const config = loadConfig()
    if (!config.WORKSPACE_KEY) throw new WorkspaceError('이 서버에는 서버 작업 공간이 켜져 있지 않습니다.')
    try {
      return await fetch(`${config.WORKSPACE_URL.replace(/\/+$/, '')}${path}`, {
        ...init,
        headers: { ...(init.headers as Record<string, string> | undefined), 'x-waggle-workspace-key': config.WORKSPACE_KEY },
      })
    } catch (e) {
      const timedOut = e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError')
      throw new WorkspaceError(timedOut ? '서버 작업 공간이 제때 답하지 않았습니다.' : '서버 작업 공간에 닿지 못했습니다. 작업 공간 컨테이너가 떠 있는지 확인하세요.')
    }
  }

  private async read(res: Response): Promise<unknown> {
    const body = (await res.json().catch(() => null)) as Record<string, unknown> | null
    if (!res.ok) {
      const said = typeof body?.error === 'string' ? body.error : `서버 작업 공간이 거절했습니다(${res.status}).`
      throw new WorkspaceError(said, res.status)
    }
    return body ?? {}
  }
}
