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
 *   `[[THINK:없음]]`   생각(`delta.reasoning`)을 안 내놓는 모델 흉내
 *   `[[EXPAND:A1]]`    첨부(A1)·팀 문서(D1) «펼치기» 를 한 번 요구한다 — 2단 호출을 시험하려고 있다
 *
 * 형식 맞추기(지시자 없이 저절로):
 *   - 프롬프트의 `형식: {…}` 견본 — **중첩 객체·배열까지** 채운다(`fillNested`). 평평한 견본은 예전 그대로(`fillShape`).
 *   - 요청의 `response_format.json_schema.schema` — 그 스키마대로 채운 JSON 을 답한다(`fromSchema`).
 *   - `[[TOOL:…]]` 로 부른 도구 — 그 도구의 `parameters` 스키마대로 인자를 채운다(`synthesizeArgs`).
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
    if (s.const !== undefined) return s.const
    // 고를 수 있는 모양이 여럿이면 null 이 아닌 첫 것 — 예전에는 여기서 문자열 하나로 떨어져 객체 자리가 깨졌다.
    const alt = (s.anyOf ?? s.oneOf)?.find((x) => x?.type !== 'null')
    if (alt) return build(alt, key)
    if (Array.isArray(s.type)) return build({ ...s, type: s.type.find((t) => t !== 'null') ?? 'null' }, key)
    switch (s.type) {
      case 'string':
        return (key && fromContext(key)) || hint.slice(0, 60) || 'stub'
      case 'number':
      case 'integer': return s.minimum ?? 1
      case 'boolean': return true
      case 'null': return null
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

/**
 * 프롬프트가 **형식을 지정했으면 그 형식을 지킨다.**
 *
 * 제품 프롬프트는 대부분 `형식: {"text":"...","cites":[1,2]}` 처럼 모양을 못박는다.
 * 스텁이 그걸 무시하고 `[stub] …` 문자열만 돌려주면, 파싱에 실패한 응답이 전부
 * «근거 없음»으로 떨어져 **AI 기능 전체가 개발 환경에서 죽은 것처럼 보인다.**
 * 실제로 그랬다 — 에픽 「AI로 채우기」가 늘 근거 없음이었다.
 *
 * 배선을 검증하는 것이 스텁의 목적이므로, 모양은 반드시 맞춰야 한다.
 */
function shapeFromPrompt(text) {
  const m = /(?:출력\s*)?형식\s*[:：]\s*(\{[\s\S]*?\}|\[[\s\S]*?\])/.exec(text)
  if (!m) return null
  try {
    return JSON.parse(m[1])
  } catch {
    return null
  }
}

/**
 * **중첩된 형식 견본**을 괄호 짝을 맞춰 읽는다 — `shapeFromPrompt` 가 못 읽은 것만 여기로 온다.
 *
 * 위 정규식은 처음 만나는 `}` 에서 멈춘다. 그래서 `{"issues":[{…}]}` 처럼 안에 객체가 든 견본은
 * 잘린 채 파싱에 실패했고, 스텁은 `[stub] …` 한 줄을 답했다 — 에픽 초안·쪼개기·하위 이슈·스프린트
 * 쪼개기가 스텁에서 **늘** `llm_format`·`unparsable` 로 끝났다. 평평한 견본(문서 요약 등)은 위에서
 * 이미 읽히므로 이 길을 타지 않는다 — 예전 답이 바뀌지 않는다.
 *
 * 견본은 프롬프트 **끝**에 놓이므로 마지막 `형식:` 을 본다(근거 문서 본문에 같은 말이 있을 수 있다).
 */
function nestedShapeFromPrompt(text) {
  const heads = [...String(text).matchAll(/(?:출력\s*)?형식\s*[:：]\s*(?=[[{])/g)]
  for (let h = heads.length - 1; h >= 0; h--) {
    const start = heads[h].index + heads[h][0].length
    const end = balancedEnd(text, start)
    if (end < 0) continue
    try {
      return JSON.parse(text.slice(start, end + 1))
    } catch {
      // 견본이 JSON 이 아니다(설명용 꺾쇠 등) — 앞의 것을 본다
    }
  }
  return null
}

/** `start` 의 여는 괄호와 짝인 닫는 괄호 자리. 문자열 안의 괄호·이스케이프는 센다에서 뺀다. */
function balancedEnd(text, start) {
  let depth = 0
  let inStr = false
  for (let i = start; i < text.length; i++) {
    const c = text[i]
    if (inStr) {
      if (c === '\\') i++
      else if (c === '"') inStr = false
      continue
    }
    if (c === '"') inStr = true
    else if (c === '{' || c === '[') depth++
    else if (c === '}' || c === ']') {
      depth--
      if (depth === 0) return i
    }
  }
  return -1
}

/**
 * 칸 이름별 결정적 문장 — **칸끼리 서로 다르게** 쓴다.
 *
 * 제품은 칸끼리 닮은 답(어미만 바꾼 문장)과 사용자 지시문을 되뱉은 답을 버린다(`work/echo-guard.ts`).
 * 예전 채우기처럼 모든 칸에 같은 프롬프트 조각을 넣으면 첫 칸만 남고 나머지는 «되뱉기»로 떨어진다.
 * 그래서 지시문을 옮기지 않고, 칸마다 낱말이 겹치지 않는 문장을 둔다.
 */
const FIELD_TEXT = {
  goal: ['주간 처리 건수가 지금의 두 배가 되면 성공으로 봅니다.'],
  scope: ['입력 화면과 저장 흐름만 손댑니다. 범위 밖: 알림 발송과 권한 체계는 그대로 둡니다.'],
  dod: [
    '저장을 누르면 3초 안에 목록에 새 줄이 보인다',
    '실패하면 사유 한 줄이 화면 아래에 남는다',
    '되돌리기를 누르면 이전 값이 다시 보인다',
    '다른 사람 화면에서도 새로 고침 없이 바뀐 값이 뜬다',
    '빈 칸으로 저장하면 어느 칸이 비었는지 짚어 준다',
  ],
  description: ['근거 문서에 적힌 요청을 한 흐름으로 끝낼 수 있게 만듭니다. 사람이 같은 값을 두 번 옮겨 적던 일을 없앱니다. 범위 밖: 다른 화면의 배치.'],
  summary: ['스텁이 만든 요약입니다.'],
  text: ['스텁이 만든 답입니다.'],
}

/** 프롬프트가 다루는 대상의 제목(`에픽 제목: …` · `이슈 제목: …`) — 후보 제목에 넣어 시험이 꼬리표로 찾게 한다. */
function subjectOf(prompt) {
  const m = /^(?:에픽|이슈|스프린트)?\s*(?:제목|이름)\s*[:：]\s*(.+)$/m.exec(String(prompt))
  return m ? m[1].replace(/\[\[[^\]]+\]\]/g, '').trim().slice(0, 60) : ''
}

/**
 * 중첩 견본을 채운다.
 *  - `cites`·근거 칸 → 컨텍스트에 실제로 있는 절 번호(앞 두 개)
 *  - 숫자·참거짓 → 견본 값 그대로(`"size":3` 은 허용되는 크기다)
 *  - `"story"` 같은 소문자 낱말 → 그대로(타입 같은 열거값이다)
 *  - `"… 또는 null"` → null
 *  - 나머지 문자열(`"..."` 등) → 칸 이름별 문장(`FIELD_TEXT`), 제목은 `[stub] <대상 제목> — 후보 N`
 *  - `path` → 프롬프트에 실린 변경의 파일 경로(`### 경로 (modified)`)를 차례로. 없으면 다른 문자열과 같다
 *  - 객체가 든 배열 → 원소 둘(후보 목록이 «한 건» 이면 고르기·중복 판정을 볼 수 없다), 그 밖의 배열 → 견본 길이
 */
function fillNested(shape, prompt, cites) {
  const subject = subjectOf(prompt)
  const diffPaths = [...String(prompt).matchAll(/^### (\S+) \((?:added|modified|removed|renamed)\)$/gm)].map((m) => m[1])
  const walk = (v, path, idx) => {
    const key = path[path.length - 1] ?? ''
    if (/cite|ground|근거/i.test(key)) return cites.length ? cites.slice(0, 2) : []
    if (Array.isArray(v)) {
      const sample = v.length ? v : ['...']
      const objects = sample.some((x) => x && typeof x === 'object' && !Array.isArray(x))
      const n = objects ? Math.max(2, sample.length) : sample.length
      return Array.from({ length: n }, (_, i) => walk(sample[Math.min(i, sample.length - 1)], path, i))
    }
    if (v && typeof v === 'object') {
      const out = {}
      for (const [k, x] of Object.entries(v)) out[k] = walk(x, [...path, k], idx)
      return out
    }
    if (v === null || typeof v === 'number' || typeof v === 'boolean') return v
    const str = String(v)
    if (/또는\s*null/.test(str)) return null
    if (/^[a-z][a-z_]*$/.test(str)) return str
    if (key === 'title') return `[stub] ${subject || '스텁'} — 후보 ${idx + 1}`
    // 파일 경로 칸 — 프롬프트에 실린 변경의 파일(`### 경로 (modified)`)을 차례로 적는다. 코드 리뷰(`repo/repo-review.service.ts`)는
    // 실리지 않은 파일의 지적을 버리므로, 경로를 지어내면 그 성공 경로를 스텁으로 볼 수 없다.
    if (key === 'path' && diffPaths.length > 0) return diffPaths[idx % diffPaths.length]
    // 가장 바깥의 «아는 칸» — `goal.text`·`dod.items` 처럼 한 겹 안쪽에 든 칸도 바깥 이름으로 고른다.
    const known = path.find((k) => FIELD_TEXT[k])
    const pool = FIELD_TEXT[known ?? ''] ?? [`스텁이 채운 ${key || '값'}입니다.`]
    return `[stub] ${pool[idx % pool.length]}`
  }
  return walk(shape, [], 0)
}

/**
 * `response_format: { type: 'json_schema', json_schema: { schema } }` — 스키마대로 채운다.
 * 지금 제품은 이 칸을 보내지 않는다(형식은 프롬프트 견본으로 준다). 보내기 시작해도 스텁이 따라가게 둔다.
 */
function fromSchema(schema, prompt, cites) {
  const build = (s, key) => {
    if (!s || typeof s !== 'object') return null
    if (/cite|ground|근거/i.test(key ?? '') && (s.type === 'array' || s.items)) {
      return cites.length ? cites.slice(0, 2) : []
    }
    if (Array.isArray(s.enum) && s.enum.length) return s.enum[0]
    if (s.const !== undefined) return s.const
    const alt = (s.anyOf ?? s.oneOf)?.find((x) => x?.type !== 'null')
    if (alt) return build(alt, key)
    const type = Array.isArray(s.type) ? s.type.find((t) => t !== 'null') : s.type ?? (s.properties ? 'object' : s.items ? 'array' : 'string')
    switch (type) {
      case 'object': {
        const out = {}
        for (const [k, x] of Object.entries(s.properties ?? {})) out[k] = build(x, k)
        return out
      }
      case 'array': {
        const n = Math.max(s.minItems ?? 1, s.items?.type === 'object' || s.items?.properties ? 2 : 1)
        return Array.from({ length: Math.min(n, s.maxItems ?? n) }, () => build(s.items ?? { type: 'string' }, key))
      }
      case 'number':
      case 'integer': return s.minimum ?? 1
      case 'boolean': return true
      case 'null': return null
      default: {
        const known = FIELD_TEXT[key ?? '']
        const t = key === 'title' ? `[stub] ${subjectOf(prompt) || '스텁'}` : `[stub] ${known ? known[0] : `스텁이 채운 ${key || '값'}입니다.`}`
        return s.maxLength ? t.slice(0, s.maxLength) : t
      }
    }
  }
  return build(schema, null)
}

/** 컨텍스트에 실제로 실린 절 번호 — `[1] 문서 §절` 형태. */
function citableSections(text) {
  return [...String(text).matchAll(/^\[(\d+)\]\s/gm)].map((x) => Number(x[1]))
}

/**
 * 형식 견본을 실제 값으로 채운다.
 *
 * `cites` 같은 근거 번호는 **컨텍스트에 있는 번호만** 쓴다. 지어낸 번호는 서버가
 * 걸러 내므로(resolveCites), 스텁이 아무 번호나 대면 결국 근거 없음이 된다.
 */
function fillShape(shape, prompt, cites) {
  if (Array.isArray(shape)) {
    return shape.map((el) => fillShape(el, prompt, cites))
  }
  if (shape && typeof shape === 'object') {
    const out = {}
    for (const [k, v] of Object.entries(shape)) {
      if (/cite|ground|근거/i.test(k)) {
        out[k] = cites.length ? cites.slice(0, 2) : []
        continue
      }
      out[k] = fillShape(v, prompt, cites)
    }
    return out
  }
  if (typeof shape === 'number') return 1
  if (typeof shape === 'boolean') return true
  const clean = String(prompt).replace(/\[\[[^\]]+\]\]/g, '').trim()
  return `[stub] ${clean.slice(0, 160)}`
}

/**
 * 첨부 «펼치기» 를 한 번만 요구한다.
 *
 * 왜 «한 번만» 이 저절로 되나: 펼치기 규칙은 **첫 호출의 프롬프트에만** 실린다
 * (두 번째 호출에는 규칙을 주지 않는다 — 다시 펼쳐 달라고 하면 끝나지 않으므로).
 * 그래서 「규칙이 보이면 펼쳐 달라고 답한다」로 두면 상태를 들지 않고도 1회가 된다.
 *
 * 이 지시자가 없으면 아무 일도 없다 — 다른 시험의 답을 바꾸지 않는다.
 */
function expandRequest(text) {
  const want = directive(text, 'EXPAND')
  if (!want) return null
  // 첨부 규칙은 `펼치기: A1, A2`, 문서 규칙은 `펼치기: D1, D2` 를 견본으로 적는다 — 어느 쪽이든 규칙이 보이면
  if (!/펼치기: [AD]1, [AD]2/.test(String(text))) return null
  return `펼치기: ${want}`
}

/** 결정적 답변 — 입력을 요약해 되돌려 준다. 모델 품질이 아니라 배선을 검증하는 것이 목적이다. */
function answer(text, responseFormat, { nested = true } = {}) {
  const expand = expandRequest(text)
  if (expand) return expand
  const schema = responseFormat?.json_schema?.schema
  if (schema && typeof schema === 'object') return JSON.stringify(fromSchema(schema, text, citableSections(text)))
  const shape = shapeFromPrompt(text)
  if (shape) return JSON.stringify(fillShape(shape, text, citableSections(text)))
  const deep = nested ? nestedShapeFromPrompt(text) : null
  if (deep) return JSON.stringify(fillNested(deep, text, citableSections(text)))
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
                  // 인자 채우기의 힌트 글은 예전 그대로 둔다 — 도구 인자 값이 바뀌지 않게.
                  `${persona} ${answer(prompt, undefined, { nested: false })}`.trim(),
                  prompt,
                ),
              ),
            },
          },
        ],
      }
    : { role: 'assistant', content: answer(prompt, body.response_format) }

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
  /**
   * **생각도 조각으로 보낸다.**
   *
   * 제품은 `delta.reasoning` 을 모아 화면의 「생각하는 중」 칸에 흘린다. 스텁이 그걸
   * 안 보내면 그 경로는 E2E 에서 한 번도 안 돌고, 「붙어 있다」고 적을 근거가 없다.
   * 지시자 `[[THINK:없음]]` 으로 **안 내놓는 모델**도 흉내 낼 수 있다 — 그쪽도 제품이
   * 견뎌야 하는 형상이다.
   */
  const thinking = directive(prompt, 'THINK') === '없음'
    ? []
    : `이 요청을 봅니다. ${toolName ? `${toolName} 을 부르는 것이 맞겠습니다.` : '바로 답할 수 있습니다.'}`
      .match(/.{1,12}/gs) ?? []
  for (const piece of thinking) {
    res.write(
      `data: ${JSON.stringify({
        id,
        object: 'chat.completion.chunk',
        created,
        model: MODEL,
        choices: [{ index: 0, delta: { reasoning: piece }, finish_reason: null }],
      })}\n\n`,
    )
    await new Promise((r) => setTimeout(r, 10))
  }

  const chunks = toolName ? [message] : answer(prompt, body.response_format).match(/.{1,24}/gs) ?? ['']
  for (const chunk of chunks) {
    // 도구 호출은 **`index` 를 달아** 보낸다 — 제공 측이 그렇게 보내고, 제품은 그걸로
    // 조각을 짝짓는다. 안 달면 갈래 여럿이 한 칸에 겹쳐 담기는 것을 못 잡는다.
    const delta = toolName
      ? { tool_calls: message.tool_calls.map((t, index) => ({ index, ...t })) }
      : { content: chunk }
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
  // 사용량은 **달라고 했을 때만** 보낸다(`stream_options.include_usage`) — 제공 측이
  // 그렇게 동작하므로, 스텁이 늘 보내면 「안 달라고 해도 오더라」는 잘못된 안심이 생긴다.
  if (body.stream_options?.include_usage) {
    res.write(
      `data: ${JSON.stringify({
        id,
        object: 'chat.completion.chunk',
        created,
        model: MODEL,
        choices: [],
        usage: { prompt_tokens: 10, completion_tokens: 20, total_tokens: 30 },
      })}\n\n`,
    )
  }
  res.write('data: [DONE]\n\n')
  res.end()
})

server.listen(PORT, () => console.log(`[llm-stub] OpenAI 호환 스텁 :${PORT} (model=${MODEL})`))
