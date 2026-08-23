import { Injectable, NotFoundException, ForbiddenException } from '@nestjs/common'
import { ulid } from 'ulid'
import { PrismaService } from '../../prisma.service.js'
import { SseService } from '../inbox/sse.service.js'

/**
 * 코멘트 서비스 — `issue` 화면(R-26).
 *
 * md 본문 · 멘션 알림 · 본인만 수정 · 세션 컨텍스트에 포함.
 */
@Injectable()
export class CommentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sse: SseService,
  ) {}

  /** `GET /api/issues/:id/comments` */
  async list(issueId: string) {
    const comments = await this.prisma.comment.findMany({
      where: { issueId },
      orderBy: { createdAt: 'asc' },
    })
    return comments.map((c) => ({
      id: c.id,
      issueId: c.issueId,
      authorId: c.authorId,
      body: c.body,
      mentions: c.mentions,
      editedAt: c.editedAt?.toISOString() ?? null,
      createdAt: c.createdAt.toISOString(),
    }))
  }

  /** `POST /api/issues/:id/comments` */
  async create(issueId: string, authorId: string, body: string, mentions: string[] = []) {
    const issue = await this.prisma.issue.findUnique({ where: { id: issueId } })
    if (!issue || issue.archived) {
      throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })
    }

    const comment = await this.prisma.comment.create({
      data: {
        id: ulid(),
        issueId,
        authorId,
        body,
        mentions,
      },
    })

    // 멘션 알림 — SSE
    for (const userId of mentions) {
      await this.sse.emit(userId, 'mention', {
        issueId,
        issueKey: issue.key,
        commentId: comment.id,
        authorId,
      })
    }

    // 활동 이력
    await this.prisma.activity.create({
      data: {
        id: ulid(),
        issueId,
        actorKind: 'human',
        actorId: authorId,
        field: 'comment',
        after: { commentId: comment.id } as any,
      },
    })

    return {
      id: comment.id,
      issueId: comment.issueId,
      authorId: comment.authorId,
      body: comment.body,
      mentions: comment.mentions,
      editedAt: null,
      createdAt: comment.createdAt.toISOString(),
    }
  }

  /** `PATCH /api/comments/:id` — 본인만 */
  async update(commentId: string, authorId: string, body: string) {
    const comment = await this.prisma.comment.findUnique({ where: { id: commentId } })
    if (!comment) throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })
    if (comment.authorId !== authorId) {
      throw new ForbiddenException({ code: 'forbidden', message: '본인만 수정할 수 있습니다.' })
    }

    const updated = await this.prisma.comment.update({
      where: { id: commentId },
      data: { body, editedAt: new Date() },
    })

    return {
      id: updated.id,
      issueId: updated.issueId,
      authorId: updated.authorId,
      body: updated.body,
      mentions: updated.mentions,
      editedAt: updated.editedAt!.toISOString(),
      createdAt: updated.createdAt.toISOString(),
    }
  }

  /** `DELETE /api/comments/:id` — 본인만 */
  async remove(commentId: string, authorId: string) {
    const comment = await this.prisma.comment.findUnique({ where: { id: commentId } })
    if (!comment) throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })
    if (comment.authorId !== authorId) {
      throw new ForbiddenException({ code: 'forbidden', message: '본인만 삭제할 수 있습니다.' })
    }

    await this.prisma.comment.delete({ where: { id: commentId } })
  }
}
