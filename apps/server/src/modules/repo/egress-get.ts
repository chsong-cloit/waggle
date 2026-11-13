import { Agent as HttpAgent, request as httpRequest } from 'node:http'
import { Agent as HttpsAgent, request as httpsRequest } from 'node:https'
import { egressBlockReason, guardedLookup } from '../mcp/egress.js'
import { RepoHostError, type RawGet, type RawReply } from './http.js'

/**
 * 코드 저장소 호스트로 **나가는 길.** 읽기는 GET 한 가지다(A-17). 쓰기는 「AI에게 맡기기」 만 하고(T-20),
 * 그 길은 `egress-send.ts` 에 따로 있다 — 둘 다 아래 검사를 똑같이 지난다.
 *
 * 주소는 사람이 적는다(사내 GitLab · GitHub Enterprise Server). 그래서 MCP 서버를 부를 때와 같은 검사를 지난다:
 * 링크 로컬·클라우드 메타데이터·루프백으로는 나가지 않고, 그 판정은 **소켓이 붙는 순간의 주소**로 한다
 * (`mcp/egress.ts` 의 `guardedLookup` — DNS 리바인딩). 사내망은 그대로 간다.
 *
 * - **넘겨주는 주소(3xx)를 따라가지 않는다** — 토큰이 실린 요청이 검사하지 않은 곳으로 간다.
 * - 본문 크기에 상한을 둔다.
 */

/** 한 번의 답이 이보다 크면 읽다 만다 — 목록 한 쪽(100줄)은 이 안에 든다. */
const MAX_BODY = 8 * 1024 * 1024

/** 이 길 전용 연결 묶음 — 검사를 지나 붙은 소켓만 다시 쓴다(`mcp/egress.ts` 의 `AGENTS` 와 같은 이유). */
const AGENTS = { 'http:': new HttpAgent({ keepAlive: true }), 'https:': new HttpsAgent({ keepAlive: true }) }
const GUARDED = guardedLookup()

export const guardedGet: RawGet = (url, headers, timeoutMs) => guardedRequest('GET', url, headers, null, timeoutMs)

/**
 * 검사를 지나는 요청 하나 — 읽기(`guardedGet`)와 쓰기(`egress-send.ts` 의 `guardedSend`)가 같은 길을 쓴다.
 * 쓰기는 「AI에게 맡기기」 만 부른다(T-20). 여기서 바로 부르지 말 것 — 두 이름 가운데 하나로 부른다.
 */
export function guardedRequest(
  method: 'GET' | 'POST' | 'PATCH', url: string, headers: Record<string, string>, body: string | null, timeoutMs: number,
): Promise<RawReply> {
  let target: URL
  try {
    target = new URL(url)
  } catch {
    return Promise.reject(new RepoHostError('주소를 읽지 못했습니다.'))
  }
  if (target.protocol !== 'http:' && target.protocol !== 'https:') {
    return Promise.reject(new RepoHostError('http, https 주소만 부릅니다.'))
  }
  // 글자로 적은 IP · `localhost` 는 이름 풀기를 지나지 않는다 — 여기서 본다
  const blocked = repoEgressProblem(target.hostname)
  if (blocked) return Promise.reject(new RepoHostError(blocked))
  const send = target.protocol === 'https:' ? httpsRequest : httpRequest

  return new Promise<RawReply>((resolve, reject) => {
    let failure: Error | null = null
    const req = send(target, {
      method,
      agent: AGENTS[target.protocol as 'http:' | 'https:'],
      lookup: GUARDED,
      headers: body === null ? headers : { ...headers, 'content-type': 'application/json', 'content-length': String(Buffer.byteLength(body)) },
    }, (res) => {
      const chunks: Buffer[] = []
      let size = 0
      res.on('data', (c: Buffer) => {
        size += c.length
        if (size > MAX_BODY) {
          failure = new RepoHostError('저장소의 답이 너무 큽니다.')
          req.destroy(failure)
          return
        }
        chunks.push(c)
      })
      res.on('end', () => {
        clearTimeout(timer)
        resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') })
      })
      res.on('error', (e) => {
        clearTimeout(timer)
        reject(failure ?? e)
      })
    })
    const timer = setTimeout(() => {
      failure = new RepoHostError(`${Math.round(timeoutMs / 1000)}초 안에 답하지 않았습니다.`)
      req.destroy(failure)
    }, timeoutMs)
    req.on('error', (e) => {
      clearTimeout(timer)
      reject(failure ?? new RepoHostError(unreachable(e)))
    })
    req.end(body ?? undefined)
  })
}

/** 검사를 지나 붙는 연결 묶음과 이름 풀기 — 내려받기(`egress-send.ts`)가 같은 것을 쓴다. */
export const REPO_AGENTS = AGENTS
export const REPO_LOOKUP = GUARDED

/**
 * 등록 화면이 바로 말해 주려는 앞선 검사 — 글자로 적힌 주소만 본다. 이름이 막을 주소로 풀리는 경우는
 * 연결 단계가 막는다. MCP 의 문장은 «내 MCP 서버에 stdio 로» 를 권하므로 여기서는 저장소의 말로 바꾼다.
 */
export function repoEgressProblem(hostname: string): string | null {
  if (!egressBlockReason(hostname)) return null
  return '이 주소로는 나가지 않습니다. 서버 자신(localhost)이나 링크 로컬, 클라우드 메타데이터 주소입니다. 저장소 호스트의 주소를 적으세요.'
}

function unreachable(e: unknown): string {
  const code = (e as { code?: string })?.code
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return '저장소 호스트의 이름을 찾지 못했습니다. 주소를 확인하세요.'
  if (code === 'ECONNREFUSED') return '저장소 호스트가 연결을 받지 않았습니다. 주소와 포트를 확인하세요.'
  if (code === 'EGRESS_BLOCKED') return (e as Error).message
  return `저장소 호스트에 닿지 못했습니다. ${e instanceof Error ? e.message : String(e)}`
}

