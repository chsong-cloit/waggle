import { lookup as dnsLookup, type LookupAddress, type LookupAllOptions } from 'node:dns'
import { lookup } from 'node:dns/promises'
import { Agent as HttpAgent, request as httpRequest, type IncomingHttpHeaders } from 'node:http'
import { Agent as HttpsAgent, request as httpsRequest } from 'node:https'
import type { LookupFunction } from 'node:net'
import { isLinkLocalOrMetadata } from '@waggle/contracts'

/**
 * MCP 서버로 **나가는 길** — 이름이 어디로 풀리는가, 그리고 실제로 어디에 붙는가.
 *
 * 규약(`isLinkLocalOrMetadata`)은 글자로 적힌 주소만 본다. 그런데 `mcp.example` 이라는
 * 이름이 169.254.169.254 로 풀리게 해 두면 글자 검사는 그냥 지나간다. 그래서 이름을
 * 풀어서, **풀린 주소 중 하나라도** 링크 로컬·메타데이터면 나가지 않는다.
 *
 * 사내망·루프백은 그대로 간다 — MCP 서버는 대개 사내에 있다(A-18 의 이그레스 봉투 안).
 *
 * ## 왜 연결하는 순간에 보는가 (DNS 리바인딩)
 *
 * 예전에는 부르기 직전에 한 번 풀어 보고 `fetch` 에 맡겼다. 그런데 `fetch` 는 이름을
 * **다시** 푼다 — 처음엔 10.0.0.5 를, 두 번째엔 169.254.169.254 를 답하는 이름이면 검사는
 * 앞의 답을 보고 연결은 뒤의 답으로 간다. 그래서 화면에서 등록한 서버는 `guardedPost` 로
 * 부른다: 소켓이 붙을 주소를 고르는 `lookup` 자리에 끼어들어, **연결에 쓰일 바로 그 답**을
 * 본다. 검사한 답과 붙는 답이 같은 한 번의 풀기다.
 *
 * `egressProblem` 은 등록·고치기 화면이 422 로 바로 말해 주려고 남겨 둔 앞선 검사다 —
 * 막는 일은 연결 단계가 한다.
 */

const BLOCKED = '링크 로컬·클라우드 메타데이터 주소로는 나가지 않습니다.'

/** 등록 화면용 — 이름을 한 번 풀어 본다. 실제로 막는 것은 연결 단계(`guardedLookup`)다. */
export async function egressProblem(url: string): Promise<string | null> {
  let host: string
  try {
    host = new URL(url).hostname
  } catch {
    return '주소를 읽지 못했습니다.'
  }
  if (isLinkLocalOrMetadata(host)) return BLOCKED
  // 대괄호를 벗긴 IPv6 · 점 네 개 IPv4 는 이미 위에서 봤다 — 풀 이름이 아니다.
  const bare = host.replace(/^\[|\]$/g, '')
  if (/^[\d.]+$/.test(bare) || bare.includes(':')) return null
  try {
    return blockedAmong(await lookup(bare, { all: true })) ? BLOCKED : null
  } catch {
    // 못 풀었으면 여기서 판정하지 않는다 — 부를 때 같은 이유로 실패하고,
    // 그 이유(「주소를 찾을 수 없습니다」)가 사람에게 더 정확하다.
    return null
  }
}

/* ── 판정 · 주소 고르기 (순수) ─────────────────────────── */

/** 풀린 주소 중 막을 것 — 하나라도 있으면 그 주소를, 없으면 `null`. */
export function blockedAmong(addresses: readonly { address: string }[]): string | null {
  return addresses.find((a) => isLinkLocalOrMetadata(a.address))?.address ?? null
}

export type ConnectAnswer =
  | { ok: false; code: string; message: string }
  | { ok: true; all: LookupAddress[] }
  | { ok: true; address: string; family: number }

/**
 * 연결에 넘길 답. **하나라도 막을 주소가 섞이면 전부 거절한다** — 둘 중 하나만 걸러
 * 나머지로 붙게 두면, 어느 쪽으로 붙을지를 남(DNS 답의 순서)이 정한다.
 *
 * `all` 은 소켓이 묻는 꼴이다. 주소를 번갈아 시도하는 연결(Node 20+ 기본)은 목록을,
 * 아니면 첫 주소 하나를 받는다 — 순서는 DNS 가 준 그대로다(`dns.lookup` 과 같다).
 */
export function connectAnswer(hostname: string, addresses: readonly LookupAddress[], all: boolean): ConnectAnswer {
  const blocked = blockedAmong(addresses)
  if (blocked) return { ok: false, code: 'EGRESS_BLOCKED', message: `«${hostname}» 이 ${blocked} 로 풀립니다 — ${BLOCKED}` }
  const first = addresses[0]
  if (!first) return { ok: false, code: 'ENOTFOUND', message: `«${hostname}» 의 주소를 찾지 못했습니다.` }
  return all ? { ok: true, all: [...addresses] } : { ok: true, address: first.address, family: first.family }
}

/* ── 연결 단계 ─────────────────────────────────────────── */

/** 이름 풀기 — 시험에서 리바인딩하는 답을 끼워 넣는 자리다. 기본은 `dns.lookup`. */
export type Resolve = (
  hostname: string,
  options: LookupAllOptions,
  callback: (err: NodeJS.ErrnoException | null, addresses: LookupAddress[]) => void,
) => void

/**
 * 소켓이 붙을 주소를 고르는 자리에 끼어든다. 늘 **전부** 풀어서(`all`) 판정한 뒤, 소켓이
 * 물은 꼴로 돌려준다.
 *
 * IP 를 글자로 적은 주소는 소켓이 이 자리를 부르지 않는다 — 그래서 `guardedPost` 가
 * 글자 검사를 먼저 한다.
 */
export function guardedLookup(resolve: Resolve = dnsLookup): LookupFunction {
  return (hostname, options, callback) => {
    resolve(hostname, { ...options, all: true }, (err, addresses) => {
      if (err) return callback(err, '')
      const answer = connectAnswer(hostname, addresses ?? [], options.all === true)
      if (!answer.ok) return callback(Object.assign(new Error(answer.message), { code: answer.code }), '')
      if ('all' in answer) return callback(null, answer.all)
      callback(null, answer.address, answer.family)
    })
  }
}

const GUARDED = guardedLookup()

/**
 * 이 길 전용 연결 묶음. 전역 에이전트를 쓰면 **다른 코드가 검사 없이 붙인 소켓**을 같은
 * 호스트·포트라는 이유로 물려받을 수 있다. 여기 묶인 소켓은 전부 위의 검사를 지나 붙은
 * 것이라, 다시 쓰더라도 검사한 그 주소와 이야기한다.
 */
const AGENTS = { 'http:': new HttpAgent({ keepAlive: true }), 'https:': new HttpsAgent({ keepAlive: true }) }

export interface GuardedReply {
  status: number
  ok: boolean
  headers: Headers
  /** 본문 전부 — 시간 상한 안에서 읽는다. */
  text(): Promise<string>
  /** 읽지 않을 본문을 흘려보낸다 — 안 흘리면 연결이 시간 상한까지 묶인다. */
  release(): void
}

export interface GuardedPostInit {
  headers: Record<string, string>
  body: string
  /** 요청부터 본문 끝까지의 상한(`MCP_TIMEOUT_MS`). */
  timeoutMs: number
  /** 시험용 — 기본은 `dns.lookup` 을 감싼 것. */
  lookup?: LookupFunction
}

/**
 * 화면에서 등록한 MCP 서버로 POST 한 번 — **연결하는 순간의 주소**를 본다.
 *
 * `fetch` 대신 `node:http(s)` 를 쓰는 이유는 하나다: 연결 단계에 끼어들 자리(`lookup`)가
 * 거기 있다. `fetch`(undici)에서 같은 일을 하려면 디스패처가 필요한데, undici 는 직접
 * 의존성이 아니다.
 *
 * - **넘겨주는 주소를 따라가지 않는다.** 3xx 는 그대로 돌려준다 — 부르는 쪽이 말한다.
 * - 시간 상한 하나가 요청부터 본문 끝까지 덮는다(`AbortSignal.timeout` 과 같은 범위).
 */
export function guardedPost(url: string, init: GuardedPostInit): Promise<GuardedReply> {
  let target: URL
  try {
    target = new URL(url)
  } catch {
    return Promise.reject(new Error('주소를 읽지 못했습니다.'))
  }
  if (target.protocol !== 'http:' && target.protocol !== 'https:') {
    return Promise.reject(new Error('http · https 주소만 부릅니다.'))
  }
  // 글자로 적은 IP 는 이름 풀기를 지나지 않는다 — 여기서 본다.
  if (isLinkLocalOrMetadata(target.hostname)) return Promise.reject(new Error(BLOCKED))
  const send = target.protocol === 'https:' ? httpsRequest : httpRequest

  return new Promise<GuardedReply>((resolve, reject) => {
    let failure: Error | null = null
    const req = send(target, {
      method: 'POST',
      agent: AGENTS[target.protocol as 'http:' | 'https:'],
      lookup: init.lookup ?? GUARDED,
      // 길이는 우리가 정한다 — 등록 헤더가 덮으면 본문 경계가 어긋난다.
      headers: { ...init.headers, 'content-length': String(Buffer.byteLength(init.body)) },
    }, (res) => {
      let ended = false
      res.on('end', () => {
        ended = true
        clearTimeout(timer)
      })
      res.on('close', () => clearTimeout(timer))
      res.on('error', (e) => {
        failure ??= e
      })
      const status = res.statusCode ?? 0
      resolve({
        status,
        ok: status >= 200 && status < 300,
        headers: toHeaders(res.headers),
        text: () => new Promise<string>((done, fail) => {
          // 읽기 전에 이미 끊겼으면(시간 상한) 기다릴 사건이 오지 않는다.
          if (res.destroyed) return fail(failure ?? new Error('응답이 중간에 끊겼습니다.'))
          const chunks: Buffer[] = []
          res.on('data', (c: Buffer) => chunks.push(c))
          res.on('end', () => done(Buffer.concat(chunks).toString('utf8')))
          res.on('close', () => {
            if (!res.complete) fail(failure ?? new Error('응답이 중간에 끊겼습니다.'))
          })
        }),
        release: () => {
          if (!ended) res.resume()
        },
      })
    })
    const timer = setTimeout(() => {
      failure = new Error(`${init.timeoutMs / 1000}초 안에 답하지 않았습니다.`)
      req.destroy(failure)
    }, init.timeoutMs)
    req.on('error', (e) => {
      clearTimeout(timer)
      reject(failure ?? e)
    })
    req.end(init.body)
  })
}

/** 노드의 머리(소문자 · 값 또는 배열)를 웹 표준 `Headers` 로 — 부르는 쪽은 `get` 만 쓴다. */
function toHeaders(raw: IncomingHttpHeaders): Headers {
  const out = new Headers()
  for (const [name, value] of Object.entries(raw)) {
    if (value === undefined) continue
    for (const one of Array.isArray(value) ? value : [value]) out.append(name, one)
  }
  return out
}
