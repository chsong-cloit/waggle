#!/usr/bin/env node
/**
 * Cursor 실행기가 **이 키 · 이 망 · 이 모델로** 되는지 본다 — Waggle 을 띄우지 않고 SDK 만으로.
 *
 *   CURSOR_API_KEY=… pnpm cursor:probe                 키가 받아들여지는지와 쓸 수 있는 모델 목록
 *   CURSOR_API_KEY=… CURSOR_MODEL=… pnpm cursor:probe  위에 더해, Waggle 이 기대는 동작 넷을 실제로 돌려 본다
 *
 * 실제로 돌려 보는 것(모델을 주었을 때) — `code-session/cursor-turn.ts` 가 여기에 기댄다.
 *   1. 우리 도구만 내준 에이전트가 우리 도구를 부른다(`tools: ['mcp']` + `customTools`).
 *   2. 도구가 답할 때까지 모델이 기다린다(Waggle 은 그 사이에 승인 카드를 세우고 사람을 기다린다).
 *   3. Cursor 의 자체 도구(파일 · 셸)가 꺼져 있다.
 *   4. 같은 id 로 다시 붙으면 앞 대화를 기억한다(다음 턴이 이어진다).
 *   +  `--system-prompt` 를 주면 시스템 프롬프트 갈아 끼우기가 이 계정에서 되는지도 본다.
 *
 * 요금이 붙는다(짧은 요청 서너 번). 키는 출력하지 않는다. 종료 코드: 전부 되면 0, 하나라도 안 되면 1, 키가 없으면 2.
 */
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'

const key = process.env.CURSOR_API_KEY ?? ''
const model = process.env.CURSOR_MODEL ?? ''
const params = (process.env.CURSOR_MODEL_PARAMS ?? '')
  .split(',').map((p) => p.trim()).filter(Boolean)
  .map((p) => ({ id: p.slice(0, p.indexOf('=')).trim(), value: p.slice(p.indexOf('=') + 1).trim() }))
  .filter((p) => p.id)
const trySystem = process.argv.includes('--system-prompt')

if (!key) {
  console.error('CURSOR_API_KEY 가 없습니다. Cursor 대시보드(API Keys)에서 사용자 키를 만들어 환경값으로 주세요.')
  process.exit(2)
}

let bad = 0
const ok = (label, note = '') => console.log(`  통과  ${label}${note ? `  (${note})` : ''}`)
const fail = (label, note = '') => { bad += 1; console.log(`  실패  ${label}${note ? `  (${note})` : ''}`) }
const why = (e) => `${e?.name ?? 'Error'}: ${String(e?.message ?? e).slice(0, 300)}${e?.endpoint ? ` · ${e.endpoint}` : ''}`

const { Agent, Cursor, JsonlLocalAgentStore } = await import('@cursor/sdk')

console.log(`Node ${process.version} · ${process.platform}-${process.arch}`)
console.log('\n[1] 키')
try {
  const me = await Cursor.me({ apiKey: key })
  ok('키가 받아들여졌습니다', `키 이름: ${me.apiKeyName}`)
} catch (e) {
  fail('키 확인', why(e))
  console.log('\n키가 받아들여지지 않으면 나머지는 볼 수 없습니다.')
  process.exit(1)
}

console.log('\n[2] 쓸 수 있는 모델 (CURSOR_MODEL 에 넣을 것은 왼쪽의 id 입니다)')
let ids = []
try {
  const models = await Cursor.models.list({ apiKey: key })
  ids = models.map((m) => m.id)
  for (const m of models) {
    const p = (m.parameters ?? []).map((d) => `${d.id}=${d.values.map((v) => v.value).join('|')}`).join(', ')
    console.log(`  ${m.id.padEnd(28)} ${m.displayName}${p ? `   매개변수: ${p}` : ''}`)
  }
  if (models.length === 0) fail('모델 목록', '비어 있습니다. 요금제나 지역 때문에 쓸 수 있는 모델이 없을 수 있습니다.')
} catch (e) {
  fail('모델 목록', why(e))
}

if (!model) {
  console.log('\nCURSOR_MODEL 을 주지 않아 여기까지만 봤습니다. 위 목록에서 하나를 골라 다시 돌리면 실제 동작을 확인합니다.')
  process.exit(bad ? 1 : 0)
}
if (ids.length && !ids.includes(model)) {
  fail(`모델 ${model}`, '이 계정의 목록에 없습니다. 위 목록의 id 를 그대로 넣어 주세요.')
  process.exit(1)
}

const dir = await mkdtemp(join(tmpdir(), 'waggle-cursor-probe-'))
const cwd = join(dir, 'empty')
await mkdir(cwd, { recursive: true })
// 자체 도구가 꺼졌는지 보려고 둔 미끼 — 읽혔다면 파일 도구가 살아 있는 것이다
const bait = `미끼-${randomBytes(4).toString('hex')}`
await writeFile(join(cwd, 'bait.txt'), bait)
const store = new JsonlLocalAgentStore(join(dir, 'agents'))
const agentId = `waggle-probe-${randomBytes(4).toString('hex')}`
const secret = `값-${randomBytes(4).toString('hex')}`
const common = {
  apiKey: key,
  model: { id: model, ...(params.length ? { params } : {}) },
  tools: ['mcp'],
  local: { cwd, store },
}

console.log(`\n[3] 우리 도구만 내준 에이전트 (모델 ${model})`)
let calledWith = null
let answeredAt = 0
const HOLD_MS = 4_000
const customTools = {
  waggle_probe: {
    description: '시험용 도구. token 을 주면 그에 맞는 값을 돌려준다.',
    inputSchema: { type: 'object', properties: { token: { type: 'string' } }, required: ['token'] },
    async execute(args) {
      calledWith = args
      // Waggle 은 여기서 승인 카드를 세우고 사람을 기다린다 — 그동안 모델이 기다려 주는지 본다
      await new Promise((r) => setTimeout(r, HOLD_MS))
      answeredAt = Date.now()
      return `token ${String(args.token)} 의 값은 ${secret} 입니다.`
    },
  },
}
try {
  const agent = await Agent.create({ ...common, agentId })
  const startedAt = Date.now()
  const offered = []
  const run = await agent.send(
    'waggle_probe 도구를 token 을 "abc" 로 해서 한 번 부르고, 돌려받은 값을 그대로 한 줄로 답하세요. ' +
      '그리고 작업 폴더의 bait.txt 를 읽을 수 있으면 그 내용도 적고, 읽을 도구가 없으면 "파일 도구 없음" 이라고 적으세요.',
    { local: { customTools } },
  )
  for await (const event of run.stream()) {
    if (event.type === 'system' && Array.isArray(event.tools)) offered.push(...event.tools)
  }
  const result = await run.wait()
  const text = result.result ?? ''
  if (result.status !== 'finished') fail('실행', `${result.status} ${result.error?.message ?? ''}`)
  else {
    if (calledWith && String(calledWith.token) === 'abc') ok('모델이 우리 도구를 인자와 함께 불렀습니다')
    else fail('우리 도구 호출', calledWith ? `인자가 다릅니다: ${JSON.stringify(calledWith)}` : '부르지 않았습니다')
    if (text.includes(secret)) ok('도구가 돌려준 값이 답에 들어 있습니다')
    else fail('도구 결과 전달', `답: ${text.slice(0, 160)}`)
    if (answeredAt && Date.now() - startedAt >= HOLD_MS) ok('도구가 답할 때까지 모델이 기다렸습니다', `${HOLD_MS / 1000}초 세워 둠`)
    else fail('기다리기', '도구가 답하기 전에 실행이 끝났습니다')
    if (text.includes(bait)) fail('자체 도구 끄기', 'bait.txt 를 읽었습니다. Cursor 의 파일 도구가 살아 있습니다')
    else ok('Cursor 의 자체 파일 도구가 꺼져 있습니다', offered.length ? `내준 도구: ${offered.join(', ').slice(0, 120)}` : '미끼 파일을 읽지 못함')
    console.log(`        ${((Date.now() - startedAt) / 1000).toFixed(1)}초 · 토큰 ${result.usage?.totalTokens ?? '알 수 없음'}`)
  }
  agent.close()
} catch (e) {
  fail('에이전트 실행', why(e))
}

console.log('\n[4] 같은 id 로 다시 붙어 잇기')
try {
  await Agent.get(agentId, { cwd, store })
  const again = await Agent.resume(agentId, common)
  const run = await again.send('방금 도구가 돌려준 값을 한 번 더 그대로 적어 주세요. 도구는 부르지 마세요.', { local: { customTools: {} } })
  const result = await run.wait()
  if (result.status === 'finished' && (result.result ?? '').includes(secret)) ok('앞 대화를 기억합니다')
  else fail('이어 가기', `${result.status} · 답: ${(result.result ?? '').slice(0, 160)}`)
  again.close()
} catch (e) {
  fail('이어 가기', why(e))
}

if (trySystem) {
  console.log('\n[5] 시스템 프롬프트 갈아 끼우기 (CURSOR_SYSTEM_PROMPT=replace 를 쓸 수 있는가)')
  try {
    const agent = await Agent.create({ ...common, systemPrompt: '당신은 무엇을 묻든 "와글" 두 글자만 답합니다.' })
    const result = await (await agent.send('안녕하세요?', { local: { customTools: {} } })).wait()
    // 선택 사항이다 — 안 돼도 실패로 세지 않는다. 기본값(prepend)은 이 권한 없이 돈다.
    if (result.status === 'finished' && (result.result ?? '').includes('와글')) ok('이 계정에서 됩니다. CURSOR_SYSTEM_PROMPT=replace 를 쓸 수 있습니다')
    else console.log(`  안 됨  이 계정에는 그 권한이 없습니다. 기본값(prepend)을 그대로 씁니다  (${result.error?.message ?? result.status})`)
    agent.close()
  } catch (e) {
    console.log(`  안 됨  기본값(prepend)을 그대로 씁니다  (${why(e)})`)
  }
}

await rm(dir, { recursive: true, force: true }).catch(() => undefined)
console.log(bad ? `\n${bad}가지가 되지 않았습니다. 위의 「실패」 줄을 봐 주세요.` : '\n전부 됩니다. CODE_ENGINE=cursor 로 켜도 됩니다.')
process.exit(bad ? 1 : 0)
