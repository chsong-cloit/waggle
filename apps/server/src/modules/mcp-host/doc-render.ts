/**
 * 바깥 AI 에게 돌려주는 **글 모양** — 팀 문서를 MCP 도구 결과로 옮긴다.
 *
 * 받는 쪽은 Claude Code · Cursor 같은 바깥 AI 다. 그쪽은 Waggle 의 규칙(팀 문서 · 개인 문서)을
 * 모른다. 그래서 문서 하나를 돌려줄 때마다 **지금 이 글이 무엇인지**를 머리에 적는다 — 팀이 함께
 * 보는 팀 문서인지, 한 사람만 보는 개인 문서인지. 그걸 안 적으면 바깥 AI 는 누군가의 초안을
 * 팀의 결정으로 읽고 코드를 짠다.
 *
 * JSON 대신 글로 준다 — 모델이 읽는 것이고, 표 모양의 JSON 은 같은 내용에 토큰을 더 쓴다.
 * 고칠 때 필요한 값(`id`·`version`)만 눈에 띄게 따로 적는다.
 *
 * 이 파일은 DB 도 SDK 도 모른다 — 단위 시험(`mcp-host.unit.ts`)이 그대로 부른다.
 */

export const STATE_LABEL: Readonly<Record<string, string>> = Object.freeze({
  personal: '개인 문서(나만 봄)',
  team: '팀 문서',
})

export interface DocListRow {
  id: string
  title: string
  state: string
  epic: string | null
  lastApprovedAt: Date | string | null
  /** 승인할 때 적어 둔 요약. 없으면 안 적는다. */
  summary?: string | null
  /** 찾았을 때 — 어디서 맞았나. */
  match?: { field: string; text: string } | null
}

const MATCH_LABEL: Readonly<Record<string, string>> = Object.freeze({
  title: '제목', summary: '요약', keywords: '핵심어', heading: '절 제목', body: '본문',
})

function day(at: Date | string | null): string | null {
  if (!at) return null
  const d = typeof at === 'string' ? new Date(at) : at
  return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10)
}

/** 목록·검색 결과 — 한 문서 한두 줄. 읽으려면 `read_doc` 에 id 를 준다. */
export function renderDocList(rows: DocListRow[], empty: string): string {
  if (rows.length === 0) return empty
  return rows
    .map((r) => {
      const meta = [
        STATE_LABEL[r.state] ?? r.state,
        r.epic ? `에픽 ${r.epic}` : '전체 공통',
        day(r.lastApprovedAt) ? `저장 ${day(r.lastApprovedAt)}` : null,
      ].filter(Boolean).join(' · ')
      const lines = [`- ${r.title} — ${meta} (id: ${r.id})`]
      if (r.match && r.match.field !== 'title') lines.push(`  ${MATCH_LABEL[r.match.field] ?? r.match.field}: ${r.match.text}`)
      else if (r.summary) lines.push(`  요약: ${r.summary.replace(/\s+/g, ' ').slice(0, 200)}`)
      return lines.join('\n')
    })
    .join('\n')
}

/** 문서 한 장 — 어느 판인지부터 적는다. */
export interface DocView {
  id: string
  title: string
  state: string
  epic: string | null
  /** 고칠 때 그대로 돌려줘야 하는 값 — 그사이 남이 고쳤으면 고치기가 거절된다. */
  version: number
  /** `approved` 팀에 나간 판(게시본) · `draft` 지금 본문. */
  which: 'approved' | 'draft'
  approvedAt: Date | string | null
  /** 팀에 나간 판과 지금 본문이 다른가 — 승인이 있던 때 남은 수정본. 다르면 그 사실을 적는다. */
  hasPendingEdit: boolean
  summary?: string | null
  keywords?: string | null
  /** 절 단위로 줄 때. 없으면 `body` 를 통째로. */
  sections?: Array<{ heading: string; body: string }>
  body?: string
  /** 절 이름으로 골랐는데 다른 절도 있을 때 — 무엇을 더 달라고 할 수 있는지. */
  otherSections?: string[]
}

export function renderDoc(d: DocView): string {
  const head = [
    `# ${d.title}`,
    `id: ${d.id} · version: ${d.version} · ${STATE_LABEL[d.state] ?? d.state} · ${d.epic ? `에픽 ${d.epic}` : '전체 공통'}`,
    d.which === 'approved'
      ? `이 글은 **팀 문서**입니다${day(d.approvedAt) ? `(${day(d.approvedAt)} 저장)` : ''}. 팀의 AI 가 근거로 읽는 판입니다.`
      : d.state === 'team'
        ? '이 글은 팀 문서의 **지금 본문**입니다.'
        : '이 글은 **개인 문서**입니다 — 쓴 사람만 봅니다. 팀의 결정으로 읽지 마세요.',
  ]
  // 승인이 있던 때 남은 수정본 — 팀에 나간 판과 본문이 다르다. 사람이 저장하면 맞춰진다.
  if (d.which === 'approved' && d.hasPendingEdit) head.push('팀에 나가지 않은 옛 수정본이 따로 있습니다(which: "draft").')
  if (d.summary) head.push(`요약: ${d.summary.replace(/\s+/g, ' ')}`)
  if (d.keywords) head.push(`핵심어: ${d.keywords}`)

  const body = d.sections
    ? d.sections.map((s) => `## ${s.heading}\n${s.body.trim()}`).join('\n\n')
    : (d.body ?? '').trim() || '(본문이 비어 있습니다)'
  const tail = d.otherSections && d.otherSections.length > 0
    ? `\n\n(다른 절: ${d.otherSections.join(' · ')})`
    : ''
  return `${head.join('\n')}\n\n---\n\n${body}${tail}`
}

/**
 * 서버 오류 → 바깥 AI 에게 할 말.
 *
 * Nest 예외는 `{ code, message }` 를 응답 몸통에 들고 있다. 그 `message` 가 사람이 읽을
 * 한국어 문장이다 — 예외 객체의 `message`(「Not Found Exception」)를 그대로 넘기면 모델은
 * 왜 안 됐는지 모르고 같은 호출을 되풀이한다.
 */
export function errorText(err: unknown): string {
  const res = (err as { getResponse?: () => unknown })?.getResponse?.()
  if (res && typeof res === 'object' && typeof (res as { message?: unknown }).message === 'string') {
    return (res as { message: string }).message
  }
  if (typeof res === 'string') return res
  return err instanceof Error ? err.message : String(err)
}

/**
 * 도구 결과로 감싼다 — 실패는 **던지지 않고** 사람 말로 돌려준다(`isError`).
 * 던지면 바깥 AI 는 「도구 실행 실패」만 보고, 왜인지(버전이 다름 · 남의 문서 · 전이 규칙)를 모른다.
 */
export async function guarded(run: () => Promise<string>) {
  try {
    return { content: [{ type: 'text' as const, text: await run() }] }
  } catch (err) {
    return { content: [{ type: 'text' as const, text: errorText(err) }], isError: true }
  }
}

/** 절 이름 일부로 고르기 — 공백·대소문자를 가리지 않는다. */
export function pickSections<T extends { heading: string }>(sections: T[], part: string): T[] {
  const want = part.toLowerCase().replace(/\s+/g, '')
  if (!want) return sections
  return sections.filter((s) => s.heading.toLowerCase().replace(/\s+/g, '').includes(want))
}
