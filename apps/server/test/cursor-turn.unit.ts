/**
 * Cursor 실행 한 번을 Waggle 의 왕복 여러 번으로 푸는 연결기.
 *
 * 진짜 SDK 없이 본다 — 가짜 에이전트가 「모델」 노릇을 한다(도구를 부르고, 결과를 받아 이어 가고, 답한다).
 * 지키려는 것은 하나다: **모델이 부른 도구는 Waggle 이 실행하고, 그 결과가 그 호출에 돌아간다.**
 * 어긋나면 승인 카드를 지나지 않은 실행이 생기거나, 실행하지 않은 것을 실행했다고 모델이 믿게 된다.
 */
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import {
  CursorConversation,
  NOT_RUN,
  openingPrompt,
  readTail,
  type AgentHandle,
  type ChatMessage,
  type RunEnd,
  type SendHooks,
  type ToolSpec,
} from '../src/modules/code-session/cursor-turn.ts'

const tool = (name: string): ToolSpec => ({
  type: 'function',
  function: { name, description: `${name} 설명`, parameters: { type: 'object', properties: { path: { type: 'string' } } } },
})

/** 가짜 모델 — `script` 가 도구를 부르고 글을 쓴다. 돌려준 글이 실행의 마지막 답이다. */
function fakeAgent(script: (h: SendHooks, prompt: string) => Promise<string>) {
  const sent: string[] = []
  let cancelled = 0
  let closed = 0
  const agent: AgentHandle = {
    id: 'agent-test',
    async send(prompt, hooks) {
      sent.push(prompt)
      let cancel!: () => void
      const stop = new Promise<RunEnd>((r) => { cancel = () => r({ status: 'cancelled' }) })
      const done = Promise.race([
        script(hooks, prompt).then(
          (result): RunEnd => ({ status: 'finished', result }),
          (e): RunEnd => ({ status: 'error', error: e instanceof Error ? e.message : String(e) }),
        ),
        stop,
      ])
      return { done, cancel: async () => { cancelled += 1; cancel() } }
    },
    close() { closed += 1 },
  }
  return { agent, sent, get cancelled() { return cancelled }, get closed() { return closed } }
}

const conv = (agent: AgentHandle) => new CursorConversation(agent, { idPrefix: 'c_', settleMs: 5, flushMs: 5, idleMs: 2_000 })

/** Waggle 의 루프가 하는 일 — 답의 도구 호출을 메시지에 싣고 결과를 붙인다. */
function answer(messages: ChatMessage[], reply: { content: string | null; tool_calls?: Array<{ id: string; function: { name: string } }> }, results: Record<string, string>) {
  messages.push({ role: 'assistant', content: reply.content, tool_calls: reply.tool_calls })
  for (const c of reply.tool_calls ?? []) {
    if (c.id in results || c.function.name in results) {
      messages.push({ role: 'tool', tool_call_id: c.id, name: c.function.name, content: results[c.id] ?? results[c.function.name] })
    }
  }
}

test('모델이 부른 도구가 Waggle 로 나오고, 실어 온 결과가 그 호출에 돌아간다', async () => {
  const seen: string[] = []
  const f = fakeAgent(async (h) => {
    h.onText('먼저 파일을 보겠습니다.')
    const out = await h.tools.read_file!.execute({ path: 'a.ts' })
    seen.push(out)
    h.onText('끝났습니다.')
    return '끝났습니다.'
  })
  const c = conv(f.agent)
  const messages: ChatMessage[] = [{ role: 'system', content: '지침' }, { role: 'user', content: 'a.ts 를 봐 줘' }]

  const first = await c.step({ tools: [tool('read_file')], tail: readTail(messages), prompt: '첫 글' })
  assert.equal(first.tool_calls?.length, 1)
  assert.equal(first.tool_calls![0]!.function.name, 'read_file')
  assert.deepEqual(JSON.parse(first.tool_calls![0]!.function.arguments), { path: 'a.ts' })
  assert.equal(first.content, '먼저 파일을 보겠습니다.', '도구 앞의 말은 그 왕복의 글이다')
  assert.equal(c.waiting, true)
  assert.deepEqual(seen, [], '결과를 실어 오기 전에는 모델이 답을 받지 못한다')

  answer(messages, first, { read_file: '파일 내용' })
  const second = await c.step({ tools: [tool('read_file')], tail: readTail(messages), prompt: '쓰이지 않는다' })
  assert.deepEqual(seen, ['파일 내용'])
  assert.equal(second.tool_calls, undefined)
  assert.equal(second.content, '끝났습니다.', '앞 왕복의 글이 섞이지 않는다')
  assert.equal(c.waiting, false)
  assert.deepEqual(f.sent, ['첫 글'], '이어 가는 왕복은 새 글을 보내지 않는다')
})

test('나란히 부른 호출은 한 왕복으로 묶이고 결과는 저마다의 호출에 간다', async () => {
  const seen: Record<string, string> = {}
  const f = fakeAgent(async (h) => {
    const [a, b] = await Promise.all([h.tools.read_file!.execute({ path: 'a' }), h.tools.read_file!.execute({ path: 'b' })])
    seen.a = a
    seen.b = b
    return '둘 다 봤습니다.'
  })
  const c = conv(f.agent)
  const messages: ChatMessage[] = [{ role: 'user', content: '둘 다 봐' }]
  const first = await c.step({ tools: [tool('read_file')], tail: readTail(messages), prompt: 'p' })
  assert.equal(first.tool_calls?.length, 2)
  const [x, y] = first.tool_calls!
  assert.notEqual(x!.id, y!.id)
  answer(messages, first, { [x!.id]: 'A 내용', [y!.id]: 'B 내용' })
  const second = await c.step({ tools: [tool('read_file')], tail: readTail(messages), prompt: '' })
  assert.deepEqual(seen, { a: 'A 내용', b: 'B 내용' })
  assert.equal(second.content, '둘 다 봤습니다.')
})

test('결과가 실리지 않은 호출에는 「실행되지 않았다」 고 답한다 — 결과를 지어내게 두지 않는다', async () => {
  const seen: string[] = []
  const f = fakeAgent(async (h) => {
    seen.push(await h.tools.propose_command!.execute({ command: 'ls' }))
    return '멈춥니다.'
  })
  const c = conv(f.agent)
  const messages: ChatMessage[] = [{ role: 'user', content: 'ls' }]
  const first = await c.step({ tools: [tool('propose_command')], tail: readTail(messages), prompt: 'p' })
  // Waggle 이 그 호출을 돌리지 않고 멈췄다 — assistant 만 싣고 결과가 없다
  messages.push({ role: 'assistant', content: null, tool_calls: first.tool_calls })
  messages.push({ role: 'user', content: '[도구 호출을 멈췄습니다]' })
  await c.step({ tools: [], tail: readTail(messages), prompt: '' })
  assert.equal(seen.length, 1)
  assert.ok(seen[0]!.startsWith(NOT_RUN))
  assert.ok(seen[0]!.includes('[도구 호출을 멈췄습니다]'), '사람 쪽 말은 마지막 결과 뒤에 붙어 간다')
})

test('지금 왕복에 없는 도구는 Waggle 까지 올리지 않고 돌려보낸다', async () => {
  const seen: string[] = []
  const f = fakeAgent(async (h) => {
    seen.push(await h.tools.read_file!.execute({ path: 'a' }))
    // 도구 없이 답하라는 왕복인데 또 부른다
    seen.push(await h.tools.read_file!.execute({ path: 'b' }))
    return '확인한 것만으로 답합니다.'
  })
  const c = conv(f.agent)
  const messages: ChatMessage[] = [{ role: 'user', content: '봐' }]
  const first = await c.step({ tools: [tool('read_file')], tail: readTail(messages), prompt: 'p' })
  answer(messages, first, { read_file: 'A' })
  const last = await c.step({ tools: [], tail: readTail(messages), prompt: '' })
  assert.equal(last.tool_calls, undefined, '없는 도구의 호출은 답에 나오지 않는다')
  assert.equal(last.content, '확인한 것만으로 답합니다.')
  assert.equal(seen[0], 'A')
  assert.ok(seen[1]!.includes('지금 쓸 수 없는 도구'))
})

test('Waggle 이 실행하는 동안 뒤늦게 온 호출은 다음 왕복의 호출로 나간다', async () => {
  const seen: Record<string, string> = {}
  let late!: () => void
  const lateCalled = new Promise<void>((r) => { late = r })
  const f = fakeAgent(async (h) => {
    const a = h.tools.read_file!.execute({ path: 'a' })
    // 묶는 시간이 지난 뒤에 하나를 더 부른다
    const b = new Promise<string>((r) => setTimeout(() => { r(h.tools.read_file!.execute({ path: 'b' })); late() }, 40))
    seen.a = await a
    seen.b = await b
    return '끝'
  })
  const c = conv(f.agent)
  const messages: ChatMessage[] = [{ role: 'user', content: '봐' }]
  const first = await c.step({ tools: [tool('read_file')], tail: readTail(messages), prompt: 'p' })
  assert.equal(first.tool_calls?.length, 1)
  await lateCalled
  answer(messages, first, { read_file: 'A' })
  const second = await c.step({ tools: [tool('read_file')], tail: readTail(messages), prompt: '' })
  assert.equal(seen.a, 'A')
  assert.equal(second.tool_calls?.length, 1, '뒤늦은 호출이 「실행되지 않음」 으로 닫히지 않고 나온다')
  assert.deepEqual(JSON.parse(second.tool_calls![0]!.function.arguments), { path: 'b' })
  answer(messages, second, { read_file: 'B' })
  const third = await c.step({ tools: [tool('read_file')], tail: readTail(messages), prompt: '' })
  assert.equal(seen.b, 'B')
  assert.equal(third.content, '끝')
})

test('답한 뒤 다시 부르면 같은 에이전트에 새 글을 보낸다', async () => {
  let n = 0
  const f = fakeAgent(async () => (++n === 1 ? '수정하겠습니다.' : '고쳤습니다.'))
  const c = conv(f.agent)
  const first = await c.step({ tools: [], tail: readTail([{ role: 'user', content: '고쳐' }]), prompt: '고쳐' })
  assert.equal(first.content, '수정하겠습니다.')
  const second = await c.step({ tools: [], tail: readTail([]), prompt: '[앞에 사람이 없습니다] 지금 하세요.' })
  assert.equal(second.content, '고쳤습니다.')
  assert.deepEqual(f.sent, ['고쳐', '[앞에 사람이 없습니다] 지금 하세요.'])
  assert.equal(c.runs, 2)
})

test('글과 생각이 자라는 동안 흘려보낸다', async () => {
  const f = fakeAgent(async (h) => {
    h.onThinking('생각 ')
    h.onThinking('중')
    h.onText('안녕')
    await new Promise((r) => setTimeout(r, 30))
    h.onText('하세요')
    return '안녕하세요'
  })
  const c = conv(f.agent)
  const flowed: Array<{ reasoning: string; content: string }> = []
  const out = await c.step({ tools: [], tail: readTail([]), prompt: 'p' }, (p) => { flowed.push(p) })
  assert.equal(out.content, '안녕하세요')
  assert.equal(out.reasoning, '생각 중')
  assert.ok(flowed.length >= 2, '끝나기 전에도 흘러간다')
  assert.equal(flowed.at(-1)!.content, '안녕하세요')
})

test('실행이 실패하면 사유와 함께 던진다 — 기다리던 호출은 놓는다', async () => {
  const f = fakeAgent(async () => { throw new Error('Usage limit exceeded') })
  const c = conv(f.agent)
  await assert.rejects(() => c.step({ tools: [], tail: readTail([]), prompt: 'p' }), /Cursor 실행이 실패했습니다.*Usage limit/)
  assert.equal(c.waiting, false)
})

test('턴이 끝나면 도는 실행을 끊고 기다리던 호출을 놓는다', async () => {
  const seen: string[] = []
  const f = fakeAgent(async (h) => {
    seen.push(await h.tools.read_file!.execute({ path: 'a' }))
    return '끝'
  })
  const c = conv(f.agent)
  await c.step({ tools: [tool('read_file')], tail: readTail([]), prompt: 'p' })
  assert.equal(c.waiting, true)
  await c.dispose()
  assert.equal(f.cancelled, 1)
  assert.equal(f.closed, 1)
  assert.equal(c.waiting, false)
  await new Promise((r) => setTimeout(r, 5))
  assert.deepEqual(seen, [NOT_RUN], '서 있던 콜백이 풀려 실행이 매달리지 않는다')
  await assert.rejects(() => c.step({ tools: [], tail: readTail([]), prompt: 'p' }), /닫힌/)
})

test('아무 소식이 없으면 끊는다', async () => {
  const f = fakeAgent(() => new Promise<string>(() => undefined))
  const c = new CursorConversation(f.agent, { idPrefix: 'c_', settleMs: 5, flushMs: 5, idleMs: 40 })
  await assert.rejects(() => c.step({ tools: [], tail: readTail([]), prompt: 'p' }), /응답이 없어/)
  assert.equal(f.cancelled, 1)
})

test('쓸 수 없는 도구만 되풀이하면 끊는다', async () => {
  let stopped = false
  const f = fakeAgent(async (h) => {
    // 진짜 모델처럼 호출 사이에 틈이 있다(틈 없이 돌면 시험 프로세스가 다른 일을 못 한다)
    while (!stopped) {
      await h.tools.read_file!.execute({ path: 'a' })
      await new Promise((r) => setTimeout(r, 2))
    }
    return ''
  })
  const c = new CursorConversation(f.agent, { idPrefix: 'c_', settleMs: 5, flushMs: 5, idleMs: 2_000, maxRefusals: 3 })
  // 도구 정의는 실행을 열 때 넘어가지만, 이 왕복에는 내주지 않았다
  const first = c.step({ tools: [tool('read_file')], tail: readTail([]), prompt: 'p' })
  const one = await first
  const messages: ChatMessage[] = [{ role: 'user', content: 'p' }]
  answer(messages, one, { read_file: 'A' })
  await assert.rejects(() => c.step({ tools: [], tail: readTail(messages), prompt: '' }), /쓸 수 없는 도구만/)
  stopped = true
  assert.equal(f.cancelled, 1)
})

test('readTail — 마지막 assistant 뒤의 결과와 사람 쪽 말만 읽는다', () => {
  const t = readTail([
    { role: 'system', content: '지침' },
    { role: 'user', content: '옛 요청' },
    { role: 'assistant', content: null, tool_calls: [{ id: 'old', function: { name: 'x', arguments: '{}' } }] },
    { role: 'tool', tool_call_id: 'old', content: '옛 결과' },
    { role: 'assistant', content: '앞말', tool_calls: [{ id: 'c1', function: { name: 'x', arguments: '{}' } }, { id: 'c2', function: { name: 'y', arguments: '{}' } }] },
    { role: 'tool', tool_call_id: 'c1', content: '결과 1' },
    { role: 'tool', tool_call_id: 'c2', content: [{ type: 'text', text: '결과 2' }, { type: 'image_url', image_url: { url: 'data:…' } }] },
    { role: 'user', content: '[진행 중에 사람이 덧붙였습니다] 그만' },
  ])
  assert.deepEqual(t.callIds, ['c1', 'c2'])
  assert.deepEqual([...t.results], [['c1', '결과 1'], ['c2', '결과 2']])
  assert.deepEqual(t.notes, ['[진행 중에 사람이 덧붙였습니다] 그만'])
  // assistant 가 없으면 전부가 새것이다
  assert.deepEqual(readTail([{ role: 'system', content: 's' }, { role: 'user', content: '첫 요청' }]).notes, ['첫 요청'])
})

test('openingPrompt — 이어 붙은 에이전트에는 이번 말만, 새 에이전트에는 지난 대화를 글로', () => {
  const messages: ChatMessage[] = [
    { role: 'system', content: '컨벤션: 검사를 통과시킨다' },
    { role: 'user', content: '로그인 문구를 고쳐 줘' },
    { role: 'assistant', content: null, tool_calls: [{ id: 'a', function: { name: 'read_file', arguments: '{}' } }] },
    { role: 'tool', tool_call_id: 'a', content: '긴 파일 내용' },
    { role: 'assistant', content: '고쳤습니다.' },
    { role: 'user', content: '배포도 해 줘' },
  ]
  const resumed = openingPrompt(messages, { resumed: true, withSystem: true })
  assert.ok(resumed.includes('컨벤션: 검사를 통과시킨다'), 'Waggle 의 지침은 턴마다 싣는다')
  assert.ok(resumed.endsWith('배포도 해 줘'))
  assert.ok(!resumed.includes('로그인 문구'), '에이전트가 이미 들고 있는 대화는 다시 보내지 않는다')

  const fresh = openingPrompt(messages, { resumed: false, withSystem: true })
  assert.ok(fresh.includes('사람: 로그인 문구를 고쳐 줘'))
  assert.ok(fresh.includes('AI: 고쳤습니다.'))
  assert.ok(!fresh.includes('긴 파일 내용'), '도구 결과는 옮기지 않는다')
  assert.ok(fresh.endsWith('배포도 해 줘'))

  assert.ok(fresh.includes('이미 지나간 일입니다'), '지난 대화의 요청을 다시 수행하지 않게 적는다')
  assert.ok(fresh.includes('[지금 받은 요청입니다. 이 말에 답하세요.]\n배포도 해 줘'), '긴 글 끝의 지금 요청에 이름표를 붙인다')

  const replaced = openingPrompt(messages, { resumed: true, withSystem: false })
  assert.ok(!replaced.includes('컨벤션'), '시스템 프롬프트를 따로 넘겼으면 글에 싣지 않는다')
  assert.equal(replaced, '배포도 해 줘')
})

/* ═══ 어느 대화로 보낼지 ═══ */
import { CursorRouter, agentIdFor, type TurnScope } from '../src/modules/code-session/cursor-turn.ts'

/** 여는 쪽을 흉내 낸다 — 연 순서대로 id 와 가짜 모델을 기록한다. */
function fakeOpener(scripts: Array<(h: SendHooks, prompt: string) => Promise<string>>) {
  const opened: Array<{ agentId: string | null; f: ReturnType<typeof fakeAgent> }> = []
  let n = 0
  const router = new CursorRouter(async (agentId, messages) => {
    const f = fakeAgent(scripts[n] ?? (async () => '답'))
    n += 1
    opened.push({ agentId, f })
    return {
      conv: new CursorConversation(f.agent, { idPrefix: `r${n}_`, settleMs: 5, flushMs: 5, idleMs: 2_000 }),
      prompt: openingPrompt(messages, { resumed: false, withSystem: true }),
    }
  })
  return { router, opened }
}
const scopeOf = (sessionId = 'S1'): TurnScope => ({ sessionId, turnId: 'T1', main: null, sides: [] })

test('턴의 첫 호출은 세션의 본 대화를 열고, 도구 결과를 실은 호출은 그 대화로 돌아간다', async () => {
  const { router, opened } = fakeOpener([
    async (h) => { await h.tools.read_file!.execute({ path: 'a' }); return '끝' },
  ])
  const scope = scopeOf()
  const messages: ChatMessage[] = [{ role: 'system', content: '지침' }, { role: 'user', content: '봐 줘' }]
  const a = await router.route(scope, messages)
  assert.equal(opened[0]!.agentId, agentIdFor('S1'), '세션마다 정해진 id — 다음 턴이 잇는다')
  assert.equal(scope.main, a.conv)
  assert.ok(a.prompt.includes('지침') && a.prompt.endsWith('봐 줘'))
  const first = await a.conv.step({ tools: [tool('read_file')], tail: a.tail, prompt: a.prompt })
  answer(messages, first, { read_file: 'A' })

  const b = await router.route(scope, messages)
  assert.equal(b.conv, a.conv, '같은 대화다')
  assert.equal(opened.length, 1, '새로 열지 않는다')
  assert.equal((await b.conv.step({ tools: [tool('read_file')], tail: b.tail, prompt: b.prompt })).content, '끝')
})

test('본 대화가 도구 결과를 기다리는 동안 온 새 글은 곁가지 대화로 간다 — 갈래 조사', async () => {
  const seen: string[] = []
  const { router, opened } = fakeOpener([
    async (h) => { seen.push(await h.tools.probe!.execute({ question: 'q' })); return '본 대화의 답' },
    async (h) => { await h.tools.read_file!.execute({ path: 'x' }); return '갈래의 결론' },
  ])
  const scope = scopeOf()
  const main: ChatMessage[] = [{ role: 'system', content: '본 지침' }, { role: 'user', content: '조사해' }]
  const a = await router.route(scope, main)
  const first = await a.conv.step({ tools: [tool('probe')], tail: a.tail, prompt: a.prompt })
  assert.equal(first.tool_calls![0]!.function.name, 'probe')

  // 갈래는 자기 메시지 배열로 모델을 부른다 — 본 대화는 `probe` 의 결과를 기다리며 서 있다
  const side: ChatMessage[] = [{ role: 'system', content: '조사원 지침' }, { role: 'user', content: 'q' }]
  const s1 = await router.route(scope, side)
  assert.notEqual(s1.conv, a.conv)
  assert.equal(opened[1]!.agentId, null, '곁가지는 쓰고 버린다 — 세션의 대화에 섞이지 않는다')
  assert.equal(scope.sides.length, 1)
  const sideFirst = await s1.conv.step({ tools: [tool('read_file')], tail: s1.tail, prompt: s1.prompt })
  answer(side, sideFirst, { read_file: 'X' })
  const s2 = await router.route(scope, side)
  assert.equal(s2.conv, s1.conv, '갈래의 다음 왕복은 갈래의 대화로 간다')
  const conclusion = await s2.conv.step({ tools: [tool('read_file')], tail: s2.tail, prompt: s2.prompt })
  assert.equal(conclusion.content, '갈래의 결론')

  // 갈래의 결론이 본 대화의 `probe` 결과로 돌아간다
  answer(main, first, { probe: conclusion.content! })
  const b = await router.route(scope, main)
  assert.equal(b.conv, a.conv)
  assert.equal((await b.conv.step({ tools: [tool('probe')], tail: b.tail, prompt: b.prompt })).content, '본 대화의 답')
  assert.deepEqual(seen, ['갈래의 결론'])
})

test('같은 턴에서 답한 뒤 다시 부르면 본 대화에 그 말만 보낸다', async () => {
  let n = 0
  const { router, opened } = fakeOpener([async () => (++n === 1 ? '수정하겠습니다.' : '고쳤습니다.')])
  const scope = scopeOf()
  const messages: ChatMessage[] = [{ role: 'system', content: '지침' }, { role: 'user', content: '고쳐' }]
  const a = await router.route(scope, messages)
  const first = await a.conv.step({ tools: [], tail: a.tail, prompt: a.prompt })
  messages.push({ role: 'assistant', content: first.content })
  messages.push({ role: 'user', content: '[앞에 사람이 없습니다] 지금 하세요.' })
  const b = await router.route(scope, messages)
  assert.equal(b.conv, a.conv)
  assert.equal(b.prompt, '[앞에 사람이 없습니다] 지금 하세요.', '지침과 앞 요청을 다시 보내지 않는다')
  assert.equal((await b.conv.step({ tools: [], tail: b.tail, prompt: b.prompt })).content, '고쳤습니다.')
  assert.equal(opened.length, 1)
})

test('턴이 끝나면 그 턴의 대화를 전부 놓는다 — 도는 실행이 끊긴다', async () => {
  const { router, opened } = fakeOpener([
    async (h) => { await h.tools.probe!.execute({}); return '' },
    async (h) => { await h.tools.read_file!.execute({}); return '' },
  ])
  const scope = scopeOf()
  const a = await router.route(scope, [{ role: 'user', content: 'x' }])
  await a.conv.step({ tools: [tool('probe')], tail: a.tail, prompt: a.prompt })
  const s = await router.route(scope, [{ role: 'user', content: 'q' }])
  await s.conv.step({ tools: [tool('read_file')], tail: s.tail, prompt: s.prompt })
  assert.equal(router.size, 2)
  await router.end(scope)
  assert.equal(router.size, 0)
  assert.equal(scope.main, null)
  assert.deepEqual(opened.map((o) => o.f.cancelled), [1, 1])
  assert.deepEqual(opened.map((o) => o.f.closed), [1, 1])
})

test('두 세션의 턴이 나란히 돌아도 서로의 대화에 답하지 않는다', async () => {
  const seen: Record<string, string> = {}
  const { router } = fakeOpener([
    async (h) => { seen.one = await h.tools.read_file!.execute({ path: '1' }); return '하나' },
    async (h) => { seen.two = await h.tools.read_file!.execute({ path: '2' }); return '둘' },
  ])
  const s1 = scopeOf('S1')
  const s2 = scopeOf('S2')
  const m1: ChatMessage[] = [{ role: 'user', content: '1' }]
  const m2: ChatMessage[] = [{ role: 'user', content: '2' }]
  const a = await router.route(s1, m1)
  const b = await router.route(s2, m2)
  const fa = await a.conv.step({ tools: [tool('read_file')], tail: a.tail, prompt: a.prompt })
  const fb = await b.conv.step({ tools: [tool('read_file')], tail: b.tail, prompt: b.prompt })
  assert.notEqual(fa.tool_calls![0]!.id, fb.tool_calls![0]!.id, '도구 id 가 대화마다 다르다')
  answer(m2, fb, { read_file: '둘의 파일' })
  answer(m1, fa, { read_file: '하나의 파일' })
  const b2 = await router.route(s2, m2)
  const a2 = await router.route(s1, m1)
  assert.equal(b2.conv, b.conv)
  assert.equal(a2.conv, a.conv)
  await a2.conv.step({ tools: [], tail: a2.tail, prompt: '' })
  await b2.conv.step({ tools: [], tail: b2.tail, prompt: '' })
  assert.deepEqual(seen, { one: '하나의 파일', two: '둘의 파일' })
})

/* ═══ 모양을 어긴 인자 ═══ */
import { repairArgs } from '../src/modules/code-session/cursor-turn.ts'

const EDIT_SCHEMA = {
  type: 'object',
  properties: {
    path: { type: 'string' },
    edits: {
      type: 'array',
      items: { type: 'object', properties: { search: { type: 'string' }, replace: { type: 'string' } }, required: ['search', 'replace'] },
    },
    why: { type: 'string' },
  },
  required: ['path', 'edits', 'why'],
}

test('repairArgs — 평평하게 온 원소의 칸을 배열로 묶고, JSON 글자로 온 배열을 푼다', () => {
  // 실제로 본 것: composer 가 edit_file 을 { path, search, replace } 로 불렀다
  const flat = repairArgs(EDIT_SCHEMA, { path: 'a.js', search: 'x = 1', replace: 'x = 2' })
  assert.deepEqual(flat.args, { path: 'a.js', edits: [{ search: 'x = 1', replace: 'x = 2' }] })
  assert.deepEqual(flat.missing, [])
  assert.deepEqual(flat.repaired, ['edits'])

  const asText = repairArgs(EDIT_SCHEMA, { path: 'a.js', why: 'w', edits: '[{"search":"a","replace":"b"}]' })
  assert.deepEqual(asText.args.edits, [{ search: 'a', replace: 'b' }])

  // 맞게 온 것은 그대로다 — 빈 배열도 모델이 일부러 낸 것일 수 있다
  const fine = { path: 'a.js', why: 'w', edits: [{ search: 'a', replace: 'b' }] }
  assert.deepEqual(repairArgs(EDIT_SCHEMA, fine), { args: fine, missing: [], repaired: [] })
  assert.deepEqual(repairArgs(EDIT_SCHEMA, { path: 'a.js', edits: [] }).missing, [])

  // 묶을 것이 모자라면 지어내지 않는다 — 빠졌다고 말한다
  assert.deepEqual(repairArgs(EDIT_SCHEMA, { path: 'a.js', replace: 'b' }).missing, ['edits'])
  assert.deepEqual(repairArgs(EDIT_SCHEMA, { path: 'a.js' }).missing, ['edits'])
  // 글자 · 수 칸이 빠진 것은 건드리지 않는다(why 가 없어도 지나간다) · 모양이 없는 도구도 그대로
  assert.deepEqual(repairArgs(undefined, { anything: 1 }), { args: { anything: 1 }, missing: [], repaired: [] })
})

test('모양을 어긴 호출은 바로잡아 넘기고, 못 바로잡으면 실행하지 않고 모양을 알려 돌려보낸다', async () => {
  const seen: string[] = []
  const f = fakeAgent(async (h) => {
    seen.push(await h.tools.edit_file!.execute({ path: 'a.js' }))                              // 못 바로잡는다
    seen.push(await h.tools.edit_file!.execute({ path: 'a.js', search: 'x', replace: 'y' }))   // 바로잡는다
    return '끝'
  })
  const c = conv(f.agent)
  const spec: ToolSpec = { type: 'function', function: { name: 'edit_file', description: '', parameters: EDIT_SCHEMA } }
  const messages: ChatMessage[] = [{ role: 'user', content: '고쳐' }]
  const first = await c.step({ tools: [spec], tail: readTail(messages), prompt: 'p' })
  assert.equal(first.tool_calls?.length, 1, '모양이 틀린 첫 호출은 Waggle 까지 오지 않는다')
  assert.deepEqual(JSON.parse(first.tool_calls![0]!.function.arguments), { path: 'a.js', edits: [{ search: 'x', replace: 'y' }] })
  assert.ok(seen[0]!.includes('실행하지 않았습니다') && seen[0]!.includes('edits'), '무엇이 빠졌는지와 모양을 알려 준다')
  answer(messages, first, { edit_file: '적용했습니다' })
  await c.step({ tools: [spec], tail: readTail(messages), prompt: '' })
  assert.equal(seen[1], '적용했습니다')
})
