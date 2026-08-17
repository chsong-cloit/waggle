/**
 * 개발용 **OpenAI 호환 LLM 스텁**.
 *
 * 왜 스텁인가: AD-3 이 vLLM 호출을 `llm-gateway` 단일 포트로 격리했으므로, 개발·CI 에서는
 * 결정적으로 응답하는 대역이 실제 모델보다 낫다 — E2E 가 재현 가능해야 하기 때문이다.
 * 운영에서는 `LLM_BASE_URL` 을 사내 vLLM 으로 바꾸기만 하면 되고 제품 코드는 변하지 않는다.
 *
 * 지원: `/v1/chat/completions` (동기 + 스트리밍 + tool calling), `/v1/models`.
 * 시나리오 제어(테스트용): 마지막 user 메시지에 다음 토큰이 있으면 그 동작을 흉내 낸다.
 *   `[[SLOW:ms]]`      지연
 *   `[[FAIL:status]]`  HTTP 오류 (과부하 재시도 경로 검증용)
 *   `[[TOOL:name]]`    해당 도구를 tool_call 로 호출
 */
import { createServer } from 'node:http'

const PORT = Number(process.env.PORT ?? 8000)
const MODEL = process.env.STUB_MODEL ?? 'waggle-stub-1'

const readBody = (req) =>
  new Promise((resolve) => {
    let raw = ''
    req.on('data', (c) => (raw += c))
    req.on('end', () => {
      try {
        resolve(JSON.parse(raw || '{}'))
      } catch {
        resolve({})
      }
    })
  })

/** user 메시지 전체를 이어 붙인다 — 시나리오 지시는 태스크가 아니라 컨텍스트에 실릴 수도 있다. */
const lastUser = (messages = []) =>
  messages.filter((m) => m.role === 'user').map((m) => m.content ?? '').join('\n')

/**
 * 시나리오 지시를 읽는다 — **마지막 것**을 쓴다.
 *
 * user 메시지를 전부 이어 붙이므로 첫 매치를 잡으면 이전 턴의 지시를 계속 다시 읽는다.
 * 대화가 진행되면 최신 요청이 이기는 것이 실제 모델의 행동이기도 하다.
 */
const directive = (text, name) => {
  const all = [...String(text).matchAll(new RegExp(`\\[\\[${name}:([^\\]]+)\\]\\]`, 'g'))]
  return all.length ? all[all.length - 1][1] : null
}

/**
 * 도구 스키마로부터 **최소 유효 인자**를 합성한다.
 *
 * 유능한 모델이라면 required 필드를 채워 보내므로, 스텁도 그렇게 해야 게이트·감사·
 * 스키마 강제 경로가 실제로 검증된다. 스텁이 엉터리 인자를 보내면 그 뒤 단계가
 * "스키마가 거부함"에서 멈춰 배선을 확인할 수 없다.
 */
function synthesizeArgs(schema, hint, source = '') {
  if (!schema || typeof schema !== 'object') return { note: hint }
  /** 컨텍스트에 `"key":"value"` 로 실려 온 값이 있으면 그것을 쓴다 — 실제 모델의 행동. */
  const fromContext = (key) => {
    const m = new RegExp(`"${key}"\\s*:\\s*"([^"]{1,120})"`).exec(source)
    return m ? m[1] : null
  }
  const build = (s, key) => {
    if (!s || typeof s !== 'object') return null
    if (Array.isArray(s.enum) && s.enum.length) return s.enum[0]
    switch (s.type) {
      case 'string':
        return (key && fromContext(key)) || hint.slice(0, 60) || 'stub'
      case 'number':
      case 'integer': return s.minimum ?? 1
      case 'boolean': return true
      case 'array':
        return Array.from({ length: Math.max(1, s.minItems ?? 1) }, () =>
          build(s.items ?? { type: 'string' }, key),
        )
      case 'object': {
        const out = {}
        for (const k of s.required ?? Object.keys(s.properties ?? {})) {
          out[k] = build((s.properties ?? {})[k] ?? { type: 'string' }, k)
        }
        return out
      }
      default: return hint.slice(0, 60) || 'stub'
    }
  }
  return build(schema, null) ?? { note: hint }
}

/** 결정적 답변 — 입력을 요약해 되돌려 준다. 모델 품질이 아니라 배선을 검증하는 것이 목적이다. */
function answer(text) {
  const clean = String(text).replace(/\[\[[^\]]+\]\]/g, '').trim()
  return `[stub] ${clean.slice(0, 300)}`
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`)

  if (url.pathname === '/health') {
    res.writeHead(200, { 'content-type': 'application/json' })
    return res.end(JSON.stringify({ status: 'ok', model: MODEL }))
  }

  if (url.pathname === '/v1/models') {
    res.writeHead(200, { 'content-type': 'application/json' })
    return res.end(JSON.stringify({ object: 'list', data: [{ id: MODEL, object: 'model' }] }))
  }

  if (url.pathname !== '/v1/chat/completions') {
    res.writeHead(404, { 'content-type': 'application/json' })
    return res.end(JSON.stringify({ error: { message: 'not found' } }))
  }

  const body = await readBody(req)
  const prompt = lastUser(body.messages)
  // 역할 페르소나를 섞어 팬아웃 원소별 산출이 달라지게 한다 —
  // 그래야 `no_duplicate_titles` 검증이 실제로 의미를 갖는다.
  const persona = (body.messages ?? [])
    .filter((m) => m.role === 'system' && String(m.content ?? '').startsWith('역할:'))
    .map((m) => m.content)
    .join(' ')

  const fail = directive(prompt, 'FAIL')
  if (fail) {
    const status = Number(fail)
    res.writeHead(status, { 'content-type': 'application/json' })
    return res.end(JSON.stringify({ error: { message: `stub 강제 오류 ${status}`, type: 'stub' } }))
  }

  const slow = directive(prompt, 'SLOW')
  if (slow) await new Promise((r) => setTimeout(r, Number(slow)))

  // 실제 모델은 도구 결과를 받으면 같은 도구를 무한히 다시 부르지 않는다.
  // 하지만 **이미 tool 결과가 하나라도 있으면 전부 멈추는** 규칙은 너무 거칠다 —
  // 코딩 세션처럼 목록 → 읽기 → 편집으로 이어지는 흐름을 표현할 수 없다.
  // 규칙: 요청된 도구가 **아직 결과를 받지 않았을 때만** 부른다.
  const calledTools = new Set(
    (body.messages ?? []).filter((m) => m.role === 'tool').map((m) => m.name),
  )
  const asked = directive(prompt, 'TOOL')
  const requested = asked && !calledTools.has(asked) ? asked : null
  // 제공되지 않은 도구는 호출하지 않는다 — 실제 모델은 offered tools 안에서만 고른다.
  const offered = new Set((body.tools ?? []).map((x) => x.function?.name))
  const toolName = requested && offered.has(requested) ? requested : null
  const created = Math.floor(Date.now() / 1000)
  const id = `chatcmpl-stub-${created}`

  const message = toolName
    ? {
        role: 'assistant',
        content: null,
        tool_calls: [
          {
            id: `call_${created}`,
            type: 'function',
            function: {
              name: toolName,
              arguments: JSON.stringify(
                synthesizeArgs(
                  (body.tools ?? []).find((t) => t.function?.name === toolName)?.function?.parameters,
                  `${persona} ${answer(prompt)}`.trim(),
                  prompt,
                ),
              ),
            },
          },
        ],
      }
    : { role: 'assistant', content: answer(prompt) }

  if (!body.stream) {
    res.writeHead(200, { 'content-type': 'application/json' })
    return res.end(
      JSON.stringify({
        id,
        object: 'chat.completion',
        created,
        model: MODEL,
        choices: [{ index: 0, message, finish_reason: toolName ? 'tool_calls' : 'stop' }],
        usage: { prompt_tokens: 10, completion_tokens: 20, total_tokens: 30 },
      }),
    )
  }

  // 스트리밍 — 청크를 나눠 보내 gateway 의 스트림 경로를 검증한다.
  res.writeHead(200, {
    'content-type': 'text/event-stream',
    'cache-control': 'no-cache',
    connection: 'keep-alive',
  })
  const chunks = toolName ? [message] : answer(prompt).match(/.{1,24}/gs) ?? ['']
  for (const chunk of chunks) {
    const delta = toolName ? { tool_calls: message.tool_calls } : { content: chunk }
    res.write(
      `data: ${JSON.stringify({
        id,
        object: 'chat.completion.chunk',
        created,
        model: MODEL,
        choices: [{ index: 0, delta, finish_reason: null }],
      })}\n\n`,
    )
    await new Promise((r) => setTimeout(r, 10))
  }
  res.write(
    `data: ${JSON.stringify({
      id,
      object: 'chat.completion.chunk',
      created,
      model: MODEL,
      choices: [{ index: 0, delta: {}, finish_reason: toolName ? 'tool_calls' : 'stop' }],
    })}\n\n`,
  )
  res.write('data: [DONE]\n\n')
  res.end()
})

server.listen(PORT, () => console.log(`[llm-stub] OpenAI 호환 스텁 :${PORT} (model=${MODEL})`))
