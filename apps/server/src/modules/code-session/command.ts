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
 * 모델이 준 것을 실행할 수 있는 모양으로.
 *
 * **인자가 이미 있으면 건드리지 않는다.** 그건 모델이 제대로 갈라서 준 것이고,
 * 거기서 `command` 에 공백이 있다면 그건 진짜 그런 이름의 파일일 수 있다.
 */
export function normalizeCommand(command: string, args: string[]): NormalizedCommand {
  const raw = String(command ?? '').trim()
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
