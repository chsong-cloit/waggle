import { request as httpRequest, type IncomingMessage } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { REPO_AGENTS, REPO_LOOKUP, guardedRequest, repoEgressProblem } from './egress-get.js'
import { RepoHostError, type RawSend } from './http.js'

/**
 * 코드 저장소 호스트에 **쓰는 길**과 소스를 **내려받는 길** — 「AI에게 맡기기」 만 쓴다(T-20).
 *
 * 읽는 길(`egress-get.ts`)과 같은 검사를 지난다: 링크 로컬 · 클라우드 메타데이터 · 루프백으로는 나가지 않고,
 * 그 판정은 소켓이 붙는 순간의 주소로 한다. 쓰는 방법은 POST 와 PATCH 둘뿐이다 — DELETE 와 PUT 은 이 길에 없다.
 */

/** 쓰기 하나 — 넘겨주는 주소(3xx)를 따라가지 않는다. 토큰이 실린 요청이 검사하지 않은 곳으로 가지 않게. */
export const guardedSend: RawSend = (method, url, headers, body, timeoutMs) => guardedRequest(method, url, headers, body, timeoutMs)

export interface Download {
  status: number
  headers: IncomingMessage['headers']
  /** 본문 — 받는 쪽이 흘려 읽는다. 다 읽거나 `destroy()` 해야 소켓이 풀린다 */
  stream: IncomingMessage
}

/**
 * 소스의 보관 파일을 **흘려** 받는다 — 통째로 메모리에 올리지 않는다.
 *
 * **넘겨주는 주소를 한 번 따라간다.** GitHub 은 보관 파일을 다른 호스트의 서명된 주소로 넘긴다(302).
 * 따라갈 때는 **인증 머리를 싣지 않는다** — 그 주소는 그것만으로 열리고, 토큰은 처음 물은 호스트에만 간다.
 * 넘겨받은 주소도 같은 검사를 지난다.
 */
export async function guardedDownload(url: string, headers: Record<string, string>, timeoutMs: number): Promise<Download> {
  const first = await open(url, headers, timeoutMs)
  if (first.status < 300 || first.status >= 400) return first
  first.stream.resume()
  const next = first.headers.location
  if (!next) throw new RepoHostError(`저장소가 다른 주소로 넘겼는데 주소가 없습니다(${first.status}).`)
  const second = await open(new URL(next, url).toString(), { accept: headers.accept ?? '*/*' }, timeoutMs)
  if (second.status >= 300 && second.status < 400) {
    second.stream.resume()
    throw new RepoHostError(`저장소가 다른 주소로 거듭 넘겼습니다(${second.status}).`)
  }
  return second
}

function open(url: string, headers: Record<string, string>, timeoutMs: number): Promise<Download> {
  let target: URL
  try {
    target = new URL(url)
  } catch {
    return Promise.reject(new RepoHostError('주소를 읽지 못했습니다.'))
  }
  if (target.protocol !== 'http:' && target.protocol !== 'https:') {
    return Promise.reject(new RepoHostError('http, https 주소만 부릅니다.'))
  }
  const blocked = repoEgressProblem(target.hostname)
  if (blocked) return Promise.reject(new RepoHostError(blocked))
  const send = target.protocol === 'https:' ? httpsRequest : httpRequest

  return new Promise<Download>((resolve, reject) => {
    let failure: Error | null = null
    const req = send(target, {
      method: 'GET',
      agent: REPO_AGENTS[target.protocol as 'http:' | 'https:'],
      lookup: REPO_LOOKUP,
      headers,
    }, (res) => {
      clearTimeout(timer)
      resolve({ status: res.statusCode ?? 0, headers: res.headers, stream: res })
    })
    // 머리가 오기까지의 상한이다 — 본문을 받는 동안의 상한은 받는 쪽이 건다
    const timer = setTimeout(() => {
      failure = new RepoHostError(`${Math.round(timeoutMs / 1000)}초 안에 답하지 않았습니다.`)
      req.destroy(failure)
    }, timeoutMs)
    req.on('error', (e) => {
      clearTimeout(timer)
      reject(failure ?? new RepoHostError(`저장소 호스트에 닿지 못했습니다. ${e instanceof Error ? e.message : String(e)}`))
    })
    req.end()
  })
}
