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
  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectService,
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

    return this.prisma.calendarLink.upsert({
      where: { eventId_workItemId: { eventId, workItemId } },
      create: { eventId, workItemId },
      update: {},
    })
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
