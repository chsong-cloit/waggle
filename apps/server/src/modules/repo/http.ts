import type { HostHttp } from './host.js'
import type { HostWriteHttp } from './host-write.js'

/**
 * 호스트의 답을 **사람이 읽을 사유**로 — 그리고 어댑터가 쓰는 길(`HostHttp`)을 만든다.
 *
 * 실제로 소켓을 여는 것은 `egress-get.ts` 다(주소 검사가 거기 있다). 여기는 그 위의 얇은 층이다:
 * 주소를 잇고, 2xx 가 아니면 사유로 던지고, 본문을 JSON 으로 읽는다. 던진 문장이 설정 화면의 연결 줄에 그대로 뜬다.
 *
 * ⚠ 런타임 import 가 없다 — 단위 시험(`repo-http.unit.ts`)이 가짜 `RawGet` 을 끼워 이 파일을 바로 읽는다.
 */

/** 호스트가 거절했거나 닿지 못했다 — `message` 가 화면에 그대로 뜬다. */
export class RepoHostError extends Error {
  readonly status: number | null
  constructor(message: string, status: number | null = null) {
    super(message)
    this.status = status
  }
}

export interface RawReply {
  status: number
  headers: Record<string, string | string[] | undefined>
  body: string
}

/** 한 번의 GET — 실제 것은 `egress-get.ts` 의 `guardedGet`, 시험은 가짜를 끼운다. */
export type RawGet = (url: string, headers: Record<string, string>, timeoutMs: number) => Promise<RawReply>

/** 상태 코드 → 사람이 읽을 사유. 무엇을 고쳐야 하는지까지 말한다. */
export function refusal(status: number, headers: RawReply['headers']): string {
  // GitHub 은 호출 한도를 넘으면 403 을 준다 — «권한이 없다» 로 읽히면 토큰을 다시 만들게 된다
  if ((status === 403 || status === 429) && (headers['x-ratelimit-remaining'] === '0' || status === 429)) {
    return '저장소 호스트의 호출 한도를 넘었습니다. 조금 뒤에 다시 맞춥니다.'
  }
  if (status === 401) return '저장소가 토큰을 받아 주지 않았습니다(401): 토큰을 확인하세요.'
  if (status === 403) return '저장소가 읽기를 거절했습니다(403): 토큰에 이 저장소를 읽을 권한이 있는지 확인하세요.'
  if (status === 404) return '저장소를 찾지 못했습니다(404): 이름과 토큰의 범위를 확인하세요.'
  if (status >= 300 && status < 400) return `저장소가 다른 주소로 넘겼습니다(${status}): 주소를 확인하세요.`
  return `저장소가 요청을 처리하지 못했습니다(${status}).`
}

/**
 * 어댑터가 쓰는 길 하나를 만든다 — 주소 머리와 인증 머리를 쥐고 있다.
 *
 * `baseUrl` 에 길이 붙어 있을 수 있다(GitHub Enterprise Server 의 `/api/v3`). 끝의 `/` 만 떼고 그대로 잇는다.
 */
export function hostHttp(baseUrl: string, headers: Record<string, string>, timeoutMs: number, get: RawGet): HostHttp {
  const base = baseUrl.replace(/\/+$/, '')
  return {
    async get(path, query, opts) {
      const qs = query && Object.keys(query).length > 0
        ? `?${new URLSearchParams(Object.entries(query).map(([k, v]): [string, string] => [k, String(v)])).toString()}`
        : ''
      const reply = await get(`${base}${path}${qs}`, opts?.headers ? { ...headers, ...opts.headers } : headers, timeoutMs)
      if (reply.status < 200 || reply.status >= 300) {
        if (opts?.optional && (reply.status === 403 || reply.status === 404)) return null
        throw new RepoHostError(refusal(reply.status, reply.headers), reply.status)
      }
      try {
        return JSON.parse(reply.body) as unknown
      } catch {
        throw new RepoHostError('저장소의 답을 읽지 못했습니다. 주소가 API 를 가리키는지 확인하세요.', reply.status)
      }
    },
  }
}

/* ── 쓰기 (T-20 — 「AI에게 맡기기」 만 쓴다) ─────────────────── */

/** 한 번의 쓰기 — 실제 것은 `egress-send.ts` 의 `guardedSend`, 시험은 가짜를 끼운다. */
export type RawSend = (method: 'POST' | 'PATCH', url: string, headers: Record<string, string>, body: string, timeoutMs: number) => Promise<RawReply>

/** 호스트가 본문에 적어 준 말 — GitHub 은 `message`, GitLab 은 `message` 나 `error`. 없으면 빈 글. */
function hostSaid(body: string): string {
  try {
    const parsed = JSON.parse(body) as Record<string, unknown>
    const said = parsed.message ?? parsed.error
    const line = typeof said === 'string' ? said : said ? JSON.stringify(said) : ''
    return line.replace(/\s+/g, ' ').trim().slice(0, 200)
  } catch {
    return ''
  }
}

/** 쓰기를 거절한 사유 — 무엇을 고쳐야 하는지까지 말한다. 맡김 줄에 그대로 뜬다. */
export function writeRefusal(status: number, headers: RawReply['headers'], body: string): string {
  if ((status === 403 || status === 429) && (headers['x-ratelimit-remaining'] === '0' || status === 429)) {
    return '저장소 호스트의 호출 한도를 넘었습니다. 조금 뒤에 다시 해 보세요.'
  }
  if (status === 401) return '저장소가 쓰기 토큰을 받아 주지 않았습니다(401): 토큰을 확인하세요.'
  if (status === 403) return '저장소가 쓰기를 거절했습니다(403): 쓰기 토큰에 브랜치를 올리고 PR 을 열 권한이 있는지 확인하세요.'
  if (status === 404) return '저장소를 찾지 못했습니다(404): 쓰기 토큰의 범위에 이 저장소가 들어 있는지 확인하세요.'
  const said = hostSaid(body)
  return said ? `저장소가 받지 않았습니다(${status}): ${said}` : `저장소가 받지 않았습니다(${status}).`
}

/** 쓰는 어댑터의 길 — 읽기와 쓰기를 같은 주소 머리 · 같은 인증 머리로 부른다. */
export function hostWriteHttp(
  baseUrl: string, headers: Record<string, string>, timeoutMs: number, get: RawGet, send: RawSend,
): HostWriteHttp {
  const base = baseUrl.replace(/\/+$/, '')
  const parse = (reply: RawReply): unknown => {
    if (reply.status < 200 || reply.status >= 300) {
      throw new RepoHostError(writeRefusal(reply.status, reply.headers, reply.body), reply.status)
    }
    if (!reply.body.trim()) return null
    try {
      return JSON.parse(reply.body) as unknown
    } catch {
      throw new RepoHostError('저장소의 답을 읽지 못했습니다. 주소가 API 를 가리키는지 확인하세요.', reply.status)
    }
  }
  return {
    async get(path, query) {
      const qs = query && Object.keys(query).length > 0
        ? `?${new URLSearchParams(Object.entries(query).map(([k, v]): [string, string] => [k, String(v)])).toString()}`
        : ''
      return parse(await get(`${base}${path}${qs}`, headers, timeoutMs))
    },
    async send(method, path, body) {
      return parse(await send(method, `${base}${path}`, headers, JSON.stringify(body), timeoutMs))
    },
  }
}
