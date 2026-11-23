/**
 * 명령을 «실행할 수 있는 모양»으로 고르게 만든다.
 *
 * 모델은 명령을 두 가지로 준다 — `{command:'npm', args:['run','test']}` 처럼
 * 갈라서 주기도 하고, `{command:'npm run test', args:[]}` 처럼 한 줄로 주기도 한다.
 * 후자를 그대로 `spawn` 에 넘기면 **«npm run test» 라는 이름의 실행파일**을 찾다가
 * ENOENT 로 죽는다.
 *
 * 실제로 그렇게 죽었고, 더 나쁜 건 그 다음이었다 — 빈 출력과 함께 실패가 돌아갔는데
 * 모델은 「돌려 봤더니 5가 나왔다」고 답했다. **틀린 실행보다 지어낸 결과가 나쁘다.**
 * 그래서 여기서 미리 고른 모양으로 만든다.
 *
 * ## 셸을 쓰지 않는다
 *
 * `shell: true` 로 넘기면 이런 문제가 다 사라지지만, 그 순간 `;` 와 `&&` 와 백틱이
 * 전부 살아난다 — 승인받은 명령 하나가 여러 개가 될 수 있다는 뜻이다. 여기서는
 * 따옴표만 풀어 **낱말로 가른다.** 셸 기능이 필요하면 사람이 그렇게 적어야 한다.
 *
 * ## 연산자가 든 한 줄은 셸로 돈다 (2026-11-20 개정)
 *
 * 모델은 터미널에 치듯 `ls a && echo b` · `grep x f | head` 로 낸다. 셸 없이 띄우면 `&&` 가 `ls` 의
 * 인자로 넘어가 «&& 라는 파일이 없다» 로 실패하고, 로컬 모델은 그 오류를 보고도 같은 줄을 되풀이했다.
 * 그래서 **따옴표 밖에 연산자가 있는 한 줄**은 `shellLine` 으로 돌려준다 — 부르는 쪽이 `bash -c` 로 띄운다.
 * 위의 걱정(하나로 승인받아 여럿)은 다른 자리에서 지킨다: 카드에 그 줄이 통째로 보이고(사람이 여럿인 줄을 보고 누른다),
 * allow 규칙은 연산자가 든 줄을 그냥 통과시키지 않고, deny · ask 규칙은 조각마다 잰다(`permissions.ts` 의 `commandSegments`).
 *
 * `ssh` 로 시작하는 줄은 예외다 — `ssh 호스트 a && b` 는 지금처럼 인자째 넘겨 **장비 쪽 셸**이 푼다.
 * 이 컴퓨터의 셸로 돌리면 `b` 가 장비가 아니라 이 컴퓨터에서 돈다(`ssh 장비 sudo systemctl stop x && sudo systemctl start x`
 * 가 장비를 멈춘 채로 둔다). 모델이 따옴표를 빼먹는 것이 보통이라, 뜻이 맞는 쪽을 고른다.
 */

/** 셸 연산자 — 하나로 승인받아 여럿을 돌리는 길이라, 갈랐어도 여기 남으면 밝힌다. */
const SHELL_OPERATORS = /(^|\s)(&&|\|\||;|\||>|<|`|\$\()/

export interface NormalizedCommand {
  command: string
  args: string[]
  /** 한 줄짜리를 우리가 갈랐는가 — 화면과 기록이 그 사실을 말할 수 있게. */
  split: boolean
  /** 셸 연산자가 들어 있는가 — 있으면 낱말로 가르는 것만으로 뜻이 보존되지 않는다. */
  shellSyntax: boolean
  /**
   * 셸에 넘길 줄 — **한 줄로 온 것의 따옴표 밖에 연산자가 있고, 원격 실행(`ssh`)이 아닐 때만.**
   * 있으면 부르는 쪽은 `command` · `args` 대신 `bash -c <이 줄>` 로 띄운다. 없으면(null) 지금처럼 낱말로 띄운다.
   */
  shellLine: string | null
}

/**
 * 따옴표 밖의 연산자 — 앞에 공백이 없어도 연산자다(`a; b` · `x 2>&1`).
 * 위 `SHELL_OPERATORS` 는 따옴표를 모르는 채로 줄 전체를 봐서 공백을 요구한다(인자 안의 `a|b` 를 연산자로 읽지 않으려고).
 */
const BARE_OPERATORS = /&&|\|\||;|\||>|<|`|\$\(/

/** 한 줄의 따옴표 밖에 셸 연산자가 있는가. */
function hasBareOperator(line: string): boolean {
  return BARE_OPERATORS.test(outsideQuotes(line))
}

/** 장비 쪽 셸이 줄을 푸는 프로그램 — 이 컴퓨터의 셸로 감싸지 않는다(머리말). */
const REMOTE_RUNNERS = new Set(['ssh'])

/** 따옴표 안을 지운 줄 — 연산자가 «따옴표 밖» 에 있는지 볼 때만 쓴다. */
function outsideQuotes(line: string): string {
  let out = ''
  let quote: '"' | "'" | null = null
  for (let i = 0; i < line.length; i++) {
    const c = line[i]
    if (quote) {
      if (c === '\\' && quote === '"' && i + 1 < line.length) { i++; continue }
      if (c === quote) quote = null
      continue
    }
    if (c === '"' || c === "'") { quote = c; out += 'q'; continue }
    if (c === '\\' && i + 1 < line.length) { i++; out += 'q'; continue }
    out += c
  }
  return out
}

/** 셸 인자 하나로 — 특수 문자가 있으면 작은따옴표로 싼다. */
function shellQuote(arg: string): string {
  return /^[\w@%+=:,./-]+$/.test(arg) ? arg : `'${arg.replace(/'/g, `'\\''`)}'`
}

/** 이 한 줄을 셸로 돌려야 하는가 — 그렇다면 넘길 줄을, 아니면 null. `extra` 는 줄 뒤에 따로 온 인자. */
function shellLineOf(raw: string, extra: string[]): string | null {
  if (!hasBareOperator(raw)) return null
  const first = (tokenize(raw)[0] ?? '').split('/').pop() ?? ''
  if (REMOTE_RUNNERS.has(first)) return null
  return extra.length > 0 ? `${raw} ${extra.map(shellQuote).join(' ')}` : raw
}

/**
 * 따옴표를 존중하며 낱말로 가른다.
 *
 * `node -e "console.log(1)"` → `['node', '-e', 'console.log(1)']`
 * 따옴표 안의 공백은 가르지 않고, 따옴표 자체는 벗긴다 — `spawn` 에 넘길 때는
 * 셸이 없으므로 따옴표가 글자 그대로 인자에 들어가면 안 된다.
 */
export function tokenize(line: string): string[] {
  const out: string[] = []
  let cur = ''
  let quote: '"' | "'" | null = null
  let has = false

  for (let i = 0; i < line.length; i++) {
    const c = line[i]
    if (quote) {
      if (c === '\\' && quote === '"' && i + 1 < line.length) { cur += line[++i]; continue }
      if (c === quote) { quote = null; continue }
      cur += c
      continue
    }
    if (c === '"' || c === "'") { quote = c; has = true; continue }
    if (c === '\\' && i + 1 < line.length) { cur += line[++i]; has = true; continue }
    if (/\s/.test(c)) {
      if (cur || has) { out.push(cur); cur = ''; has = false }
      continue
    }
    cur += c
    has = true
  }
  if (cur || has) out.push(cur)
  return out
}

/**
 * 앞머리의 `cd <작업 폴더> &&` 를 뗀다.
 *
 * 명령은 이미 작업 폴더에서 돈다. 그런데 로컬 모델은 `cd /작업/폴더 && bash a.sh` 로 낸다 — 셸이 없어
 * `&&` 가 걸리고 사람은 «실행» 을 눌러도 실패만 본다. 가는 곳이 **작업 폴더 자신**일 때만 뗀다
 * (다른 폴더로 가려는 것은 뜻이 다르니 그대로 두어 셸 연산자로 걸리게 한다).
 */
export function stripCdToRoot(command: string, root: string): string {
  const m = /^\s*cd\s+("([^"]+)"|'([^']+)'|(\S+))\s*&&\s*(\S[\s\S]*)$/.exec(String(command ?? ''))
  if (!m) return command
  const where = (m[2] ?? m[3] ?? m[4] ?? '').replace(/\/+$/, '')
  const here = String(root ?? '').replace(/\/+$/, '')
  return where === '.' || (here !== '' && where === here) ? m[5] : command
}

/**
 * 모델이 준 것을 실행할 수 있는 모양으로.
 *
 * **인자가 이미 있으면 건드리지 않는다.** 그건 모델이 제대로 갈라서 준 것이고,
 * 거기서 `command` 에 공백이 있다면 그건 진짜 그런 이름의 파일일 수 있다.
 */
export function normalizeCommand(command: string, args: string[]): NormalizedCommand {
  const raw = String(command ?? '').trim()
  /*
    **한 줄로 쓰고 인자도 준 것.** 로컬 모델이 `{command:'bash a.sh 10.0.0.1', args:['10.0.0.1']}` 처럼 줬다 —
    그대로 두면 카드에는 줄 전체가 보이는데 실제로는 `bash 10.0.0.1` 이 돈다(카드의 첫 낱말 + 인자 칸).
    프로그램 이름에 경로가 없으면(`bash` · `npm` · `ssh`) 공백은 이름의 일부일 수 없으니 가른다.
    인자 칸이 줄에 이미 있는 것을 되풀이한 것이면(꼬리 그대로이든, `ssh user@host cat x` 에 `['host', 'cat x']` 처럼
    다르게 가른 것이든 — 인자마다 줄 안에 그대로 들어 있다) 줄만 쓰고, 아니면 뒤에 잇는다.
    경로로 준 것(`/Applications/My App/bin`)은 진짜 그런 이름일 수 있어 건드리지 않는다.
  */
  if (args.length > 0 && /\s/.test(raw) && !/[\\/]/.test(raw.split(/\s/)[0])) {
    const parts = tokenize(raw)
    if (parts.length > 1) {
      const tail = parts.slice(1)
      const repeated = args.every((a) => a !== '' && raw.includes(a))
      const merged = repeated ? tail : [...tail, ...args]
      return {
        command: parts[0], args: merged, split: true,
        shellSyntax: SHELL_OPERATORS.test([raw, ...(repeated ? [] : args)].join(' ')) || hasBareOperator(raw),
        shellLine: shellLineOf(raw, repeated ? [] : args),
      }
    }
  }
  if (args.length > 0 || !/\s/.test(raw)) {
    // 갈라서 준 것(`{command:'ssh', args:['host','a && b']}`)은 이미 인자다 — 연산자가 인자 안에 있어도 셸로 감싸지 않는다
    return { command: raw, args, split: false, shellSyntax: SHELL_OPERATORS.test([raw, ...args].join(' ')), shellLine: null }
  }
  const parts = tokenize(raw)
  if (parts.length === 0) return { command: raw, args: [], split: false, shellSyntax: false, shellLine: null }
  return {
    command: parts[0],
    args: parts.slice(1),
    split: true,
    shellSyntax: SHELL_OPERATORS.test(raw) || hasBareOperator(raw),
    shellLine: shellLineOf(raw, []),
  }
}

/**
 * **채우지 않은 자리**가 든 명령인가 — 문서의 예시(`ssh axion-installer@<서버 주소> …`)를 그대로 낸 것. 있으면 그 자리를 돌려준다.
 *
 * 작은 모델은 값을 모를 때 예시의 자리 표시를 그대로 내거나 값을 지어냈다. 지어낸 것은 여기서 못 잡지만,
 * 그대로 낸 것은 돌리기 전에 돌려보낼 수 있다 — 돌리면 `<서버` 라는 파일을 읽으려는 엉뚱한 오류가 나고, 모델은 그것을 또 오독한다.
 * 한글로 시작하는 짧은 낱말만 본다(`<서버 주소>` · `<커밋>`). 영어(`<file>`)는 입력 넘기기(`< file >`)와 가를 수 없어 보지 않는다.
 */
export function unfilledSlot(line: string): string | null {
  const m = /<[가-힣](?:[가-힣A-Za-z0-9 ]{0,18}[가-힣A-Za-z0-9])?>/.exec(line)
  return m ? m[0] : null
}

/**
 * 명령에 적힌 **원래 폴더의 절대 경로**를 격리 트리 안의 같은 자리로 옮긴다. 이미 트리 안을 가리키면 그대로 둔다.
 *
 * 격리 트리에서 모델은 작업 폴더의 절대 경로를 그대로 적는다(`fe-check.sh /…/FE`). 그 경로는 고치지 않은 원본이라
 * 검사가 엉뚱한 것을 보고 통과했다. 경로의 끝에서만 바꾼다 — `/…/FE` 가 `/…/FE-old` 에 걸리지 않게.
 */
export function rerootToTree(text: string, root: string, treeRel: string): string {
  const base = root.replace(/\/+$/, '')
  const rel = treeRel.replace(/^\/+|\/+$/g, '')
  if (!base || !rel) return text
  let out = ''
  let i = 0
  for (;;) {
    const at = text.indexOf(base, i)
    if (at < 0) { out += text.slice(i); break }
    const end = at + base.length
    const next = text[end] ?? ''
    const boundary = next === '' || next === '/' || /[\s"'`;|&)]/.test(next)
    const inside = text.startsWith(`/${rel}`, end)
    out += text.slice(i, at) + (boundary && !inside ? `${base}/${rel}` : base)
    i = end
  }
  return out
}
