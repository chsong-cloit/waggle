/**
 * **채팅방에 올릴 한 줄** — 무엇을 보내고, 메신저마다 어떤 모양으로 보내나(DB·소켓 없음).
 *
 * 나가는 것은 이슈의 키 · 제목 · 상태(와 담당자 이름)뿐이다. 설명·코멘트·세션·개인 문서는 나가지 않는다 —
 * 채팅방은 Waggle 의 권한 범위 밖이라, 거기 올라간 글은 누가 볼지 Waggle 이 정하지 못한다.
 *
 * 메신저마다 받는 모양이 다르다:
 *  · Slack 수신 웹훅 — `{ text }`. 링크는 `<주소|글자>`, 굵게는 `*글자*`. `&` `<` `>` 는 바꿔 적는다.
 *  · Teams — 워크플로(Workflows) 웹훅은 적응형 카드(Adaptive Card)를 담은 메시지를 받는다.
 *    옛 커넥터(Office 365 Connector)는 `text` 를 읽으므로 같이 싣는다.
 *
 * ⚠ 런타임 import 가 없다 — 단위 시험(`messenger-message.unit.ts`)이 이 파일을 바로 읽는다.
 */

export type NewsKind = 'issue.created' | 'issue.transitioned' | 'issue.done'

/** 채팅방에 올릴 소식 하나 — 서비스가 DB 에서 읽어 이 모양으로 준다. */
export interface IssueNews {
  kind: NewsKind
  key: string
  title: string
  /** `epic` | `standard` | `subtask` */
  level: string
  /** 옮겨 가기 전 · 후의 상태 이름(프로젝트가 정한 이름 — 여기 적힌 리터럴이 없다) */
  from?: string | null
  to?: string | null
  assignee?: string | null
  /** 이슈로 가는 주소 — 서버가 자기 주소를 모르면(`APP_URL` 없음) `null` */
  url: string | null
}

/** 메신저와 상관없는 한 줄 — 머리말 · 이슈 · 덧붙임. */
export interface Line {
  /** 「새 이슈」 「완료」 「상태 이동」 */
  head: string
  /** 「WGL-142 로그인 오류」 */
  subject: string
  /** 「진행 중 → 완료 · 담당 김지원」 — 없으면 빈 글 */
  tail: string
  url: string | null
}

/**
 * 채팅방이 고른 일과 일어난 사건 → **무엇으로 올릴지.** 올리지 않으면 `null`.
 *
 * - 하위태스크는 올리지 않는다 — 이슈 하나를 쪼갠 조각마다 방이 울리면 아무도 안 본다.
 * - «완료» 범주로 옮겨졌으면 완료다. 완료와 상태 이동을 둘 다 골랐어도 한 줄만 올린다.
 * - 에픽은 상태가 없어 «새 에픽» 만 올라간다.
 */
export function pickNews(
  wanted: readonly string[],
  event: { kind: 'issue.created' | 'issue.transitioned'; toDone?: boolean },
  level: string,
): NewsKind | null {
  if (level === 'subtask') return null
  if (event.kind === 'issue.created') return wanted.includes('issue.created') ? 'issue.created' : null
  if (event.toDone && wanted.includes('issue.done')) return 'issue.done'
  return wanted.includes('issue.transitioned') ? 'issue.transitioned' : null
}

const clip = (text: string, limit: number): string => {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length > limit ? `${flat.slice(0, limit - 1)}…` : flat
}

export function lineOf(n: IssueNews): Line {
  const head = n.kind === 'issue.created' ? (n.level === 'epic' ? '새 에픽' : '새 이슈') : n.kind === 'issue.done' ? '완료' : '상태 이동'
  const parts: string[] = []
  if (n.kind !== 'issue.created' && n.to) parts.push(n.from ? `${n.from} → ${n.to}` : n.to)
  if (n.assignee) parts.push(`담당 ${n.assignee}`)
  return { head, subject: `${n.key} ${clip(n.title, 140)}`, tail: parts.join(' · '), url: n.url }
}

/** Slack 의 글자 규칙 — `&` `<` `>` 를 그대로 두면 링크·멘션으로 읽힌다. */
const slackEscape = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

export function slackBody(line: Line): { text: string } {
  const subject = line.url ? `<${line.url}|${slackEscape(line.subject)}>` : slackEscape(line.subject)
  return { text: `*${slackEscape(line.head)}* ${subject}${line.tail ? ` — ${slackEscape(line.tail)}` : ''}` }
}

export function teamsBody(line: Line): Record<string, unknown> {
  const plain = `${line.head} — ${line.subject}${line.tail ? ` — ${line.tail}` : ''}`
  return {
    type: 'message',
    // 옛 커넥터가 읽는 자리
    text: line.url ? `**${line.head}** [${line.subject}](${line.url})${line.tail ? ` — ${line.tail}` : ''}` : plain,
    attachments: [{
      contentType: 'application/vnd.microsoft.card.adaptive',
      content: {
        $schema: 'http://adaptivecards.io/schemas/adaptive-card.json',
        type: 'AdaptiveCard',
        version: '1.4',
        body: [
          { type: 'TextBlock', text: line.head, weight: 'Bolder', size: 'Small', isSubtle: true },
          { type: 'TextBlock', text: line.subject, wrap: true },
          ...(line.tail ? [{ type: 'TextBlock', text: line.tail, wrap: true, isSubtle: true, spacing: 'None' }] : []),
        ],
        ...(line.url ? { actions: [{ type: 'Action.OpenUrl', title: 'Waggle 에서 열기', url: line.url }] } : {}),
      },
    }],
  }
}

/** 메신저에 맞는 본문. 모르는 메신저는 Slack 모양이다(`{ text }` 는 가장 널리 받는다). */
export function bodyFor(provider: string, line: Line): Record<string, unknown> {
  return provider === 'teams' ? teamsBody(line) : slackBody(line)
}

/**
 * 사람이 쓴 여러 줄 글(스탠드업) — 머리말 한 줄 + 본문 그대로.
 * Slack 은 줄바꿈을 그대로 읽고, Teams 카드는 문단마다 글 덩이로 나눈다.
 */
export function noteBody(provider: string, head: string, text: string): Record<string, unknown> {
  const body = text.trim().slice(0, 3_000)
  if (provider !== 'teams') return { text: `*${slackEscape(head)}*\n${slackEscape(body)}` }
  return {
    type: 'message',
    text: `**${head}**\n\n${body}`,
    attachments: [{
      contentType: 'application/vnd.microsoft.card.adaptive',
      content: {
        $schema: 'http://adaptivecards.io/schemas/adaptive-card.json',
        type: 'AdaptiveCard',
        version: '1.4',
        body: [
          { type: 'TextBlock', text: head, weight: 'Bolder' },
          ...body.split(/\n{2,}/).map((p) => ({ type: 'TextBlock', text: p, wrap: true })),
        ],
      },
    }],
  }
}

/**
 * 목록에 보일 주소의 흔적 — 호스트와 끝 네 글자. **주소 전체는 비밀이다**(아는 사람은 그 방에 글을 올린다).
 */
export function urlHint(url: string): string {
  try {
    const u = new URL(url)
    const tail = (u.pathname + u.search).replace(/\/+$/, '')
    return `${u.host}/****${tail.slice(-4)}`
  } catch {
    return '****'
  }
}

/** 이슈로 가는 주소 — 화면은 해시 주소를 쓴다. */
export function issueUrl(appUrl: string | undefined, key: string): string | null {
  if (!appUrl) return null
  return `${appUrl.replace(/\/+$/, '')}/#/issue?key=${encodeURIComponent(key)}`
}
