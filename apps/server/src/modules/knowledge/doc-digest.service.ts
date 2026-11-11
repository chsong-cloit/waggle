import { Injectable, Logger, NotFoundException, ServiceUnavailableException, type OnModuleInit } from '@nestjs/common'
import { PrismaService } from '../../prisma.service.js'
import { loadConfig } from '../../config.js'
import { RunService } from '../llm/run.service.js'
import { JobsService, type SweepContext } from '../jobs/jobs.service.js'
import { canSeeDoc, extractJson } from '../llm/grounding.js'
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
 *
 * **승인 때 읽기는 worker 에서 돈다** — 잡 큐(`knowledge.doc-digest`)에 넣고 worker 가 하나씩
 * 읽는다(A-2). 옛 승인본 채우기와 「읽는 중」에 묶인 것 되살리기도 worker 의 복구가 한다(`recover`).
 * 사람이 누르는 «다시 읽기» 만 결과를 기다리는 요청이라 api 에서 바로 읽는다.
 */
@Injectable()
export class DocDigestService implements OnModuleInit {
  private readonly logger = new Logger('doc-digest')

  constructor(
    private readonly prisma: PrismaService,
    private readonly runs: RunService,
    private readonly jobs: JobsService,
  ) {}

  onModuleInit(): void {
    this.jobs.handle('knowledge.doc-digest', async ({ snapshotId, userId }) => {
      await this.digest(snapshotId, userId)
    })
    this.jobs.sweep('knowledge.doc-digest', (ctx) => this.recover(ctx))
  }

  /**
   * **한 번에 하나씩** 읽는다.
   *
   * 승인 열 건이 한꺼번에 오거나(옛 문서 채우기) 승인이 몰리면 모델 호출이 같은 순간에
   * 겹친다. 색인은 뒤에서 도는 일이라 조금 늦어도 된다 — 사람이 기다리는 호출(세션 턴)의
   * 동시성 예산을 먹지 않는 쪽이 옳다.
   *
   * 뒤에서 읽는 것은 큐가 하나씩 넘겨준다(`concurrency: 1`). 이 줄은 api 에서 «다시 읽기» 가
   * 몰릴 때 그것끼리 겹치지 않게 하는 프로세스 안의 줄이다.
   */
  private chain: Promise<unknown> = Promise.resolve()
  private enqueue<T>(job: () => Promise<T>): Promise<T> {
    const next = this.chain.then(job, job)
    this.chain = next.catch(() => undefined)
    return next
  }

  /**
   * 기다리지 않고 띄운다 — 승인 응답을 모델 호출만큼 붙잡지 않는다(잡 큐에 넣고 돌아간다).
   * 키가 승인본 id 라 같은 승인본이 두 번 줄에 서지 않는다. 넣지 못했으면 복구가 다시 넣는다.
   */
  schedule(snapshotId: string, userId: string): void {
    this.jobs.post('knowledge.doc-digest', { snapshotId, userId }, { key: snapshotId })
  }

  /**
   * `POST /api/docs/:id/digest` — 지금 승인본을 **다시 읽는다**(사람이 누른다).
   *
   * 요약이 틀렸거나 모델을 바꿨을 때. 기다렸다가 결과를 돌려준다 — 누른 사람은 바뀐
   * 요약을 그 자리에서 봐야 한다.
   *
   * **그 문서를 볼 수 있는 사람만** 누른다(상세와 같은 선 — `canSeeDoc`). 누른 사람의 모델 키로
   * 읽으므로, 못 보는 문서를 id 만으로 읽히면 남의 글을 내 키로 모델에 보내는 문이 된다.
   *
   * 모델이 이번에 못 읽었으면 **이전에 모델이 읽어 둔 요약을 그대로 둔다**(`digest` 가 `kept`) —
   * 다시 읽기를 눌렀다가 좋은 요약이 기계가 센 것으로 덮이면 누른 것이 손해다. 그 사실은 말한다.
   */
  async redigest(docId: string, userId: string) {
    const doc = await this.prisma.doc.findUnique({
      where: { id: docId },
      select: { currentSnapshotId: true, state: true, authorId: true },
    })
    if (!doc || !canSeeDoc(doc, userId)) throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })
    if (!doc.currentSnapshotId) {
      throw new NotFoundException({ code: 'no_snapshot', message: '개인 문서는 AI 가 읽지 않습니다 — 팀 문서로 올리면 읽습니다.' })
    }
    const how = await this.enqueue(() => this.digest(doc.currentSnapshotId!, userId))
    if (how === 'kept') {
      throw new ServiceUnavailableException({
        code: 'llm_failed',
        message: '모델이 읽지 못해 이전 요약을 그대로 두었습니다. 잠시 뒤 다시 읽어 보세요.',
      })
    }
    return this.prisma.docSnapshot.findUnique({
      where: { id: doc.currentSnapshotId },
      select: { id: true, summary: true, keywords: true, digestState: true, digestBy: true, digestedAt: true },
    })
  }

  /**
   * 승인본 하나를 읽어 색인을 적는다.
   *
   * 돌려주는 것 — 무엇으로 적었나: `model` 모델이 읽음 · `plain` 모델 없이 · `kept` 모델이 실패해
   * **전에 모델이 적어 둔 것을 그대로 둠** · `gone` 승인본이 없다.
   */
  async digest(snapshotId: string, userId: string): Promise<'model' | 'plain' | 'kept' | 'gone'> {
    const snap = await this.prisma.docSnapshot.findUnique({
      where: { id: snapshotId },
      select: {
        id: true, body: true, digestState: true, digestBy: true,
        doc: { select: { title: true } },
        sections: { orderBy: { order: 'asc' }, select: { id: true, anchor: true, heading: true, body: true } },
      },
    })
    if (!snap) return 'gone'
    // 전에 **모델이** 읽어 둔 것이 있나 — 이번에 모델이 실패하면 그것을 덮지 않는다.
    const hadModel = snap.digestState === 'ready' && !!snap.digestBy && snap.digestBy !== 'plain'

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

      /*
        모델이 이번에 못 읽었는데 **전에 모델이 읽어 둔 것이 있으면** 그대로 둔다.
        기계가 센 것(`plain`)은 모델이 없을 때의 낮춘 길이지, 모델 요약을 갈아 치울 것이 아니다 —
        다시 읽기를 눌렀다가 모델이 잠깐 끊겼다는 이유로 좋은 요약이 첫 문단으로 바뀌면 안 된다.
      */
      if (by === 'plain' && hadModel) {
        await this.prisma.docSnapshot.update({ where: { id: snapshotId }, data: { digestState: 'ready' } })
        return 'kept'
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
    return by === 'plain' ? 'plain' : 'model'
  }

  /**
   * 복구 — **옛 승인본을 채우고, 읽다 멈춘 것을 되살린다.**
   *
   * worker 가 뜰 때(`boot`) — 색인 칸이 생기기 전에 승인된 문서들, 그리고 **읽다 실패한 것**을 다시
   * 넣는다. 실패한 것(`failed`)도 다시 집는 이유: 예전에는 비어 있는 것만 봐서, 한 번 실패한 승인본은
   * 사람이 «다시 읽기» 를 누르기 전까지 영영 실패로 남았다 — 검색과 선별이 그 문서를 요약 없이 본다.
   *
   * 그 뒤 1분마다 — 「읽는 중」(`pending`)인데 아무도 읽고 있지 않은 것(읽던 worker 가 죽었다)과,
   * 최근 하루 안에 승인됐는데 아직 안 읽힌 것(승인 때 줄에 넣지 못했다)을 다시 넣는다.
   *
   * 지금 쓰는 승인본(`currentSnapshotId`)만 읽는다 — 지난 판은 맥락에도 검색에도 안 쓰인다.
   * 예전에는 api 와 worker 가 함께 떠서 «먼저 `pending` 으로 바꾼 쪽» 이 주인이었다. 이제 읽는 것은
   * worker 하나이고, 같은 승인본이 두 번 줄에 서지 않는 것은 잡 키가 지킨다.
   */
  private async recover(ctx: SweepContext): Promise<void> {
    const dayAgo = new Date(ctx.now.getTime() - 24 * 3_600_000)
    const candidates = await this.prisma.docSnapshot.findMany({
      where: ctx.boot
        ? { OR: [{ digestState: null }, { digestState: { in: ['pending', 'failed'] } }] }
        : { OR: [{ digestState: 'pending' }, { digestState: null, approvedAt: { gt: dayAgo } }] },
      select: { id: true, approvedBy: true, digestState: true },
    })
    if (candidates.length === 0) return
    const current = new Set(
      (await this.prisma.doc.findMany({
        where: { currentSnapshotId: { in: candidates.map((c) => c.id) } },
        select: { currentSnapshotId: true },
      })).map((d) => d.currentSnapshotId),
    )
    const todo = candidates.filter((c) => current.has(c.id))
    if (todo.length === 0) return

    /** 실패를 적는다 — 「읽는 중」으로 굳히지 않는다(화면이 영영 «읽는 중» 이면 거짓말이다). */
    const giveUp = async (id: string) => {
      await this.prisma.docSnapshot.updateMany({
        where: { id, OR: [{ digestState: null }, { digestState: 'pending' }] },
        data: { digestState: 'failed', digestedAt: new Date() },
      })
    }
    const asJob = (t: { id: string; approvedBy: string }) => ({ key: t.id, data: { snapshotId: t.id, userId: t.approvedBy } })

    // 뜰 때의 «실패한 것 다시 집기» 는 실패 횟수를 세지 않는다 — 예전과 같이 부팅마다 한 번 더 해 본다.
    const failed = todo.filter((t) => t.digestState === 'failed')
    const rest = todo.filter((t) => t.digestState !== 'failed')
    if (failed.length > 0) await ctx.pending('knowledge.doc-digest', failed.map(asJob), giveUp, { maxFailed: Infinity })
    if (rest.length > 0) await ctx.pending('knowledge.doc-digest', rest.map(asJob), giveUp)
  }
}
