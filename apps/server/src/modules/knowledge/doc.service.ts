import { Injectable, NotFoundException, UnprocessableEntityException, ForbiddenException } from '@nestjs/common'
import { ulid } from 'ulid'
import { createHash } from 'node:crypto'
import { PrismaService } from '../../prisma.service.js'
import { InboxService } from '../inbox/inbox.service.js'
import { AttachmentStoreService } from '../storage/attachment-store.service.js'
import { AttachmentDigestService } from '../attachment/attachment-digest.service.js'
import { josa } from '@waggle/contracts'
import { DocDigestService } from './doc-digest.service.js'
import { searchDocs } from './doc-search.js'

/**
 * 팀 문서 서비스 — `knowledge` 화면(R-29~R-33).
 *
 * T-51: CRUD · 소속 에픽 · 상태 3단(personal/review/team)
 * T-52: 승격·승인 → 스냅샷 발행 · 반려(사유) · 팀장 부재 시 관리자
 * T-53: 스냅샷 → 문단 분해 → DocSection · 근거 칩 착지점
 * T-54: 수정본 분리(body=편집 중) · diff · 승인 시 새 스냅샷
 * T-55: 첨부 — **본문에 안 실린다.** 대신 붙일 때 한 번 읽어 «요약» 을 적어 두고,
 *       AI 는 그 요약을 읽는다(`AttachmentDigestService`). 원문은 필요할 때만 펼친다.
 *
 * 핵심: AI는 스냅샷만 읽는다. body는 편집 중이므로 AI 컨텍스트에서 제외.
 * 승인 전까지 AI 근거는 이전 스냅샷 기준으로 불변.
 */
@Injectable()
export class DocService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inbox: InboxService,
    private readonly store: AttachmentStoreService,
    private readonly digests: AttachmentDigestService,
    /** 승인본 색인(요약·핵심어). 첨부 요약(`digests`)과 다른 것이다 — 이쪽은 문서 본문을 읽는다. */
    private readonly indexer: DocDigestService,
  ) {}

  /**
   * `GET /api/docs?epicId=&state=` — 문서 목록.
   *
   * **남의 개인 문서는 목록에도 안 나온다.** 상세·수정·대조는 `mine` 이 막고 있었는데
   * 목록만 전부를 내려줬다 — 제목과 작성자가 그대로 보이고, 「개인 문서」 탭이 남의 초안으로
   * 찼다. 누르면 「대상이 사라졌습니다」다. 사람이 늘수록 그 탭이 쓸모없어진다.
   */
  async list(requesterId: string, params: { epicId?: string; state?: string; authorId?: string; q?: string }) {
    const where: any = { OR: [{ state: { not: 'personal' } }, { authorId: requesterId }] }
    if (params.epicId !== undefined) where.epicId = params.epicId
    if (params.state !== undefined) where.state = params.state
    if (params.authorId !== undefined) where.authorId = params.authorId

    /**
     * `q` 가 있으면 **찾은 것만**, 어디서 맞았는지와 함께.
     *
     * 문서가 늘면 한 표를 훑어 찾을 수 없다. 찾는 규칙은 상단 통합 검색과 같은
     * 함수(`searchDocs`)다 — 두 자리가 같은 말에 다른 결과를 내면 둘 다 못 믿는다.
     */
    let matches: Map<string, { field: string; text: string } | null> | null = null
    const term = params.q?.trim()
    if (term) {
      const hits = await searchDocs(this.prisma, requesterId, term, { take: 200, epicId: params.epicId, state: params.state })
      matches = new Map(hits.map((h) => [h.id, h.match]))
      where.id = { in: hits.map((h) => h.id) }
    }

    const docs = await this.prisma.doc.findMany({
      where,
      orderBy: { updatedAt: 'desc' },
      include: {
        snapshots: {
          orderBy: { approvedAt: 'desc' },
          take: 1,
          select: { id: true, approvedAt: true },
        },
      },
    })

    return docs.map((d) => ({
      id: d.id,
      title: d.title,
      state: d.state,
      epicId: d.epicId,
      authorId: d.authorId,
      version: d.version,
      currentSnapshotId: d.currentSnapshotId,
      lastApprovedAt: d.snapshots[0]?.approvedAt ?? null,
      updatedAt: d.updatedAt,
      ...(matches ? { match: matches.get(d.id) ?? null } : {}),
    }))
  }

  /** `POST /api/docs` — 문서 생성 */
  async create(authorId: string, body: { title: string; epicId?: string; content?: string }) {
    const doc = await this.prisma.doc.create({
      data: {
        id: ulid(),
        title: body.title,
        epicId: body.epicId ?? null,
        authorId,
        body: body.content ?? '',
        state: 'personal',
      },
    })
    return { id: doc.id, title: doc.title, state: doc.state, version: doc.version }
  }

  /** `GET /api/docs/:id` — 문서 상세 (body + 현재 스냅샷) */
  /**
   * **개인 문서는 주인만 본다.**
   *
   * 지금까지 `get`·`update`·`diff` 는 요청자를 아예 안 받았다. 그래서 id 만 알면
   * 남의 개인 문서를 읽을 수도, 고칠 수도 있었다. 검색은 제대로 걸러 내고 있었기
   * 때문에 「검색에 안 나오니 안전하다」로 보였지만, id 는 승격 요청·알림·주소창
   * 어디서든 새어 나간다.
   *
   * `review`·`team` 은 막지 않는다 — 그건 팀에 내놓기로 한 문서이고, 그게 승격의 뜻이다.
   *
   * 없는 것처럼 답한다(404). 403 은 «있긴 있다»를 알려 주는 셈이라, 개인 문서에서는
   * 그 한 조각도 주지 않는다.
   */
  private mine(doc: { state: string; authorId: string }, userId?: string): void {
    if (doc.state !== 'personal') return
    if (userId && doc.authorId === userId) return
    throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })
  }

  async get(id: string, userId?: string) {
    const doc = await this.prisma.doc.findUnique({
      where: { id },
      include: {
        snapshots: {
          orderBy: { approvedAt: 'desc' },
          take: 1,
          include: { sections: { orderBy: { order: 'asc' } } },
        },
      },
    })
    if (!doc) throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })
    this.mine(doc, userId)

    const currentSnapshot = doc.snapshots[0] ?? null

    /*
      **AI 가 이 문서를 무엇으로 알고 있나** — 승인할 때 적은 요약·핵심어를 같이 준다.
      검색과 AI 맥락 선별이 이걸로 문서를 고른다. 틀렸으면 사람이 그 자리에서 다시 읽힌다
      (`POST /api/docs/:id/digest`) — 첨부 요약을 화면에 보여 주는 것과 같은 이유다.
    */
    return {
      id: doc.id,
      title: doc.title,
      body: doc.body, // 편집 중인 본문
      state: doc.state,
      epicId: doc.epicId,
      authorId: doc.authorId,
      version: doc.version,
      currentSnapshotId: doc.currentSnapshotId,
      // AI가 읽는 승인본
      approvedBody: currentSnapshot?.body ?? null,
      approvedSections: currentSnapshot?.sections.map((s) => ({
        anchor: s.anchor,
        heading: s.heading,
        order: s.order,
        summary: s.summary,
      })) ?? [],
      approvedAt: currentSnapshot?.approvedAt ?? null,
      digest: currentSnapshot
        ? {
            summary: currentSnapshot.summary,
            keywords: currentSnapshot.keywords,
            state: currentSnapshot.digestState,
            by: currentSnapshot.digestBy,
            at: currentSnapshot.digestedAt,
          }
        : null,
    }
  }

  /** `PATCH /api/docs/:id` — 본문 편집 (수정본 저장) */
  async update(id: string, body: { title?: string; content?: string }, version: number, userId?: string) {
    const doc = await this.prisma.doc.findUnique({ where: { id } })
    if (!doc) throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })
    this.mine(doc, userId)
    if (doc.version !== version) {
      throw new UnprocessableEntityException({ code: 'conflict', message: '다른 사람이 먼저 수정했습니다.' })
    }

    const data: any = {}
    if (body.title !== undefined) data.title = body.title
    if (body.content !== undefined) data.body = body.content
    data.version = version + 1

    return this.prisma.doc.update({ where: { id }, data, select: { id: true, title: true, version: true } })
  }

  /** `DELETE /api/docs/:id` — 삭제 (작성자만) */
  async remove(id: string, userId: string) {
    const doc = await this.prisma.doc.findUnique({ where: { id } })
    if (!doc) throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })
    if (doc.authorId !== userId) throw new ForbiddenException({ code: 'forbidden', message: '작성자만 삭제할 수 있습니다.' })

    await this.prisma.doc.delete({ where: { id } })
    // 검토 중에 지웠으면 승인자들에게 간 요청이 갈 곳 없는 줄로 남는다.
    await this.closeRequests(id)
    return { id }
  }

  /**
   * `POST /api/docs/:id/promote` — 승격 요청.
   *
   * `personal → review` 와 **`team → review`(수정본)** 둘 다 받는다.
   *
   * 예전에는 개인 문서만 받았다. 그래서 팀 문서를 한 번 승인받고 나면 **다시 고칠 수
   * 없었다** — 본문은 고쳐지고 「승인본과 대조」는 차이를 정확히 보여 주는데, 그 차이를
   * 승인으로 보낼 길이 없었다. 결과는 조용한 갈라짐이다: 사람이 화면에서 읽는 본문과
   * AI 가 근거로 읽는 스냅샷이 **서로 다른 채로 영원히 고정된다.**
   *
   * 문서 유통망이 이 제품의 축인데 그 축이 한 번 쓰고 굳었다.
   *
   * 안 바뀐 것을 다시 올리지는 않는다 — 승인자의 «나를 기다리는 것» 에 아무 차이도
   * 없는 항목이 쌓이면 그 목록을 안 보게 된다.
   */
  async promote(id: string, userId: string) {
    const doc = await this.prisma.doc.findUnique({
      where: { id },
      include: { snapshots: { orderBy: { approvedAt: 'desc' }, take: 1 } },
    })
    if (!doc) throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })
    if (doc.authorId !== userId) throw new ForbiddenException({ code: 'forbidden', message: '작성자만 요청할 수 있습니다.' })
    if (doc.state === 'review') {
      throw new UnprocessableEntityException({ code: 'invalid_state', message: '이미 검토 중입니다.' })
    }
    if (doc.state === 'team' && doc.body === (doc.snapshots[0]?.body ?? '')) {
      throw new UnprocessableEntityException({ code: 'no_change', message: '승인본과 달라진 것이 없습니다.' })
    }

    const updated = await this.prisma.doc.update({
      where: { id },
      data: { state: 'review' },
      select: { id: true, state: true },
    })

    /**
     * **승인할 사람에게 알린다.**
     *
     * 예전에는 상태만 `review` 로 바꾸고 끝났다. 요청한 사람은 보낸 것 같은데
     * 받는 사람에게는 온 적이 없었다 — 팀장이 우연히 팀 문서 화면을 열어 「검토 중」
     * 숫자를 봐야만 알 수 있었다. 팀 문서 유통망이 제품의 축인데 그 입구가 그랬다.
     *
     * 지정된 승인자는 없다(누구든 팀장·관리자면 승인한다). 그래서 **전원에게** 넣는다 —
     * 한 사람을 골라 넣으면 그 사람이 자리에 없을 때 문서가 멈춘다.
     */
    await this.notifyApprovers(doc.id, doc.title, userId)

    return updated
  }

  /** 팀장·관리자 전원의 «나를 기다리는 것» 에 넣는다. 요청자 자신은 뺀다. */
  private async notifyApprovers(docId: string, title: string, requesterId: string): Promise<void> {
    const approvers = await this.prisma.user.findMany({
      where: { role: { in: ['lead', 'admin'] }, active: true, id: { not: requesterId } },
      select: { id: true },
    })
    const requester = await this.prisma.user.findUnique({ where: { id: requesterId }, select: { name: true } })
    await Promise.all(
      approvers.map((a) =>
        this.inbox.create({
          userId: a.id,
          kind: 'promotion',
          title: `«${title}» 팀 문서 승인 요청`,
          // 이름 뒤 조사는 받침을 탄다 — 「박도현가」로 나가면 그 한 줄이 통째로 어설퍼진다.
          notice: `${requester?.name ?? '누군가'}${josa(requester?.name ?? '누군가', '이/가')} 올렸습니다.`,
          deepLink: `#/knowledge?doc=${docId}`,
          refKind: 'doc',
          refId: docId,
        }),
      ),
    )
  }

  /** 요청한 사람에게 결과를 돌려준다. 보낸 쪽이 결과를 모르면 요청이 사라진 것과 같다. */
  private async notifyAuthor(
    docId: string,
    title: string,
    authorId: string,
    verdict: 'approved' | 'rejected',
    reason?: string,
  ): Promise<void> {
    await this.inbox.create({
      userId: authorId,
      kind: 'change',
      title: verdict === 'approved' ? `«${title}» 팀 문서가 되었습니다` : `«${title}» 반려되었습니다`,
      notice: verdict === 'rejected' ? reason : '이제 전원의 세션에 흐릅니다.',
      deepLink: `#/knowledge?doc=${docId}`,
      refKind: 'doc',
      refId: docId,
    })
  }

  /** `POST /api/docs/:id/approve` — 승인 → 스냅샷 발행 (review → team) */
  async approve(id: string, approverId: string, approverRole: string) {
    const doc = await this.prisma.doc.findUnique({ where: { id } })
    if (!doc) throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })
    if (doc.state !== 'review') throw new UnprocessableEntityException({ code: 'invalid_state', message: '검토 대기 상태만 승인할 수 있습니다.' })

    // 팀장 부재 시 관리자
    if (approverRole !== 'lead' && approverRole !== 'admin') {
      throw new ForbiddenException({ code: 'forbidden', message: '팀장 또는 관리자만 승인할 수 있습니다.' })
    }

    // 스냅샷 발행
    const contentHash = createHash('sha256').update(doc.body).digest('hex')
    const snapshot = await this.prisma.docSnapshot.create({
      data: {
        id: ulid(),
        docId: id,
        body: doc.body,
        contentHash,
        approvedBy: approverId,
        approvedAt: new Date(),
      },
    })

    // 문단 분해 → DocSection
    const sections = this.decomposeSections(doc.body)
    for (let i = 0; i < sections.length; i++) {
      await this.prisma.docSection.create({
        data: {
          id: ulid(),
          snapshotId: snapshot.id,
          anchor: sections[i].anchor,
          heading: sections[i].heading,
          body: sections[i].body,
          order: i,
        },
      })
    }

    // 승인본 색인(요약·핵심어) — 기다리지 않는다. 승인 응답을 모델 호출만큼 붙잡지 않게.
    this.indexer.schedule(snapshot.id, approverId)

    // 문서 상태 갱신
    const updated = await this.prisma.doc.update({
      where: { id },
      data: { state: 'team', currentSnapshotId: snapshot.id, version: { increment: 1 } },
      select: { id: true, state: true, currentSnapshotId: true, version: true },
    })

    await this.notifyAuthor(doc.id, doc.title, doc.authorId, 'approved')
    await this.closeRequests(id)
    return updated
  }

  /** 다른 승인자들의 «나를 기다리는 것» 에서 이 문서의 승인 요청을 걷는다. */
  private closeRequests(docId: string): Promise<void> {
    return this.inbox.resolveByRef({ kind: 'promotion', refKind: 'doc', refId: docId })
  }

  /** `POST /api/docs/:id/reject` — 반려 (사유 필수) */
  /**
   * `reason` 은 **없이도 들어온다.** 화면이 늘 채워 보내더라도 API 는 그렇지 않다 —
   * 몸통을 통째로 비워 부르면 `undefined` 가 그대로 온다. 예전에는 그걸 `.trim()` 해서
   * 500 이 났다. 「사유는 필수」라고 말해야 하는 자리에서 서버가 터진 셈이라,
   * 부르는 쪽은 무엇이 잘못됐는지 알 수 없었다.
   */
  async reject(id: string, rejecterId: string, rejecterRole: string, reason?: string) {
    const doc = await this.prisma.doc.findUnique({ where: { id } })
    if (!doc) throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })
    if (doc.state !== 'review') throw new UnprocessableEntityException({ code: 'invalid_state', message: '검토 대기 상태만 반려할 수 있습니다.' })
    const why = reason?.trim() ?? ''
    if (!why) throw new UnprocessableEntityException({ code: 'validation_failed', message: '반려 사유는 필수입니다.' })
    if (rejecterRole !== 'lead' && rejecterRole !== 'admin') {
      throw new ForbiddenException({ code: 'forbidden', message: '팀장 또는 관리자만 반려할 수 있습니다.' })
    }

    /**
     * **반려는 «이번 판» 을 돌려보내는 것이지 문서를 거두는 것이 아니다.**
     *
     * 예전에는 무조건 `personal` 로 돌렸다. 처음 올린 문서라면 맞지만, 이미 팀 문서인
     * 것의 **개정본**을 반려하면 문서 전체가 작성자의 개인 문서로 떨어졌다 — 다른 사람은
     * 열 수 없게 되고(404), 승인본이 멀쩡히 있는데 아무의 AI 에도 안 실렸다.
     *
     * 승인본이 있으면 `team` 으로 돌린다. 반려된 수정본은 본문(`body`)에 그대로 남아
     * 작성자가 고쳐 다시 올리거나 「수정본 버리기」로 버린다.
     */
    const updated = await this.prisma.doc.update({
      where: { id },
      data: { state: doc.currentSnapshotId ? 'team' : 'personal' },
      select: { id: true, state: true },
    })

    await this.notifyAuthor(doc.id, doc.title, doc.authorId, 'rejected', why)
    await this.closeRequests(id)

    // **사유를 남긴다.** 화면은 「사유가 이력에 남는다」고 약속한다(시안 Know5).
    // 받아 놓고 버리면 그 약속이 거짓이 되고, 작성자는 왜 돌아왔는지 알 수 없다.
    await this.prisma.auditEvent.create({
      data: {
        id: ulid(),
        actorKind: 'human',
        actorId: rejecterId,
        action: 'doc.rejected',
        targetKind: 'doc',
        targetId: id,
        detail: { reason: why } as any,
      },
    })

    return updated
  }

  /** `GET /api/docs/:id/diff` — 수정본 vs 현재 스냅샷 대조 */
  async diff(id: string, userId?: string) {
    const doc = await this.prisma.doc.findUnique({
      where: { id },
      include: {
        snapshots: {
          orderBy: { approvedAt: 'desc' },
          take: 1,
        },
      },
    })
    if (!doc) throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })
    this.mine(doc, userId)

    const approvedBody = doc.snapshots[0]?.body ?? ''
    const draftBody = doc.body

    if (approvedBody === draftBody) {
      return { changed: false, message: '변경 사항이 없습니다.' }
    }

    // 줄 단위 diff
    const approvedLines = approvedBody.split('\n')
    const draftLines = draftBody.split('\n')
    const changes: Array<{ kind: 'added' | 'removed' | 'unchanged'; line: string; lineNo: number }> = []

    const maxLines = Math.max(approvedLines.length, draftLines.length)
    for (let i = 0; i < maxLines; i++) {
      const a = approvedLines[i]
      const d = draftLines[i]
      if (a === d) {
        if (a !== undefined) changes.push({ kind: 'unchanged', line: a, lineNo: i + 1 })
      } else {
        if (a !== undefined) changes.push({ kind: 'removed', line: a, lineNo: i + 1 })
        if (d !== undefined) changes.push({ kind: 'added', line: d, lineNo: i + 1 })
      }
    }

    return {
      changed: true,
      approvedAt: doc.snapshots[0]?.approvedAt ?? null,
      addedLines: changes.filter((c) => c.kind === 'added').length,
      removedLines: changes.filter((c) => c.kind === 'removed').length,
      changes: changes.filter((c) => c.kind !== 'unchanged'),
    }
  }

  /**
   * `GET /api/docs/:id/history` — 스냅샷과 반려를 **한 줄로 엮은** 이력.
   *
   * 승인만 보여 주면 「왜 아직 팀 문서가 아닌지」를 알 수 없다(시안 Know5).
   */
  async history(id: string) {
    const [snaps, events] = await Promise.all([
      this.prisma.docSnapshot.findMany({
        where: { docId: id },
        orderBy: { approvedAt: 'desc' },
        select: { id: true, approvedBy: true, approvedAt: true },
      }),
      this.prisma.auditEvent.findMany({
        where: { targetKind: 'doc', targetId: id },
        orderBy: { createdAt: 'desc' },
        select: { id: true, action: true, actorId: true, createdAt: true, detail: true },
      }),
    ])

    const rows = [
      ...snaps.map((s) => ({
        at: s.approvedAt.toISOString(),
        kind: 'approved' as const,
        actorId: s.approvedBy,
        snapshotId: s.id,
        reason: null as string | null,
      })),
      ...events.filter((e) => e.action === 'doc.rejected').map((e) => ({
        at: e.createdAt.toISOString(),
        kind: 'rejected' as const,
        actorId: e.actorId,
        snapshotId: null,
        reason: (e.detail as { reason?: string } | null)?.reason ?? null,
      })),
    ]
    rows.sort((a, b) => (a.at < b.at ? 1 : -1))
    return rows
  }

  /** `GET /api/docs/:id/snapshots` — 스냅샷 이력 */
  async snapshots(id: string) {
    return this.prisma.docSnapshot.findMany({
      where: { docId: id },
      orderBy: { approvedAt: 'desc' },
      select: {
        id: true,
        contentHash: true,
        approvedBy: true,
        approvedAt: true,
        sections: {
          orderBy: { order: 'asc' },
          select: { anchor: true, heading: true, order: true },
        },
      },
    })
  }

  /** `GET /api/docs/:snapshotId/section/:anchor` — 문단 앵커 조회 (근거 칩 착지점) */
  async section(snapshotId: string, anchor: string) {
    const section = await this.prisma.docSection.findFirst({
      where: { snapshotId, anchor },
    })
    if (!section) throw new NotFoundException({ code: 'target_gone', message: '해당 문단을 찾을 수 없습니다.' })
    return {
      anchor: section.anchor,
      heading: section.heading,
      body: section.body,
      order: section.order,
    }
  }

  /** 문서 상태만 — 수신함이 «아직 처리할 것이 남았나» 를 볼 때 쓴다. 없으면 `null`. */
  async stateOf(id: string): Promise<string | null> {
    return (await this.prisma.doc.findUnique({ where: { id }, select: { state: true } }))?.state ?? null
  }

  /** 사용자 역할 조회 — 승인·반려 권한 확인용 */
  async getUserRole(userId: string) {
    return this.prisma.user.findUnique({ where: { id: userId }, select: { id: true, role: true } })
  }

  /** 본문을 문단으로 분해 — 헤딩(# ## ###) 기준 */
  private decomposeSections(body: string): Array<{ anchor: string; heading: string; body: string }> {
    const lines = body.split('\n')
    const sections: Array<{ anchor: string; heading: string; body: string }> = []
    let currentHeading = '서론'
    let currentBody: string[] = []
    let sectionIdx = 0

    for (const line of lines) {
      if (/^#{1,3}\s/.test(line)) {
        if (currentBody.length > 0) {
          sections.push({
            anchor: `s${sectionIdx}`,
            heading: currentHeading,
            body: currentBody.join('\n'),
          })
          sectionIdx++
        }
        currentHeading = line.replace(/^#{1,3}\s/, '')
        currentBody = []
      } else {
        currentBody.push(line)
      }
    }

    if (currentBody.length > 0) {
      sections.push({
        anchor: `s${sectionIdx}`,
        heading: currentHeading,
        body: currentBody.join('\n'),
      })
    }

    return sections
  }

  // ===== P8: 팀 문서 추가 =====

  /**
   * `POST /api/docs/:id/attachments` — 문서 첨부.
   *
   * 첨부는 여전히 **본문이 아니다**(시안 Know2). 승인한 적 없는 내용이 문서 본문인 척
   * 세션에 흘러들면 안 되기 때문이다. 바뀐 것은 「그래서 AI 는 아무것도 모른다」 쪽이다.
   *
   * 화면에는 「AI 는 읽지 않습니다」라고 적혀 있었다. 그 문장 때문에 사람이 기획서를
   * 붙여 놓고 「이거 보고 정리해 줘」라고 하면 **아무 일도 일어나지 않았다.** 파일은 여기
   * 있는데 AI 만 못 보는 상태다.
   *
   * 그래서 시점을 나눈다: 붙일 때 한 번 읽어 **요약**을 적어 두고(`schedule`), 맥락에는
   * 그 요약이 「첨부 요약 — 승인본이 아님」으로 실린다. 원문은 모델이 「요약만으로는
   * 모르겠다」고 말한 턴에서만 실린다. 본문과 첨부의 구분은 그대로 살아 있다.
   *
   * 내용은 **파일 보관소**로 나간다. 예전에는 여기만 DB 안에 바이트를 넣고 있었다 —
   * 「첨부를 DB 밖으로」(T6)가 이슈 첨부에만 적용돼 있었던 것이다.
   */
  async addAttachment(id: string, userId: string, file: { filename: string; mimeType?: string; contentBase64: string }) {
    const doc = await this.prisma.doc.findUnique({ where: { id } })
    if (!doc) throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })

    const data = Buffer.from(file.contentBase64 ?? '', 'base64')
    if (data.length === 0) {
      throw new UnprocessableEntityException({ code: 'validation_failed', message: '빈 파일은 올릴 수 없습니다.' })
    }
    if (data.length > 10 * 1024 * 1024) {
      throw new UnprocessableEntityException({ code: 'validation_failed', message: '첨부는 한 건에 10MB 까지입니다.' })
    }

    const a = await this.prisma.attachment.create({
      data: {
        id: ulid(), docId: id,
        filename: file.filename,
        mimeType: file.mimeType || guessMime(file.filename),
        bytes: data.length,
        sha256: await this.store.put(data),
        uploaderId: userId,
        summaryState: 'pending',
      },
      select: { id: true, filename: true, mimeType: true, bytes: true, summary: true, summaryState: true, createdAt: true },
    })

    // 기다리지 않는다 — 올리기 응답을 모델 호출만큼 붙잡아 두면 화면이 멈춘 줄 안다.
    this.digests.schedule(a.id, userId)
    return a
  }

  /** `GET /api/docs/:id/attachments` — 요약을 함께 준다(화면이 「AI 가 무엇으로 알고 있나」를 보여 준다). */
  async listAttachments(id: string) {
    return this.prisma.attachment.findMany({
      where: { docId: id },
      orderBy: { createdAt: 'asc' },
      select: {
        id: true, filename: true, mimeType: true, bytes: true, createdAt: true,
        summary: true, summaryState: true, summaryBy: true,
      },
    })
  }

  /** `DELETE /api/docs/:id/revision` — 수정본 버리기 (원본만 남음) */
  async discardRevision(id: string, _userId: string) {
    const doc = await this.prisma.doc.findUnique({ where: { id } })
    if (!doc) throw new NotFoundException({ code: 'target_gone', message: '문서를 찾을 수 없습니다.' })

    // 현재 스냅샷의 body로 되돌림 — 수정본 버리기
    if (doc.currentSnapshotId) {
      const snapshot = await this.prisma.docSnapshot.findUnique({ where: { id: doc.currentSnapshotId } })
      if (snapshot) {
        return this.prisma.doc.update({
          where: { id },
          data: { body: snapshot.body, version: { increment: 1 } },
          select: { id: true, version: true },
        })
      }
    }

    // 스냅샷이 없으면 변경 없음
    return { id, message: '되돌릴 스냅샷이 없습니다.' }
  }

}

/**
 * 확장자로 짐작한다 — 브라우저가 파일을 열 수 있게 하는 최소한의 성의.
 *
 * 예전에는 전부 `application/octet-stream` 이었다. 그러면 요약을 만드는 쪽이 **글인지
 * 그림인지 알 수 없어** 전부 「읽을 수 없는 형식」이 된다. mime 을 흘려 두면 그 대가를
 * 한참 뒤에 다른 자리에서 치른다.
 */
function guessMime(filename: string): string {
  const ext = filename.toLowerCase().split('.').pop() ?? ''
  const map: Record<string, string> = {
    png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif',
    webp: 'image/webp', svg: 'image/svg+xml', pdf: 'application/pdf',
    txt: 'text/plain; charset=utf-8', log: 'text/plain; charset=utf-8',
    md: 'text/markdown; charset=utf-8', json: 'application/json',
    csv: 'text/csv; charset=utf-8', tsv: 'text/tab-separated-values; charset=utf-8',
    yaml: 'application/yaml', yml: 'application/yaml', xml: 'application/xml',
    // 오피스 형식 — 격리 실행기의 파이썬이 글을 뽑는 대상이다(`extract.ts`).
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  }
  return map[ext] ?? 'application/octet-stream'
}
