/**
 * 일의 상태(원장) — **요청 · 사람이 바로잡은 말 · 할 일 · 명령의 끝**이 매 왕복 끝에 실리는가.
 *
 * 긴 턴에서 작은 모델이 잃던 것들이다. 요약이 아니라 기록에서 뽑으므로 지어낼 것이 없다.
 */
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { commandLog, correctionsIn, editLog, renderLedger, sentences } from '../src/modules/code-session/ledger.ts'
import { isCorrection } from '../src/modules/convention/corrections.ts'

let seq = 0
const call = (name: string, args: unknown, result: unknown) => {
  const id = `c${++seq}`
  return [
    { role: 'assistant', content: null, tool_calls: [{ id, function: { name, arguments: JSON.stringify(args) } }] },
    { role: 'tool', tool_call_id: id, name, content: JSON.stringify(result) },
  ]
}
const base = { said: [] as string[], carriedTodos: [], isCorrection, first: false }

test('긴 말에서 바로잡는 문장만 고른다', () => {
  const said = ['왜 실행한 명령이 밑에 뜨고 그 위에서 작업을 해? axion-fe-screenx.tar.gz 이 타르파일 아니라고 수십 번 얘기했어요.']
  const got = correctionsIn(said, isCorrection)
  assert.ok(got.some((s) => s.includes('타르파일 아니라고')))
  assert.equal(sentences('하나. 둘!\n셋').length, 3)
})

test('최근 것부터 여섯 개까지, 같은 문장은 한 번', () => {
  const said = Array.from({ length: 10 }, (_, i) => `소스는 절대 고치지 마세요 ${i}`).concat(['소스는 절대 고치지 마세요 9'])
  const got = correctionsIn(said, isCorrection)
  assert.equal(got.length, 6)
  assert.equal(got[0], '소스는 절대 고치지 마세요 9')
  assert.equal(new Set(got).size, 6)
})

test('명령과 그 끝을 짝짓는다 — 성공 · 실패 · 끊김 · 대기', () => {
  const turn = [
    ...call('propose_command', { command: 'bash fe-deploy.sh 10.0.0.1 check' }, { ran: true, ok: true, exitCode: 0, stdout: '길: 설치 마법사\n재생: 재생 중이 아닙니다.' }),
    ...call('propose_command', { command: 'npx', args: ['tsc', '--noEmit'] }, { ran: true, ok: false, exitCode: 2, stdout: '', stderr: 'a.ts(1,1): error TS1005', note: '종료 코드가 2' }),
    ...call('propose_command', { command: 'docker build .' }, { ran: true, ok: false, exitCode: 143, note: '**이 명령은 2분 상한에 걸려 끊겼습니다.**' }),
    ...call('propose_command', { command: 'sudo reboot' }, { proposed: true, note: '사람이 눌러야' }),
  ]
  const log = commandLog(turn)
  assert.deepEqual(log.map((c) => c.outcome), ['done', 'failed', 'unfinished', 'waiting'])
  assert.equal(log[0]!.last, '재생: 재생 중이 아닙니다.')
  assert.equal(log[1]!.line, 'npx tsc --noEmit')
  assert.equal(log[1]!.exitCode, 2)
})

test('같은 줄을 다시 내면 마지막 결과가 남고 횟수가 는다', () => {
  const turn = [
    ...call('propose_command', { command: 'bash s.sh status' }, { ran: true, ok: true, exitCode: 0, stdout: '아직 도는 중' }),
    ...call('propose_command', { command: 'bash s.sh status' }, { ran: true, ok: true, exitCode: 0, stdout: '준비 끝' }),
  ]
  const log = commandLog(turn)
  assert.equal(log.length, 1)
  assert.equal(log[0]!.times, 2)
  assert.equal(log[0]!.last, '준비 끝')
})

test('고친 파일 — 반영된 것과 사람이 눌러야 하는 것', () => {
  const turn = [
    ...call('edit_file', { path: 'a.ts', edits: [] }, { applied: true }),
    ...call('edit_file', { path: 'b.ts', edits: [] }, { proposed: true }),
    ...call('edit_file', { path: 'c.ts', edits: [] }, { error: '못 찾음' }),
  ]
  assert.deepEqual(editLog(turn), { applied: ['a.ts'], waiting: ['b.ts'], rejected: [{ path: 'c.ts', times: 1 }] })
})

test('첫 왕복에 실을 것이 없으면 싣지 않는다', () => {
  assert.equal(renderLedger({ ...base, request: '버그를 고쳐 주세요', turn: [], first: true }), null)
})

test('첫 왕복이라도 바로잡은 말이 있으면 싣는다 — 요청은 다시 적지 않는다', () => {
  const text = renderLedger({ ...base, request: '서버에 배포해 주세요', turn: [], first: true, said: ['docker-package.sh 는 쓰지 마세요'] })
  assert.ok(text)
  assert.ok(text!.includes('docker-package.sh 는 쓰지 마세요'))
  assert.ok(!text!.includes('## 지금 받은 요청'))
})

test('둘째 왕복부터는 요청 · 할 일 · 명령의 끝 · 다음이 다 실린다', () => {
  const turn = [
    ...call('write_todos', { todos: [{ text: '문구를 고친다', state: 'done' }, { text: '검사를 돌린다', state: 'doing' }, { text: '서버에 올린다', state: 'todo' }] }, { ok: true }),
    ...call('edit_file', { path: 'messages/messages_ko.properties', edits: [] }, { applied: true }),
    ...call('propose_command', { command: 'pnpm test' }, { ran: true, ok: true, exitCode: 0, stdout: 'Tests 223 passed' }),
    { role: 'user', content: '[진행 중에 사람이 덧붙였습니다] 영어 문구도 같이 바꿔 주세요' },
  ]
  const text = renderLedger({ ...base, request: '로그인 화면 문구를 바꾸고 서버에 올려 주세요', turn })!
  assert.ok(text.includes('## 지금 받은 요청\n로그인 화면 문구를 바꾸고 서버에 올려 주세요'))
  assert.ok(text.includes('- [완료] 문구를 고친다'))
  assert.ok(text.includes('- [진행 중] 검사를 돌린다'))
  assert.ok(text.includes('영어 문구도 같이 바꿔 주세요'))
  assert.ok(text.includes('messages/messages_ko.properties'))
  assert.ok(text.includes('`pnpm test` → 성공: Tests 223 passed'))
  assert.ok(text.includes('남은 할 일의 첫 번째(「검사를 돌린다」)'))
  // 사람이 보낸 말로 읽히지 않게 머리에서 밝힌다
  assert.ok(text.startsWith('[Waggle 이 들고 있는 이 일의 상태입니다.'))
})

test('이 턴에 목록을 세우지 않았으면 지난 턴의 끝나지 않은 할 일이 넘어온다', () => {
  const text = renderLedger({ ...base, request: '계속', turn: [], first: true, carriedTodos: [{ text: '서버에 올린다', state: 'todo' }] })!
  assert.ok(text.includes('지난 턴에서 넘어온 할 일'))
  assert.ok(text.includes('- [남음] 서버에 올린다'))
})

test('긴 요청은 잘라 싣는다', () => {
  const text = renderLedger({ ...base, request: '가'.repeat(3000), turn: call('propose_command', { command: 'ls' }, { ran: true, ok: true, exitCode: 0, stdout: 'a' }) })!
  assert.ok(text.length < 1800)
})

test('**고친 뒤 검사를 통과시키지 않았으면 그렇게 적는다** — 실패한 채 남은 명령도', async () => {
  const { unverifiedEdits } = await import('../src/modules/code-session/ledger.ts')
  const edit = call('edit_file', { path: 'a.ts', edits: [] }, { applied: true })
  const tsc = call('run_verify', { command: 'npx tsc --noEmit' }, { ok: true, exitCode: 0 })
  const failed = call('run_verify', { command: 'pnpm test' }, { ok: false, exitCode: 1, output: '# fail 1' })
  const commit = call('propose_command', { command: 'git commit -m x' }, { ran: true, ok: true, exitCode: 0, stdout: '1 file changed' })
  assert.equal(unverifiedEdits([...edit]), true)
  assert.equal(unverifiedEdits([...edit, ...tsc]), false)
  // 검사 뒤에 또 고쳤으면 다시 확인해야 한다 · 커밋이 성공했다고 검사한 것은 아니다
  assert.equal(unverifiedEdits([...edit, ...tsc, ...edit, ...commit]), true)
  assert.equal(unverifiedEdits([...tsc]), false)
  const text = renderLedger({ ...base, request: '고쳐 주세요', turn: [...edit, ...tsc, ...failed] })!
  assert.ok(text.includes('## 아직 통과하지 못한 것'))
  assert.ok(text.includes('`pnpm test` 이 실패한 채입니다(종료 1)'))
  assert.ok(text.includes('통과시키기 전에는 커밋하거나 끝났다고 말하지 않습니다'))
  // 같은 명령이 다시 성공하면 사라진다
  const again = call('run_verify', { command: 'pnpm test' }, { ok: true, exitCode: 0 })
  assert.ok(!renderLedger({ ...base, request: '고쳐 주세요', turn: [...edit, ...failed, ...again] })!.includes('아직 통과하지 못한 것'))
})

test('**거절된 편집은 그 파일의 편집이 들어갈 때까지 적힌다**', () => {
  const bad = call('edit_file', { path: 'messages_ko.properties', edits: [] }, { applied: false, failures: [{ message: '없음' }] })
  const text = renderLedger({ ...base, request: '문구를 넣어 주세요', turn: [...bad, ...bad] })!
  assert.ok(text.includes('`messages_ko.properties` 편집이 2번 거절됐습니다'))
  const good = call('edit_file', { path: 'messages_ko.properties', edits: [] }, { applied: true })
  assert.ok(!renderLedger({ ...base, request: '문구를 넣어 주세요', turn: [...bad, ...good, ...call('run_verify', { command: 'pnpm test' }, { ok: true })] })!.includes('거절됐습니다'))
})

test('**요청과 맞는 팀 컨벤션만 골라 다시 싣는다** — 검사를 안 했으면 검사 규칙도', async () => {
  const { relevantRules } = await import('../src/modules/code-session/ledger.ts')
  const rules = [
    'AXION 장비의 상태나 상영 준비를 물으면 먼저 점검을 돌리고 그 결과로 답한다.',
    '프론트를 서버에 배포할 때는 이 컴퓨터에서 bash /tools/fe-deploy.sh <서버 주소> 뒤에 check, build 를 차례로 낸다. 고친 것은 먼저 커밋한다.',
    '프론트(axion-fe) 소스를 고쳤으면 bash /tools/fe-check.sh <저장소 폴더> 를 돌린다. 통과 전에는 커밋하지 않는다. 화면 글자의 키는 모든 언어 파일에 넣는다.',
    'ScreenX 장비의 영상 재생을 보거나 시작하거나 멈출 때는 play-remote.sh 를 낸다.',
  ]
  const request = '로그인 화면에 안내 한 줄을 넣어 주세요. 고친 뒤 검사를 통과시키고 커밋한 다음, 서버 192.0.2.10 에 배포해 주세요.'
  const got = relevantRules(rules, request, false)
  assert.ok(got.some((r) => r.includes('fe-deploy.sh')))
  assert.ok(got.some((r) => r.includes('fe-check.sh')))
  assert.ok(!got.some((r) => r.includes('play-remote.sh')))
  assert.ok(!got.some((r) => r.includes('점검을 돌리고')))
  // 요청에 검사라는 말이 없어도, 고친 뒤 검사를 안 했으면 검사 규칙이 실린다
  assert.ok(relevantRules(rules, '버튼 색을 바꿔 주세요', true).some((r) => r.includes('fe-check.sh')))
  assert.deepEqual(relevantRules(rules, '버튼 색을 바꿔 주세요', false), [])
  const text = renderLedger({ ...base, request, turn: [], first: true, conventions: rules })!
  assert.ok(text.includes('## 이 일에 걸리는 팀 컨벤션'))
  assert.ok(text.includes('fe-check.sh'))
})

test('**읽은 것도 한 일이다** — 읽고 찾은 것을 적고, 되풀이해 읽으면 고치라고 이른다', async () => {
  const { readLog } = await import('../src/modules/code-session/ledger.ts')
  const read = (args: unknown) => call('read_file', args, { path: 'x', content: '…' })
  const turn = [
    ...read({ path: 'src/login-form.tsx' }),
    ...read({ path: 'src/login-form.tsx', from: 1, lines: 50 }),
    ...call('search_code', { query: '^login\\.capsLock' }, { matches: [] }),
    ...read({ path: 'src/login-form.tsx', from: 1, lines: 50 }),
  ]
  const log = readLog(turn)
  assert.deepEqual(log.map((r) => [r.what, r.times]), [
    ['src/login-form.tsx', 1], ['src/login-form.tsx (1줄부터 50줄)', 2], ['검색 「^login\\.capsLock」', 1],
  ])
  const text = renderLedger({ ...base, request: 'Caps Lock 경고를 넣어 주세요', turn })!
  assert.ok(text.includes('## 이 턴에 이미 읽고 찾은 것'))
  assert.ok(text.includes('src/login-form.tsx (1줄부터 50줄) · 2번 읽음'))
  assert.ok(text.includes('지금 edit_file 로 첫 번째 고칠 자리를 고치세요'))
  // 고치기 시작했으면 다그치지 않는다
  const edited = [...turn, ...call('edit_file', { path: 'src/login-form.tsx', edits: [] }, { applied: true })]
  assert.ok(!renderLedger({ ...base, request: 'Caps Lock 경고를 넣어 주세요', turn: edited })!.includes('지금 edit_file 로'))
})

test('**턴의 첫 장은 지난 일을 이어서 하라고 말하지 않는다** — 배포하던 세션에 모델이 뭐냐고 물었을 때', async () => {
  const { renderLedger, isRebuke } = await import('../src/modules/code-session/ledger.ts')
  const said = ['172.15.80.237 서버에 배포', '아니 팀 문서 배포 가이드 보고 배포하라고 몇 번이나 얘기했는데 왜 소스만 보고 있어', '너의 모델은 뭐야']
  const first = renderLedger({ request: '너의 모델은 뭐야', turn: [], said, carriedTodos: [], isCorrection: isRebuke, first: true })
  assert.ok(first, '지난 턴에 바로잡은 말이 있으면 첫 장이 선다')
  assert.ok(first!.includes('지금 받은 요청은 바로 위의 말입니다'), '무엇에 답할지를 먼저 말한다')
  assert.ok(first!.includes('시작하지 마세요'))
  assert.ok(!first!.includes('하던 일을 이어서'), '첫 장에 실린 것은 전부 지난 턴의 것이다 — 이어서 하라고 하지 않는다')
  assert.ok(first!.includes('지금 요청에 없는 일을 시작하지는 않습니다'))
  // 턴이 도는 중의 장은 지금 받은 요청을 이어 가게 한다
  const later = renderLedger({ request: '너의 모델은 뭐야', turn: [{ role: 'user', content: '너의 모델은 뭐야' }], said, carriedTodos: [], isCorrection: isRebuke, first: false })
  assert.ok(later!.startsWith('[Waggle 이 들고 있는 이 일의 상태입니다.'))
  assert.ok(later!.includes('지금 받은 요청을 이어서'))
})
