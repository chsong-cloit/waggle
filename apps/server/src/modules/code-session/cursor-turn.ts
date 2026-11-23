/**
 * Cursor 에이전트의 **실행 한 번**을 Waggle 의 **왕복 여러 번**으로 푼다.
 *
 * Waggle 의 코딩 세션은 「모델을 한 번 부른다 → 도구 호출을 받는다 → 직접 실행한다 → 결과를 싣고 다시 부른다」 를
 * 되풀이한다. 승인 카드 · 권한 규칙 · 감사 기록 · 브로커가 전부 그 «직접 실행한다» 에 걸려 있다.
 * Cursor SDK 는 반대다 — 에이전트가 루프를 쥐고, 도구는 우리가 준 콜백(`customTools.execute`)으로 부른다.
 *
 * 그래서 콜백을 **멈춰 세운다.** 모델이 도구를 부르면 콜백은 답하지 않고 기다리고, 그 호출을 Waggle 에
 * 「모델이 이 도구를 불렀다」 로 돌려준다. Waggle 이 실행하고 다음 왕복에 결과를 실어 오면 그때 콜백이 답한다.
 * Cursor 쪽에서는 도구가 좀 오래 걸린 것이고, Waggle 쪽에서는 모델을 한 번 더 부른 것이다.
 *
 * 그러면 남는 것: 승인 카드 · deny 규칙 · 브로커 · 실행 단계 · 감사 기록. 전부 Waggle 의 길 그대로다.
 * Cursor 의 자체 도구(파일 · 셸)는 끈다(`tools: ['mcp']`) — 파일은 서버가 아니라 사람의 컴퓨터에 있다.
 *
 * ⚠ 이 파일은 상대 경로 런타임 import 를 하지 않는다 — 단위 시험(`cursor-turn.unit.ts`)이 바로 읽는다.
 *    SDK 도 여기서 부르지 않는다. 진짜 SDK 는 `cursor-sdk.ts` 가 `AgentHandle` 모양으로 감싼다.
 */

/** OpenAI 모양의 메시지 — `AgentService` 가 쌓는 것 그대로다. */
export type ChatMessage = Record<string, unknown>

/** OpenAI 모양의 도구 정의. */
export interface ToolSpec {
  type: 'function'
  function: { name: string; description?: string; parameters?: Record<string, unknown> }
}

export interface ToolCallOut {
  id: string
  type: 'function'
  function: { name: string; arguments: string }
}

/** 한 왕복의 답 — `callLlmWith` 가 돌려주는 것과 같은 모양이다. */
export interface TurnReply {
  content: string | null
  tool_calls?: ToolCallOut[]
  reasoning?: string
}

/** Cursor 에 내주는 도구 하나 — `execute` 가 멈춰 서는 자리다. */
export interface BridgeTool {
  description: string
  inputSchema: Record<string, unknown>
  execute(args: Record<string, unknown>): Promise<string>
}

export interface RunEnd {
  status: 'finished' | 'error' | 'cancelled'
  /** 실행의 마지막 답. 조각으로 받은 글이 없을 때만 쓴다. */
  result?: string
  error?: string
}

export interface RunHandle {
  done: Promise<RunEnd>
  cancel(): Promise<void>
}

export interface SendHooks {
  tools: Record<string, BridgeTool>
  onText(delta: string): void
  onThinking(delta: string): void
}

/** SDK 의 에이전트에서 이 파일이 쓰는 것만. */
export interface AgentHandle {
  readonly id: string
  send(text: string, hooks: SendHooks): Promise<RunHandle>
  close(): void
}

/** 화면에 흘려보낼 자리 — `llm/stream.ts` 의 `StreamProgress` 와 같은 모양. */
export type Progress = (p: { reasoning: string; content: string }) => void | Promise<void>

/** 실행되지 않은 호출에 돌려주는 말 — 모델이 결과를 지어내지 않게 사실만 적는다. */
export const NOT_RUN = '[이 호출은 실행되지 않았습니다. 결과가 없습니다. 필요하면 다시 부르세요.]'
/** 지금 왕복에 없는 도구를 불렀을 때 — Waggle 까지 올리지 않고 여기서 돌려보낸다. */
export const notOffered = (name: string) =>
  `[${name} 은 지금 쓸 수 없는 도구입니다. 부르지 말고, 쓸 수 있는 도구로 하거나 지금까지 확인한 것으로 답하세요.]`

type Json = Record<string, unknown>
const isObject = (v: unknown): v is Json => !!v && typeof v === 'object' && !Array.isArray(v)

/**
 * 모델이 낸 인자를 **도구의 모양에 맞춰 바로잡는다** — 뜻이 분명할 때만.
 *
 * Cursor 의 모델은 우리 도구를 MCP 로 부르는데, 모양을 어기고도 호출이 그대로 넘어온다(받는 쪽이 걸러 주지 않는다).
 * 실제로 본 것: `edit_file` 을 `{ path, search, replace }` 로 불렀다(모양은 `edits: [{ search, replace }]`). Waggle 은
 * 「편집 0곳을 적용했다」 고 답했고, 모델은 파일이 그대로인 것을 보고 같은 일을 되풀이하다 전체 쓰기로 돌아갔다.
 *  · 배열 · 객체 자리에 **JSON 글자**가 왔으면 풀어 넣는다.
 *  · 꼭 있어야 하는 «객체의 배열» 이 없고, 그 원소의 칸이 **맨 위에 평평하게** 와 있으면 원소 하나로 묶는다.
 * 그래도 꼭 있어야 하는 배열이 없으면 `missing` 에 적는다 — 부른 쪽이 실행하지 않고 모양을 알려 돌려보낸다.
 * 값을 지어내지 않는다. 다른 칸(글자 · 수)이 빠진 것은 건드리지 않는다 — 그 판단은 도구가 한다.
 */
export function repairArgs(schema: Json | undefined, given: Json): { args: Json; missing: string[]; repaired: string[] } {
  const args: Json = { ...given }
  const repaired: string[] = []
  const props = isObject(schema?.properties) ? (schema!.properties as Record<string, Json>) : {}
  const required = Array.isArray(schema?.required) ? (schema!.required as unknown[]).map(String) : []
  for (const [name, spec] of Object.entries(props)) {
    const want = spec?.type
    if ((want === 'array' || want === 'object') && typeof args[name] === 'string') {
      try {
        const parsed: unknown = JSON.parse(args[name] as string)
        if (want === 'array' ? Array.isArray(parsed) : isObject(parsed)) { args[name] = parsed; repaired.push(name) }
      } catch { /* JSON 이 아니다 — 그대로 둔다 */ }
    }
  }
  const missing: string[] = []
  for (const name of required) {
    const spec = props[name]
    if (spec?.type !== 'array') continue
    if (Array.isArray(args[name])) continue
    const item = isObject(spec.items) ? (spec.items as Json) : null
    const itemProps = item && isObject(item.properties) ? Object.keys(item.properties as Json) : []
    const itemRequired = item && Array.isArray(item.required) ? (item.required as unknown[]).map(String) : itemProps
    // 원소의 칸이 맨 위에 와 있는가 — 맨 위의 칸과 이름이 겹치는 것은 옮기지 않는다(무엇의 것인지 알 수 없다)
    const movable = itemProps.filter((k) => !(k in props))
    if (item?.type === 'object' && itemRequired.length > 0 && itemRequired.every((k) => movable.includes(k) && k in args)) {
      const one: Json = {}
      for (const k of movable) if (k in args) { one[k] = args[k]; delete args[k] }
      args[name] = [one]
      repaired.push(name)
    } else missing.push(name)
  }
  return { args, missing, repaired }
}

/** 모양이 맞지 않아 실행하지 않은 호출에 돌려주는 말 — 무엇이 빠졌고 어떤 모양이어야 하는지. */
export const badShape = (name: string, missing: string[], schema: Json | undefined) =>
  `[${name} 을 실행하지 않았습니다. 인자의 모양이 도구와 다릅니다: ${missing.join(', ')} 가 없습니다. ` +
  `이 도구의 인자 모양은 ${JSON.stringify(schema ?? {}).slice(0, 900)} 입니다. 모양에 맞춰 다시 부르세요.]`

const text = (v: unknown): string => {
  if (typeof v === 'string') return v
  // 그림이 섞인 내용은 글 조각만 잇는다 — 그림은 이 길로 넘기지 않는다
  if (Array.isArray(v)) {
    return v
      .map((p) => (p && typeof p === 'object' && typeof (p as { text?: unknown }).text === 'string' ? (p as { text: string }).text : ''))
      .filter(Boolean)
      .join('\n')
  }
  return v == null ? '' : String(v)
}

export interface Tail {
  /** 마지막 assistant 메시지가 부른 도구의 id — 이어 가는 왕복인지 가리는 열쇠다. */
  callIds: string[]
  /** 그 뒤에 실린 도구 결과. */
  results: Map<string, string>
  /** 그 뒤에 실린 사람 쪽 말(끼어든 말 · 되묻는 말 · 멈춘 사유). */
  notes: string[]
}

/**
 * 메시지 끝에서 「지난 왕복 뒤에 새로 실린 것」 을 읽는다.
 *
 * Waggle 은 창이 차면 앞쪽 메시지를 접고 치운다 — 배열의 길이나 자리로는 «새것» 을 가릴 수 없다.
 * 끝은 건드리지 않으므로 마지막 assistant 뒤만 본다.
 */
export function readTail(messages: ChatMessage[]): Tail {
  let last = -1
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i]!.role === 'assistant') { last = i; break }
  }
  const callIds: string[] = []
  if (last >= 0) {
    const calls = messages[last]!.tool_calls
    if (Array.isArray(calls)) {
      for (const c of calls) {
        const id = (c as { id?: unknown })?.id
        if (typeof id === 'string') callIds.push(id)
      }
    }
  }
  const results = new Map<string, string>()
  const notes: string[] = []
  for (const m of messages.slice(last + 1)) {
    if (m.role === 'tool' && typeof m.tool_call_id === 'string') results.set(m.tool_call_id, text(m.content))
    else if (m.role === 'user') {
      const t = text(m.content).trim()
      if (t) notes.push(t)
    }
  }
  return { callIds, results, notes }
}

/** 지난 대화를 글로 옮길 때의 상한 — 끝(최근)을 남긴다. */
export const HISTORY_CHARS = 40_000

/**
 * 새 실행을 여는 첫 글.
 *
 * Cursor 에이전트는 자기 대화를 스스로 들고 있다. 이어 붙은 에이전트(`resumed`)에는 이번 턴의 말만 보내고,
 * 새로 만든 에이전트(처음이거나 · 저장소가 비었거나 · 앞 턴을 다른 실행기가 돌렸거나)에는 지난 대화를 글로 옮겨 준다.
 * Waggle 의 시스템 프롬프트(컨벤션 · 팀 문서 목록 · 이 세션의 형편)는 턴마다 새로 지어지므로 매번 싣는다 —
 * `withSystem` 이 꺼져 있으면 호출한 쪽이 SDK 의 `systemPrompt` 로 따로 넘긴 것이다.
 */
export function openingPrompt(messages: ChatMessage[], o: { resumed: boolean; withSystem: boolean }): string {
  const system = messages.filter((m) => m.role === 'system').map((m) => text(m.content).trim()).filter(Boolean)
  const rest = messages.filter((m) => m.role !== 'system')
  let last = -1
  for (let i = rest.length - 1; i >= 0; i--) {
    if (rest[i]!.role === 'assistant') { last = i; break }
  }
  const now = rest.slice(last + 1).filter((m) => m.role === 'user').map((m) => text(m.content).trim()).filter(Boolean)
  const parts: string[] = []
  if (o.withSystem && system.length) {
    parts.push(`[Waggle 의 지침입니다. 이 대화에서 늘 따르세요.]\n${system.join('\n\n')}`)
  }
  if (!o.resumed && last >= 0) {
    const lines: string[] = []
    for (const m of rest.slice(0, last + 1)) {
      const t = text(m.content).trim()
      if (m.role === 'user' && t) lines.push(`사람: ${t}`)
      else if (m.role === 'assistant' && t) lines.push(`AI: ${t}`)
      // 도구 호출과 결과는 옮기지 않는다 — 길고, 지금의 파일과 다를 수 있다. 필요하면 다시 읽는다.
    }
    let history = lines.join('\n\n')
    if (history.length > HISTORY_CHARS) history = `(앞부분 생략)\n${history.slice(-HISTORY_CHARS)}`
    if (history) {
      parts.push(
        '[이 세션의 지난 대화입니다. **이미 지나간 일입니다** — 여기 적힌 요청을 다시 수행하지 마세요. 지금 받은 요청은 맨 아래에 따로 있습니다. ' +
          '도구 호출과 그 결과는 옮기지 않았습니다. 파일의 지금 내용은 다시 읽어 확인하세요.]\n' + history,
      )
    }
  }
  /**
   * 앞에 지침이나 지난 대화가 실렸으면 «지금 받은 말» 에 이름표를 붙인다. 없으면 긴 글의 끝에 묻혀,
   * 배포를 하던 세션에 「너의 모델은 뭐야」 를 물었을 때 모델이 지난 대화의 배포를 이어 갔다.
   */
  const current = now.length ? now.join('\n\n') : '이어서 진행하세요.'
  parts.push(parts.length > 0 ? `[지금 받은 요청입니다. 이 말에 답하세요.]\n${current}` : current)
  return parts.join('\n\n---\n\n')
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

export interface ConversationOptions {
  /** 나란히 온 도구 호출을 한 왕복으로 묶으려고 기다리는 시간. */
  settleMs?: number
  /** 화면에 흘려보내는 간격. */
  flushMs?: number
  /** 이만큼 아무 소식이 없으면 실행을 끊는다. */
  idleMs?: number
  /** 한 왕복에서 «없는 도구» 를 이만큼 부르면 실행을 끊는다 — 같은 거절을 끝없이 되풀이하지 않게. */
  maxRefusals?: number
  /** 도구 호출 id 의 머리말 — 대화마다 달라야 한다(여러 대화의 id 가 한 곳에서 견줘진다). */
  idPrefix: string
  now?: () => number
}

interface Pending {
  name: string
  resolve: (out: string) => void
}

/**
 * Cursor 에이전트 하나와의 대화 — 실행을 열고, 도구 호출에서 멈추고, 결과를 받아 잇는다.
 *
 * 한 번에 하나의 `step` 만 돈다(Waggle 의 루프가 차례로 부른다).
 */
export class CursorConversation {
  private readonly agent: AgentHandle
  private readonly settleMs: number
  private readonly flushMs: number
  private readonly idleMs: number
  private readonly maxRefusals: number
  private readonly idPrefix: string
  private readonly now: () => number

  private run: RunHandle | null = null
  private end: RunEnd | null = null
  private readonly pending = new Map<string, Pending>()
  /** 모델이 불렀고 아직 Waggle 에 넘기지 않은 호출. */
  private fresh: ToolCallOut[] = []
  /** Waggle 에 넘겼고 결과를 기다리는 호출 — 다음 왕복이 답할 것은 이것뿐이다. */
  private readonly handed = new Set<string>()
  private offered = new Set<string>()
  private body = ''
  private thinking = ''
  private refusals = 0
  private seq = 0
  private lastActivity = 0
  private wake: (() => void) | null = null
  private closed = false
  /** 이 대화에서 실행을 연 횟수 — 0 이면 아직 첫 글을 보내지 않았다. */
  runs = 0

  constructor(agent: AgentHandle, o: ConversationOptions) {
    this.agent = agent
    this.settleMs = o.settleMs ?? 150
    this.flushMs = o.flushMs ?? 350
    this.idleMs = o.idleMs ?? 180_000
    this.maxRefusals = o.maxRefusals ?? 6
    this.idPrefix = o.idPrefix
    this.now = o.now ?? Date.now
  }

  get agentId(): string { return this.agent.id }

  /** 모델이 도구 결과를 기다리며 서 있는가 — 서 있으면 새 글을 보낼 수 없다. */
  get waiting(): boolean { return this.pending.size > 0 }

  /** 이 id 들이 이 대화가 기다리는 호출인가. */
  owns(ids: string[]): boolean { return ids.some((id) => this.pending.has(id)) }

  private poke(): void {
    this.lastActivity = this.now()
    const w = this.wake
    this.wake = null
    if (w) w()
  }

  private toolsFor(specs: ToolSpec[]): Record<string, BridgeTool> {
    const out: Record<string, BridgeTool> = {}
    for (const spec of specs) {
      const name = spec.function.name
      const schema = spec.function.parameters
      out[name] = {
        description: spec.function.description ?? '',
        inputSchema: schema ?? { type: 'object', properties: {} },
        execute: (args) => this.called(name, args, schema),
      }
    }
    return out
  }

  /** 모델이 도구를 불렀다 — 답하지 않고 선다. Waggle 이 결과를 실어 올 때 답한다. */
  private called(name: string, given: Record<string, unknown>, schema?: Record<string, unknown>): Promise<string> {
    if (this.closed) return Promise.resolve(NOT_RUN)
    if (!this.offered.has(name)) {
      this.refusals += 1
      this.poke()
      return Promise.resolve(notOffered(name))
    }
    // 모양을 어긴 호출을 그대로 넘기면 Waggle 의 도구가 «한 일 없이 성공» 으로 답할 수 있다 — 바로잡거나 돌려보낸다
    const { args, missing } = repairArgs(schema, given ?? {})
    if (missing.length > 0) {
      this.refusals += 1
      this.poke()
      return Promise.resolve(badShape(name, missing, schema))
    }
    const id = `${this.idPrefix}${++this.seq}`
    return new Promise<string>((resolve) => {
      this.pending.set(id, { name, resolve })
      this.fresh.push({ id, type: 'function', function: { name, arguments: JSON.stringify(args) } })
      this.poke()
    })
  }

  /**
   * 한 왕복 — 기다리던 호출에 결과를 돌려주거나(이어 가기), 새 실행을 연다(`prompt`).
   * 모델이 다시 도구를 부르거나 실행이 끝나면 돌아온다.
   */
  async step(input: { tools: ToolSpec[]; tail: Tail; prompt: string }, onProgress?: Progress): Promise<TurnReply> {
    if (this.closed) throw new Error('닫힌 Cursor 대화입니다.')
    this.offered = new Set(input.tools.map((t) => t.function.name))
    this.refusals = 0
    this.body = ''
    this.thinking = ''
    this.lastActivity = this.now()

    if (this.pending.size > 0) {
      /**
       * 넘긴 호출에만 답한다. Waggle 이 앞의 것을 실행하는 동안 모델이 **뒤늦게 더 부른** 호출은
       * 아직 넘긴 적이 없다 — 「실행되지 않았다」 고 답하면 거짓이 된다. 그대로 두면 아래에서 다음 왕복의 호출로 나간다.
       */
      const ids = [...this.handed].filter((id) => this.pending.has(id))
      // 사람 쪽 말(끼어든 말 · 멈춘 사유)은 따로 보낼 길이 없다 — 마지막 결과 뒤에 붙인다
      const extra = input.tail.notes.length ? `\n\n---\n${input.tail.notes.join('\n\n')}` : ''
      ids.forEach((id, i) => {
        const p = this.pending.get(id)!
        const out = input.tail.results.get(id) ?? NOT_RUN
        this.pending.delete(id)
        p.resolve(i === ids.length - 1 ? out + extra : out)
      })
      this.handed.clear()
    } else {
      this.end = null
      this.runs += 1
      const run = await this.agent.send(input.prompt, {
        tools: this.toolsFor(input.tools),
        onText: (d) => { this.body += d; this.poke() },
        onThinking: (d) => { this.thinking += d; this.poke() },
      })
      this.run = run
      run.done.then(
        (e) => { if (this.run === run) { this.end = e; this.poke() } },
        (e) => { if (this.run === run) { this.end = { status: 'error', error: e instanceof Error ? e.message : String(e) }; this.poke() } },
      )
    }
    return this.untilStop(onProgress)
  }

  private async untilStop(onProgress?: Progress): Promise<TurnReply> {
    let flushed = ''
    let lastFlush = 0
    const flush = async (force = false) => {
      if (!onProgress) return
      const mark = `${this.thinking.length}:${this.body.length}`
      if (mark === flushed) return
      if (!force && this.now() - lastFlush < this.flushMs) return
      flushed = mark
      lastFlush = this.now()
      await onProgress({ reasoning: this.thinking.slice(-4000), content: this.body })
    }
    for (;;) {
      if (this.fresh.length > 0) {
        // 나란히 부른 호출이 더 오는지 잠깐 본다 — 한 왕복으로 묶는다
        let n = -1
        while (n !== this.fresh.length) { n = this.fresh.length; await sleep(this.settleMs) }
        const calls = this.fresh
        this.fresh = []
        for (const c of calls) this.handed.add(c.id)
        await flush(true)
        return { content: this.body.trim() || null, tool_calls: calls, ...(this.thinking ? { reasoning: this.thinking } : {}) }
      }
      if (this.end) {
        const end = this.end
        this.run = null
        this.settleAll(NOT_RUN)
        if (end.status === 'error') throw new Error(`Cursor 실행이 실패했습니다. ${end.error ?? '사유를 받지 못했습니다.'}`)
        const content = this.body.trim() || (end.result ?? '').trim()
        this.body = content
        await flush(true)
        return { content: content || null, ...(this.thinking ? { reasoning: this.thinking } : {}) }
      }
      if (this.refusals >= this.maxRefusals) {
        await this.stop()
        throw new Error('Cursor 가 쓸 수 없는 도구만 되풀이해 불러 실행을 멈췄습니다.')
      }
      if (this.now() - this.lastActivity > this.idleMs) {
        await this.stop()
        throw new Error(`Cursor 에서 ${Math.round(this.idleMs / 1000)}초 동안 응답이 없어 실행을 멈췄습니다.`)
      }
      await flush()
      await Promise.race([new Promise<void>((r) => { this.wake = r }), sleep(this.flushMs)])
    }
  }

  private settleAll(out: string): void {
    for (const p of this.pending.values()) p.resolve(out)
    this.pending.clear()
    this.handed.clear()
    this.fresh = []
  }

  /** 도는 실행을 끊는다 — 대화(에이전트)는 남는다. */
  async stop(): Promise<void> {
    const run = this.run
    this.run = null
    this.end = null
    this.settleAll(NOT_RUN)
    if (run) await run.cancel().catch(() => undefined)
  }

  /** 턴이 끝났다 — 도는 실행을 끊고 에이전트 손잡이를 놓는다. 대화 기록은 저장소에 남는다. */
  async dispose(): Promise<void> {
    if (this.closed) return
    this.closed = true
    await this.stop()
    try { this.agent.close() } catch { /* 이미 닫혔다 */ }
  }
}

/** 도는 턴 하나 — 그 안의 모델 호출이 어느 Cursor 대화로 가는지를 여기서 안다. */
export interface TurnScope {
  sessionId: string
  turnId: string
  /** 세션의 본 대화. 턴의 첫 모델 호출에서 연다. */
  main: CursorConversation | null
  /** 곁가지 대화(갈래 조사) — 쓰고 버린다. */
  sides: CursorConversation[]
}

/** 대화를 여는 쪽 — `agentId` 가 `null` 이면 쓰고 버리는 곁가지다. 첫 글(`prompt`)도 함께 짓는다. */
export type Opener = (agentId: string | null, messages: ChatMessage[]) => Promise<{ conv: CursorConversation; prompt: string }>

/** 세션의 Cursor 에이전트 id — 세션마다 하나, 다음 턴이 같은 대화를 잇는다. */
export const agentIdFor = (sessionId: string) => `waggle-${sessionId}`

/**
 * 모델 호출 하나를 **어느 대화로 보낼지** 정한다.
 *
 * `AgentService` 는 메시지 배열만 넘긴다 — 그 호출이 본 루프의 것인지 갈래 조사의 것인지 말해 주지 않는다. 둘로 가린다.
 *  · 마지막 assistant 가 부른 도구 id 를 **기다리고 있는 대화**가 있으면 그 대화다(이어 가기). id 는 대화마다 머리말이 달라 겹치지 않는다.
 *  · 없으면 새 글이다. 턴의 본 대화가 아직 없으면 연다. 있고 서 있지 않으면(같은 턴에서 답한 뒤 다시 부름 —
 *    사람이 덧붙였거나 Waggle 이 되물었다) 그 대화에 그 말만 보낸다. 있고 **서 있으면**(모델이 도구 결과를 기다리는 중 —
 *    그 도구가 갈래 조사다) 곁가지 대화를 새로 연다.
 */
export class CursorRouter {
  private readonly open: Opener
  /** 열려 있는 대화들 — 도구 id 로 찾는다. 턴 밖에서 연 것도 여기 있다. */
  private readonly live = new Set<CursorConversation>()

  constructor(open: Opener) {
    this.open = open
  }

  get size(): number { return this.live.size }

  async route(scope: TurnScope | null, messages: ChatMessage[]): Promise<{ conv: CursorConversation; prompt: string; tail: Tail }> {
    const tail = readTail(messages)
    for (const c of this.live) {
      if (c.owns(tail.callIds)) return { conv: c, prompt: '', tail }
    }
    if (scope && scope.main && !scope.main.waiting) {
      return { conv: scope.main, prompt: tail.notes.length ? tail.notes.join('\n\n') : '이어서 진행하세요.', tail }
    }
    const asMain = !!scope && !scope.main
    const opened = await this.open(asMain ? agentIdFor(scope!.sessionId) : null, messages)
    this.live.add(opened.conv)
    if (asMain) scope!.main = opened.conv
    else if (scope) scope.sides.push(opened.conv)
    return { conv: opened.conv, prompt: opened.prompt, tail }
  }

  /** 대화 하나를 놓는다 — 실패했거나, 턴 밖에서 열어 답으로 끝난 것. */
  async drop(conv: CursorConversation, scope: TurnScope | null): Promise<void> {
    this.live.delete(conv)
    if (scope?.main === conv) scope.main = null
    await conv.dispose().catch(() => undefined)
  }

  /** 턴이 끝났다(성공 · 실패 · 중단) — 그 턴의 대화를 전부 놓는다. 도는 실행은 끊긴다. */
  async end(scope: TurnScope): Promise<void> {
    for (const c of [scope.main, ...scope.sides]) {
      if (!c) continue
      this.live.delete(c)
      await c.dispose().catch(() => undefined)
    }
    scope.main = null
    scope.sides = []
  }
}
