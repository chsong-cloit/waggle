import { createHmac, timingSafeEqual } from 'node:crypto'

/**
 * **오류 추적 도구가 보낸 것을 읽는다** — 서명을 보고, 도구마다 다른 모양을 한 모양으로 편다(DB 없음).
 *
 * 두 가지를 받는다:
 *  · Sentry 의 내부 통합(Internal Integration) 웹훅 — 머리 `Sentry-Hook-Resource` 가 무엇인지 말한다:
 *    `issue`(새 오류 묶음) · `event_alert`(알림 규칙이 걸림) · `error`(오류 한 건). 서명은 `Sentry-Hook-Signature` —
 *    받은 바이트의 HMAC-SHA256(16진수).
 *  · 직접 보내기 — `{ fingerprint, title, level?, message?, culprit?, environment?, url? }`.
 *    서명은 `x-waggle-signature: sha256=…`(GitHub 웹훅과 같은 모양).
 *
 * 같은 오류인지는 **도구가 정한 묶음**으로 본다(Sentry 의 issue id · 직접 보내기의 fingerprint). Waggle 이 메시지를
 * 견줘 묶지 않는다 — 오류를 묶는 일은 그 도구가 훨씬 잘한다.
 *
 * ⚠ 상대 경로 런타임 import 가 없다 — 단위 시험(`error-ingest.unit.ts`)이 이 파일을 바로 읽는다.
 */

export type Level = 'warning' | 'error' | 'fatal'
const RANK: Record<Level, number> = { warning: 1, error: 2, fatal: 3 }

/** 도구와 상관없는 오류 한 건. */
export interface ErrorEvent {
  /** 도구가 그 오류 묶음을 부르는 값 */
  externalId: string
  title: string
  level: Level
  culprit: string | null
  environment: string | null
  /** 도구에서 이 오류를 여는 주소 */
  url: string | null
  /** 오류 메시지 — 이슈의 설명에만 쓴다. 기록에는 싣지 않는다 */
  message: string | null
}

export type Headers = Record<string, string | string[] | undefined>

const header = (headers: Headers, name: string): string => {
  const v = headers[name]
  return (Array.isArray(v) ? v[0] : v) ?? ''
}
const bag = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})
const text = (v: unknown): string | null => {
  const s = typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : ''
  return s ? s : null
}
const web = (v: unknown): string | null => {
  const s = text(v)
  return s && /^https?:\/\//i.test(s) ? s.slice(0, 1000) : null
}

/** 도구가 부르는 수준 → 세 단계. 모르는 말은 `error` 로 본다(버리는 것보다 받는 편이 안전하다). */
export function levelOf(raw: unknown): Level | null {
  const s = String(raw ?? '').toLowerCase()
  if (s === 'fatal' || s === 'critical') return 'fatal'
  if (s === 'error' || s === '') return 'error'
  if (s === 'warning' || s === 'warn') return 'warning'
  // 알림·디버그는 오류가 아니다
  if (s === 'info' || s === 'debug' || s === 'log' || s === 'sample') return null
  return 'error'
}

export function atLeast(level: Level, min: string): boolean {
  return RANK[level] >= (RANK[min as Level] ?? RANK.error)
}

const same = (a: string, b: string): boolean => {
  const x = Buffer.from(a)
  const y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

/** 서명이 맞나 — **받은 바이트 그대로**에 대해 본다. */
export function verify(provider: string, headers: Headers, raw: Buffer, secret: string): boolean {
  const want = createHmac('sha256', secret).update(raw).digest('hex')
  if (provider === 'sentry') return same(header(headers, 'sentry-hook-signature'), want)
  const given = header(headers, 'x-waggle-signature')
  return given.startsWith('sha256=') && same(given, `sha256=${want}`)
}

/**
 * 받은 것 → 오류 한 건. **이슈로 세울 일이 아니면 `null`** — 도구가 보내는 다른 소식(해결됨 · 담당 바뀜 · 설치 확인),
 * 오류가 아닌 수준, 읽지 못한 본문.
 */
export function parse(provider: string, headers: Headers, body: unknown): ErrorEvent | null {
  return provider === 'sentry' ? parseSentry(headers, body) : parseGeneric(body)
}

function parseSentry(headers: Headers, body: unknown): ErrorEvent | null {
  const resource = header(headers, 'sentry-hook-resource')
  const payload = bag(body)
  const action = text(payload.action)
  const data = bag(payload.data)

  if (resource === 'issue') {
    // 새 묶음과 «다시 열림»(해결했는데 또 났다)만 본다 — 해결됨 · 담당 바뀜 · 보관은 Waggle 의 일이 아니다
    if (action !== 'created' && action !== 'unresolved') return null
    const issue = bag(data.issue)
    return build(issue.id, issue, bag(issue.metadata).value, issue.web_url ?? issue.permalink)
  }
  if (resource === 'event_alert' || resource === 'error') {
    const event = bag(resource === 'error' ? data.error : data.event)
    // 묶음 id 가 없으면 같은 오류를 알아볼 수 없다 — 사건 id 로는 올 때마다 새 이슈가 선다
    return build(event.issue_id ?? event.groupID, event, event.message ?? bag(event.metadata).value, event.web_url ?? event.issue_url)
  }
  return null
}

function build(id: unknown, src: Record<string, unknown>, message: unknown, url: unknown): ErrorEvent | null {
  const externalId = text(id)
  const level = levelOf(src.level)
  const title = text(src.title) ?? text(message)
  if (!externalId || !level || !title) return null
  return {
    externalId: externalId.slice(0, 200), title: title.slice(0, 300), level,
    culprit: text(src.culprit)?.slice(0, 300) ?? null,
    environment: text(src.environment)?.slice(0, 80) ?? null,
    url: web(url),
    message: text(message)?.slice(0, 4000) ?? null,
  }
}

function parseGeneric(body: unknown): ErrorEvent | null {
  const p = bag(body)
  return build(p.fingerprint, p, p.message, p.url)
}

const clip = (s: string, limit: number): string => {
  const flat = s.replace(/\s+/g, ' ').trim()
  return flat.length > limit ? `${flat.slice(0, limit - 1)}…` : flat
}

/**
 * 오류 한 건 → 세울 이슈의 제목과 설명.
 *
 * 설명의 첫 줄이 **어디서 온 이슈인지**를 말한다 — 사람이 쓴 이슈와 섞여 보이면 «누가 이걸 올렸지» 가 된다.
 * 메시지는 코드 블록에 넣는다(스택 트레이스의 `*` · `_` 가 글꼴로 읽히지 않게).
 */
export function issueDraft(e: ErrorEvent, sourceName: string): { title: string; description: string } {
  const lines = [
    `${sourceName} 이(가) 알린 오류로 만든 이슈입니다.`,
    '',
    `- 수준: ${e.level}`,
    ...(e.culprit ? [`- 위치: \`${e.culprit.replace(/`/g, "'")}\``] : []),
    ...(e.environment ? [`- 환경: ${e.environment}`] : []),
    ...(e.url ? [`- 원문: ${e.url}`] : []),
    ...(e.message && e.message !== e.title ? ['', '```', e.message.replace(/```/g, "'''").slice(0, 2000), '```'] : []),
  ]
  return { title: clip(e.title, 180), description: lines.join('\n') }
}
