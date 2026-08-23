import { Injectable, NotFoundException } from '@nestjs/common'
import { ulid } from 'ulid'
import { PrismaService } from '../../prisma.service.js'

/**
 * 첨부 서비스 — `issue` 화면(R-26).
 * 업로드(클립보드 포함) · 미리보기 · 삭제.
 */
@Injectable()
export class AttachmentService {
  constructor(private readonly prisma: PrismaService) {}

  /** `POST /api/issues/:id/attachments` — 업로드 */
  async upload(issueId: string, uploaderId: string, file: { filename: string; mimeType: string; bytes: number; storageKey: string }) {
    const issue = await this.prisma.issue.findUnique({ where: { id: issueId } })
    if (!issue || issue.archived) {
      throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })
    }

    const attachment = await this.prisma.attachment.create({
      data: {
        id: ulid(),
        issueId,
        filename: file.filename,
        mimeType: file.mimeType,
        bytes: file.bytes,
        storageKey: file.storageKey,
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
  async download(attachmentId: string) {
    const attachment = await this.prisma.attachment.findUnique({ where: { id: attachmentId } })
    if (!attachment) throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })
    return {
      id: attachment.id,
      filename: attachment.filename,
      mimeType: attachment.mimeType,
      storageKey: attachment.storageKey,
    }
  }
}
