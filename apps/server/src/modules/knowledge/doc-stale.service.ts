import { forwardRef, Inject, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common'
import { ulid } from 'ulid'
import type { DocStale } from '@waggle/contracts'
import { PrismaService } from '../../prisma.service.js'
import { AuditService } from '../safety/audit.service.js'
import { InboxService } from '../inbox/inbox.service.js'
import { PUBLISHED_DOC_WHERE } from '../llm/grounding.js'
import { codeRefsIn, staleHits } from './doc-code-refs.js'
import { docEvent } from './doc-audit.js'

/** 한 줄에 적어 두는 경로 수 상한 — 화면은 앞의 몇 개와 «외 N개» 를 보인다. */
const MAX_PATHS = 20

/** 저장소에서 일어난 변경 하나 — 기본 브랜치에 들어온 것. */
export interface CodeChange {
  /** `조직/저장소` */
  repo: string
  sha: string | null
  /** 그 변경을 볼 주소(커밋 · 비교) */
  url: string | null
  paths: string[]
}

/**
 * **문서 낡음 감지** (F-11 · R-138) — 팀 문서가 가리키는 코드가 바뀌면 «낡았을 수 있습니다» 를 세운다.
 *
 * 부르는 곳은 코드 저장소 모듈이다(`repo/repo-sync.service.ts` — 기본 브랜치에 변경이 들어올 때). 무엇이 바뀌었는지는
 * 그쪽이 알고, **어느 문서가 그 파일을 말하는지**는 문서의 주인인 이 모듈이 안다(A-1).
 *
 * 판정은 모델 없이 한다(`doc-code-refs.ts`): 게시본 본문에 적힌 경로와 바뀐 파일을 견준다. 그래서 싸고, 같은 입력에
 * 같은 답이 나오고, 왜 섰는지를 그대로 말할 수 있다(«이 파일이 바뀌었습니다»).
 *
 * 표시는 **게시본에 묶인다.** 문서를 저장하면 새 게시본이 서고, 옛 게시본의 표시는 화면에서 사라진다 —
 * 지우는 쓰기가 필요 없다. 읽어 보고 그대로 맞으면 사람이 «확인했습니다» 로 내린다(`confirm`).
 *
 * 팀에 나온 문서만 견준다(`PUBLISHED_DOC_WHERE`) — 개인 문서는 쓴 사람만 보는 글이고 AI 의 근거도 아니다.
 */
@Injectable()
export class DocStaleService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    /** 문서를 올린 사람에게 «변경 확인» 한 줄 — 수신함과 팀 문서 모듈은 서로를 쓴다(양쪽 다 `forwardRef`). */
    @Inject(forwardRef(() => InboxService)) private readonly inbox: InboxService,
  ) {}

  /**
   * 변경 하나를 팀 문서 전부와 견준다. 돌려주는 것은 표시가 선(또는 다시 선) 문서 수.
   *
   * 같은 변경이 두 번 와도(웹훅 + 주기 동기화) 표시는 하나다 — 같은 커밋이면 아무것도 바꾸지 않는다.
   * 사람이 «확인했습니다» 로 내린 뒤 **다른 커밋**이 같은 파일을 또 바꾸면 다시 선다.
   */
  async flag(change: CodeChange): Promise<number> {
    if (change.paths.length === 0) return 0
    const docs = await this.prisma.doc.findMany({
      where: PUBLISHED_DOC_WHERE,
      select: { id: true, title: true, authorId: true, currentSnapshotId: true },
    })
    const snapIds = docs.map((d) => d.currentSnapshotId).filter((x): x is string => !!x)
    if (snapIds.length === 0) return 0
    const bodies = new Map(
      (await this.prisma.docSnapshot.findMany({ where: { id: { in: snapIds } }, select: { id: true, body: true } }))
        .map((s) => [s.id, s.body]),
    )

    let flagged = 0
    for (const doc of docs) {
      const snapshotId = doc.currentSnapshotId
      if (!snapshotId) continue
      const hits = staleHits(codeRefsIn(bodies.get(snapshotId)), change.paths)
      if (hits.length === 0) continue

      const prev = await this.prisma.docStale.findUnique({ where: { docId_snapshotId: { docId: doc.id, snapshotId } } })
      // 같은 커밋을 또 본 것 — 이미 섰거나 이미 사람이 내렸다
      if (prev && prev.sha !== null && prev.sha === change.sha) continue
      const open = !!prev && prev.confirmedAt === null
      const paths = [...new Set([...(open ? asPaths(prev.paths) : []), ...hits])].slice(0, MAX_PATHS)

      await this.prisma.$transaction(async (tx) => {
        const data = { paths, repo: change.repo, sha: change.sha, url: change.url, detectedAt: new Date(), confirmedAt: null, confirmedBy: null }
        if (prev) await tx.docStale.update({ where: { id: prev.id }, data })
        else await tx.docStale.create({ data: { id: ulid(), docId: doc.id, snapshotId, ...data } })
        // 문서 기록은 `docEvent` 를 지난다 — 제목을 실을지는 거기서 정한다(팀에 나온 문서라 실린다)
        await this.audit.record(docEvent(doc, {
          action: 'doc.stale_flagged', actorKind: 'system', actorId: null,
          detail: { title: doc.title, repo: change.repo, sha: change.sha, paths },
        }), tx)
      })
      flagged += 1

      // 이미 열려 있는 표시에 파일이 더해진 것이면 또 알리지 않는다 — 한 문서에 «변경 확인» 이 쌓이지 않게
      if (!open) {
        await this.inbox.create({
          userId: doc.authorId, kind: 'change',
          title: `«${doc.title}» 이 가리키는 코드가 바뀌었습니다`,
          notice: '낡았을 수 있습니다 — 읽어 보고 고치거나 «확인했습니다» 를 누르세요.',
          deepLink: `#/knowledge?doc=${doc.id}`,
          refKind: 'doc', refId: doc.id,
        }).catch(() => undefined)
      }
    }
    return flagged
  }

  /**
   * `POST /api/docs/:id/stale/confirm` — 읽어 봤고 **그대로 맞다.**
   *
   * 팀 문서는 팀이 고친다 — 확인도 팀 누구나 한다. 누가 내렸는지는 감사 기록에 남는다.
   */
  async confirm(docId: string, userId: string): Promise<{ id: string }> {
    const doc = await this.prisma.doc.findFirst({ where: { id: docId, ...PUBLISHED_DOC_WHERE }, select: { id: true, title: true, currentSnapshotId: true } })
    if (!doc?.currentSnapshotId) throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })
    const row = await this.prisma.docStale.findUnique({ where: { docId_snapshotId: { docId, snapshotId: doc.currentSnapshotId } } })
    if (!row || row.confirmedAt) {
      throw new UnprocessableEntityException({ code: 'validation_failed', message: '확인할 변경이 없습니다.' })
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.docStale.update({ where: { id: row.id }, data: { confirmedAt: new Date(), confirmedBy: userId } })
      await this.audit.record(docEvent(doc, {
        action: 'doc.stale_confirmed', actorKind: 'human', actorId: userId,
        detail: { title: doc.title, repo: row.repo, sha: row.sha, paths: asPaths(row.paths) },
      }), tx)
    })
    await this.settle(docId)
    return { id: docId }
  }

  /** 그 문서의 «변경 확인» 줄을 닫는다 — 확인했거나, 문서를 저장해 새 게시본이 섰을 때. */
  async settle(docId: string): Promise<void> {
    await this.inbox.resolveByRef({ kind: 'change', refKind: 'doc', refId: docId }).catch(() => undefined)
  }

  /**
   * 지금 서 있는 표시 — 문서 id → 표시. 목록과 상세, AI 맥락이 함께 쓴다.
   * **지금 게시본의 것만** 선다: 문서를 저장한 뒤의 옛 표시와 사람이 내린 표시는 없다.
   */
  async openFor(docs: Array<{ id: string; currentSnapshotId: string | null }>): Promise<Map<string, DocStale>> {
    const snapOf = new Map(docs.flatMap((d) => (d.currentSnapshotId ? [[d.id, d.currentSnapshotId] as const] : [])))
    if (snapOf.size === 0) return new Map()
    const rows = await this.prisma.docStale.findMany({
      where: { docId: { in: [...snapOf.keys()] }, confirmedAt: null },
    })
    const out = new Map<string, DocStale>()
    for (const r of rows) {
      if (snapOf.get(r.docId) !== r.snapshotId) continue
      out.set(r.docId, { paths: asPaths(r.paths), repo: r.repo, sha: r.sha, url: r.url, detectedAt: r.detectedAt.toISOString() })
    }
    return out
  }
}

function asPaths(raw: unknown): string[] {
  return Array.isArray(raw) ? raw.filter((p): p is string => typeof p === 'string') : []
}
