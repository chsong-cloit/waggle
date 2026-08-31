import { Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common'
import { ulid } from 'ulid'
import { PrismaService } from '../../prisma.service.js'
import { FileStoreService } from '../storage/file-store.service.js'
import { isRenderableImage, type VisionImage } from '../llm/vision.js'
import { imageSection, type Section } from '../llm/grounding.js'

/**
 * 첨부 서비스 — `issue` 화면(R-26).
 * 업로드(클립보드 포함) · 미리보기 · 삭제.
 *
 * **내용은 DB 가 아니라 파일 보관소에 둔다**(`FileStoreService`). DB 에는 해시만 남는다.
 * 옛 행은 아직 `data` 에 내용을 들고 있으므로 읽기 경로가 둘 다 산다 — 옮기는 동안
 * 내려받기가 멈추지 않게 하려는 것이고, 옮기기는 `scripts/migrate-attachments.mjs` 가 한다.
 */
@Injectable()
export class AttachmentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly files: FileStoreService,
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
        sha256: await this.files.put(data),
        uploaderId,
      },
    })

    return {
      id: attachment.id,
      issueId: attachment.issueId,
      filename: attachment.filename,
      mimeType: attachment.mimeType,
      bytes: attachment.bytes,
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
      createdAt: a.createdAt.toISOString(),
    }))
  }

  /**
   * `DELETE /api/attachments/:id`
   *
   * 행을 지운 다음, **아무도 그 내용을 참조하지 않을 때만** 파일을 지운다.
   * 해시가 같으면 다른 첨부와 같은 파일이라, 세지 않고 지우면 남의 첨부가 사라진다.
   */
  async remove(attachmentId: string) {
    const attachment = await this.prisma.attachment.findUnique({ where: { id: attachmentId } })
    if (!attachment) throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })
    await this.prisma.attachment.delete({ where: { id: attachmentId } })

    if (attachment.sha256) {
      const stillUsed = await this.prisma.attachment.count({ where: { sha256: attachment.sha256 } })
      if (stillUsed === 0) await this.files.remove(attachment.sha256)
    }
  }

  /** `GET /api/attachments/:id` — 내려받기 */
  async download(attachmentId: string): Promise<{ filename: string; mimeType: string; data: Buffer }> {
    const attachment = await this.prisma.attachment.findUnique({ where: { id: attachmentId } })
    if (!attachment) throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })

    const data = await this.contentOf(attachment)
    if (!data) {
      // 내용 보관 이전에 만들어진 행 — 이름만 있고 파일이 없다. 조용히 빈 파일을 주지 않는다.
      throw new NotFoundException({ code: 'target_gone', message: '이 첨부는 내용이 보관되어 있지 않습니다.' })
    }
    return { filename: attachment.filename, mimeType: attachment.mimeType, data }
  }

  /**
   * 내용을 읽는다 — 새 방식(파일) 먼저, 없으면 옛 방식(DB).
   *
   * **두 경로를 함께 두는 것이 이 변경의 핵심**이다. 한쪽으로 갈아타면서 옮기기를
   * 강제하면, 옮기는 동안 내려받기가 멈춘다. 여기서는 멈추는 구간이 없다.
   */
  private async contentOf(attachment: { sha256: string | null; data: Uint8Array | null }): Promise<Buffer | null> {
    if (attachment.sha256) {
      try {
        return await this.files.read(attachment.sha256)
      } catch {
        // 파일이 사라졌는데 DB 에 옛 내용이 남아 있으면 그걸로 답한다.
        // 둘 다 없으면 아래에서 null 이 되어 「보관되어 있지 않습니다」로 나간다.
      }
    }
    return attachment.data ? Buffer.from(attachment.data) : null
  }

  /**
   * 다른 모듈이 첨부 내용을 읽을 때 쓰는 입구 — 지금은 모델에 이미지를 실을 때 쓴다.
   * 저장 방식(파일이냐 DB 냐)을 밖으로 새게 하지 않으려고 여기 하나만 연다.
   */
  async contentById(attachmentId: string): Promise<{ mimeType: string; data: Buffer } | null> {
    const attachment = await this.prisma.attachment.findUnique({ where: { id: attachmentId } })
    if (!attachment) return null
    const data = await this.contentOf(attachment)
    return data ? { mimeType: attachment.mimeType, data } : null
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
      select: { id: true, filename: true, mimeType: true },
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
    return images.map((i) => imageSection(i.sourceId, i.label, i.mimeType))
  }
}

/** 확장자로 짐작한다 — 브라우저가 파일을 열 수 있게 하는 최소한의 성의. */
function guessMime(filename: string): string {
  const ext = filename.toLowerCase().split('.').pop() ?? ''
  const map: Record<string, string> = {
    png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif',
    webp: 'image/webp', svg: 'image/svg+xml', pdf: 'application/pdf',
    txt: 'text/plain; charset=utf-8', log: 'text/plain; charset=utf-8',
    json: 'application/json', csv: 'text/csv; charset=utf-8',
  }
  return map[ext] ?? 'application/octet-stream'
}
