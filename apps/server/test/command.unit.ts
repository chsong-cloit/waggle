/**
 * 명령 모양 고르기 — **틀린 실행보다 지어낸 결과가 나쁘다.**
 *
 * 한 줄로 온 명령을 그대로 spawn 에 넘기면 ENOENT 로 죽는데, 모델은 그 빈 결과를
 * 보고도 「돌려 봤더니 5가 나왔다」고 답했다. 그래서 애초에 죽지 않게 만든다.
 */
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { normalizeCommand, stripCdToRoot, tokenize } from '../src/modules/code-session/command.ts'

test('따옴표 안의 공백으로는 가르지 않는다', () => {
  assert.deepEqual(tokenize('node -e "console.log(2+3)"'), ['node', '-e', 'console.log(2+3)'])
  assert.deepEqual(tokenize("git commit -m 'fix: 두 낱말'"), ['git', 'commit', '-m', 'fix: 두 낱말'])
})

test('따옴표는 벗긴다 — 셸이 없으니 인자에 글자로 남으면 안 된다', () => {
  assert.deepEqual(tokenize('echo ""'), ['echo', ''], '빈 인자도 인자다')
  assert.deepEqual(tokenize('x "a b" c'), ['x', 'a b', 'c'])
})

test('한 줄로 온 것을 가른다', () => {
  const n = normalizeCommand('npm run test', [])
  assert.equal(n.command, 'npm')
  assert.deepEqual(n.args, ['run', 'test'])
  assert.equal(n.split, true)
})

test('이미 갈라서 준 것은 건드리지 않는다', () => {
  const n = normalizeCommand('npm', ['run', 'test'])
  assert.equal(n.command, 'npm')
  assert.deepEqual(n.args, ['run', 'test'])
  assert.equal(n.split, false)
})

test('공백 없는 명령은 그대로', () => {
  const n = normalizeCommand('tsc', [])
  assert.equal(n.command, 'tsc')
  assert.deepEqual(n.args, [])
  assert.equal(n.split, false)
})

test('셸 연산자가 있으면 밝힌다 — 갈라도 뜻이 보존되지 않는다', () => {
  assert.equal(normalizeCommand('npm test && npm run lint', []).shellSyntax, true)
  assert.equal(normalizeCommand('cat a.txt | grep x', []).shellSyntax, true)
  assert.equal(normalizeCommand('echo hi > out.txt', []).shellSyntax, true)
  assert.equal(normalizeCommand('npm run test', []).shellSyntax, false)
})

test('실제로 죽었던 그 명령', () => {
  const n = normalizeCommand('node -e "console.log(2+3)"', [])
  assert.equal(n.command, 'node')
  assert.deepEqual(n.args, ['-e', 'console.log(2+3)'])
})

test('한 줄로 쓰고 인자 칸에 꼬리를 되풀이하면 한 번만 쓴다', () => {
  // 로컬 모델이 실제로 이렇게 줬고, 카드의 첫 낱말 + 인자 칸인 `bash 10.228.197.237` 이 돌았다
  const n = normalizeCommand('bash components/osenv/doctor-remote.sh 10.228.197.237', ['10.228.197.237'])
  assert.equal(n.command, 'bash')
  assert.deepEqual(n.args, ['components/osenv/doctor-remote.sh', '10.228.197.237'])
  assert.equal(n.split, true)
})

test('한 줄로 쓰고 인자를 더 주면 뒤에 잇는다', () => {
  const n = normalizeCommand('npm run', ['test', '--', '--watch=false'])
  assert.equal(n.command, 'npm')
  assert.deepEqual(n.args, ['run', 'test', '--', '--watch=false'])
  assert.equal(normalizeCommand('npm run', ['test', '&&', 'reboot']).shellSyntax, true, '이은 인자의 셸 연산자도 밝힌다')
})

test('경로로 준 프로그램은 공백이 있어도 건드리지 않는다', () => {
  const n = normalizeCommand('/Applications/My App/bin/tool', ['--version'])
  assert.equal(n.command, '/Applications/My App/bin/tool')
  assert.deepEqual(n.args, ['--version'])
  assert.equal(n.split, false)
})

test('인자 칸이 줄을 다르게 갈라 되풀이해도 줄만 쓴다', () => {
  // 실제로 `ssh … cat x 10.228.197.237 cat x` 가 돌았다 — 줄 전체 뒤에 인자 칸이 한 번 더 붙어서
  const n = normalizeCommand('ssh axion-installer@10.228.197.237 cat /var/lib/axion/state/system.json', ['10.228.197.237', 'cat /var/lib/axion/state/system.json'])
  assert.equal(n.command, 'ssh')
  assert.deepEqual(n.args, ['axion-installer@10.228.197.237', 'cat', '/var/lib/axion/state/system.json'])
})

test('작업 폴더로 가는 앞머리 cd 는 뗀다 — 이미 거기서 돈다', () => {
  const root = '/Users/me/axion-install-wizard'
  assert.equal(stripCdToRoot(`cd ${root} && bash components/osenv/doctor-remote.sh 10.0.0.1`, root), 'bash components/osenv/doctor-remote.sh 10.0.0.1')
  assert.equal(stripCdToRoot(`cd "${root}/" && npm test`, root), 'npm test')
  assert.equal(stripCdToRoot('cd . && npm test', root), 'npm test')
  assert.equal(normalizeCommand(stripCdToRoot(`cd ${root} && npm test`, root), []).shellSyntax, false)
})

test('다른 폴더로 가는 cd 는 그대로 둔다 — 셸 연산자로 걸린다', () => {
  const root = '/Users/me/axion-install-wizard'
  for (const line of ['cd /tmp && rm -rf x', `cd ${root}/sub && npm test`, 'cd .. && ls', `cd ${root}; npm test`]) {
    assert.equal(stripCdToRoot(line, root), line)
  }
  assert.equal(normalizeCommand(stripCdToRoot('cd /tmp && rm -rf x', root), []).shellSyntax, true)
})
