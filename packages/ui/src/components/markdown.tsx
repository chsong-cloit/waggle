import type { ReactNode } from 'react'
import { cn } from '@/lib/cn'
import { CopyButton } from '@/components/primitives'

/**
 * `Markdown` — 모델이 낸 답을 **읽을 수 있는 모양으로** 그린다.
 *
 * 전에는 `whitespace-pre-wrap` 한 줄이었다. 서버가 저장하는 답은 전부 마크다운인데
 * 화면은 그것을 글자 그대로 찍었다 — `**굵게**` 는 별표가 보이고, `## 제목` 은
 * 우물 정이 보이고, 코드 블록은 백틱 세 개와 함께 본문 글꼴로 나왔다.
 * **코딩 세션인데 코드가 코드로 보이지 않았다.**
 *
 * 라이브러리를 들이지 않는다 — 이 패키지는 `react` 말고 의존성이 없고, 답에 실제로
 * 나오는 문법은 아래가 전부다. HTML 로 만들지도 않는다(`dangerouslySetInnerHTML` 없음) —
 * 모델이 낸 문자열을 그대로 DOM 으로 세울 이유가 없다. 전부 React 엘리먼트로 짓는다.
 *
 * `_밑줄_` 기울임은 **일부러 뺐다** — `INDEX_STATE_LABEL` 같은 식별자가 본문에 그냥
 * 나오는데 그걸 기울임으로 먹어 버린다. 굵게·기울임은 별표로만 받는다.
 */
export function Markdown({ text, size = 'sm', className }: { text: string; size?: Size; className?: string }) {
  const blocks = parse(text)
  return (
    <div className={cn(BODY[size], 'text-foreground [&>*:first-child]:mt-0', className)}>
      {blocks.map((b, i) => <Block key={i} block={b} k={`b${i}`} size={size} />)}
    </div>
  )
}

/**
 * 두 크기만 있다. `md` 는 **답 본문** — 화면에서 제일 중요한 글이라 제일 작으면 안 된다.
 * `sm` 은 답 안이 아닌 자리(산출물 설명 따위)에서 주변 글과 키를 맞출 때.
 */
export type Size = 'sm' | 'md'
const BODY: Record<Size, string> = { sm: 'text-body-sm', md: 'text-body' }

// ────────────────────────── 줄 안 ──────────────────────────

/**
 * 인라인 문법. 순서가 곧 우선순위다 — 코드가 제일 먼저라야 `` `**` `` 같은 것이
 * 굵게로 새지 않고, 굵게가 기울임보다 먼저라야 `**x**` 가 `*` 둘로 쪼개지지 않는다.
 */
const INLINE_SRC = [
  '`([^`\\n]+)`', //                       1 — 인라인 코드
  '\\*\\*([\\s\\S]+?)\\*\\*', //           2 — 굵게
  '\\*([^*\\n]+)\\*', //                   3 — 기울임
  '~~([\\s\\S]+?)~~', //                   4 — 취소선
  '\\[([^\\]\\n]+)\\]\\(([^)\\s]+)\\)', // 5·6 — 링크
].join('|')

function inline(src: string, k: string): ReactNode[] {
  // 정규식을 **호출마다 새로 만든다.** 굵게 안에서 다시 자기를 부르는데,
  // 하나를 나눠 쓰면 안쪽 호출이 `lastIndex` 를 밟아 바깥 루프가 어긋난다.
  const re = new RegExp(INLINE_SRC, 'g')
  const out: ReactNode[] = []
  let last = 0
  let m: RegExpExecArray | null

  while ((m = re.exec(src)) !== null) {
    if (m.index > last) out.push(src.slice(last, m.index))
    const key = `${k}-${m.index}`
    if (m[1] !== undefined) {
      out.push(
        // 테두리 없이 옅은 면만 — 줄글 안의 칩이 줄마다 튀면 문단이 얼룩처럼 보인다(디자인 점검).
        <code key={key} className="rounded-sm bg-inset/55 px-[0.3em] py-px font-mono text-[0.9em] text-foreground">
          {m[1]}
        </code>,
      )
    } else if (m[2] !== undefined) {
      out.push(<strong key={key} className="font-semibold text-foreground">{inline(m[2], key)}</strong>)
    } else if (m[3] !== undefined) {
      out.push(<em key={key} className="italic">{inline(m[3], key)}</em>)
    } else if (m[4] !== undefined) {
      out.push(<del key={key} className="text-ink-secondary">{inline(m[4], key)}</del>)
    } else {
      out.push(<Link key={key} label={m[5]} href={m[6]} k={key} />)
    }
    last = m.index + m[0].length
  }
  if (last < src.length) out.push(src.slice(last))
  return out
}

/** 링크. **아는 주소만 링크로 만든다** — 모델이 낸 `javascript:` 를 누를 수 있게 두지 않는다. */
function Link({ label, href, k }: { label: string; href: string; k: string }) {
  const safe = /^(https?:\/\/|#|\/)/i.test(href)
  if (!safe) return <>{inline(label, k)}</>
  const external = /^https?:/i.test(href)
  return (
    <a
      href={href}
      {...(external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
      className="text-accent underline underline-offset-2 hover:text-accent-hover"
    >
      {inline(label, k)}
    </a>
  )
}

// ────────────────────────── 덩어리 ──────────────────────────

interface Item { depth: number; ordered: boolean; text: string }
interface Node { ordered: boolean; text: string; children: Node[] }

type Chunk =
  | { t: 'code'; lang: string; code: string }
  | { t: 'head'; level: number; text: string }
  | { t: 'quote'; text: string }
  | { t: 'hr' }
  | { t: 'list'; items: Item[] }
  | { t: 'table'; head: string[]; rows: string[][] }
  | { t: 'p'; text: string }

const FENCE = /^\s*(?:```|~~~)\s*([\w+-]*)\s*$/
const HEAD = /^(#{1,6})\s+(.*)$/
const HR = /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/
const QUOTE = /^\s*>\s?(.*)$/
const LIST = /^(\s*)(?:([-*+])|(\d+)[.)])\s+(.*)$/
const DIVIDER = /^\s*\|?[\s:|-]*-[\s:|-]*\|?\s*$/

function parse(src: string): Chunk[] {
  const lines = src.replace(/\r\n?/g, '\n').split('\n')
  const out: Chunk[] = []
  let i = 0

  while (i < lines.length) {
    const line = lines[i]

    if (!line.trim()) { i++; continue }

    // 코드 블록 — 닫는 울타리가 없으면 끝까지가 코드다(잘린 스트림에서 흔하다).
    const fence = FENCE.exec(line)
    if (fence) {
      const body: string[] = []
      i++
      while (i < lines.length && !FENCE.test(lines[i])) { body.push(lines[i]); i++ }
      i++ // 닫는 울타리
      out.push({ t: 'code', lang: fence[1], code: body.join('\n') })
      continue
    }

    const head = HEAD.exec(line)
    if (head) { out.push({ t: 'head', level: head[1].length, text: head[2] }); i++; continue }

    if (HR.test(line)) { out.push({ t: 'hr' }); i++; continue }

    const quote = QUOTE.exec(line)
    if (quote) {
      const body = [quote[1]]
      i++
      while (i < lines.length) {
        const q = QUOTE.exec(lines[i])
        if (!q) break
        body.push(q[1]); i++
      }
      out.push({ t: 'quote', text: body.join('\n') })
      continue
    }

    // 표 — 다음 줄이 구분선일 때만. 그냥 세로줄이 섞인 문장을 표로 오해하지 않는다.
    if (line.includes('|') && i + 1 < lines.length && DIVIDER.test(lines[i + 1]) && lines[i + 1].includes('|')) {
      const head2 = cells(line)
      const rows: string[][] = []
      i += 2
      while (i < lines.length && lines[i].includes('|') && lines[i].trim()) { rows.push(cells(lines[i])); i++ }
      out.push({ t: 'table', head: head2, rows })
      continue
    }

    if (LIST.test(line)) {
      const items: Item[] = []
      while (i < lines.length) {
        const li = LIST.exec(lines[i])
        if (li) {
          items.push({ depth: Math.floor(li[1].length / 2), ordered: li[2] === undefined, text: li[4] })
          i++
          continue
        }
        // 항목에 딸린 이어지는 줄 — 들여쓴 채로 이어 적은 문장은 그 항목의 것이다.
        if (items.length > 0 && lines[i].trim() && /^\s{2,}/.test(lines[i])) {
          items[items.length - 1].text += ` ${lines[i].trim()}`
          i++
          continue
        }
        break
      }
      out.push({ t: 'list', items })
      continue
    }

    // 문단 — 빈 줄이나 다른 덩어리가 나올 때까지.
    const para: string[] = []
    while (i < lines.length && lines[i].trim() && !FENCE.test(lines[i]) && !HEAD.test(lines[i])
      && !HR.test(lines[i]) && !QUOTE.test(lines[i]) && !LIST.test(lines[i])) {
      para.push(lines[i]); i++
    }
    out.push({ t: 'p', text: para.join('\n') })
  }

  return out
}

function cells(line: string): string[] {
  return line.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim())
}

/** 들여쓰기 깊이를 실제 중첩으로 세운다. 한 단계를 건너뛴 목록은 한 칸만 들어간다. */
function tree(items: Item[]): Node[] {
  const root: Node[] = []
  const path: Node[][] = [root]
  for (const it of items) {
    const d = Math.min(it.depth, path.length - 1)
    path.length = d + 1
    const node: Node = { ordered: it.ordered, text: it.text, children: [] }
    path[d].push(node)
    path.push(node.children)
  }
  return root
}

const HEAD_CLASS: Record<number, string> = {
  1: 'text-heading font-semibold',
  2: 'text-heading-sm font-semibold',
  3: 'text-body font-semibold',
}

function Block({ block: b, k, size }: { block: Chunk; k: string; size: Size }) {
  switch (b.t) {
    case 'code':
      return <CodeBlock lang={b.lang} code={b.code} />

    case 'head':
      return (
        <p className={cn('m-0 mt-4 text-foreground', HEAD_CLASS[b.level] ?? `${BODY[size]} font-semibold`)}>
          {inline(b.text, k)}
        </p>
      )

    case 'hr':
      return <hr className="my-3 border-0 border-t border-line" />

    case 'quote':
      return (
        <p className={cn('m-0 mt-2 whitespace-pre-wrap border-l-2 border-line-strong pl-3 leading-relaxed text-ink-secondary', BODY[size])}>
          {inline(b.text, k)}
        </p>
      )

    case 'list':
      return <List nodes={tree(b.items)} k={k} size={size} top />

    case 'table':
      return (
        <div className="mt-2 overflow-x-auto">
          <table className={cn('w-full border-collapse', BODY[size])}>
            <thead>
              <tr className="border-b border-line text-left">
                {b.head.map((h, j) => (
                  <th key={j} className="whitespace-nowrap px-2 py-1.5 text-label font-semibold text-ink-secondary">
                    {inline(h, `${k}-h${j}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {b.rows.map((r, ri) => (
                <tr key={ri} className="border-b border-line">
                  {r.map((c, ci) => (
                    <td key={ci} className="px-2 py-1.5 align-top text-foreground">{inline(c, `${k}-${ri}-${ci}`)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )

    default:
      return (
        <p className={cn('m-0 mt-2 whitespace-pre-wrap leading-relaxed text-foreground', BODY[size])}>
          {inline(b.text, k)}
        </p>
      )
  }
}

function List({ nodes, k, size, top }: { nodes: Node[]; k: string; size: Size; top?: boolean }) {
  if (nodes.length === 0) return null
  const ordered = nodes[0].ordered
  const Tag = ordered ? 'ol' : 'ul'
  return (
    <Tag className={cn('m-0 pl-5 text-foreground', BODY[size], top ? 'mt-2' : 'mt-0.5', ordered ? 'list-decimal' : 'list-disc')}>
      {nodes.map((n, i) => (
        <li key={i} className="py-0.5 leading-relaxed">
          {inline(n.text, `${k}-${i}`)}
          <List nodes={n.children} k={`${k}-${i}c`} size={size} />
        </li>
      ))}
    </Tag>
  )
}

/**
 * 코드 한 덩어리. **가져갈 수 있어야 한다** — 답에 코드가 나왔는데 손으로 긁어야
 * 한다면 그 코드는 절반만 준 것이다.
 */
function CodeBlock({ lang, code }: { lang: string; code: string }) {
  return (
    <div className="mt-2 overflow-hidden rounded-md bg-code-surface">
      <div className="flex items-center gap-2 px-2.5 pt-1.5">
        <span className="font-mono text-mono-sm text-ink-secondary">{lang || 'text'}</span>
        <div className="flex-1" />
        <CopyButton text={code} />
      </div>
      <pre className="m-0 overflow-x-auto px-2.5 pb-2.5 pt-1 font-mono text-mono leading-relaxed text-foreground">
        <code>{code}</code>
      </pre>
    </div>
  )
}
