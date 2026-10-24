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

  /**
   * 멘션 — **서버가 본문에서 다시 읽는다.**
   *
   * 화면은 팀원 목록으로 `@이름` 을 찾아 id 를 보낸다. 그런데 목록이 오기 전에 남기면 보낸 칸이 비어
   * 멘션이 **말없이 빠졌다** — 본문에는 `@팀장` 이 있는데 그 사람에게는 알림이 안 갔다. 보낸 id(활성 사람만)와
   * 본문의 `@이름`(긴 이름부터 — «김민»이 «김민수»를 먼저 집지 않게)을 합친다.
   */
  private async resolveMentions(body: string, given: string[] = []): Promise<string[]> {
    const users = await this.prisma.user.findMany({ where: { active: true }, select: { id: true, name: true } })
    const ids = new Set(given.filter((id) => users.some((u) => u.id === id)))
    let rest = body ?? ''
    for (const u of [...users].filter((x) => x.name).sort((a, b) => b.name.length - a.name.length)) {
      const tag = `@${u.name}`
      if (rest.includes(tag)) {
        ids.add(u.id)
        rest = rest.split(tag).join(' ')
      }
    }
    return [...ids]
  }

  /** `POST /api/issues/:id/comments` */
  async create(issueId: string, authorId: string, body: string, given: string[] = []) {
    const issue = await this.prisma.issue.findUnique({ where: { id: issueId } })
    if (!issue || issue.archived) {
      throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })
    }
    const mentions = await this.resolveMentions(body, given)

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
  async update(commentId: string, authorId: string, body: string, given: string[] = []) {
    const comment = await this.prisma.comment.findUnique({ where: { id: commentId } })
    if (!comment) throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })
    if (comment.authorId !== authorId) {
      throw new ForbiddenException({ code: 'forbidden', message: '본인만 수정할 수 있습니다.' })
    }

    const updated = await this.prisma.comment.update({
      where: { id: commentId },
      // 고친 본문의 멘션으로 다시 적는다 — 새로 부른 사람에게 알림을 다시 보내지는 않는다(고칠 때마다 울리지 않게).
      data: { body, editedAt: new Date(), mentions: await this.resolveMentions(body, given) },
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
