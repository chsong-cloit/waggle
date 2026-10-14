import type { PrismaService } from '../../prisma.service.js'
import { SHARED_DOC_STATES } from '../llm/grounding.js'

/**
 * 팀 문서 검색 — **제목만 보지 않는다.**
 *
 * 예전 검색은 제목만 봤고(대소문자도 갈랐다), 문서가 늘면 「본문 어딘가에 롤백 기준이
 * 있었는데」를 찾을 길이 없었다. 이제 네 자리를 본다:
 *  · 제목 · 본문(사람이 화면에서 보는 그 글)
 *  · 승인할 때 적어 둔 **요약 · 핵심어 · 절 제목**(지금 승인본의 것만)
 *
 * 어디서 맞았는지를 같이 돌려준다(`match`) — 결과에 제목만 늘어놓으면 왜 이 문서가 나왔는지
 * 몰라 하나씩 열어 봐야 한다.
 *
 * 상단 통합 검색과 팀 문서 화면의 검색이 **이 함수 하나**를 쓴다. 둘을 따로 두면 같은 말로
 * 찾았는데 두 자리의 결과가 다르다.
 */

/** 보는 사람에게 보이는 문서 — 팀에 내놓은 것 + 내 개인 문서. 상세 조회(`DocService.mine`)와 같은 선. */
export function visibleDocWhere(userId: string) {
  return {
    OR: [
      { state: { in: [...SHARED_DOC_STATES] } },
      { authorId: userId, state: 'personal' },
    ],
  }
}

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
  const contains = { contains: term, mode: 'insensitive' as const }

  // ① 승인본 색인에서 맞은 것 — **지금 승인본**만 센다(지난 판의 요약으로 찾아지면 안 된다).
  const snaps = await prisma.docSnapshot.findMany({
    where: {
      OR: [
        { summary: contains },
        { keywords: contains },
        { sections: { some: { OR: [{ heading: contains }, { summary: contains }] } } },
      ],
    },
    select: { id: true },
    take: 500,
  })

  const scope: Record<string, unknown>[] = [visibleDocWhere(userId)]
  if (opts.epicId !== undefined) scope.push({ epicId: opts.epicId })
  if (opts.state !== undefined) scope.push({ state: opts.state })

  const docs = await prisma.doc.findMany({
    where: {
      AND: [
        ...scope,
        {
          OR: [
            { title: contains },
            { body: contains },
            ...(snaps.length > 0 ? [{ currentSnapshotId: { in: snaps.map((s) => s.id) } }] : []),
          ],
        },
      ],
    },
    orderBy: { updatedAt: 'desc' },
    take: opts.take,
    select: {
      id: true, title: true, state: true, epicId: true, authorId: true, version: true,
      currentSnapshotId: true, updatedAt: true, body: true,
    },
  })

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
      const got = around(text, term)
      if (got) { match = { field, text: got }; break }
    }
    return { ...d, match }
  })
}
