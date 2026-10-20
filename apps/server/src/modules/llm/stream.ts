/**
 * OpenAI 호환 **스트리밍 응답을 한 덩어리로 되돌린다.**
 *
 * 왜 조각으로 받나 — 추론 모델은 답하기 전에 생각에 토큰을 쓴다. 한 번에 받으면
 * 그 수십 초 동안 서버는 아무것도 모르고, 화면에는 「실행 중」 넉 자만 떠 있다.
 * 사람은 **멈춘 것과 생각하는 것을 구별할 수 없다.**
 *
 * 그렇다고 부르는 쪽을 전부 스트림 모양으로 바꾸지는 않는다. 에이전트 루프는
 * 「한 왕복 = 한 응답」으로 쓰여 있고 그게 읽기 쉽다. 여기서 조각을 모아 예전과
 * **같은 모양**으로 돌려주고, 자라는 동안의 생각·본문만 `onProgress` 로 흘려보낸다.
 *
 * 제공 측 응답을 읽는 일이라 **LLM 포트(`llm/`)에 둔다** — 코딩 세션의 에이전트 루프와
 * 글 모델 호출(`RunService.streamLlmWithNote`, 문서 세션)이 같은 해석기를 쓴다. 두 벌로 두면
 * 조각 경계 처리 같은 것이 한쪽만 고쳐진다.
 */

export interface StreamedChoice {
  message: {
    role?: string
    content?: string | null
    reasoning?: string
    tool_calls?: Array<{ id: string; type: 'function'; function: { name: string; arguments: string } }>
  }
  finish_reason: string | null
}

export interface StreamedCompletion {
  choices: StreamedChoice[]
  usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number }
}

/** 화면에 흘려보내는 간격. 너무 잦으면 글자마다 DB 를 두드린다. */
const FLUSH_MS = 350

/** 자라는 중에 한 번씩 건네주는 것 — 생각과 본문은 **다른 자리**에 간다. */
export interface StreamProgress {
  /** 답하기 전에 하는 생각. 접힌 칸에 흐른다. */
  reasoning: string
  /** 답 본문. 이 턴의 글이 되는 자리에 그대로 흐른다. */
  content: string
}

/**
 * 생각은 **끝을 남긴다.**
 *
 * 길어지면 앞을 버린다 — 지금 무엇을 생각하고 있는지가 화면의 값이고, 서른 홉짜리
 * 턴에서 홉마다 앞부분을 통째로 들고 있으면 `run_step` 이 대화보다 무거워진다.
 */
const THINK_MAX = 8_000

const tail = (s: string): string =>
  s.length <= THINK_MAX ? s : `…(앞부분 줄임)\n${s.slice(-THINK_MAX)}`

/**
 * SSE 본문을 읽어 합친다.
 *
 * **조각이 줄 경계로 오지 않는다.** 한 번의 읽기에 `data:` 줄이 반만 담겨 올 수 있어서,
 * 남은 꼬리를 다음 읽기에 이어 붙인다. 이걸 빼먹으면 긴 응답에서 이따금 JSON 파싱이
 * 깨지고, 그건 「가끔 턴이 죽는다」로 나타난다.
 */
export async function readStream(
  res: Response,
  onProgress?: (p: StreamProgress) => void | Promise<void>,
): Promise<StreamedCompletion> {
  const reader = res.body?.getReader()
  if (!reader) throw new Error('LLM 응답 본문이 없습니다.')

  const decoder = new TextDecoder()
  let buf = ''
  let role = 'assistant'
  let content = ''
  let reasoning = ''
  let finish: string | null = null
  let usage: StreamedCompletion['usage']
  /** 도구 호출은 `index` 별로 조각조각 온다 — 이름과 인자가 나뉘어 오는 것이 정상이다. */
  const calls = new Map<number, { id: string; name: string; args: string }>()

  let lastFlush = 0
  let dirty = false
  const flush = async (force = false) => {
    if (!onProgress || !dirty) return
    const now = Date.now()
    if (!force && now - lastFlush < FLUSH_MS) return
    lastFlush = now
    dirty = false
    await onProgress({ reasoning: tail(reasoning), content })
  }

  const take = (line: string) => {
    if (!line.startsWith('data:')) return
    const payload = line.slice(5).trim()
    if (!payload || payload === '[DONE]') return
    let chunk: any
    try { chunk = JSON.parse(payload) } catch { return }

    if (chunk.usage) usage = chunk.usage
    const choice = chunk.choices?.[0]
    if (!choice) return
    if (choice.finish_reason) finish = choice.finish_reason

    const d = choice.delta ?? {}
    if (d.role) role = d.role
    if (typeof d.content === 'string' && d.content) { content += d.content; dirty = true }
    // 제공 측마다 이름이 다르다 — 둘 다 받는다. 하나만 보면 모델을 바꿨을 때
    // 「생각이 안 보인다」가 되고, 그건 붙은 적 없는 것과 같다.
    const think = d.reasoning ?? d.reasoning_content
    if (typeof think === 'string' && think) { reasoning += think; dirty = true }

    for (const t of d.tool_calls ?? []) {
      const i = typeof t.index === 'number' ? t.index : 0
      const cur = calls.get(i) ?? { id: '', name: '', args: '' }
      if (t.id) cur.id = t.id
      if (t.function?.name) cur.name += t.function.name
      if (t.function?.arguments) cur.args += t.function.arguments
      calls.set(i, cur)
    }
  }

  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    buf += decoder.decode(value, { stream: true })
    let nl: number
    while ((nl = buf.indexOf('\n')) >= 0) {
      take(buf.slice(0, nl).trim())
      buf = buf.slice(nl + 1)
    }
    await flush()
  }
  take(buf.trim())
  await flush(true)

  const toolCalls = [...calls.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([, c]) => ({ id: c.id, type: 'function' as const, function: { name: c.name, arguments: c.args } }))
    .filter((c) => c.function.name)

  return {
    choices: [{
      message: {
        role,
        content: content || null,
        ...(reasoning ? { reasoning: tail(reasoning) } : {}),
        ...(toolCalls.length ? { tool_calls: toolCalls } : {}),
      },
      finish_reason: finish,
    }],
    ...(usage ? { usage } : {}),
  }
}
