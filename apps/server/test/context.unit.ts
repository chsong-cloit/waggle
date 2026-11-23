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

  const rich = applyTrim(long, 2, (folded, n) => `내가 적은 것, ${folded.length}개, ${n}`)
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

import { fitToWindow, roughTokens } from '../src/modules/code-session/context.ts'

/** 지난 턴이 길게 쌓인 대화 — 도구 호출과 큰 결과가 번갈아 온다. */
function longHistory(pairs: number, resultChars: number): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [{ role: 'system', content: '규칙' }]
  for (let i = 0; i < pairs; i++) {
    out.push({ role: 'assistant', content: null, tool_calls: [{ id: `c${i}`, type: 'function', function: { name: 'propose_command', arguments: '{}' } }] })
    out.push({ role: 'tool', tool_call_id: `c${i}`, content: 'x'.repeat(resultChars) })
  }
  out.push({ role: 'user', content: '지금 한 말' })
  return out
}

test('창 안에 드는 대화는 보내기 전에 손대지 않는다 — 측정을 기다린다', () => {
  const msgs = longHistory(4, 1000)
  const fit = fitToWindow(msgs, 0, 32_768)
  assert.equal(fit.level, 0)
  assert.equal(fit.sent, msgs)
})

test('첫 요청부터 창의 몇 배면 보내기 전에 접는다 — 측정이 돌아올 때까지 기다리지 않는다', () => {
  // 2026-11-20: 창 32,768 에 지난 턴 185,432 토큰이 통째로 나가 5분 뒤 끊겼고, 그 세션은 그 뒤로 계속 실패했다
  const msgs = longHistory(80, 6000)
  assert.ok(roughTokens(msgs) > 150_000)
  const fit = fitToWindow(msgs, 0, 32_768)
  // 도구 결과가 대부분이라 치우기만으로 든다 — 덜 잃는 쪽에서 멈춘다
  assert.equal(fit.level, 1)
  assert.ok(roughTokens(fit.sent) < 32_768 * 0.75, `어림 ${roughTokens(fit.sent)}`)
  assert.equal(fit.sent[0]?.role, 'system')
  assert.deepEqual(fit.sent.at(-1), { role: 'user', content: '지금 한 말' })
  // 원본은 그대로다 — 기록으로 저장된다
  assert.equal(msgs.length, 162)
  assert.equal(String(msgs[2]?.content).length, 6000)
})

test('도구 결과를 치워도 넘치면 접는다 — 사람과 모델이 주고받은 글이 긴 대화', () => {
  const msgs: Array<Record<string, unknown>> = [{ role: 'system', content: '규칙' }]
  for (let i = 0; i < 60; i++) {
    msgs.push({ role: 'user', content: `물음 ${i} ` + '가'.repeat(1500) })
    msgs.push({ role: 'assistant', content: `답 ${i} ` + '나'.repeat(1500) })
  }
  msgs.push({ role: 'user', content: '지금 한 말' })
  const fit = fitToWindow(msgs, 0, 32_768, (_folded, count) => `앞부분 ${count}개를 접었습니다`)
  assert.equal(fit.level, 2)
  assert.ok(roughTokens(fit.sent) < 32_768 * 0.75, `어림 ${roughTokens(fit.sent)}`)
  assert.equal(fit.sent[0]?.role, 'system')
  assert.match(String(fit.sent[1]?.content), /접었습니다/)
  assert.deepEqual(fit.sent.at(-1), { role: 'user', content: '지금 한 말' })
})

test('도구 결과만 치워도 들면 접지 않는다', () => {
  const msgs = longHistory(12, 6000)
  const fit = fitToWindow(msgs, 0, 32_768)
  assert.equal(fit.level, 1)
  assert.equal(fit.sent.length, msgs.length)
})

test('접고도 넘치면 꼬리를 앞에서부터 줄인다 — 도구 응답으로 시작하지 않고, 지금 한 말은 남는다', () => {
  // 꼬리에 남는 최근 도구 결과 다섯이 저마다 크다(결과 하나의 상한은 30,000자)
  const msgs = longHistory(30, 30_000)
  const fit = fitToWindow(msgs, 0, 32_768)
  assert.equal(fit.level, 2)
  assert.ok(roughTokens(fit.sent) < 32_768 * 0.75, `어림 ${roughTokens(fit.sent)}`)
  const tail = fit.sent.slice(2)
  assert.notEqual(tail[0]?.role, 'tool')
  assert.deepEqual(fit.sent.at(-1), { role: 'user', content: '지금 한 말' })
  // 남은 도구 응답은 전부 부른 assistant 뒤에 있다
  const called = new Set<string>()
  for (const m of fit.sent) {
    if (m.role === 'assistant') for (const c of (m.tool_calls as Array<{ id: string }> | undefined) ?? []) called.add(c.id)
    if (m.role === 'tool') assert.ok(called.has(String(m.tool_call_id)))
  }
})

test('이미 오른 단계는 내려가지 않는다', () => {
  assert.equal(fitToWindow(longHistory(2, 100), 2, 32_768).level, 2)
})

import { REREAD_LIMIT, countReread, rereadKeys } from '../src/modules/code-session/context.ts'

test('같은 파일은 어떻게 불러도 같은 열쇠다 — 절대 경로 · 작업 폴더 기준 · 여럿 묶음', () => {
  const tail = 'read_file:operation/screenx/_components/projector-control-view.tsx'
  assert.deepEqual(rereadKeys('read_file', { path: 'src/app/(main)/operation/screenx/_components/projector-control-view.tsx' }), [tail])
  assert.deepEqual(rereadKeys('read_file', { path: '/Users/me/Project/help-ai/FE/src/app/(main)/operation/screenx/_components/projector-control-view.tsx' }), [tail])
  assert.deepEqual(
    rereadKeys('read_file', { paths: ['src/app/(main)/operation/screenx/_components/projector-control-view.tsx', 'src/features/screenx/display-sync.ts'] }),
    [tail, 'read_file:src/features/screenx/display-sync.ts'],
  )
  // 읽기가 아닌 조회는 도구와 인자 그대로
  assert.deepEqual(rereadKeys('search_code', { query: 'sync' }), ['search_code:{"query":"sync"}'])
})

test('돌아가며 읽어도 네 번째에서 걸린다 — 연달아 같은 호출이 아니어도', () => {
  // 2026-11-20: 한 턴이 파일 다섯 개를 번갈아 읽으며 하나를 열두 번 읽었다. 연달아 같은 호출이 아니라 아무 데도 안 걸렸다
  const counts = new Map<string, number>()
  const a = { path: 'src/a/b/c/view.tsx' }
  const b = { paths: ['src/a/b/c/control.ts', 'src/a/b/c/view.tsx'] }
  assert.equal(countReread(counts, 'read_file', a), null)
  assert.equal(countReread(counts, 'read_file', b), null)
  assert.equal(countReread(counts, 'search_code', { query: 'sync' }), null)
  assert.equal(countReread(counts, 'read_file', a), null)
  assert.equal(countReread(counts, 'read_file', b), 'read_file:a/b/c/view.tsx', `${REREAD_LIMIT}번째`)
})

test('무언가를 바꾼 뒤에는 처음부터 센다 — 고친 뒤에 다시 읽는 것은 확인이다', () => {
  const counts = new Map<string, number>()
  const a = { path: 'src/x.ts' }
  for (let i = 0; i < REREAD_LIMIT - 1; i++) assert.equal(countReread(counts, 'read_file', a), null)
  counts.clear() // 부르는 쪽이 편집 · 명령 뒤에 비운다
  assert.equal(countReread(counts, 'read_file', a), null)
})

import { isLooping } from '../src/modules/code-session/context.ts'

test('같은 문단을 돌려 쓰는 생각은 고리다 — 상한까지 기다리지 않고 끊는다', () => {
  // 2026-11-20: 마무리 답을 쓰던 모델의 생각이 이 세 문단을 스무 번 넘게 되풀이했다(한 바퀴 약 1,100자)
  const round = [
    '사용자에게 정중하게 사과하고, 실제 배포 방법을 확인하겠습니다.',
    '하지만 현재 상황에서는 도구를 사용할 수 없으므로(왕복 상한 도달), 로컬에서 할 수 있는 일만 말해야 합니다.',
    '사실 저는 이 FE 프로젝트의 구조를 제대로 파악하지 못했습니다. docker-package.sh 가 있는 걸 보면 Docker 기반 빌드 시스템인 것은 맞지만, Docker 가 없으면 배포할 수 없다는 결론은 너무 성급했습니다.',
    '더 중요한 건: 이 FE 프로젝트는 로컬에서 빌드한 후 서버에 업로드하는 방식일 수 있습니다. 또는 SSH 로 서버에 접속해서 git pull 하고 빌드하는 방식일 수 있습니다.',
    '가장 중요한 것은: 이 FE 프로젝트의 실제 배포 방식을 파악하지 않고 추측만 했다는 점입니다.',
  ].join('\n\n') + '\n\n'
  assert.equal(isLooping(round), false, '한 바퀴는 고리가 아니다')
  assert.equal(isLooping(round + round), false, '두 바퀴도 아직은 아니다')
  assert.equal(isLooping(round + round + round), true, '세 바퀴째에 끊는다')
  // 바퀴 한가운데서 봐도(글자가 자라는 중) 걸린다
  assert.equal(isLooping((round + round + round + round).slice(0, -137)), true)
  // 화면에 흘리는 것처럼 앞이 잘려 있어도 걸린다
  assert.equal(isLooping('…(앞부분 줄임)\n' + (round.repeat(8)).slice(-8000)), true)
})

test('되풀이가 아닌 긴 생각은 끊지 않는다', () => {
  const lines = Array.from({ length: 80 }, (_, i) => `${i + 1}번째로 살펴본 것은 src/module-${i}/index.ts 의 ${i * 7}번째 줄이고, 거기서 handler${i} 가 state${i % 9} 를 고친다.`)
  assert.equal(isLooping(lines.join('\n')), false)
  // 줄 긋기나 빈 줄이 길게 이어진 꼬리는 고리가 아니다
  assert.equal(isLooping('가나다라'.repeat(100) + '-'.repeat(900)), false)
  assert.equal(isLooping('짧은 글'), false)
})

test('**치운 파일 결과에는 뼈대가 남는다** — 어디에 무엇이 있는지는 잃지 않는다', async () => {
  const { digestCleared, outlineOf } = await import('../src/modules/code-session/context.ts')
  const src = ['import x from "y"', '', 'export function alpha(a: number) {', '  const inner = 1', '  return a', '}', '', 'export class Beta {', '  method() {}', '}', 'const gamma = 3'].join('\n')
  assert.deepEqual(outlineOf(src), ['3: export function alpha(a: number)', '8: export class Beta', '11: const gamma = 3'])
  const one = JSON.parse(digestCleared(JSON.stringify({ path: 'src/a.ts', content: src })))
  assert.equal(one.cleared, true)
  assert.equal(one.path, 'src/a.ts')
  assert.equal(one.lines, 11)
  assert.equal(one.outline.length, 3)
  assert.equal(one.content, undefined)
  const many = JSON.parse(digestCleared(JSON.stringify({ files: [{ path: 'a.ts', content: src }, { path: 'b.ts', error: '읽지 못했습니다.' }] })))
  assert.equal(many.files[0].outline.length, 3)
  assert.equal(many.files[1].error, '읽지 못했습니다.')
})

test('**치운 명령 결과에는 어떻게 끝났는지가 남는다**', async () => {
  const { digestCleared } = await import('../src/modules/code-session/context.ts')
  const got = JSON.parse(digestCleared(JSON.stringify({ ran: true, ok: false, exitCode: 2, stdout: 'x'.repeat(5000) + '끝줄', stderr: '' })))
  assert.equal(got.ok, false)
  assert.equal(got.exitCode, 2)
  assert.ok(got.tail.endsWith('끝줄'))
  assert.ok(got.tail.length <= 400)
  // 그 밖의 결과는 전처럼 한 줄
  assert.equal(JSON.parse(digestCleared(JSON.stringify({ results: [1, 2] }))).note, '오래된 도구 결과입니다. 필요하면 다시 부르세요.')
  assert.equal(JSON.parse(digestCleared('깨진 글')).cleared, true)
})

test('**선언이 많은 파일의 뼈대는 고르게 솎는다**', async () => {
  const { outlineOf } = await import('../src/modules/code-session/context.ts')
  const src = Array.from({ length: 100 }, (_, i) => `export const v${i} = ${i}`).join('\n')
  const got = outlineOf(src)
  assert.equal(got.length, 14)
  assert.ok(got[0]!.startsWith('1: '))
  assert.ok(Number(got[13]!.split(':')[0]) > 85)
})

test('**긴 파일은 줄에서 끊고, 어디까지인지 말한다** — 잘린 자리를 파일 끝으로 알지 않게', async () => {
  const { readWindow, readNote, clipOutput } = await import('../src/modules/code-session/context.ts')
  const text = Array.from({ length: 1000 }, (_, i) => `key.${i + 1}=값 ${i + 1}`).join('\n') + '\n'
  const head = readWindow(text, 1, undefined, 2000)
  assert.equal(head.from, 1)
  assert.equal(head.total, 1000)
  assert.equal(head.partial, true)
  // 마지막 줄이 통째로 실렸다(줄 한가운데서 끊기지 않는다)
  assert.match(head.content.split('\n').at(-1)!, /^key\.\d+=값 \d+$/)
  assert.ok(head.content.length <= 2000)
  assert.ok(readNote(head).includes(`${head.to}줄이 파일의 끝이 아닙니다`))
  assert.ok(readNote(head).includes(`from: ${head.to + 1}`))
  // 이어 읽기 · 줄 수 지정 · 끝부분
  const next = readWindow(text, head.to + 1, 5)
  assert.equal(next.content.split('\n')[0], `key.${head.to + 1}=값 ${head.to + 1}`)
  assert.equal(next.to - next.from, 4)
  const tail = readWindow(text, 990)
  assert.equal(tail.to, 1000)
  assert.ok(!readNote(tail).includes('끝이 아닙니다'))
  // 짧은 파일은 그대로 — 표시도 없다
  const small = readWindow('a\nb\n')
  assert.deepEqual([small.content, small.partial, small.total], ['a\nb', false, 2])
  // 범위 밖의 시작 줄은 끝 줄로 맞춘다
  assert.equal(readWindow('a\nb', 99).from, 2)
  // 한 줄이 상한보다 길어도 한 줄은 싣는다
  assert.ok(readWindow('x'.repeat(5000), 1, undefined, 100).content.includes('앞부분만'))
  // 도구 결과를 자르면 잘렸다고 적는다
  assert.equal(clipOutput('짧다', 10), '짧다')
  assert.ok(clipOutput('가'.repeat(50), 10).includes('잘렸습니다. 여기가 끝이 아닙니다'))
})

test('**실패한 출력은 실패를 말하는 줄과 끝을 남긴다** — 앞에서부터 자르면 사유가 빠진다', async () => {
  const { outputView } = await import('../src/modules/code-session/context.ts')
  const noise = Array.from({ length: 800 }, (_, i) => `ok ${i + 1} - 시험 ${i + 1}\n  ---\n  duration_ms: 0.1\n  ...`).join('\n')
  const failure = "not ok 362 - 메시지 파일\n  error: |-\n    'ja' 에 빠졌거나 'ko' 에 없는 키가 있다\n    +   missing: [\n    +     'login.helpText'\n    +   ]"
  const out = `${noise}\n${failure}\n${noise}\n# tests 1279\n# pass 1278\n# fail 1`
  const view = outputView(out, 6000, true)
  assert.ok(view.length <= 6200)
  assert.ok(view.includes("'login.helpText'"))
  assert.ok(view.includes('# fail 1'))
  // 성공한 출력은 앞과 끝
  const fine = outputView(out, 2000, false)
  assert.ok(fine.startsWith('ok 1 - 시험 1'))
  assert.ok(fine.endsWith('# fail 1'))
  assert.equal(outputView('짧다', 100, true), '짧다')
})
