/**
 * 권한 규칙 — **팀이 자기 규칙을 적어 둘 수 있게.**
 *
 * 전에는 위험 목록이 코드에 박혀 있었다(`rm -rf`, `.env` …). 그건 어디서나 위험한
 * 것들이라 박아 두는 게 맞다. 그런데 팀마다 다른 것들이 있다 — 「마이그레이션
 * 폴더는 늘 사람이 본다」, 「`npm run test` 는 매번 묻지 마라」. 그걸 적을 자리가
 * 없으면 사람은 **자동 승인을 통째로 켜거나 통째로 끄는 수밖에** 없다.
 * 둘 다 나쁜 선택이다.
 *
 * ## 규칙 모양
 *
 * `도구(무늬)` — 예: `Bash(npm run test *)` · `Edit(src/migrations/**)` · `Read(.env)`
 *
 * 세 갈래로 나눈다.
 *   · `deny`  — 아예 못 한다. 제안조차 세우지 않는다.
 *   · `ask`   — 자동 승인이 켜져 있어도 사람이 누른다.
 *   · `allow` — 물어보지 않고 지나간다.
 *
 * ## 왜 deny 가 언제나 이기는가
 *
 * 규칙이 겹칠 때 무엇이 이기는지 헷갈리면 규칙 자체를 못 믿는다. **막는 쪽이
 * 언제나 이긴다** — 한 줄만 읽어도 무엇이 안 되는지 알 수 있어야 한다.
 * 그리고 코드에 박힌 것(`rm -rf`·`.env`)은 파일로 **풀 수 없다.** 풀 수 있으면
 * 그건 안전장치가 아니라 기본값이다.
 */

export type Decision = 'deny' | 'ask' | 'allow' | 'default'

export interface RuleSet {
  deny: string[]
  ask: string[]
  allow: string[]
}

export interface Verdict {
  decision: Decision
  /** 사람에게 보여 줄 사유. 어느 규칙에 걸렸는지까지 말한다. */
  reason: string | null
  /** 걸린 규칙 원문 — 화면이 「이 줄 때문입니다」라고 짚을 수 있게. */
  rule: string | null
  /** 코드에 박힌 규칙인가 — 파일로 풀 수 없다는 뜻이다. */
  builtin: boolean
}

/* ═══ 코드에 박힌 것 ════════════════════════════════════════
 * 어디서나 위험하거나, 되돌릴 근거 자체를 지우는 일이다. 파일로 풀 수 없다.
 */

/**
 * 이 경로로의 쓰기는 항상 사람이 확인한다.
 *
 * **정규화한 경로에 건다**(`normalizePath`). 원문에 걸면 `src/../.git/config` 가 `^\.git`
 * 을 비켜 간다 — 브로커는 그 경로를 풀어서 `.git/config` 에 쓴다.
 * 대소문자를 가리지 않는다: macOS 의 파일 시스템은 `.GIT` 과 `.git` 을 같은 폴더로 연다.
 * `.git` 은 어느 층에 있어도 같다(하위 모듈의 `.git` 도 되돌릴 근거다).
 */
export const BUILTIN_ASK_PATHS = [
  /(^|\/)\.git(\/|$)/i, /^\.claude\b/i, /^\.hermes\b/i, /^\.waggle\b/i,
  /^\.env\b/i, /(^|\/)\.env($|\.)/i,
]

/** 이 명령은 항상 사람이 확인한다. */
export const BUILTIN_ASK_COMMANDS: RegExp[] = [
  /\brm\s+-rf\b/i,
  /\bsudo\b/i,
  /:\(\)\s*\{\s*:\|:\s*&\s*\}\s*;:/,          // fork bomb
  /\bcurl\b[^|]*\|\s*(sh|bash|zsh)\b/i,
  /\bwget\b[^|]*\|\s*(sh|bash|zsh)\b/i,
  /\bdd\s+if=/i,
  /\bmkfs\b/i,
  /\bgit\s+push\b.*(--force|-f)\b/i,
  /\bshutdown\b/i,
  /\breboot\b/i,
]

/** 우리 도구 이름을 규칙에 쓰는 짧은 이름으로. */
const TOOL_ALIAS: Record<string, string> = {
  edit_file: 'Edit',
  propose_edit: 'Edit',
  propose_command: 'Bash',
  run_verify: 'Bash',
  /**
   * **읽는 길은 전부 `Read` 다.** 예전에는 `read_file` 의 `path` 하나만 봤다 — `paths` 로 묶어
   * 읽거나, 그림으로 읽거나, `git diff` 로 보면 `Read(.env)` 가 비켜 갔다. 검색·목록은 주어가
   * 경로가 아니라서(`''`) 통째로 막는 `Read(*)` 에만 걸리고, 결과에서 막힌 경로를 거른다
   * (`isDeniedPath`). 갈래 조사(`probe`)는 갈래 안의 도구 하나하나가 같은 판정을 받는다.
   */
  read_file: 'Read',
  read_image: 'Read',
  search_code: 'Read',
  list_files: 'Read',
  git_diff: 'Read',
  read_doc: 'Read',
  search_docs: 'Read',
  /**
   * MCP 도구는 등록마다 이름이 생기므로 표에 적을 수 없다 — 부르는 쪽이 `mcp` 로 묻고
   * 주어는 «서버 도구» 다: `deny: ["Mcp(github delete_*)"]` · `ask: ["Mcp(jira *)"]`.
   * 이름에 `/` 가 경계일 이유가 없어 명령처럼 잰다.
   */
  mcp: 'Mcp',
  /**
   * 공유 브라우저는 **한 덩어리로** 규칙을 받는다.
   *
   * 읽기와 조작을 `Browser` 하나로 묶은 이유: 팀이 적고 싶은 것은 대개 도구가
   * 아니라 **사이트**다(「관리 콘솔은 늘 사람이 본다」). 무늬가 행위까지 포함하므로
   * 갈라야 할 때는 `Browser(navigate *)` 처럼 행위로 좁히면 된다.
   */
  browser_snapshot: 'Browser',
  browser_inspect: 'Browser',
  browser_act: 'Browser',
  browser_eval: 'Browser',
}

/**
 * 무늬를 정규식으로.
 *
 * `**` 는 «/ 를 넘어서», `*` 는 «/ 안에서», `?` 는 한 글자. 나머지는 글자 그대로다.
 * 명령에는 `/` 경계가 뜻이 없으므로 `*` 하나로 다 받는다.
 */
function toRegExp(pattern: string, kind: 'path' | 'command'): RegExp {
  let out = ''
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i]
    if (c === '*') {
      if (kind === 'command') { out += '.*'; continue }
      if (pattern[i + 1] === '*') { out += '.*'; i++; continue }
      out += '[^/]*'
      continue
    }
    if (c === '?') { out += '.'; continue }
    out += c.replace(/[.+^${}()|[\]\\]/g, '\\$&')
  }
  return new RegExp(`^${out}$`, kind === 'command' ? 'i' : '')
}

/** `Bash(npm run test *)` → `{ tool: 'Bash', pattern: 'npm run test *' }` */
function parseRule(rule: string): { tool: string; pattern: string } | null {
  const m = /^([A-Za-z_]+)\(([\s\S]*)\)$/.exec(rule.trim())
  if (!m) return null
  return { tool: m[1], pattern: m[2].trim() }
}

/** 규칙 하나가 이 호출에 걸리는가. */
function hits(rule: string, alias: string, subject: string): boolean {
  const parsed = parseRule(rule)
  if (!parsed) return false // 깨진 규칙은 조용히 무시한다 — 하나 때문에 전부 멎으면 안 된다
  if (parsed.tool !== alias) return false
  if (parsed.pattern === '' || parsed.pattern === '*') return true
  // 주소에는 `/` 가 경계가 아니다 — `Browser(navigate https://admin.내부/*)` 가
  // 경로 규칙으로 해석되면 한 칸도 못 넘어간다.
  const kind = alias === 'Bash' || alias === 'Browser' || alias === 'Mcp' ? 'command' : 'path'
  const norm = kind === 'path' ? normalizePath(subject) : subject
  return toRegExp(parsed.pattern, kind).test(norm)
}

/**
 * 판정에 쓸 경로 — **브로커가 실제로 닿는 자리와 같은 글자로.**
 *
 * `./` · 겹친 `/` · `..` 를 푼다. 풀지 않으면 `src/../.git/config` 가 보호 경로를,
 * `src//generated/a.ts` 가 `Edit(src/generated/**)` 를 비켜 간다. 승인 폴더(`root`)의
 * 절대 경로로 오면 그 앞을 떼어 상대 경로로 본다. 폴더 밖으로 나가는 `..` 는 남긴다 —
 * 그건 브로커가 «작업공간 밖» 으로 막는다.
 */
export function normalizePath(raw: string, root?: string | null): string {
  let p = String(raw ?? '').trim().replace(/\\/g, '/')
  let abs = p.startsWith('/')
  const base = root ? String(root).replace(/\\/g, '/').replace(/\/+$/, '') : ''
  if (base && (p === base || p.startsWith(`${base}/`))) {
    p = p.slice(base.length)
    abs = false
  }
  const out: string[] = []
  for (const seg of p.split('/')) {
    if (!seg || seg === '.') continue
    if (seg === '..') {
      if (out.length > 0 && out[out.length - 1] !== '..') out.pop()
      else if (!abs) out.push('..')
      continue
    }
    out.push(seg)
  }
  return `${abs ? '/' : ''}${out.join('/')}`
}

/** 자기 컴퓨터 주소인가 — 앱(`browser-view.ts`)의 판정과 같은 선. */
function isLoopbackHost(host: string): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, '')
  if (h === 'localhost' || h.endsWith('.localhost')) return true
  if (h === '::1' || h === '0:0:0:0:0:0:0:1') return true
  return /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h)
}

/**
 * 판정에 쓸 주소 — **앱이 실제로 열 주소와 같은 모양으로.**
 *
 * 앱은 스킴 없이 온 주소에 «어디인가» 로 스킴을 붙인다(루프백이면 `http`, 아니면 `https`).
 * 원문으로 판정하면 `admin.내부/users` 가 `Browser(navigate https://admin*)` 를 비켜 가고,
 * 앱은 그 주소를 `https://admin.내부/users` 로 연다. 스킴 뒤에 `/` 를 덧대도 같은 곳이라
 * 둘로 줄인다. 그 밖의 글자는 건드리지 않는다 — 사람이 적은 무늬가 원문을 겨눈다.
 */
export function navigateTarget(raw: string): string {
  const s = String(raw ?? '').trim()
  if (!s || /^(back|forward|reload)$/i.test(s)) return s
  if (/^https?:/i.test(s)) return s.replace(/^(https?:)\/*/i, '$1//')
  const bare = s.replace(/^\/+/, '')
  try {
    const host = new URL(`http://${bare}`).hostname
    return `${isLoopbackHost(host) ? 'http' : 'https'}://${bare}`
  } catch {
    return s // 앱도 못 여는 주소다 — 원문 그대로 재고, 열기는 앱이 거절한다
  }
}

/** 이 도구 호출에서 «무엇에 대한» 판단인지 — 경로 또는 명령 한 줄. */
export function subjectOf(tool: string, args: Record<string, unknown>): string {
  /**
   * 브라우저는 **행위 + 대상**이 주어다 — `navigate https://admin.내부/x` 처럼.
   *
   * 여기 적혀 있는 이유: 이 파일은 **잎 모듈이어야 한다.** 단위 시험은 노드의 타입
   * 스트리핑으로 도는데, 그 러너는 `./x.js` 를 실제 `.ts` 로 풀어 주지 않는다.
   * 한 줄 import 를 들여놓는 순간 `permissions.unit.ts` 가 통째로 죽고, 증상은
   * 「권한 시험이 안 돈다」로만 보인다.
   */
  if (tool === 'browser_eval') return `eval ${String(args.script ?? '')}`.slice(0, 200)
  if (tool === 'browser_snapshot') return 'snapshot'
  if (tool === 'browser_inspect') {
    const what = String(args.what ?? '')
    return args.reveal === true ? `${what} reveal` : what
  }
  if (tool === 'browser_act') {
    const action = String(args.action ?? '')
    if (action === 'navigate') return `navigate ${navigateTarget(String(args.url ?? ''))}`.trim()
    return `${action} ${String(args.url ?? args.ref ?? args.key ?? '')}`.trim()
  }
  if (tool === 'propose_command' || tool === 'run_verify') {
    return [String(args.command ?? ''), ...(Array.isArray(args.args) ? args.args.map(String) : [])].join(' ').trim()
  }
  if (tool === 'mcp') return `${String(args.server ?? '')} ${String(args.tool ?? '')}`.trim()
  // 경로가 주어가 아닌 읽기 — 통째로 막는 `Read(*)` 에만 걸린다. 결과는 부르는 쪽이 거른다.
  if (tool === 'search_code' || tool === 'search_docs' || tool === 'read_doc' || tool === 'list_files') return ''
  return normalizePath(String(args.path ?? ''))
}

/**
 * 주어가 여럿일 수 있다 — `read_file` 은 `paths` 로 여덟 장까지 한 번에 읽는다.
 *
 * 하나만 보면 막힌 파일을 묶음 속에 끼워 읽게 된다. 그래서 **전부를 잰다**: 하나라도
 * 막히면 막히고, 하나라도 물어야 하면 묻고, 지나가는 것은 전부가 지나갈 때뿐이다.
 */
export function subjectsOf(tool: string, args: Record<string, unknown>): string[] {
  if (tool === 'read_file') {
    const list = [
      ...(Array.isArray(args.paths) ? (args.paths as unknown[]) : []),
      ...(args.path !== undefined ? [args.path] : []),
    ].map((x) => normalizePath(String(x ?? ''))).filter(Boolean)
    return list.length > 0 ? [...new Set(list)] : ['']
  }
  /*
    **연산자로 이은 줄은 조각마다 잰다.** 그런 줄은 이 컴퓨터의 셸로 돈다(`command.ts` 머리말) — 줄 전체로만 재면
    `deny: Bash(rm *)` 가 `ls && rm -rf x` 를 놓친다(무늬는 줄의 처음부터 맞춘다). 조각 하나라도 막히면 막히고,
    하나라도 물어야 하면 묻고, 지나가는 것은 전부가 지나갈 때뿐이다.
  */
  if (tool === 'propose_command' || tool === 'run_verify') {
    const whole = subjectOf(tool, args)
    const parts = commandSegments(whole)
    return parts.length > 1 ? [whole, ...parts] : [whole]
  }
  return [subjectOf(tool, args)]
}

/**
 * 한 줄을 셸 연산자(`&&` · `||` · `;` · `|`)에서 가른 조각 — 따옴표 안의 것은 가르지 않는다.
 *
 * `ssh 호스트 "a && b"` 는 조각 하나다(따옴표 안은 장비에서 풀린다 — 여기서 재는 것은 이 컴퓨터에서 도는 명령이다).
 * 이 파일은 잎 모듈이라(위 `subjectOf` 의 주석) `command.ts` 의 것을 들여오지 않고 여기 둔다.
 */
export function commandSegments(line: string): string[] {
  const out: string[] = []
  let cur = ''
  let quote: '"' | "'" | null = null
  const push = () => { const t = cur.trim(); if (t) out.push(t); cur = '' }
  for (let i = 0; i < line.length; i++) {
    const c = line[i]
    if (quote) {
      cur += c
      if (c === '\\' && quote === '"' && i + 1 < line.length) { cur += line[++i]; continue }
      if (c === quote) quote = null
      continue
    }
    if (c === '"' || c === "'") { quote = c; cur += c; continue }
    if (c === '\\' && i + 1 < line.length) { cur += c + line[++i]; continue }
    if ((c === '&' && line[i + 1] === '&') || (c === '|' && line[i + 1] === '|')) { push(); i++; continue }
    if (c === ';' || c === '|') { push(); continue }
    cur += c
  }
  push()
  return out
}

/**
 * 이 호출을 어떻게 할 것인가.
 *
 * 순서가 곧 뜻이다 — **막는 것 · 박힌 것 · 물어보는 것 · 지나가는 것.**
 * 앞에서 걸리면 뒤는 보지 않는다.
 */
export function decide(tool: string, args: Record<string, unknown>, rules: RuleSet): Verdict {
  const alias = TOOL_ALIAS[tool]
  if (!alias) return { decision: 'default', reason: null, rule: null, builtin: false }
  const subjects = subjectsOf(tool, args)
  /** 이 규칙 목록에서 걸리는 첫 (규칙, 주어). */
  const first = (list: string[]): { rule: string; subject: string } | null => {
    for (const subject of subjects) {
      const rule = list.find((r) => hits(r, alias, subject))
      if (rule) return { rule, subject }
    }
    return null
  }

  // ① 막는 것 — 아무것도 이걸 못 이긴다
  const denied = first(rules.deny)
  if (denied) {
    return {
      decision: 'deny',
      reason: `'${denied.subject}'는 프로젝트 규칙 \`${denied.rule}\` 로 막혀 있습니다.`,
      rule: denied.rule,
      builtin: false,
    }
  }

  // ② 코드에 박힌 것 — 파일로 풀 수 없다
  const guarded = alias === 'Edit' ? subjects.find((s) => BUILTIN_ASK_PATHS.some((re) => re.test(s))) : undefined
  if (guarded !== undefined) {
    return {
      decision: 'ask',
      reason: `'${guarded}'는 보호 경로입니다. 자동 승인과 무관하게 사람이 확인해야 합니다.`,
      rule: null,
      builtin: true,
    }
  }
  if (alias === 'Bash' && subjects.some((s) => BUILTIN_ASK_COMMANDS.some((re) => re.test(s)))) {
    return {
      decision: 'ask',
      reason: '되돌릴 수 없거나 위험한 명령입니다. 자동 승인과 무관하게 사람이 확인해야 합니다.',
      rule: null,
      builtin: true,
    }
  }

  // ③ 팀이 「이건 늘 봐야 한다」고 적어 둔 것
  const asked = first(rules.ask)
  if (asked) {
    return {
      decision: 'ask',
      reason: `프로젝트 규칙 \`${asked.rule}\` 에 따라 사람이 확인합니다.`,
      rule: asked.rule,
      builtin: false,
    }
  }

  // ④ 팀이 「이건 묻지 마라」고 적어 둔 것 — 주어가 **전부** 걸려야 지나간다
  const allowed = subjects.map((s) => rules.allow.find((r) => hits(r, alias, s)))
  if (allowed.length > 0 && allowed.every(Boolean)) {
    return { decision: 'allow', reason: `프로젝트 규칙 \`${allowed[0]}\``, rule: allowed[0]!, builtin: false }
  }

  return { decision: 'default', reason: null, rule: null, builtin: false }
}

export const EMPTY_RULES: RuleSet = { deny: [], ask: [], allow: [] }

/**
 * 파일에서 규칙을 읽는다 — **깨진 파일 하나로 세션이 멎지 않게.**
 *
 * 사람이 손으로 적는 파일이라 쉼표 하나 틀릴 수 있다. 그때 세션이 안 열리면
 * 규칙 파일을 두는 것 자체가 위험해진다. 못 읽으면 규칙이 없는 셈 치고, 대신
 * 왜 못 읽었는지 말해 준다.
 */
export function parseRules(text: string): { rules: RuleSet; error: string | null } {
  try {
    const raw = JSON.parse(text) as Partial<RuleSet>
    const pick = (v: unknown): string[] =>
      Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && parseRule(x) !== null) : []
    const rules = { deny: pick(raw.deny), ask: pick(raw.ask), allow: pick(raw.allow) }

    const total = [raw.deny, raw.ask, raw.allow].reduce((n, v) => n + (Array.isArray(v) ? v.length : 0), 0)
    const kept = rules.deny.length + rules.ask.length + rules.allow.length
    return {
      rules,
      error: kept < total ? `규칙 ${total - kept}개가 '도구(무늬)' 모양이 아니라 무시됐습니다.` : null,
    }
  } catch (e) {
    return { rules: EMPTY_RULES, error: `규칙 파일을 읽지 못했습니다. ${e instanceof Error ? e.message : '형식 오류'}` }
  }
}


/* ═══ 막은 경로를 «다른 길»로 못 건드리게 ══════════════════
 *
 * 실제로 이런 일이 있었다. `deny: ["Edit(generated/**)"]` 로 막아 뒀는데,
 * 모델이 `edit_file` 에서 막히자 **`node -e "require('fs').writeFileSync(...)"`**
 * 로 같은 파일을 썼다. 그 명령은 `allow: ["Bash(node -e *)"]` 에 걸려 **승인도
 * 없이 그대로 돌았다.**
 *
 * 규칙이 도구마다 따로 걸려 있어서 생긴 구멍이다. 「이 경로는 건드리지 마라」는
 * 도구가 아니라 **경로에 대한 말**인데, 도구별로 적으면 안 적은 도구가 다 뚫린다.
 *
 * 완벽히 막을 수는 없다 — 자식 프로세스가 파일을 쓰는 걸 우리가 가로챌 방법이
 * 없다. 그래서 두 갈래로 간다.
 *   ① 모델에게 **경로가 막혔다고** 말한다. 도구가 막힌 게 아니라.
 *   ② 승인 없이 도는 명령 앞뒤로 그 경로들을 **재어 본다.** 바뀌었으면 되돌리고
 *      시끄럽게 알린다. 「막혔다」고 해 놓고 안 막히는 것보다는 낫다.
 */

/**
 * deny 규칙 중 경로를 겨누는 것들의 무늬.
 *
 * **경로 규칙은 `Edit` · `Read` 뿐이다.** `Bash` 만 빼던 시절에는 `Browser(navigate *admin*)`
 * 까지 경로 무늬로 읽혀, 모델에게 「`navigate *admin*` 경로는 바꾸지 마세요」라고 말하고
 * 명령 앞뒤로 그 무늬에 걸리는 파일을 재고 있었다.
 */
export function deniedPathPatterns(rules: RuleSet): string[] {
  return rules.deny
    .map((r) => parseRule(r))
    .filter((p): p is { tool: string; pattern: string } => !!p && (p.tool === 'Edit' || p.tool === 'Read'))
    .map((p) => p.pattern)
}

/** 읽기를 막은 무늬 — 검색 결과·목록·diff 에서 그 경로를 거를 때 쓴다. 고치기만 막은 것은 읽어도 된다. */
export function deniedReadPatterns(rules: RuleSet): string[] {
  return rules.deny
    .map((r) => parseRule(r))
    .filter((p): p is { tool: string; pattern: string } => !!p && p.tool === 'Read')
    .map((p) => p.pattern)
}

/** 이 경로가 막힌 무늬에 걸리는가. */
export function isDeniedPath(path: string, patterns: string[]): boolean {
  const norm = normalizePath(path)
  return patterns.some((p) => p === '*' || p === '' || toRegExp(p, 'path').test(norm))
}

/**
 * 검색 결과 줄(`경로:줄:내용`)에서 읽기가 막힌 파일의 줄을 뺀다.
 *
 * `Read(.env)` 로 막아 둬도 `search_code("API_KEY")` 가 그 줄을 통째로 돌려주면 막은 뜻이 없다.
 * 경로를 못 읽어 낸 줄은 남긴다 — 무엇인지 모르는 것을 지우면 검색이 조용히 비게 된다.
 */
export function withoutDeniedMatches(lines: string[], patterns: string[]): { lines: string[]; hidden: number } {
  if (patterns.length === 0) return { lines, hidden: 0 }
  const kept = lines.filter((line) => {
    const m = /^(.+?):\d+:/.exec(String(line))
    return !m || !isDeniedPath(m[1], patterns)
  })
  return { lines: kept, hidden: lines.length - kept.length }
}

/** `git diff` 출력에서 읽기가 막힌 파일의 덩어리를 뺀다 — diff 도 파일 내용을 보여 주는 길이다. */
export function withoutDeniedDiff(diff: string, patterns: string[]): { diff: string; hidden: string[] } {
  if (patterns.length === 0 || !diff) return { diff, hidden: [] }
  const parts = diff.split(/^(?=diff --git )/m)
  const hidden: string[] = []
  const kept = parts.filter((part) => {
    const m = /^diff --git a\/(.+?) b\/(.+)$/m.exec(part)
    if (!m) return true
    if (isDeniedPath(m[1], patterns) || isDeniedPath(m[2], patterns)) {
      hidden.push(m[2])
      return false
    }
    return true
  })
  return { diff: kept.join(''), hidden }
}

/** 모델에게 「이 경로는 무엇으로도 건드리지 마라」고 말할 한 줄. */
export function deniedPathsNote(rules: RuleSet): string {
  const pats = deniedPathPatterns(rules)
  if (pats.length === 0) return ''
  return (
    `- **다음 경로는 어떤 방법으로도 바꾸지 마세요** — ${pats.map((p) => `\`${p}\``).join(' · ')}\n` +
    '  편집 도구가 막혔다고 해서 명령으로 우회하면 안 됩니다. 막힌 것은 도구가 아니라 **경로**입니다.'
  )
}
