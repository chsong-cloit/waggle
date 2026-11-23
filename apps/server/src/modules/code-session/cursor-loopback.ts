/**
 * **시험용 대역** — Cursor 대신 `LLM_*` 의 모델로 «Cursor 와 같은 길» 을 돈다(`CODE_ENGINE=cursor-loopback`).
 *
 * Cursor 실행기의 길(턴의 범위 → 어느 대화로 → 실행을 열고 → 도구 호출에서 멈춰 세우고 → Waggle 이 실행한 결과로 잇기)은
 * 진짜 SDK 없이는 스택에서 돌려 볼 수 없다 — SDK 는 Cursor 의 서버와만 말하고, 키와 요금이 든다. 이 대역은 SDK 가 하는 일
 * (모델을 부르고, 모델이 도구를 부르면 우리가 준 콜백을 부르고, 콜백이 답하면 이어 간다)을 OpenAI 호환 주소로 흉내 낸다.
 * 그러면 E2E 스택(스텁 모델)에서 코딩 세션의 턴이 그 길로 끝까지 도는지 볼 수 있다.
 *
 * **운영에 쓰지 않는다.** 얻는 것이 없다 — 같은 모델을 `builtin` 이 더 잘 부른다(창 관리 · 되풀이 가드 · 원장이 거기 있다).
 * 대화는 메모리에만 있다(턴이 끝나면 사라진다 · 다음 턴은 지난 대화를 글로 받는다).
 *
 * ⚠ 이 파일은 상대 경로 런타임 import 를 하지 않는다.
 */
import type { AgentHandle, RunEnd, RunHandle, SendHooks } from './cursor-turn.js'

export interface LoopbackSettings {
  baseUrl: string
  apiKey: string
  model: string
  maxTokens: number
  timeoutMs: number
  systemPrompt?: string
}

/** 한 실행에서 모델을 부르는 횟수의 상한 — 대역이 스스로 끝없이 돌지 않게. Waggle 의 루프가 먼저 멈춘다. */
const MAX_ROUNDS = 80

interface Message { role: string; content: string | null; tool_calls?: unknown; tool_call_id?: string; name?: string }

export function openLoopback(s: LoopbackSettings): AgentHandle {
  const history: Message[] = []
  let n = 0
  return {
    id: `loopback-${Date.now().toString(36)}`,
    async send(text: string, hooks: SendHooks): Promise<RunHandle> {
      const abort = new AbortController()
      history.push({ role: 'user', content: text })
      const tools = Object.entries(hooks.tools).map(([name, t]) => ({
        type: 'function',
        function: { name, description: t.description, parameters: t.inputSchema },
      }))
      const loop = async (): Promise<RunEnd> => {
        for (let round = 0; round < MAX_ROUNDS; round++) {
          const res = await fetch(`${s.baseUrl}/chat/completions`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', authorization: `Bearer ${s.apiKey}` },
            body: JSON.stringify({
              model: s.model,
              messages: [...(s.systemPrompt ? [{ role: 'system', content: s.systemPrompt }] : []), ...history],
              ...(tools.length ? { tools } : {}),
              temperature: 0.2,
              max_tokens: s.maxTokens,
            }),
            signal: AbortSignal.any([abort.signal, AbortSignal.timeout(s.timeoutMs)]),
          })
          if (!res.ok) {
            const body = await res.text().catch(() => '')
            return { status: 'error', error: `모델 호출 실패 ${res.status} ${body.slice(0, 200)}` }
          }
          const data = (await res.json()) as { choices?: Array<{ message?: { content?: string | null; reasoning?: string; tool_calls?: Array<{ id?: string; function?: { name?: string; arguments?: string } }> } }> }
          const message = data.choices?.[0]?.message ?? {}
          if (message.reasoning) hooks.onThinking(message.reasoning)
          const calls = message.tool_calls ?? []
          if (calls.length === 0) {
            const content = String(message.content ?? '')
            history.push({ role: 'assistant', content })
            if (content) hooks.onText(content)
            return { status: 'finished', result: content }
          }
          if (message.content) hooks.onText(message.content)
          const named = calls.map((c) => ({ id: c.id || `lb_${++n}`, name: String(c.function?.name ?? ''), raw: String(c.function?.arguments ?? '{}') }))
          history.push({
            role: 'assistant',
            content: message.content ?? null,
            tool_calls: named.map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: c.raw } })),
          })
          // 모델이 나란히 부른 것은 나란히 부른다 — SDK 가 그럴 수 있어서, 묶이는 길도 함께 돈다
          const outs = await Promise.all(
            named.map(async (c) => {
              const tool = hooks.tools[c.name]
              if (!tool) return `[${c.name} 이라는 도구는 없습니다.]`
              let args: Record<string, unknown> = {}
              try { args = JSON.parse(c.raw) as Record<string, unknown> } catch { /* 깨진 인자는 빈 것으로 — 판단은 Waggle 의 루프가 한다 */ }
              return tool.execute(args)
            }),
          )
          if (abort.signal.aborted) return { status: 'cancelled' }
          named.forEach((c, i) => history.push({ role: 'tool', tool_call_id: c.id, name: c.name, content: outs[i] ?? '' }))
        }
        return { status: 'error', error: `대역이 한 실행에서 모델을 ${MAX_ROUNDS}번 불러 멈췄습니다.` }
      }
      const done = loop().catch((e): RunEnd =>
        abort.signal.aborted ? { status: 'cancelled' } : { status: 'error', error: e instanceof Error ? e.message : String(e) },
      )
      return { done, cancel: async () => { abort.abort() } }
    },
    close() { /* 놓을 것이 없다 */ },
  }
}
