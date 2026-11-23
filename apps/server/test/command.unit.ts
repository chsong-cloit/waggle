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

test('따옴표 밖에 연산자가 있는 한 줄은 셸로 돌릴 줄을 준다 — 모델이 쓴 그대로', () => {
  assert.equal(normalizeCommand('ls axion-tools && echo done', []).shellLine, 'ls axion-tools && echo done')
  assert.equal(normalizeCommand('grep -n "a b" f.txt | head -5', []).shellLine, 'grep -n "a b" f.txt | head -5')
  assert.equal(normalizeCommand('echo hi > out.txt', []).shellLine, 'echo hi > out.txt')
  // 연산자가 없으면 지금처럼 낱말로 뜬다
  assert.equal(normalizeCommand('npm run test', []).shellLine, null)
  assert.equal(normalizeCommand('npm', ['run', 'test']).shellLine, null)
})

test('따옴표 안의 연산자는 인자다 — 셸로 감싸지 않는다', () => {
  const n = normalizeCommand('node -e "console.log(1 || 2)"', [])
  assert.equal(n.shellLine, null)
  assert.deepEqual([n.command, ...n.args], ['node', '-e', 'console.log(1 || 2)'])
  assert.equal(normalizeCommand("echo 'a && b'", []).shellLine, null)
})

test('ssh 줄은 장비 쪽 셸이 푼다 — 이 컴퓨터의 셸로 감싸면 뒤쪽이 여기서 돈다', () => {
  for (const line of ['ssh u@10.0.0.1 sudo systemctl stop x && sudo systemctl start x', 'ssh u@10.0.0.1 cat /var/log/a.log | head -5', '/usr/bin/ssh host a; b']) {
    const n = normalizeCommand(line, [])
    assert.equal(n.shellLine, null, line)
    assert.equal(n.shellSyntax, true, line)
  }
  assert.equal(normalizeCommand('ssh u@host "cd /etc && ls"', []).shellLine, null)
})

test('갈라서 준 인자 안의 연산자는 인자다 · 줄 뒤에 따로 온 인자는 따옴표로 싸서 잇는다', () => {
  assert.equal(normalizeCommand('ssh', ['host', 'a && b']).shellLine, null)
  assert.equal(normalizeCommand('bash', ['-c', 'a && b']).shellLine, null)
  // 줄에 이미 있는 인자를 되풀이한 것이면 줄만 쓴다
  assert.equal(normalizeCommand('ls a && echo b', ['a']).shellLine, 'ls a && echo b')
  // 줄에 없는 인자는 뒤에 잇는다 — 공백 · 따옴표가 있어도 인자 하나로
  assert.equal(normalizeCommand('ls a | grep', ["it's x"]).shellLine, `ls a | grep 'it'\\''s x'`)
})

test('앞에 공백이 없는 연산자도 연산자다 — `a; b` · `x 2>&1`', () => {
  assert.equal(normalizeCommand('ls a; echo b', []).shellLine, 'ls a; echo b')
  assert.equal(normalizeCommand('ls a; echo b', []).shellSyntax, true)
  assert.equal(normalizeCommand('make build 2>&1', []).shellLine, 'make build 2>&1')
  // 주소의 `&` 하나는 연산자로 보지 않는다
  assert.equal(normalizeCommand('curl http://localhost:3000/x?a=1&b=2', []).shellLine, null)
})

test('**채우지 않은 자리가 든 명령을 알아본다** — 문서의 예시를 그대로 낸 것', async () => {
  const { unfilledSlot } = await import('../src/modules/code-session/command.ts')
  assert.equal(unfilledSlot('ssh axion-installer@<서버 주소> ls'), '<서버 주소>')
  assert.equal(unfilledSlot('bash fe-deploy.sh 10.0.0.1 build <저장소 폴더>'), '<저장소 폴더>')
  assert.equal(unfilledSlot('git archive <커밋> | tar -x -C /tmp/a'), '<커밋>')
  // 입력 넘기기 · 비교 · 영어 자리는 건드리지 않는다
  assert.equal(unfilledSlot('sort < in.txt > out.txt'), null)
  assert.equal(unfilledSlot('cat <입력.txt >출력.txt'), null)
  assert.equal(unfilledSlot('grep -c "<div>" a.html'), null)
  assert.equal(unfilledSlot('test 1 -lt 2 && echo a > b'), null)
})

test('**격리 트리에서는 원래 폴더의 절대 경로를 트리 안으로 옮긴다**', async () => {
  const { rerootToTree } = await import('../src/modules/code-session/command.ts')
  const root = '/work/FE'
  const tree = '.waggle/wt/agent-x'
  assert.equal(rerootToTree('bash /tools/fe-check.sh /work/FE', root, tree), 'bash /tools/fe-check.sh /work/FE/.waggle/wt/agent-x')
  assert.equal(rerootToTree('cat /work/FE/src/a.ts && ls "/work/FE"', root, tree), 'cat /work/FE/.waggle/wt/agent-x/src/a.ts && ls "/work/FE/.waggle/wt/agent-x"')
  // 이미 트리 안이면 그대로 · 이름이 이어지는 다른 폴더는 건드리지 않는다
  assert.equal(rerootToTree('ls /work/FE/.waggle/wt/agent-x/src', root, tree), 'ls /work/FE/.waggle/wt/agent-x/src')
  assert.equal(rerootToTree('ls /work/FE-old/src', root, tree), 'ls /work/FE-old/src')
  assert.equal(rerootToTree('pnpm test', root, tree), 'pnpm test')
})
