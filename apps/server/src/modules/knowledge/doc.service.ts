import { Injectable, Logger, NotFoundException, UnprocessableEntityException, ForbiddenException } from '@nestjs/common'
import { ulid } from 'ulid'
import { createHash } from 'node:crypto'
import { PrismaService } from '../../prisma.service.js'
import { AttachmentStoreService } from '../storage/attachment-store.service.js'
import { AttachmentDigestService } from '../attachment/attachment-digest.service.js'
// 형식 짐작은 첨부 모듈 한 곳에 있다 — 이슈 첨부와 문서 첨부가 같은 파일을 다르게 부르지 않게.
import { guessMime } from '../attachment/mime.js'
import { canSeeDoc, visibleDocWhere } from '../llm/grounding.js'
import { AuditService } from '../safety/audit.service.js'
import { DocDigestService } from './doc-digest.service.js'
import { DocStaleService } from './doc-stale.service.js'
import { searchDocs } from './doc-search.js'
import { decomposeSections } from './doc-sections.js'
// 감사 기록 한 줄을 만드는 규칙(개인 문서는 제목을 싣지 않는다)은 그 파일 하나에 있다.
import { docEvent, type DocAudit } from './doc-audit.js'

/** 트랜잭션 안의 DB 손잡이 — `$transaction` 이 넘겨 주는 것. */
type Tx = Parameters<Parameters<PrismaService['$transaction']>[0]>[0]

/** 문서의 두 자리 — 나만 보는 개인 문서, 팀이 함께 보고 AI 가 읽는 팀 문서. */
export type DocState = 'personal' | 'team'
const DOC_STATES: readonly string[] = ['personal', 'team']

/** 올리는 파일 — 화면이 base64 로 보낸다(이슈 첨부와 같은 모양). */
export interface DocFileInput { filename: string; mimeType?: string; contentBase64: string }

/** 파일 한 건의 상한 — 이슈 첨부와 같다. */
const FILE_MAX_BYTES = 10 * 1024 * 1024
/** 파일에서 꺼낸 글이 본문이 될 때의 상한 — 넘으면 앞부분만 본문이 된다(원본 파일은 그대로 남는다). */
const FILE_BODY_MAX_CHARS = 200_000

/**
 * 팀 문서 서비스 — `knowledge` 화면.
 *
 * ## 승인은 없다
 *
 * 문서는 올릴 때 **개인 문서 / 팀 문서** 를 고른다. 팀 문서는 저장하는 순간 팀에 나가고 AI 가 읽는다 —
 * 예전에는 검토 요청 → 팀장 승인을 거쳐야 했고, 그동안 문서는 아무의 AI 에도 실리지 않았다.
 *
 * ## 그래도 스냅샷은 남는다 — «게시본»
 *
 * 팀 문서를 저장할 때마다 그 판의 **불변 사본**(`DocSnapshot`)과 절(`DocSection`)을 만든다. AI 맥락·검색·
 * 근거 칩·실행 이력의 「그때 원문」이 전부 스냅샷 id 에 묶여 있다 — 답이 근거로 삼은 글이 나중에 문서가
 * 고쳐져도 그대로 열려야 한다(A-12). 바뀐 것은 «누가 굳히나» 다: 팀장의 승인이 아니라 저장이 굳힌다.
 * `approvedBy`·`approvedAt` 칸은 이제 «올린 사람 · 올린 때» 다(이름은 옛 기록 때문에 그대로 둔다).
 *
 * ## 파일이 곧 문서다
 *
 * 파일을 올리면 그 파일이 문서가 된다(`Doc.fileId`). 제목은 파일 이름에서 오고, 본문은 파일에서 꺼낸 글이다 —
 * 글 파일은 통째로, pdf·docx·pptx·xlsx 는 격리 실행기가 꺼낸다. 그림처럼 글을 꺼낼 수 없는 파일도 문서다:
 * 본문은 비고, AI 는 그 파일의 요약(`AttachmentDigestService`)으로 안다.
 */
@Injectable()
export class DocService {
  private readonly logger = new Logger('doc')

  constructor(
    private readonly prisma: PrismaService,
    private readonly store: AttachmentStoreService,
    private readonly digests: AttachmentDigestService,
    /** 게시본 색인(요약·핵심어). 첨부 요약(`digests`)과 다른 것이다 — 이쪽은 문서 본문을 읽는다. */
    private readonly indexer: DocDigestService,
    /** 감사 기록 — 상태를 바꾸는 쓰기와 **같은 트랜잭션**에 적는다(A-7). */
    private readonly audit: AuditService,
    /** «낡았을 수 있음» 표시 — 목록·상세에 함께 내려가고, 새 게시본이 서면 «변경 확인» 줄을 닫는다. */
    private readonly stale: DocStaleService,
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
      select: { id: true, title: true, state: true, epicId: true, authorId: true, version: true, currentSnapshotId: true, fileId: true, updatedAt: true },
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

    // 파일로 올린 문서는 파일 이름을 함께 준다 — 목록에서 «무슨 파일인가» 가 보이게.
    const fileIds = docs.map((d) => d.fileId).filter((x): x is string => !!x)
    const files = fileIds.length > 0
      ? await this.prisma.attachment.findMany({ where: { id: { in: fileIds } }, select: { id: true, filename: true } })
      : []
    const fileName = new Map(files.map((f) => [f.id, f.filename]))
    // 가리키는 코드가 바뀐 팀 문서 — 목록에서 «낡았을 수 있음» 이 보인다
    const stale = await this.stale.openFor(docs)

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
      fileName: d.fileId ? fileName.get(d.fileId) ?? null : null,
      stale: stale.has(d.id),
      ...(matches ? { match: matches.get(d.id) ?? null } : {}),
    }))
  }

  /**
   * `POST /api/docs` — 문서를 올린다. **개인 문서 / 팀 문서 를 올릴 때 고른다.**
   *
   * 글로 쓰거나(`content`) 파일을 올린다(`file`). 파일을 올리면 **그 파일이 문서다** — 제목을 비우면 파일 이름이
   * 제목이 되고, 본문은 파일에서 꺼낸 글이다. 팀 문서로 올리면 그 자리에서 게시본이 서고 AI 가 읽는다.
   *
   * `audit` 을 주면 그것을 같은 트랜잭션에 남긴다(바깥 도구). 화면에서 올린 팀 문서도 남긴다 — 팀 지식이 생기는 순간이다.
   */
  async create(
    authorId: string,
    body: { title?: string; epicId?: string | null; content?: string; state?: string; file?: DocFileInput },
    audit?: DocAudit,
  ) {
    const state = this.stateOr(body.state, 'personal')
    const file = body.file ? await this.takeFile(body.file) : null
    const title = (body.title ?? '').trim() || (file ? titleFromFilename(file.filename) : '')
    if (!title) throw new UnprocessableEntityException({ code: 'validation_failed', message: '제목을 입력하세요.' })
    if (body.epicId) await this.epicExists(body.epicId)
    const content = file ? file.text : body.content ?? ''

    const id = ulid()
    const made = await this.prisma.$transaction(async (tx) => {
      // 문서 행이 먼저다 — 게시본이 문서에 외래 키로 묶여 있다.
      await tx.doc.create({ data: { id, title, epicId: body.epicId ?? null, authorId, body: content, state } })
      const attachmentId = file ? await this.saveFile(tx, id, authorId, file) : null
      const snapshotId = state === 'team' ? await this.publish(tx, id, content, authorId) : null
      const doc = await tx.doc.update({ where: { id }, data: { fileId: attachmentId, currentSnapshotId: snapshotId } })
      // 개인 문서의 제목은 기록에 남지 않는다(`docEvent`). 화면에서 올린 개인 문서는 적지 않는다 — 나만 보는 글이다.
      const event = audit ?? (state === 'team'
        ? { actorKind: 'human' as const, actorId: authorId, action: 'doc.created' as const, detail: { title, state, file: file?.filename ?? null } }
        : null)
      if (event) await this.audit.record(docEvent(doc, event), tx)
      return { doc, attachmentId, snapshotId }
    })

    // 색인과 파일 요약은 **커밋된 뒤에** 띄운다. 기다리지 않는다 — 올리기 응답을 모델 호출만큼 붙잡지 않게.
    if (made.snapshotId) this.indexer.schedule(made.snapshotId, authorId)
    if (made.attachmentId) this.digests.schedule(made.attachmentId, authorId)
    return {
      id, title, state, version: made.doc.version, currentSnapshotId: made.snapshotId,
      // 파일에서 글을 다 꺼내지 못했으면 말한다 — 조용히 자르지 않는다.
      ...(file ? { file: { filename: file.filename, readable: file.readable, partial: file.partial } } : {}),
    }
  }

  private stateOr(given: string | undefined, fallback: DocState): DocState {
    if (given === undefined) return fallback
    if (!DOC_STATES.includes(given)) {
      throw new UnprocessableEntityException({ code: 'validation_failed', message: '개인 문서와 팀 문서 중에서 고르세요.' })
    }
    return given as DocState
  }

  private async epicExists(epicId: string): Promise<void> {
    const epic = await this.prisma.issue.findFirst({ where: { id: epicId, level: 'epic' }, select: { id: true } })
    if (!epic) throw new UnprocessableEntityException({ code: 'validation_failed', message: '에픽을 찾을 수 없습니다.' })
  }

  /**
   * 올린 파일을 받는다 — 크기를 보고, 보관소에 넣고, **본문이 될 글을 꺼낸다.**
   *
   * 글을 못 꺼내도(그림 · 스캔본 · 못 읽는 형식 · 격리 실행기에 못 닿음) 올리기를 막지 않는다 —
   * 파일은 그대로 문서이고, 본문만 빈다. 무엇을 못 읽었는지는 응답과 파일 요약이 말한다.
   */
  private async takeFile(input: DocFileInput) {
    const filename = String(input.filename ?? '').trim()
    if (!filename) throw new UnprocessableEntityException({ code: 'validation_failed', message: '파일 이름이 없습니다.' })
    const data = Buffer.from(input.contentBase64 ?? '', 'base64')
    if (data.length === 0) {
      throw new UnprocessableEntityException({ code: 'validation_failed', message: '빈 파일은 올릴 수 없습니다.' })
    }
    if (data.length > FILE_MAX_BYTES) {
      throw new UnprocessableEntityException({ code: 'validation_failed', message: '파일은 한 건에 10MB 까지입니다.' })
    }
    const mimeType = input.mimeType || guessMime(filename)
    const read = await this.digests.readText({ filename, mimeType }, data).catch((err) => {
      this.logger.warn(`파일에서 글을 꺼내지 못했습니다(${filename}): ${String(err)}`)
      return null
    })
    const text = (read?.text ?? '').slice(0, FILE_BODY_MAX_CHARS)
    return {
      filename, mimeType, bytes: data.length, sha256: await this.store.put(data),
      text, readable: read !== null, partial: !!read && (read.partial || read.text.length > FILE_BODY_MAX_CHARS),
    }
  }

  /** 파일 행을 문서에 건다 — 문서와 같은 트랜잭션이다. 돌려주는 것은 첨부 id(`Doc.fileId`). */
  private async saveFile(
    tx: Tx,
    docId: string,
    userId: string,
    file: { filename: string; mimeType: string; bytes: number; sha256: string },
  ): Promise<string> {
    const row = await tx.attachment.create({
      data: {
        id: ulid(), docId, filename: file.filename, mimeType: file.mimeType, bytes: file.bytes,
        sha256: file.sha256, uploaderId: userId, summaryState: 'pending',
      },
      select: { id: true },
    })
    return row.id
  }

  /**
   * **게시본을 세운다** — 이 본문의 불변 사본과 절. 팀 문서를 올리거나 저장할 때마다 부른다.
   *
   * 문서 행을 쓰는 쪽과 같은 트랜잭션이다 — 아무도 가리키지 않는 스냅샷이 남지 않게. 돌려주는 것은 스냅샷 id.
   */
  private async publish(tx: Tx, docId: string, body: string, userId: string): Promise<string> {
    const snapshotId = ulid()
    await tx.docSnapshot.create({
      data: {
        id: snapshotId, docId, body,
        contentHash: createHash('sha256').update(body).digest('hex'),
        approvedBy: userId, approvedAt: new Date(),
      },
    })
    const sections = decomposeSections(body)
    if (sections.length > 0) {
      await tx.docSection.createMany({
        data: sections.map((sec, i) => ({ id: ulid(), snapshotId, anchor: sec.anchor, heading: sec.heading, body: sec.body, order: i })),
      })
    }
    return snapshotId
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
   * 팀 문서는 막지 않는다 — 팀에 내놓기로 한 문서다.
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

  /** 지금 승인본 — **`currentSnapshotId` 하나로 정한다**(AI 맥락·검색·바깥 도구와 같은 정의). */
  private currentSnapshot(doc: { currentSnapshotId: string | null }) {
    if (!doc.currentSnapshotId) return Promise.resolve(null)
    return this.prisma.docSnapshot.findUnique({
      where: { id: doc.currentSnapshotId },
      include: { sections: { orderBy: { order: 'asc' } } },
    })
  }

  /** 쓰기가 끝난 **뒤**의 정리 — 실패해도 요청을 실패시키지 않는다. 빠졌다는 사실은 로그에 남는다. */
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
    // 파일로 올린 문서면 그 파일 — 화면이 본문 위에 원본을 세운다.
    const file = doc.fileId
      ? await this.prisma.attachment.findUnique({
          where: { id: doc.fileId },
          select: { id: true, filename: true, mimeType: true, bytes: true, summary: true, summaryState: true, summaryBy: true, createdAt: true },
        })
      : null

    /*
      **AI 가 이 문서를 무엇으로 알고 있나** — 승인할 때 적은 요약·핵심어를 같이 준다.
      검색과 AI 맥락 선별이 이걸로 문서를 고른다. 틀렸으면 사람이 그 자리에서 다시 읽힌다
      (`POST /api/docs/:id/digest`) — 첨부 요약을 화면에 보여 주는 것과 같은 이유다.
    */
    return {
      id: doc.id,
      title: doc.title,
      // 가리키는 코드가 저장소에서 바뀌었다 — 무엇이 바뀌었는지까지(F-11 · R-138). 없으면 `null`
      stale: (await this.stale.openFor([doc])).get(doc.id) ?? null,
      body: doc.body, // 편집 중인 본문
      state: doc.state,
      epicId: doc.epicId,
      authorId: doc.authorId,
      version: doc.version,
      currentSnapshotId: doc.currentSnapshotId,
      file,
      // AI 가 읽는 게시본 — 팀 문서는 저장할 때마다 새로 선다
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
   * `PATCH /api/docs/:id` — 고친다. 제목 · 본문 · 소속 에픽 · **개인 문서 ↔ 팀 문서**.
   *
   * **팀 문서는 저장하는 순간 팀에 나간다** — 본문이 달라졌으면 그 판의 게시본이 새로 서고 AI 가 그것을 읽는다.
   * 개인 문서를 팀 문서로 올리는 것도 여기다(`state: 'team'`). 팀 문서를 개인 문서로 돌리면 팀에서 사라진다 —
   * 앞서 세운 게시본은 남아, 그것을 근거로 삼은 답의 「그때 원문」은 그대로 열린다.
   *
   * 팀 문서는 팀이 고친다 — 작성자가 아니어도 본문·제목을 고칠 수 있다. **자리를 바꾸는 것**(개인 ↔ 팀)은 작성자만 한다:
   * 남이 내 문서를 팀에서 내리거나, 남의 개인 문서를 올릴 수는 없다(남의 개인 문서는 애초에 보이지 않는다).
   *
   * 판(`version`)을 **쓰는 순간에** 다시 건다 — 읽고 비교한 뒤 `where: { id }` 로 쓰면 그 사이에 남이 고친 것을 덮는다.
   */
  async update(
    id: string,
    body: { title?: string; content?: string; state?: string; epicId?: string | null },
    version: number,
    userId?: string,
    audit?: DocAudit,
  ) {
    const doc = await this.visible(id, userId)
    if (doc.version !== version) {
      throw new UnprocessableEntityException({ code: 'conflict', message: '다른 사람이 먼저 수정했습니다.' })
    }

    const state = this.stateOr(body.state, doc.state as DocState)
    if (state !== doc.state && doc.authorId !== userId) {
      throw new ForbiddenException({ code: 'forbidden', message: '작성자만 개인 문서와 팀 문서를 바꿀 수 있습니다.' })
    }
    const title = body.title !== undefined ? body.title.trim() : doc.title
    if (!title) throw new UnprocessableEntityException({ code: 'validation_failed', message: '제목을 입력하세요.' })
    if (body.epicId) await this.epicExists(body.epicId)
    const content = body.content ?? doc.body

    // 팀 문서인데 게시본이 지금 본문과 다르면(올리는 중 · 본문을 고침 · 예전에 승인 없이 남아 있던 수정본) 새로 세운다.
    const current = state === 'team' ? await this.currentSnapshot(doc) : null
    const republish = state === 'team' && (!current || current.body !== content)

    const done = await this.prisma.$transaction(async (tx) => {
      const snapshotId = republish ? await this.publish(tx, id, content, userId ?? doc.authorId) : null
      const r = await tx.doc.updateMany({
        where: { id, version },
        data: {
          title, body: content, state, version: version + 1,
          ...(body.epicId !== undefined ? { epicId: body.epicId } : {}),
          ...(state === 'personal' ? { currentSnapshotId: null } : snapshotId ? { currentSnapshotId: snapshotId } : {}),
        },
      })
      // 못 바꿨다 — 그사이 남이 고쳤다. 던져서 방금 세운 게시본까지 없던 일로 한다.
      if (r.count === 0) throw new UnprocessableEntityException({ code: 'conflict', message: '다른 사람이 먼저 수정했습니다.' })

      const after = { id, title, currentSnapshotId: state === 'personal' ? null : snapshotId ?? doc.currentSnapshotId }
      const actor = { actorKind: 'human' as const, actorId: userId ?? doc.authorId }
      if (state !== doc.state) {
        // 팀에 올림 · 팀에서 내림 — 내릴 때의 기록은 **내리기 전** 문서로 적는다(팀 문서였으므로 제목을 남긴다).
        // 바깥 도구가 올렸으면(`audit`) 그 행위자·토큰으로 적는다 — 「사람이 눌렀다」 로 남기지 않는다.
        await this.audit.record(docEvent(state === 'team' ? after : doc, {
          ...(audit ? { actorKind: audit.actorKind, actorId: audit.actorId } : actor),
          action: state === 'team' ? 'doc.published' : 'doc.unpublished',
          detail: { ...(audit?.detail ?? {}), title, version: version + 1, ...(snapshotId ? { snapshotId } : {}) },
        }), tx)
      } else if (audit) {
        await this.audit.record(docEvent(after, audit), tx)
      } else if (state === 'team') {
        // 팀 문서를 화면에서 고쳤다 — 팀 지식이 바뀌는 순간이다. 개인 문서는 적지 않는다(나만 보는 글).
        await this.audit.record(docEvent(after, {
          ...actor, action: 'doc.updated',
          detail: { title, version: version + 1, ...(snapshotId ? { snapshotId, previousSnapshotId: doc.currentSnapshotId } : {}) },
        }), tx)
      }
      return { snapshotId }
    })

    if (done.snapshotId) {
      this.indexer.schedule(done.snapshotId, userId ?? doc.authorId)
      // 새 게시본이 섰다 — 앞 게시본의 «낡았을 수 있음» 은 지난 말이다
      await this.after('변경 확인 닫기', id, () => this.stale.settle(id))
    }
    return {
      id, title, state, version: version + 1,
      currentSnapshotId: state === 'personal' ? null : done.snapshotId ?? doc.currentSnapshotId,
    }
  }

  /**
   * `POST /api/docs/:id/file` — **파일을 바꿔 올린다.** 파일로 올린 문서의 새 판이다(글로 쓴 문서에 파일을 거는 것도 된다).
   *
   * 본문은 새 파일에서 꺼낸 글로 바뀐다. 팀 문서면 그 자리에서 게시본이 새로 선다. 앞 파일의 행은 지운다 —
   * 문서 한 장에 «원본» 이 둘이면 어느 것이 문서인지 알 수 없다. 파일 자체는 아무도 안 쓸 때만 지워진다.
   */
  async replaceFile(id: string, userId: string, input: DocFileInput, version: number) {
    const doc = await this.visible(id, userId)
    if (doc.version !== version) {
      throw new UnprocessableEntityException({ code: 'conflict', message: '다른 사람이 먼저 수정했습니다.' })
    }
    const file = await this.takeFile(input)
    const old = doc.fileId
      ? await this.prisma.attachment.findUnique({ where: { id: doc.fileId }, select: { id: true, sha256: true } })
      : null

    const done = await this.prisma.$transaction(async (tx) => {
      const attachmentId = await this.saveFile(tx, id, userId, file)
      const snapshotId = doc.state === 'team' ? await this.publish(tx, id, file.text, userId) : null
      const r = await tx.doc.updateMany({
        where: { id, version },
        data: { body: file.text, fileId: attachmentId, version: version + 1, ...(snapshotId ? { currentSnapshotId: snapshotId } : {}) },
      })
      if (r.count === 0) throw new UnprocessableEntityException({ code: 'conflict', message: '다른 사람이 먼저 수정했습니다.' })
      if (old) await tx.attachment.deleteMany({ where: { id: old.id } })
      if (doc.state === 'team') {
        await this.audit.record(docEvent({ id, title: doc.title, currentSnapshotId: snapshotId }, {
          actorKind: 'human', actorId: userId, action: 'doc.updated',
          detail: { title: doc.title, version: version + 1, file: file.filename, snapshotId, previousSnapshotId: doc.currentSnapshotId },
        }), tx)
      }
      return { attachmentId, snapshotId }
    })

    if (old?.sha256) await this.after('앞 파일 정리', id, () => this.store.releaseIfUnused(old.sha256!))
    if (done.snapshotId) {
      this.indexer.schedule(done.snapshotId, userId)
      await this.after('변경 확인 닫기', id, () => this.stale.settle(id))
    }
    this.digests.schedule(done.attachmentId, userId)
    return { id, version: version + 1, file: { filename: file.filename, readable: file.readable, partial: file.partial } }
  }

  /**
   * `DELETE /api/docs/:id` — 삭제. 작성자가 지운다. **팀 문서는 팀장·관리자도 지운다** — 작성자가 자리에 없어도
   * 틀린 문서가 팀의 AI 에 계속 실리게 두지 않는다.
   *
   * **첨부도 같이 지운다.** 첨부 행은 문서에 외래 키로 묶여 있지 않아(`Attachment.docId`) 문서만
   * 지우면 행이 남는다 — 아무 화면에서도 안 보이는데 파일은 그대로 자리를 차지한다.
   * 행은 문서와 한 트랜잭션에서 지우고, 파일은 그 뒤에 **아무도 참조하지 않을 때만** 지운다
   * (`releaseIfUnused` — 같은 내용의 다른 첨부·근거로 쓰인 그림은 남는다).
   */
  async remove(id: string, userId: string) {
    const doc = await this.visible(id, userId)
    if (doc.authorId !== userId) {
      const role = (await this.getUserRole(userId))?.role
      if (doc.state !== 'team' || (role !== 'lead' && role !== 'admin')) {
        throw new ForbiddenException({ code: 'forbidden', message: '작성자만 삭제할 수 있습니다.' })
      }
    }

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
      if (sha) await this.after('첨부 파일 정리', id, () => this.store.releaseIfUnused(sha))
    }
    return { id }
  }

  /**
   * `GET /api/docs/:id/history` — 이 문서가 **팀에 나간 판들.** 저장할 때마다 한 줄이다.
   *
   * 승인이 있던 때의 기록(승인 · 반려)도 그대로 보인다 — 옛 문서가 왜 그 모습인지는 지워지지 않는다.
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
        where: { targetKind: 'doc', targetId: id, action: 'doc.rejected' },
        orderBy: { createdAt: 'desc' },
        select: { id: true, actorId: true, createdAt: true, detail: true },
      }),
    ])

    const rows = [
      ...snaps.map((snap) => ({
        at: snap.approvedAt.toISOString(),
        kind: 'published' as const,
        actorId: snap.approvedBy,
        snapshotId: snap.id,
        reason: null as string | null,
      })),
      ...events.map((e) => ({
        at: e.createdAt.toISOString(),
        kind: 'rejected' as const,
        actorId: e.actorId,
        snapshotId: null,
        reason: (e.detail as { reason?: string } | null)?.reason ?? null,
      })),
    ]
    rows.sort((x, y) => (x.at < y.at ? 1 : -1))
    return rows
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

  /** 사용자 역할 조회 — 팀 문서를 지울 수 있는지 볼 때 쓴다 */
  async getUserRole(userId: string) {
    return this.prisma.user.findUnique({ where: { id: userId }, select: { id: true, role: true } })
  }

  // ===== P8: 팀 문서 추가 =====

  /**
   * `POST /api/docs/:id/attachments` — 문서에 **딸린 파일**을 붙인다.
   *
   * 문서 자체가 되는 파일은 올릴 때 정한다(`create` · `replaceFile`). 여기는 그 문서에 곁들이는 자료다 —
   * 본문이 되지 않고, 붙일 때 한 번 읽어 **요약**을 적어 둔다(`schedule`). AI 는 그 요약을 읽고,
   * 원문은 「요약만으로는 모르겠다」고 말한 턴에서만 펼친다.
   */
  async addAttachment(id: string, userId: string, file: DocFileInput) {
    // 남의 개인 문서에는 못 붙인다 — 붙이는 순간 요약이 AI 맥락에 실린다.
    await this.visible(id, userId)

    const data = Buffer.from(file.contentBase64 ?? '', 'base64')
    if (data.length === 0) {
      throw new UnprocessableEntityException({ code: 'validation_failed', message: '빈 파일은 올릴 수 없습니다.' })
    }
    if (data.length > FILE_MAX_BYTES) {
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

  /**
   * `GET /api/docs/:id/attachments` — 딸린 파일. 요약을 함께 준다(화면이 「AI 가 무엇으로 알고 있나」를 보여 준다).
   * **문서 자체인 파일은 뺀다** — 그건 상세의 `file` 로 간다. 두 자리에 같은 파일이 서지 않게.
   */
  async listAttachments(id: string, userId?: string) {
    const doc = await this.visible(id, userId)
    return this.prisma.attachment.findMany({
      where: { docId: id, ...(doc.fileId ? { id: { not: doc.fileId } } : {}) },
      orderBy: { createdAt: 'asc' },
      select: {
        id: true, filename: true, mimeType: true, bytes: true, createdAt: true,
        summary: true, summaryState: true, summaryBy: true,
      },
    })
  }
}

/** 파일 이름에서 제목 — 확장자를 뗀다. `.env` 처럼 이름이 곧 확장자인 것은 그대로 둔다. */
function titleFromFilename(filename: string): string {
  const base = filename.replace(/^.*[\\/]/, '')
  return base.replace(/(?<=.)\.[^.]+$/, '').trim() || base
}
