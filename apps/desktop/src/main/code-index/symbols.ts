/**
 * 코드 인덱스의 알맹이 — **심볼을 뽑고, 무엇이 무엇을 부르는지 잇는다.**
 *
 * ⚠ 이 파일은 **앱 쪽에 있다.** 색인하는 파일이 사용자 컴퓨터에 있기 때문이다 —
 *   서버로 본문을 실어 보내 놓고 거기서 뽑으면, 파일을 서버에 두지 않겠다는 약속이
 *   지도에서만 깨진다. 예전에는 `apps/server` 에 있었고 결과를 DB 에 쌓았다.
 *
 * 전에는 `state: 'ready'` 만 쓰고 파일은 한 개도 읽지 않았다. 화면은 색인이
 * 끝났다고 말하고 심볼은 0개였다.
 *
 * ## 왜 임베딩이 아니라 심볼 그래프인가
 *
 * 임베딩으로 «비슷한 코드»를 찾는 길도 있다. 그런데 우리는 임베딩 모델이 없고
 * (쓰는 vLLM 은 대화 모델만 띄운다), 무엇보다 **왜 이 파일을 골랐는지 말할 수 없다.**
 * 「비슷해서」는 근거가 아니다.
 *
 * 심볼 그래프는 「이 파일이 저 함수를 부른다」는 **사실**로 이어져 있다. 어느 파일을
 * 왜 골랐는지 경로로 보여 줄 수 있고, 같은 저장소면 언제 돌려도 같은 답이 나온다.
 *
 * ## 이건 파서가 아니다
 *
 * 정규식으로 뽑는다. 진짜 파서(tree-sitter)를 쓰면 정확하지만 언어마다 네이티브
 * 바인딩이 붙어 배포가 무거워진다. 정규식은 **놓치는 게 있다** — 문자열 안의
 * 함수 정의, 매크로로 만든 심볼, 특이한 문법. 그래서 이 색인은 **찾은 것만 말하고,
 * 못 찾은 게 없다고는 말하지 않는다.** 문자열 검색이 늘 같이 열려 있는 이유다.
 */

import ts from 'typescript'

export type SymbolKind = 'function' | 'class' | 'type' | 'const'

export interface ExtractedSymbol {
  name: string
  kind: SymbolKind
  line: number
}

/** 확장자로 가르는 언어 갈래 — 정규식 묶음을 고르는 데만 쓴다. */
type Family = 'js' | 'py' | 'go' | 'rust' | 'jvm' | 'c' | 'ruby' | 'php' | null

export function familyOf(path: string): Family {
  const ext = path.slice(path.lastIndexOf('.')).toLowerCase()
  if (['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.mts', '.cts'].includes(ext)) return 'js'
  if (['.py', '.pyi'].includes(ext)) return 'py'
  if (ext === '.go') return 'go'
  if (ext === '.rs') return 'rust'
  if (['.java', '.kt', '.kts', '.scala'].includes(ext)) return 'jvm'
  if (['.c', '.h', '.cc', '.cpp', '.hpp', '.cs'].includes(ext)) return 'c'
  if (['.rb', '.rake'].includes(ext)) return 'ruby'
  if (ext === '.php') return 'php'
  return null
}

/** 언어별 «정의» 규칙. 각 규칙은 이름을 1번 그룹으로 잡는다. */
const RULES: Record<Exclude<Family, null>, Array<[RegExp, SymbolKind]>> = {
  js: [
    [/^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)/, 'function'],
    [/^\s*(?:export\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/, 'class'],
    [/^\s*(?:export\s+)?(?:declare\s+)?interface\s+([A-Za-z_$][\w$]*)/, 'type'],
    [/^\s*(?:export\s+)?(?:declare\s+)?type\s+([A-Za-z_$][\w$]*)\s*[=<]/, 'type'],
    [/^\s*(?:export\s+)?(?:declare\s+)?enum\s+([A-Za-z_$][\w$]*)/, 'type'],
    // 화살표 함수도 정의로 본다 — js 에서는 이 쪽이 더 흔하다.
    // **들여쓰기 없는 것만** 본다. `^\s*` 로 두면 함수 안의 지역 변수가 전부
    // 「정의」로 잡혀서, `const path = ...` 같은 게 심볼 표를 채운다.
    [/^(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>/, 'function'],
    [/^(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=/, 'const'],
  ],
  py: [
    [/^\s*(?:async\s+)?def\s+([A-Za-z_][\w]*)/, 'function'],
    [/^\s*class\s+([A-Za-z_][\w]*)/, 'class'],
    [/^([A-Z_][A-Z0-9_]*)\s*(?::[^=]+)?=/, 'const'],
  ],
  go: [
    [/^\s*func\s+(?:\([^)]*\)\s*)?([A-Za-z_][\w]*)/, 'function'],
    [/^\s*type\s+([A-Za-z_][\w]*)\s+struct\b/, 'class'],
    [/^\s*type\s+([A-Za-z_][\w]*)\s+(?:interface\b|[\w[\]*.]+)/, 'type'],
    [/^\s*(?:const|var)\s+([A-Za-z_][\w]*)/, 'const'],
  ],
  rust: [
    [/^\s*(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?(?:unsafe\s+)?fn\s+([A-Za-z_][\w]*)/, 'function'],
    [/^\s*(?:pub(?:\([^)]*\))?\s+)?struct\s+([A-Za-z_][\w]*)/, 'class'],
    [/^\s*(?:pub(?:\([^)]*\))?\s+)?(?:enum|trait|type)\s+([A-Za-z_][\w]*)/, 'type'],
    [/^\s*(?:pub(?:\([^)]*\))?\s+)?(?:const|static)\s+([A-Za-z_][\w]*)/, 'const'],
  ],
  jvm: [
    [/^\s*(?:public|private|protected|internal|open|final|abstract|static|suspend|\s)*(?:fun|[\w<>[\],.?]+)\s+([A-Za-z_][\w]*)\s*\(/, 'function'],
    [/^\s*(?:public|private|protected|internal|open|final|abstract|sealed|data|\s)*(?:class|object)\s+([A-Za-z_][\w]*)/, 'class'],
    [/^\s*(?:public|private|protected|\s)*(?:interface|enum)\s+([A-Za-z_][\w]*)/, 'type'],
  ],
  c: [
    [/^\s*(?:public|private|protected|internal|static|virtual|override|async|\s)*(?:[\w<>:*&[\],]+\s+)+([A-Za-z_][\w]*)\s*\([^;]*$/, 'function'],
    [/^\s*(?:public\s+|internal\s+)?(?:class|struct)\s+([A-Za-z_][\w]*)/, 'class'],
    [/^\s*(?:typedef\s+.*\s|enum\s+)([A-Za-z_][\w]*)\s*[;{]/, 'type'],
    [/^\s*#define\s+([A-Z_][A-Z0-9_]*)/, 'const'],
  ],
  ruby: [
    [/^\s*def\s+(?:self\.)?([A-Za-z_][\w]*[?!]?)/, 'function'],
    [/^\s*(?:class|module)\s+([A-Za-z_][\w:]*)/, 'class'],
    [/^\s*([A-Z][A-Z0-9_]*)\s*=/, 'const'],
  ],
  php: [
    [/^\s*(?:public|private|protected|static|abstract|final|\s)*function\s+([A-Za-z_][\w]*)/, 'function'],
    [/^\s*(?:abstract\s+|final\s+)?class\s+([A-Za-z_][\w]*)/, 'class'],
    [/^\s*(?:interface|trait)\s+([A-Za-z_][\w]*)/, 'type'],
  ],
}

/** 이름이 이거면 심볼로 세지 않는다 — 어디에나 있어서 이어 봐야 뜻이 없다. */
const NOISE = new Set([
  'if', 'for', 'while', 'switch', 'catch', 'return', 'new', 'this', 'self', 'super',
  'true', 'false', 'null', 'nil', 'None', 'undefined', 'constructor', 'main', 'init',
  'get', 'set', 'has', 'value', 'data', 'result', 'error', 'err', 'e', 'i', 'j', 'k',
  'x', 'y', 'z', 'a', 'b', 'c', 'it', 'test', 'describe', 'expect', 'console', 'log',
])

/**
 * **TS/JS 는 진짜 파서로 읽는다.**
 *
 * 정규식은 놓치는 게 있다 — 여러 줄에 걸친 선언, 데코레이터가 앞에 붙은 클래스,
 * 문자열 안의 «함수처럼 보이는 것», 클래스 안의 메서드. 여기 있는 코드는 대부분
 * TS 라 그 손실이 그대로 색인의 손실이다.
 *
 * `typescript` 는 이미 이 저장소를 빌드하는 데 쓰고 있다. 파서만 빌려 쓰면
 * 네이티브 바인딩도, 문법 파일도 필요 없다. 다른 언어는 여전히 정규식이다 —
 * 그 언어들을 위해 파서를 여덟 개 들여올 만큼의 값어치는 아직 없다.
 */
function extractWithTs(path: string, content: string): ExtractedSymbol[] {
  const out: ExtractedSymbol[] = []
  const seen = new Set<string>()
  const src = ts.createSourceFile(path, content, ts.ScriptTarget.Latest, true)

  const at = (node: ts.Node): number => src.getLineAndCharacterOfPosition(node.getStart(src)).line + 1
  const add = (name: string, kind: SymbolKind, node: ts.Node) => {
    if (name.length < 2 || NOISE.has(name)) return
    const key = `${name}:${kind}`
    if (seen.has(key)) return
    seen.add(key)
    out.push({ name, kind, line: at(node) })
  }

  const visit = (node: ts.Node, top: boolean) => {
    if (ts.isFunctionDeclaration(node) && node.name) add(node.name.text, 'function', node)
    else if (ts.isClassDeclaration(node) && node.name) add(node.name.text, 'class', node)
    else if (ts.isInterfaceDeclaration(node)) add(node.name.text, 'type', node)
    else if (ts.isTypeAliasDeclaration(node)) add(node.name.text, 'type', node)
    else if (ts.isEnumDeclaration(node)) add(node.name.text, 'type', node)
    else if (ts.isModuleDeclaration(node) && ts.isIdentifier(node.name)) add(node.name.text, 'type', node)
    else if (top && ts.isVariableStatement(node)) {
      // **최상위만.** 함수 안의 지역 변수까지 세면 심볼 표가 잡음으로 찬다.
      for (const d of node.declarationList.declarations) {
        if (!ts.isIdentifier(d.name)) continue
        const init = d.initializer
        const isFn = !!init && (ts.isArrowFunction(init) || ts.isFunctionExpression(init) || ts.isClassExpression(init))
        add(d.name.text, isFn ? 'function' : 'const', d)
      }
    } else if (ts.isMethodDeclaration(node) && ts.isIdentifier(node.name)) {
      // 클래스 메서드도 부름의 대상이다 — 정규식으로는 못 잡던 것
      add(node.name.text, 'function', node)
    }

    // 최상위 판정은 **소스 파일과 export 블록 바로 아래**까지다
    const nextTop = top && (ts.isSourceFile(node) || ts.isModuleBlock(node))
    node.forEachChild((c) => visit(c, nextTop))
  }
  visit(src, true)
  return out
}

/**
 * 파일 하나에서 정의를 뽑는다.
 *
 * 한 줄에 여러 규칙이 걸릴 수 있다(예: `export const x = () => {}` 는 함수이자 const).
 * **먼저 걸리는 규칙이 이긴다** — 규칙 순서가 곧 구체적인 것 우선이다.
 */
export function extractSymbols(path: string, content: string): ExtractedSymbol[] {
  const family = familyOf(path)
  if (!family) return []
  if (family === 'js') {
    try {
      return extractWithTs(path, content)
    } catch {
      // 파서가 못 읽는 파일도 있다(문법 오류·아직 안 나온 문법). 그럴 땐 정규식으로.
      // **아무것도 안 뽑는 것보다 덜 뽑는 게 낫다.**
    }
  }
  const rules = RULES[family]
  const out: ExtractedSymbol[] = []
  const seen = new Set<string>()

  const lines = content.split('\n')
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (line.length > 500) continue // 미니파이된 줄 — 뽑을 게 없다
    for (const [re, kind] of rules) {
      const m = re.exec(line)
      if (!m?.[1]) continue
      const name = m[1]
      if (name.length < 2 || NOISE.has(name)) break
      const key = `${name}:${kind}`
      if (!seen.has(key)) {
        seen.add(key)
        out.push({ name, kind, line: i + 1 })
      }
      break
    }
  }
  return out
}

/** 주석과 문자열을 지운 코드 — 참조를 셀 때 「말 속의 이름」을 세지 않으려고. */
function codeOnly(content: string): string {
  return content
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1 ')
    .replace(/#[^\n]*/g, ' ')
    .replace(/"""[\s\S]*?"""/g, ' ')
    .replace(/'''[\s\S]*?'''/g, ' ')
    .replace(/`(?:\\.|[^`\\])*`/g, ' ')
    .replace(/"(?:\\.|[^"\\])*"/g, ' ')
    .replace(/'(?:\\.|[^'\\])*'/g, ' ')
}

/**
 * 이 파일이 «쓰고 있는» 이름들을 줄 번호와 함께.
 *
 * 어느 이름이 심볼인지는 여기서 모른다 — 부르는 쪽에서 심볼 표와 맞춰 본다.
 * 그래야 파일을 한 번만 훑고 끝난다.
 */
export function extractUsages(content: string): Map<string, number> {
  const out = new Map<string, number>()
  const lines = codeOnly(content).split('\n')
  for (let i = 0; i < lines.length; i++) {
    for (const m of lines[i].matchAll(/[A-Za-z_$][\w$]*/g)) {
      const name = m[0]
      if (name.length < 2 || NOISE.has(name)) continue
      if (!out.has(name)) out.set(name, i + 1)
    }
  }
  return out
}

/** 테스트 파일인가 — 검증 루프가 «무엇을 돌릴지» 고를 때 쓴다. */
export function isTestPath(path: string): boolean {
  return /(^|\/)(tests?|__tests__|spec)\//i.test(path) || /\.(test|spec|e2e|unit)\.[\w]+$/i.test(path)
}

/** 색인에서 뺄 것 — 남의 코드와 빌드 산출물은 우리 그래프가 아니다. */
export function skipPath(path: string): boolean {
  // `.waggle` 은 우리가 만든 워크트리 사본이다 — 색인하면 같은 파일이 두 번 나온다.
  // `.claude/worktrees` 도 같은 이유다: 도구가 만든 저장소 사본이라, 넣으면 같은 함수의
  // 정의가 워크트리 수만큼 나오고 「어디에 정의됐나」가 무의미해진다. 실제로 3개로 나왔다.
  if (/(^|\/)\.claude\/worktrees(\/|$)/.test(path)) return true
  if (/\.min\.(js|css|mjs)$/.test(path) || /\.(map|lock)$/.test(path)) return true
  // git 이 없을 때 쓰는 대비책이다 — 저장소가 있으면 `.gitignore` 가 먼저 거른다.
  return /(^|\/)(node_modules|\.git|\.waggle|dist|build|out|target|vendor|\.next|\.nuxt|\.svelte-kit|\.output|\.turbo|\.cache|\.parcel-cache|storybook-static|coverage|__pycache__|\.venv)(\/|$)/.test(path)
}

/**
 * 사람이 쓴 코드가 아닌 것 — 번들러가 한 줄로 밀어 낸 파일.
 *
 * 이름으로는 못 거른다(`react-18-8G51j9pP.js`). 대신 모양이 다르다 — 줄이 비정상적으로
 * 길다. 이런 파일은 짧은 이름을 수천 번 부르므로 그래프에 넣으면 중심을 차지한다.
 * 평균 줄 길이로 본다: 아이콘 path 같은 긴 줄 몇 개는 평균을 넘기지 못한다.
 */
export function looksGenerated(path: string, content: string): boolean {
  if (familyOf(path) === null || content.length < 4_000) return false
  let lines = 1
  for (let i = 0; i < content.length; i++) if (content.charCodeAt(i) === 10) lines++
  return content.length / lines > 300
}

/**
 * 파일 사이 부름 관계로 **구조적 중심**을 잰다.
 *
 * 스무 곳에서 부르는 함수가 든 파일은, 한 번 쓰이는 도우미가 든 파일보다
 * 먼저 보여 줄 값어치가 있다. 「이 저장소가 무엇으로 이루어졌나」를 물으면
 * 알파벳순 파일 목록이 아니라 **중심부터** 나와야 한다.
 *
 * PageRank 를 쓴다 — 많이 불리는 것이 높고, **높은 것에게 불리면 더 높다.**
 * 단순히 참조 수를 세는 것과 다른 지점이 여기다.
 *
 * @param edges 부르는 파일 → 불리는 파일들
 * @param boost 대화에서 언급된 파일에 얹을 가중치 (Aider 가 쓰는 방식)
 */
export function rankFiles(
  edges: Map<string, Set<string>>,
  boost: Map<string, number> = new Map(),
): Array<{ path: string; score: number }> {
  const nodes = new Set<string>()
  for (const [from, tos] of edges) {
    nodes.add(from)
    for (const to of tos) nodes.add(to)
  }
  for (const p of boost.keys()) nodes.add(p)
  if (nodes.size === 0) return []

  const all = [...nodes]
  const damping = 0.85
  // 개인화 벡터 — 언급된 파일에서 더 자주 출발한다
  const seedTotal = all.reduce((sum, p) => sum + (boost.get(p) ?? 1), 0)
  const seed = new Map(all.map((p) => [p, (boost.get(p) ?? 1) / seedTotal]))

  let rank = new Map(all.map((p) => [p, 1 / all.length]))
  for (let round = 0; round < 20; round++) {
    const next = new Map(all.map((p) => [p, 0]))
    let dangling = 0
    for (const p of all) {
      const outs = edges.get(p)
      const share = rank.get(p)!
      if (!outs || outs.size === 0) {
        dangling += share
        continue
      }
      for (const to of outs) next.set(to, next.get(to)! + share / outs.size)
    }
    for (const p of all) {
      const base = seed.get(p)!
      next.set(p, (1 - damping) * base + damping * (next.get(p)! + dangling * base))
    }
    rank = next
  }

  return all
    .map((path) => ({ path, score: rank.get(path)! }))
    .sort((a, b) => b.score - a.score || a.path.localeCompare(b.path))
}
