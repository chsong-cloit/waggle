/**
 * 로컬 실행 평면 — **앱이 서버로 나가서 붙는다**(A-14).
 *
 * 예전에는 이 파일이 사용자 컴퓨터에 HTTP 서버를 열었고, 서버가 그 주소로 전화를
 * 걸었다. 그 구조는 세 가지가 동시에 깨져 있었다:
 *
 *  ① 서버 설정의 브로커 주소가 **하나**였다. 팀원이 여럿이면 모두의 요청이 그 한
 *    대로 가서, **남의 컴퓨터 파일을 읽고 썼다.** 오류도 나지 않았다.
 *  ② 컨테이너 안의 서버가 닿으려면 루프백으로는 안 되어 **0.0.0.0 에 열어야** 했다 —
 *    주석은 127.0.0.1 이라고 말하고 있었지만 코드는 전체에 열려 있었다.
 *  ③ 열쇠가 화면 코드에 박힌 **고정 문자열**이라 앱을 받은 사람은 모두 알았다.
 *
 * 방향을 뒤집으면 셋이 함께 사라진다. 열어 둘 포트가 없고, 열쇠는 로그인 세션
 * 토큰이며, «누구의 컴퓨터인가» 는 그 토큰이 정한다.
 *
 * 사용자 컴퓨터에서 실제로 파일을 만지는 곳은 여전히 여기다 — 승인한 폴더 밖으로
 * 나가지 않는 검사도 그대로다.
 *
 * ## 폴과 실행은 **서로를 기다리지 않는다**
 *
 * 예전 루프는 한 줄이었다: 폰다 → 받은 것을 다 실행할 때까지 기다린다 → 결과를
 * 보낸다 → 다시 폰다. 그래서 명령 하나가 오래 걸리면 그동안,
 *
 *  · 다른 세션의 도구 호출은 서버 큐에 앉아 **한 개도 못 나갔고**,
 *  · 폴이 멈춰 있으니 서버는 이 연결을 **죽은 것으로 판정**해(`STALE_MS`)
 *    진행 중이던 명령을 전부 버렸다 — 화면을 성실히 새로 고칠수록 더 확실하게.
 *
 * 지금은 폴 루프가 받은 것을 **레인에 던져 놓고 곧바로 다시 폰다.** 실행은 레인이
 * 정해진 동시성으로 소화하고, 끝난 결과는 아웃박스가 모아 한 번에 돌려보낸다.
 * 연결의 살아 있음은 실행 시간과 아무 상관이 없어진다.
 *
 * ## 앱 한 대 = 연결 하나
 *
 * 서버는 연결을 **사람**이 아니라 **앱 한 대**로 센다 — 모든 요청에 이 앱의 인스턴스 id 를
 * 헤더로 싣는다(`BROKER_INSTANCE_HEADER`). 예전에는 같은 사람이 앱을 두 대 켜면 두 앱이
 * 서버의 한 줄을 나눠 가져갔고, 인사가 서로의 폴더 목록을 덮었고, 한쪽을 닫으면 둘 다 끊겼다.
 */
import { readFile, writeFile, readdir, stat, mkdir } from 'node:fs/promises'
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { join, resolve, relative, dirname } from 'node:path'
import { spawn } from 'node:child_process'
import { homedir } from 'node:os'
import {
  BROKER_CALL_TIMEOUT_MS, BROKER_EXEC_TIMEOUT_MS, BROKER_INSTANCE_HEADER, BROKER_POLL_CAP_MS, BROKER_POLL_TIMEOUT_MS,
  BROKER_READ_MANY_CAP, BrokerInstanceId, MAX_OPEN_WORKDIRS,
  brokerDeadline, parseBrokerCommands, type BrokerCommand, type BrokerOp, type BrokerResult,
} from '@waggle/contracts'
import { buildIndex, findSymbols, impact, indexStatus, repoMap } from './code-index/index.js'
import { mcpCall, mcpStopAll } from './mcp-stdio.js'
import { browserOp } from './browser-view.js'
import { shellEnv } from './shell-env.js'

/* ── 예산 사다리 ────────────────────────────────────────
 *
 * 서버 쪽 짝은 `broker.hub.ts` 의 `STALE_MS` 주석에 표로 적혀 있다.
 * 하나만 어긋나도 증상이 엉뚱한 곳에서 난다 — 예전에 실행 상한(120초)이
 * 서버의 죽음 판정(당시 75초)보다 길었던 것이 그랬다.
 */

const POLL_WAIT_MS = BROKER_POLL_CAP_MS
const POLL_TIMEOUT_MS = BROKER_POLL_TIMEOUT_MS
const EXEC_TIMEOUT_MS = BROKER_EXEC_TIMEOUT_MS
/** `search` 한 건의 상한. 이건 앱만의 사정이라 규약에 없다. */
const SEARCH_TIMEOUT_MS = 30_000
/** 한 번에 돌려주는 줄 수 — 서버 도구 예산(30,000자) 안에 들어가는 만큼. */
const SEARCH_MAX_LINES = 60
/** 한 파일에서 가져오는 줄 수 — 결과가 파일 하나(빌드 산출물 등)로 채워지지 않게. */
const SEARCH_PER_FILE = 5
/** 한 줄의 글자 상한 — 압축된 번들 한 줄이 결과 예산을 혼자 다 먹지 않게. */
const SEARCH_LINE_CHARS = 240
/**
 * git 을 못 쓸 때 grep 이 건너뛰는 폴더 — 의존성·빌드 산출물.
 *
 * 전에는 `grep -rn 검색어 .` 하나였다. `node_modules`·`storybook-static` 의 압축된 한 줄들이
 * 처음 60줄을 채워 소스의 줄은 끝내 안 나왔고, 드문 말은 `node_modules` 를 도는 사이 30초에
 * 잘려 «0건» 으로 돌아왔다. 모델은 같은 검색을 되풀이하다 반복 상한에 걸려 답 없이 멈췄다.
 */
const SEARCH_SKIP_DIRS = [
  'node_modules', '.git', 'dist', 'build', 'out', '.next', '.nuxt', '.turbo', '.cache', '.parcel-cache',
  'coverage', 'storybook-static', 'target', 'vendor', '.venv', 'venv', '__pycache__', '.pnpm-store',
]
/**
 * 남은 예산이 이보다 적으면 **시작하지 않는다.**
 *
 * 앱의 마감은 서버의 마감보다 왕복 한쪽만큼 늦게 잡힌다(서버가 잰 남은 시간을 앱이
 * 받은 때부터 세므로). 그 차이를 덮는 여유다 — 서버가 포기하기 직전에 쓰기를 시작하면,
 * 「응답이 없습니다」를 들은 쓰기가 그대로 파일을 바꾼다.
 */
const START_MARGIN_MS = 2_000

/* ── 실행 레인 ──────────────────────────────────────────
 *
 * 무거운 것과 가벼운 것을 **같은 줄에 세우지 않는다.** 한 줄이면 2분짜리 테스트
 * 뒤에 선 파일 읽기가 2분을 기다린다 — 그건 예전 구조와 다를 게 없다.
 */

/** 오래 도는 것(`exec`·`search`) — 사람 컴퓨터의 CPU 를 통째로 쓰는 일이다. */
const HEAVY_LIMIT = 2
/** 금방 끝나는 것 — 파일·트리·프로세스 상태. */
const LIGHT_LIMIT = 8

/** 한 번의 회신에 담는 결과 수 — 규약(`BrokerResults`)의 상한과 같다. */
const RESULTS_PER_POST = 50
/** 결과를 모으는 창. 이 안에 끝난 것은 한 번에 보낸다 — POST 폭풍을 막는다. */
const RESULT_FLUSH_MS = 30
/**
 * 한 번의 회신에 싣는 대략의 바이트.
 *
 * 개수 상한만으로는 안 된다 — 묶음 읽기 결과 50개면 그 자체로 100MB 가 될 수 있다.
 * 서버의 묶음 상한(2MB)에 여유를 둔 값이다.
 */
const POST_BYTE_BUDGET = 4 * 1024 * 1024

/** 한 파일의 상한. `read`·`readMany` 가 같은 값을 쓴다. */
const READ_BYTE_CAP = 512 * 1024

/**
 * 그림 한 장의 상한.
 *
 * base64 로 부풀면 4/3 배가 되고, 그 전부가 맥락 창을 먹는다. 큰 그림 두 장이면
 * 정작 질문이 잘린다 — 그럴 바에는 「너무 큽니다」라고 말하는 편이 낫다.
 */
const IMAGE_BYTE_CAP = 4 * 1024 * 1024

/** 모델이 실제로 읽는 형식만. svg·pdf 는 그림처럼 보여도 대개 무시된다. */
function imageMime(path: string): string | null {
  const ext = path.toLowerCase().split('.').pop() ?? ''
  const map: Record<string, string> = {
    png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg',
    webp: 'image/webp', gif: 'image/gif',
  }
  return map[ext] ?? null
}
/** `readMany` 한 번에 받는 경로 수. 서버(`readAll`)도 이보다 크게 안 보낸다. */
const READ_MANY_CAP = BROKER_READ_MANY_CAP

interface AgentState {
  baseUrl: string
  token: string
  /**
   * 지금 열어 둔 승인 폴더들 — **맨 앞이 가장 최근에 연 것.**
   *
   * 예전에는 폴더 하나였다. 그래서 사람이 에픽이 다른 코딩 세션을 번갈아 열면
   * 그때마다 연결을 끊고 새 폴더로 다시 붙었고, **앞 세션에서 돌던 명령이 통째로
   * 버려졌다** — 화면에는 「승인 폴더가 바뀌었습니다」만 남았다. 붙어 있음은 사람의
   * 성질이고 폴더는 **세션의 성질**이라, 한쪽이 다른 쪽을 끊으면 안 된다.
   */
  workdirs: string[]
}

let state: AgentState | null = null
let running = false
let lastError: string | null = null
/** 지금 도는 루프를 세대(generation)로 구분한다 — 옛 루프가 새 연결을 덮지 않게. */
let generation = 0

/**
 * 이 앱의 인스턴스 id — 서버가 «같은 사람의 어느 앱인가» 를 가르는 열쇠.
 *
 * 기본은 이번 실행에서 만든 값이고, `initBrokerInstance` 가 userData 에 적어 둔 값으로 바꾼다.
 * 껐다 켜도 같은 id 여야 하는 이유: 새 id 로 붙으면 서버에는 꺼진 앱의 줄이 죽음 판정
 * (`BROKER_STALE_MS`, 2분)까지 «살아 있는 연결» 로 남고, 그 줄로 간 명령은 2분을 기다린 뒤 죽는다.
 * 같은 id 면 다시 인사하는 순간 그 줄을 이어받는다.
 */
let instanceId: string = randomUUID()

/**
 * userData 에 적어 둔 인스턴스 id 를 읽는다. 없거나 모양이 틀렸으면 새로 만들어 적는다.
 * **연결 전에** 불러야 한다(`index.ts` 가 창을 띄우기 전에 부른다). 적지 못하면 이번 실행의
 * id 로 간다 — 붙는 것을 막을 이유는 아니다.
 */
export function initBrokerInstance(userDataDir: string): string {
  const file = join(userDataDir, 'broker-instance')
  try {
    const saved = BrokerInstanceId.safeParse(readFileSync(file, 'utf8').trim())
    if (saved.success) {
      instanceId = saved.data
      return instanceId
    }
  } catch {
    // 처음 켜졌다 — 아래에서 만든다.
  }
  try {
    mkdirSync(userDataDir, { recursive: true })
    writeFileSync(file, instanceId, 'utf8')
  } catch {
    // 못 적어도 이번 실행은 돈다 — 다음 실행이 새 id 로 붙을 뿐이다.
  }
  return instanceId
}

/* ── 승인 폴더 경계 ────────────────────────────────────── */

/**
 * 두 경로가 같은 곳인가.
 *
 * 서버 쪽 짝은 `apps/server/src/modules/code-session/paths.ts` 의 `samePath` 다.
 * 규칙이 어긋나면 증상은 「분명히 연 폴더인데 앱이 안 열고 있다고 한다」로 나온다.
 * (규약에 두지 않는 이유는 이 함수가 `process.env.HOME` 을 보기 때문이다 —
 *  규약은 브라우저 번들에도 들어간다.)
 */
function samePath(a: string, b: string): boolean {
  const norm = (p: string) =>
    resolve(p.trim().replace(/^~(?=\/|$)/, process.env.HOME ?? '~'))
      .replace(/^\/private\/(tmp|var)\b/, '/$1')
      .replace(/\/+$/, '')
  return norm(a) === norm(b)
}

/** `~` 로 시작하는 경로를 홈으로 편다 — 파일에 닿는 자리는 펴진 절대 경로만 받는다. */
function expandHome(path: string): string {
  return path.trim().replace(/^~(?=\/|$)/, process.env.HOME ?? homedir())
}

function safePath(root: string, rel: string): string | null {
  if (typeof rel !== 'string' || rel.length === 0) return null
  const abs = resolve(root, rel)
  const inside = relative(root, abs)
  if (inside.startsWith('..') || resolve(root, inside) !== abs) return null
  return abs
}

interface TreeEntry { path: string; kind: 'file' | 'dir'; bytes?: number }

async function listTree(root: string, dir = root, depth = 0, acc: TreeEntry[] = []): Promise<TreeEntry[]> {
  if (depth > 6 || acc.length > 800) return acc
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.name === '.git' || entry.name === 'node_modules' || entry.name === '__pycache__' || entry.name === 'dist') continue
    const abs = join(dir, entry.name)
    const rel = relative(root, abs)
    if (entry.isDirectory()) {
      acc.push({ path: rel, kind: 'dir' })
      await listTree(root, abs, depth + 1, acc)
    } else {
      const info = await stat(abs)
      acc.push({ path: rel, kind: 'file', bytes: info.size })
    }
  }
  return acc
}

/* ── 장기 실행 프로세스 ────────────────────────────────── */

interface LiveProcess {
  child: ReturnType<typeof spawn>
  lines: string[]
  exitCode: number | null
  startedAt: number
  /** 어느 승인 폴더에서 띄웠나 — 그 폴더가 닫히면 **이것만** 내린다. */
  root: string
}
const live = new Map<number, LiveProcess>()

/* ── 명령 실행 ─────────────────────────────────────────── */

/** 파일 하나. 못 읽으면 **줄을 지우지 않고** 이유를 달아 돌려준다. */
interface FileRead { path: string; content: string | null; bytes: number; error?: string }

async function readOne(workdir: string, path: string): Promise<FileRead> {
  const abs = safePath(workdir, path)
  if (!abs) return { path, content: null, bytes: 0, error: '작업공간 밖의 경로입니다' }
  try {
    const info = await stat(abs)
    if (info.isDirectory()) return { path, content: null, bytes: 0, error: '폴더입니다. 파일 경로를 주세요.' }
    if (info.size > READ_BYTE_CAP) return { path, content: null, bytes: info.size, error: '파일이 너무 큽니다' }
    return { path, content: await readFile(abs, 'utf8'), bytes: info.size }
  } catch (e) {
    // 바이너리·권한 밖·경주에서 사라진 파일. 전부 「이 파일은 못 읽었다」다.
    return { path, content: null, bytes: 0, error: e instanceof Error ? e.message : '읽을 수 없습니다' }
  }
}

/**
 * 명령 하나를 실행한다. **던지지 않는다** — 실패도 결과로 돌려보낸다.
 * 여기서 던지면 그 턴은 「응답 없음」으로 150초를 기다린 뒤 죽는데,
 * 실제 이유(「작업공간 밖의 경로입니다」)는 아무 데도 안 남는다.
 */
async function execute(command: BrokerCommand, workdir: string, deadline: number): Promise<BrokerResult> {
  const a = (command.args ?? {}) as Record<string, unknown>
  try {
    switch (command.op) {
      case 'tree': {
        const tree = await listTree(workdir).catch(() => [])
        return ok(command, { tree })
      }

      /**
       * 그림 한 장 — 바이트를 base64 로.
       *
       * `read` 와 **같은 경로 검사**를 지난다(`safePath`). 승인하지 않은 폴더의
       * 그림은 여기로도 안 나간다 — 새 도구가 승인 경계를 우회하는 문이 되면 안 된다.
       */
      case 'readImage': {
        const path = String(a.path ?? '')
        const abs = safePath(workdir, path)
        if (!abs) return bad(command, '작업공간 밖의 경로입니다')
        const mime = imageMime(path)
        // 모델이 실제로 읽는 형식만 내보낸다. svg·pdf 를 그림이라고 보내면
        // 「보냈는데 못 봤다」가 되고, 그건 사람이 답을 믿게 만드는 제일 나쁜 결과다.
        if (!mime) return bad(command, '그림 형식이 아닙니다 (png, jpg, webp, gif 만)')
        try {
          const info = await stat(abs)
          if (info.isDirectory()) return bad(command, '폴더입니다. 파일 경로를 주세요.')
          if (info.size > IMAGE_BYTE_CAP) {
            return bad(command, `그림이 너무 큽니다 (${Math.round(info.size / 1024)}KB, 상한 ${IMAGE_BYTE_CAP / 1024}KB)`)
          }
          const buf = await readFile(abs)
          return ok(command, { path, mimeType: mime, base64: buf.toString('base64'), bytes: info.size })
        } catch (e) {
          return bad(command, e instanceof Error ? e.message : '읽을 수 없습니다')
        }
      }

      case 'read': {
        const one = await readOne(workdir, String(a.path ?? ''))
        // 한 개짜리 읽기는 **실패를 실패로** 돌려준다 — 부르는 쪽이 도구 오류로
        // 화면에 띄운다. 묶음 읽기와 다른 점은 여기뿐이다.
        if (one.content === null) return bad(command, one.error ?? '읽을 수 없습니다')
        return ok(command, { path: one.path, content: one.content, bytes: one.bytes })
      }

      /**
       * 여러 파일을 한 왕복에.
       *
       * **못 읽은 파일이 있어도 명령 자체는 성공이다.** 하나 때문에 묶음 전체를
       * 실패로 돌리면 부르는 쪽은 읽힌 63개까지 같이 잃는다.
       */
      case 'readMany': {
        const paths = Array.isArray(a.paths) ? a.paths.map(String).slice(0, READ_MANY_CAP) : []
        if (paths.length === 0) return bad(command, '읽을 경로가 없습니다')
        const files = await Promise.all(paths.map((p) => readOne(workdir, p)))
        return ok(command, { files })
      }

      case 'write': {
        const abs = safePath(workdir, String(a.path ?? ''))
        if (!abs) return bad(command, '작업공간 밖의 경로입니다')
        if (typeof a.content !== 'string') return bad(command, '내용이 없습니다')
        const before = existsSync(abs) ? await readFile(abs, 'utf8').catch(() => null) : null
        await mkdir(dirname(abs), { recursive: true })
        await writeFile(abs, a.content, 'utf8')
        return ok(command, { path: a.path, created: before === null, before })
      }

      case 'exec': {
        // **어느 폴더에서 도는지도 승인 범위 안이어야 한다.** 워크트리에서 검증을
        // 돌리려면 그 폴더로 들어가야 하는데, 임의 경로를 받으면 승인 밖으로 나간다.
        const runDir = a.cwd ? safePath(workdir, String(a.cwd)) : workdir
        if (!runDir) return bad(command, '작업공간 밖의 폴더입니다')
        if (typeof a.command !== 'string' || !a.command) return bad(command, '실행할 명령이 없습니다')
        const started = Date.now()
        // 상한은 **서버가 기다리는 만큼까지만.** 서버가 포기한 뒤에도 돌게 두면, 실패로
        // 보고된 명령이 사람 컴퓨터에서 계속 무언가를 바꾼다. 서버가 넉넉히 기다리면
        // 예전처럼 `EXEC_TIMEOUT_MS` 다.
        const limit = Math.max(1_000, Math.min(EXEC_TIMEOUT_MS, deadline - started))
        // 사람이 터미널에서 쓰는 PATH 로 띄운다 — 앱을 Finder 로 열면 node · pnpm · brew 도구가 PATH 에 없다(`shell-env.ts`)
        const env = await shellEnv()
        const result = await new Promise<{ exitCode: number; stdout: string; stderr: string; durationMs: number; timedOut: boolean }>((done) => {
          /*
            **상한은 프로세스 묶음째 끊는다.** 전에는 `spawn` 의 `timeout` 에 맡겼는데, 그것은 직접 띄운 프로세스만 끊는다.
            `npm test` 는 npm 아래에서 셸과 node 가 돌고, 그것들이 출력 통로를 쥐고 있어 `close` 가 오지 않았다 — 2분 상한을 넘긴
            명령이 몇 분씩 「실행 중」 으로 남았고, 끊겼다고 보고한 뒤에도 사람 컴퓨터에서 계속 돌았다(2026-11-21).
            자기 묶음으로 띄우고(`detached`), 상한이 오면 묶음에 신호를 보낸 뒤 3초 안에 돌아온다.
          */
          const posix = process.platform !== 'win32'
          const child = spawn(a.command as string, Array.isArray(a.args) ? a.args.map(String) : [], {
            cwd: runDir, stdio: ['ignore', 'pipe', 'pipe'], env, detached: posix,
          })
          let stdout = ''
          let stderr = ''
          let settled = false
          let cut = false
          let hard: NodeJS.Timeout | null = null
          const killTree = (signal: NodeJS.Signals) => {
            try {
              if (posix && child.pid) process.kill(-child.pid, signal)
              else child.kill(signal)
            } catch { /* 이미 끝났다 */ }
          }
          const finish = (exitCode: number, signal: NodeJS.Signals | null) => {
            if (settled) return
            settled = true
            clearTimeout(timer)
            if (hard) clearTimeout(hard)
            // **끊긴 것과 실패한 것은 다른 이야기다.** 모델은 `exitCode: -1` 만 보면 「테스트가 깨졌다」 로 읽고 멀쩡한 코드를 고친다.
            const note = cut ? `\n[waggle] ${Math.round(limit / 1000)}초를 넘겨 중단했습니다(${signal ?? 'SIGTERM'}). 끝난 것이 아닙니다.` : ''
            done({
              exitCode: cut ? -1 : exitCode,
              stdout: stdout.slice(0, 64 * 1024),
              stderr: stderr.slice(0, 64 * 1024) + note,
              durationMs: Date.now() - started,
              timedOut: cut,
            })
          }
          const timer = setTimeout(() => {
            cut = true
            killTree('SIGTERM')
            // 신호를 무시하거나 통로를 쥔 프로세스가 남아도 기다리지 않는다
            hard = setTimeout(() => { killTree('SIGKILL'); finish(-1, 'SIGKILL') }, 3_000)
          }, limit)
          child.stdout.on('data', (c) => (stdout += c))
          child.stderr.on('data', (c) => (stderr += c))
          child.on('close', (exitCode, signal) => finish(exitCode ?? -1, signal))
          child.on('error', (e) => {
            if (settled) return
            settled = true
            clearTimeout(timer)
            done({ exitCode: -1, stdout: '', stderr: String(e), durationMs: Date.now() - started, timedOut: false })
          })
        })
        return ok(command, result)
      }

      /**
       * `exec` 은 끝날 때까지 기다린다. 개발 서버처럼 **안 끝나는 것**은 그 길로
       * 못 돌린다 — 턴이 통째로 붙잡힌다. 여기서는 띄워 놓고 손을 뗀 뒤,
       * 출력만 고리 버퍼에 담아 둔다.
       */
      case 'spawn': {
        const runDir = a.cwd ? safePath(workdir, String(a.cwd)) : workdir
        if (!runDir) return bad(command, '작업공간 밖의 폴더입니다')
        if (typeof a.command !== 'string' || !a.command) return bad(command, '실행할 명령이 없습니다')
        const child = spawn(a.command, Array.isArray(a.args) ? a.args.map(String) : [], {
          cwd: runDir, stdio: ['ignore', 'pipe', 'pipe'], detached: false, env: await shellEnv(),
        })
        if (!child.pid) return bad(command, '프로세스를 띄우지 못했습니다')
        const rec: LiveProcess = { child, lines: [], exitCode: null, startedAt: Date.now(), root: workdir }
        // **고리 버퍼다.** 며칠 도는 개발 서버의 출력을 다 들고 있으면 앱이 먼저 죽는다.
        const push = (chunk: unknown) => {
          for (const line of String(chunk).split('\n')) {
            if (!line) continue
            rec.lines.push(line)
            if (rec.lines.length > 500) rec.lines.shift()
          }
        }
        child.stdout.on('data', push)
        child.stderr.on('data', push)
        child.on('close', (code) => { rec.exitCode = code ?? -1 })
        child.on('error', (e) => { push(String(e)); rec.exitCode = -1 })
        live.set(child.pid, rec)
        return ok(command, { pid: child.pid })
      }

      case 'proc': {
        const pid = typeof a.pid === 'number' ? a.pid : -1
        const rec = live.get(pid)
        if (!rec) return bad(command, '그 프로세스를 모릅니다. 앱이 다시 켜졌을 수 있습니다.')
        if (a.action === 'stop') {
          if (rec.exitCode === null) {
            try { rec.child.kill('SIGTERM') } catch { /* 이미 죽었으면 그만 */ }
            // 안 죽으면 확실히 — 안 그러면 「중지했다」고 말해 놓고 계속 돈다
            setTimeout(() => {
              if (rec.exitCode === null) { try { rec.child.kill('SIGKILL') } catch { /* 무시 */ } }
            }, 3000)
          }
          return ok(command, { pid, stopping: true })
        }
        return ok(command, {
          pid,
          running: rec.exitCode === null,
          exitCode: rec.exitCode,
          uptimeMs: Date.now() - rec.startedAt,
          output: rec.lines.slice(-200).join('\n'),
        })
      }

      /* ── 코드 색인 ────────────────────────────────────
       *
       * 지도는 **작업 폴더 단위**다 — 세션이 몇 개든 한 벌이다. 서버는 세션을 들고
       * 오지만 여기서는 그 세션이 붙어 있는 폴더로 답한다.
       */
      case 'indexBuild':
        return ok(command, await buildIndex(workdir))

      case 'indexStatus':
        return ok(command, await indexStatus(workdir))

      case 'repoMap':
        return ok(command, await repoMap(
          workdir,
          Array.isArray(a.mentioned) ? a.mentioned.map(String) : [],
          typeof a.limit === 'number' ? a.limit : 30,
        ))

      case 'symbols':
        return ok(command, await findSymbols(workdir, typeof a.name === 'string' ? a.name : undefined))

      case 'impact': {
        if (typeof a.name !== 'string' || !a.name) return bad(command, '심볼 이름이 없습니다')
        return ok(command, await impact(workdir, a.name))
      }

      /**
       * MCP — 개인이 등록한 `stdio` 서버를 **여기서** 띄운다.
       *
       * 작업 폴더 밖의 명령이다(`npx …`). 경로 검사(`safePath`)를 지나지 않는 유일한
       * 자리인데, 그 명령을 적은 사람이 **이 컴퓨터의 주인** 이기 때문이다 — 팀 공용
       * 등록에는 `stdio` 를 두지 않는다(서버가 거절한다).
       */
      case 'mcp': {
        if (typeof a.command !== 'string' || !a.command) return bad(command, 'MCP 명령이 없습니다')
        if (typeof a.method !== 'string' || !a.method) return bad(command, '부를 것이 없습니다')
        try {
          return ok(command, await mcpCall({
            key: String(a.key ?? a.command),
            command: a.command,
            args: Array.isArray(a.args) ? a.args.map(String) : [],
            env: (a.env && typeof a.env === 'object' ? a.env : {}) as Record<string, string>,
            method: a.method,
            params: a.params,
          }))
        } catch (e) {
          return bad(command, e instanceof Error ? e.message : String(e))
        }
      }

      /**
       * 공유 브라우저 — **작업 폴더와 상관없다.**
       *
       * 화면은 앱에 하나뿐이고 그 앞에 앉은 사람도 하나다. 폴더마다 브라우저를
       * 따로 두면 「내가 보고 있는 그 창」이 아니게 되고, 그러면 이 기능의 전제
       * (사람과 AI 가 같은 창을 본다)가 무너진다.
       *
       * 넘기기 경계 검사는 `browserOp` 안에서 한다 — 여기서 하면 검사가 두 곳이 된다.
       */
      case 'browser': {
        try {
          return ok(command, await browserOp(command.args))
        } catch (e) {
          return bad(command, e instanceof Error ? e.message : String(e))
        }
      }

      case 'search': {
        if (typeof a.query !== 'string' || !a.query) return bad(command, '검색어가 없습니다')
        return ok(command, await searchLines(workdir, a.query))
      }
    }
  } catch (e) {
    return bad(command, e instanceof Error ? e.message : '알 수 없는 오류')
  }
}

/**
 * 코드에서 한 말을 찾는다 — 결과 줄은 전과 같은 `경로:줄:내용` 모양이다.
 *
 * - 저장소면 **`git grep`** 으로 찾는다. `.gitignore` 를 따르므로 의존성·빌드 산출물이 빠지고,
 *   아직 커밋 안 한 새 파일(`--untracked`)도 들어간다.
 * - 저장소가 아니거나 git 이 없으면 grep 으로, 위 폴더들을 건너뛰고 찾는다.
 * - 한 파일에서 `SEARCH_PER_FILE` 줄까지, 한 줄은 `SEARCH_LINE_CHARS` 자까지만 싣는다.
 * - 결과가 잘렸으면(상한·시간 초과) **잘렸다고 말한다.** 전에는 30초에 잘린 검색이 «0건» 으로
 *   돌아와, 모델은 «없다» 로 읽고 같은 검색을 되풀이했다.
 */
async function searchLines(workdir: string, query: string): Promise<{ matches: string[]; truncated: boolean }> {
  // git · rg 도 사람의 PATH 에서 찾는다 — Homebrew 로 깐 것은 앱이 물려받은 PATH 에 없다
  const env = await shellEnv()
  const viaGit = await collectMatches('git', ['grep', '-n', '-I', '--no-color', '--untracked', '--exclude-standard', '-e', query], workdir, query, env)
  if (viaGit) return viaGit
  /*
    저장소가 아닌 폴더(저장소 여럿을 품은 위 폴더 등)는 **ripgrep 이 있으면 그것으로** 찾는다. grep 은 그런 폴더에서
    한 번에 30초~1분이 걸렸고(2026-11-20), 모델은 그 검색을 턴마다 여러 번 한다. rg 는 `.gitignore` 를 따르고 훨씬 빠르다.
    없으면(`null`) 전처럼 grep 으로 간다.
  */
  const viaRg = await collectMatches('rg', [
    '--line-number', '--with-filename', '--no-heading', '--color', 'never', '--fixed-strings',
    ...SEARCH_SKIP_DIRS.map((d) => `--glob=!${d}`), '-e', query, '.',
  ], workdir, query, env)
  if (viaRg) return viaRg
  const skip = SEARCH_SKIP_DIRS.map((d) => `--exclude-dir=${d}`)
  return (await collectMatches('grep', ['-rnI', ...skip, '-e', query, '.'], workdir, query, env)) ?? { matches: [], truncated: false }
}

/** 명령의 출력을 줄 단위로 받아 상한까지 모은다. 명령 자체가 못 돌면(`git` 이 저장소 밖 등) `null`. */
function collectMatches(
  cmd: string, args: string[], cwd: string, query: string, env: NodeJS.ProcessEnv,
): Promise<{ matches: string[]; truncated: boolean } | null> {
  return new Promise((done) => {
    const child = spawn(cmd, args, { cwd, stdio: ['ignore', 'pipe', 'ignore'], timeout: SEARCH_TIMEOUT_MS, env })
    const matches: string[] = []
    const perFile = new Map<string, number>()
    let rest = ''
    let full = false
    let skipped = false
    const take = (line: string) => {
      if (!line || full) return
      const m = /^(.+?):(\d+):(.*)$/.exec(line)
      if (!m) return
      const path = m[1].replace(/^\.\//, '')
      const seen = perFile.get(path) ?? 0
      if (seen >= SEARCH_PER_FILE) { skipped = true; return }
      perFile.set(path, seen + 1)
      matches.push(`${path}:${m[2]}:${clipLine(m[3], query)}`)
      if (matches.length >= SEARCH_MAX_LINES) {
        full = true
        child.kill()
      }
    }
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => {
      const lines = (rest + chunk).split('\n')
      rest = lines.pop() ?? ''
      for (const l of lines) take(l)
    })
    child.on('error', () => done(null))
    child.on('close', (code, signal) => {
      take(rest)
      // git 은 저장소 밖이면 128 — 이때는 grep 으로 넘어간다. grep·git grep 의 1 은 «없음» 이다.
      if (!full && signal == null && code !== 0 && code !== 1) return done(null)
      done({ matches, truncated: full || skipped || (signal != null && !full) })
    })
  })
}

/** 긴 줄은 찾은 말 둘레만 남긴다 — 압축된 한 줄 앞머리만 남기면 찾은 말이 잘려 나간다. */
function clipLine(text: string, query: string): string {
  if (text.length <= SEARCH_LINE_CHARS) return text
  const at = Math.max(0, text.indexOf(query))
  const start = Math.max(0, at - Math.floor(SEARCH_LINE_CHARS / 3))
  return (start > 0 ? '…' : '') + text.slice(start, start + SEARCH_LINE_CHARS) + '…'
}

const ok = (c: BrokerCommand, data: unknown): BrokerResult => ({ callId: c.callId, ok: true, data })
const bad = (c: BrokerCommand, error: string): BrokerResult => ({ callId: c.callId, ok: false, error })

/* ── 레인 — 실행은 여기서, 폴과 따로 돈다 ───────────────── */

/** `deadline` 은 앱의 시계로 — 이 시각을 넘긴 명령은 시작하지 않는다(`brokerDeadline`). */
interface Job { command: BrokerCommand; workdir: string; gen: number; deadline: number }
interface Lane { readonly limit: number; running: number; queue: Job[] }

const lanes: Record<'heavy' | 'light', Lane> = {
  heavy: { limit: HEAVY_LIMIT, running: 0, queue: [] },
  light: { limit: LIGHT_LIMIT, running: 0, queue: [] },
}

/** 사람 컴퓨터를 오래 붙잡는 것만 무거운 줄로 보낸다. */
function laneOf(op: BrokerOp): 'heavy' | 'light' {
  return op === 'exec' || op === 'search' ? 'heavy' : 'light'
}

/**
 * **폴더에 묶지 않는** 일 — 서버 쪽 짝은 `modules/broker/relay-rules.ts` 의 같은 이름이다.
 *
 * `mcp` 는 작업 폴더 밖의 명령이고, `browser` 는 앱에 하나뿐인 화면이다. 예전에는
 * 이 둘도 폴더를 찾았고, 서버가 붙여 보낸 세션 폴더가 방금 닫혔으면 「이 앱이 «…» 를
 * 열고 있지 않습니다」로 거절했다 — 폴더와 아무 상관 없는 브라우저 조작이.
 */
const FOLDERLESS: ReadonlySet<BrokerOp> = new Set<BrokerOp>(['mcp', 'browser'])

/**
 * 이 명령이 돌 폴더.
 *
 * **서버가 지목한 폴더라도 우리가 연 것이어야 한다.** 목록에 없는 경로를 그대로
 * 받으면, 서버 쪽 결함 하나가 승인하지 않은 폴더를 여는 문이 된다. 지목이 없으면
 * 가장 최근에 연 폴더 — 폴더를 모르는 예전 서버를 위해서다. 폴더가 뜻 없는 일은
 * 여기까지 오지 않는다(`FOLDERLESS`).
 */
function rootFor(command: BrokerCommand): string | null {
  const open = state?.workdirs ?? []
  if (!command.workdir) return open[0] ?? null
  return open.find((w) => samePath(w, command.workdir!)) ?? null
}

/** 받은 것을 줄에 세운다. **기다리지 않는다** — 폴 루프는 곧바로 다시 폰다. */
function dispatch(commands: BrokerCommand[], gen: number, receivedAt: number): void {
  for (const command of commands) {
    const deadline = brokerDeadline(receivedAt, command.budgetMs)
    if (FOLDERLESS.has(command.op)) {
      // 경로를 만지는 자리에 닿지 않으므로 폴더를 넘기지 않는다 — 빈 문자열은 «없음» 이다.
      lanes[laneOf(command.op)].queue.push({ command, workdir: '', gen, deadline })
      continue
    }
    const root = rootFor(command)
    if (!root) {
      // **조용히 버리지 않는다.** 기다리는 쪽은 150초 뒤 「응답이 없습니다」로 죽고,
      // 진짜 이유(그 폴더를 안 열고 있다)는 아무 데도 안 남는다.
      enqueueResult(bad(command, command.workdir
        ? `이 앱이 '${command.workdir}'를 열고 있지 않습니다`
        : '이 앱이 열어 둔 승인 폴더가 없습니다'), gen)
      continue
    }
    /*
      **`~` 는 여기서 편다.** 열린 폴더 목록은 사람이 승인한 글자 그대로 들고 있다(서버와 이름을 맞춰야
      「열고 있는가」가 성립한다). 그대로 루트로 쓰면 `resolve('~/work', 'a.ts')` 가 «앱이 뜬 자리/~/work/a.ts»
      가 된다 — 붙었다고 나오는데 읽기·쓰기·명령이 전부 엉뚱한 곳으로 갔다.
    */
    lanes[laneOf(command.op)].queue.push({ command, workdir: expandHome(root), gen, deadline })
  }
  pump()
}

function pump(): void {
  for (const lane of Object.values(lanes)) {
    while (lane.running < lane.limit && lane.queue.length > 0) {
      const job = lane.queue.shift()!
      // 세대가 바뀌었으면 기다리는 사람이 없다. 남의 폴더에 쓰기까지 할 수 있으므로
      // **실행하지 않고 버린다.**
      if (!running || job.gen !== generation) continue
      // **서버가 이미 포기한 명령은 돌리지 않는다.** 줄에서 기다리는 사이 서버는 그
      // 명령을 「응답이 없습니다」로 보고했다 — 그 뒤에 쓰기·명령이 돌면 사람이 실패로
      // 들은 일이 실제로는 일어난다. 거절 결과는 보낸다: 여유(`START_MARGIN_MS`) 안이면
      // 서버가 아직 기다리고 있어 이유를 받을 수 있다.
      if (Date.now() > job.deadline - START_MARGIN_MS) {
        enqueueResult(bad(job.command, '서버가 기다리는 시간을 넘겨 실행하지 않았습니다. 앞선 명령이 오래 걸리고 있습니다'), job.gen)
        continue
      }
      lane.running += 1
      void execute(job.command, job.workdir, job.deadline)
        .then((result) => {
          if (running && job.gen === generation) enqueueResult(result, job.gen)
        })
        // `execute` 는 던지지 않기로 되어 있다. 그래도 걸어 둔다 — 언젠가 그 약속이
        // 깨졌을 때 대가가 **앱 전체가 죽는 것**이면 곤란하다.
        .catch(() => undefined)
        .finally(() => {
          lane.running -= 1
          pump()
        })
    }
  }
}

/** 돌기 시작하지 않은 일과 아직 못 보낸 결과를 버린다. 도는 중인 것은 못 멈춘다. */
function discardWork(): void {
  lanes.heavy.queue.length = 0
  lanes.light.queue.length = 0
  outbox.length = 0
  if (flushTimer) { clearTimeout(flushTimer); flushTimer = null }
}

/* ── 아웃박스 — 끝난 것을 모아 한 번에 돌려보낸다 ────────── */

/** 언제 끝났는지를 들고 다닌다 — **아무도 안 기다리는 결과**를 알아보기 위해서. */
interface Outgoing { result: BrokerResult; bytes: number; at: number }

const outbox: Outgoing[] = []
let flushTimer: ReturnType<typeof setTimeout> | null = null
let flushing = false

function enqueueResult(result: BrokerResult, gen: number): void {
  // 크기는 **여기서 한 번** 잰다. 회신을 묶을 때마다 다시 재면 2MB 짜리 묶음 읽기
  // 결과를 몇 번이고 훑게 된다.
  let bytes: number
  try {
    bytes = JSON.stringify(result).length
  } catch {
    bytes = POST_BYTE_BUDGET // 잴 수 없으면 혼자 보낸다
  }
  outbox.push({ result, bytes, at: Date.now() })
  scheduleFlush(gen)
}

function scheduleFlush(gen: number): void {
  if (flushTimer || flushing) return
  flushTimer = setTimeout(() => {
    flushTimer = null
    void flush(gen)
  }, RESULT_FLUSH_MS)
}

/**
 * 다음에 보낼 한 묶음을 **아웃박스에서 덜어 낸다.**
 *
 * 훔쳐보고 나중에 지우지 않는 이유: 보내는 동안 연결이 끊기면 아웃박스가 통째로
 * 비워지는데(`discardWork`), 그 뒤에 「내가 보낸 만큼 앞에서 지운다」를 하면
 * **다음 연결의 결과를 지운다.**
 */
function takeBatch(): BrokerResult[] {
  const batch: BrokerResult[] = []
  let bytes = 0

  while (outbox.length > 0 && batch.length < RESULTS_PER_POST) {
    const head = outbox[0]!
    // 서버는 이미 포기했다(`BROKER_CALL_TIMEOUT_MS`). 보내 봐야 짝지을 pending 이 없다.
    if (Date.now() - head.at > BROKER_CALL_TIMEOUT_MS) {
      outbox.shift()
      continue
    }
    if (batch.length > 0 && bytes + head.bytes > POST_BYTE_BUDGET) break
    outbox.shift()
    batch.push(head.result)
    bytes += head.bytes
  }

  return batch
}

/**
 * 결과 회신.
 *
 * 여기서 실패하면 서버는 그 명령들을 `BROKER_TIMEOUT_MS` 까지 기다렸다가
 * 「응답이 없습니다」로 죽인다. 그 전에 몇 번 더 해 본다 — 다만 **무한정은 아니다.**
 * 기다리는 쪽이 이미 포기한 뒤에 보내는 건 아무 일도 하지 않는다.
 */
async function flush(gen: number): Promise<void> {
  if (flushing) return
  flushing = true
  try {
    while (running && gen === generation) {
      const batch = takeBatch()
      if (batch.length === 0) break

      let sent = false
      let backoffMs = 1_000

      for (let attempt = 0; attempt < 4 && running && gen === generation; attempt += 1) {
        try {
          const res = await post('/api/broker/results', { results: batch })
          if (!res.ok) throw new Error(`결과 회신 거절 (${res.status})`)
          sent = true
          break
        } catch (e) {
          lastError = e instanceof Error ? e.message : '결과 회신 실패'
          await new Promise((r) => setTimeout(r, backoffMs))
          backoffMs = Math.min(backoffMs * 2, 8_000)
        }
      }

      if (sent) lastError = null
      // 못 보낸 묶음은 **되돌려 놓지 않는다.** 회신 자체가 안 되는 상황이라
      // 되돌려 봐야 같은 실패를 되풀이하고, 그러는 사이 서버는 이미 포기한다.
      else return
    }
  } finally {
    flushing = false
    if (outbox.length > 0 && running && gen === generation) scheduleFlush(gen)
  }
}

/* ── 서버와의 연결 ─────────────────────────────────────── */

/**
 * 서버로 한 번. **모든 브로커 요청에 이 앱의 id 가 실린다** — 인사·폴·회신·작별이 같은 줄을
 * 가리켜야 한다. 옛 서버는 이 헤더를 모르고 지나친다(그때는 사람 하나에 줄 하나다).
 */
async function post(path: string, body?: unknown, timeoutMs = 15_000): Promise<Response> {
  const s = state!
  return fetch(`${s.baseUrl}${path}`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${s.token}`,
      [BROKER_INSTANCE_HEADER]: instanceId,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(timeoutMs),
  })
}

async function hello(): Promise<void> {
  const res = await post('/api/broker/hello', { workdir: state!.workdirs[0], workdirs: state!.workdirs })
  if (!res.ok) throw new Error(res.status === 401 ? '세션이 만료되었습니다' : `서버가 연결을 거절했습니다 (${res.status})`)
}

/**
 * 폴만 한다. **실행은 기다리지 않는다.**
 *
 * 이 루프가 도는 한 서버의 `lastSeen` 은 최소 25초마다 갱신된다 — 그래서 사람이
 * 2분짜리 테스트를 돌려도 연결이 죽었다고 판정되지 않는다. 예전에는 그 판정이
 * 진행 중이던 명령을 전부 버렸고, 앱은 아무도 안 기다리는 결과를 들고 돌아왔다.
 *
 * 실패는 **소리 없이 지나가지 않는다** — `lastError` 에 남겨 화면이 이유를 말할 수 있게 한다.
 * 다만 한 번 실패했다고 끊지는 않는다. 노트북은 자고, 와이파이는 끊긴다.
 */
async function loop(mine: number): Promise<void> {
  let backoffMs = 1_000

  while (running && generation === mine) {
    try {
      const res = await post(`/api/broker/commands?wait=${POLL_WAIT_MS}`, undefined, POLL_TIMEOUT_MS)
      // 기다리는 동안 끊겼을 수 있다. `state` 를 만지기 전에 확인한다.
      if (!running || generation !== mine || !state) return

      if (res.status === 401) {
        // 토큰이 죽었다. 다시 붙는 것은 화면의 몫이다 — 여기서 되풀이해 봐야 401만 쌓인다.
        lastError = '세션이 만료되었습니다. 다시 로그인하세요.'
        running = false
        discardWork()
        // 띄워 둔 것도 내린다 — 끊긴 연결 뒤에서 개발 서버·MCP 프로세스가 주인 없이
        // 계속 돌면, 사람은 다시 로그인한 뒤 같은 포트가 «이미 쓰는 중» 인 것을 본다.
        stopLocal()
        return
      }
      if (!res.ok) throw new Error(`폴 실패 (${res.status})`)

      const receivedAt = Date.now()
      const parsed = parseBrokerCommands(await res.json())
      if (!parsed) throw new Error('서버 응답을 이해하지 못했습니다')

      // 서버가 우리를 잊었다 — 죽음 판정·작별 뒤의 폴이거나, 표를 메모리에 두던 옛 서버가
      // 재시작했다. 다시 인사한다. 손에 든 일은 **버린다**: 이 줄의 명령은 서버가 이미
      // 거뒀으므로(«연결을 끊었습니다»), 실행해 봐야 아무 데도 안 닿는다.
      if (parsed.reconnect) {
        discardWork()
        await hello()
        lastError = null
        backoffMs = 1_000
        continue
      }

      lastError = null
      backoffMs = 1_000

      // 모르는 명령은 **그 명령만** 실패로 돌려준다 — 같이 온 명령은 그대로 돈다.
      for (const r of parsed.rejected) enqueueResult(r, mine)
      if (parsed.dropped > 0) lastError = `서버가 보낸 명령 ${parsed.dropped}개를 읽지 못했습니다. 앱을 새로 받아야 할 수 있습니다`

      const commands = parsed.commands
      if (commands.length === 0) continue

      dispatch(commands, mine, receivedAt)
    } catch (e) {
      if (!running || generation !== mine) return
      lastError = e instanceof Error ? e.message : '연결 오류'
      await new Promise((r) => setTimeout(r, backoffMs))
      // 30초까지 물러선다 — 서버가 재시작 중일 수도, 노트북이 자다 깼을 수도 있다.
      backoffMs = Math.min(backoffMs * 2, 30_000)
    }
  }
}

/**
 * 승인한 폴더로 서버에 붙는다 — **이미 붙어 있으면 폴더를 «더한다».**
 *
 * 예전에는 무조건 끊고 다시 붙었다. 그래서 사람이 세션 B 를 열어 보기만 해도
 * 세션 A 의 폴더가 닫히고, A 에서 돌던 명령·띄워 둔 개발 서버·MCP 프로세스가
 * 전부 내려갔다. 화면이 말해 주는 것은 「승인 폴더가 바뀌었습니다」 한 줄이었다.
 *
 * 같은 서버·같은 사람이면 연결은 그대로 두고 목록에만 얹는다. 열려 있는 세션이
 * 몇 개든 각자의 저장소에서 같은 시간에 돈다.
 *
 * 첫 인사는 **기다린다** — 실패하면 화면이 「켜졌다」고 말하면 안 된다.
 * 그 뒤의 폴 루프는 배경에서 돈다.
 */
export async function connectBroker(baseUrl: string, token: string, workdir: string): Promise<{ workdir: string }> {
  const base = baseUrl.replace(/\/+$/, '')

  // ── 이미 붙어 있다: 폴더만 더한다 ──────────────────────
  if (running && state && state.baseUrl === base && state.token === token) {
    const before = state.workdirs
    // 다시 연 폴더는 맨 앞으로 — 목록이 넘칠 때 **가장 오래 안 쓴 것**부터 닫히게.
    const next = [workdir, ...before.filter((w) => !samePath(w, workdir))]
    const closed = next.slice(MAX_OPEN_WORKDIRS)
    state.workdirs = next.slice(0, MAX_OPEN_WORKDIRS)
    try {
      await hello()
    } catch (e) {
      // 알리지 못했으면 **되돌린다.** 서버가 모르는 폴더를 열어 두고 「켜졌다」고
      // 말하면, 그 세션은 이유 없이 「폴더를 안 열고 있습니다」만 듣는다.
      state.workdirs = before
      lastError = e instanceof Error ? e.message : '연결 실패'
      throw e
    }
    // 닫힌 폴더에서 띄워 둔 것은 **서버가 사실을 안 뒤에** 내린다 — 되돌릴 때
    // 프로세스만 죽어 있으면 「열려 있는데 개발 서버가 사라졌다」가 된다.
    for (const gone of closed) stopIn(gone)
    lastError = null
    return { workdir }
  }

  // ── 처음 붙는다(또는 다른 서버·다른 사람) ──────────────
  disconnectBroker()
  state = { baseUrl: base, token, workdirs: [workdir] }
  running = true
  lastError = null
  const mine = ++generation

  try {
    await hello()
  } catch (e) {
    running = false
    state = null
    lastError = e instanceof Error ? e.message : '연결 실패'
    throw e
  }

  void loop(mine)
  return { workdir }
}

/** 이 앱이 띄워 둔 것 전부를 내린다 — 개발 서버·감시 모드, 그리고 MCP 프로세스. */
function stopLocal(): void {
  for (const [, rec] of live) {
    if (rec.exitCode === null) { try { rec.child.kill('SIGTERM') } catch { /* 이미 죽었으면 그만 */ } }
  }
  live.clear()
  // MCP 프로세스도 같은 이유로 내린다 — 연결이 끊겼는데 MCP 프로세스만 살아 있을 이유가 없다.
  mcpStopAll()
}

/** 한 폴더에서 띄워 둔 것만 내린다 — 옆 폴더의 개발 서버는 그대로 돈다. */
function stopIn(root: string): void {
  for (const [pid, rec] of live) {
    if (!samePath(rec.root, root)) continue
    if (rec.exitCode === null) { try { rec.child.kill('SIGTERM') } catch { /* 이미 죽었으면 그만 */ } }
    live.delete(pid)
  }
}

/** 연결을 끊는다. 서버가 기다리던 명령을 타임아웃까지 끌지 않도록 **작별을 알린다.** */
export function disconnectBroker(): void {
  const bye = state && running ? post('/api/broker/bye', undefined, 3_000).catch(() => undefined) : null
  void bye
  running = false
  generation += 1
  state = null
  lastError = null

  // 줄에 선 일과 못 보낸 결과를 버린다 — 승인 폴더가 닫혔는데 그 안에서
  // 뒤늦게 쓰기가 도는 건 사람이 허락한 일이 아니다.
  discardWork()

  // 띄워 둔 것은 같이 내린다 — 승인해 준 폴더가 닫혔는데 그 안에서 뭔가 계속 도는 건 곤란하다.
  stopLocal()
}

export function getBrokerStatus(): { running: boolean; workdir: string | null; workdirs: string[]; error: string | null } {
  return { running, workdir: state?.workdirs[0] ?? null, workdirs: state?.workdirs ?? [], error: lastError }
}
