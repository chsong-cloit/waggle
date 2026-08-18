import { ForbiddenException, Injectable, NotFoundException, OnModuleInit } from '@nestjs/common'
import { ulid } from 'ulid'
import { isActionRequired, type NotificationKind } from '@waggle/contracts'
import { PrismaService } from '../../prisma.service.js'
import { EventBus } from '../../events/event-bus.js'
import { SseService } from './sse.service.js'

/**
 * 노티 (FR-17, AD-11).
 *
 * **NOTIFICATION 생성은 notify 단독 소유**이며 유입은 열거된 도메인 이벤트 구독뿐이다 —
 * 다른 모듈이 노티를 직접 만드는 경로는 없다(AD-1: notify 로 향하는 쓰기 화살표 없음).
 *
 * 상태는 읽음/처리됨 2단계다. **처리 필요 항목의 "처리됨" 전이는 원천 도메인 사건으로만**
 * 일어나고 사용자 수동 전환을 허용하지 않는다 — 읽었다고 승인이 끝난 게 아니기 때문이다.
 */
@Injectable()
export class NotifyService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly bus: EventBus,
    private readonly sse: SseService,
  ) {}

  onModuleInit(): void {
    this.bus.on('approval_request.created', async (event) => {
      const p = event.payload as Record<string, string | null>
      // kind=question 은 스킬 input 스텝 질문 — run_question 노티로 발송한다(AD-23).
      const isQuestion = p.kind === 'question'
      // 검토자가 지정되면 그 사람에게, 아니면 프로젝트 관리 권한자에게 간다.
      const recipients = p.reviewerId ? [p.reviewerId] : await this.projectRecipients(event.projectId, p.requesterId)
      for (const userId of recipients) {
        if (!userId) continue
        await this.create({
          userId,
          projectId: event.projectId,
          kind: isQuestion ? 'run_question' : 'approval_request',
          title: isQuestion
            ? `스킬 질문 — ${p.subjectLabel ?? ''}`
            : `승인 요청 — ${p.subjectLabel ?? ''}`,
          body: isQuestion
            ? (p.prompt ?? '')
            : `요청 주체 ${p.requesterName ?? ''}`,
          deepLink: p.deepLink ?? '/docs',
        })
      }
    })

    this.bus.on('approval_request.resolved', async (event) => {
      const p = event.payload as Record<string, string | null>
      // 원천 사건이 도착했으므로 해당 승인 요청의 처리 필요 노티를 처리됨으로 내린다.
      await this.resolveByDeepLinkSubject(String(p.approvalRequestId))
      if (p.requesterId) {
        await this.create({
          userId: p.requesterId,
          projectId: event.projectId,
          kind: 'approval_resolved',
          title:
            p.state === 'approved'
              ? '팀 문서로 승격되었습니다. 지금부터 팀원의 AI에 배포됩니다.'
              : '반려되었습니다. 사유가 작성자에게 전달되었습니다.',
          body: p.reason ?? '',
          deepLink: '/docs',
        })
      }
    })
  }

  private async projectRecipients(projectId: string | null, exceptUserId?: string | null) {
    if (!projectId) return []
    const members = await this.prisma.projectMember.findMany({ where: { projectId } })
    return members.map((m) => m.userId).filter((id) => id !== exceptUserId)
  }

  async create(input: {
    userId: string
    projectId: string | null
    kind: NotificationKind
    title: string
    body?: string
    deepLink: string
  }) {
    const row = await this.prisma.notification.create({
      data: {
        id: ulid(),
        userId: input.userId,
        projectId: input.projectId,
        kind: input.kind,
        title: input.title,
        body: input.body ?? '',
        deepLink: input.deepLink,
        actionRequired: isActionRequired(input.kind),
      },
    })
    // 사용자 스코프 아웃박스에 실어 SSE 로 흘려보낸다(AD-11).
    await this.sse.publish(input.userId, 'notification.created', {
      notificationId: row.id,
      kind: row.kind,
      title: row.title,
      actionRequired: row.actionRequired,
      counts: await this.counts(input.userId),
    })
    return row
  }

  async list(userId: string) {
    const rows = await this.prisma.notification.findMany({
      where: { userId },
      // 처리 필요 항목이 상단 고정 — 읽어도 내려가지 않는다(UX-DR16).
      orderBy: [{ resolvedAt: { sort: 'asc', nulls: 'first' } }, { createdAt: 'desc' }],
      take: 100,
    })
    return {
      items: rows,
      counts: await this.counts(userId),
    }
  }

  async counts(userId: string) {
    const [unread, actionRequired] = await Promise.all([
      this.prisma.notification.count({ where: { userId, readAt: null } }),
      this.prisma.notification.count({ where: { userId, actionRequired: true, resolvedAt: null } }),
    ])
    return { unread, actionRequired }
  }

  async markRead(id: string, userId: string) {
    const row = await this.prisma.notification.findUnique({ where: { id } })
    if (!row) throw new NotFoundException('노티를 찾을 수 없습니다')
    if (row.userId !== userId) throw new ForbiddenException('본인의 노티만 처리할 수 있습니다')
    return this.prisma.notification.update({ where: { id }, data: { readAt: new Date() } })
  }

  /**
   * 정보성 노티만 사용자가 직접 처리됨으로 내릴 수 있다.
   * 처리 필요 항목은 원천 도메인 사건으로만 내려간다 — 여기서 막지 않으면
   * 승인하지 않고 수신함만 비우는 경로가 생긴다.
   */
  async markResolved(id: string, userId: string) {
    const row = await this.prisma.notification.findUnique({ where: { id } })
    if (!row) throw new NotFoundException('노티를 찾을 수 없습니다')
    if (row.userId !== userId) throw new ForbiddenException('본인의 노티만 처리할 수 있습니다')
    if (row.actionRequired) {
      throw new ForbiddenException('처리 필요 항목은 해당 화면에서 처리해야 내려갑니다')
    }
    return this.prisma.notification.update({
      where: { id },
      data: { resolvedAt: new Date(), readAt: row.readAt ?? new Date() },
    })
  }

  /** 승인 요청이 해소되면 그 요청을 가리키던 처리 필요 노티를 함께 내린다. */
  private async resolveByDeepLinkSubject(approvalRequestId: string): Promise<void> {
    const request = await this.prisma.approvalRequest.findUnique({ where: { id: approvalRequestId } })
    if (!request) return
    const affected = await this.prisma.notification.findMany({
      where: { actionRequired: true, resolvedAt: null, projectId: request.projectId },
    })
    const now = new Date()
    for (const noti of affected) {
      if (!noti.title.includes(request.subjectLabel)) continue
      await this.prisma.notification.update({
        where: { id: noti.id },
        data: { resolvedAt: now, readAt: noti.readAt ?? now },
      })
      await this.sse.publish(noti.userId, 'notification.updated', {
        notificationId: noti.id,
        resolved: true,
        counts: await this.counts(noti.userId),
      })
    }
  }
}
