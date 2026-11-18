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
      return { command: parts[0], args: merged, split: true, shellSyntax: SHELL_OPERATORS.test([raw, ...(repeated ? [] : args)].join(' ')) }
    }
  }
  if (args.length > 0 || !/\s/.test(raw)) {
    return { command: raw, args, split: false, shellSyntax: SHELL_OPERATORS.test([raw, ...args].join(' ')) }
  }
  const parts = tokenize(raw)
  if (parts.length === 0) return { command: raw, args: [], split: false, shellSyntax: false }
  return {
    command: parts[0],
    args: parts.slice(1),
    split: true,
    shellSyntax: SHELL_OPERATORS.test(raw),
  }
}
