/**
 * 명령을 띄울 때 쓸 PATH — **사람이 터미널에서 쓰는 PATH.**
 *
 * macOS 에서 앱을 Finder 나 Dock 으로 열면 PATH 가 `/usr/bin:/bin:/usr/sbin:/sbin` 뿐이다. 셸 설정(`.zshrc` ·
 * `.zprofile`)이 넣는 자리 — Homebrew(`/opt/homebrew/bin`), `~/.local/bin`, nvm · volta — 가 하나도 없다.
 * 그래서 코딩 세션이 낸 `pnpm typecheck` · `npx tsc` · `which node` 가 전부 「command not found」 로 끝났다
 * (2026-11-20). 터미널에서 앱을 띄우면 그 터미널의 PATH 를 물려받아 멀쩡해서, 개발하는 동안에는 드러나지 않았다.
 *
 * 다른 도구(VS Code · Cursor)가 하는 것과 같다: 사람의 로그인 셸을 한 번 띄워 PATH 를 물어본다.
 *
 * **사람의 셸 환경을 거의 그대로 쓴다**(2026-11-20 사용자 결정 — 「내 셸을 그대로 쓰게」). PATH 만으로는 모자란다:
 * Gradle · Maven 은 `JAVA_HOME` 을 보고, 배포 스크립트는 `DOCKER_HOST` 나 팀이 정한 값들을 본다. 터미널에서 되는 명령이
 * 여기서 안 되면 사람은 까닭을 알 수 없다. 그래서 셸이 가진 환경값을 통째로 가져온다.
 *
 * **비밀처럼 생긴 이름만 뺀다**(`isSecretName` — TOKEN · SECRET · PASSWORD · KEY · CREDENTIAL · AUTH). 셸 설정에는 토큰을
 * `export` 해 둔 줄이 있고, 그것까지 물려주면 모델이 낸 `env` 한 줄에 그 값이 대화 기록으로 들어간다.
 * 그런 값이 꼭 필요한 명령(비공개 저장소에 올리기 등)은 사람이 터미널에서 돌린다.
 *
 * 별칭 · 셸 함수는 오지 않는다 — 그건 대화형 셸 안에서만 살고, 명령마다 대화형 셸을 띄우면 설정이 찍는 글이 출력에 섞인다.
 *
 * 이 파일은 상대 경로 런타임 import 를 하지 않는다 — 단위 시험(`apps/server/test/shell-env.unit.ts`)이 바로 읽는다.
 */
import { spawn } from 'node:child_process'
import { homedir } from 'node:os'

const BEGIN = '__WAGGLE_PATH_BEGIN__'
const END = '__WAGGLE_PATH_END__'
/** 셸이 이 시간 안에 답하지 않으면 기다리지 않는다 — 설정이 무거운 셸도 보통 1~2초다. */
const ASK_TIMEOUT_MS = 8_000

/**
 * 비밀처럼 생긴 이름인가 — 그런 값은 가져오지 않는다.
 * `SSH_AUTH_SOCK` 은 값이 아니라 소켓의 자리다(키 인증에 쓰인다) — 비밀이 아니다.
 */
export function isSecretName(name: string): boolean {
  if (name === 'SSH_AUTH_SOCK') return false
  return /TOKEN|SECRET|PASSWORD|PASSWD|PASSPHRASE|CREDENTIAL|PRIVATE|AUTH|(^|_)(KEY|KEYS|PAT|PWD)$|API_?KEY|ACCESS_?KEY/i.test(name)
}

/** 셸이 스스로 정하는 값 — 가져와도 뜻이 없거나(그 셸의 것이다) 자식을 헷갈리게 한다. */
const SHELL_OWN = new Set(['PATH', 'PWD', 'OLDPWD', 'SHLVL', '_', 'TERM', 'TERM_PROGRAM', 'TERM_SESSION_ID', 'COLUMNS', 'LINES'])

/**
 * 셸의 답(`env -0` 의 출력)에서 PATH 와 가져올 환경값을 꺼낸다. 못 읽었으면 `null`.
 * 대화형 셸은 앞뒤로 다른 글(환영 문구 · 경고)을 찍는다 — 표식 사이만 읽는다.
 * 값에 줄바꿈이 들 수 있어 NUL 로 가른 것을 읽고, NUL 이 없으면(옛 `env`) 줄로 가른다.
 */
export function parseEnv(stdout: string): { path: string; vars: Record<string, string> } | null {
  const from = stdout.lastIndexOf(BEGIN)
  if (from < 0) return null
  const to = stdout.indexOf(END, from)
  if (to < 0) return null
  const body = stdout.slice(from + BEGIN.length, to)
  let path = ''
  const vars: Record<string, string> = {}
  for (const entry of body.split(body.includes('\0') ? '\0' : '\n')) {
    const item = entry.replace(/^\n+/, '')
    const at = item.indexOf('=')
    if (at <= 0) continue
    const key = item.slice(0, at)
    const value = item.slice(at + 1)
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue
    if (key === 'PATH') path = value.trim()
    else if (!SHELL_OWN.has(key) && !isSecretName(key) && value !== '') vars[key] = value
  }
  return path.includes('/') ? { path, vars } : null
}

/** 셸의 답에서 PATH 만. */
export function parsePath(stdout: string): string | null {
  return parseEnv(stdout)?.path ?? null
}

/**
 * 두 PATH 를 잇는다 — 앞의 것이 먼저, 겹치는 자리는 한 번만.
 * 셸에 묻지 못했을 때를 위한 흔한 자리(`fallbackDirs`)도 이것으로 붙인다.
 */
export function mergePath(first: string, second: string): string {
  const seen = new Set<string>()
  const out: string[] = []
  for (const dir of [...first.split(':'), ...second.split(':')]) {
    if (!dir || seen.has(dir)) continue
    seen.add(dir)
    out.push(dir)
  }
  return out.join(':')
}

/** 셸에 묻지 못했을 때 더할 자리 — 도구가 흔히 깔리는 곳. */
export function fallbackDirs(home: string): string {
  return [`${home}/.local/bin`, '/opt/homebrew/bin', '/opt/homebrew/sbin', '/usr/local/bin'].join(':')
}

function askShell(shell: string): Promise<{ path: string; vars: Record<string, string> } | null> {
  return new Promise((done) => {
    let out = ''
    let settled = false
    const finish = (value: { path: string; vars: Record<string, string> } | null) => { if (!settled) { settled = true; done(value) } }
    try {
      // -i: `.zshrc` 를 읽는다(nvm 같은 것은 거기 있다) · -l: `.zprofile` 을 읽는다(Homebrew 는 거기 있다)
      // `command env` — 사람이 `env` 를 별칭이나 함수로 덮어 두었어도 진짜 것을 부른다
      const child = spawn(shell, ['-ilc', `printf '%s\\n' '${BEGIN}'; command env -0 2>/dev/null || command env; printf '%s\\n' '${END}'`], {
        stdio: ['ignore', 'pipe', 'ignore'],
        timeout: ASK_TIMEOUT_MS,
        // 셸 설정이 「터미널 프로그램」 을 보고 다른 길로 가지 않게 — 무엇이든 조용히 지나가게 한다
        env: { ...process.env, TERM: process.env.TERM ?? 'dumb' },
      })
      child.stdout?.on('data', (c) => { if (out.length < 512 * 1024) out += c })
      child.on('error', () => finish(null))
      child.on('close', () => finish(parseEnv(out)))
    } catch {
      finish(null)
    }
  })
}

let asked: Promise<{ path: string; vars: Record<string, string> }> | null = null

/**
 * 셸에 한 번 묻고 기억한다 → 명령을 띄울 때 쓸 PATH 와, 함께 줄 도구 값.
 *
 * 셸의 PATH 가 앞선다(사람이 정한 차례 — 같은 이름의 도구가 둘이면 터미널에서와 같은 것이 돈다).
 * 앱이 물려받은 PATH 를 뒤에 붙인다. 셸에 묻지 못했으면 흔한 자리를 붙이고, 나머지 환경값은 앱이 가진 것 그대로다.
 */
function ask(): Promise<{ path: string; vars: Record<string, string> }> {
  if (asked) return asked
  const inherited = process.env.PATH ?? ''
  if (process.platform === 'win32') {
    asked = Promise.resolve({ path: inherited, vars: {} })
    return asked
  }
  asked = askShell(process.env.SHELL || '/bin/zsh').then((got) =>
    got
      ? { path: mergePath(got.path, inherited), vars: got.vars }
      : { path: mergePath(inherited, fallbackDirs(homedir())), vars: {} },
  )
  return asked
}

/** 명령을 띄울 때 쓸 PATH. */
export async function shellPath(): Promise<string> {
  return (await ask()).path
}

/** 자식 프로세스에 줄 환경 — 앱의 환경 위에 셸의 환경값(비밀처럼 생긴 이름은 뺀다)과 PATH 를 덮은 것. */
export async function shellEnv(): Promise<NodeJS.ProcessEnv> {
  const got = await ask()
  return { ...process.env, ...got.vars, PATH: got.path }
}
