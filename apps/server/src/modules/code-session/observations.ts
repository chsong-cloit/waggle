/**
 * 접힌 자리에 **무엇을 했는지**를 남긴다.
 *
 * 3단계 접기는 앞부분을 「대화 30개가 접혔습니다」 한 줄로 갈음했다. 토큰은
 * 확실히 줄지만, 같이 사라지는 게 있다 — **「그 함수는 건드리지 않기로 했다」**
 * 같은 결정이다. 모델은 그걸 잊고 곧장 다시 건드린다. 사람이 보기엔
 * 「아까 말했잖아」다.
 *
 * ## 요약하지 않고 «기록»한다
 *
 * 요약을 모델에게 시키면 두 가지가 나빠진다. 접는 일에 돈과 시간이 들고,
 * 무엇보다 **그 요약이 또 틀릴 수 있다.** 여기서는 오간 메시지에서 사실만
 * 기계적으로 뽑는다 — 어느 파일을 읽었는지, 무엇을 고쳤는지, 어떤 명령이
 * 돌았는지, 할 일 목록이 어떤 상태인지. 뽑은 것은 **의역이 아니라 그대로**다.
 *
 * ## 할 일 목록이 곧 결정 기록이다
 *
 * 「무엇을 할 것인가」와 「무엇을 안 하기로 했는가」는 대개 할 일 목록에 있다.
 * 그래서 접을 때 목록은 **통째로 살린다** — 이게 이 파일에서 제일 중요한 규칙이다.
 */

export interface Observations {
  /** 읽은 파일 — 다시 읽지 않아도 되는지 판단하는 근거. */
  read: string[]
  /** 고치자고 제안했거나 실제로 고친 파일. */
  edited: string[]
  /** 돌린 명령 — 무엇을 이미 시도했는지. */
  ran: string[]
  /** 조사한 갈래의 질문. */
  probed: string[]
  /** 마지막으로 세운 할 일 목록 — **결정 기록이라 통째로 살린다.** */
  todos: Array<{ text: string; state: string }>
  /** 사람이 도중에 덧붙인 말 — 방향을 바꾼 지점이라 잃으면 안 된다. */
  steers: string[]
}

const EMPTY: Observations = { read: [], edited: [], ran: [], probed: [], todos: [], steers: [] }

/** 같은 것을 두 번 적지 않되 순서는 지킨다. */
function uniq(xs: string[], cap: number): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const x of xs) {
    if (!x || seen.has(x)) continue
    seen.add(x)
    out.push(x)
    if (out.length >= cap) break
  }
  return out
}

/**
 * 메시지 흐름에서 **사실만** 뽑는다.
 *
 * 도구 호출은 `assistant` 메시지의 `tool_calls` 에 인자까지 그대로 들어 있다.
 * 그래서 도구 결과가 치워졌어도(2단계) **무엇을 불렀는지는 남아 있다** —
 * 여기서 읽어 내는 게 바로 그것이다.
 */
export function observe(messages: Array<Record<string, unknown>>): Observations {
  const read: string[] = []
  const edited: string[] = []
  const ran: string[] = []
  const probed: string[] = []
  const steers: string[] = []
  let todos: Array<{ text: string; state: string }> = []

  for (const m of messages) {
    if (m.role === 'user' && typeof m.content === 'string' && m.content.startsWith('[진행 중에 사람이 덧붙였습니다]')) {
      steers.push(m.content.replace('[진행 중에 사람이 덧붙였습니다] ', ''))
      continue
    }
    const calls = Array.isArray(m.tool_calls) ? (m.tool_calls as Array<Record<string, any>>) : []
    for (const c of calls) {
      const name = c?.function?.name
      let a: Record<string, unknown> = {}
      try { a = JSON.parse(c?.function?.arguments || '{}') } catch { /* 깨진 인자는 건너뛴다 */ }

      if (name === 'read_file') read.push(String(a.path ?? ''))
      else if (name === 'edit_file' || name === 'propose_edit') edited.push(String(a.path ?? ''))
      else if (name === 'propose_command' || name === 'run_verify') {
        ran.push([String(a.command ?? ''), ...(Array.isArray(a.args) ? a.args.map(String) : [])].join(' ').trim())
      } else if (name === 'probe') {
        for (const q of Array.isArray(a.questions) ? a.questions : []) probed.push(String(q))
      } else if (name === 'write_todos') {
        // **마지막 목록이 이긴다** — 목록은 갱신되는 것이지 쌓이는 게 아니다
        const items = Array.isArray(a.items) ? a.items : Array.isArray(a.todos) ? a.todos : []
        todos = items.map((t: any) => ({
          text: String(t?.text ?? t ?? ''),
          state: String(t?.state ?? 'todo'),
        })).filter((t: { text: string }) => t.text)
      }
    }
  }

  return {
    read: uniq(read, 40),
    edited: uniq(edited, 40),
    ran: uniq(ran, 20),
    probed: uniq(probed, 10),
    todos,
    steers: uniq(steers, 10),
  }
}

/** 아무것도 안 했는가 — 그러면 굳이 기록을 실을 이유가 없다. */
export function isEmpty(o: Observations): boolean {
  return o.read.length + o.edited.length + o.ran.length + o.probed.length + o.todos.length + o.steers.length === 0
}

/**
 * 기록을 모델이 읽을 한 덩이로.
 *
 * 「접혔습니다」만 있는 것과 이것의 차이가 요점이다 — 앞을 접어도
 * **무엇을 이미 해 봤는지**는 남아서, 같은 파일을 또 읽거나 같은 명령을
 * 또 돌리지 않는다.
 */
/**
 * 접힌 자리의 글에 **지금 받은 요청**을 싣는 틀.
 *
 * 접기는 최근 메시지 스무 개만 남긴다. 도구를 스무 번쯤 부른 턴에서는 **이 턴의 요청 자체**가 접힌 쪽으로 넘어간다.
 * 그 자리에 남는 것은 「이미 읽은 파일」 과 지난 턴에 사람이 덧붙인 말뿐이라, 모델은 지금 무엇을 하라고 했는지 잊고
 * 지난 일로 돌아갔다(2026-11-20 — 「서버에 배포」 를 받은 턴이 앞 턴의 버그를 다시 조사하며 같은 파일 다섯 개를 12분 동안
 * 되풀이해 읽었다. 지난 턴의 덧붙인 말에는 「이게 최신 방향입니다」 가 붙어 있었다).
 */
export interface FoldFrame {
  /** 이 턴에서 사람이 한 요청 — 사람이 친 그대로. */
  request: string
  /** **지난 턴들에서** 사람이 덧붙인 말. 이 턴의 것은 `Observations.steers` 로 온다. */
  earlierSteers?: string[]
}

export function render(o: Observations, foldedCount: number, frame?: FoldFrame): string {
  const parts: string[] = [
    `[앞부분 ${foldedCount}개가 맥락 창을 비우려고 접혔습니다. **아래 보이는 것이 처음이 아닙니다.**`,
    '접히기 전까지 한 일은 이렇습니다 — 이미 한 것을 다시 하지 마세요.]',
  ]

  if (frame && frame.request.trim()) {
    // 요청이 맨 앞이다. 나머지는 전부 이 요청을 하다가 생긴 기록이거나, 그 앞 요청의 기록이다.
    parts.push(
      '', '## 지금 받은 요청 — **이 턴에서 할 일은 이것입니다**',
      frame.request.trim().slice(0, 2000),
      '아래의 기록은 참고입니다. 지난 요청의 일을 다시 시작하지 마세요. 이 요청에 필요한 것만 하세요.',
    )
  }

  if (o.todos.length > 0) {
    // 목록이 먼저다. 「무엇을 하기로 했는가」가 나머지 사실보다 앞선다.
    parts.push('', '## 세워 둔 할 일')
    for (const t of o.todos) {
      const mark = t.state === 'done' ? '완료' : t.state === 'doing' ? '진행 중' : '남음'
      parts.push(`- [${mark}] ${t.text}`)
    }
  }
  if (o.steers.length > 0) {
    parts.push('', frame
      ? '## 이 요청을 하는 동안 사람이 덧붙인 말 — **이게 최신 방향입니다**'
      : '## 도중에 사람이 덧붙인 말 — **이게 최신 방향입니다**')
    for (const s of o.steers) parts.push(`- ${s}`)
  }
  const earlier = (frame?.earlierSteers ?? []).filter((x) => !o.steers.includes(x))
  if (earlier.length > 0) {
    parts.push('', '## 지난 요청 때 사람이 덧붙인 말 (그때의 방향입니다 — 지금 요청과 어긋나면 지금 요청을 따르세요)')
    for (const s of earlier) parts.push(`- ${s}`)
  }
  if (o.edited.length > 0) parts.push('', `## 고친 파일\n${o.edited.map((p) => `- ${p}`).join('\n')}`)
  if (o.read.length > 0) parts.push('', `## 이미 읽은 파일\n${o.read.map((p) => `- ${p}`).join('\n')}`)
  if (o.ran.length > 0) parts.push('', `## 이미 돌린 명령\n${o.ran.map((c) => `- \`${c}\``).join('\n')}`)
  if (o.probed.length > 0) parts.push('', `## 이미 조사한 것\n${o.probed.map((q) => `- ${q}`).join('\n')}`)

  parts.push('', frame
    // 「다시 필요하면 도구로 확인하세요」 만 있으면 작은 창의 모델은 같은 파일을 읽고, 접히고, 또 읽는다
    ? '파일 내용은 **꼭 필요할 때만** 다시 읽으세요. 같은 파일을 되풀이해 읽고 있다면 멈추고, 지금 아는 것으로 하거나 무엇이 막혔는지 답하세요.'
    : '내용이 다시 필요하면 도구로 확인하세요.')
  return parts.join('\n')
}

/** 여러 조각의 기록을 하나로 — 턴을 넘어 접힐 때 쓴다. */
export function merge(list: Observations[]): Observations {
  if (list.length === 0) return EMPTY
  return {
    read: uniq(list.flatMap((o) => o.read), 40),
    edited: uniq(list.flatMap((o) => o.edited), 40),
    ran: uniq(list.flatMap((o) => o.ran), 20),
    probed: uniq(list.flatMap((o) => o.probed), 10),
    // 목록은 **가장 나중 것**이 이긴다 — 갱신되는 것이지 합쳐지는 게 아니다
    todos: [...list].reverse().find((o) => o.todos.length > 0)?.todos ?? [],
    steers: uniq(list.flatMap((o) => o.steers), 10),
  }
}
