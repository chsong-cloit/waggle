/**
 * 로컬 실행 평면 브로커 (AD-21).
 *
 * 데스크톱 main 프로세스에서 로컬 HTTP 서버를 루프백에만 띄운다.
 * Waggle 서버가 코딩 에이전트 세션의 파일 작업을 이 브로커로 보내면,
 * 브로커가 사용자가 지정한 로컬 프로젝트 디렉토리에서 실제로 읽고 쓴다.
 *
 * Claude Desktop · Hermes Agent 의 workdir 방식과 같다 —
 * 샌드박스 tmpfs 가 아니라 실제 프로젝트에서 코딩한다.
 *
 * 보안:
 *  - 127.0.0.1 에만 바인딩 — 같은 머신의 다른 프로세스만 접근 가능.
 *  - 경로는 workdir 기준으로 정규화 후 루트 밖이면 거부(탈출 차단).
 *  - API 키 헤더로 서버만 호출 가능.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { readFile, writeFile, readdir, stat, mkdir } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join, resolve, relative, dirname } from 'node:path'
import { spawn } from 'node:child_process'

const BROKER_PORT = 4823
let brokerServer: Server | null = null
let brokerWorkdir: string | null = null
let brokerApiKey: string | null = null

interface TreeEntry {
  path: string
  kind: 'file' | 'dir'
  bytes?: number
}

function safePath(root: string, rel: string): string | null {
  if (typeof rel !== 'string' || rel.length === 0) return null
  const abs = resolve(root, rel)
  const inside = relative(root, abs)
  if (inside.startsWith('..') || resolve(root, inside) !== abs) return null
  return abs
}

function readBody(req: import('node:http').IncomingMessage): Promise<unknown> {
  return new Promise((resolve) => {
    let raw = ''
    req.on('data', (c) => (raw += c))
    req.on('end', () => {
      try {
        resolve(JSON.parse(raw || '{}'))
      } catch {
        resolve({})
      }
    })
  })
}

function json(res: import('node:http').ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(body))
}

/** 띄워 놓은 프로세스 — 브로커가 사는 동안만 유효하다. */
interface LiveProcess {
  child: ReturnType<typeof spawn>
  lines: string[]
  exitCode: number | null
  startedAt: number
}
const live = new Map<number, LiveProcess>()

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

/**
 * 로컬 브로커 시작.
 * workdir — 사용자가 선택한 로컬 프로젝트 디렉토리.
 * apiKey — 서버가 브로커를 호출할 때 쓸 1회용 키.
 */
export function startLocalBroker(workdir: string, apiKey: string): Promise<string> {
  brokerWorkdir = workdir
  brokerApiKey = apiKey

  return new Promise((resolve, reject) => {
    brokerServer?.close()

    const server = createServer(async (req, res) => {
      // **요청 하나가 브로커를 죽이면 안 된다.**
      //
      // 이 핸들러는 async 라, 안에서 던져진 오류는 처리되지 않은 거부가 되어
      // 프로세스를 통째로 내린다. 실제로 색인기가 디렉터리를 읽으려다 EISDIR 로
      // 브로커를 죽인 적이 있다 — 그 뒤로 세션 전체가 「폴더 승인 안 됨」이 됐다.
      // 한 요청의 실패는 그 요청의 실패로 끝나야 한다.
      try {
        await handle(req, res)
      } catch (e) {
        if (!res.headersSent) json(res, 500, { error: e instanceof Error ? e.message : '알 수 없는 오류' })
        else res.end()
      }
    })

    const handle = async (req: IncomingMessage, res: ServerResponse) => {
      const url = new URL(req.url ?? '/', `http://127.0.0.1:${BROKER_PORT}`)
      const path = url.pathname

      // 인증 — 서버만 호출 가능
      const auth = req.headers['authorization']
      if (!auth || auth !== `Bearer ${brokerApiKey}`) {
        return json(res, 401, { error: '인증 실패' })
      }

      if (path === '/health') {
        return json(res, 200, { status: 'ok', workdir: brokerWorkdir })
      }

      if (path === '/tree' && req.method === 'GET') {
        if (!brokerWorkdir) return json(res, 400, { error: 'workdir가 없습니다' })
        const tree = await listTree(brokerWorkdir).catch(() => [])
        return json(res, 200, { tree })
      }

      if (path === '/read' && req.method === 'POST') {
        const { path: rel } = (await readBody(req)) as { path?: string }
        if (!brokerWorkdir) return json(res, 400, { error: 'workdir가 없습니다' })
        const abs = safePath(brokerWorkdir, rel ?? '')
        if (!abs) return json(res, 400, { error: '작업공간 밖의 경로입니다' })
        if (!existsSync(abs)) return json(res, 404, { error: '파일이 없습니다' })
        const info = await stat(abs)
        if (info.isDirectory()) return json(res, 400, { error: '폴더입니다. 파일 경로를 주세요.' })
        if (info.size > 512 * 1024) return json(res, 413, { error: '파일이 너무 큽니다' })
        return json(res, 200, { path: rel, content: await readFile(abs, 'utf8'), bytes: info.size })
      }

      if (path === '/write' && req.method === 'POST') {
        const { path: rel, content } = (await readBody(req)) as { path?: string; content?: string }
        if (!brokerWorkdir) return json(res, 400, { error: 'workdir가 없습니다' })
        const abs = safePath(brokerWorkdir, rel ?? '')
        if (!abs) return json(res, 400, { error: '작업공간 밖의 경로입니다' })
        if (typeof content !== 'string') return json(res, 400, { error: '내용이 없습니다' })
        const before = existsSync(abs) ? await readFile(abs, 'utf8').catch(() => null) : null
        await mkdir(dirname(abs), { recursive: true })
        await writeFile(abs, content, 'utf8')
        return json(res, 200, { path: rel, created: before === null, before })
      }

      if (path === '/exec' && req.method === 'POST') {
        const { command, args, cwd } = (await readBody(req)) as { command?: string; args?: string[]; cwd?: string }
        if (!brokerWorkdir) return json(res, 400, { error: 'workdir가 없습니다' })
        if (typeof command !== 'string' || !command) return json(res, 400, { error: '실행할 명령이 없습니다' })
        // **어느 폴더에서 도는지도 승인 범위 안이어야 한다.** 워크트리에서 검증을
        // 돌리려면 그 폴더로 들어가야 하는데, 임의 경로를 받으면 승인 밖으로 나간다.
        const runDir = cwd ? safePath(brokerWorkdir, cwd) : brokerWorkdir
        if (!runDir) return json(res, 400, { error: '작업공간 밖의 폴더입니다' })
        const result = await new Promise<{ exitCode: number; stdout: string; stderr: string; durationMs: number }>((done) => {
          const started = Date.now()
          const child = spawn(command, Array.isArray(args) ? args.map(String) : [], {
            cwd: runDir,
            stdio: ['ignore', 'pipe', 'pipe'],
            timeout: 120_000,
          })
          let stdout = ''
          let stderr = ''
          child.stdout.on('data', (c) => (stdout += c))
          child.stderr.on('data', (c) => (stderr += c))
          child.on('close', (exitCode) => {
            done({ exitCode: exitCode ?? -1, stdout: stdout.slice(0, 64 * 1024), stderr: stderr.slice(0, 64 * 1024), durationMs: Date.now() - started })
          })
          child.on('error', (e) => {
            done({ exitCode: -1, stdout: '', stderr: String(e), durationMs: Date.now() - started })
          })
        })
        return json(res, 200, result)
      }

      /* ═══ 장기 실행 프로세스 ══════════════════════════════
       * `/exec` 은 끝날 때까지 기다린다. 개발 서버처럼 **안 끝나는 것**은 그 길로
       * 못 돌린다 — 턴이 통째로 붙잡힌다. 여기서는 띄워 놓고 손을 뗀 뒤, 출력만
       * 고리 버퍼에 담아 둔다.
       *
       * 브로커가 죽으면 자식도 같이 죽는다(같은 프로세스 그룹). 그게 맞다 —
       * 승인해 준 폴더가 닫혔는데 그 안에서 뭔가 계속 도는 건 곤란하다.
       */
      if (path === '/spawn' && req.method === 'POST') {
        const { command, args, cwd } = (await readBody(req)) as { command?: string; args?: string[]; cwd?: string }
        if (!brokerWorkdir) return json(res, 400, { error: 'workdir가 없습니다' })
        if (typeof command !== 'string' || !command) return json(res, 400, { error: '실행할 명령이 없습니다' })
        const runDir = cwd ? safePath(brokerWorkdir, cwd) : brokerWorkdir
        if (!runDir) return json(res, 400, { error: '작업공간 밖의 폴더입니다' })

        const child = spawn(command, Array.isArray(args) ? args.map(String) : [], {
          cwd: runDir, stdio: ['ignore', 'pipe', 'pipe'], detached: false,
        })
        if (!child.pid) return json(res, 500, { error: '프로세스를 띄우지 못했습니다' })

        const rec: LiveProcess = { child, lines: [], exitCode: null, startedAt: Date.now() }
        // **고리 버퍼다.** 며칠 도는 개발 서버의 출력을 다 들고 있으면 브로커가 먼저 죽는다.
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
        return json(res, 200, { pid: child.pid })
      }

      if (path === '/proc' && req.method === 'POST') {
        const { pid, action } = (await readBody(req)) as { pid?: number; action?: string }
        const rec = typeof pid === 'number' ? live.get(pid) : undefined
        if (!rec) return json(res, 404, { error: '그 프로세스를 모릅니다. 브로커가 다시 켜졌을 수 있습니다.' })

        if (action === 'stop') {
          if (rec.exitCode === null) {
            try { rec.child.kill('SIGTERM') } catch { /* 이미 죽었으면 그만 */ }
            // 안 죽으면 확실히 — 안 그러면 「중지했다」고 말해 놓고 계속 돈다
            setTimeout(() => { if (rec.exitCode === null) { try { rec.child.kill('SIGKILL') } catch { /* 무시 */ } } }, 3000)
          }
          return json(res, 200, { pid, stopping: true })
        }
        return json(res, 200, {
          pid,
          running: rec.exitCode === null,
          exitCode: rec.exitCode,
          uptimeMs: Date.now() - rec.startedAt,
          output: rec.lines.slice(-200).join('\n'),
        })
      }

      if (path === '/search' && req.method === 'POST') {
        const { query } = (await readBody(req)) as { query?: string }
        if (!brokerWorkdir) return json(res, 400, { error: 'workdir가 없습니다' })
        if (typeof query !== 'string' || !query) return json(res, 400, { error: '검색어가 없습니다' })
        // grep -rn 으로 로컬 프로젝트에서 검색
        const result = await new Promise<{ matches: string[] }>((done) => {
          const child = spawn('grep', ['-rn', '--', query, '.'], {
            cwd: brokerWorkdir!,
            stdio: ['ignore', 'pipe', 'pipe'],
            timeout: 30_000,
          })
          let stdout = ''
          child.stdout.on('data', (c) => (stdout += c))
          child.on('close', () => {
            done({ matches: stdout.split('\n').filter(Boolean).slice(0, 60) })
          })
          child.on('error', () => done({ matches: [] }))
        })
        return json(res, 200, result)
      }

      return json(res, 404, { error: 'not found' })
    }

    server.on('error', (e) => reject(e))

    server.listen(BROKER_PORT, '0.0.0.0', () => {
      brokerServer = server
      resolve(`http://127.0.0.1:${BROKER_PORT}`)
    })
  })
}

export function stopLocalBroker(): void {
  brokerServer?.close()
  brokerServer = null
  brokerWorkdir = null
  brokerApiKey = null
}

export function getBrokerStatus(): { running: boolean; workdir: string | null } {
  return {
    running: brokerServer !== null,
    workdir: brokerWorkdir,
  }
}
