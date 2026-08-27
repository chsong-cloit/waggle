/**
 * 완료 조건 대조 — **이슈의 체크박스를 대신 켜 주겠다고 «제안»한다.**
 *
 * 지금까지는 이랬다: 코딩을 끝내고 → 이슈 화면으로 가서 → 완료 조건을 읽고 →
 * 「이거 됐나?」 하고 코드를 다시 확인하고 → 손으로 체크하고 → 상태를 옮긴다.
 * 방금 그 코드를 짠 것은 세션인데, 세션은 이슈가 무엇을 요구하는지 몰랐다.
 *
 * **새 쓰기 경로를 만들지 않는다.** 여기서 나오는 것은 «어느 항목을 켜면 되는지»의
 * 제안뿐이다. 사람이 누르면 기존 `PATCH /api/issues/:id` 로 `dod` 가 갱신되고,
 * 그러면 `workflow.service` 의 `dod_checked` 검증이 저절로 통과해 **원래 있던**
 * 상태 이동 버튼이 열린다. AI 는 상태를 건드린 적이 없다(§7 도구표).
 *
 * 항목마다 **왜 그렇게 봤는지 한 줄이 반드시 붙는다.** 코드를 읽고 판단하는 것까지
 * 허용했으므로 틀린 «됐다»가 나올 수 있고, 그때 사람이 가릴 수 있는 유일한 단서가
 * 그 한 줄이다. 근거를 못 대면 그 항목은 «판단 불가»여야 한다.
 */

export interface DodItem { id: string; text: string; checked: boolean }

export type Verdict = 'met' | 'unmet' | 'unknown'

export interface DodResult {
  id: string
  text: string
  verdict: Verdict
  /** 왜 그렇게 봤는가. 한 줄. 비어 있으면 «판단 불가»로 내린다. */
  why: string
}

/** 대조에 넣을 재료 — 이 턴에서 실제로 일어난 것만. */
export interface Evidence {
  /** 돌려서 통과·실패한 검증 명령들 */
  checks: Array<{ command: string; ok: boolean }>
  /** 이 턴에서 고친 파일과 바뀐 줄 */
  edits: Array<{ path: string; added: string[]; removed: string[] }>
}

const MAX_EDIT_LINES = 40
const MAX_FILES = 12

export function buildDodPrompt(
  issue: { key: string; title: string },
  items: DodItem[],
  evidence: Evidence,
): string {
  const lines: string[] = [
    `이슈 ${issue.key} — ${issue.title}`,
    '',
    '아래 완료 조건이 **지금 코드로 만족되는지** 하나씩 판정하세요.',
    '',
    '## 완료 조건',
    ...items.map((d, i) => `${i + 1}. [${d.id}] ${d.text}`),
    '',
    '## 이번에 돌린 검증',
    evidence.checks.length > 0
      ? evidence.checks.map((c) => `- ${c.ok ? '통과' : '실패'} — \`${c.command}\``).join('\n')
      : '- 없음',
    '',
    '## 이번에 고친 것',
  ]

  if (evidence.edits.length === 0) {
    lines.push('- 없음')
  } else {
    for (const e of evidence.edits.slice(0, MAX_FILES)) {
      lines.push(`### ${e.path}`)
      for (const t of e.removed.slice(0, MAX_EDIT_LINES)) lines.push(`- ${t}`)
      for (const t of e.added.slice(0, MAX_EDIT_LINES)) lines.push(`+ ${t}`)
    }
    if (evidence.edits.length > MAX_FILES) {
      lines.push(`(파일 ${evidence.edits.length - MAX_FILES}개는 생략)`)
    }
  }

  lines.push(
    '',
    '## 판정 규칙',
    '- `met` — 만족한다. **왜 그렇게 보는지 근거를 댈 수 있을 때만.**',
    '  검증이 통과했거나, 위 «고친 것»에 그 조건을 충족하는 변경이 실제로 보일 때.',
    '- `unmet` — 만족하지 않는다. 무엇이 빠졌는지 말하세요.',
    '- `unknown` — **판단할 재료가 없다.** 위 재료만으로 알 수 없으면 여기로 내리세요.',
    '',
    '`met` 을 남발하지 마세요. **틀린 `met` 하나가 이 기능 전체를 못 믿게 만듭니다.**',
    '재료에 없는 파일·테스트·동작을 지어내지 마세요. 모르면 `unknown` 입니다.',
    '',
    '## 출력',
    'JSON 만. 설명이나 코드 울타리 없이.',
    '{"items":[{"id":"<위 대괄호 안의 id>","verdict":"met|unmet|unknown","why":"한 줄"}]}',
  )

  return lines.join('\n')
}

/**
 * 모델 응답을 판정 목록으로 접는다.
 *
 * **모르는 것은 «판단 불가»로 내린다.** 응답이 깨졌거나, 없는 id 를 말했거나,
 * `met` 이라면서 근거를 안 썼으면 그건 만족이 아니다 — 조용히 통과시키면
 * 사람이 체크를 켜 놓고 나중에 «누가 이걸 켰지» 하게 된다.
 */
export function parseDodReply(text: string, items: DodItem[]): DodResult[] {
  let raw: Array<Record<string, unknown>> = []
  try {
    const clean = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/```$/, '')
    const parsed = JSON.parse(clean) as { items?: unknown }
    if (Array.isArray(parsed.items)) raw = parsed.items as Array<Record<string, unknown>>
  } catch {
    // 못 읽으면 전부 판단 불가 — 지어내지 않는다
  }

  const said = new Map<string, { verdict: string; why: string }>()
  for (const r of raw) {
    const id = String(r.id ?? '')
    if (!id) continue
    said.set(id, { verdict: String(r.verdict ?? ''), why: String(r.why ?? '').trim() })
  }

  return items.map((d) => {
    const hit = said.get(d.id)
    const why = hit?.why ?? ''
    let verdict: Verdict = hit?.verdict === 'met' ? 'met' : hit?.verdict === 'unmet' ? 'unmet' : 'unknown'
    // 근거 없는 «만족»은 만족이 아니다
    if (verdict === 'met' && !why) verdict = 'unknown'
    return {
      id: d.id,
      text: d.text,
      verdict,
      why: why || (verdict === 'unknown' ? '판단할 재료가 없습니다.' : ''),
    }
  })
}
