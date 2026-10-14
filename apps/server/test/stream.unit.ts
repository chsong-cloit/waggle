/**
 * 스트리밍 응답을 **한 덩어리로 되돌리는 일**이 맞는가.
 *
 * 여기가 틀리면 나타나는 모양이 고약하다 — 「가끔 턴이 죽는다」, 「도구 인자가 깨진다」.
 * 조각 경계는 제공 측이 정하는 것이라 재현이 안 되므로, 경계를 여기서 직접 만들어 본다.
 */
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { readStream } from '../src/modules/code-session/stream.ts'

/** 준 바이트를 그대로 흘리는 가짜 응답 — 덩어리 경계를 시험이 정한다. */
const sse = (pieces: string[]): Response =>
  ({
    body: {
      getReader() {
        const enc = new TextEncoder()
        let i = 0
        return { read: async () => (i < pieces.length ? { done: false, value: enc.encode(pieces[i++]) } : { done: true, value: undefined }) }
      },
    },
  }) as unknown as Response

const line = (o: unknown) => `data: ${JSON.stringify(o)}\n\n`
const delta = (d: unknown, finish: string | null = null) => line({ choices: [{ index: 0, delta: d, finish_reason: finish }] })

test('생각과 본문을 나눠 모은다', async () => {
  const out = await readStream(sse([
    delta({ role: 'assistant' }),
    delta({ reasoning: '먼저 ' }),
    delta({ reasoning: '파일을 본다' }),
    delta({ content: '읽었' }),
    delta({ content: '습니다' }, 'stop'),
    'data: [DONE]\n\n',
  ]))
  assert.equal(out.choices[0].message.reasoning, '먼저 파일을 본다')
  assert.equal(out.choices[0].message.content, '읽었습니다')
  assert.equal(out.choices[0].finish_reason, 'stop')
})

test('줄 한가운데서 끊겨 와도 깨지지 않는다', async () => {
  // 읽기 한 번에 `data:` 줄이 반만 담겨 오는 것이 정상이다. 꼬리를 안 이어 붙이면
  // 긴 응답에서 이따금 JSON 파싱이 깨지고, 그건 「가끔 턴이 죽는다」로 나타난다.
  const whole = delta({ content: '가나다라마바사' }) + delta({ content: '아자차카' }, 'stop')
  const cut = Math.floor(whole.length / 3)
  const out = await readStream(sse([whole.slice(0, cut), whole.slice(cut, cut * 2), whole.slice(cut * 2)]))
  assert.equal(out.choices[0].message.content, '가나다라마바사아자차카')
})

test('도구 호출은 index 로 짝지어 이어 붙인다', async () => {
  const out = await readStream(sse([
    delta({ tool_calls: [{ index: 0, id: 'a', function: { name: 'read_', arguments: '{"path":' } }] }),
    delta({ tool_calls: [{ index: 1, id: 'b', function: { name: 'search_code', arguments: '{"query":"x"}' } }] }),
    delta({ tool_calls: [{ index: 0, function: { name: 'file', arguments: '"a.ts"}' } }] }, 'tool_calls'),
  ]))
  const calls = out.choices[0].message.tool_calls ?? []
  assert.equal(calls.length, 2)
  assert.deepEqual(calls[0], { id: 'a', type: 'function', function: { name: 'read_file', arguments: '{"path":"a.ts"}' } })
  assert.equal(calls[1].function.name, 'search_code')
})

test('생각을 안 내놓는 모델이면 생각 칸이 아예 없다', async () => {
  // 빈 문자열이라도 실어 보내면 화면에 늘 빈 「생각」 칸이 생긴다 — 소식이 아니라 잡음이다.
  const out = await readStream(sse([delta({ content: '답' }, 'stop')]))
  assert.equal('reasoning' in out.choices[0].message, false)
})

test('제공 측이 reasoning_content 로 부르는 경우도 받는다', async () => {
  const out = await readStream(sse([delta({ reasoning_content: '생각' }, 'stop')]))
  assert.equal(out.choices[0].message.reasoning, '생각')
})

test('사용량은 마지막 청크로 온다 — 창이 얼마나 찼는지의 근거다', async () => {
  const out = await readStream(sse([
    delta({ content: '답' }, 'stop'),
    line({ choices: [], usage: { prompt_tokens: 1234, completion_tokens: 56 } }),
  ]))
  assert.equal(out.usage?.prompt_tokens, 1234)
})

test('자라는 생각을 흘려보낸다 — 끝나면 반드시 한 번 더', async () => {
  const seen: string[] = []
  await readStream(sse([delta({ reasoning: '하나' }), delta({ reasoning: '둘' }, 'stop')]), (p) => { seen.push(p.reasoning) })
  // 간격 조절 때문에 중간 몇 번은 건너뛸 수 있다. 다만 **마지막 것은 전체**여야 한다 —
  // 안 그러면 화면에 남는 생각이 실제보다 짧고, 사람은 모델이 덜 생각한 줄 안다.
  assert.ok(seen.length >= 1)
  assert.equal(seen.at(-1), '하나둘')
})

test('답 본문도 같은 자리에서 자란다', async () => {
  const seen: string[] = []
  await readStream(sse([delta({ content: '읽었' }), delta({ content: '습니다' }, 'stop')]), (p) => { seen.push(p.content) })
  assert.equal(seen.at(-1), '읽었습니다')
})

test('생각과 본문이 섞이지 않는다', async () => {
  // 한 칸에 합쳐 흘리면 화면에서 과정과 답이 구별되지 않는다 — 접을 수도 없다.
  let last = { reasoning: '', content: '' }
  await readStream(sse([delta({ reasoning: '생각' }), delta({ content: '답' }, 'stop')]), (p) => { last = p })
  assert.equal(last.reasoning, '생각')
  assert.equal(last.content, '답')
})
