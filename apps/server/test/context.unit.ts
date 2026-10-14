/**
 * 맥락 관리 — **토큰 기준**임을 확인한다.
 *
 * 예전에는 턴 수(40·50)로 정리 시점을 정했다. 턴 하나의 크기가 들쭉날쭉하므로
 * 그 숫자는 창이 얼마나 찼는지를 말해 주지 않는다. 여기서는 «창 크기가 달라지면
 * 임계도 따라 움직이는가», «접어도 system 은 남는가», «한 턴 안에서 단계가
 * 오르내리지 않는가» 를 본다 — 마지막 것이 없으면 접었다 폈다를 반복한다.
 */
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { applyTrim, contextThresholds, nextTrimLevel } from '../src/modules/code-session/context.ts'

test('임계는 창 크기에 붙어 움직인다 — 상수가 아니다', () => {
  const big = contextThresholds(327_680)
  const small = contextThresholds(32_000)
  assert.ok(big.clearAt > small.clearAt, '큰 창이 더 늦게 치워야 한다')
  assert.ok(big.compactAt > big.clearAt, '치우기가 접기보다 먼저 온다')
  assert.ok(small.compactAt >= small.clearAt, '작은 창에서도 순서가 뒤집히지 않는다')
})

test('창이 커도 92%까지 기다리지 않는다 — 85%로 덮는다', () => {
  const { clearAt } = contextThresholds(327_680)
  assert.equal(clearAt, Math.floor(327_680 * 0.85))
})

test('창이 작으면 40%를 바닥으로 깐다 — 음수에 가까워지지 않는다', () => {
  const { clearAt } = contextThresholds(32_000)
  assert.equal(clearAt, Math.floor(32_000 * 0.4))
  assert.ok(clearAt > 0)
})

const msgs = () => [
  { role: 'system', content: '규칙' },
  ...Array.from({ length: 30 }, (_, i) =>
    i % 2 === 0
      ? { role: 'assistant', content: null, tool_calls: [{ id: `c${i}` }] }
      : { role: 'tool', tool_call_id: `c${i - 1}`, name: 'read_file', content: `본문 ${i}` },
  ),
]

test('0단계는 배열을 그대로 둔다', () => {
  const m = msgs()
  assert.equal(applyTrim(m, 0), m)
})

test('1단계는 오래된 도구 «결과»만 비운다 — 호출 기록은 남는다', () => {
  const out = applyTrim(msgs(), 1)
  assert.equal(out.length, msgs().length, '메시지 수는 그대로다')
  const tools = out.filter((m) => m.role === 'tool')
  const emptied = tools.filter((m) => String(m.content).startsWith('{"cleared"'))
  assert.ok(emptied.length > 0, '오래된 것은 비워진다')
  assert.equal(tools.length - emptied.length, 5, '최근 5건은 원본이 남는다')
  assert.equal(out.filter((m) => m.tool_calls).length, 15, '무엇을 불렀는지는 다 남는다')
})

test('2단계로 접어도 system 은 살아남는다', () => {
  const out = applyTrim(msgs(), 2)
  assert.equal(out[0].role, 'system')
  assert.equal(out[0].content, '규칙')
  assert.ok(out.length < msgs().length, '실제로 줄어야 한다')
  assert.match(String(out[1].content), /접혔습니다/)
})

test('접기는 원본을 건드리지 않는다 — DB에 남을 기록이다', () => {
  const m = msgs()
  applyTrim(m, 2)
  assert.equal(m.length, 31)
  assert.equal(m[2].content, '본문 1', '원본 도구 결과가 그대로다')
})

test('짧은 대화는 접어도 잃는 게 없다', () => {
  const short = [{ role: 'system', content: 'r' }, { role: 'user', content: '안녕' }]
  assert.deepEqual(applyTrim(short, 2), short)
})

const LIMIT = 327_680
const { clearAt, compactAt } = contextThresholds(LIMIT)

test('단계는 실제 토큰을 보고 오른다', () => {
  assert.equal(nextTrimLevel(1_000, 0, LIMIT), 0)
  assert.equal(nextTrimLevel(clearAt, 0, LIMIT), 1)
  assert.equal(nextTrimLevel(compactAt, 0, LIMIT), 2)
})

test('한 턴 안에서 단계는 내려가지 않는다 — 접었다 폈다 하지 않는다', () => {
  // 접은 뒤에는 토큰이 줄어든다. 그걸 보고 0으로 돌아가면 원본을 다시 싣고 또 넘친다.
  assert.equal(nextTrimLevel(1_000, 2, LIMIT), 2, '줄었다고 원본으로 돌아가지 않는다')
  assert.equal(nextTrimLevel(1_000, 1, LIMIT), 1)
  assert.equal(nextTrimLevel(compactAt, 1, LIMIT), 2, '더 필요하면 올라가기는 한다')
})

test('턴 수는 판단에 들어가지 않는다', () => {
  // 같은 토큰이면 3번째 홉이든 300번째 홉이든 같은 결정이어야 한다
  const src = readFileSync(new URL('../src/modules/code-session/context.ts', import.meta.url), 'utf8')
  const decision = src.slice(src.indexOf('export function nextTrimLevel'))
  assert.ok(!/turn|hop|count|length/i.test(decision.slice(0, decision.indexOf('}'))), '판정식에 개수가 없어야 한다')
})

test('창이 여유보다 작아도 임계는 양수이고 순서가 유지된다', () => {
  // `창 - 13000` 은 작은 창에서 음수가 된다. 그대로 두면 첫 호출부터 접는다.
  for (const lim of [8_000, 12_000, 20_000, 32_000, 128_000, 327_680]) {
    const { clearAt, compactAt } = contextThresholds(lim)
    assert.ok(clearAt > 0, `${lim}: 치우기 선이 양수여야 한다 (${clearAt})`)
    assert.ok(compactAt > 0, `${lim}: 접기 선이 양수여야 한다 (${compactAt})`)
    assert.ok(clearAt <= compactAt, `${lim}: 치우기가 접기보다 먼저여야 한다`)
    assert.ok(compactAt < lim, `${lim}: 접기 선이 창 안에 있어야 한다`)
  }
})

test('접히는 자리에 남길 말은 밖에서 준다 — 정책은 그걸 모른다', () => {
  const long = [{ role: 'system', content: 'r' }, ...Array.from({ length: 40 }, (_, i) => ({ role: 'user', content: `m${i}` }))]
  const plain = applyTrim(long, 2)
  assert.match(String(plain[1].content), /접혔습니다/, '안 주면 개수만 적는다')

  const rich = applyTrim(long, 2, (folded, n) => `내가 적은 것 · ${folded.length}개 · ${n}`)
  assert.match(String(rich[1].content), /내가 적은 것/, '주면 그걸 쓴다')
})

test('남길 말이 없으면(null) 기본 문구로 돌아간다', () => {
  const long = [{ role: 'system', content: 'r' }, ...Array.from({ length: 40 }, (_, i) => ({ role: 'user', content: `m${i}` }))]
  const out = applyTrim(long, 2, () => null)
  assert.match(String(out[1].content), /접혔습니다/)
})

/* ── 부른 도구마다 응답이 하나씩 ─────────────────────────── */
import { UNANSWERED_TOOL, pairToolCalls } from '../src/modules/code-session/context.ts'

test('멈춘 자리의 도구 호출에 «실행하지 않았다» 응답을 채운다', () => {
  const msgs = [
    { role: 'user', content: '고쳐 줘' },
    { role: 'assistant', content: null, tool_calls: [{ id: 'a' }, { id: 'b' }, { id: 'c' }] },
    { role: 'tool', tool_call_id: 'a', content: '{}' },
    { role: 'user', content: '[그림]' },
  ]
  const out = pairToolCalls(msgs)
  assert.deepEqual(out.map((m) => m.role), ['user', 'assistant', 'tool', 'tool', 'tool', 'user'])
  assert.deepEqual(out.slice(2, 5).map((m) => m.tool_call_id), ['a', 'b', 'c'])
  assert.equal(out[3].content, UNANSWERED_TOOL)
})

test('짝이 맞으면 그대로 두고, 부른 적 없는 응답은 버린다', () => {
  const ok = [
    { role: 'assistant', content: null, tool_calls: [{ id: 'a' }] },
    { role: 'tool', tool_call_id: 'a', content: '{}' },
    { role: 'assistant', content: '끝' },
  ]
  assert.deepEqual(pairToolCalls(ok), ok)
  const orphan = [{ role: 'tool', tool_call_id: 'z', content: '{}' }, { role: 'assistant', content: '끝' }]
  assert.deepEqual(pairToolCalls(orphan), [{ role: 'assistant', content: '끝' }])
})

test('접을 때 도구 응답 한가운데서 자르지 않는다', () => {
  const msgs: Array<Record<string, unknown>> = [{ role: 'system', content: 's' }]
  for (let i = 0; i < 30; i++) {
    msgs.push({ role: 'assistant', content: null, tool_calls: [{ id: `t${i}a` }, { id: `t${i}b` }] })
    msgs.push({ role: 'tool', tool_call_id: `t${i}a`, content: '{}' })
    msgs.push({ role: 'tool', tool_call_id: `t${i}b`, content: '{}' })
  }
  const out = applyTrim(msgs, 2)
  // system · 접힘 줄 다음은 assistant 여야 한다 — tool 로 시작하면 짝이 없다
  assert.equal(out[2].role, 'assistant')
  assert.deepEqual(pairToolCalls(out.slice(2)), out.slice(2))
})
