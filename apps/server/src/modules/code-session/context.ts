/**
 * 코딩 세션의 **맥락 관리 정책**.
 *
 * 에이전트 루프에서 떼어 둔 이유는 둘이다. 하나는 이 규칙이 «모델을 어떻게 부르는가»
 * 와 별개로 검증돼야 하기 때문이고(테스트가 NestJS 를 끌고 오지 않아도 된다),
 * 다른 하나는 여기 있는 숫자들이 **모델을 바꾸면 같이 바뀌는 것들**이라 한군데
 * 모여 있어야 하기 때문이다.
 */

/* ═══ 맥락 관리 3단계 ══════════════════════════════════════
 * 이것이 없으면 **긴 세션 자체가 불가능하다.** 도구 결과는 금방 수만 자가 되고,
 * 전량을 계속 실으면 몇 턴 만에 모델 창이 넘친다.
 *   ① Budget Reduction  — 도구 출력을 잘라 싣는다
 *   ② Tool Result Clearing — 오래된 도구 결과를 플레이스홀더로 치환 (**전송본만**)
 *   ③ Full Compaction   — 그보다 더 길어지면 앞부분을 접는다 (**DB까지**)
 *
 * ②와 ③을 가르는 선이 중요하다. ②는 되돌릴 수 있어야 하므로 원본을 남기고 모델에
 * 보내는 배열만 갈아 끼운다. ③은 그럴 여유가 없을 때 쓰는 마지막 수단이라 DB에
 * 표시를 남긴다 — 그래야 다음 턴이 같은 것을 다시 싣지 않는다.
 */
/** 도구 출력 1건의 상한 — 이건 길이로 재는 게 맞다(한 건이 창을 다 먹지 않게). */
export const TOOL_OUTPUT_BUDGET = 30_000

/**
 * **턴 수로 재지 않는다.**
 *
 * 턴 하나의 크기는 들쭉날쭉하다 — 「응」 한 마디도 한 턴이고, 큰 파일 셋을 읽은 것도
 * 한 턴이다. 40턴이라는 숫자는 창이 얼마나 찼는지를 **아무것도 말해 주지 않는다.**
 * 실제로 이 모델의 창은 327,680 토큰이라, 작은 턴 40개는 24%에서 접고 큰 턴 하나는
 * 10만 토큰인데도 안 접힌다.
 *
 * 그래서 **모델이 돌려주는 `usage.prompt_tokens` 를 쓴다.** 추정이 아니라 측정이다.
 * 임계는 창 크기에서 뺀다 — 창이 바뀌면 임계도 따라 바뀐다.
 */
/** 접기(요약)를 위해 남겨 두는 여유. 이만큼은 답을 쓸 자리로 비워 둔다. */
const COMPACT_BUFFER_TOKENS = 13_000
/** 치우기(도구 결과 비우기)는 접기보다 먼저 온다 — 싸고 덜 잃는 쪽을 먼저 쓴다. */
const CLEAR_BUFFER_TOKENS = 26_000
/** 창을 모를 때 쓰는 보수적 기본값. */
export const FALLBACK_CONTEXT_TOKENS = 32_000
/** 치울 때 원본 그대로 남기는 최근 도구 결과 수. */
const CLEAR_KEEP_RECENT = 5
/** 접을 때 남기는 최근 메시지 수. */
const COMPACT_KEEP_MESSAGES = 20
/** DB 에서 접을 때 남기는 최근 턴 수. */
export const COMPACT_KEEP_TURNS = 5
/** 한 번에 되살릴 지난 턴의 최대 수 — 토큰으로 다시 걸러지므로 넉넉히 잡는다. */
export const HISTORY_WINDOW = 200

/**
 * 창 크기에서 **두 개의 선**을 뽑는다 — 치울 선과 접을 선.
 *
 *   · 답을 쓸 자리는 남겨야 하므로 접는 선은 `창 - 13k`.
 *   · 치우는 선은 그보다 앞. 창이 작으면 `창 - 26k` 가 음수에 가까워지므로
 *     **40% 를 바닥으로** 깔고, 창이 크면 반대로 92% 까지 기다리게 되는데
 *     그때 치워 봐야 남는 자리가 없다(한 홉에 도구 결과가 여럿 오면 그 사이를
 *     그냥 뛰어넘는다). 그래서 **85% 로 덮는다.**
 */
export function contextThresholds(limit: number): { clearAt: number; compactAt: number } {
  // 여유는 «답을 쓸 자리»라 절대량이지만, 창이 그 여유보다 작으면 절대량이 음수가 된다.
  // 그러면 첫 호출부터 모든 게 넘친 것으로 잡혀 **매번 접는다.** 비율로 바닥을 깐다.
  const compactAt = Math.max(limit - COMPACT_BUFFER_TOKENS, Math.floor(limit * 0.9))
  const clearAt = Math.min(
    Math.max(limit - CLEAR_BUFFER_TOKENS, Math.floor(limit * 0.4)),
    Math.floor(limit * 0.85),
    compactAt,
  )
  return { clearAt, compactAt }
}

/**
 * 정한 단계를 **보낼 배열에만** 적용한다.
 *
 * 원본(`messages`)은 건드리지 않는다 — 이 턴이 무엇을 했는지는 그대로 저장되어야
 * 하고, 다음 호출에서 단계가 오르면 원본에서 다시 계산해야 하기 때문이다.
 *
 * 1단계는 오래된 **도구 결과의 내용만** 비운다. 「무엇을 불렀는지」는 남으므로
 * 모델이 필요하면 다시 부를 수 있다 — 되돌릴 수 있는 손실이다.
 * 2단계는 앞부분을 한 줄로 갈음한다. 되돌릴 수 없어 마지막에 쓴다.
 */
export function applyTrim(
  messages: Array<Record<string, unknown>>,
  level: 0 | 1 | 2,
  /**
   * 접히는 자리에 무엇을 남길지 — **밖에서 준다.**
   *
   * 이 파일은 「언제 얼마나 접을까」만 안다. 「접힌 자리에 무엇을 적을까」는 다른
   * 관심사고, 그걸 여기서 끌어오면 이 정책을 검증하는 데 그 모듈까지 끌려온다.
   * 안 주면 개수만 적는다.
   */
  summarize?: (folded: Array<Record<string, unknown>>, count: number) => string | null,
): Array<Record<string, unknown>> {
  if (level === 0) return messages

  const toolIdx = messages.map((m, i) => (m.role === 'tool' ? i : -1)).filter((i) => i >= 0)
  const keepFrom = toolIdx.length > CLEAR_KEEP_RECENT ? toolIdx[toolIdx.length - CLEAR_KEEP_RECENT] : Infinity
  const cleared = messages.map((m, i) =>
    m.role === 'tool' && i < keepFrom
      ? { ...m, content: digestCleared(m.content) }
      : m,
  )
  if (level === 1) return cleared

  // 2단계 — system 은 언제나 남긴다. 규칙을 잃으면 접은 의미가 없다.
  //
  // **도구 응답 한가운데서 자르지 않는다.** 남길 꼬리가 `tool` 로 시작하면 그 응답을 부른
  // assistant 가 접힌 쪽으로 넘어가고, 짝 없는 도구 응답은 모델 쪽에서 요청째 거절된다.
  let from = Math.max(1, cleared.length - COMPACT_KEEP_MESSAGES)
  while (from > 1 && cleared[from]?.role === 'tool') from--
  const tail = cleared.slice(from)
  const folded = cleared.length - 1 - tail.length
  if (folded <= 0) return cleared

  // **접히는 자리에 무엇을 했는지를 남긴다.** 「30개가 접혔습니다」만 남기면
  // 「그 함수는 안 건드리기로 했다」 같은 결정이 같이 사라지고, 모델은 곧장
  // 다시 건드린다. 요약이 아니라 기록이라 지어낼 여지도 없다.
  const note = summarize?.(cleared.slice(1, cleared.length - tail.length), folded)
  return [
    cleared[0],
    { role: 'user', content: note ?? `[이 턴의 앞부분 ${folded}개가 접혔습니다. **아래 보이는 것이 처음이 아닙니다.**]` },
    ...tail,
  ]
}

/** 한 번의 `read_file` 이 싣는 본문의 상한(글자) — 여럿을 함께 읽으면 나눠 쓴다. 도구 결과 상한(`TOOL_OUTPUT_BUDGET`)보다 작아야 한다. */
export const READ_BUDGET_CHARS = 24_000

export interface ReadWindow {
  content: string
  /** 실린 첫 줄과 끝 줄(1부터) · 파일의 줄 수. */
  from: number
  to: number
  total: number
  /** 파일 전부가 아닌가. */
  partial: boolean
}

/**
 * 파일에서 **줄 단위로** 한 토막을 꺼낸다 — `from` 줄부터 `count` 줄, 글자 상한 안에서.
 *
 * 전에는 파일을 통째로 JSON 에 넣고 3만 자에서 잘랐다. 줄 한가운데가 잘려 나갔고, 잘렸다는 말도 없었다.
 * 18만 자짜리 문구 파일을 읽은 모델은 잘린 자리를 파일의 끝으로 알고 거기에 새 줄을 붙였다 — 그 줄이 두 동강 났다
 * (2026-11-20, `report.shareSection.SCREENX_S` + 새 줄 + `CREENINGS=…`). 뒤쪽에 이미 있는 키도 보지 못해 같은 키를 또 적었다.
 * 이제 줄에서 끊고, 어디까지 실렸는지와 나머지를 읽는 법을 함께 준다(부르는 쪽 — `readNote`).
 */
export function readWindow(text: string, from = 1, count?: number, budget = READ_BUDGET_CHARS): ReadWindow {
  const lines = text.split('\n')
  // 끝의 줄바꿈 하나는 줄이 아니다
  if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop()
  const total = lines.length
  const start = Math.min(Math.max(1, Math.floor(from) || 1), Math.max(1, total))
  const want = count !== undefined && count > 0 ? Math.floor(count) : Infinity
  const out: string[] = []
  let used = 0
  for (let i = start - 1; i < total && out.length < want; i++) {
    const line = lines[i]!
    if (out.length > 0 && used + line.length + 1 > budget) break
    // 한 줄이 상한보다 길면(압축된 파일) 그 줄만 잘라 싣는다 — 한 줄도 못 싣는 것보다 낫다
    out.push(out.length === 0 && line.length > budget ? `${line.slice(0, budget)} …(이 줄은 ${line.length.toLocaleString('en-US')}자라 앞부분만 실었습니다)` : line)
    used += line.length + 1
  }
  const to = start + out.length - 1
  return { content: out.join('\n'), from: start, to, total, partial: start > 1 || to < total }
}

/** 일부만 실린 파일에 붙이는 말 — **여기가 끝이 아니라는 것**과 나머지를 읽는 법. */
export function readNote(w: ReadWindow): string {
  const more = w.to < w.total
    ? `**${w.to}줄이 파일의 끝이 아닙니다.** 이어서 읽으려면 read_file 에 from: ${w.to + 1} 을 주세요. `
    : ''
  return `이 파일은 모두 ${w.total}줄이고 지금 실린 것은 ${w.from}~${w.to}줄입니다. ${more}` +
    `낱말이 있는 자리는 search_code 로 줄 번호를 찾은 뒤 그 둘레만 읽습니다(from, lines). ` +
    `파일 끝에 덧붙이려면 끝부분을 먼저 읽으세요(from: ${Math.max(1, w.total - 30)}).`
}

/**
 * 도구 결과 하나를 상한에 맞춘다. 넘으면 자르고 **잘렸다고 적는다** — 말없이 자르면 모델은 거기가 끝인 줄 안다.
 */
export function clipOutput(json: string, budget = TOOL_OUTPUT_BUDGET): string {
  if (json.length <= budget) return json
  return `${json.slice(0, budget)}\n…(도구 결과가 ${budget.toLocaleString('en-US')}자에서 잘렸습니다. 여기가 끝이 아닙니다. 범위를 좁혀 다시 부르세요.)`
}

const FAILURE_LINE = /^\s*(not ok\b|✖|✗|×|FAIL\b|FAILED\b|Error:|AssertionError|Traceback|panic:|fatal:)|error TS\d+|\berror\b[^\n]{0,40}:|\bfailed\b|실패|오류/i

/**
 * 명령의 출력에서 **모델이 볼 것**을 고른다. 상한 안이면 그대로다.
 *
 * 전에는 앞에서부터 6,000자(검증) · 8,000자(명령)만 넘겼다. 시험 1,279개가 도는 `pnpm test` 는 실패 한 건의 사유가 출력의
 * 한가운데에 있고 합계는 맨 끝에 있다 — 모델은 「테스트 출력이 잘렸습니다」 라고 하고는 그 실패를 «원래 있던 것» 으로 넘기고
 * 커밋했다(2026-11-20, 자기가 넣은 문구 키가 다른 언어 파일에 없어서 난 실패였다).
 *
 *   · 성공한 출력 — 앞과 끝.
 *   · 실패한 출력 — **실패를 말하는 줄과 그 둘레**가 먼저, 그리고 끝(합계), 남는 자리에 앞.
 */
export function outputView(text: string, limit: number, failed: boolean): string {
  if (text.length <= limit) return text
  const cut = (from: number, to: number) => text.slice(from, to)
  if (!failed) {
    const head = Math.floor(limit * 0.4)
    return `${cut(0, head)}\n…(가운데 ${(text.length - limit).toLocaleString('en-US')}자 생략)…\n${cut(text.length - (limit - head), text.length)}`
  }
  const lines = text.split('\n')
  const keep = new Set<number>()
  const focusBudget = Math.floor(limit * 0.5)
  let used = 0
  for (let i = 0; i < lines.length && used < focusBudget; i++) {
    if (!FAILURE_LINE.test(lines[i]!)) continue
    for (let k = Math.max(0, i - 2); k <= Math.min(lines.length - 1, i + 10); k++) {
      if (keep.has(k)) continue
      keep.add(k)
      used += lines[k]!.length + 1
    }
  }
  const order = [...keep].sort((a, b) => a - b)
  const focus: string[] = []
  let prev = -2
  for (const i of order) {
    if (i !== prev + 1 && focus.length > 0) focus.push('…')
    focus.push(lines[i]!.slice(0, 400))
    prev = i
  }
  const focusText = focus.join('\n').slice(0, focusBudget)
  const tailChars = Math.floor(limit * 0.35)
  const headChars = Math.max(0, limit - focusText.length - tailChars)
  return [
    headChars > 200 ? `${cut(0, headChars)}\n…(생략)…` : '',
    focusText ? `[출력 가운데 실패를 말하는 줄]\n${focusText}\n…` : '',
    `[출력의 끝]\n${cut(text.length - tailChars, text.length)}`,
  ].filter(Boolean).join('\n')
}

/** 파일 하나의 뼈대에 남기는 선언 수. */
const OUTLINE_MAX = 14
const MEMBER = /^(public|private|protected|static|async|def)\s/
const DECLARATION = /^(export\s+)?(default\s+)?(declare\s+)?(abstract\s+)?(async\s+)?(function\*?|class|interface|type|enum|const|let|var|def|func|fn|public|private|protected|static)\s+[A-Za-z_$]/

/**
 * 파일의 **뼈대** — 맨 바깥의 선언과 클래스의 메서드, 그 줄 번호. 본문을 치운 자리에 남긴다.
 * 선언이 많으면 고르게 솎는다(앞쪽만 남기면 뒤쪽 절반이 없는 파일로 보인다).
 */
export function outlineOf(content: string, max = OUTLINE_MAX): string[] {
  const found: string[] = []
  const lines = content.split('\n')
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    const indent = line.length - line.trimStart().length
    if (indent > 4) continue
    const text = line.trim()
    if (!DECLARATION.test(text)) continue
    // 들여쓴 줄은 클래스의 메서드만 — 함수 안의 지역 변수까지 실으면 뼈대가 아니라 본문이 된다
    if (indent > 0 && !MEMBER.test(text)) continue
    found.push(`${i + 1}: ${text.replace(/\s*[{=(]?\s*$/, '').slice(0, 96)}`)
  }
  if (found.length <= max) return found
  const step = found.length / max
  return Array.from({ length: max }, (_, k) => found[Math.floor(k * step)]!)
}

/**
 * 치우는 도구 결과의 자리에 남길 글 — **읽은 것을 통째로 잃지 않는다.**
 *
 * 전에는 「오래된 도구 결과입니다. 필요하면 다시 부르세요.」 한 줄로 갈음했다. 작은 창의 모델은 그 말대로 다시 읽었고,
 * 다시 읽은 것이 또 치워져 같은 파일을 돌아가며 읽었다(2026-11-20). 이제 무엇이었는지는 남긴다:
 *
 *   · 파일 — 경로 · 줄 수 · 뼈대(선언과 줄 번호). 어디에 무엇이 있는지 알면 다시 읽을 까닭이 준다.
 *   · 명령 — 성공했는지 · 종료 코드 · 출력의 끝. «돌렸고 어떻게 끝났다» 는 사실이 남는다.
 *   · 그 밖 — 전처럼 한 줄.
 */
export function digestCleared(content: unknown): string {
  let v: unknown = null
  if (typeof content === 'string') {
    try { v = JSON.parse(content) } catch { v = null }
  }
  if (v && typeof v === 'object') {
    const r = v as Record<string, unknown>
    const fileOf = (path: unknown, body: unknown) => {
      const text = String(body ?? '')
      return { path: String(path ?? ''), lines: text ? text.split('\n').length : 0, outline: outlineOf(text) }
    }
    const FILE_NOTE = '본문은 창을 비우려고 치웠습니다. 뼈대의 숫자는 줄 번호입니다. 고칠 자리의 원문이 꼭 필요할 때만 다시 읽으세요.'
    if (typeof r.content === 'string' && typeof r.path === 'string') {
      return JSON.stringify({ cleared: true, ...fileOf(r.path, r.content), note: FILE_NOTE })
    }
    if (Array.isArray(r.files)) {
      const files = (r.files as Array<Record<string, unknown>>).slice(0, 8).map((f) =>
        typeof f?.content === 'string' ? fileOf(f.path, f.content) : { path: String(f?.path ?? ''), error: String(f?.error ?? '읽지 못했습니다.') })
      return JSON.stringify({ cleared: true, files, note: FILE_NOTE })
    }
    if (r.ran === true || typeof r.exitCode === 'number') {
      const out = String(r.stdout ?? '').trim() || String(r.stderr ?? '').trim()
      return JSON.stringify({
        cleared: true, ran: true, ok: r.ok === true, ...(typeof r.exitCode === 'number' ? { exitCode: r.exitCode } : {}),
        tail: out.slice(-400),
        note: '오래된 명령 결과라 출력의 끝만 남겼습니다. 이미 돌린 명령입니다. 같은 것을 다시 돌리지 마세요.',
      })
    }
  }
  return JSON.stringify({ cleared: true, note: '오래된 도구 결과입니다. 필요하면 다시 부르세요.' })
}

/**
 * 창이 얼마나 찼는지 **모델이 말해 주지 않을 때만** 쓰는 대략치.
 *
 * 4글자≈1토큰은 영어 기준이고 한국어는 그보다 훨씬 촘촘하다. 그래서 **작게 잡는다** —
 * 틀리더라도 «덜 찼다»가 아니라 «더 찼다»로 틀려야 정리가 늦지 않는다.
 */
export function roughTokens(messages: Array<Record<string, unknown>>): number {
  return Math.ceil(JSON.stringify(messages).length / 2.5)
}

/**
 * 다음 호출에 쓸 정리 단계 — 0 그대로 · 1 치우기 · 2 접기.
 *
 * **단계는 한 턴 안에서 내려가지 않는다.** 내려갈 수 있게 두면 이렇게 된다 —
 * 접어서 토큰이 줄고, 줄었으니 «괜찮네» 하고 원본을 다시 싣고, 다시 넘치고, 또 접는다.
 * 오르내리며 같은 자리를 맴돌면서 호출만 쌓인다. 그래서 한 번 올라간 단계는
 * 그 턴이 끝날 때까지 유지한다.
 */
export function nextTrimLevel(promptTokens: number, current: 0 | 1 | 2, limit: number): 0 | 1 | 2 {
  const { clearAt, compactAt } = contextThresholds(limit)
  const want: 0 | 1 | 2 = promptTokens >= compactAt ? 2 : promptTokens >= clearAt ? 1 : 0
  return want > current ? want : current
}

/**
 * 보내기 **전에** 어림으로 재서, 창을 확실히 넘는 것만 미리 줄인다.
 *
 * 위의 단계는 «방금 요청이 실제로 쓴 토큰» 을 보고 오른다 — 그런데 그 측정은 **첫 요청이 돌아와야** 생긴다.
 * 지난 턴이 길게 쌓인 세션은 첫 요청부터 창의 몇 배를 싣고(2026-11-20: 창 32,768 에 185,432 토큰),
 * 넘치는 요청을 거절하지 않고 끝까지 읽는 서버(Ollama 의 MLX 실행기)에서는 그 한 번이 5분을 넘겨 끊긴다.
 * 돌아온 적이 없으니 단계도 오르지 않고, 접히지도 않아 **그 세션은 그 뒤로 영영 실패한다.**
 *
 * 그래서 보내는 자리에서 어림으로 한 번 잰다. 어림은 거칠다 — 창의 75% 를 넘을 때만 손댄다
 * (나머지는 도구 설명과 답을 쓸 자리다). 그 아래에서는 지금처럼 측정을 기다린다: 멀쩡한 창에서
 * 도구 결과를 미리 지우면 모델이 같은 파일을 두 번 읽는다.
 *
 * 접고도(2단계) 넘치면 남긴 꼬리를 앞에서부터 더 줄인다 — 꼬리의 도구 결과 하나가 창보다 클 수 있다.
 * 마지막 메시지(지금 한 말)는 언제나 남긴다.
 */
export function fitToWindow(
  messages: Array<Record<string, unknown>>,
  level: 0 | 1 | 2,
  limit: number,
  summarize?: (folded: Array<Record<string, unknown>>, count: number) => string | null,
): { sent: Array<Record<string, unknown>>; level: 0 | 1 | 2 } {
  const budget = Math.floor(limit * 0.75)
  let lv = level
  let sent = applyTrim(messages, lv, summarize)
  while (lv < 2 && roughTokens(sent) >= budget) {
    lv = (lv + 1) as 1 | 2
    sent = applyTrim(messages, lv, summarize)
  }
  if (lv < 2 || roughTokens(sent) < budget) return { sent, level: lv }

  // 접힌 모양은 [system, 접힌 자리의 말, ...꼬리] 다(접을 것이 없었으면 [system, ...꼬리]) — 머리는 두고 꼬리만 줄인다
  const head = sent.length > 2 && sent[1]?.role === 'user' && sent !== messages ? 2 : 1
  let tail = sent.slice(head)
  while (tail.length > 1 && roughTokens([...sent.slice(0, head), ...tail]) >= budget) {
    tail = tail.slice(1)
    // 도구 응답으로 시작하면 안 된다 — 부른 assistant 가 잘려 나갔다(짝 없는 응답은 요청째 거절된다)
    while (tail.length > 1 && tail[0]?.role === 'tool') tail = tail.slice(1)
  }
  return { sent: [...sent.slice(0, head), ...tail], level: lv }
}

/**
 * 같은 것을 몇 번째 읽으면 멈추나 — 그 사이에 바꾼 것(편집 · 명령)이 없을 때.
 *
 * 연달아 같은 호출을 세는 것만으로는 못 잡는다: 작은 창의 모델은 파일 A·B·C·D 를 **돌아가며** 읽는다 — 읽은 내용이
 * 치워지고, 「이미 읽은 파일」 만 남고, 다시 읽는다(2026-11-20: 파일 하나를 한 턴에 열두 번). 네 번째에서 멈춘다.
 */
export const REREAD_LIMIT = 4

/**
 * 이 호출이 «다시 보는» 것의 열쇠들 — 읽기 · 찾기 · 목록처럼 **아무것도 바꾸지 않는 호출**만 센다.
 * `read_file` 은 파일마다 하나(여럿을 한 번에 읽어도 파일마다 센다 — 묶는 방식만 바꿔 되풀이하는 것도 잡는다).
 * 경로는 끝의 네 토막으로 견준다(같은 파일을 절대 경로로도, 작업 폴더 기준으로도 부른다).
 */
export function rereadKeys(name: string, args: Record<string, unknown>): string[] {
  if (name === 'read_file') {
    const paths = [
      ...(Array.isArray(args.paths) ? args.paths : []),
      ...(args.path !== undefined ? [args.path] : []),
    ].map((x) => String(x ?? '').trim().replace(/^["']|["']$/g, '')).filter(Boolean)
    const rest = Object.keys(args).filter((k) => k !== 'path' && k !== 'paths').sort().map((k) => `${k}=${JSON.stringify(args[k])}`).join('&')
    return [...new Set(paths)].map((x) => `read_file:${x.split('/').filter(Boolean).slice(-4).join('/')}${rest ? `?${rest}` : ''}`)
  }
  return [`${name}:${JSON.stringify(args)}`]
}

/**
 * 되풀이 읽기를 센다 → 한도를 넘긴 열쇠(없으면 `null`). `counts` 는 부르는 쪽이 들고 있다가
 * **무언가를 바꾼 뒤에는 비운다** — 고친 뒤에 다시 읽는 것은 되풀이가 아니라 확인이다.
 */
export function countReread(counts: Map<string, number>, name: string, args: Record<string, unknown>, limit = REREAD_LIMIT): string | null {
  let over: string | null = null
  for (const key of rereadKeys(name, args)) {
    const n = (counts.get(key) ?? 0) + 1
    counts.set(key, n)
    if (n >= limit && over === null) over = key
  }
  return over
}

/**
 * 글이 **같은 말을 되풀이하고 있는가** — 자라는 중인 «생각» 을 끊을지 정한다.
 *
 * 작은 모델은 낮은 온도에서 생각이 고리에 빠진다: 같은 문단 서너 개를 글자 하나 다르지 않게 돌려 쓰다가
 * 출력 상한(8,000 토큰)에서 잘린다(2026-11-20 — 「사용자에게 정중하게 사과하고 … 로컬에서 할 수 있는 일만 말해야 합니다」
 * 가 스무 번 넘게 돌았다). 초당 20토큰 안팎이면 그 한 번이 5분이고, 잘린 뒤 다시 부른 것도 같은 고리에 빠진다.
 *
 * 판정: **끝 200자가 최근 글 안에 세 번 넘게** 그대로 있다. 생각하는 글이 200자짜리 같은 토막을 세 번 쓰는 일은
 * 고리 말고는 없다. 코드나 도구 인자에는 쓰지 않는다 — 거기서는 같은 줄이 되풀이되는 것이 정상이다.
 */
export const LOOP_PROBE_CHARS = 200
export const LOOP_REPEATS = 3
export function isLooping(text: string): boolean {
  if (text.length < LOOP_PROBE_CHARS * (LOOP_REPEATS + 1)) return false
  const probe = text.slice(-LOOP_PROBE_CHARS)
  // 공백만이거나 같은 글자만 이어진 꼬리(줄 긋기 · 빈 줄)는 고리가 아니다
  if (new Set(probe.replace(/\s/g, '')).size < 12) return false
  let count = 0
  let at = 0
  while ((at = text.indexOf(probe, at)) >= 0) {
    count += 1
    if (count >= LOOP_REPEATS) return true
    // 겹쳐 세지 않는다 — 고리의 한 바퀴는 꼬리보다 길다
    at += probe.length
  }
  return false
}

/** 실행되지 않은 도구 호출 자리에 채우는 응답. */
export const UNANSWERED_TOOL = JSON.stringify({ error: '실행하지 않았습니다 — 턴이 이 호출 전에 멈췄습니다.' })

/**
 * **부른 도구마다 응답이 하나씩 있게** 짝을 맞춘다.
 *
 * 루프가 도구 호출 묶음 한가운데서 멈추면(같은 호출 반복 · 호출 상한 · 중단 · 오류) assistant 의
 * `tool_calls` 중 일부만 응답을 갖는다. 그 기록이 다음 턴의 앞대화로 실리면 모델 쪽이
 * «응답 없는 도구 호출» 로 요청째 거절한다 — 사람에게는 세션이 그 뒤로 영영 안 도는 것으로 보인다.
 *
 * 빠진 자리에는 «실행하지 않았다» 를 채운다. 지어낸 결과가 아니라 사실이다.
 * 앞의 assistant 가 부르지 않은 도구 응답(짝 없는 응답)은 버린다 — 그것도 같은 이유로 거절된다.
 */
export function pairToolCalls(messages: Array<Record<string, unknown>>): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = []
  let open: string[] = []
  /** 빠진 응답을 넣을 자리 — 그 묶음의 마지막 도구 응답 바로 뒤(없으면 assistant 바로 뒤). */
  let at = -1
  const flush = () => {
    if (open.length > 0) {
      out.splice(at, 0, ...open.map((id) => ({ role: 'tool', tool_call_id: id, content: UNANSWERED_TOOL })))
    }
    open = []
  }
  for (const m of messages) {
    if (m.role === 'tool') {
      const id = String(m.tool_call_id ?? '')
      if (!open.includes(id)) continue // 부른 적 없는 응답
      open = open.filter((x) => x !== id)
      out.push(m)
      at = out.length
      continue
    }
    // 그림 메시지처럼 도구 응답 사이에 끼는 user 는 그대로 두고, 다음 assistant 앞에서 닫는다
    if (m.role === 'assistant') flush()
    out.push(m)
    if (m.role === 'assistant' && Array.isArray(m.tool_calls)) {
      open = (m.tool_calls as Array<{ id?: unknown }>).map((c) => String(c?.id ?? '')).filter(Boolean)
      at = out.length
    }
  }
  flush()
  return out
}
