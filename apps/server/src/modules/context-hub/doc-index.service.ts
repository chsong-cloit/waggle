import { Injectable, Logger } from '@nestjs/common'
import { ulid } from 'ulid'
import { PrismaService } from '../../prisma.service.js'

/** 마크다운 헤딩 — 절 경계. 절이 없는 문서는 전체가 한 절이다. */
const HEADING = /^(#{1,6})\s+(.+?)\s*$/

/** 앵커 슬러그. 한글을 그대로 남긴다 — 인용은 사람이 읽고 문서에서 찾을 수 있어야 한다. */
function slug(heading: string, ordinal: number): string {
  const base = heading
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .trim()
    .replace(/\s+/g, '-')
    .slice(0, 120)
  return base || `절-${ordinal + 1}`
}

export interface ParsedSection {
  ordinal: number
  anchor: string
  heading: string
  content: string
}

/**
 * 마크다운을 절로 나눈다.
 *
 * 헤딩 앞의 서문은 `ordinal 0` 의 무제목 절이 된다 — 버리면 문서 첫머리의 요약·목적이
 * 질의에서 영영 안 잡힌다.
 */
export function splitSections(markdown: string): ParsedSection[] {
  const lines = markdown.split(/\r?\n/)
  const out: ParsedSection[] = []
  let heading = ''
  let buffer: string[] = []

  const flush = () => {
    const content = buffer.join('\n').trim()
    if (!content && !heading) return
    const ordinal = out.length
    out.push({ ordinal, anchor: `#${slug(heading || '서문', ordinal)}`, heading: heading || '서문', content })
  }

  for (const line of lines) {
    const m = HEADING.exec(line)
    if (m) {
      flush()
      heading = m[2]
      buffer = []
    } else {
      buffer.push(line)
    }
  }
  flush()
  return out
}

/**
 * 팀 문서 승인 스냅샷의 절 색인 (FR-24).
 *
 * **승인본만 색인한다.** 초안을 색인하면 아직 팀 합의가 아닌 문장이 답변의 근거로 인용되고,
 * 그 순간 승격 승인 게이트는 우회된다(AD-8·AD-9). 재승인 시에는 문서의 절을 통째로
 * 교체한다 — 부분 갱신은 이전 스냅샷의 절이 살아남아 두 판이 섞인 근거를 만든다.
 */
@Injectable()
export class DocIndexService {
  private readonly logger = new Logger(DocIndexService.name)

  constructor(private readonly prisma: PrismaService) {}

  async indexApproved(docId: string): Promise<number> {
    const doc = await this.prisma.doc.findUnique({ where: { id: docId } })
    if (!doc || doc.approvedRevision === null) {
      // 승인본이 없으면 색인도 없다 — 남아 있던 절이 있으면 지운다.
      await this.prisma.docSection.deleteMany({ where: { docId } })
      return 0
    }
    const snapshot = await this.prisma.docVersion.findUnique({
      where: { docId_revision: { docId, revision: doc.approvedRevision } },
    })
    if (!snapshot) return 0

    const sections = splitSections(snapshot.content)
    await this.prisma.$transaction(async (tx) => {
      await tx.docSection.deleteMany({ where: { docId } })
      if (sections.length === 0) return
      await tx.docSection.createMany({
        data: sections.map((s) => ({
          id: ulid(),
          docId,
          projectId: doc.projectId,
          revision: doc.approvedRevision as number,
          ordinal: s.ordinal,
          anchor: s.anchor,
          heading: s.heading.slice(0, 300),
          content: s.content,
        })),
      })
    })
    this.logger.log(`문서 색인 — ${doc.title} 리비전 ${doc.approvedRevision} · 절 ${sections.length}개`)
    return sections.length
  }

  /**
   * 프로젝트 전체 재색인.
   *
   * 색인은 **파생 데이터**라 언제든 원본에서 다시 만들 수 있어야 한다 — 절 분해 규칙이
   * 바뀌거나 색인이 유실됐을 때 승인 스냅샷을 다시 승인시킬 수는 없기 때문이다.
   */
  async reindexProject(projectId: string): Promise<{ docs: number; sections: number }> {
    const docs = await this.prisma.doc.findMany({
      where: { projectId, status: 'team', visibility: 'team', approvedRevision: { not: null } },
      select: { id: true },
    })
    let sections = 0
    for (const d of docs) sections += await this.indexApproved(d.id)
    return { docs: docs.length, sections }
  }
}
