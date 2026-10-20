import { Injectable, Logger, NotFoundException, UnprocessableEntityException, ForbiddenException } from '@nestjs/common'
import { ulid } from 'ulid'
import { createHash } from 'node:crypto'
import { PrismaService } from '../../prisma.service.js'
import { InboxService } from '../inbox/inbox.service.js'
import { AttachmentStoreService } from '../storage/attachment-store.service.js'
import { AttachmentDigestService } from '../attachment/attachment-digest.service.js'
// 형식 짐작은 첨부 모듈 한 곳에 있다 — 이슈 첨부와 문서 첨부가 같은 파일을 다르게 부르지 않게.
import { guessMime } from '../attachment/mime.js'
import { canSeeDoc, visibleDocWhere } from '../llm/grounding.js'
import { josa } from '@waggle/contracts'
import { AuditService } from '../safety/audit.service.js'
import { DocDigestService } from './doc-digest.service.js'
import { searchDocs } from './doc-search.js'
import { decomposeSections } from './doc-sections.js'
// 감사 기록 한 줄을 만드는 규칙(개인 문서는 제목을 싣지 않는다)은 그 파일 하나에 있다.
import { docEvent, type DocAudit } from './doc-audit.js'

/** 검토 중 — 이 상태의 본문은 팀장이 보고 있는 그 본문이라 고칠 수 없다. */
const REVIEW = 'review'

/**
 * **검토가 끝나거나 거둬졌을 때 돌아갈 상태** — 승인본이 있으면 팀 문서, 없으면 개인 문서.
 *
 * 반려와 검토 요청 취소가 같은 규칙을 쓴다. 검토 요청은 `personal → review`(처음 올림)와
 * `team → review`(수정본) 둘뿐이고, 승인본은 승인할 때만 생기므로 «승인본이 있나» 가 곧
 * «요청 전에 무엇이었나» 다. 개정본을 돌려보낼 때 문서 전체가 개인 문서로 떨어지면 안 된다 —
 * 다른 사람이 못 열고(404), 멀쩡한 승인본이 아무의 AI 에도 안 실린다.
 */
function outOfReview(doc: { currentSnapshotId: string | null }): 'team' | 'personal' {
  return doc.currentSnapshotId ? 'team' : 'personal'
}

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
  private readonly logger = new Logger('doc')

  constructor(
    private readonly prisma: PrismaService,
    private readonly inbox: InboxService,
    private readonly store: AttachmentStoreService,
    private readonly digests: AttachmentDigestService,
    /** 승인본 색인(요약·핵심어). 첨부 요약(`digests`)과 다른 것이다 — 이쪽은 문서 본문을 읽는다. */
    private readonly indexer: DocDigestService,
    /** 감사 기록 — 상태를 바꾸는 쓰기와 **같은 트랜잭션**에 적는다(A-7). */
    private readonly audit: AuditService,
  ) {}

  /**
   * `GET /api/docs?epicId=&state=` — 문서 목록.
   *
   * **남의 개인 문서는 목록에도 안 나온다.** 상세·수정·대조는 `mine` 이 막고 있었는데
   * 목록만 전부를 내려줬다 — 제목과 작성자가 그대로 보이고, 「개인 문서」 탭이 남의 초안으로
   * 찼다. 누르면 「대상이 사라졌습니다」다. 사람이 늘수록 그 탭이 쓸모없어진다.
   */
  async list(requesterId: string, params: { epicId?: string; state?: string; authorId?: string; q?: string }) {
    // 보이는 선은 한 벌이다(`visibleDocWhere`) — 상세(`mine`)·검색·바깥 도구가 같은 선을 쓴다.
    const where: any = { ...visibleDocWhere(requesterId) }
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

    // 본문은 목록에 필요 없다 — 문서가 늘면 목록 한 번이 전 문서 본문을 다 읽는다.
    const docs = await this.prisma.doc.findMany({
      where,
      orderBy: { updatedAt: 'desc' },
      select: { id: true, title: true, state: true, epicId: true, authorId: true, version: true, currentSnapshotId: true, updatedAt: true },
    })

    /*
      「마지막 승인」은 **지금 승인본**(`currentSnapshotId`)의 시각이다.

      예전에는 스냅샷 중 `approvedAt` 이 가장 늦은 것을 집었다. AI 맥락·검색·바깥 도구는
      `currentSnapshotId` 를 본다 — 두 정의가 갈리면 화면이 말하는 승인본과 AI 가 읽는
      승인본이 다를 수 있다(시계가 어긋난 두 승인 · 손으로 고친 행).
    */
    const snapIds = docs.map((d) => d.currentSnapshotId).filter((x): x is string => !!x)
    const approved = snapIds.length > 0
      ? await this.prisma.docSnapshot.findMany({ where: { id: { in: snapIds } }, select: { id: true, approvedAt: true } })
      : []
    const approvedAt = new Map(approved.map((a) => [a.id, a.approvedAt]))

    return docs.map((d) => ({
      id: d.id,
      title: d.title,
      state: d.state,
      epicId: d.epicId,
      authorId: d.authorId,
      version: d.version,
      currentSnapshotId: d.currentSnapshotId,
      lastApprovedAt: d.currentSnapshotId ? approvedAt.get(d.currentSnapshotId) ?? null : null,
      updatedAt: d.updatedAt,
      ...(matches ? { match: matches.get(d.id) ?? null } : {}),
    }))
  }

  /** `POST /api/docs` — 문서 생성. `audit` 을 주면 같은 트랜잭션에 남긴다(바깥 도구). */
  async create(authorId: string, body: { title: string; epicId?: string; content?: string }, audit?: DocAudit) {
    const doc = await this.prisma.$transaction(async (tx) => {
      const made = await tx.doc.create({
        data: {
          id: ulid(),
          title: body.title,
          epicId: body.epicId ?? null,
          authorId,
          body: body.content ?? '',
          state: 'personal',
        },
      })
      // 새 문서는 늘 개인 문서다 — 바깥 도구가 넘긴 제목은 기록에 남지 않는다(`docEvent`).
      if (audit) await this.audit.record(docEvent(made, audit), tx)
      return made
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
   * 선은 `canSeeDoc` 한 벌이다 — 목록·검색(`visibleDocWhere`)과 같은 선.
   *
   * 없는 것처럼 답한다(404). 403 은 «있긴 있다»를 알려 주는 셈이라, 개인 문서에서는
   * 그 한 조각도 주지 않는다.
   *
   * 상세·수정·대조뿐 아니라 **이력·스냅샷·절·첨부**도 이 문을 지난다. 예전에는 그 넷이
   * 요청자를 안 받아서, 남의 개인 문서 id 만 알면 첨부 목록(요약까지)과 이력을 읽을 수 있었다.
   */
  private mine(doc: { state: string; authorId: string }, userId?: string): void {
    if (canSeeDoc(doc, userId)) return
    throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })
  }

  /** 볼 수 있는 문서 한 장 — 없거나 못 보면 «사라졌습니다». */
  private async visible(id: string, userId?: string) {
    const doc = await this.prisma.doc.findUnique({ where: { id } })
    if (!doc) throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })
    this.mine(doc, userId)
    return doc
  }

  /**
   * **검토 중에는 본문을 잠근다** — 고치기 · 수정본 버리기 · 첨부 더하기 전부.
   *
   * 승인은 «팀장이 본 본문» 을 굳히는 일이다. 검토 중에도 누구나 고칠 수 있으면, 팀장이 읽은
   * 것과 승인 순간 굳는 것이 달라진다 — 팀장은 A 를 승인했는데 전원의 AI 에는 B 가 흐른다.
   * 첨부도 같다: 붙이는 순간 요약이 맥락에 실리므로 승인 경로 밖에서 들어오는 문이 된다.
   *
   * 검토 밖에서는 작성자가 아니어도 고칠 수 있다(팀 문서는 팀이 고친다). 고친 것은 다시
   * 검토를 거쳐야 승인본이 된다.
   */
  private unlocked(doc: { state: string }): void {
    if (doc.state !== REVIEW) return
    throw new UnprocessableEntityException({
      code: 'invalid_state',
      message: '검토 중인 문서는 고칠 수 없습니다 — 승인이나 반려가 난 뒤에 고치세요.',
    })
  }

  /**
   * 조건부 쓰기가 아무 행도 못 바꿨다 — **그사이** 무엇이 달라졌는지 다시 보고 그 말로 실패한다.
   *
   * 읽고 비교한 뒤 `where: { id }` 로 쓰면, 그 사이에 남이 고친 것·검토가 시작된 것을 덮는다.
   * 그래서 쓰기마다 조건(판 · 상태)을 같이 걸고, 못 바꿨으면 여기서 이유를 가린다.
   */
  private async lost(id: string): Promise<never> {
    const now = await this.prisma.doc.findUnique({ where: { id }, select: { state: true } })
    if (!now) throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })
    this.unlocked(now)
    throw new UnprocessableEntityException({ code: 'conflict', message: '다른 사람이 먼저 수정했습니다.' })
  }

  /** 지금 승인본 — **`currentSnapshotId` 하나로 정한다**(AI 맥락·검색·바깥 도구와 같은 정의). */
  private currentSnapshot(doc: { currentSnapshotId: string | null }) {
    if (!doc.currentSnapshotId) return Promise.resolve(null)
    return this.prisma.docSnapshot.findUnique({
      where: { id: doc.currentSnapshotId },
      include: { sections: { orderBy: { order: 'asc' } } },
    })
  }

  /**
   * 상태가 바뀐 **뒤**의 알림·정리 — 실패해도 요청을 실패시키지 않는다.
   *
   * 예전에는 상태를 바꾼 다음 알림이 던지면 500 이었다. 상태는 이미 바뀌었으므로 사람이 다시
   * 누르면 「이미 검토 중입니다」로 막히고, 검토를 거둘 길도 없어 문서가 그 자리에 굳었다.
   * 알림이 빠졌다는 사실은 기록(로그)에 남는다. 문서는 팀 문서 화면의 「검토 중」에 그대로 보인다.
   */
  private async after(what: string, docId: string, job: () => Promise<void>): Promise<void> {
    try {
      await job()
    } catch (err) {
      this.logger.warn(`${what} 실패(${docId}): ${String(err)}`)
    }
  }

  async get(id: string, userId?: string) {
    const doc = await this.visible(id, userId)
    const currentSnapshot = await this.currentSnapshot(doc)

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

  /**
   * `PATCH /api/docs/:id` — 본문 편집 (수정본 저장). 바깥 도구의 `update_doc` 도 이 길이다.
   *
   * 판(`version`)과 상태를 **쓰는 순간에** 다시 건다 — 읽고 비교한 뒤 `where: { id }` 로 쓰면
   * 그 사이에 남이 고친 것을 덮고, 검토가 막 시작된 본문도 바꾼다.
   */
  async update(id: string, body: { title?: string; content?: string }, version: number, userId?: string, audit?: DocAudit) {
    const doc = await this.visible(id, userId)
    this.unlocked(doc)
    if (doc.version !== version) {
      throw new UnprocessableEntityException({ code: 'conflict', message: '다른 사람이 먼저 수정했습니다.' })
    }

    const data: any = {}
    if (body.title !== undefined) data.title = body.title
    if (body.content !== undefined) data.body = body.content
    data.version = version + 1

    const title = (data.title as string | undefined) ?? doc.title
    const done = await this.prisma.$transaction(async (tx) => {
      const r = await tx.doc.updateMany({ where: { id, version, state: { not: REVIEW } }, data })
      if (r.count === 0) return false
      // 바뀐 제목으로 남긴다 — 승인본이 있는 문서일 때만(`docEvent`).
      if (audit) await this.audit.record(docEvent({ ...doc, title }, audit), tx)
      return true
    })
    if (!done) return this.lost(id)
    return { id, title, version: version + 1 }
  }

  /**
   * `DELETE /api/docs/:id` — 삭제 (작성자만).
   *
   * **첨부도 같이 지운다.** 첨부 행은 문서에 외래 키로 묶여 있지 않아(`Attachment.docId`) 문서만
   * 지우면 행이 남는다 — 아무 화면에서도 안 보이는데 파일은 그대로 자리를 차지한다.
   * 행은 문서와 한 트랜잭션에서 지우고, 파일은 그 뒤에 **아무도 참조하지 않을 때만** 지운다
   * (`releaseIfUnused` — 같은 내용의 다른 첨부·근거로 쓰인 그림은 남는다).
   */
  async remove(id: string, userId: string) {
    const doc = await this.visible(id, userId)
    if (doc.authorId !== userId) throw new ForbiddenException({ code: 'forbidden', message: '작성자만 삭제할 수 있습니다.' })

    const files = await this.prisma.$transaction(async (tx) => {
      const rows = await tx.attachment.findMany({ where: { docId: id }, select: { sha256: true } })
      await tx.attachment.deleteMany({ where: { docId: id } })
      const gone = await tx.doc.deleteMany({ where: { id } })
      if (gone.count === 0) throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })
      // 문서 행은 사라져도 기록은 남는다 — 「누가 언제 무엇을 지웠나」는 팀 문서면 제목으로,
      // 개인 문서면 id 로만 답한다(제목은 주인만 보던 것이다 — `docEvent`).
      await this.audit.record(docEvent(doc, {
        actorKind: 'human', actorId: userId, action: 'doc.deleted',
        detail: { title: doc.title, state: doc.state, attachments: rows.length },
      }), tx)
      return rows.map((r) => r.sha256)
    })
    for (const sha of new Set(files)) {
      await this.after('첨부 파일 정리', id, () => this.store.releaseIfUnused(sha))
    }
    // 검토 중에 지웠으면 승인자들에게 간 요청이 갈 곳 없는 줄로 남는다.
    await this.after('승인 요청 정리', id, () => this.closeRequests(id))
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
  async promote(id: string, userId: string, audit?: DocAudit) {
    const doc = await this.visible(id, userId)
    if (doc.authorId !== userId) throw new ForbiddenException({ code: 'forbidden', message: '작성자만 요청할 수 있습니다.' })
    if (doc.state === REVIEW) {
      throw new UnprocessableEntityException({ code: 'invalid_state', message: '이미 검토 중입니다.' })
    }
    if (doc.state === 'team' && doc.body === ((await this.currentSnapshot(doc))?.body ?? '')) {
      throw new UnprocessableEntityException({ code: 'no_change', message: '승인본과 달라진 것이 없습니다.' })
    }

    /*
      **본 판 그대로** 검토로 보낸다 — 상태와 판(`version`)을 쓰는 순간에 다시 건다.

      위에서 «달라진 것이 있다» 를 확인한 본문과 검토에 들어가는 본문이 같아야 한다. 그 사이에
      누가 고쳤으면 판이 달라 여기서 막힌다. 검토에 들어간 뒤로는 본문이 잠긴다(`unlocked`) —
      그래서 승인되는 본문은 검토가 시작된 순간의 본문이다.
    */
    const moved = await this.prisma.$transaction(async (tx) => {
      const r = await tx.doc.updateMany({ where: { id, state: doc.state, version: doc.version }, data: { state: REVIEW } })
      if (r.count === 0) return false
      // 화면에서 누른 것은 사람이, 바깥 도구가 부른 것은 그 토큰의 AI 가 — 같은 행위명이다.
      // 처음 올리는 개인 문서는 아직 승인본이 없다 — 제목은 남지 않는다(`docEvent`).
      await this.audit.record(docEvent(doc, audit ?? {
        actorKind: 'human', actorId: userId, action: 'doc.review_requested',
        detail: { title: doc.title, from: doc.state, version: doc.version },
      }), tx)
      return true
    })
    if (!moved) {
      // 같은 순간 다른 쪽(바깥 도구 · 다른 창)이 먼저 올렸으면 그 말로, 아니면 «남이 고쳤다» 로.
      if ((await this.stateOf(id)) === REVIEW) {
        throw new UnprocessableEntityException({ code: 'invalid_state', message: '이미 검토 중입니다.' })
      }
      return this.lost(id)
    }
    const updated = { id, state: REVIEW }

    /**
     * **승인할 사람에게 알린다.**
     *
     * 예전에는 상태만 `review` 로 바꾸고 끝났다. 요청한 사람은 보낸 것 같은데
     * 받는 사람에게는 온 적이 없었다 — 팀장이 우연히 팀 문서 화면을 열어 「검토 중」
     * 숫자를 봐야만 알 수 있었다. 팀 문서 유통망이 제품의 축인데 그 입구가 그랬다.
     *
     * 지정된 승인자는 없다(누구든 팀장·관리자면 승인한다). 그래서 **전원에게** 넣는다 —
     * 한 사람을 골라 넣으면 그 사람이 자리에 없을 때 문서가 멈춘다.
     *
     * 상태는 이미 바뀌었다 — 알림이 실패해도 요청은 성공으로 돌려준다(`after`).
     */
    await this.after('승인자 알림', doc.id, () => this.notifyApprovers(doc.id, doc.title, userId))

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

  /**
   * `POST /api/docs/:id/approve` — 승인 → 스냅샷 발행 (review → team)
   *
   * `expectedVersion` — 승인하는 사람이 **화면에서 본 판**. 주면 그 판일 때만 승인한다.
   * 검토 중에는 본문이 잠겨 있지만, 화면을 열어 둔 사이 반려 → 고침 → 다시 요청이 지나가면
   * 팀장이 본 적 없는 본문이 같은 단추로 굳는다.
   *
   * 작성자 자신이 팀장이면 자기 문서를 승인할 수 있다(정한 방침 — 팀장이 한 명인 팀에서 멈추지 않게).
   */
  async approve(id: string, approverId: string, approverRole: string, expectedVersion?: number) {
    const doc = await this.prisma.doc.findUnique({ where: { id } })
    if (!doc) throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })
    if (doc.state !== REVIEW) throw new UnprocessableEntityException({ code: 'invalid_state', message: '검토 대기 상태만 승인할 수 있습니다.' })

    // 팀장 부재 시 관리자
    if (approverRole !== 'lead' && approverRole !== 'admin') {
      throw new ForbiddenException({ code: 'forbidden', message: '팀장 또는 관리자만 승인할 수 있습니다.' })
    }
    if (expectedVersion !== undefined && expectedVersion !== doc.version) {
      throw new UnprocessableEntityException({ code: 'conflict', message: '보고 있던 사이 문서가 바뀌었습니다. 다시 열어 확인해 주세요.' })
    }

    /*
      **한 트랜잭션, 먼저 집는 쪽이 이긴다.**

      예전에는 스냅샷 → 절 N개 → 색인 예약 → 문서 갱신을 따로따로 썼다. 두 사람이 동시에 누르면
      스냅샷이 둘 생겼고, 중간에 실패하면 문서는 검토 중인데 아무도 가리키지 않는 스냅샷이 남았다.
      이제 «검토 중 · 이 판» 일 때만 문서를 팀 문서로 바꾸고(조건부 쓰기 — 나중 사람은 0행),
      같은 트랜잭션에서 스냅샷과 절을 쓴다.

      굳히는 본문은 위에서 읽은 그 판의 본문이다 — 검토 중에는 본문이 잠겨 있고(`unlocked`),
      판까지 같이 걸었으므로 읽은 뒤에 바뀌었으면 여기서 막힌다.
    */
    const snapshotId = ulid()
    const sections = decomposeSections(doc.body)
    const claimed = await this.prisma.$transaction(async (tx) => {
      const r = await tx.doc.updateMany({
        where: { id, state: REVIEW, version: doc.version },
        data: { state: 'team', currentSnapshotId: snapshotId, version: { increment: 1 } },
      })
      if (r.count === 0) return false
      await tx.docSnapshot.create({
        data: {
          id: snapshotId,
          docId: id,
          body: doc.body,
          contentHash: createHash('sha256').update(doc.body).digest('hex'),
          approvedBy: approverId,
          approvedAt: new Date(),
        },
      })
      if (sections.length > 0) {
        await tx.docSection.createMany({
          data: sections.map((s, i) => ({ id: ulid(), snapshotId, anchor: s.anchor, heading: s.heading, body: s.body, order: i })),
        })
      }
      // 팀 지식이 되는 순간이다(A-8) — 기록이 실패하면 승인본도 생기지 않는다.
      // 이 트랜잭션에서 승인본이 생기므로 팀 문서로 적는다(제목을 남긴다).
      await this.audit.record(docEvent({ ...doc, currentSnapshotId: snapshotId }, {
        actorKind: 'human', actorId: approverId, action: 'doc.approved',
        detail: { title: doc.title, snapshotId, previousSnapshotId: doc.currentSnapshotId, version: doc.version },
      }), tx)
      return true
    })
    if (!claimed) {
      throw new UnprocessableEntityException({ code: 'invalid_state', message: '이미 처리된 요청입니다. 다시 열어 확인해 주세요.' })
    }

    // 승인본 색인(요약·핵심어) — **커밋된 뒤에** 띄운다. 기다리지 않는다(승인 응답을 모델 호출만큼 붙잡지 않게).
    // 예전에는 문서 갱신보다 먼저 띄워서, 갱신이 실패하면 아무도 가리키지 않는 스냅샷을 읽었다.
    this.indexer.schedule(snapshotId, approverId)

    await this.after('작성자 알림', id, () => this.notifyAuthor(doc.id, doc.title, doc.authorId, 'approved'))
    await this.after('승인 요청 정리', id, () => this.closeRequests(id))
    return { id, state: 'team', currentSnapshotId: snapshotId, version: doc.version + 1 }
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
    if (doc.state !== REVIEW) throw new UnprocessableEntityException({ code: 'invalid_state', message: '검토 대기 상태만 반려할 수 있습니다.' })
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
     * 승인본이 있으면 팀 문서로 돌린다(`outOfReview`). 반려된 수정본은 본문(`body`)에 그대로 남아
     * 작성자가 고쳐 다시 올리거나 「수정본 버리기」로 버린다.
     */
    const next = outOfReview(doc)

    /*
      **사유를 남긴다.** 화면은 「사유가 이력에 남는다」고 약속한다(시안 Know5).
      받아 놓고 버리면 그 약속이 거짓이 되고, 작성자는 왜 돌아왔는지 알 수 없다.

      상태 변경과 **같은 트랜잭션**이다(A-7 — 기록 실패 = 행위 실패). 예전에는 맨 끝에 따로
      적어서, 기록이 실패하면 문서는 이미 돌아갔는데 요청은 500 이고 사유는 어디에도 없었다.
      «검토 중» 일 때만 바꾼다 — 같은 순간 다른 사람이 승인했으면 이쪽은 0행이다.
    */
    const done = await this.prisma.$transaction(async (tx) => {
      const r = await tx.doc.updateMany({ where: { id, state: REVIEW, version: doc.version }, data: { state: next } })
      if (r.count === 0) return false
      await this.audit.record(docEvent(doc, { actorKind: 'human', actorId: rejecterId, action: 'doc.rejected', detail: { reason: why } }), tx)
      return true
    })
    if (!done) {
      throw new UnprocessableEntityException({ code: 'invalid_state', message: '이미 처리된 요청입니다. 다시 열어 확인해 주세요.' })
    }

    await this.after('작성자 알림', id, () => this.notifyAuthor(doc.id, doc.title, doc.authorId, 'rejected', why))
    await this.after('승인 요청 정리', id, () => this.closeRequests(id))
    return { id, state: next }
  }

  /**
   * `POST /api/docs/:id/withdraw` — **검토 요청 취소.** 검토를 요청한 사람이 요청을 거둔다.
   *
   * 검토 중에는 본문·첨부·수정본 버리기가 잠긴다(`unlocked`). 거둘 길이 없으면 오타 하나를
   * 고치려 해도 팀장의 승인·반려를 기다려야 했다. 거두면 요청 전 상태로 돌아간다 — 승인본이
   * 있으면 팀 문서(고친 본문은 그대로 남아 다시 「변경 승인 요청」을 할 수 있다), 없으면 개인 문서.
   *
   * 거두는 것은 승격이 아니다(A-6 면역 목록 밖) — 팀 지식은 바뀌지 않는다. 승인본에는 손대지
   * 않는다(A-8): 바꾸는 것은 문서의 상태 하나다.
   *
   * **«요청한 사람» 은 작성자다.** 검토 요청(`promote`)은 작성자만 할 수 있고(화면 · 바깥 도구의
   * `request_review` 가 같은 `promote` 를 탄다), 작성자는 만든 뒤 바뀌지 않는다. 그래서 따로 적어
   * 둔 칸 없이 `authorId` 로 판정한다. 바깥 도구(MCP)에는 열지 않는다 — 거두는 것은 화면에서 사람이 한다.
   *
   * 거절은 둘 다 422 다(기획서 knowledge §4 K-1) — 검토 중이 아니면, 요청한 사람이 아니면.
   */
  async withdraw(id: string, userId: string) {
    const doc = await this.visible(id, userId)
    if (doc.state !== REVIEW) {
      throw new UnprocessableEntityException({ code: 'invalid_state', message: '검토 중인 문서가 아닙니다.' })
    }
    if (doc.authorId !== userId) {
      throw new ForbiddenException({ code: 'forbidden', message: '검토를 요청한 사람만 취소할 수 있습니다.' })
    }

    const next = outOfReview(doc)

    /*
      «검토 중 · 이 판» 일 때만 되돌린다 — 반려와 같은 조건부 쓰기다. 같은 순간 팀장이 승인·반려했으면
      이쪽은 0행이다. 판까지 거는 이유: 그사이 승인 → 고침 → 다시 요청이 지나가면 상태는 다시 «검토 중»
      인데 승인본이 생겨 있다 — 위에서 읽은 대로 개인 문서로 돌리면 팀 문서가 사라진다.

      기록은 같은 트랜잭션이다(A-7 — 기록 실패 = 행위 실패).
    */
    const done = await this.prisma.$transaction(async (tx) => {
      const r = await tx.doc.updateMany({ where: { id, state: REVIEW, version: doc.version }, data: { state: next } })
      if (r.count === 0) return false
      await this.audit.record(docEvent(doc, {
        actorKind: 'human', actorId: userId, action: 'doc.review_withdrawn',
        detail: { title: doc.title, to: next, version: doc.version },
      }), tx)
      return true
    })
    if (!done) {
      if ((await this.stateOf(id)) !== REVIEW) {
        throw new UnprocessableEntityException({ code: 'invalid_state', message: '검토 중인 문서가 아닙니다.' })
      }
      throw new UnprocessableEntityException({ code: 'invalid_state', message: '이미 처리된 요청입니다. 다시 열어 확인해 주세요.' })
    }

    // 승인자들의 «나를 기다리는 것» 에서 이 요청을 걷는다 — 걷힌 줄마다 스트림이 나가 배지가 그 자리에서 준다.
    await this.after('승인 요청 정리', id, () => this.closeRequests(id))
    return { id, state: next }
  }

  /** `GET /api/docs/:id/diff` — 수정본 vs 현재 스냅샷 대조 */
  async diff(id: string, userId?: string) {
    const doc = await this.visible(id, userId)
    const current = await this.currentSnapshot(doc)

    const approvedBody = current?.body ?? ''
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
      approvedAt: current?.approvedAt ?? null,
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
  async history(id: string, userId?: string) {
    await this.visible(id, userId)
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
  async snapshots(id: string, userId?: string) {
    await this.visible(id, userId)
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

  /**
   * `GET /api/docs/:snapshotId/section/:anchor` — 문단 앵커 조회 (근거 칩 착지점)
   *
   * 스냅샷 id 로 오지만 **문서를 볼 수 있는 사람에게만** 연다 — 같은 문(`mine`)이다.
   */
  async section(snapshotId: string, anchor: string, userId?: string) {
    const section = await this.prisma.docSection.findFirst({
      where: { snapshotId, anchor },
      include: { snapshot: { select: { doc: { select: { state: true, authorId: true } } } } },
    })
    if (!section || !canSeeDoc(section.snapshot.doc, userId)) {
      throw new NotFoundException({ code: 'target_gone', message: '해당 문단을 찾을 수 없습니다.' })
    }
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
    // 남의 개인 문서에는 못 붙이고, 검토 중에는 잠근다 — 붙이는 순간 요약이 AI 맥락에 실린다.
    const doc = await this.visible(id, userId)
    this.unlocked(doc)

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
  async listAttachments(id: string, userId?: string) {
    await this.visible(id, userId)
    return this.prisma.attachment.findMany({
      where: { docId: id },
      orderBy: { createdAt: 'asc' },
      select: {
        id: true, filename: true, mimeType: true, bytes: true, createdAt: true,
        summary: true, summaryState: true, summaryBy: true,
      },
    })
  }

  /**
   * `DELETE /api/docs/:id/revision` — 수정본 버리기 (원본만 남음)
   *
   * 고치기와 같은 규칙이다 — 볼 수 있는 사람이면 누구나(팀 문서는 팀이 고친다), 단 검토 중에는
   * 잠긴다. 검토 중에 버리면 팀장이 보고 있던 본문이 승인 직전에 승인본으로 되돌아간다.
   */
  async discardRevision(id: string, userId: string) {
    const doc = await this.visible(id, userId)
    this.unlocked(doc)

    // 현재 스냅샷의 body로 되돌림 — 수정본 버리기
    const snapshot = await this.currentSnapshot(doc)
    if (!snapshot) return { id, message: '되돌릴 스냅샷이 없습니다.' }

    // 승인 전 본문은 이력이 없다 — 버리면 되돌릴 수 없으므로 같은 트랜잭션에 누가 버렸는지 남긴다.
    const done = await this.prisma.$transaction(async (tx) => {
      const r = await tx.doc.updateMany({
        where: { id, version: doc.version, state: { not: REVIEW } },
        data: { body: snapshot.body, version: { increment: 1 } },
      })
      if (r.count === 0) return false
      await this.audit.record(docEvent(doc, {
        actorKind: 'human', actorId: userId, action: 'doc.revision_discarded',
        detail: { title: doc.title, version: doc.version, snapshotId: snapshot.id },
      }), tx)
      return true
    })
    if (!done) return this.lost(id)
    return { id, version: doc.version + 1 }
  }
}
