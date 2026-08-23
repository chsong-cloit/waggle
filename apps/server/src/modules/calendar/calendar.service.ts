import { Injectable } from '@nestjs/common'
import { ulid } from 'ulid'
import { PrismaService } from '../../prisma.service.js'

/**
 * 캘린더 서비스 — T-C1~T-C3(R-81~R-83).
 * 자체 캘린더 · 스프린트 이벤트 자동 등록 · 이슈 기간 레이어.
 */
@Injectable()
export class CalendarService {
  constructor(private readonly prisma: PrismaService) {}

  /** `GET /api/calendar?from=&to=` — 캘린더 이벤트 */
  async list(params: { from?: string; to?: string }) {
    const where: any = {}
    if (params.from || params.to) {
      where.OR = [
        { startsAt: {} },
        { endsAt: {} },
      ]
      if (params.from) {
        where.OR[0].startsAt.gte = new Date(params.from)
        where.OR[1].endsAt.gte = new Date(params.from)
      }
      if (params.to) {
        where.OR[0].startsAt.lte = new Date(params.to)
        where.OR[1].endsAt.lte = new Date(params.to)
      }
    }

    const [events, sprints, issues] = await Promise.all([
      this.prisma.calendarEvent.findMany({ where, orderBy: { startsAt: 'asc' } }),
      // T-C2: 스프린트 이벤트 자동 등록
      this.prisma.sprint.findMany({
        where: { state: { in: ['active', 'planned'] } },
      }),
      // T-C3: 이슈 기간 레이어
      this.prisma.issue.findMany({
        where: { archived: false, OR: [{ startsOn: { not: null } }, { dueOn: { not: null } }] },
        select: { id: true, key: true, title: true, startsOn: true, dueOn: true },
      }),
    ])

    // 스프린트를 캘린더 이벤트로 변환
    const sprintEvents = sprints.map((s) => ({
      id: `sprint:${s.id}`,
      kind: 'sprint',
      title: s.name,
      startsAt: s.startsOn,
      endsAt: s.endsOn,
      source: 'auto',
    }))

    // 이슈 기간을 캘린더 이벤트로 변환
    const issueEvents = issues.map((i) => ({
      id: `issue:${i.id}`,
      kind: 'issue',
      title: i.key,
      subtitle: i.title,
      startsAt: i.startsOn,
      endsAt: i.dueOn ?? i.startsOn,
      source: 'auto',
    }))

    return [...events, ...sprintEvents, ...issueEvents]
  }

  /** `POST /api/calendar/events` — 캘린더 이벤트 생성 */
  async createEvent(body: { title: string; startsAt: string; endsAt?: string; description?: string }) {
    // startsAt 파싱 — "2026-09-01" 형식도 허용
    const startsAt = new Date(body.startsAt)
    if (isNaN(startsAt.getTime())) throw new Error('잘못된 날짜 형식입니다.')
    return this.prisma.calendarEvent.create({
      data: {
        id: ulid(),
        title: body.title,
        startsAt,
        endsAt: body.endsAt ? new Date(body.endsAt) : null,
        descript: body.description ?? '',
      },
    })
  }

  /** `PATCH /api/calendar/events/:id` — 캘린더 이벤트 수정 */
  async updateEvent(id: string, body: { title?: string; startsAt?: string; endsAt?: string; description?: string }) {
    const data: any = {}
    if (body.title !== undefined) data.title = body.title
    if (body.startsAt !== undefined) data.startsAt = new Date(body.startsAt)
    if (body.endsAt !== undefined) data.endsAt = body.endsAt ? new Date(body.endsAt) : null
    if (body.description !== undefined) data.descript = body.description
    return this.prisma.calendarEvent.update({ where: { id }, data })
  }

  /** `DELETE /api/calendar/events/:id` — 캘린더 이벤트 삭제 */
  async removeEvent(id: string) {
    await this.prisma.calendarEvent.delete({ where: { id } })
    return { id }
  }

  // ===== P8: 캘린더 추가 =====

  /** `POST /api/calendar/events/:id/links` — 일정↔이슈 연결 */
  async linkIssue(eventId: string, issueId: string) {
    return this.prisma.calendarLink.create({
      data: {
        eventId,
        refKind: 'issue',
        refId: issueId,
      },
    })
  }

}
