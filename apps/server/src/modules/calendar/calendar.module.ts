import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Injectable,
  Module,
  NotFoundException,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common'
import { ulid } from 'ulid'
import {
  CalendarQuery,
  CreateCalendarEvent,
  LinkCalendarWorkItem,
  type CalendarEvent as CalendarEventDto,
  type Principal,
} from '@waggle/contracts'
import { PrismaService } from '../../prisma.service.js'
import { ProjectService } from '../work-graph/project.service.js'
import { NotifyService } from '../notify/notify.service.js'
import { WorkGraphModule } from '../work-graph/work-graph.module.js'
import { AuthGuard, type AuthedRequest } from '../identity/auth.guard.js'
import { ZodPipe } from '../../zod.pipe.js'

/**
 * 캘린더 (FR-11·12).
 *
 * **가시성 투영은 서버에서만 일어난다**(AD-16). 조회자가 소유자가 아니면 등급이 허용한
 * 필드만 남기고 나머지는 **응답을 만들기 전에** 제거한다 — 내려보낸 뒤 클라이언트가
 * 가리는 방식은 이미 유출이다.
 */
@Injectable()
export class CalendarService {
  /** 시작 몇 분 전에 알릴 것인가. 스윕 주기보다 넉넉해야 놓치지 않는다. */
  private static readonly REMIND_BEFORE_MIN = 15

  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectService,
    private readonly notify: NotifyService,
  ) {}

  async create(input: CreateCalendarEvent, actor: Principal) {
    if (input.projectId) await this.projects.assertMember(input.projectId, actor.id)
    if (new Date(input.endsAt) <= new Date(input.startsAt)) {
      throw new ForbiddenException('종료 시각이 시작 시각보다 빨라야 할 수 없습니다')
    }
    return this.prisma.calendarEvent.create({
      data: {
        id: ulid(),
        projectId: input.projectId ?? null,
        ownerId: actor.id,
        ownerName: actor.name,
        title: input.title,
        visibility: input.visibility,
        startsAt: new Date(input.startsAt),
        endsAt: new Date(input.endsAt),
      },
    })
  }

  async list(query: CalendarQuery, viewer: Principal): Promise<CalendarEventDto[]> {
    if (query.projectId) await this.projects.assertMember(query.projectId, viewer.id)

    const rows = await this.prisma.calendarEvent.findMany({
      where: {
        startsAt: { gte: new Date(query.from) },
        endsAt: { lte: new Date(query.to) },
        ...(query.projectId
          ? { projectId: query.projectId }
          : // 프로젝트를 지정하지 않으면 본인 일정만.
            { ownerId: viewer.id }),
      },
      include: { links: true },
      orderBy: { startsAt: 'asc' },
    })

    const projected: CalendarEventDto[] = []
    for (const row of rows) {
      const mine = row.ownerId === viewer.id

      // private 은 타인에게 **완전 숨김**이다 — 존재 자체를 내려보내지 않는다.
      if (!mine && row.visibility === 'private') continue

      const hideDetails = !mine && row.visibility === 'busy_only'
      const workItems = hideDetails ? [] : await this.resolveLinks(row.links.map((l) => l.workItemId))

      projected.push({
        id: row.id,
        projectId: row.projectId,
        ownerId: row.ownerId,
        ownerName: row.ownerName,
        // 여기서 제목이 사라진다 — 클라이언트에는 애초에 도착하지 않는다.
        title: hideDetails ? '바쁨' : row.title,
        visibility: row.visibility as CalendarEventDto['visibility'],
        startsAt: row.startsAt.toISOString(),
        endsAt: row.endsAt.toISOString(),
        workItems,
        projected: hideDetails,
      })
    }
    return projected
  }

  private async resolveLinks(ids: string[]) {
    if (ids.length === 0) return []
    const items = await this.prisma.workItem.findMany({ where: { id: { in: ids } } })
    const projectIds = [...new Set(items.map((i) => i.projectId))]
    const projects = await this.prisma.project.findMany({ where: { id: { in: projectIds } } })
    const keyOf = new Map(projects.map((p) => [p.id, p.key]))
    return items.map((i) => ({
      id: i.id,
      displayId: `${keyOf.get(i.projectId) ?? '?'}-${i.number}`,
      title: i.title,
    }))
  }

  /** 회의 ↔ 워크 아이템 상호 연결(FR-12). */
  async link(eventId: string, workItemId: string, actor: Principal) {
    const event = await this.prisma.calendarEvent.findUnique({ where: { id: eventId } })
    if (!event) throw new NotFoundException('일정을 찾을 수 없습니다')
    if (event.ownerId !== actor.id) throw new ForbiddenException('일정 소유자만 연결할 수 있습니다')
    const item = await this.prisma.workItem.findUnique({ where: { id: workItemId } })
    if (!item) throw new NotFoundException('워크 아이템을 찾을 수 없습니다')
    await this.projects.assertMember(item.projectId, actor.id)

    const link = await this.prisma.calendarLink.upsert({
      where: { eventId_workItemId: { eventId, workItemId } },
      create: { eventId, workItemId },
      update: {},
    })

    // 연결 사실을 담당자에게 알린다(FR-12 → FR-17). 담당자가 없거나 본인이면 보내지 않는다 —
    // 자기가 방금 한 일을 알림으로 돌려받는 것은 소음이다.
    if (item.assigneeId && item.assigneeId !== actor.id) {
      await this.notify.create({
        userId: item.assigneeId,
        projectId: item.projectId,
        kind: 'meeting_changed',
        title: `회의가 연결되었습니다 — ${event.title}`,
        body: `${item.title} 에 ${this.formatWhen(event.startsAt)} 회의가 연결되었습니다.`,
        deepLink: `/work-items/${item.id}`,
      })
    }
    return link
  }

  /**
   * 시작 임박 회의 알림 스윕 (FR-11·12 → FR-17).
   *
   * 워커가 주기적으로 부른다. **발송 표시를 먼저 찍고 보낸다** — 반대로 하면 발송 도중
   * 죽었을 때 다음 스윕이 같은 회의를 다시 보낸다. 정보성 노티라 한 번 덜 가는 편이
   * 중복으로 수신함을 채우는 것보다 낫다.
   *
   * @returns 이번 스윕에서 알린 회의 수
   */
  async sweepReminders(now = new Date()): Promise<number> {
    const until = new Date(now.getTime() + CalendarService.REMIND_BEFORE_MIN * 60_000)
    const due = await this.prisma.calendarEvent.findMany({
      where: { reminderSentAt: null, startsAt: { gt: now, lte: until } },
      include: { links: true },
      take: 100,
    })
    if (due.length === 0) return 0

    const claimed = await this.prisma.calendarEvent.updateMany({
      where: { id: { in: due.map((e) => e.id) }, reminderSentAt: null },
      data: { reminderSentAt: now },
    })
    if (claimed.count === 0) return 0

    for (const event of due) {
      // 소유자 + 연결된 워크 아이템 담당자. 가시성과 무관하게 **자기 일정·자기 작업**에
      // 대한 알림이므로 타인의 비공개 일정 내용이 새지 않는다(AD-16).
      const recipients = new Set<string>([event.ownerId])
      if (event.links.length > 0) {
        const items = await this.prisma.workItem.findMany({
          where: { id: { in: event.links.map((l) => l.workItemId) } },
          select: { assigneeId: true },
        })
        for (const i of items) if (i.assigneeId) recipients.add(i.assigneeId)
      }
      for (const userId of recipients) {
        await this.notify.create({
          userId,
          projectId: event.projectId,
          kind: 'meeting_soon',
          title: `곧 시작 — ${event.title}`,
          body: `${this.formatWhen(event.startsAt)} 시작입니다.`,
          deepLink: '/calendar',
        })
      }
    }
    return due.length
  }

  /** 알림 본문용 시각 표기. 한국어 표기를 한 곳에서만 만든다. */
  private formatWhen(at: Date): string {
    return new Intl.DateTimeFormat('ko-KR', {
      month: 'numeric',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      timeZone: 'Asia/Seoul',
    }).format(at)
  }

  /** 스토리 상세에 연결 회의 일시를 표시하기 위한 역방향 조회(FR-12). */
  async forWorkItem(workItemId: string, viewer: Principal) {
    const item = await this.prisma.workItem.findUnique({ where: { id: workItemId } })
    if (!item) throw new NotFoundException('워크 아이템을 찾을 수 없습니다')
    await this.projects.assertMember(item.projectId, viewer.id)

    const links = await this.prisma.calendarLink.findMany({
      where: { workItemId },
      include: { event: true },
    })
    return links
      .filter((l) => l.event.ownerId === viewer.id || l.event.visibility !== 'private')
      .map((l) => ({
        id: l.event.id,
        title:
          l.event.ownerId === viewer.id || l.event.visibility === 'public' ? l.event.title : '바쁨',
        startsAt: l.event.startsAt.toISOString(),
        endsAt: l.event.endsAt.toISOString(),
        ownerName: l.event.ownerName,
      }))
  }
}

@Controller('api/calendar')
@UseGuards(AuthGuard)
class CalendarController {
  constructor(private readonly calendar: CalendarService) {}

  @Get()
  list(@Req() req: AuthedRequest, @Query(new ZodPipe(CalendarQuery)) query: CalendarQuery) {
    return this.calendar.list(query, req.principal!)
  }

  @Post()
  create(
    @Req() req: AuthedRequest,
    @Body(new ZodPipe(CreateCalendarEvent)) body: CreateCalendarEvent,
  ) {
    return this.calendar.create(body, req.principal!)
  }

  @Post(':id/work-items')
  link(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Body(new ZodPipe(LinkCalendarWorkItem)) body: LinkCalendarWorkItem,
  ) {
    return this.calendar.link(id, body.workItemId, req.principal!)
  }
}

@Controller('api/work-items/:id/meetings')
@UseGuards(AuthGuard)
class WorkItemMeetingsController {
  constructor(private readonly calendar: CalendarService) {}

  @Get()
  list(@Req() req: AuthedRequest, @Param('id') id: string) {
    return this.calendar.forWorkItem(id, req.principal!)
  }
}

@Module({
  imports: [WorkGraphModule],
  controllers: [CalendarController, WorkItemMeetingsController],
  providers: [CalendarService],
  exports: [CalendarService],
})
export class CalendarModule {}
