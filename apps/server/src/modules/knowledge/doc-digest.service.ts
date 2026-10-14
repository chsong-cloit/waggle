import { Injectable, Logger, NotFoundException, type OnApplicationBootstrap } from '@nestjs/common'
import { PrismaService } from '../../prisma.service.js'
import { loadConfig } from '../../config.js'
import { RunService } from '../llm/run.service.js'
import { extractJson } from '../llm/grounding.js'
import {
  docDigestPrompt,
  joinKeywords,
  plainKeywords,
  plainSummary,
  readDigest,
} from '../llm/doc-context.js'

/**
 * 팀 문서 색인 — **승인할 때 한 번 읽어** 요약·핵심어·절마다 한 줄을 적어 둔다.
 *
 * 첨부 요약(`AttachmentDigestService`)과 같은 결이다: 쓸 때마다 본문을 통째로 읽는 대신,
 * 붙을(승인될) 때 한 번 읽고 적어 둔 것을 쓴다. 승인본은 바뀌지 않으므로 한 번이면 된다 —
 * 문서를 고쳐 다시 승인하면 새 승인본이 생기고 그것을 새로 읽는다.
 *
 * 쓰는 곳은 둘이다.
 *  · 검색 — 제목만 보던 것이 요약·핵심어로도 찾는다.
 *  · AI 맥락 — 요청 글에 이 핵심어가 들어 있는 문서만 본문을 싣고, 나머지는 요약 한 줄로 둔다.
 *
 * **모델이 없어도 돈다.** 모델이 꺼져 있거나(`DOC_DIGEST=off`) 실패하면 제목·절 제목·첫
 * 문단으로 적는다(`plain`). 고르기와 검색이 모델에 기대지 않게 — 끄는 대신 낮춘다(NFR-4).
 */
@Injectable()
export class DocDigestService implements OnApplicationBootstrap {
  private readonly logger = new Logger('doc-digest')

  constructor(
    private readonly prisma: PrismaService,
    private readonly runs: RunService,
  ) {}

  /**
   * **한 번에 하나씩** 읽는다.
   *
   * 승인 열 건이 한꺼번에 오거나(옛 문서 채우기) 승인이 몰리면 모델 호출이 같은 순간에
   * 겹친다. 색인은 뒤에서 도는 일이라 조금 늦어도 된다 — 사람이 기다리는 호출(세션 턴)의
   * 동시성 예산을 먹지 않는 쪽이 옳다.
   */
  private chain: Promise<unknown> = Promise.resolve()
  private enqueue<T>(job: () => Promise<T>): Promise<T> {
    const next = this.chain.then(job, job)
    this.chain = next.catch(() => undefined)
    return next
  }

  /** 기다리지 않고 띄운다 — 승인 응답을 모델 호출만큼 붙잡지 않는다. */
  schedule(snapshotId: string, userId: string): void {
    void this.enqueue(() => this.digest(snapshotId, userId)).catch((err) => {
      this.logger.warn(`팀 문서 색인 실패(${snapshotId}): ${String(err)}`)
    })
  }

  /**
   * `POST /api/docs/:id/digest` — 지금 승인본을 **다시 읽는다**(사람이 누른다).
   *
   * 요약이 틀렸거나 모델을 바꿨을 때. 기다렸다가 결과를 돌려준다 — 누른 사람은 바뀐
   * 요약을 그 자리에서 봐야 한다.
   */
  async redigest(docId: string, userId: string) {
    const doc = await this.prisma.doc.findUnique({ where: { id: docId }, select: { currentSnapshotId: true } })
    if (!doc) throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })
    if (!doc.currentSnapshotId) {
      throw new NotFoundException({ code: 'no_snapshot', message: '아직 승인본이 없습니다 — 승인되면 읽습니다.' })
    }
    await this.enqueue(() => this.digest(doc.currentSnapshotId!, userId))
    return this.prisma.docSnapshot.findUnique({
      where: { id: doc.currentSnapshotId },
      select: { id: true, summary: true, keywords: true, digestState: true, digestBy: true, digestedAt: true },
    })
  }

  /** 승인본 하나를 읽어 색인을 적는다. */
  async digest(snapshotId: string, userId: string): Promise<void> {
    const snap = await this.prisma.docSnapshot.findUnique({
      where: { id: snapshotId },
      select: {
        id: true, body: true,
        doc: { select: { title: true } },
        sections: { orderBy: { order: 'asc' }, select: { id: true, anchor: true, heading: true, body: true } },
      },
    })
    if (!snap) return

    await this.prisma.docSnapshot.update({ where: { id: snapshotId }, data: { digestState: 'pending' } })

    const title = snap.doc.title
    const plain = {
      summary: plainSummary(snap.body),
      keywords: plainKeywords(title, snap.sections.map((s) => s.heading)),
    }

    let summary = plain.summary
    let keywords = plain.keywords
    let lines = new Map<string, string>()
    let by = 'plain'

    if (loadConfig().DOC_DIGEST === 'on') {
      try {
        const raw = await this.runs.callLlm(userId, docDigestPrompt(title, snap.sections))
        const read = readDigest(extractJson(raw), snap.sections.map((s) => s.anchor))
        if (read.summary) {
          summary = read.summary
          // 모델이 고른 말 + 쓴 사람이 직접 적은 말(제목·절 제목). 모델이 빠뜨려도 제목으로는 찾힌다.
          keywords = [...read.keywords, ...plain.keywords]
          lines = read.lines
          by = loadConfig().LLM_MODEL_TEXT
        }
      } catch (err) {
        // **색인을 실패시키지 않는다.** 모델 없이 적은 것으로 남긴다 — 고르기·검색은 그것으로 돈다.
        this.logger.warn(`팀 문서 색인에서 모델 호출 실패(${snapshotId}): ${String(err)}`)
      }
    }

    try {
      await this.prisma.$transaction([
        this.prisma.docSnapshot.update({
          where: { id: snapshotId },
          data: { summary: summary || null, keywords: joinKeywords(keywords), digestState: 'ready', digestBy: by, digestedAt: new Date() },
        }),
        ...snap.sections.map((s) =>
          this.prisma.docSection.update({ where: { id: s.id }, data: { summary: lines.get(s.anchor) ?? null } }),
        ),
      ])
    } catch (err) {
      // `pending` 으로 굳히지 않는다 — 화면이 영영 「읽는 중」을 보여 주면 그건 거짓말이다.
      await this.prisma.docSnapshot.update({ where: { id: snapshotId }, data: { digestState: 'failed', digestedAt: new Date() } }).catch(() => undefined)
      throw err
    }
  }

  /**
   * **옛 승인본을 채운다** — 색인 칸이 생기기 전에 승인된 문서들.
   *
   * 지금 쓰는 승인본(`currentSnapshotId`)만 읽는다 — 지난 판은 맥락에도 검색에도 안 쓰인다.
   * api 와 worker 가 같은 이미지로 함께 뜨므로(A-2) **먼저 집은 쪽만** 읽는다: 비어 있는
   * 행을 `pending` 으로 바꾸는 데 성공한 프로세스가 그 행의 주인이다.
   *
   * 부팅을 붙잡지 않는다 — 몇 초 뒤 뒤에서 하나씩 돈다.
   */
  onApplicationBootstrap(): void {
    setTimeout(() => {
      void this.backfill().catch((err) => this.logger.warn(`옛 승인본 색인 채우기 실패: ${String(err)}`))
    }, 3_000).unref()
  }

  private async backfill(): Promise<void> {
    const docs = await this.prisma.doc.findMany({
      where: { currentSnapshotId: { not: null } },
      select: { currentSnapshotId: true },
    })
    const ids = docs.map((d) => d.currentSnapshotId).filter((x): x is string => !!x)
    if (ids.length === 0) return
    const todo = await this.prisma.docSnapshot.findMany({
      where: { id: { in: ids }, digestState: null },
      select: { id: true, approvedBy: true },
    })
    let done = 0
    for (const t of todo) {
      const claimed = await this.prisma.docSnapshot.updateMany({
        where: { id: t.id, digestState: null },
        data: { digestState: 'pending' },
      })
      if (claimed.count === 0) continue // 다른 프로세스가 집었다
      await this.enqueue(() => this.digest(t.id, t.approvedBy)).catch((err) => {
        this.logger.warn(`옛 승인본 색인 실패(${t.id}): ${String(err)}`)
      })
      done += 1
    }
    if (done > 0) this.logger.log(`옛 승인본 ${done}건의 색인을 채웠습니다.`)
  }
}
