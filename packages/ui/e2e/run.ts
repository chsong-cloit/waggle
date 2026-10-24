/**
 * UI E2E 실행기 — `pnpm test:ui` · `pnpm --filter @waggle/ui test:ui:frozen` 이 부른다.
 *
 *   node e2e/run.ts [파일·옵션…]            개발 서버(5275)로 — 떠 있으면 쓰고, 없으면 띄웠다가 끝나면 내린다
 *   node e2e/run.ts --frozen [파일·옵션…]   작업 트리를 빌드해 preview 로 띄운 «얼린» 화면으로 — 끝나면 내리고 지운다
 *
 * 하는 일
 *  1. 걸리는 시험을 먼저 센다(`--list --reporter=json`) — 어느 단계에 시험이 있는지 알아야 빈 단계를 건너뛰고,
 *     전역 시험이 없는 실행이 전역 잠금을 기다리지 않는다.
 *  2. ui 단계: `playwright test --project=ui <같은 인자>` (setup 이 dependency 로 앞에 돈다)
 *  3. global 단계: 전역 잠금(`global-lock.ts`)을 쥐고 `playwright test --project=global <같은 인자>`.
 *     ui 단계가 실패해도 돈다(예전 teardown 의 뜻). 사용자가 Ctrl-C 로 멈췄으면 돌지 않는다.
 *  4. 두 단계의 blob 을 html 보고서 하나로 합친다 → `e2e/.report/<실행 id>/`.
 *  종료 코드는 처음으로 0 이 아니었던 단계의 것이다.
 *
 * 그대로 넘기는 경우: `--ui` · `--help` 는 playwright 를 한 번 그대로 부른다. `--list` 는 두 단계를 한 번에 나열만 한다.
 * `--project=…` 를 주면 그 프로젝트의 단계만 돈다. `--no-deps` 는 두 단계에 그대로 간다(setup 을 건너뛴다).
 *
 * ⚠ node 의 타입 지우기로 바로 돈다(node 22.18+) — enum·매개변수 속성 같은 «지울 수 없는» 문법을 쓰지 않는다.
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { createServer } from 'node:net'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { acquireGlobalLock, describeOwner, type HeldLock } from './global-lock.ts'

const E2E_DIR = fileURLToPath(new URL('.', import.meta.url))
const UI_DIR = fileURLToPath(new URL('..', import.meta.url))
const CONFIG = join(E2E_DIR, 'playwright.config.ts')
const require = createRequire(join(UI_DIR, 'package.json'))
const PW_CLI = require.resolve('@playwright/test/cli')
const VITE_BIN = join(dirname(require.resolve('vite/package.json')), 'bin', 'vite.js')

const DEV_PORT = 5275
const API = process.env.WAGGLE_E2E_API ?? 'http://localhost:53000'
const API_PORT = new URL(API).port || '80'
/** 결과·보고서·얼린 빌드를 이만큼 지난 것은 실행 때마다 치운다. */
const KEEP_MS = 24 * 3600_000

const log = (s: string) => console.log(`\x1b[36m[test:ui]\x1b[0m ${s}`)

/* ── 인자 ─────────────────────────────────────────────────────────────── */

const raw = process.argv.slice(2)
const frozen = raw.includes('--frozen')
const args: string[] = []
const userProjects: string[] = []
for (let i = 0; i < raw.length; i++) {
  const a = raw[i]
  if (a === '--frozen') continue
  if (a === '--project') { userProjects.push(raw[++i] ?? ''); continue }
  if (a.startsWith('--project=')) { userProjects.push(a.slice('--project='.length)); continue }
  args.push(a)
}
const has = (flag: string) => args.some((a) => a === flag || a.startsWith(`${flag}=`))
const passthrough = has('--ui') || has('--help') || args.includes('-h')
const listOnly = has('--list')
const phases = (['ui', 'global'] as const).filter((p) => userProjects.length === 0 || userProjects.includes(p))

/* ── 실행 id · 폴더 ───────────────────────────────────────────────────── */

const RUN_ID = process.env.WAGGLE_E2E_RUN_ID
  || `${new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15)}-${process.pid}`
const RESULTS = process.env.WAGGLE_E2E_RESULTS ?? join(E2E_DIR, '.results', RUN_ID)
const REPORT = process.env.WAGGLE_E2E_REPORT ?? join(E2E_DIR, '.report', RUN_ID)
const BLOB = join(RESULTS, '.blob')
const baseEnv: NodeJS.ProcessEnv = { ...process.env, WAGGLE_E2E_RUN_ID: RUN_ID, WAGGLE_E2E_RESULTS: RESULTS, WAGGLE_E2E_REPORT: REPORT }

/** 하루 지난 실행 폴더를 치운다 — 실행마다 폴더가 하나씩 생기므로. 도는 중인 실행은 그렇게 오래되지 않았다. */
function prune(dir: string): void {
  if (!existsSync(dir)) return
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    try {
      if (Date.now() - statSync(p).mtimeMs > KEEP_MS) rmSync(p, { recursive: true, force: true })
    } catch { /* 그사이 치워졌다 */ }
  }
}

/* ── 자식 프로세스 ────────────────────────────────────────────────────── */

let current: ChildProcess | null = null
let interrupted = false
const servers: ChildProcess[] = []

function run(cmd: string, argv: string[], env: NodeJS.ProcessEnv, opts: { capture?: boolean; cwd?: string } = {}): Promise<{ code: number; out: string }> {
  return new Promise((resolve) => {
    const child = spawn(cmd, argv, { cwd: opts.cwd ?? UI_DIR, env, stdio: opts.capture ? ['ignore', 'pipe', 'inherit'] : 'inherit' })
    current = child
    let out = ''
    child.stdout?.on('data', (c) => (out += c))
    child.on('exit', (code, signal) => {
      current = null
      resolve({ code: code ?? (signal ? 130 : 1), out })
    })
  })
}

const playwright = (argv: string[], env: NodeJS.ProcessEnv, capture = false) =>
  run(process.execPath, [PW_CLI, 'test', '-c', CONFIG, ...argv], env, { capture })

// Ctrl-C 는 터미널이 자식에게도 보낸다 — 여기서는 다음 단계를 시작하지 않게만 한다. SIGTERM 은 자식에게 건넨다.
process.on('SIGINT', () => { interrupted = true })
process.on('SIGTERM', () => { interrupted = true; current?.kill('SIGTERM') })

function stopServers(): void {
  for (const s of servers) if (s.exitCode === null) s.kill('SIGTERM')
}
process.on('exit', stopServers)

/* ── 화면 서버 ────────────────────────────────────────────────────────── */

async function reachable(port: number): Promise<boolean> {
  try {
    const r = await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(2_000) })
    return r.status < 500
  } catch {
    return false
  }
}

async function waitFor(port: number, child: ChildProcess, what: string, ms = 60_000): Promise<void> {
  const until = Date.now() + ms
  while (Date.now() < until) {
    if (child.exitCode !== null) throw new Error(`${what} 이(가) 뜨다가 끝났습니다 (종료 코드 ${child.exitCode})`)
    if (await reachable(port)) return
    await new Promise((r) => setTimeout(r, 300))
  }
  throw new Error(`${what} 이(가) ${ms / 1000}초 안에 :${port} 에 뜨지 않았습니다`)
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer()
    srv.once('error', reject)
    srv.listen(0, '127.0.0.1', () => {
      const port = (srv.address() as { port: number }).port
      srv.close(() => resolve(port))
    })
  })
}

function startVite(argv: string[], port: number): ChildProcess {
  const child = spawn(process.execPath, [VITE_BIN, ...argv], {
    cwd: UI_DIR,
    env: { ...process.env, API_PORT, UI_PORT: String(port) },
    stdio: ['ignore', 'ignore', 'inherit'],
  })
  servers.push(child)
  return child
}

/**
 * 시험이 볼 화면 서버의 포트.
 *  - `WAGGLE_E2E_UI_PORT` 를 줬으면 그대로(띄우지 않는다).
 *  - 얼린 빌드: 작업 트리를 빌드해(`e2e/.frozen/<실행 id>/`) 빈 포트에 preview 로 띄운다.
 *    실행 중에 누가 `src/` 를 고쳐도 이 화면은 바뀌지 않는다 — 개발 서버는 고칠 때마다 페이지를 새로 고친다.
 *  - 기본: 5275 에 떠 있으면 쓰고, 없으면 개발 서버를 띄운다(두 단계가 같은 서버를 쓴다 — 단계마다 차가운 서버를 기다리지 않게).
 */
async function uiPort(): Promise<{ port: number; cleanup: () => void }> {
  if (process.env.WAGGLE_E2E_UI_PORT) return { port: Number(process.env.WAGGLE_E2E_UI_PORT), cleanup: () => {} }

  if (frozen) {
    const frozenRoot = join(E2E_DIR, '.frozen')
    prune(frozenRoot)
    const out = join(frozenRoot, RUN_ID)
    log(`작업 트리를 빌드합니다 → ${out}`)
    log('  (contracts 는 지금 있는 packages/contracts/dist 를 쓴다 — 고쳤으면 먼저 pnpm build:contracts)')
    const built = await run(process.execPath, [VITE_BIN, 'build', '--outDir', out, '--emptyOutDir', '--logLevel', 'warn'], process.env)
    if (built.code !== 0) throw new Error(`빌드 실패 (종료 코드 ${built.code})`)
    const port = await freePort()
    const child = startVite(['preview', '--outDir', out, '--port', String(port), '--strictPort'], port)
    await waitFor(port, child, '얼린 빌드(vite preview)')
    log(`얼린 빌드를 :${port} 에 띄웠습니다 (API → :${API_PORT})`)
    return {
      port,
      cleanup: () => {
        if (child.exitCode === null) child.kill('SIGTERM')
        rmSync(out, { recursive: true, force: true })
      },
    }
  }

  if (await reachable(DEV_PORT)) {
    log(`:${DEV_PORT} 에 떠 있는 개발 서버를 씁니다 (E2E 스택을 보는지는 setup 이 확인한다)`)
    return { port: DEV_PORT, cleanup: () => {} }
  }
  const child = startVite(['--strictPort'], DEV_PORT)
  await waitFor(DEV_PORT, child, '개발 서버(vite)')
  log(`개발 서버를 :${DEV_PORT} 에 띄웠습니다 — 끝나면 내립니다`)
  return { port: DEV_PORT, cleanup: () => { if (child.exitCode === null) child.kill('SIGTERM') } }
}

/* ── 단계 ─────────────────────────────────────────────────────────────── */

/** 걸리는 시험 수 — 프로젝트별. `--list --reporter=json` 의 나무를 센다. */
async function countTests(env: NodeJS.ProcessEnv): Promise<Record<string, number> | null> {
  const listArgs = args.filter((a) => !a.startsWith('--reporter') && a !== '--list')
  const { out } = await playwright([...phases.map((p) => `--project=${p}`), ...listArgs, '--list', '--reporter=json'], env, true)
  let json: any
  try {
    json = JSON.parse(out.slice(out.indexOf('{')))
  } catch {
    return null
  }
  const counts: Record<string, number> = {}
  const walk = (suite: any) => {
    for (const spec of suite.specs ?? []) for (const t of spec.tests ?? []) counts[t.projectName] = (counts[t.projectName] ?? 0) + 1
    for (const s of suite.suites ?? []) walk(s)
  }
  for (const s of json.suites ?? []) walk(s)
  for (const e of json.errors ?? []) if (!/No tests found/i.test(e.message ?? '')) console.error(e.message)
  return counts
}

async function main(): Promise<number> {
  if (passthrough) return (await playwright([...userProjects.map((p) => `--project=${p}`), ...args], baseEnv)).code

  if (listOnly) {
    // 나열만 — 화면 서버가 필요 없다. 포트를 주면 설정이 webServer 를 두지 않는다.
    const env = { ...baseEnv, WAGGLE_E2E_UI_PORT: process.env.WAGGLE_E2E_UI_PORT ?? String(DEV_PORT) }
    return (await playwright([...phases.map((p) => `--project=${p}`), ...args], env)).code
  }

  prune(join(E2E_DIR, '.results'))
  prune(join(E2E_DIR, '.report'))

  // `--last-failed` 는 단계마다 지난 실행의 기록을 본다 — 실행마다 결과 폴더가 달라서 기록 파일을 단계별로 고정한다.
  const lastRun = (phase: string) => process.env.PLAYWRIGHT_LAST_RUN_OUTPUT_FILE ?? join(E2E_DIR, '.results', `.last-run-${phase}.json`)
  const lastFailed = has('--last-failed')

  let todo: string[] = [...phases]
  if (!lastFailed) {
    const counts = await countTests({ ...baseEnv, WAGGLE_E2E_UI_PORT: process.env.WAGGLE_E2E_UI_PORT ?? String(DEV_PORT) })
    if (counts) {
      todo = phases.filter((p) => (counts[p] ?? 0) > 0)
      log(`걸린 시험 — ${phases.map((p) => `${p} ${counts[p] ?? 0}`).join(' · ')}`)
      if (todo.length === 0) {
        console.error('걸리는 시험이 없습니다 — 파일 이름·--grep 을 확인하세요.')
        return 1
      }
    }
  }

  const server = await uiPort()
  const env = { ...baseEnv, WAGGLE_E2E_UI_PORT: String(server.port) }
  let exit = 0
  try {
    for (const phase of todo) {
      if (interrupted) break
      let lock: HeldLock | null = null
      if (phase === 'global') {
        lock = await acquireGlobalLock({
          runId: RUN_ID,
          by: '실행기',
          onWait: (owner, waited) => log(`전역 시험 잠금을 기다립니다 (${Math.round(waited / 1000)}초) — ${describeOwner(owner)}`),
        })
        if (interrupted) { lock.release(); break }
      }
      try {
        log(`── ${phase} 단계 ──`)
        const phaseArgs = [`--project=${phase}`, ...args, ...(lastFailed ? ['--pass-with-no-tests'] : [])]
        const { code } = await playwright(phaseArgs, {
          ...env,
          WAGGLE_E2E_BLOB_DIR: join(BLOB, phase),
          PLAYWRIGHT_LAST_RUN_OUTPUT_FILE: lastRun(phase),
        })
        if (code !== 0 && exit === 0) exit = code
      } finally {
        lock?.release()
      }
    }
  } finally {
    server.cleanup()
  }

  // 단계마다 남긴 blob 을 보고서 하나로 — 사용자가 `--reporter` 를 줬으면 blob 이 없다.
  const blobs = existsSync(BLOB) ? readdirSync(BLOB).filter((p) => p !== 'all').map((p) => join(BLOB, p)).filter((p) => readdirSync(p).length) : []
  if (blobs.length) {
    const all = join(BLOB, 'all')
    mkdirSync(all, { recursive: true })
    // 단계마다 같은 이름(`report.zip`)으로 남는다 — 단계 이름을 붙여 옮긴다.
    for (const dir of blobs) for (const f of readdirSync(dir)) cpSync(join(dir, f), join(all, `${basename(dir)}-${f}`))
    const merged = await run(process.execPath, [PW_CLI, 'merge-reports', '--reporter', 'html', all], {
      ...process.env, PLAYWRIGHT_HTML_OUTPUT_DIR: REPORT, PLAYWRIGHT_HTML_OPEN: 'never',
    }, { capture: true })
    if (merged.code === 0) log(`보고서: pnpm --filter @waggle/ui exec playwright show-report ${REPORT.replace(UI_DIR, '')}`)
    else log(`보고서를 합치지 못했습니다 (종료 코드 ${merged.code}) — 단계별 blob 은 ${BLOB}`)
  }
  log(`결과(실패 trace·스크린샷): ${RESULTS.replace(UI_DIR, '')}`)
  return interrupted && exit === 0 ? 130 : exit
}

main().then(
  (code) => process.exit(code),
  (e) => {
    console.error(`[test:ui] ${e instanceof Error ? e.message : String(e)}`)
    stopServers()
    process.exit(1)
  },
)
