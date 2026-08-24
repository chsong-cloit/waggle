import { Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common'
import { ulid } from 'ulid'
import { PrismaService } from '../../prisma.service.js'

/**
 * 첨부 서비스 — `issue` 화면(R-26).
 * 업로드(클립보드 포함) · 미리보기 · 삭제.
 */
@Injectable()
export class AttachmentService {
  constructor(private readonly prisma: PrismaService) {}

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
        data,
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

  /** `DELETE /api/attachments/:id` */
  async remove(attachmentId: string) {
    const attachment = await this.prisma.attachment.findUnique({ where: { id: attachmentId } })
    if (!attachment) throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })
    await this.prisma.attachment.delete({ where: { id: attachmentId } })
  }

  /** `GET /api/attachments/:id` — 내려받기 (스토리지 키 반환) */
  async download(attachmentId: string): Promise<{ filename: string; mimeType: string; data: Buffer }> {
    const attachment = await this.prisma.attachment.findUnique({ where: { id: attachmentId } })
    if (!attachment) throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })
    if (!attachment.data) {
      // 내용 보관 이전에 만들어진 행 — 이름만 있고 파일이 없다. 조용히 빈 파일을 주지 않는다.
      throw new NotFoundException({ code: 'target_gone', message: '이 첨부는 내용이 보관되어 있지 않습니다.' })
    }
    return {
      filename: attachment.filename,
      mimeType: attachment.mimeType,
      data: Buffer.from(attachment.data),
    }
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
