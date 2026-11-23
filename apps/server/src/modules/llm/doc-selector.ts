import { ulid } from 'ulid'
import type { PrismaService } from '../../prisma.service.js'
import { clipSection, docScopeWhere, docSummarySection, type Section } from './grounding.js'
import {
  OUTLINE_HEADINGS,
  sectionCap,
  STALE_MARK,
  catalogAbout,
  catalogLine,
  docExpandRule,
  docLabel,
  parseDocExpand,
  parseKeywords,
  planDocContext,
  type DocCandidate,
  type DocContextReport,
} from './doc-context.js'

/**
 * 팀 문서 맥락 — **고르는 판정**(`doc-context.ts`)에 DB 를 붙인 것.
 *
 * 문서를 싣는 자리(문서 세션 · 에픽 AI · 이슈 AI · 코딩 세션)가 전부 이 함수 하나를 쓴다.
 * 자리마다 따로 고르면 「문서 세션에서는 보이는데 코딩 세션에서는 안 보이는」 문서가 생기고,
 * 그 차이는 화면에서 설명되지 않는다 — 실제로 코딩 세션만 전체 공통 문서를 못 읽고 있었다.
 */

/** 글 모델 경로에서 문서가 입력 자리에서 가져가는 몫. 나머지는 요청·이슈·첨부·지난 대화 자리다. */
export const DOC_SHARE_TEXT = 0.4

/**
 * 코딩 세션에서 문서가 **창 전체**에서 가져가는 몫. 글 경로보다 훨씬 작다 — 에이전트 루프는
 * 도구 결과와 대화가 창을 먹고, 문서 본문은 필요하면 `read_doc` 으로 가져올 수 있다.
 */
export const DOC_SHARE_CODE = 0.08

/** 아무리 좁아도 이만큼은 둔다 — 절 한두 개는 실을 수 있어야 고르는 뜻이 있다. */
const MIN_DOC_BUDGET = 1_500

/**
 * 코딩 세션의 문서 예산(토큰 어림) — 창이 작아도 절 몇 개와 목록은 실리게 바닥을 둔다.
 *
 * 창의 8% 는 큰 창(327k)을 보고 정한 몫이다. 32k 창에서는 2,621 이 되어 **절 하나**가 들어가면 끝났고,
 * 스물네 건 가운데 스무 건이 목록에서도 빠졌다. 바닥은 6,000(절 서넛 + 목록 열 줄쯤), 다만 창의 4분의 1 은 넘지 않는다.
 *
 * 사람이 문서를 **고정**했으면 창의 5분의 1 을 더 준다 — 「꼭 볼 것」으로 고른 문서가 한 절로 끝나지 않게.
 * 고정 문서가 예산을 넘으면 요청과 맞는 절부터 실리고, 나머지 절은 제목으로 알려 준다(`read_doc` 의 section).
 */
export const CODE_DOC_FLOOR = 6_000
export const CODE_PINNED_SHARE = 0.2
export function codeDocBudget(windowTokens: number, pinnedCount: number): number {
  const base = Math.min(Math.max(docBudget(windowTokens, DOC_SHARE_CODE), CODE_DOC_FLOOR), Math.max(MIN_DOC_BUDGET, Math.floor(windowTokens * 0.25)))
  return base + (pinnedCount > 0 ? Math.floor(windowTokens * CODE_PINNED_SHARE) : 0)
}

/** 입력 자리 → 문서 예산(토큰 어림). */
export function docBudget(inputRoom: number, share = DOC_SHARE_TEXT): number {
  return Math.max(MIN_DOC_BUDGET, Math.floor(inputRoom * share))
}

/** 범위 안 승인본 — 고를 후보. 본문은 **승인본**만 읽는다(편집 중 `Doc.body` 는 안 본다, A-8). */
export async function loadDocCandidates(prisma: PrismaService, epicId: string | null): Promise<DocCandidate[]> {
  const docs = await prisma.doc.findMany({
    where: docScopeWhere(epicId) as never,
    select: { id: true, title: true, epicId: true, updatedAt: true, currentSnapshotId: true },
  })
  const ids = docs.map((d) => d.currentSnapshotId).filter((x): x is string => !!x)
  if (ids.length === 0) return []
  const snaps = await prisma.docSnapshot.findMany({
    where: { id: { in: ids } },
    select: {
      id: true, summary: true, keywords: true,
      sections: { orderBy: { order: 'asc' }, select: { anchor: true, heading: true, body: true, summary: true } },
    },
  })
  const bySnap = new Map(snaps.map((s) => [s.id, s]))
  // 가리키는 코드가 바뀐 게시본 — 사람이 «확인했습니다» 로 내리지 않은 것. 실을 때 그렇다고 말한다
  const stale = new Set(
    (await prisma.docStale.findMany({ where: { snapshotId: { in: ids }, confirmedAt: null }, select: { snapshotId: true } }))
      .map((r) => r.snapshotId),
  )
  const out: DocCandidate[] = []
  for (const d of docs) {
    const snap = d.currentSnapshotId ? bySnap.get(d.currentSnapshotId) : undefined
    if (!snap) continue
    out.push({
      docId: d.id,
      title: d.title,
      epicId: d.epicId,
      snapshotId: snap.id,
      summary: snap.summary,
      keywords: parseKeywords(snap.keywords),
      updatedAt: d.updatedAt.getTime(),
      sections: snap.sections,
      ...(stale.has(snap.id) ? { stale: true } : {}),
    })
  }
  return out
}

/** 한 번의 호출에 실을 팀 문서. */
export interface DocContext {
  /** 실린 절 — 고정·관련 문서의 절. 근거 목록에 그대로 들어간다. */
  sections: Section[]
  /** 목록 줄(`D1`…) — 근거 목록 **뒤**에 붙인다. 모델이 인용하면 «문서 요약» 근거가 된다. */
  catalog: Section[]
  /** 목록 문서 — 자리 번호가 곧 `D1·D2…` 다. 펼치기 해석에 그대로 쓴다. */
  catalogDocs: DocCandidate[]
  /** 목록 가운데 제목만 실리는 문서 — `catalogDocs` 의 뒤쪽이다(자리 번호는 그대로 `D` 이름이다). */
  briefIds: ReadonlySet<string>
  /** 고정 문서에서 싣지 못한 절의 제목 — 문서 id → 제목들. 코딩 세션이 「이 문서의 다른 절」 로 알려 준다. */
  outlines: ReadonlyMap<string, string[]>
  /** 펼치기 규칙. 목록이 없거나 펼치기를 받지 않는 자리면 빈 문자열. */
  rule: string
  report: DocContextReport
}

/** 문서 절 하나를 근거 절로. 종류를 비워 두면 `doc_section` 이다. */
function sectionOf(doc: DocCandidate, anchor: string): Section | null {
  const s = doc.sections.find((x) => x.anchor === anchor)
  if (!s) return null
  // 낡았을 수 있는 문서는 제목 옆에 그렇다고 적는다 — 모델이 읽는 머리와 사람이 보는 근거 칩이 같은 말을 한다
  const docTitle = doc.stale ? `${doc.title} (${STALE_MARK})` : doc.title
  return { docId: doc.docId, docTitle, snapshotId: doc.snapshotId, anchor: s.anchor, heading: s.heading, body: s.body }
}

/**
 * 요청에 맞춰 팀 문서를 고른다.
 *
 * `query` 는 «이번에 무엇을 하려는가» 를 담은 글이다 — 사람이 친 요청에 지금 이슈의 제목·설명,
 * 에픽의 목표 같은 것을 붙여 준다. 그 글에 문서의 핵심어·제목·절 제목이 들어 있으면 관련 문서다.
 *
 * `expandable` — 모델이 `펼치기: D3` 으로 본문을 달라고 할 수 있는 자리인가. 문서 세션은
 * 그렇고(두 번 부를 수 있다), 에픽·이슈 AI 는 아니다(한 번에 JSON 을 받는다). 펼칠 수 없는
 * 자리에서도 목록은 싣는다 — 「이런 문서가 있다」를 알면 요약을 인용할 수 있다.
 */
export async function selectDocContext(
  prisma: PrismaService,
  opts: {
    epicId: string | null
    query: string
    pinned?: readonly string[]
    budgetTokens: number
    withCatalog?: boolean
    expandable?: boolean
    expandMax?: number
  },
): Promise<DocContext> {
  const docs = await loadDocCandidates(prisma, opts.epicId)
  const withCatalog = opts.withCatalog ?? true
  const plan = planDocContext({
    docs,
    query: opts.query,
    epicId: opts.epicId,
    pinned: new Set(opts.pinned ?? []),
    budgetTokens: opts.budgetTokens,
    withCatalog,
  })
  const byId = new Map(docs.map((d) => [d.docId, d]))

  const sections: Section[] = []
  for (const l of plan.load) {
    const doc = byId.get(l.docId)
    if (!doc) continue
    for (const a of l.anchors) {
      const s = sectionOf(doc, a)
      if (s) sections.push(s)
    }
  }

  const catalogDocs = plan.catalog.map((id) => byId.get(id)).filter((d): d is DocCandidate => !!d)
  const briefIds = new Set(plan.brief)
  const catalog = catalogDocs.map((d, i) =>
    // 제목과 `D3` 은 절 머리(`[n] 제목 §D3 요약`)에 이미 실린다 — 본문에는 요약·핵심어만.
    // 제목만 싣는 문서는 본문 자리에 그렇다고만 적는다(요약을 실을 자리가 없었다).
    docSummarySection({
      docId: d.docId, title: d.title, snapshotId: d.snapshotId, label: docLabel(i),
      line: briefIds.has(d.docId) ? '(제목만 — 요약을 실을 자리가 없었습니다)' : catalogAbout(d),
    }),
  )
  const outlines = new Map(plan.load.filter((l) => l.rest && l.rest.length > 0).map((l) => [l.docId, l.rest!]))

  return {
    sections,
    catalog,
    catalogDocs,
    briefIds,
    outlines,
    // 상한이 0 이면 펼치기를 받지 않는 자리다 — 규칙을 실으면 모델은 펼쳐 달라고 하고, 우리는 펼치지 않는다.
    rule: opts.expandable && catalogDocs.length > 0 && (opts.expandMax ?? 2) > 0 ? docExpandRule(opts.expandMax ?? 2) : '',
    report: {
      scope: docs.length,
      loaded: plan.load.map((l) => {
        const doc = byId.get(l.docId)
        return {
          docId: l.docId,
          title: doc?.title ?? l.docId,
          reason: l.reason,
          sections: l.anchors.map((a) => doc?.sections.find((s) => s.anchor === a)?.heading ?? a),
          matched: l.matched,
          // 앞부분만 실린 절이 있으면 그것도 «일부» 다 — 조용히 자르지 않는다(A-9).
          cut: l.cut || l.trimmed > 0,
          trimmed: l.trimmed,
        }
      }),
      listed: catalogDocs.length,
      brief: plan.brief.length,
      omitted: plan.omitted.length,
      usedTokens: plan.usedTokens,
      budgetTokens: plan.budgetTokens,
    },
  }
}

/** 모델이 펼쳐 달라고 한 목록 문서 — 0-based 자리 번호. 첫 줄만 본다. */
export function docPicks(reply: string, ctx: DocContext, max: number): number[] {
  return parseDocExpand(reply, ctx.catalogDocs.length, max)
}

/**
 * 지목된 목록 문서의 **본문 절**을 싣는다.
 *
 * 펼친 만큼 기록(`report.loaded`)에도 «펼침» 으로 더한다 — 펼친 사실이 남지 않으면
 * 「그 문서는 요약만 봤다」로 기록이 거짓말을 한다. 예산을 넘는 절은 싣지 않고 «잘림» 으로 적는다.
 *
 * 펼친 절은 **통째로** 싣는다(`whole`). 예산은 절 전체 길이로 여기서 쟀다 — 렌더할 때 다시
 * 1,200자로 자르면 「펼치기 16,000자」가 실제로는 절마다 앞머리뿐이 된다.
 */
export function expandDocs(ctx: DocContext, picks: number[], charBudget: number): { sections: Section[]; note: string } {
  const sections: Section[] = []
  const opened: string[] = []
  let used = 0
  for (const i of picks) {
    const doc = ctx.catalogDocs[i]
    if (!doc) continue
    const anchors: string[] = []
    let cut = false
    for (const s of doc.sections) {
      if (!s.body.trim()) continue
      if (used + s.body.length > charBudget) { cut = true; break }
      used += s.body.length
      const sec = sectionOf(doc, s.anchor)
      if (sec) { sections.push({ ...sec, whole: true }); anchors.push(s.anchor) }
    }
    if (anchors.length === 0) continue
    opened.push(`${docLabel(i)} ${doc.title}${cut ? '(일부)' : ''}`)
    ctx.report.loaded.push({
      docId: doc.docId, title: doc.title, reason: 'expand',
      sections: anchors.map((a) => doc.sections.find((s) => s.anchor === a)?.heading ?? a),
      matched: [], cut, trimmed: 0,
    })
  }
  return {
    sections,
    note: opened.length > 0 ? `팀 문서 ${opened.length}건을 펼쳐 읽었습니다. ${opened.join(', ')}.` : '',
  }
}

/** 고를 수 있는 문서 목록 — 화면의 「참조 문서」 고르기 칸. 본문은 싣지 않는다. */
export async function docsInScope(prisma: PrismaService, epicId: string | null) {
  const docs = await prisma.doc.findMany({
    where: docScopeWhere(epicId) as never,
    orderBy: { updatedAt: 'desc' },
    select: { id: true, title: true, epicId: true, currentSnapshotId: true },
  })
  const ids = docs.map((d) => d.currentSnapshotId).filter((x): x is string => !!x)
  const snaps = ids.length > 0
    ? await prisma.docSnapshot.findMany({ where: { id: { in: ids } }, select: { id: true, summary: true, keywords: true } })
    : []
  const bySnap = new Map(snaps.map((s) => [s.id, s]))
  return docs.map((d) => {
    const snap = d.currentSnapshotId ? bySnap.get(d.currentSnapshotId) : undefined
    return { id: d.id, title: d.title, epicId: d.epicId, summary: snap?.summary ?? null, keywords: parseKeywords(snap?.keywords) }
  })
}

/**
 * 세션이 **고정한** 문서 — 맥락 항목 `doc`.
 *
 * 문서 세션과 코딩 세션이 같은 행을 쓴다(둘 다 `WorkSession`). 범위 밖으로 나간 문서
 * (에픽을 옮겼거나 개인 문서로 돌아간 것)는 여기서 걸러진다 — 고정은 «범위 안에서 꼭 볼 것»
 * 이지 범위를 넓히는 문이 아니다(A-9).
 */
export async function pinnedDocIds(prisma: PrismaService, sessionId: string): Promise<string[]> {
  const rows = await prisma.contextItem.findMany({
    where: { sessionId, kind: 'doc', excluded: false },
    select: { refId: true },
  })
  return rows.map((r) => r.refId)
}

/** 고정 문서를 통째로 바꾼다. 범위 밖 문서 id 는 버린다. */
export async function setPinnedDocs(prisma: PrismaService, sessionId: string, epicId: string | null, docIds: string[]): Promise<string[]> {
  const allowed = new Set((await docsInScope(prisma, epicId)).map((d) => d.id))
  const keep = [...new Set(docIds)].filter((id) => allowed.has(id))
  await prisma.contextItem.deleteMany({ where: { sessionId, kind: 'doc' } })
  if (keep.length > 0) {
    await prisma.contextItem.createMany({
      data: keep.map((refId) => ({ id: ulid(), sessionId, kind: 'doc', refId })),
    })
  }
  return keep
}

/**
 * 코딩 세션 시스템 프롬프트에 싣는 **팀 문서 덩어리**.
 *
 * 글 경로(근거 번호 `[n]`)와 달리 여기는 인용 번호가 없다 — 에이전트는 도구로 일한다.
 * 그래서 목록 줄 끝에 «본문은 read_doc 으로» 를 붙여 두고, 뺀 것이 있으면 그 사실과
 * «search_docs 로 찾을 수 있다» 를 적는다 — 없는 줄 알고 지어내지 않게.
 */
export function renderDocBlock(ctx: DocContext): string {
  const r = ctx.report
  if (r.scope === 0) return ''
  const lines: string[] = [
    `## 팀 문서 — 이 에픽과 전체 공통 ${r.scope}건`,
    '요청·지금 이슈와 맞는 절만 실었습니다. 나머지는 아래 목록 한 줄뿐입니다 — 본문이 필요하면 `read_doc`(목록 이름 D3 · 제목 · id)으로, 목록에 없는 말은 `search_docs` 로 찾으세요.',
    '**코드의 자리 · 화면 구조 · API · 조작 방법을 찾을 때는 저장소를 뒤지기 전에 여기서 맞는 문서를 먼저 `read_doc` 으로 읽으세요.** 팀이 이미 적어 둔 것을 다시 찾느라 시간을 쓰지 않습니다. `read_doc` 의 section 에 절 제목 일부를 주면 그 절만 옵니다.',
  ]
  let at = ''
  for (const s of ctx.sections) {
    if (s.docId !== at) {
      lines.push('', `### ${s.docTitle}`)
      at = s.docId
      // 고정 문서인데 다 못 실었으면 — 무엇이 더 있는지 제목으로 알린다(본문은 `read_doc` 의 section 으로)
      const more = ctx.outlines.get(s.docId)
      if (more && more.length > 0) {
        const shown = more.slice(0, OUTLINE_HEADINGS)
        lines.push(`(이 문서는 일부만 실렸습니다. 실리지 않은 절 ${more.length}개: ${shown.join(' / ')}${more.length > shown.length ? ' …' : ''})`)
      }
    }
    // 긴 절은 앞부분만 — 잘랐다고 적는다(본문 전부는 `read_doc` 으로).
    lines.push(`#### ${s.heading}`, clipSection(s.body, sectionCap(s.body)))
    /*
      잘린 절은 **어떻게 마저 읽는지**를 붙인다. 「앞 1,200자만 실었습니다」 만 있을 때 모델은 절차의 앞 단계만 보고
      나머지를 지어내거나 다른 문서에서 찾았다(2026-11-20 — 배포 절차 여섯 단계 가운데 첫 단계만 실렸다).
    */
    if (s.body.trim().length > sectionCap(s.body)) {
      lines.push(`(나머지는 read_doc 에 doc: "${s.docId}", section: "${s.heading}" 을 주면 옵니다. 절차라면 끝까지 읽고 시작하세요.)`)
    }
  }
  if (ctx.catalogDocs.length > 0) {
    lines.push('', '### 목록 (요약만 — 본문은 실려 있지 않습니다)')
    ctx.catalogDocs.forEach((d, i) => lines.push(ctx.briefIds.has(d.docId) ? `- [${docLabel(i)}] ${d.title}` : `- ${catalogLine(docLabel(i), d)}`))
  }
  if (r.omitted > 0) lines.push('', `(자리가 모자라 목록에서도 뺀 문서 ${r.omitted}건 — \`search_docs\` 로 찾을 수 있습니다.)`)
  return lines.join('\n')
}
