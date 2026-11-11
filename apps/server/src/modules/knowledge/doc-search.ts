import type { PrismaService } from '../../prisma.service.js'
import { visibleDocWhere } from '../llm/grounding.js'
import { wordsOf } from '../llm/doc-context.js'

/**
 * 팀 문서 검색 — **제목만 보지 않는다.**
 *
 * 예전 검색은 제목만 봤고(대소문자도 갈랐다), 문서가 늘면 「본문 어딘가에 롤백 기준이
 * 있었는데」를 찾을 길이 없었다. 이제 네 자리를 본다:
 *  · 제목 · 본문(사람이 화면에서 보는 그 글)
 *  · 승인할 때 적어 둔 **요약 · 핵심어 · 절 제목**(지금 승인본의 것만)
 *
 * **낱말로 나눠 찾는다**(2026-11-11). 「롤백 기준」 은 그 두 낱말이 붙어 있지 않아도 — 제목에 «롤백», 본문에 «기준» 이어도 —
 * 찾는다. 낱말은 전부 맞아야 한다(문서는 길어서, 하나만 맞아도 내면 거의 전부가 나온다). 검색어가 통째로 든 문서가 앞선다.
 *
 * 어디서 맞았는지를 같이 돌려준다(`match`) — 결과에 제목만 늘어놓으면 왜 이 문서가 나왔는지
 * 몰라 하나씩 열어 봐야 한다.
 *
 * 상단 통합 검색과 팀 문서 화면의 검색이 **이 함수 하나**를 쓴다. 둘을 따로 두면 같은 말로
 * 찾았는데 두 자리의 결과가 다르다. 누구에게 보이는지는 `visibleDocWhere`(`grounding.ts`) —
 * 목록·상세·바깥 도구와 같은 선이다.
 */

export type DocMatchField = 'title' | 'summary' | 'keywords' | 'heading' | 'body'

export interface DocHit {
  id: string
  title: string
  state: string
  epicId: string | null
  authorId: string
  version: number
  currentSnapshotId: string | null
  updatedAt: Date
  /** 어디서 맞았나 — 그 앞뒤 글과 함께. */
  match: { field: DocMatchField; text: string } | null
}

/** 맞은 자리 앞뒤로 조금 — 결과 줄에 한 줄로 앉을 만큼. */
function around(text: string, q: string, pad = 40): string | null {
  const at = text.toLowerCase().indexOf(q.toLowerCase())
  if (at < 0) return null
  const from = Math.max(0, at - pad)
  const to = Math.min(text.length, at + q.length + pad)
  return `${from > 0 ? '…' : ''}${text.slice(from, to).replace(/\s+/g, ' ').trim()}${to < text.length ? '…' : ''}`
}

export async function searchDocs(
  prisma: PrismaService,
  userId: string,
  q: string,
  opts: { take: number; epicId?: string; state?: string } = { take: 20 },
): Promise<DocHit[]> {
  const term = q.trim()
  if (!term) return []
  // 낱말이 둘 이상이면 낱말마다 따로 맞춘다(전부 맞아야 한다). 하나면 친 그대로 — 조사가 붙은 채로도 찾는다
  const words = wordsOf(term, 6)
  const parts = words.length > 1 ? words : [term]
  const has = (p: string) => ({ contains: p, mode: 'insensitive' as const })

  const scope: Record<string, unknown>[] = [visibleDocWhere(userId)]
  if (opts.epicId !== undefined) scope.push({ epicId: opts.epicId })
  if (opts.state !== undefined) scope.push({ state: opts.state })

  /*
    ① 승인본 색인에서 맞은 것 — **지금 승인본**만 센다(지난 판의 요약으로 찾아지면 안 된다).

    예전에는 모든 판에서 먼저 500건을 집고 나서 지금 판인지를 봤다. 고쳐 승인하기를 거듭한
    문서가 많으면 그 500건이 **지난 판으로 차서**, 지금 판에만 있는 말로는 문서가 안 찾혔다.
    그래서 범위 안 문서의 지금 판 id 를 먼저 모으고, 그 안에서만 찾는다.
  */
  const current = await prisma.doc.findMany({
    where: { AND: [...scope, { currentSnapshotId: { not: null } }] },
    select: { currentSnapshotId: true },
  })
  const currentIds = current.map((d) => d.currentSnapshotId).filter((x): x is string => !!x)
  // 낱말마다 — 그 낱말이 지금 게시본의 색인(요약·핵심어·절 제목)에 든 게시본
  const indexed = await Promise.all(parts.map(async (p) => (currentIds.length > 0
    ? (await prisma.docSnapshot.findMany({
        where: {
          id: { in: currentIds },
          OR: [
            { summary: has(p) },
            { keywords: has(p) },
            { sections: { some: { OR: [{ heading: has(p) }, { summary: has(p) }] } } },
          ],
        },
        select: { id: true },
      })).map((x) => x.id)
    : [])))

  const found = await prisma.doc.findMany({
    where: {
      AND: [
        ...scope,
        // 낱말 전부가 — 제목이든 본문이든 색인이든 — 어딘가에는 있어야 한다
        ...parts.map((p, i) => ({
          OR: [
            { title: has(p) },
            { body: has(p) },
            ...(indexed[i]!.length > 0 ? [{ currentSnapshotId: { in: indexed[i]! } }] : []),
          ],
        })),
      ],
    },
    orderBy: { updatedAt: 'desc' },
    // 통째로 맞은 문서를 앞세우려면 자르기 전에 넉넉히 읽어야 한다
    take: Math.max(opts.take, 60),
    select: {
      id: true, title: true, state: true, epicId: true, authorId: true, version: true,
      currentSnapshotId: true, updatedAt: true, body: true,
    },
  })
  // 검색어가 통째로 든 문서(제목 → 본문)가 앞선다. 그 안에서는 최근에 바뀐 것부터(읽어 온 차례 그대로)
  const lower = term.toLowerCase()
  const weight = (d: { title: string; body: string }) => (d.title.toLowerCase().includes(lower) ? 2 : d.body.toLowerCase().includes(lower) ? 1 : 0)
  const docs = found
    .map((d, i) => ({ d, i, w: weight(d) }))
    .sort((a, b) => b.w - a.w || a.i - b.i)
    .slice(0, opts.take)
    .map((x) => x.d)

  // 어디서 맞았는지 — 승인본 색인은 한 번에 모아 온다
  const snapIds = docs.map((d) => d.currentSnapshotId).filter((x): x is string => !!x)
  const index = snapIds.length > 0
    ? await prisma.docSnapshot.findMany({
        where: { id: { in: snapIds } },
        select: { id: true, summary: true, keywords: true, sections: { select: { heading: true } } },
      })
    : []
  const bySnap = new Map(index.map((s) => [s.id, s]))

  return docs.map(({ body, ...d }) => {
    const snap = d.currentSnapshotId ? bySnap.get(d.currentSnapshotId) : undefined
    const tries: Array<[DocMatchField, string]> = [
      ['title', d.title],
      ['keywords', snap?.keywords ?? ''],
      ['heading', (snap?.sections ?? []).map((s) => s.heading).join(' · ')],
      ['summary', snap?.summary ?? ''],
      ['body', body],
    ]
    let match: DocHit['match'] = null
    for (const [field, text] of tries) {
      // 통째로 맞은 자리가 있으면 그것을, 없으면 그 자리에서 처음 맞은 낱말의 앞뒤를 보인다
      const got = around(text, term) ?? parts.map((p) => around(text, p)).find((x) => x !== null) ?? null
      if (got) { match = { field, text: got }; break }
    }
    return { ...d, match }
  })
}
