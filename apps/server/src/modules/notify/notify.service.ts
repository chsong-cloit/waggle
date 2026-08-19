import { ForbiddenException, Injectable, NotFoundException, OnModuleInit } from '@nestjs/common'
import { ulid } from 'ulid'
import {
  DEFAULT_NOTIFICATION_RULES,
  isActionRequired,
  isInertNotificationEvent,
  type DomainEventName,
  type NotificationEvent,
  type NotificationKind,
  type NotificationRule,
} from '@waggle/contracts'
import { PrismaService } from '../../prisma.service.js'
import { EventBus, type DomainEventEnvelope } from '../../events/event-bus.js'
import { SseService } from './sse.service.js'

/**
 * 워크 그래프 도메인 이벤트 → 알림 스킴 이벤트·노티 종류 매핑 (FR-36).
 *
 * work-graph 가 커밋 이후 발행하는 이벤트를 알림 스킴이 아는 어휘(`NotificationEvent`)로
 * 옮기고, 만들 노티의 종류(`NotificationKind`)를 정한다. 전부 정보성이다 — 이슈가 바뀌었다는
 * 사실은 수신함에서 "처리"할 대상이 아니다.
 */
const SCHEME_EVENT_MAP: Partial<
  Record<DomainEventName, { event: NotificationEvent; kind: NotificationKind }>
> = {
  'work_item.created': { event: 'item_created', kind: 'item_changed' },
  'work_item.updated': { event: 'item_updated', kind: 'item_changed' },
  'work_item.status_changed': { event: 'item_status_changed', kind: 'item_changed' },
  'work_item.assigned': { event: 'item_assigned', kind: 'item_assigned' },
  'sprint.started': { event: 'sprint_started', kind: 'sprint_changed' },
  'sprint.closed': { event: 'sprint_closed', kind: 'sprint_changed' },
  'release.created': { event: 'release_created', kind: 'release_created' },
}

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

    // 워크 그래프 이벤트 → 알림 스킴 발송 (FR-36). 하드코딩 수신자가 아니라 프로젝트 알림
    // 스킴 규칙으로 수신자를 푼다 — 관리 화면에서 바꾼 이벤트→수신자 매핑이 실제로 동작한다.
    for (const name of Object.keys(SCHEME_EVENT_MAP) as DomainEventName[]) {
      this.bus.on(name, (event) => this.dispatchSchemeNotification(event))
    }

    // 자동화 send_notification 액션 (FR-34) — 자동화는 노티를 직접 못 만들므로(AD-1) 이벤트로
    // 넘긴다. 대상은 아이템 담당자다(담당자가 없으면 보낼 곳이 없어 조용히 넘어간다).
    this.bus.on('automation.notify', async (event) => {
      const p = event.payload
      const userId = typeof p.assigneeId === 'string' ? p.assigneeId : null
      if (!userId || !event.projectId) return
      const title = typeof p.title === 'string' ? p.title : ''
      const message = typeof p.message === 'string' && p.message ? p.message : '자동화 규칙이 실행되었습니다'
      const workItemId = typeof p.workItemId === 'string' ? p.workItemId : null
      await this.create({
        userId,
        projectId: event.projectId,
        kind: 'item_changed',
        title: `자동화 — ${title}`,
        body: message,
        deepLink: workItemId ? `/work-items/${workItemId}` : '/board',
      })
    })

    // DoD 검증 완료 (FR-9) — 결과를 요청자에게 알린다.
    this.bus.on('dod.completed', async (event) => {
      const p = event.payload
      const userId = typeof p.actorId === 'string' ? p.actorId : null
      if (!userId || !event.projectId) return
      const title = typeof p.title === 'string' ? p.title : ''
      const summary = typeof p.summary === 'string' ? p.summary : ''
      const workItemId = typeof p.workItemId === 'string' ? p.workItemId : null
      await this.create({
        userId,
        projectId: event.projectId,
        kind: 'dod_completed',
        title: `DoD 검증 — ${title}`,
        body: summary,
        deepLink: workItemId ? `/work-items/${workItemId}` : '/board',
      })
    })
  }

  /* ── 알림 스킴 발송 (FR-36) ────────────────────────────── */

  /**
   * 워크 그래프 이벤트를 프로젝트 알림 스킴으로 풀어 노티를 만든다.
   *
   * 규칙마다 수신자를 해석하고, 행위자 본인은 제외하고, 중복을 합친 뒤 각 수신자에게 정보성
   * 노티를 만든다. 발생원 없는 이벤트(코멘트·멘션)는 어차피 여기 오지 않지만 방어적으로 막는다.
   */
  private async dispatchSchemeNotification(event: DomainEventEnvelope): Promise<void> {
    const meta = SCHEME_EVENT_MAP[event.name]
    if (!meta || !event.projectId) return
    if (isInertNotificationEvent(meta.event)) return

    const rules = await this.notificationRules(event.projectId)
    const matching = rules.filter((r) => r.event === meta.event && !isInertNotificationEvent(r.event))
    if (matching.length === 0) return

    const actorId = typeof event.payload.actorId === 'string' ? event.payload.actorId : null
    const recipients = new Set<string>()
    for (const rule of matching) {
      for (const uid of await this.resolveSchemeRecipients(rule, event)) {
        // 행위자 본인은 어떤 규칙으로도 수신자가 되지 않는다 — 자기가 한 일을 다시 받을 이유가 없다.
        if (uid && uid !== actorId) recipients.add(uid)
      }
    }
    if (recipients.size === 0) return

    const { title, body, deepLink } = this.describeSchemeEvent(event)
    for (const userId of recipients) {
      await this.create({ userId, projectId: event.projectId, kind: meta.kind, title, body, deepLink })
    }
  }

  /** 프로젝트 알림 규칙 — 저장된 스킴 행이 없으면 컨트랙트 기본 규칙(`DEFAULT_NOTIFICATION_RULES`). */
  private async notificationRules(projectId: string): Promise<NotificationRule[]> {
    const row = await this.prisma.notificationScheme.findUnique({ where: { projectId } })
    return (row?.rules as NotificationRule[] | null) ?? DEFAULT_NOTIFICATION_RULES
  }

  /** 규칙 하나의 수신자를 푼다 — assignee/reporter/watchers/role/custom. */
  private async resolveSchemeRecipients(
    rule: NotificationRule,
    event: DomainEventEnvelope,
  ): Promise<string[]> {
    const p = event.payload
    const projectId = event.projectId
    if (!projectId) return []
    switch (rule.recipientType) {
      case 'assignee':
        return typeof p.assigneeId === 'string' ? [p.assigneeId] : []
      case 'reporter':
        return typeof p.reporterId === 'string' ? [p.reporterId] : []
      case 'watchers': {
        if (typeof p.workItemId !== 'string') return []
        const rows = await this.prisma.watch.findMany({ where: { workItemId: p.workItemId } })
        return rows.map((w) => w.userId)
      }
      // 역할 수신자는 아래로 포함한다 — role:admin 은 owner+admin, role:member 는 그 아래까지.
      // 문자 그대로 한 역할만 짚으면 소유자뿐인 프로젝트에서 role:admin 이 아무에게도 안 닿는다.
      case 'role:admin':
        return this.membersWithRole(projectId, ['owner', 'admin'])
      case 'role:member':
        return this.membersWithRole(projectId, ['owner', 'admin', 'member'])
      case 'custom':
        return rule.recipientId ? [rule.recipientId] : []
      default:
        return []
    }
  }

  private async membersWithRole(projectId: string, roles: string[]): Promise<string[]> {
    const rows = await this.prisma.projectMember.findMany({
      where: { projectId, role: { in: roles } },
    })
    return rows.map((m) => m.userId)
  }

  /** 이벤트별 노티 제목·본문·딥링크. 딥링크는 처리 화면이 아니라 열람 지점이다. */
  private describeSchemeEvent(event: DomainEventEnvelope): {
    title: string
    body: string
    deepLink: string
  } {
    const p = event.payload
    const title = typeof p.title === 'string' ? p.title : ''
    const name = typeof p.name === 'string' ? p.name : ''
    const workItemLink = typeof p.workItemId === 'string' ? `/work-items/${p.workItemId}` : '/board'
    switch (event.name) {
      case 'work_item.assigned':
        return { title: `담당자 배정 — ${title}`, body: '', deepLink: workItemLink }
      case 'work_item.status_changed':
        return {
          title: `상태 변경 — ${title}`,
          body: typeof p.status === 'string' ? `→ ${p.status}` : '',
          deepLink: workItemLink,
        }
      case 'work_item.created':
        return { title: `새 이슈 — ${title}`, body: '', deepLink: workItemLink }
      case 'work_item.updated':
        return { title: `이슈 변경 — ${title}`, body: '', deepLink: workItemLink }
      case 'sprint.started':
        return { title: `스프린트 시작 — ${name}`, body: '', deepLink: '/board' }
      case 'sprint.closed':
        return { title: `스프린트 종료 — ${name}`, body: '', deepLink: '/board' }
      case 'release.created':
        return { title: `릴리스 생성 — ${name}`, body: '', deepLink: '/releases' }
      default:
        return { title: '알림', body: '', deepLink: '/board' }
    }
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
