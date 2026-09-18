/**
 * `stdio` MCP 서버 — **그 사람 컴퓨터에서 띄운다.**
 *
 * 개인이 등록하는 MCP 서버는 대개 `npx …` 같은 로컬 명령이다. 서버가 그걸 띄우면
 * ① 서버 컨테이너에 그 도구가 들어 있어야 하고 ② 그 사람의 브라우저·파일·사내망에
 * 서버가 닿아야 한다 — 둘 다 하지 않기로 한 것이다(A-14).
 *
 * ## 모양
 *
 * - 등록 하나(`key`)에 프로세스 **하나**. 세션이 몇이든 한 벌이다.
 * - 첫 호출에서 `initialize` + `notifications/initialized` 를 **여기서** 한다 —
 *   서버는 「이 도구 불러 줘」만 말한다.
 * - 줄 단위 JSON-RPC. 응답은 `id` 로 짝짓는다.
 * - 놀면 스스로 정리한다. 앱을 켜 두는 내내 붙잡고 있을 이유가 없다.
 */
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'

/** 한 번 부르고 이만큼 기다린다. 서버 쪽 총 예산(150초)보다 **작아야** 한다. */
const CALL_TIMEOUT_MS = 60_000
/** 이만큼 아무도 안 부르면 프로세스를 정리한다. */
const IDLE_MS = 10 * 60_000
/** 프로세스가 뱉는 오류 줄을 이만큼만 들고 있는다 — 실패했을 때 이유로 보여 준다. */
const STDERR_KEEP = 20

interface Live {
  child: ChildProcessWithoutNullStreams
  /** 보낸 요청 — 응답이 오면 짝지어 깨운다. */
  pending: Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>
  buffer: string
  stderr: string[]
  ready: Promise<void> | null
  lastUsed: number
  idle: NodeJS.Timeout
  /** 명령이 바뀌면 다시 띄운다 — 옛 프로세스에 새 설정으로 물어볼 수는 없다. */
  signature: string
}

const live = new Map<string, Live>()
let nextId = 1

export interface McpStdioCall {
  key: string
  command: string
  args: string[]
  env: Record<string, string>
  method: string
  params?: unknown
}

/** 한 번 부른다. 프로세스가 없으면 띄우고, 처음이면 핸드셰이크까지 한다. */
export async function mcpCall(a: McpStdioCall): Promise<unknown> {
  const signature = JSON.stringify([a.command, a.args, Object.keys(a.env).sort()])
  let slot = live.get(a.key)
  if (slot && slot.signature !== signature) {
    stop(a.key)
    slot = undefined
  }
  if (!slot) slot = start(a.key, a, signature)

  slot.lastUsed = Date.now()
  await handshake(slot, a)
  return send(slot, a.method, a.params)
}

/** 앱이 닫힐 때 — 띄운 것은 우리가 정리한다. */
export function mcpStopAll(): void {
  for (const key of [...live.keys()]) stop(key)
}

function start(key: string, a: McpStdioCall, signature: string): Live {
  const child = spawn(a.command, a.args, {
    // **작업 폴더 밖의 것을 상속하지 않는다.** 등록에 적힌 환경값과 PATH 만 준다 —
    // 앱이 들고 있는 다른 비밀이 남의 프로세스로 흘러가지 않게.
    env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', ...a.env },
    stdio: ['pipe', 'pipe', 'pipe'],
  }) as ChildProcessWithoutNullStreams

  const slot: Live = {
    child,
    pending: new Map(),
    buffer: '',
    stderr: [],
    ready: null,
    lastUsed: Date.now(),
    idle: setInterval(() => {
      if (Date.now() - slot.lastUsed > IDLE_MS) stop(key)
    }, 60_000),
    signature,
  }
  live.set(key, slot)

  child.stdout.setEncoding('utf8')
  child.stdout.on('data', (chunk: string) => {
    slot.buffer += chunk
    for (;;) {
      const nl = slot.buffer.indexOf('\n')
      if (nl === -1) break
      const line = slot.buffer.slice(0, nl).trim()
      slot.buffer = slot.buffer.slice(nl + 1)
      if (line) deliver(slot, line)
    }
  })
  child.stderr.setEncoding('utf8')
  child.stderr.on('data', (chunk: string) => {
    for (const line of String(chunk).split('\n')) {
      if (!line.trim()) continue
      slot.stderr.push(line.trim())
      if (slot.stderr.length > STDERR_KEEP) slot.stderr.shift()
    }
  })

  // **죽으면 기다리던 쪽을 깨운다.** 안 깨우면 「응답 없음」으로 60초를 버린다.
  const died = (why: string) => {
    const note = slot.stderr.length > 0 ? ` — ${slot.stderr.slice(-3).join(' / ')}` : ''
    for (const [, p] of slot.pending) {
      clearTimeout(p.timer)
      p.reject(new Error(`${why}${note}`))
    }
    slot.pending.clear()
    clearInterval(slot.idle)
    if (live.get(key) === slot) live.delete(key)
  }
  child.on('error', (e) => died(`도구를 띄우지 못했습니다 (${a.command}): ${e.message}`))
  child.on('exit', (code) => died(`도구가 끝났습니다 (${a.command}, 종료 코드 ${code ?? '?'})`))

  return slot
}

function deliver(slot: Live, line: string): void {
  let msg: { id?: number; result?: unknown; error?: { message?: string; code?: number } }
  try {
    msg = JSON.parse(line)
  } catch {
    // 규약을 안 지키는 서버가 로그를 stdout 에 섞어 뱉는다 — 응답이 아니면 버린다.
    return
  }
  if (typeof msg.id !== 'number') return // 서버가 보내는 알림
  const waiting = slot.pending.get(msg.id)
  if (!waiting) return
  slot.pending.delete(msg.id)
  clearTimeout(waiting.timer)
  // **오류를 결과처럼 돌려주지 않는다.** 부르는 쪽이 성공으로 읽으면 지어낸 답이 나온다.
  if (msg.error) waiting.reject(new Error(msg.error.message ?? `오류 ${msg.error.code}`))
  else waiting.resolve(msg.result ?? null)
}

function send(slot: Live, method: string, params: unknown, notification = false): Promise<unknown> {
  if (notification) {
    slot.child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method, params })}\n`)
    return Promise.resolve(null)
  }
  const id = nextId++
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      slot.pending.delete(id)
      reject(new Error(`도구가 ${CALL_TIMEOUT_MS / 1000}초 안에 답하지 않았습니다 (${method})`))
    }, CALL_TIMEOUT_MS)
    slot.pending.set(id, { resolve, reject, timer })
    slot.child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`)
  })
}

/** 규약이 요구하는 첫 인사. **한 프로세스에 한 번만** 한다. */
function handshake(slot: Live, a: McpStdioCall): Promise<void> {
  if (!slot.ready) {
    slot.ready = (async () => {
      await send(slot, 'initialize', {
        protocolVersion: '2025-06-18',
        capabilities: {},
        clientInfo: { name: 'waggle-desktop', version: '2.0' },
      })
      await send(slot, 'notifications/initialized', {}, true)
    })().catch((e) => {
      // 실패한 인사를 캐시하면 다시 띄울 때까지 영영 막힌다.
      slot.ready = null
      throw e
    })
  }
  void a
  return slot.ready
}

function stop(key: string): void {
  const slot = live.get(key)
  if (!slot) return
  live.delete(key)
  clearInterval(slot.idle)
  for (const [, p] of slot.pending) {
    clearTimeout(p.timer)
    p.reject(new Error('도구를 정리했습니다.'))
  }
  slot.pending.clear()
  slot.child.kill('SIGTERM')
  setTimeout(() => slot.child.kill('SIGKILL'), 3_000).unref?.()
}
