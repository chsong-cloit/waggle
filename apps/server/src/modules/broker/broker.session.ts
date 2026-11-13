import type { BrokerOp } from '@waggle/contracts'
import type { BrokerHub } from './broker.hub.js'
import { workspaceIdOf } from '../workspace/paths.js'
import { chunkReads, collectReads } from './read-batch.js'

/**
 * 한 사람의 컴퓨터로 향하는 손잡이.
 *
 * 예전 `BrokerClient` 와 **메서드 이름이 같다** — 바뀐 것은 «어디로 가는가» 뿐이고,
 * 부르는 쪽의 문장은 그대로다. 다만 이제 손잡이는 **사용자마다 하나**이고,
 * 싱글턴 서비스가 들고 있을 수 없다. 그래서 `hub.for(userId)` 로 그때그때 얻는다 —
 * 두 사람의 턴이 동시에 돌아도 서로의 파일을 만질 길이 없다.
 *
 * 손잡이는 **폴더에도 묶인다**(`hub.for(userId, 승인폴더)`). 한 사람이 에픽마다
 * 세션을 열면 승인 폴더도 그만큼이다 — 묶지 않으면 모든 호출이 «앱이 가장 최근에
 * 연 폴더» 로 가고, 사람이 옆 세션을 열어 본 것만으로 이 세션이 남의 저장소를
 * 읽기 시작한다. 실제로 그렇게 「승인 폴더가 바뀌었습니다」만 반복됐다.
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
  /**
   * @param root 이 손잡이가 **묶인 폴더.** 세션에서 얻은 손잡이는 그 세션이 승인한
   *   폴더로 묶인다 — 그래야 에픽이 다른 세션 두 개가 같은 시간에, 각자의 저장소에서
   *   돈다. `null` 이면 앱이 가장 최근에 연 폴더로 간다(폴더를 모르는 호출부).
   */
  constructor(
    private readonly hub: BrokerHub,
    private readonly userId: string,
    private readonly root: string | null = null,
  ) {}

  /** 왕복이 아니다 — 연결이 붙어 있는지만 본다. */
  available(): boolean {
    // 서버 작업 공간에 묶인 손잡이는 앱을 보지 않는다(T-20) — 그 세션은 앱이 꺼져 있어도 돈다.
    if (workspaceIdOf(this.root)) return this.hub.workspaceReady()
    return this.hub.online(this.userId)
  }

  /**
   * 앱이 **이 손잡이의 폴더**를 열고 있는가.
   *
   * `available()` 과 다른 질문이다. 앱은 켜져 있는데 이 세션의 폴더만 안 열려 있을
   * 수 있고(다른 에픽의 세션만 열어 둔 경우), 그때 「앱을 켜세요」라고 말하면
   * 사람은 켜져 있는 앱을 껐다 켜게 된다.
   */
  serving(): boolean {
    if (workspaceIdOf(this.root)) return this.hub.workspaceReady()
    return this.root ? this.hub.serves(this.userId, this.root) : this.available()
  }

  /**
   * 이 손잡이가 쓰는 폴더.
   *
   * 묶인 폴더가 있으면 그것이고, 없으면 앱이 가장 최근에 연 폴더다.
   * 승인 화면이 보여 주는 경로와 이게 다를 수 있다 — 확인하지 않으면 사람은
   * 자기 저장소를 승인해 두고 엉뚱한 폴더의 내용을 설명받는다.
   */
  workdir(): string | null {
    return this.root ?? this.hub.workdirOf(this.userId)
  }

  /** 앱이 지금 열어 둔 폴더 전부 — 「왜 이 폴더가 아닌가」를 말할 때 쓴다. */
  openWorkdirs(): string[] {
    return this.hub.workdirsOf(this.userId)
  }

  /** 모든 명령은 **이 손잡이의 폴더로** 나간다. 여기 한 곳만 지나면 된다. */
  private send<T>(op: BrokerOp, args: unknown): Promise<T> {
    return this.hub.call<T>(this.userId, op, args, this.root ?? undefined)
  }

  /** `bytes` 는 파일에만 있다 — 읽기 전에 큰 것을 걸러 낼 수 있게 딸려 온다. */
  tree(): Promise<{ tree: Array<{ path: string; kind: string; bytes?: number }> }> {
    return this.send('tree', {})
  }

  read(path: string): Promise<BrokerFile> {
    return this.send('read', { path })
  }

  /**
   * 그림 한 장 — 바이트를 base64 로 받는다.
   *
   * `read` 로는 안 된다. utf8 로 읽어서 png 가 깨진 글자로 오거나 실패한다.
   * 승인 경계 검사는 앱 쪽 `safePath` 가 `read` 와 똑같이 한다.
   */
  readImage(path: string): Promise<{ path: string; mimeType: string; base64: string; bytes: number }> {
    return this.send('readImage', { path })
  }

  /** 여러 파일을 한 왕복에. 개수 상한은 `readAll` 이 지킨다 — 직접 부르지 말 것. */
  private readMany(paths: string[]): Promise<{ files: BrokerFileMaybe[] }> {
    return this.send('readMany', { paths })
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
    return this.send('write', { path, content })
  }

  /** @param cwd 작업 폴더 기준 상대 경로. 워크트리 안에서 돌릴 때 쓴다. */
  exec(command: string, args: string[], cwd?: string): Promise<BrokerExec> {
    return this.send('exec', { command, args, ...(cwd ? { cwd } : {}) })
  }

  /** 끝나지 않는 것을 띄운다 — 개발 서버·감시 모드. 기다리지 않는다. */
  spawn(command: string, args: string[], cwd?: string): Promise<{ pid: number }> {
    return this.send('spawn', { command, args, ...(cwd ? { cwd } : {}) })
  }

  /** 띄워 둔 것의 지금 상태 · 출력 꼬리. */
  procStatus(pid: number): Promise<{ pid: number; running: boolean; exitCode: number | null; uptimeMs: number; output: string }> {
    return this.send('proc', { pid })
  }

  procStop(pid: number): Promise<{ pid: number; stopping: boolean }> {
    return this.send('proc', { pid, action: 'stop' })
  }

  /* ── 코드 색인 ────────────────────────────────────────
   *
   * 지도는 **앱이 만들어 앱이 들고 있다.** 서버는 물어보기만 한다 —
   * 파일 본문을 서버에 두지 않기로 했으면 그 파일의 지도도 마찬가지다(A-14).
   * 덤으로 지도가 **작업 폴더 단위**가 되어, 같은 저장소로 세션을 몇 개 열어도 한 벌이다.
   */

  /** 지도를 새로 만든다. 큰 저장소는 시간이 걸리므로 부르는 쪽이 기다릴 각오를 해야 한다. */
  indexBuild(): Promise<IndexSummary> {
    return this.send('indexBuild', {})
  }

  indexStatus(): Promise<IndexSummary | { workdir: string; state: 'none' }> {
    return this.send('indexStatus', {})
  }

  /** 저장소의 뼈대 — 중심부터 몇 개. `mentioned` 쪽으로 순위가 기운다. */
  repoMap(mentioned: string[] = [], limit = 30): Promise<{
    state: string
    files: Array<{ path: string; score: number; symbols: Array<{ name: string; kind: string; line: number }> }>
  }> {
    return this.send('repoMap', { mentioned, limit })
  }

  symbols(name?: string): Promise<{ symbols: Array<{ name: string; kind: string; path: string; line: number }> }> {
    return this.send('symbols', { ...(name ? { name } : {}) })
  }

  /** 「이걸 고치면 어디가 흔들리나」 — 참조와 테스트를 함께. */
  impact(name: string): Promise<{
    symbol: string
    definitions: Array<{ path: string; line: number; kind: string }>
    usedBy: string[]
    tests: string[]
  }> {
    return this.send('impact', { name })
  }

  /**
   * MCP 도구 한 번 부르기 — `stdio` 서버는 **그 사람 컴퓨터에서** 돈다.
   *
   * 프로세스를 들고 있는 것도, 핸드셰이크도 앱이 한다. 여기서는 물어보기만 한다.
   */
  mcp(args: {
    key: string
    command: string
    args: string[]
    env: Record<string, string>
    method: string
    params?: unknown
  }): Promise<unknown> {
    return this.send('mcp', args)
  }

  /** `truncated` 는 앱이 상한·시간 초과로 다 못 실었다는 뜻이다 — 옛 앱은 보내지 않는다. */
  search(query: string): Promise<{ matches: string[]; truncated?: boolean }> {
    return this.send('search', { query })
  }

  /**
   * 공유 브라우저 한 번 만지기.
   *
   * **폴더로 묶지 않는다** — 화면은 앱에 하나고 그 앞에 앉은 사람도 하나다.
   * 세션마다 브라우저를 따로 두면 「내가 보고 있는 그 창」이 아니게 되고,
   * 그러면 사람이 같이 본다는 전제가 사라진다.
   *
   * 승인 경계(어느 오리진까지 넘겼는가)는 **앱이 들고 강제한다.** 여기서 인자를
   * 검사해도 소용없다 — 서버가 검사하는 경계는 서버 결함 하나로 없어진다.
   * 그래서 넘기지 않은 곳에 대고 시키면 실패가 아니라 «사람이 눌러야 합니다» 가
   * 돌아온다(`ok: false, needs: …`).
   */
  browser(args: unknown): Promise<unknown> {
    return this.send('browser', args)
  }
}
