/**
 * **일의 상태를 Waggle 이 들고 있는다** — 매 왕복 끝에 다시 싣는 한 장.
 *
 * 긴 턴에서 작은 모델은 세 가지를 잃었다(2026-11-20, 로컬 모델로 프론트 배포를 시켰을 때):
 *
 *   · **무엇을 하라고 했는지.** 도구를 스무 번쯤 부르면 요청이 창의 저 앞에 있다. 접힌 자리에 요청을 다시 적어 주긴 하지만
 *     (`observations.ts` 의 `FoldFrame`) 그건 접혔을 때뿐이고, 접히기 전에도 모델은 이미 딴 길로 간다.
 *   · **사람이 하지 말라고 한 것.** 「그 tar 파일이 아니다」 를 앞 턴에서 들었어도 다음 턴에는 대화 기록 속의 한 줄일 뿐이다.
 *     같은 말을 수십 번 하게 만들었다.
 *   · **어디까지 했는지.** 방금 성공한 단계를 다시 하거나, 끊긴 명령을 실패로 읽고 다른 길로 샜다.
 *
 * 모델에게 «기억하라» 고 부탁하지 않는다. Waggle 이 기록에서 뽑아 **매 왕복 맨 끝에** 싣는다 — 작은 모델이 가장 잘 따르는
 * 자리가 맨 끝이다. 뽑는 것은 전부 사실이다(사람이 친 말 그대로 · 도구 호출과 그 결과). 요약하지 않는다.
 *
 * 이 글은 기록(`messages`)에 남기지 않는다. 보낼 때마다 새로 짓는다 — 남기면 왕복마다 쌓이고, 옛 상태가 대화에 섞인다.
 *
 * 이 파일은 상대 경로 런타임 import 를 하지 않는다 — 단위 시험(`ledger.unit.ts`)이 바로 읽는다.
 * 그래서 «정정인가» 의 판정(`convention/corrections.ts` 의 `isCorrection`)은 부르는 쪽이 넘겨준다.
 */

export interface LedgerTodo {
  text: string
  state: string
}

/** 이 턴에 돌린 명령 하나와 그 끝. */
export interface LedgerCommand {
  line: string
  /** done 성공 · failed 실패 · unfinished 2분 상한에 끊김 · waiting 사람이 눌러야 함 · blocked 막힘 · started 뒤에서 띄움 */
  outcome: 'done' | 'failed' | 'unfinished' | 'waiting' | 'blocked' | 'started'
  exitCode?: number
  /** 결과에서 남길 한 줄 — 성공이면 출력의 마지막 줄, 실패면 오류의 마지막 줄. */
  last?: string
  /** 같은 줄을 몇 번 냈나. */
  times: number
}

export interface LedgerInput {
  /** 이 턴에서 사람이 한 요청 — 친 그대로. */
  request: string
  /** 이 턴의 메시지(지난 턴의 기록은 빼고). 원본이다 — 치우거나 접기 전의 것. */
  turn: Array<Record<string, unknown>>
  /** 이 세션에서 사람이 한 말 — 지난 턴의 요청과 덧붙인 말, 오래된 것부터. 이 턴의 요청은 넣지 않는다. */
  said: string[]
  /** 지난 턴에서 넘어온 할 일. 이 턴에서 `write_todos` 를 부르면 그것이 이긴다. */
  carriedTodos: LedgerTodo[]
  /** 이 말이 AI 를 바로잡는 말인가. */
  isCorrection: (text: string) => boolean
  /** 첫 왕복인가 — 요청이 바로 위에 있으므로 다시 적지 않는다. */
  first: boolean
  /** 이 프로젝트의 팀 컨벤션 — 요청과 맞는 것만 골라 다시 싣는다(`relevantRules`). */
  conventions?: string[]
}

const REQUEST_CHARS = 900
const MAX_CORRECTIONS = 6
const MAX_COMMANDS = 10
const LINE_CHARS = 200

/** 말을 문장으로 가른다 — 정정은 긴 말 속의 한 문장으로 온다(「… 이 타르파일 아니라고 수십 번 얘기하는데 …」). */
export function sentences(text: string): string[] {
  return text
    .split(/(?<=[.!?。？！])\s+|\n+/)
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter((s) => s.length > 0)
}

/**
 * **이미 말했다고 나무라는 말**인가 — 「그 파일 아니라고 수십 번 얘기했다」.
 *
 * 팀 컨벤션 후보를 고르는 판정(`isCorrection`)은 일부러 좁다(규칙이 될 만한 말만). 원장은 넓게 잡는다:
 * 여기서 놓치면 사람이 같은 말을 또 해야 하고, 잘못 잡아도 사람이 한 말 한 줄이 더 실릴 뿐이다.
 */
export function isRebuke(text: string): boolean {
  const flat = text.replace(/\s+/g, ' ').trim()
  if (flat.length < 6 || flat.length > 400) return false
  return /아니라고|아니라니까|아니잖|아니야|아니에요|아닙니다|아니다[.!\s]|아니라[\s,]/.test(flat)
    || /(몇|수십|여러|열|백)\s*번/.test(flat)
    || /(말|얘기|이야기)(했|하는데|했는데|했잖|했지)/.test(flat)
    || /하지\s*말|쓰지\s*말|건드리지/.test(flat)
}

/**
 * 사람이 한 말들에서 **바로잡는 문장**만 — 최근 것부터 `max` 개, 같은 문장은 한 번.
 * 문장이 정정으로 읽히지 않아도 말 전체가 짧은 정정이면 그 말을 통째로 쓴다.
 */
export function correctionsIn(said: readonly string[], isCorrection: (text: string) => boolean, max = MAX_CORRECTIONS): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (let i = said.length - 1; i >= 0 && out.length < max; i--) {
    const whole = said[i]!.replace(/\s+/g, ' ').trim()
    if (!whole) continue
    const fixes = (text: string) => isCorrection(text) || isRebuke(text)
    const parts = sentences(said[i]!).filter(fixes)
    const picked = parts.length > 0 ? parts : fixes(whole) ? [whole] : []
    for (const s of picked) {
      const key = s.toLowerCase()
      if (seen.has(key)) continue
      seen.add(key)
      out.push(s.slice(0, 300))
      if (out.length >= max) break
    }
  }
  return out
}

/** 뜻이 없어 견주지 않는 말머리 — 요청마다 붙는 끝맺음과 흔한 말. */
const WEAK_STEMS = new Set([
  '주세', '합니', '입니', '습니', '해주', '하고', '다음', '뒤에', '이고', '있습', '없습', '같이', '그리', '그다', '그런', '이런', '어떻',
  '무엇', '에서', '으로', '까지', '부터', '한국', '영어', '한줄', '아래', '위에', '그대', '실제', '확인', '나오', '넣어', '고친', '고쳐',
])

/** 말의 «머리» 들 — 한글 낱말은 앞 두 글자(조사와 어미를 떼는 싼 방법), 영문 · 숫자는 통째로. */
export function stemsOf(text: string): Set<string> {
  const out = new Set<string>()
  for (const w of text.toLowerCase().split(/[^0-9a-z가-힣_.-]+/)) {
    if (/^[가-힣]/.test(w)) {
      const stem = w.slice(0, 2)
      if (stem.length === 2 && !WEAK_STEMS.has(stem)) out.add(stem)
    } else if (w.length >= 3) out.add(w)
  }
  return out
}

/**
 * 팀 컨벤션 가운데 **이 요청과 맞는 것** — 요청의 말머리가 둘 이상 겹치는 규칙을 겹친 수가 많은 차례로 `max` 개.
 * 「검사」 를 통과시키지 않은 편집이 있으면 검사를 말하는 규칙도 넣는다.
 *
 * 컨벤션은 시스템 프롬프트에 전부 실려 있다. 그런데도 작은 모델은 「프론트를 고쳤으면 검사 스크립트를 돌린다」 를 두고
 * `pnpm typecheck` 라는 없는 명령을 지어냈다(2026-11-20) — 긴 프롬프트의 한가운데에 있는 줄은 잘 따르지 않는다.
 * 지금 하는 일에 걸리는 규칙만 골라 맨 끝에 다시 싣는다. 판정은 낱말 겹침뿐이다(모델을 부르지 않는다).
 */
export function relevantRules(rules: readonly string[], request: string, needCheck: boolean, max = 3): string[] {
  const want = stemsOf(request)
  const scored = rules.map((rule, order) => {
    const have = stemsOf(rule)
    let score = 0
    for (const s of want) if (have.has(s)) score++
    return { rule, order, score: needCheck && /검사|테스트|check|test/i.test(rule) ? Math.max(score, 2) + 1 : score }
  }).filter((x) => x.score >= 2)
  scored.sort((a, b) => b.score - a.score || a.order - b.order)
  return scored.slice(0, max).map((x) => x.rule)
}

function lastLine(text: unknown): string {
  const lines = String(text ?? '').split('\n').map((l) => l.trim()).filter(Boolean)
  return (lines[lines.length - 1] ?? '').slice(0, LINE_CHARS)
}

function parse(content: unknown): Record<string, unknown> {
  if (typeof content !== 'string') return {}
  try {
    const v = JSON.parse(content)
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

const COMMAND_TOOLS = new Set(['propose_command', 'run_verify', 'start_process'])

/**
 * 이 턴에 낸 명령과 그 끝 — 도구 호출과 그 응답을 짝지어 읽는다.
 * 같은 줄을 다시 냈으면 마지막 결과가 남고 횟수가 는다(되풀이가 보이게).
 */
export function commandLog(turn: Array<Record<string, unknown>>): LedgerCommand[] {
  const results = new Map<string, Record<string, unknown>>()
  for (const m of turn) {
    if (m.role === 'tool' && typeof m.tool_call_id === 'string') results.set(m.tool_call_id, parse(m.content))
  }
  const byLine = new Map<string, LedgerCommand>()
  for (const m of turn) {
    const calls = Array.isArray(m.tool_calls) ? (m.tool_calls as Array<Record<string, any>>) : []
    for (const c of calls) {
      const name = String(c?.function?.name ?? '')
      if (!COMMAND_TOOLS.has(name)) continue
      const a = parse(c?.function?.arguments)
      const line = [String(a.command ?? ''), ...(Array.isArray(a.args) ? a.args.map(String) : [])].join(' ').replace(/\s+/g, ' ').trim()
      if (!line) continue
      const r = results.get(String(c?.id ?? '')) ?? {}
      const note = String(r.note ?? '')
      let outcome: LedgerCommand['outcome']
      if (r.blocked) outcome = 'blocked'
      else if (r.proposed) outcome = 'waiting'
      else if (name === 'start_process' && !r.error) outcome = 'started'
      else if (r.ok === true) outcome = 'done' // run_verify 는 `ran` 없이 `ok` 만 준다
      else if (note.includes('2분 상한')) outcome = 'unfinished'
      else outcome = 'failed'
      const prev = byLine.get(line)
      byLine.delete(line) // 다시 낸 줄은 맨 뒤로 — 차례가 «마지막에 한 것» 순이 되게
      byLine.set(line, {
        line: line.slice(0, 260),
        outcome,
        ...(typeof r.exitCode === 'number' ? { exitCode: r.exitCode } : {}),
        last: outcome === 'done' ? lastLine(r.stdout) : lastLine(r.stderr) || lastLine(r.stdout) || lastLine(r.output) || lastLine(r.error),
        times: (prev?.times ?? 0) + 1,
      })
    }
  }
  return [...byLine.values()].slice(-MAX_COMMANDS)
}

/** 이 턴에 고친 파일 — 실제로 반영된 것과 사람이 눌러야 하는 것을 가른다. */
export function editLog(turn: Array<Record<string, unknown>>): { applied: string[]; waiting: string[]; rejected: Array<{ path: string; times: number }> } {
  const results = new Map<string, Record<string, unknown>>()
  for (const m of turn) {
    if (m.role === 'tool' && typeof m.tool_call_id === 'string') results.set(m.tool_call_id, parse(m.content))
  }
  const applied = new Set<string>()
  const waiting = new Set<string>()
  /** 편집이 거절된 채인 파일과 연달아 거절된 횟수 — 그 파일의 편집이 들어가면 지운다. */
  const rejected = new Map<string, number>()
  for (const m of turn) {
    const calls = Array.isArray(m.tool_calls) ? (m.tool_calls as Array<Record<string, any>>) : []
    for (const c of calls) {
      const name = String(c?.function?.name ?? '')
      if (name !== 'edit_file' && name !== 'propose_edit') continue
      const path = String(parse(c?.function?.arguments).path ?? '').trim()
      if (!path) continue
      const r = results.get(String(c?.id ?? '')) ?? {}
      if (r.applied === true) { applied.add(path); waiting.delete(path); rejected.delete(path) }
      else if (r.proposed === true) { if (!applied.has(path)) waiting.add(path); rejected.delete(path) }
      else rejected.set(path, (rejected.get(path) ?? 0) + 1)
    }
  }
  return {
    applied: [...applied].slice(0, 20), waiting: [...waiting].slice(0, 20),
    rejected: [...rejected].map(([path, times]) => ({ path, times })).slice(0, 10),
  }
}

/**
 * 이 턴에 **읽고 찾은 것** — 파일(범위째)과 검색어, 같은 것을 몇 번 봤는지.
 *
 * 편집 전의 원장에는 요청과 컨벤션뿐이라 «아무것도 안 한 것» 처럼 보였다. 작은 모델은 매 왕복 「먼저 파일을 완전히 읽고」 로
 * 계획을 처음부터 다시 세우며 같은 50줄을 세 번 읽다가 되풀이 상한에서 끊겼다(2026-11-20). 읽은 것도 한 일이다 — 적는다.
 */
export function readLog(turn: Array<Record<string, unknown>>): Array<{ what: string; times: number }> {
  const seen = new Map<string, number>()
  const add = (what: string) => { if (what) seen.set(what, (seen.get(what) ?? 0) + 1) }
  for (const m of turn) {
    for (const c of (Array.isArray(m.tool_calls) ? (m.tool_calls as Array<Record<string, any>>) : [])) {
      const name = String(c?.function?.name ?? '')
      const a = parse(c?.function?.arguments)
      if (name === 'read_file') {
        const range = Number(a.from) > 1 || a.lines !== undefined ? ` (${Number(a.from) > 1 ? a.from : 1}줄부터${a.lines !== undefined ? ` ${a.lines}줄` : ''})` : ''
        const paths = [...(Array.isArray(a.paths) ? a.paths : []), ...(a.path !== undefined ? [a.path] : [])]
        for (const p of paths) add(`${String(p).trim()}${range}`)
      } else if (name === 'search_code') {
        const qs = [...(Array.isArray(a.queries) ? a.queries : []), ...(a.query !== undefined ? [a.query] : [])]
        for (const q of qs) add(`검색 「${String(q).slice(0, 60)}」`)
      } else if (name === 'read_doc') add(`팀 문서 「${String(a.doc ?? '').slice(0, 40)}」${a.section ? ` § ${String(a.section).slice(0, 30)}` : ''}`)
    }
  }
  return [...seen].map(([what, times]) => ({ what, times })).slice(-14)
}

const CHECK_LINE = /\b(test|tests|tsc|lint|eslint|check|verify|pytest|vitest|jest|typecheck|build)\b|검사/i

/**
 * **고친 뒤에 검사를 통과시켰는가** — 마지막 편집 뒤에 성공한 검사 명령이 있는지 본다.
 * 같은 과제를 세 번 시켰을 때 모델은 한 번은 실패한 테스트를 «원래 있던 실패» 로 넘기고 커밋했고, 한 번은 테스트를 아예 돌리지 않았다
 * (2026-11-20). 판단을 모델에게 두지 않고, 기록에서 읽은 사실을 매 왕복 끝에 싣는다.
 */
export function unverifiedEdits(turn: Array<Record<string, unknown>>): boolean {
  const names = new Map<string, { name: string; line: string }>()
  for (const m of turn) {
    for (const c of (Array.isArray(m.tool_calls) ? (m.tool_calls as Array<Record<string, any>>) : [])) {
      const a = parse(c?.function?.arguments)
      names.set(String(c?.id ?? ''), {
        name: String(c?.function?.name ?? ''),
        line: [String(a.command ?? ''), ...(Array.isArray(a.args) ? a.args.map(String) : [])].join(' '),
      })
    }
  }
  let edited = false
  let verified = false
  for (const m of turn) {
    if (m.role !== 'tool') continue
    const call = names.get(String(m.tool_call_id ?? ''))
    if (!call) continue
    const r = parse(m.content)
    if ((call.name === 'edit_file' || call.name === 'propose_edit') && r.applied === true) { edited = true; verified = false }
    else if (r.ok === true && (call.name === 'run_verify' || (COMMAND_TOOLS.has(call.name) && CHECK_LINE.test(call.line)))) verified = true
  }
  return edited && !verified
}

/** 이 턴에서 마지막으로 세운 할 일 목록과, 사람이 도중에 덧붙인 말. */
function todosAndSteers(turn: Array<Record<string, unknown>>): { todos: LedgerTodo[]; steers: string[] } {
  let todos: LedgerTodo[] = []
  const steers: string[] = []
  for (const m of turn) {
    if (m.role === 'user' && typeof m.content === 'string' && m.content.startsWith('[진행 중에 사람이 덧붙였습니다]')) {
      steers.push(m.content.replace('[진행 중에 사람이 덧붙였습니다] ', '').slice(0, 400))
      continue
    }
    const calls = Array.isArray(m.tool_calls) ? (m.tool_calls as Array<Record<string, any>>) : []
    for (const c of calls) {
      if (c?.function?.name !== 'write_todos') continue
      const a = parse(c?.function?.arguments)
      const items = Array.isArray(a.todos) ? a.todos : Array.isArray(a.items) ? a.items : []
      todos = items
        .map((t: any) => ({ text: String(t?.text ?? t ?? '').trim(), state: String(t?.state ?? 'todo') }))
        .filter((t: LedgerTodo) => t.text)
    }
  }
  return { todos, steers: steers.slice(-5) }
}

const OUTCOME_TEXT: Record<LedgerCommand['outcome'], string> = {
  done: '성공',
  failed: '실패',
  unfinished: '2분 상한에 끊김(실패가 아니라 끝나지 않은 것)',
  waiting: '사람이 «실행» 을 눌러야 함',
  blocked: '막힘',
  started: '뒤에서 띄움',
}

/**
 * 한 장으로. 실을 것이 없으면 `null` — 첫 왕복에 바로잡은 말도 넘어온 할 일도 없으면 요청이 바로 위에 있으니 덧붙이지 않는다.
 */
export function renderLedger(input: LedgerInput): string | null {
  const { todos: own, steers } = todosAndSteers(input.turn)
  const todos = own.length > 0 ? own : input.carriedTodos
  const corrections = correctionsIn([...input.said, ...steers], input.isCorrection)
  const commands = commandLog(input.turn)
  const edits = editLog(input.turn)
  const openTodos = todos.filter((t) => t.state !== 'done')

  const failing = commands.filter((c) => c.outcome === 'failed')
  const unverified = unverifiedEdits(input.turn)
  const rules = relevantRules(input.conventions ?? [], [input.request, ...steers].join(' '), unverified || failing.length > 0)

  if (input.first && corrections.length === 0 && openTodos.length === 0 && rules.length === 0) return null

  /**
   * **턴의 첫 장은 «이어서 하라» 고 말하지 않는다.** 첫 장에 실리는 것은 전부 지난 턴의 것이다(바로잡은 말 · 남은 할 일).
   * 그 위에 「하던 일을 이어서 하세요」 를 붙였더니, 배포를 하던 세션에 「너의 모델은 뭐야」 를 물었을 때 모델이 답하지 않고
   * 배포를 다시 시작했다(지난 턴의 꾸중 「배포 가이드대로 배포하라」 가 «다시 어기지 마세요» 아래 실려 있었다 · 권한 무시 세션이라 명령이 바로 돌았다).
   * 지금 받은 말이 묻는 말이면 묻는 것에만 답한다 — 지난 말은 그 일을 다시 할 때의 참고이지, 지금 할 일이 아니다.
   */
  const parts: string[] = [
    input.first
      ? '[Waggle 이 들고 있는 이 세션의 지난 기록입니다. 사람이 새로 보낸 말이 아닙니다. **지금 받은 요청은 바로 위의 말입니다. 그 말에 답하세요.** ' +
        '묻는 말이면 묻는 것에만 답합니다. 아래의 지난 말을 근거로, 지금 시키지 않은 일(명령 실행, 배포, 파일 수정)을 시작하지 마세요.]'
      : '[Waggle 이 들고 있는 이 일의 상태입니다. 사람이 새로 보낸 말이 아니니 이 글에 답하지 마세요. 지금 받은 요청을 이어서 하고, 다 끝났으면 사람에게 결과를 답하세요.]',
  ]
  if (!input.first && input.request.trim()) {
    const request = input.request.trim()
    parts.push('', '## 지금 받은 요청', request.length > REQUEST_CHARS ? `${request.slice(0, REQUEST_CHARS)} …` : request)
  }
  if (steers.length > 0) {
    parts.push('', '## 이 요청을 하는 동안 사람이 덧붙인 말 (최신 방향)')
    for (const s of steers) parts.push(`- ${s}`)
  }
  if (corrections.length > 0) {
    // 지난 턴의 말도 섞여 있다 — 「그 일을 지금 하라」 는 뜻으로 읽히지 않게 적는다
    parts.push('', '## 사람이 이 세션에서 바로잡은 말 (같은 일을 할 때 다시 어기지 마세요. 이 말만 보고 지금 요청에 없는 일을 시작하지는 않습니다)')
    for (const c of corrections) parts.push(`- ${c}`)
  }
  if (todos.length > 0) {
    parts.push('', own.length > 0 ? '## 할 일' : '## 지난 턴에서 넘어온 할 일 (이번 요청과 상관없으면 무시합니다)')
    for (const t of todos) {
      const mark = t.state === 'done' ? '완료' : t.state === 'doing' ? '진행 중' : '남음'
      parts.push(`- [${mark}] ${t.text}`)
    }
  }
  if (edits.applied.length > 0) parts.push('', `## 이 턴에 고친 파일 (이미 반영됐습니다)\n${edits.applied.map((p) => `- ${p}`).join('\n')}`)
  if (edits.waiting.length > 0) parts.push('', `## 사람이 «반영» 을 눌러야 하는 편집\n${edits.waiting.map((p) => `- ${p}`).join('\n')}`)
  if (commands.length > 0) {
    parts.push('', '## 이 턴에 돌린 명령과 그 끝 (오래된 것부터, 성공한 것을 다시 돌리지 마세요)')
    for (const c of commands) {
      const code = c.outcome === 'failed' && c.exitCode !== undefined ? `(종료 ${c.exitCode})` : ''
      const times = c.times > 1 ? ` · ${c.times}번 냄` : ''
      parts.push(`- \`${c.line}\` → ${OUTCOME_TEXT[c.outcome]}${code}${times}${c.last ? `: ${c.last}` : ''}`)
    }
  }
  const reads = readLog(input.turn)
  const rereading = reads.some((r) => r.times >= 2) && edits.applied.length === 0 && edits.waiting.length === 0
  if (reads.length > 0) {
    parts.push('', '## 이 턴에 이미 읽고 찾은 것 (내용은 위 대화에 있습니다. 같은 것을 다시 읽지 않습니다)')
    for (const r of reads) parts.push(`- ${r.what}${r.times > 1 ? ` · ${r.times}번 읽음` : ''}`)
  }
  if (rules.length > 0) {
    parts.push('', '## 이 일에 걸리는 팀 컨벤션 (그대로 따릅니다. 여기 적힌 명령을 다른 명령으로 바꾸지 않습니다)')
    for (const r of rules) parts.push(`- ${r}`)
  }
  if (failing.length > 0 || unverified || edits.rejected.length > 0) {
    parts.push('', '## 아직 통과하지 못한 것')
    for (const e of edits.rejected) {
      parts.push(`- \`${e.path}\` 편집이 ${e.times}번 거절됐습니다. 원문(search)을 지어내거나 다른 파일의 줄을 넣지 마세요. 도구가 돌려준 «가장 비슷한 줄»(nearest)을 그대로 씁니다.`)
    }
    for (const c of failing) parts.push(`- \`${c.line}\` 이 실패한 채입니다${c.exitCode !== undefined ? `(종료 ${c.exitCode})` : ''}.`)
    if (unverified) parts.push('- 파일을 고친 뒤에 검사(타입 검사, 테스트)를 통과한 기록이 없습니다. 팀 컨벤션이 정한 검사를 돌립니다.')
    parts.push('이것을 통과시키기 전에는 커밋하거나 끝났다고 말하지 않습니다. 실패는 방금 내가 바꾼 것 때문인지부터 확인합니다. 고칠 수 없으면 무엇이 막혔는지 그대로 알립니다.')
  }
  if (!input.first) {
    parts.push(
      '', '## 다음',
      ...(rereading ? ['같은 것을 되풀이해 읽고 있습니다. 계획을 처음부터 다시 세우지 마세요. 읽기는 끝났습니다. **지금 edit_file 로 첫 번째 고칠 자리를 고치세요.**'] : []),
      openTodos.length > 0
        ? `남은 할 일의 첫 번째(「${openTodos[0]!.text.slice(0, 80)}」)를 하세요. 끝낸 것은 write_todos 로 완료 표시를 합니다.`
        : '요청한 일이 다 끝났으면 무엇을 했고 무엇으로 확인했는지 답하세요. 아직이면 다음 단계를 하세요.',
      '실패한 명령은 오류를 읽고 원인을 고친 뒤 다시 냅니다. 모르는 값(주소, 키, 비밀번호, 파일 이름)은 지어내지 말고 사람에게 묻습니다.',
    )
  }
  return parts.join('\n')
}
