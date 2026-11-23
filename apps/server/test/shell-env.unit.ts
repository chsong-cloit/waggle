/**
 * 명령을 띄울 때 쓸 PATH — 앱을 Finder 로 열면 node · pnpm · brew 도구가 PATH 에 없다.
 *
 * 2026-11-20: 코딩 세션이 낸 `pnpm typecheck` · `npx tsc` · `which node` 가 전부 「command not found」 였다.
 * 앱의 PATH 는 `/usr/bin:/bin:/usr/sbin:/sbin` 였고, node 는 `~/.local/bin`, pnpm 은 `/opt/homebrew/bin` 에 있었다.
 */
import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { fallbackDirs, isSecretName, mergePath, parseEnv, parsePath, shellEnv, shellPath } from '../../desktop/src/main/shell-env.ts'

test('셸의 답에서 표식 사이만 읽는다 — 대화형 셸은 앞뒤로 다른 글을 찍는다', () => {
  const out = '환영합니다\n__WAGGLE_PATH_BEGIN__\nPATH=/opt/homebrew/bin:/usr/bin:/bin\nHOME=/Users/me\n__WAGGLE_PATH_END__\n[끝]\n'
  assert.equal(parsePath(out), '/opt/homebrew/bin:/usr/bin:/bin')
  // 설정이 표식 비슷한 것을 먼저 찍어도 마지막 것을 읽는다
  assert.equal(parsePath('__WAGGLE_PATH_BEGIN__\nPATH=x\n__WAGGLE_PATH_END__ __WAGGLE_PATH_BEGIN__\nPATH=/a:/b\n__WAGGLE_PATH_END__'), '/a:/b')
})

test('표식이 없거나 경로가 아니면 못 읽은 것이다', () => {
  assert.equal(parsePath(''), null)
  assert.equal(parsePath('zsh: command not found'), null)
  assert.equal(parsePath('__WAGGLE_PATH_BEGIN____WAGGLE_PATH_END__'), null)
  assert.equal(parsePath('__WAGGLE_PATH_BEGIN__\nPATH=/usr/bin'), null)
  assert.equal(parsePath('__WAGGLE_PATH_BEGIN__\nJAVA_HOME=/jdk\n__WAGGLE_PATH_END__'), null, 'PATH 가 없으면 못 읽은 것이다')
})

test('셸의 PATH 가 앞서고, 겹치는 자리는 한 번만 남는다', () => {
  assert.equal(
    mergePath('/Users/me/.local/bin:/opt/homebrew/bin:/usr/bin:/bin', '/usr/bin:/bin:/usr/sbin:/sbin'),
    '/Users/me/.local/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin',
  )
  assert.equal(mergePath('', '/usr/bin::/bin'), '/usr/bin:/bin')
})

test('셸에 묻지 못했을 때는 도구가 흔히 깔리는 자리를 붙인다', () => {
  const path = mergePath('/usr/bin:/bin', fallbackDirs('/Users/me'))
  assert.ok(path.startsWith('/usr/bin:/bin:'))
  for (const dir of ['/Users/me/.local/bin', '/opt/homebrew/bin', '/usr/local/bin']) assert.ok(path.split(':').includes(dir), dir)
})

test('실제 셸에 물어도 앱이 물려받은 PATH 는 빠지지 않는다', async () => {
  const before = (process.env.PATH ?? '').split(':').filter(Boolean)
  const path = (await shellPath()).split(':')
  for (const dir of before) assert.ok(path.includes(dir), dir)
  // 두 번째부터는 기억한 값이다
  assert.equal((await shellPath()), path.join(':'))
})

test('셸의 환경값은 그대로 가져오되 비밀처럼 생긴 이름은 뺀다 — 토큰이 새지 않게', () => {
  const out = [
    '__WAGGLE_PATH_BEGIN__',
    'PATH=/opt/gradle/bin:/usr/bin:/bin',
    'JAVA_HOME=/Library/Java/JavaVirtualMachines/corretto-21.jdk/Contents/Home',
    'DOCKER_HOST=unix:///Users/me/.docker/run/docker.sock',
    'MY_TEAM_REGISTRY=registry.example.internal',
    'GITHUB_TOKEN=ghp_xxx',
    'AWS_SECRET_ACCESS_KEY=abc=def',
    'OPENAI_API_KEY=sk-xxx',
    'NPM_AUTH=xyz',
    'SSH_AUTH_SOCK=/private/tmp/agent.sock',
    'PWD=/Users/me',
    'SHLVL=2',
    'GOPATH=',
    'LANG=ko_KR.UTF-8',
    '__WAGGLE_PATH_END__',
  ].join('\n')
  const got = parseEnv(out)!
  assert.equal(got.path, '/opt/gradle/bin:/usr/bin:/bin')
  assert.deepEqual(got.vars, {
    JAVA_HOME: '/Library/Java/JavaVirtualMachines/corretto-21.jdk/Contents/Home',
    DOCKER_HOST: 'unix:///Users/me/.docker/run/docker.sock',
    MY_TEAM_REGISTRY: 'registry.example.internal',
    SSH_AUTH_SOCK: '/private/tmp/agent.sock',
    LANG: 'ko_KR.UTF-8',
  })
})

test('값에 줄바꿈이 있어도 NUL 로 가른 답이면 깨지지 않는다', () => {
  const out = '__WAGGLE_PATH_BEGIN__\n' + ['PATH=/usr/bin:/bin', 'NOTE=첫 줄\nFAKE=둘째 줄', 'JAVA_HOME=/jdk'].join('\0') + '\0__WAGGLE_PATH_END__\n'
  const got = parseEnv(out)!
  assert.equal(got.vars.NOTE, '첫 줄\nFAKE=둘째 줄')
  assert.equal(got.vars.FAKE, undefined, '값 안의 줄이 다른 이름으로 읽히지 않는다')
  assert.equal(got.vars.JAVA_HOME, '/jdk')
})

test('비밀처럼 생긴 이름을 가린다 — 흔한 도구 값은 가리지 않는다', () => {
  for (const name of ['GITHUB_TOKEN', 'NPM_TOKEN', 'AWS_SECRET_ACCESS_KEY', 'OPENAI_API_KEY', 'DB_PASSWORD', 'SIGNING_KEY', 'GH_PAT', 'NETRC_CREDENTIALS', 'BASIC_AUTH', 'MYSQL_PWD']) {
    assert.equal(isSecretName(name), true, name)
  }
  for (const name of ['JAVA_HOME', 'GRADLE_USER_HOME', 'ANDROID_HOME', 'GOPATH', 'NVM_DIR', 'DOCKER_HOST', 'LANG', 'SSH_AUTH_SOCK', 'KEYBOARD_LAYOUT', 'EDITOR', 'HOMEBREW_PREFIX']) {
    assert.equal(isSecretName(name), false, name)
  }
})

test('자식에 주는 환경은 앱의 환경에 PATH 와 도구 값만 바꾼 것이다', async () => {
  const env = await shellEnv()
  assert.equal(env.PATH, await shellPath())
  assert.equal(env.HOME, process.env.HOME)
})
