import type { BrokerHub } from './broker.hub.js'
import { chunkReads, collectReads } from './read-batch.js'

/**
 * 한 사람의 컴퓨터로 향하는 손잡이.
 *
 * 예전 `BrokerClient` 와 **메서드 이름이 같다** — 바뀐 것은 «어디로 가는가» 뿐이고,
 * 부르는 쪽의 문장은 그대로다. 다만 이제 손잡이는 **사용자마다 하나**이고,
 * 싱글턴 서비스가 들고 있을 수 없다. 그래서 `hub.for(userId)` 로 그때그때 얻는다 —
 * 두 사람의 턴이 동시에 돌아도 서로의 파일을 만질 길이 없다.
 */

export interface BrokerFile { path: string; content: string; bytes: number }
/** `readMany` 의 한 줄. 못 읽은 것은 **줄이 사라지지 않고** `error` 를 달고 온다. */
export interface BrokerFileMaybe { path: string; content: string | null; bytes: number; error?: string }
export interface IndexSummary {
  workdir: string
  state: 'ready' | 'degraded' | 'none'
  builtAt?: string
  fileCount?: number
  symbolCount?: number
  refCount?: number
  truncated?: boolean
  error?: string
}

export interface BrokerExec {
  exitCode: number
  stdout: string
  stderr: string
  durationMs: number
  /** 상한에 걸려 끊긴 것인가. 명령이 실패한 것과 **시간이 없어 못 끝낸 것**은 다른 이야기다. */
  timedOut?: boolean
}


export class BrokerSession {
  constructor(
    private readonly hub: BrokerHub,
    private readonly userId: string,
  ) {}

  /** 왕복이 아니다 — 연결이 붙어 있는지만 본다. */
  available(): boolean {
    return this.hub.online(this.userId)
  }

  /**
   * 앱이 **실제로 열어 둔 폴더.**
   *
   * 승인 화면이 보여 주는 경로와 이게 다를 수 있다 — 앱은 연결할 때 폴더 하나를
   * 알리고 그것만 내준다. 확인하지 않으면 사람은 자기 저장소를 승인해 두고
   * 엉뚱한 폴더의 내용을 설명받는다.
   */
  workdir(): string | null {
    return this.hub.workdirOf(this.userId)
  }

  /** `bytes` 는 파일에만 있다 — 읽기 전에 큰 것을 걸러 낼 수 있게 딸려 온다. */
  tree(): Promise<{ tree: Array<{ path: string; kind: string; bytes?: number }> }> {
    return this.hub.call(this.userId, 'tree', {})
  }

  read(path: string): Promise<BrokerFile> {
    return this.hub.call(this.userId, 'read', { path })
  }

  /**
   * 그림 한 장 — 바이트를 base64 로 받는다.
   *
   * `read` 로는 안 된다. utf8 로 읽어서 png 가 깨진 글자로 오거나 실패한다.
   * 승인 경계 검사는 앱 쪽 `safePath` 가 `read` 와 똑같이 한다.
   */
  readImage(path: string): Promise<{ path: string; mimeType: string; base64: string; bytes: number }> {
    return this.hub.call(this.userId, 'readImage', { path })
  }

  /** 여러 파일을 한 왕복에. 개수 상한은 `readAll` 이 지킨다 — 직접 부르지 말 것. */
  private readMany(paths: string[]): Promise<{ files: BrokerFileMaybe[] }> {
    return this.hub.call(this.userId, 'readMany', { paths })
  }

  /**
   * 여러 파일을 읽어 **읽힌 것만** 돌려준다. 못 읽은 경로는 결과에 없다 —
   * 부르는 쪽이 `paths` 와 견주면 무엇이 빠졌는지 알 수 있다.
   *
   * 예전에는 호출부마다 `for … await broker.read()` 였다. 색인은 그렇게 4천 번을
   * 돌았고, **그동안 그 사람의 브로커 줄은 통째로 색인 차지였다** — 같은 시간에
   * 걸린 다른 세션의 도구 호출은 한 개도 못 나갔다.
   *
   * 묶음은 **차례로** 보낸다. 전부 한꺼번에 밀어 넣으면 이번에는 이 호출이 큐를
   * 독차지한다 — 왕복 수를 줄이려던 것이 줄 서기를 다시 만드는 셈이다.
   *
   * @param sizes 알고 있으면 준다(`tree()` 가 준다). 그러면 묶음이 용량에 맞게 커진다.
   */
  async readAll(paths: string[], sizes?: Map<string, number>): Promise<Map<string, string>> {
    const out = new Map<string, string>()
    for (const batch of chunkReads(paths, sizes)) {
      collectReads((await this.readMany(batch)).files, out)
    }
    return out
  }

  write(path: string, content: string): Promise<{ path: string; created: boolean; before: string | null }> {
    return this.hub.call(this.userId, 'write', { path, content })
  }

  /** @param cwd 작업 폴더 기준 상대 경로. 워크트리 안에서 돌릴 때 쓴다. */
  exec(command: string, args: string[], cwd?: string): Promise<BrokerExec> {
    return this.hub.call(this.userId, 'exec', { command, args, ...(cwd ? { cwd } : {}) })
  }

  /** 끝나지 않는 것을 띄운다 — 개발 서버·감시 모드. 기다리지 않는다. */
  spawn(command: string, args: string[], cwd?: string): Promise<{ pid: number }> {
    return this.hub.call(this.userId, 'spawn', { command, args, ...(cwd ? { cwd } : {}) })
  }

  /** 띄워 둔 것의 지금 상태 · 출력 꼬리. */
  procStatus(pid: number): Promise<{ pid: number; running: boolean; exitCode: number | null; uptimeMs: number; output: string }> {
    return this.hub.call(this.userId, 'proc', { pid })
  }

  procStop(pid: number): Promise<{ pid: number; stopping: boolean }> {
    return this.hub.call(this.userId, 'proc', { pid, action: 'stop' })
  }

  /* ── 코드 색인 ────────────────────────────────────────
   *
   * 지도는 **앱이 만들어 앱이 들고 있다.** 서버는 물어보기만 한다 —
   * 파일 본문을 서버에 두지 않기로 했으면 그 파일의 지도도 마찬가지다(A-14).
   * 덤으로 지도가 **작업 폴더 단위**가 되어, 같은 저장소로 세션을 몇 개 열어도 한 벌이다.
   */

  /** 지도를 새로 만든다. 큰 저장소는 시간이 걸리므로 부르는 쪽이 기다릴 각오를 해야 한다. */
  indexBuild(): Promise<IndexSummary> {
    return this.hub.call(this.userId, 'indexBuild', {})
  }

  indexStatus(): Promise<IndexSummary | { workdir: string; state: 'none' }> {
    return this.hub.call(this.userId, 'indexStatus', {})
  }

  /** 저장소의 뼈대 — 중심부터 몇 개. `mentioned` 쪽으로 순위가 기운다. */
  repoMap(mentioned: string[] = [], limit = 30): Promise<{
    state: string
    files: Array<{ path: string; score: number; symbols: Array<{ name: string; kind: string; line: number }> }>
  }> {
    return this.hub.call(this.userId, 'repoMap', { mentioned, limit })
  }

  symbols(name?: string): Promise<{ symbols: Array<{ name: string; kind: string; path: string; line: number }> }> {
    return this.hub.call(this.userId, 'symbols', { ...(name ? { name } : {}) })
  }

  /** 「이걸 고치면 어디가 흔들리나」 — 참조와 테스트를 함께. */
  impact(name: string): Promise<{
    symbol: string
    definitions: Array<{ path: string; line: number; kind: string }>
    usedBy: string[]
    tests: string[]
  }> {
    return this.hub.call(this.userId, 'impact', { name })
  }

  search(query: string): Promise<{ matches: string[] }> {
    return this.hub.call(this.userId, 'search', { query })
  }
}
