import { ForbiddenException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common'
import { ulid } from 'ulid'
import { PrismaService } from '../../prisma.service.js'
import { AttachmentStoreService } from '../storage/attachment-store.service.js'
import { AttachmentDigestService } from '../attachment/attachment-digest.service.js'
import { isRenderableImage, type VisionImage } from '../llm/vision.js'
import { imageSection, parseImageGroundRef, type Section } from '../llm/grounding.js'
// 형식 짐작은 첨부 모듈 한 곳에 있다 — 이슈·문서가 다른 표를 들면 같은 파일이 자리마다 다르게 읽힌다.
import { guessMime } from '../attachment/mime.js'

/**
 * 첨부 서비스 — `issue` 화면(R-26).
 * 업로드(클립보드 포함) · 미리보기 · 삭제.
 *
 * **내용은 DB 가 아니라 파일 보관소에 둔다**(`AttachmentStoreService`). DB 에는 해시만 남는다.
 * 옛 행은 아직 `data` 에 내용을 들고 있으므로 읽기 경로가 둘 다 산다 — 옮기는 동안
 * 내려받기가 멈추지 않게 하려는 것이고, 옮기기는 `scripts/migrate-attachments.mjs` 가 한다.
 *
 * **요약은 여기서 만들지 않는다**(`AttachmentDigestService`). 붙는 자리는 셋이고
 * 읽는 규칙은 하나여야 한다 — 이슈에서만 그림을 읽는 상태가 오래갔다.
 */
@Injectable()
export class AttachmentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly store: AttachmentStoreService,
    private readonly digests: AttachmentDigestService,
  ) {}

  /** 한 건 상한. 스크린샷·로그 조각을 담는 크기이지 저장소가 아니다. */
  static readonly MAX_BYTES = 10 * 1024 * 1024

  /**
   * `POST /api/issues/:id/attachments` — 업로드.
   *
   * 내용을 **받아서 보관한다**. 예전 시그니처는 `storageKey` 만 받았는데, 그 키가
   * 가리킬 저장소가 어디에도 없었다 — 붙여넣은 그림이 이름만 남고 사라졌다.
   */
  async upload(issueId: string, uploaderId: string, file: { filename: string; mimeType?: string; contentBase64: string }) {
    const issue = await this.prisma.issue.findUnique({ where: { id: issueId } })
    if (!issue || issue.archived) {
      throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })
    }

    const data = Buffer.from(file.contentBase64 ?? '', 'base64')
    if (data.length === 0) {
      throw new UnprocessableEntityException({ code: 'validation_failed', message: '빈 파일은 올릴 수 없습니다.' })
    }
    if (data.length > AttachmentService.MAX_BYTES) {
      throw new UnprocessableEntityException({
        code: 'validation_failed',
        message: `첨부는 한 건에 ${AttachmentService.MAX_BYTES / 1024 / 1024}MB 까지입니다.`,
      })
    }

    const attachment = await this.prisma.attachment.create({
      data: {
        id: ulid(),
        issueId,
        filename: file.filename,
        mimeType: file.mimeType || guessMime(file.filename),
        bytes: data.length,
        // 내용은 파일로 나가고 DB 에는 해시만 남는다. `data` 는 옛 행 전용이라 여기서 안 쓴다.
        sha256: await this.store.put(data),
        uploaderId,
        // 「읽는 중」으로 시작한다 — 화면이 빈 칸 대신 상태를 보여 줄 수 있게.
        summaryState: 'pending',
      },
    })

    /**
     * **붙는 순간 한 번 읽는다** — 기다리지는 않는다.
     *
     * 예전에는 첨부 그림을 AI 가 볼 때마다 원본을 다시 실었다. 스크린샷 넉 장이 붙은
     * 이슈는 후보를 만들 때마다 그림 넉 장을 다시 태웠고, 그림이 아닌 첨부(로그·csv)는
     * 아예 못 봤다. 올릴 때 한 번 읽어 두면 맥락에는 요약 한 줄만 실린다.
     */
    this.digests.schedule(attachment.id, uploaderId)

    return {
      id: attachment.id,
      issueId: attachment.issueId,
      filename: attachment.filename,
      mimeType: attachment.mimeType,
      bytes: attachment.bytes,
      summary: attachment.summary,
      summaryState: attachment.summaryState,
      createdAt: attachment.createdAt.toISOString(),
    }
  }

  /** `GET /api/issues/:id/attachments` */
  async list(issueId: string) {
    const attachments = await this.prisma.attachment.findMany({
      where: { issueId },
      orderBy: { createdAt: 'asc' },
    })
    return attachments.map((a) => ({
      id: a.id,
      issueId: a.issueId,
      filename: a.filename,
      mimeType: a.mimeType,
      bytes: a.bytes,
      // 화면이 「AI 가 이 파일을 무엇으로 알고 있나」를 그대로 보여 준다 —
      // 요약이 틀렸으면 사람이 그 자리에서 다시 읽힐 수 있어야 한다.
      summary: a.summary,
      summaryState: a.summaryState,
      summaryBy: a.summaryBy,
      createdAt: a.createdAt.toISOString(),
    }))
  }

  /**
   * `DELETE /api/attachments/:id`
   *
   * 행을 지운 다음, **아무도 그 내용을 참조하지 않을 때만** 파일을 지운다.
   * 해시가 같으면 다른 첨부와 같은 파일이라, 세지 않고 지우면 남의 첨부가 사라진다.
   *
   * **누가 지우나.** 볼 수 없는 첨부는 없는 것이다(404). 볼 수 있어도 지우는 것은
   * 올린 사람이나 팀장·관리자다 — 예전에는 id 만 알면 누구나 남의 세션 데이터·남의
   * 개인 문서 첨부까지 지웠다.
   */
  async remove(attachmentId: string, userId: string) {
    const attachment = await this.prisma.attachment.findUnique({ where: { id: attachmentId } })
    if (!attachment) throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })
    await this.assertVisible(attachment, userId)
    // 세션 데이터는 세션 주인 것이다(A-10) — 볼 수 있다는 것이 곧 주인이라는 뜻이다.
    if (!attachment.sessionId && attachment.uploaderId !== userId) {
      const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { role: true } })
      if (user?.role !== 'lead' && user?.role !== 'admin') {
        throw new ForbiddenException({ code: 'forbidden', message: '올린 사람이나 팀장, 관리자만 지울 수 있습니다.' })
      }
    }
    await this.prisma.attachment.delete({ where: { id: attachmentId } })

    // 아무도 참조하지 않고 근거로도 쓰이지 않았을 때만 파일이 지워진다 — 판정은 한 곳에 있다.
    await this.store.releaseIfUnused(attachment.sha256)
  }

  /** `GET /api/attachments/:id` — 내려받기 */
  async download(attachmentId: string, userId: string): Promise<{ filename: string; mimeType: string; data: Buffer }> {
    const attachment = await this.prisma.attachment.findUnique({ where: { id: attachmentId } })
    if (!attachment) throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })
    await this.assertVisible(attachment, userId)

    const data = await this.contentOf(attachment)
    if (!data) {
      // 내용 보관 이전에 만들어진 행 — 이름만 있고 파일이 없다. 조용히 빈 파일을 주지 않는다.
      throw new NotFoundException({ code: 'target_gone', message: '이 첨부는 내용이 보관되어 있지 않습니다.' })
    }
    return { filename: attachment.filename, mimeType: attachment.mimeType, data }
  }

  /**
   * 이 사람이 **이 첨부를 볼 수 있나** — 붙은 자리의 규칙을 그대로 따른다.
   *
   * - 문서 세션 데이터 → 세션 주인만(A-10 — 세션은 개인 소유, 타인 조회 경로 없음)
   * - 문서 첨부 → 그 문서를 볼 수 있는 사람만(개인 문서는 작성자만)
   * - 이슈 첨부 → 로그인한 사람 누구나(이슈는 팀의 것이다)
   *
   * 못 보는 것은 **없는 것처럼** 답한다(404) — 403 은 «있긴 있다»를 알려 주는 셈이다.
   * 예전에는 이 검사가 없어서, 첨부 id 하나로 남의 세션에 올린 파일을 그대로 내려받았다.
   */
  private async assertVisible(
    attachment: { issueId: string | null; docId: string | null; sessionId: string | null; uploaderId: string },
    userId: string,
  ): Promise<void> {
    const gone = () => new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })
    if (!userId) throw gone()
    if (attachment.sessionId) {
      const session = await this.prisma.workSession.findUnique({ where: { id: attachment.sessionId }, select: { ownerId: true } })
      if (!session || session.ownerId !== userId) throw gone()
      return
    }
    if (attachment.docId) {
      const doc = await this.prisma.doc.findUnique({ where: { id: attachment.docId }, select: { state: true, authorId: true } })
      if (!doc) throw gone()
      if (doc.state === 'personal' && doc.authorId !== userId) throw gone()
      return
    }
    if (attachment.issueId) return
    // 어디에도 붙지 않은 행 — 올린 사람 말고는 볼 이유가 없다.
    if (attachment.uploaderId !== userId) throw gone()
  }

  /**
   * 내용을 읽는다 — 새 방식(파일) 먼저, 없으면 옛 방식(DB).
   *
   * 규칙은 `AttachmentStoreService` 한 곳에 있다. 이슈·문서·세션이 각자 알고 있으면
   * **세 곳이 서로 다른 시점에 갈아탄다** — 실제로 그랬다.
   */
  private contentOf(attachment: { sha256: string | null; data: Uint8Array | null }): Promise<Buffer | null> {
    return this.store.read(attachment)
  }

  /** 다른 모듈이 첨부 내용을 읽을 때 쓰는 입구 — 지금은 모델에 이미지를 실을 때 쓴다. */
  async contentById(attachmentId: string): Promise<{ mimeType: string; data: Buffer } | null> {
    const found = await this.store.readById(attachmentId)
    return found ? { mimeType: found.mimeType, data: found.data } : null
  }

  /**
   * `GET /api/grounds/:id/image` — **근거로 쓰인 그림**을 파일로.
   *
   * 첨부 내려받기(`GET /api/attachments/:id`)와 따로 두는 이유는 하나다: 저쪽은 첨부 행이
   * 있어야 하고, 여기는 **행이 없어도 나와야 한다.** 첨부를 지운 뒤에도 되짚기가
   * 「그때 본 그림」을 보여 줄 수 있어야 A-12 가 유지된다.
   *
   * 파일이 살아 있는 것은 `remove()` 가 근거로 쓰인 해시를 지우지 않기 때문이다.
   */
  async groundImage(refId: string): Promise<{ filename: string; mimeType: string; data: Buffer }> {
    const { attachmentId, sha256 } = parseImageGroundRef(refId)

    const attachment = await this.prisma.attachment.findUnique({ where: { id: attachmentId } })
    if (attachment) {
      const data = await this.contentOf(attachment)
      if (data) return { filename: attachment.filename, mimeType: attachment.mimeType, data }
    }

    // 첨부는 없고 보관된 파일만 남은 경우. 이름은 남기지 못하므로 해시 앞자리를 쓴다 —
    // 「무엇인지 모를 파일」보다는 「어느 내용인지 특정되는 파일」이 낫다.
    if (!sha256) {
      throw new NotFoundException({ code: 'target_gone', message: '이 근거의 그림은 보관되어 있지 않습니다.' })
    }
    let data: Buffer
    try {
      data = await this.store.readByHash(sha256)
    } catch {
      throw new NotFoundException({ code: 'target_gone', message: '이 근거의 그림은 보관되어 있지 않습니다.' })
    }
    return { filename: `${sha256.slice(0, 12)}.img`, mimeType: sniffMime(data), data }
  }

  /**
   * 이 이슈(에픽 포함)에 붙은 **그림**을 모델에 실을 수 있는 모양으로.
   *
   * **한 곳에만 둔다.** 에픽 AI 와 이슈 AI 가 각자 만들면 「에픽에서는 사진이 보이는데
   * 이슈에서는 안 보이는」 차이가 생기고, 그 차이는 화면에서 설명되지 않는다.
   *
   * 최신 것부터 싣는다 — 오래된 것부터 실으면 사람이 방금 붙인 스크린샷이 상한에
   * 밀려 빠진다. 지금 보라고 붙인 그림이 제일 먼저 빠지는 셈이다.
   */
  async imagesFor(issueId: string, limit: number): Promise<VisionImage[]> {
    const rows = await this.prisma.attachment.findMany({
      where: { issueId },
      orderBy: { createdAt: 'desc' },
      select: { id: true, filename: true, mimeType: true, sha256: true },
    })
    const out: VisionImage[] = []
    for (const row of rows) {
      if (out.length >= limit) break
      if (!isRenderableImage(row.mimeType)) continue
      const content = await this.contentById(row.id)
      if (!content) continue
      out.push({
        mimeType: content.mimeType,
        data: content.data,
        label: row.filename,
        sourceKind: 'attachment',
        sourceId: row.id,
        sourceSha: row.sha256,
      })
    }
    return out
  }

  /**
   * 같은 그림들을 **근거 절**로.
   *
   * 모델이 그림을 못 읽는 형상에서도 이 절은 남긴다 — 그러면 답이 「그림에 무엇이
   * 있는지 모르겠다」로 나오고, 그건 지어낸 답보다 낫다.
   */
  async imageSectionsFor(issueId: string, limit: number): Promise<Section[]> {
    const images = await this.imagesFor(issueId, limit)
    return images.map((i) => imageSection(i.sourceId, i.label, i.mimeType, i.sourceSha ?? null))
  }
}

/**
 * 내용 앞머리로 형식을 가린다.
 *
 * 첨부 행이 지워진 근거 그림에는 **이름이 없다** — 이름이 곧 확장자였으므로 `guessMime`
 * 을 쓸 수 없다. 그림 네 형식은 앞 몇 바이트가 고정이라 내용만으로 갈린다.
 * 못 가리면 png 로 우기지 않고 `octet-stream` 으로 둔다 — 브라우저가 잘못 그리는 것보다
 * 「못 열었다」가 낫다.
 */
function sniffMime(data: Buffer): string {
  if (data.length >= 8 && data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return 'image/png'
  }
  if (data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return 'image/jpeg'
  if (data.length >= 6 && data.subarray(0, 6).toString('ascii').startsWith('GIF8')) return 'image/gif'
  if (data.length >= 12 && data.subarray(0, 4).toString('ascii') === 'RIFF' && data.subarray(8, 12).toString('ascii') === 'WEBP') {
    return 'image/webp'
  }
  return 'application/octet-stream'
}
