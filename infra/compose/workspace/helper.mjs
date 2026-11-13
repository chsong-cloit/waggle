/**
 * 작업 공간 하나의 **실행기** — 그 작업 공간의 계정(uid)으로 돈다.
 *
 * `server.mjs`(루트)가 작업 공간마다 하나씩 띄우고, 표준 입력으로 명령을 한 줄씩 준다.
 * 파일 읽기 · 쓰기 · 명령 실행이 전부 **이 프로세스 안에서** 일어난다 — 그래서 경계는 코드가 아니라
 * 커널이 쥔다: 다른 작업 공간의 폴더는 이 계정이 열 수 없고(0700), 서버의 환경값도 읽을 수 없다.
 * 심볼릭 링크로 밖을 가리켜도 열리지 않는다.
 *
 * 명령의 모양과 답의 모양은 데스크탑 앱(`apps/desktop/src/main/broker-agent.ts`)과 같다 — 서버의 에이전트는
 * 자기가 사람의 앱과 이야기하는지 서버 작업 공간과 이야기하는지 모른다.
 *
 * 한 줄 = `{ id, op, args, budgetMs }` → 한 줄 = `{ id, ok, data }` | `{ id, ok: false, error }`.
 */
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises'
import { dirname, join, relative, resolve } from 'node:path'
import { createInterface } from 'node:readline'

const ROOT = process.argv[2]
if (!ROOT) {
  process.stderr.write('작업 공간 경로가 없습니다\n')
  process.exit(2)
}

/* ── 상한 — 앱과 같은 값 ─────────────────────────────────── */
const EXEC_TIMEOUT_MS = 120_000
const CALL_TIMEOUT_MS = 150_000
const READ_BYTE_CAP = 512 * 1024
const IMAGE_BYTE_CAP = 4 * 1024 * 1024
const READ_MANY_CAP = 64
const SEARCH_TIMEOUT_MS = 30_000
const SEARCH_MAX_LINES = 60
const SEARCH_PER_FILE = 5
const SEARCH_LINE_CHARS = 240
const SEARCH_SKIP_DIRS = [
  'node_modules', '.git', 'dist', 'build', 'out', '.next', '.nuxt', '.turbo', '.cache', '.parcel-cache',
  'coverage', 'storybook-static', 'target', 'vendor', '.venv', 'venv', '__pycache__', '.pnpm-store',
]
const NO_INDEX = '서버 작업 공간에는 코드 색인이 없습니다. 검색과 파일 목록으로 찾으세요.'

function safePath(rel) {
  if (typeof rel !== 'string' || rel.length === 0) return null
  const abs = resolve(ROOT, rel)
  const inside = relative(ROOT, abs)
  if (inside.startsWith('..') || resolve(ROOT, inside) !== abs) return null
  return abs
}

async function listTree(dir = ROOT, depth = 0, acc = []) {
  if (depth > 6 || acc.length > 800) return acc
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.name === '.git' || entry.name === 'node_modules' || entry.name === '__pycache__' || entry.name === 'dist') continue
    const abs = join(dir, entry.name)
    const rel = relative(ROOT, abs)
    if (entry.isDirectory()) {
      acc.push({ path: rel, kind: 'dir' })
      await listTree(abs, depth + 1, acc)
    } else if (entry.isFile()) {
      const info = await stat(abs)
      acc.push({ path: rel, kind: 'file', bytes: info.size })
    }
  }
  return acc
}

async function readOne(path) {
  const abs = safePath(path)
  if (!abs) return { path, content: null, bytes: 0, error: '작업공간 밖의 경로입니다' }
  try {
    const info = await stat(abs)
    if (info.isDirectory()) return { path, content: null, bytes: 0, error: '폴더입니다. 파일 경로를 주세요.' }
    if (info.size > READ_BYTE_CAP) return { path, content: null, bytes: info.size, error: '파일이 너무 큽니다' }
    return { path, content: await readFile(abs, 'utf8'), bytes: info.size }
  } catch (e) {
    return { path, content: null, bytes: 0, error: e instanceof Error ? e.message : '읽을 수 없습니다' }
  }
}

function imageMime(path) {
  const ext = path.toLowerCase().split('.').pop() ?? ''
  return { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif' }[ext] ?? null
}

/** 모델이 돌리는 명령의 환경 — 이 프로세스가 받은 것 그대로다(서버가 비밀 값을 빼고 준다). */
const CHILD_ENV = { ...process.env, CI: '1' }

/** 띄워 둔 프로세스 — 실행기가 죽으면 같이 죽는다. */
const live = new Map()

function clipLine(text, query) {
  if (text.length <= SEARCH_LINE_CHARS) return text
  const at = Math.max(0, text.indexOf(query))
  const from = Math.max(0, Math.min(at - 80, text.length - SEARCH_LINE_CHARS))
  return `${from > 0 ? '…' : ''}${text.slice(from, from + SEARCH_LINE_CHARS)}${from + SEARCH_LINE_CHARS < text.length ? '…' : ''}`
}

function collectMatches(cmd, args, query) {
  return new Promise((done) => {
    const child = spawn(cmd, args, { cwd: ROOT, stdio: ['ignore', 'pipe', 'ignore'], timeout: SEARCH_TIMEOUT_MS, env: CHILD_ENV })
    const matches = []
    const perFile = new Map()
    let rest = ''
    let full = false
    let skipped = false
    const take = (line) => {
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
    child.stdout.on('data', (chunk) => {
      const lines = (rest + chunk).split('\n')
      rest = lines.pop() ?? ''
      for (const l of lines) take(l)
    })
    child.on('error', () => done(null))
    child.on('close', (code, signal) => {
      take(rest)
      if (!full && signal == null && code !== 0 && code !== 1) return done(null)
      done({ matches, truncated: full || skipped || (signal != null && !full) })
    })
  })
}

async function searchLines(query) {
  const viaGit = await collectMatches('git', ['grep', '-n', '-I', '--no-color', '--untracked', '--exclude-standard', '-e', query], query)
  if (viaGit) return viaGit
  const skip = SEARCH_SKIP_DIRS.map((d) => `--exclude-dir=${d}`)
  return (await collectMatches('grep', ['-rnI', ...skip, '-e', query, '.'], query)) ?? { matches: [], truncated: false }
}

class Refused extends Error {}
const bad = (message) => { throw new Refused(message) }

async function run(op, a, deadline) {
  switch (op) {
    case 'tree':
      return { tree: await listTree().catch(() => []) }

    case 'readImage': {
      const path = String(a.path ?? '')
      const abs = safePath(path)
      if (!abs) bad('작업공간 밖의 경로입니다')
      const mime = imageMime(path)
      if (!mime) bad('그림 형식이 아닙니다 (png, jpg, webp, gif 만)')
      const info = await stat(abs)
      if (info.isDirectory()) bad('폴더입니다. 파일 경로를 주세요.')
      if (info.size > IMAGE_BYTE_CAP) bad(`그림이 너무 큽니다 (${Math.round(info.size / 1024)}KB, 상한 ${IMAGE_BYTE_CAP / 1024}KB)`)
      const buf = await readFile(abs)
      return { path, mimeType: mime, base64: buf.toString('base64'), bytes: info.size }
    }

    case 'read': {
      const one = await readOne(String(a.path ?? ''))
      if (one.content === null) bad(one.error ?? '읽을 수 없습니다')
      return { path: one.path, content: one.content, bytes: one.bytes }
    }

    case 'readMany': {
      const paths = Array.isArray(a.paths) ? a.paths.map(String).slice(0, READ_MANY_CAP) : []
      if (paths.length === 0) bad('읽을 경로가 없습니다')
      return { files: await Promise.all(paths.map((p) => readOne(p))) }
    }

    case 'write': {
      const abs = safePath(String(a.path ?? ''))
      if (!abs) bad('작업공간 밖의 경로입니다')
      if (typeof a.content !== 'string') bad('내용이 없습니다')
      const before = existsSync(abs) ? await readFile(abs, 'utf8').catch(() => null) : null
      await mkdir(dirname(abs), { recursive: true })
      await writeFile(abs, a.content, 'utf8')
      return { path: a.path, created: before === null, before }
    }

    case 'exec': {
      const runDir = a.cwd ? safePath(String(a.cwd)) : ROOT
      if (!runDir) bad('작업공간 밖의 폴더입니다')
      if (typeof a.command !== 'string' || !a.command) bad('실행할 명령이 없습니다')
      const started = Date.now()
      const limit = Math.max(1_000, Math.min(EXEC_TIMEOUT_MS, deadline - started))
      return await new Promise((done) => {
        const child = spawn(a.command, Array.isArray(a.args) ? a.args.map(String) : [], {
          cwd: runDir, stdio: ['ignore', 'pipe', 'pipe'], timeout: limit, env: CHILD_ENV,
        })
        let stdout = ''
        let stderr = ''
        child.stdout.on('data', (c) => { if (stdout.length < 256 * 1024) stdout += c })
        child.stderr.on('data', (c) => { if (stderr.length < 256 * 1024) stderr += c })
        child.on('close', (exitCode, signal) => {
          const timedOut = signal !== null && Date.now() - started >= limit
          const note = timedOut ? `\n[waggle] ${Math.round(limit / 1000)}초를 넘겨 중단했습니다(${signal}). 끝난 것이 아닙니다.` : ''
          done({
            exitCode: exitCode ?? -1,
            stdout: stdout.slice(0, 64 * 1024),
            stderr: stderr.slice(0, 64 * 1024) + note,
            durationMs: Date.now() - started,
            timedOut,
          })
        })
        child.on('error', (e) => done({ exitCode: -1, stdout: '', stderr: String(e), durationMs: Date.now() - started, timedOut: false }))
      })
    }

    case 'spawn': {
      const runDir = a.cwd ? safePath(String(a.cwd)) : ROOT
      if (!runDir) bad('작업공간 밖의 폴더입니다')
      if (typeof a.command !== 'string' || !a.command) bad('실행할 명령이 없습니다')
      const child = spawn(a.command, Array.isArray(a.args) ? a.args.map(String) : [], {
        cwd: runDir, stdio: ['ignore', 'pipe', 'pipe'], detached: false, env: CHILD_ENV,
      })
      if (!child.pid) bad('프로세스를 띄우지 못했습니다')
      const rec = { child, lines: [], exitCode: null, startedAt: Date.now() }
      const push = (chunk) => {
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
      return { pid: child.pid }
    }

    case 'proc': {
      const pid = typeof a.pid === 'number' ? a.pid : -1
      const rec = live.get(pid)
      if (!rec) bad('그 프로세스를 모릅니다. 작업 공간이 다시 떴을 수 있습니다.')
      if (a.action === 'stop') {
        if (rec.exitCode === null) {
          try { rec.child.kill('SIGTERM') } catch { /* 이미 죽었으면 그만 */ }
          setTimeout(() => {
            if (rec.exitCode === null) { try { rec.child.kill('SIGKILL') } catch { /* 무시 */ } }
          }, 3000)
        }
        return { pid, stopping: true }
      }
      return {
        pid,
        running: rec.exitCode === null,
        exitCode: rec.exitCode,
        uptimeMs: Date.now() - rec.startedAt,
        output: rec.lines.slice(-200).join('\n'),
      }
    }

    case 'search': {
      if (typeof a.query !== 'string' || !a.query) bad('검색어가 없습니다')
      return searchLines(a.query)
    }

    /* 코드 색인은 앱에만 있다 — «없다» 를 앱이 꺼졌을 때와 같은 모양으로 답한다. */
    case 'indexBuild':
      return { workdir: ROOT, state: 'none', error: NO_INDEX }
    case 'indexStatus':
      return { workdir: ROOT, state: 'none' }
    case 'repoMap':
      return { state: 'none', files: [] }
    case 'symbols':
      return { symbols: [] }
    case 'impact':
      return { symbol: String(a.name ?? ''), definitions: [], usedBy: [], tests: [] }

    case 'mcp':
      bad('서버 작업 공간에서는 내 컴퓨터의 MCP 서버를 쓸 수 없습니다.')
    // eslint-disable-next-line no-fallthrough
    case 'browser':
      bad('서버 작업 공간에는 브라우저가 없습니다.')
    // eslint-disable-next-line no-fallthrough
    default:
      bad(`모르는 명령입니다. ${op}`)
  }
}

const out = (line) => process.stdout.write(`${JSON.stringify(line)}\n`)

createInterface({ input: process.stdin }).on('line', (raw) => {
  let msg
  try {
    msg = JSON.parse(raw)
  } catch {
    return
  }
  const deadline = Date.now() + (typeof msg.budgetMs === 'number' ? msg.budgetMs : CALL_TIMEOUT_MS)
  run(msg.op, msg.args && typeof msg.args === 'object' ? msg.args : {}, deadline)
    .then((data) => out({ id: msg.id, ok: true, data }))
    .catch((e) => out({ id: msg.id, ok: false, error: e instanceof Error ? e.message : '알 수 없는 오류' }))
})

// 서버가 줄을 닫으면(작업 공간을 지우거나 서버가 내려간다) 띄워 둔 것까지 같이 내린다.
process.stdin.on('end', () => {
  for (const rec of live.values()) { try { rec.child.kill('SIGKILL') } catch { /* 무시 */ } }
  process.exit(0)
})
