import { z } from 'zod'

/**
 * 이슈 질의 언어 — 화면 `issues`(R-24 · R-25 · R-122).
 *
 * **파서가 계약에 있는 이유** — 빌더와 텍스트는 «같은 것의 두 표현»이다(시안 Issues2).
 * 서버에 파서를 두고 화면이 왕복 호출로 동기화하면 타이핑마다 네트워크를 타고,
 * 서버가 죽으면 조건 편집 자체가 멎는다. 파서를 계약에 두면 화면은 즉시 파싱하고
 * 서버는 **같은 코드로** 다시 검증한다 — 오류 문구가 두 곳에서 갈라질 수 없다.
 *
 * 값은 **사람이 쓰는 이름**이다(`완료` · `온보딩 개선` · `나`). id 해석은 서버가 한다 —
 * 텍스트 질의식을 사람이 손으로 쓸 수 없으면 텍스트 모드를 둘 이유가 없다.
 */

/** 필드 종류 — 값을 어떻게 읽고 어떤 연산자를 허용할지 가른다. */
export type QueryFieldKind = 'ref' | 'enum' | 'date' | 'number' | 'text'

export interface QueryFieldDef {
  /** 정본 이름. 포맷은 항상 이 이름으로 되돌린다 — 왕복이 안정적이어야 한다. */
  readonly name: string
  /** 화면 라벨(빌더의 드롭다운에 뜨는 말). */
  readonly label: string
  readonly kind: QueryFieldKind
  /** 텍스트에서 이 필드를 가리킬 수 있는 다른 이름들. 한국어로도 쓸 수 있어야 한다. */
  readonly aliases: readonly string[]
  readonly ops: readonly QueryOp[]
  /** `enum` 필드의 선택지 — 표시 이름 → 저장 값. */
  readonly values?: Readonly<Record<string, string>>
}

export const QueryOp = z.enum(['=', '!=', 'in', 'not in', '>', '<', '>=', '<=', '~', 'is empty', 'is not empty'])
export type QueryOp = z.infer<typeof QueryOp>

/** 연산자 표시 이름 — 빌더 드롭다운은 기호가 아니라 이 말을 쓴다. */
export const OP_LABEL: Readonly<Record<QueryOp, string>> = Object.freeze({
  '=': '=',
  '!=': '≠',
  in: '~중 하나',
  'not in': '~중 아무것도',
  '>': '>',
  '<': '<',
  '>=': '≥',
  '<=': '≤',
  '~': '포함',
  'is empty': '비어 있음',
  'is not empty': '비어 있지 않음',
})

/** 값을 받지 않는 연산자. 빌더는 이때 값 칸을 **그리지 않는다**(빈 칸을 남기지 않는다). */
export function opTakesValue(op: QueryOp): boolean {
  return op !== 'is empty' && op !== 'is not empty'
}

const EQ = ['=', '!=', 'in', 'not in', 'is empty', 'is not empty'] as const satisfies readonly QueryOp[]
const ORD = ['=', '!=', '>', '<', '>=', '<=', 'is empty', 'is not empty'] as const satisfies readonly QueryOp[]

export const PRIORITY_LABEL: Readonly<Record<string, string>> = Object.freeze({
  highest: '최고', high: '높음', normal: '보통', low: '낮음', lowest: '최저',
})
export const TYPE_LABEL: Readonly<Record<string, string>> = Object.freeze({
  story: '스토리', task: '태스크', bug: '버그', subtask: '하위 태스크',
})
export const CATEGORY_LABEL: Readonly<Record<string, string>> = Object.freeze({
  todo: '할 일', doing: '진행 중', done: '완료',
})

const invert = (m: Readonly<Record<string, string>>): Record<string, string> =>
  Object.fromEntries(Object.entries(m).map(([k, v]) => [v, k]))

export const QUERY_FIELDS: readonly QueryFieldDef[] = Object.freeze([
  { name: 'epic', label: '에픽', kind: 'ref', aliases: ['에픽'], ops: EQ },
  { name: 'status', label: '상태', kind: 'ref', aliases: ['상태'], ops: EQ },
  {
    name: 'status.category', label: '상태 범주', kind: 'enum', aliases: ['상태범주', '범주'],
    ops: EQ, values: invert(CATEGORY_LABEL),
  },
  { name: 'assignee', label: '담당', kind: 'ref', aliases: ['담당', '담당자'], ops: EQ },
  { name: 'reporter', label: '보고자', kind: 'ref', aliases: ['보고자'], ops: EQ },
  { name: 'sprint', label: '스프린트', kind: 'ref', aliases: ['스프린트'], ops: EQ },
  { name: 'type', label: '타입', kind: 'enum', aliases: ['타입', '유형'], ops: EQ, values: invert(TYPE_LABEL) },
  { name: 'priority', label: '우선순위', kind: 'enum', aliases: ['우선순위'], ops: EQ, values: invert(PRIORITY_LABEL) },
  { name: 'label', label: '라벨', kind: 'text', aliases: ['라벨'], ops: EQ },
  { name: 'due', label: '마감', kind: 'date', aliases: ['마감', '마감일'], ops: ORD },
  { name: 'size', label: '크기', kind: 'number', aliases: ['크기'], ops: ORD },
  { name: 'text', label: '본문', kind: 'text', aliases: ['본문', '텍스트'], ops: ['~'] },
])

const FIELD_BY_NAME = new Map<string, QueryFieldDef>()
for (const f of QUERY_FIELDS) {
  FIELD_BY_NAME.set(f.name.toLowerCase(), f)
  for (const a of f.aliases) FIELD_BY_NAME.set(a.toLowerCase(), f)
}

export function findField(name: string): QueryFieldDef | undefined {
  return FIELD_BY_NAME.get(name.toLowerCase())
}

// ───────────────────────────── AST ─────────────────────────────

export type QueryNode = QueryCond | QueryGroup

export interface QueryCond {
  kind: 'cond'
  field: string
  op: QueryOp
  /** 값 없는 연산자(`비어 있음`)는 빈 배열. */
  values: string[]
}

export interface QueryGroup {
  kind: 'group'
  join: 'and' | 'or'
  nodes: QueryNode[]
}

const QueryNodeSchema: z.ZodType<QueryNode> = z.lazy(() =>
  z.union([
    z.object({ kind: z.literal('cond'), field: z.string(), op: QueryOp, values: z.array(z.string()) }).strict(),
    z.object({ kind: z.literal('group'), join: z.enum(['and', 'or']), nodes: z.array(QueryNodeSchema) }).strict(),
  ]),
)
export const QueryNode = QueryNodeSchema

/** 오류는 **어느 글자가 왜 틀렸는지**까지 말한다. 화면은 from~to 를 밑줄 친다. */
export interface QueryError {
  message: string
  from: number
  to: number
}

export interface ParseResult {
  node: QueryGroup | null
  errors: QueryError[]
}

// ─────────────────────────── 토크나이저 ───────────────────────────

type TokKind = 'word' | 'string' | 'op' | 'lparen' | 'rparen' | 'comma'
interface Tok { kind: TokKind; text: string; from: number; to: number }

const OP_CHARS = new Set(['=', '!', '<', '>', '~'])

function tokenize(src: string): { toks: Tok[]; errors: QueryError[] } {
  const toks: Tok[] = []
  const errors: QueryError[] = []
  let i = 0
  while (i < src.length) {
    const c = src[i]
    if (/\s/.test(c)) { i++; continue }
    if (c === '(') { toks.push({ kind: 'lparen', text: c, from: i, to: i + 1 }); i++; continue }
    if (c === ')') { toks.push({ kind: 'rparen', text: c, from: i, to: i + 1 }); i++; continue }
    if (c === ',') { toks.push({ kind: 'comma', text: c, from: i, to: i + 1 }); i++; continue }
    if (c === '"' || c === "'") {
      const start = i
      i++
      let out = ''
      while (i < src.length && src[i] !== c) {
        if (src[i] === '\\' && i + 1 < src.length) { out += src[i + 1]; i += 2; continue }
        out += src[i]; i++
      }
      if (i >= src.length) {
        errors.push({ message: '따옴표가 닫히지 않았습니다.', from: start, to: src.length })
        toks.push({ kind: 'string', text: out, from: start, to: src.length })
        break
      }
      i++
      toks.push({ kind: 'string', text: out, from: start, to: i })
      continue
    }
    if (OP_CHARS.has(c)) {
      const start = i
      let text = c
      i++
      if (i < src.length && src[i] === '=') { text += '='; i++ }
      toks.push({ kind: 'op', text, from: start, to: i })
      continue
    }
    const start = i
    while (i < src.length && !/[\s(),"']/.test(src[i]) && !OP_CHARS.has(src[i])) i++
    toks.push({ kind: 'word', text: src.slice(start, i), from: start, to: i })
  }
  return { toks, errors }
}

const isKeyword = (t: Tok | undefined, kw: string): boolean =>
  !!t && t.kind === 'word' && t.text.toLowerCase() === kw

// ──────────────────────────── 파서 ────────────────────────────

/**
 * 텍스트 → AST. **부분적으로 틀려도 최대한 읽는다** — 한 글자 오타에
 * 조건 전체가 사라지면 사람이 고칠 대상을 잃는다(시안 Issues2).
 */
export function parseQuery(src: string): ParseResult {
  const { toks, errors } = tokenize(src)
  let p = 0

  const peek = (): Tok | undefined => toks[p]
  const eof = (): number => (toks.length ? toks[toks.length - 1].to : src.length)

  function parseValue(): { text: string; tok: Tok } | null {
    const t = peek()
    if (!t || t.kind === 'rparen' || t.kind === 'comma') return null
    if (t.kind === 'word' || t.kind === 'string') { p++; return { text: t.text, tok: t } }
    return null
  }

  function parseCond(): QueryNode | null {
    const nameTok = peek()
    if (!nameTok) {
      errors.push({ message: '조건이 비었습니다.', from: eof(), to: eof() })
      return null
    }
    if (nameTok.kind !== 'word' && nameTok.kind !== 'string') {
      p++
      errors.push({ message: `«${nameTok.text}»는 필드 이름이 아닙니다.`, from: nameTok.from, to: nameTok.to })
      return null
    }
    p++
    const def = findField(nameTok.text)
    if (!def) {
      errors.push({ message: `«${nameTok.text}»는 알 수 없는 필드입니다.`, from: nameTok.from, to: nameTok.to })
    }

    // 값 없는 연산자 — `비어 있음` · `is empty`
    const emptyOp = readEmptyOp()
    if (emptyOp) {
      return def ? { kind: 'cond', field: def.name, op: emptyOp, values: [] } : null
    }

    const opTok = peek()
    let op: QueryOp | null = null
    if (opTok && opTok.kind === 'op') {
      p++
      const map: Record<string, QueryOp> = { '=': '=', '!=': '!=', '>': '>', '<': '<', '>=': '>=', '<=': '<=', '~': '~' }
      op = map[opTok.text] ?? null
      if (!op) errors.push({ message: `«${opTok.text}»는 알 수 없는 연산자입니다.`, from: opTok.from, to: opTok.to })
    } else if (isKeyword(opTok, 'in')) {
      p++; op = 'in'
    } else if (isKeyword(opTok, 'not') && isKeyword(toks[p + 1], 'in')) {
      p += 2; op = 'not in'
    } else {
      const at = opTok ?? nameTok
      errors.push({ message: `«${nameTok.text}» 다음에 연산자가 없습니다.`, from: at.from, to: at.to })
      return null
    }
    if (!op) return null

    if (def && !def.ops.includes(op)) {
      errors.push({
        message: `«${def.label}»에는 «${OP_LABEL[op]}»를 쓸 수 없습니다.`,
        from: opTok!.from, to: opTok!.to,
      })
    }

    // 값
    const values: string[] = []
    if (op === 'in' || op === 'not in') {
      const open = peek()
      if (open?.kind !== 'lparen') {
        const at = open ?? nameTok
        errors.push({ message: '«~중 하나»는 괄호로 값을 묶습니다.', from: at.from, to: at.to })
        return null
      }
      p++
      const valueToks: Array<{ text: string; tok: Tok }> = []
      for (;;) {
        const v = parseValue()
        if (!v) break
        values.push(v.text)
        valueToks.push(v)
        if (peek()?.kind === 'comma') { p++; continue }
        break
      }
      if (peek()?.kind === 'rparen') p++
      else errors.push({ message: '괄호가 닫히지 않았습니다.', from: open.from, to: eof() })
      if (values.length === 0) {
        errors.push({ message: '값이 하나도 없습니다.', from: open.from, to: eof() })
        return null
      }
      // 값 검증은 열거형만 — 참조형(에픽·상태)은 서버가 이름으로 찾는다
      for (const v of valueToks) checkEnum(def, v)
    } else {
      const v = parseValue()
      if (!v) {
        const at = opTok ?? nameTok
        errors.push({ message: `«${nameTok.text}»의 값이 없습니다.`, from: at.from, to: at.to })
        return null
      }
      values.push(v.text)
      checkEnum(def, v)
    }
    return def ? { kind: 'cond', field: def.name, op, values } : null
  }

  function checkEnum(def: QueryFieldDef | undefined, v: { text: string; tok: Tok }): void {
    if (!def || def.kind !== 'enum' || !def.values) return
    if (!(v.text in def.values)) {
      const choices = Object.keys(def.values).join(' · ')
      errors.push({
        message: `«${v.text}»는 «${def.label}»의 값이 아닙니다. 쓸 수 있는 값: ${choices}`,
        from: v.tok.from, to: v.tok.to,
      })
    }
  }

  function readEmptyOp(): QueryOp | null {
    const a = peek()
    if (isKeyword(a, 'is') && isKeyword(toks[p + 1], 'empty')) { p += 2; return 'is empty' }
    if (isKeyword(a, 'is') && isKeyword(toks[p + 1], 'not') && isKeyword(toks[p + 2], 'empty')) { p += 3; return 'is not empty' }
    if (isKeyword(a, '비어')) {
      if (isKeyword(toks[p + 1], '있음')) { p += 2; return 'is empty' }
      if (isKeyword(toks[p + 1], '있지') && isKeyword(toks[p + 2], '않음')) { p += 3; return 'is not empty' }
    }
    return null
  }

  function parsePrimary(): QueryNode | null {
    const t = peek()
    if (t?.kind === 'lparen') {
      p++
      const inner = parseOr()
      if (peek()?.kind === 'rparen') p++
      else errors.push({ message: '괄호가 닫히지 않았습니다.', from: t.from, to: eof() })
      return inner
    }
    return parseCond()
  }

  function parseAnd(): QueryNode | null {
    const nodes: QueryNode[] = []
    const first = parsePrimary()
    if (first) nodes.push(first)
    while (isKeyword(peek(), 'and') || isKeyword(peek(), '그리고')) {
      p++
      const n = parsePrimary()
      if (n) nodes.push(n)
    }
    if (nodes.length === 0) return null
    if (nodes.length === 1) return nodes[0]
    return { kind: 'group', join: 'and', nodes }
  }

  function parseOr(): QueryNode | null {
    const nodes: QueryNode[] = []
    const first = parseAnd()
    if (first) nodes.push(first)
    while (isKeyword(peek(), 'or') || isKeyword(peek(), '또는')) {
      p++
      const n = parseAnd()
      if (n) nodes.push(n)
    }
    if (nodes.length === 0) return null
    if (nodes.length === 1) return nodes[0]
    return { kind: 'group', join: 'or', nodes }
  }

  if (!src.trim()) return { node: { kind: 'group', join: 'and', nodes: [] }, errors: [] }

  const root = parseOr()
  const rest = peek()
  if (rest) {
    errors.push({ message: `«${rest.text}»부터는 읽을 수 없습니다.`, from: rest.from, to: eof() })
  }

  const node: QueryGroup | null = root
    ? root.kind === 'group' ? root : { kind: 'group', join: 'and', nodes: [root] }
    : null
  return { node, errors }
}

// ─────────────────────────── 포매터 ───────────────────────────

const NEEDS_QUOTE = /[\s(),"']/

function quote(v: string): string {
  if (v === '') return '""'
  return NEEDS_QUOTE.test(v) ? `"${v.replace(/"/g, '\\"')}"` : v
}

/** AST → 텍스트. 빌더에서 바꾼 것이 **즉시** 텍스트에 뜬다(양방향 동기화). */
export function formatQuery(node: QueryNode | null): string {
  if (!node) return ''
  if (node.kind === 'cond') {
    if (!opTakesValue(node.op)) return `${node.field} ${node.op}`
    if (node.op === 'in' || node.op === 'not in') {
      return `${node.field} ${node.op} (${node.values.map(quote).join(', ')})`
    }
    return `${node.field} ${node.op} ${quote(node.values[0] ?? '')}`
  }
  if (node.nodes.length === 0) return ''
  const join = node.join === 'and' ? ' AND ' : ' OR '
  return node.nodes
    .map((n) => (n.kind === 'group' && n.nodes.length > 1 ? `(${formatQuery(n)})` : formatQuery(n)))
    .filter((s) => s !== '')
    .join(join)
}

/** 칩 한 줄로 줄여 쓴 말 — «에픽 = 온보딩 개선». 조건 칩이 이 문자열을 쓴다. */
export function condLabel(c: QueryCond): string {
  const def = findField(c.field)
  const label = def?.label ?? c.field
  if (!opTakesValue(c.op)) return `${label} ${OP_LABEL[c.op]}`
  return `${label} ${OP_LABEL[c.op]} ${c.values.join(', ')}`
}
