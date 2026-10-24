import { QUERY_FIELDS, formatQuery, parseQuery, type QueryGroup } from '@waggle/contracts'

/**
 * 자연어 → 조건 초안 — 모델에게 **계약의 조건식**(`@waggle/contracts` query.ts)으로 받는다(DB 없음 · 단위 시험 `query-draft.unit.ts`).
 *
 * 예전에는 모델에게 Prisma 칸 이름(`statusId` · `assigneeId = "me"`)으로 받아 `${k} = ${JSON.stringify(v)}` 로
 * 초안 글을 지었다. 화면은 그 글을 계약 파서로 다시 읽는데 파서가 아는 칸은 `status` · `assignee`… 라서
 * «적용»이 **아무 말 없이** 아무것도 안 했다. 이제 서버도 같은 파서로 읽고, 읽은 것을 같은 포매터로 다시 써서 보낸다 —
 * 화면이 받는 글은 언제나 화면 파서가 읽을 수 있는 글이다.
 */

/** 모델에게 주는 규칙 — 필드 이름·값은 계약 표(`QUERY_FIELDS`)에서 짓는다. 손으로 적은 목록이 표와 갈라지지 않게. */
export function draftSystemPrompt(ctx: { statuses: string[]; sprints: string[]; epics: string[] }): string {
  const fields = QUERY_FIELDS.map((f) => {
    const vals = f.kind === 'enum' && f.values ? ` — 값: ${Object.keys(f.values).join(', ')}` : ''
    return `- ${f.name} (${f.label}) 연산자: ${f.ops.join(' | ')}${vals}`
  }).join('\n')
  const names = (label: string, list: string[]) => (list.length ? `\n${label}: ${list.slice(0, 40).join(', ')}` : '')
  return `자연어 요청을 이슈 조건식으로 바꾸세요.
조건식 문법: 필드 연산자 값 — AND · OR · 괄호로 잇습니다. 띄어쓰기가 있는 값은 큰따옴표로 감쌉니다.
in · not in 은 괄호로 값을 묶습니다: priority in (최고, 높음)
값은 사람이 읽는 이름입니다(id 가 아닙니다). 담당·보고자의 «나»는 나 로 씁니다. 스프린트 «지금»은 현재 로 씁니다.
쓸 수 있는 필드:
${fields}${names('상태', ctx.statuses)}${names('스프린트', ctx.sprints)}${names('에픽', ctx.epics)}
출력: {"q": "조건식", "explain": [{"phrase": "요청의 말", "expr": "그 말이 된 조건"}]}
JSON 만 출력하세요.`
}

export type DraftRead =
  | { ok: true; node: QueryGroup; text: string; explain: Array<{ phrase: string; expr: string }> }
  | { ok: false }

/** 모델의 답 → 조건. 계약 파서가 오류 없이 읽고 조건이 하나 이상일 때만 초안이다. */
export function readDraft(raw: string): DraftRead {
  const body = String(raw ?? '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')
  let parsed: unknown
  try {
    parsed = JSON.parse(body)
  } catch {
    return { ok: false }
  }
  const obj = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {}
  const q = typeof obj.q === 'string' ? obj.q : ''
  if (!q.trim()) return { ok: false }
  const r = parseQuery(q)
  if (r.errors.length > 0 || !r.node || r.node.nodes.length === 0) return { ok: false }
  const explain = Array.isArray(obj.explain)
    ? obj.explain
        .filter((x): x is { phrase: unknown; expr: unknown } => !!x && typeof x === 'object')
        .map((x) => ({ phrase: String(x.phrase ?? ''), expr: String(x.expr ?? '') }))
        .filter((x) => x.phrase && x.expr)
    : []
  return { ok: true, node: r.node, text: formatQuery(r.node), explain }
}
