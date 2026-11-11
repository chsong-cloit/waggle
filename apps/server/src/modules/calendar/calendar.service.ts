import { ConflictException, ForbiddenException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common'
import { ulid } from 'ulid'
import { PrismaService } from '../../prisma.service.js'
import { josa } from '@waggle/contracts'
import { canEditEvent, EVENT_EDIT_DENIED } from './event-access.js'

/** 하루 — 날짜만 받은 구간 끝을 «그날 끝까지»로 넓힐 때 쓴다. */
const DAY_MS = 86_400_000

/**
 * 날짜·시각 문자열 → Date. 못 읽으면 422 — `Invalid Date` 를 DB 로 보내 500 이 되지 않게.
 * 날짜만 온 경우(`YYYY-MM-DD`)인지도 함께 돌려준다.
 */
function parseWhen(raw: unknown, label: string): { at: Date; dateOnly: boolean } {
  const text = typeof raw === 'string' ? raw.trim() : ''
  const at = new Date(text)
  if (!text || Number.isNaN(at.getTime())) {
    throw new UnprocessableEntityException({ code: 'validation_failed', message: `${label}${josa(label, '을/를')} 읽을 수 없습니다.` })
  }
  return { at, dateOnly: /^\d{4}-\d{2}-\d{2}$/.test(text) }
}

/**
 * 조회 때 **합성한** 일정의 id(`sprint:…` · `issue:…`) — 저장된 행이 아니다.
 * 이걸로 고치거나 지우려 하면 없는 행을 찾다 500 이 났다. 원본(스프린트·이슈)에서 고쳐야 한다.
 */
function isSynthetic(id: string): boolean {
  return id.startsWith('sprint:') || id.startsWith('issue:')
}

/**
 * 캘린더 서비스 — T-C1~T-C3(R-81~R-83).
 * 자체 캘린더 · 스프린트 이벤트 자동 등록 · 이슈 기간 레이어.
 */
@Injectable()
export class CalendarService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * `GET /api/calendar?from=&to=` — 캘린더 이벤트.
   *
   * `from`·`to` 는 날짜(`YYYY-MM-DD`, UTC 로 읽는다) 또는 시각(ISO)이다. 화면은 **보는 사람의
   * 하루 경계**를 시각으로 보낸다 — 날짜로 보내면 서버가 UTC 자정으로 잘라 한국 오전 일정이 앞 칸에 빠진다.
   * 팀 일정마다 `canEdit`(이 사람이 고칠 수 있나)을 붙인다 — 화면이 규칙을 따로 짓지 않게.
   */
  async list(params: { from?: string; to?: string; userId?: string }) {
    const from = params.from ? parseWhen(params.from, '시작 날짜').at : null
    const toParsed = params.to ? parseWhen(params.to, '끝 날짜') : null
    // 날짜만 온 끝은 **그날 끝까지**다 — 0시로 자르면 마지막 날 낮 일정이 빠진다.
    const toExclusive = toParsed ? new Date(toParsed.at.getTime() + (toParsed.dateOnly ? DAY_MS : 1)) : null
    if (from && toExclusive && toExclusive <= from) {
      throw new UnprocessableEntityException({ code: 'validation_failed', message: '끝 날짜가 시작 날짜보다 앞설 수 없습니다.' })
    }

    /*
      **구간과 겹치는 것**을 고른다 — 시작이 구간 끝보다 앞이고, 끝(없으면 시작)이 구간
      시작보다 뒤인 것. 예전에는 «시작이 구간 안» 또는 «끝이 구간 안» 만 봐서, 구간을
      통째로 덮는 긴 일정(한 달짜리 워크숍)이 그 달 화면에서 사라졌다.
    */
    const and: Record<string, unknown>[] = []
    if (toExclusive) and.push({ startsAt: { lt: toExclusive } })
    if (from) and.push({ OR: [{ endsAt: { gte: from } }, { endsAt: null, startsAt: { gte: from } }] })
    const where = and.length > 0 ? { AND: and } : {}

    const [events, sprints, issues, actor] = await Promise.all([
      this.prisma.calendarEvent.findMany({ where, orderBy: { startsAt: 'asc' } }),
      // T-C2: 스프린트 이벤트 자동 등록
      this.prisma.sprint.findMany({
        where: { state: { in: ['active', 'planned'] } },
      }),
      /*
        T-C3: **내** 이슈 기간 레이어 — 담당 = 나.

        겹 이름이 «내 이슈 기간»(SURFACES §3.16 «내 이슈 마감 레이어»)인데 예전에는 기간이 있는
        이슈를 **전부** 줬다. 팀이 커지면 남의 이슈로 칸이 넘쳐(«+N건») 내 이슈가 가려졌다.
        누가 보는지 모르면 «내 것»을 고를 수 없다 — 사람이 없으면 이 겹은 비어 있다.
      */
      params.userId
        ? this.prisma.issue.findMany({
            where: { archived: false, assigneeId: params.userId, OR: [{ startsOn: { not: null } }, { dueOn: { not: null } }] },
            select: { id: true, key: true, title: true, startsOn: true, dueOn: true },
          })
        : Promise.resolve([]),
      this.actor(params.userId),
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
      // 마감만 있는 이슈도 그 날에 선다 — 시작이 비었다고 `null` 로 내면 «내 이슈 마감 레이어»에서 사라진다.
      startsAt: i.startsOn ?? i.dueOn,
      endsAt: i.dueOn ?? i.startsOn,
      source: 'auto',
    }))

    const teamEvents = events.map((e) => ({ ...e, canEdit: canEditEvent(e, actor) }))
    return [...teamEvents, ...sprintEvents, ...issueEvents]
  }

  /** `POST /api/calendar/events` — 캘린더 이벤트 생성 */
  async createEvent(body: { title: string; startsAt: string; endsAt?: string; description?: string }, actorId?: string) {
    const title = typeof body?.title === 'string' ? body.title.trim() : ''
    if (!title) throw new UnprocessableEntityException({ code: 'validation_failed', message: '일정 제목을 입력하세요.' })
    // startsAt 파싱 — "2026-09-01" 형식도 허용
    const startsAt = parseWhen(body.startsAt, '시작 시각').at
    const endsAt = body.endsAt ? parseWhen(body.endsAt, '끝 시각').at : null
    if (endsAt && endsAt < startsAt) {
      throw new UnprocessableEntityException({ code: 'validation_failed', message: '끝 시각이 시작 시각보다 앞설 수 없습니다.' })
    }
    return this.prisma.calendarEvent.create({
      data: {
        id: ulid(),
        title,
        startsAt,
        endsAt,
        descript: body.description ?? '',
        // 누가 만든 일정인지 남긴다 — 비워 두면 「이 일정 누가 넣었지」에 답할 수 없다.
        createdBy: actorId ?? null,
      },
    })
  }

  /** `PATCH /api/calendar/events/:id` — 캘린더 이벤트 수정 (만든 사람 · 팀장 · 관리자) */
  async updateEvent(id: string, body: { title?: string; startsAt?: string; endsAt?: string; description?: string }, actorId?: string) {
    const existing = await this.stored(id)
    await this.assertCanEdit(existing, actorId)

    const data: Record<string, unknown> = {}
    if (body.title !== undefined) {
      const title = typeof body.title === 'string' ? body.title.trim() : ''
      if (!title) throw new UnprocessableEntityException({ code: 'validation_failed', message: '일정 제목은 비울 수 없습니다.' })
      data.title = title
    }
    if (body.startsAt !== undefined) data.startsAt = parseWhen(body.startsAt, '시작 시각').at
    if (body.endsAt !== undefined) data.endsAt = body.endsAt ? parseWhen(body.endsAt, '끝 시각').at : null
    if (body.description !== undefined) data.descript = body.description

    // 한쪽만 고쳐도 **고친 뒤의 모양**으로 앞뒤를 본다 — 시작만 끝 뒤로 옮기는 것도 막는다.
    const startsAt = (data.startsAt as Date | undefined) ?? existing.startsAt
    const endsAt = data.endsAt !== undefined ? (data.endsAt as Date | null) : existing.endsAt
    if (endsAt && endsAt < startsAt) {
      throw new UnprocessableEntityException({ code: 'validation_failed', message: '끝 시각이 시작 시각보다 앞설 수 없습니다.' })
    }
    return this.prisma.calendarEvent.update({ where: { id }, data })
  }

  /** `DELETE /api/calendar/events/:id` — 캘린더 이벤트 삭제 (만든 사람 · 팀장 · 관리자) */
  async removeEvent(id: string, actorId?: string) {
    await this.assertCanEdit(await this.stored(id), actorId)
    await this.prisma.calendarEvent.delete({ where: { id } })
    return { id }
  }

  // ===== P8: 캘린더 추가 =====

  /** `POST /api/calendar/events/:id/links` — 일정↔이슈 연결. 일정을 고치는 일이다 — 같은 사람만. */
  async linkIssue(eventId: string, issueId: string, actorId?: string) {
    await this.assertCanEdit(await this.stored(eventId), actorId)
    // 없는 이슈에 잇는 연결은 이슈 상세의 «관련 일정»에 영영 안 뜨는 줄이 된다.
    const issue = typeof issueId === 'string' && issueId
      ? await this.prisma.issue.findUnique({ where: { id: issueId }, select: { archived: true } })
      : null
    if (!issue || issue.archived) {
      throw new UnprocessableEntityException({ code: 'validation_failed', message: '연결할 이슈를 찾을 수 없습니다.' })
    }
    try {
      return await this.prisma.calendarLink.create({
        data: {
          eventId,
          refKind: 'issue',
          refId: issueId,
        },
      })
    } catch (e: any) {
      if (e?.code === 'P2002') throw new ConflictException({ code: 'conflict', message: '이미 연결된 이슈입니다.' })
      throw e
    }
  }

  /**
   * 요청한 사람 — 역할은 **요청마다 DB 에서** 읽는다. 세션에 실어 두면 역할을 내려도 다시
   * 로그인할 때까지 옛 역할로 남의 일정을 고친다(`work/guards.ts` 의 `assertLeadOrAdmin` 과 같은 방식).
   */
  private async actor(userId?: string): Promise<{ id: string; role: string | null } | null> {
    if (!userId) return null
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { id: true, role: true, active: true } })
    return user?.active ? { id: user.id, role: user.role } : null
  }

  private async assertCanEdit(event: { createdBy: string | null }, actorId?: string): Promise<void> {
    if (canEditEvent(event, await this.actor(actorId))) return
    throw new ForbiddenException({ code: 'forbidden', message: EVENT_EDIT_DENIED })
  }

  /**
   * 저장된 일정 한 건 — 고치고 지우고 잇는 길이 모두 여기서 시작한다.
   * 합성 일정은 422(원본에서 고칠 것), 없는 일정은 404.
   */
  private async stored(id: string) {
    if (isSynthetic(id)) {
      throw new UnprocessableEntityException({
        code: 'validation_failed',
        message: '스프린트, 이슈 기간에서 자동으로 생긴 일정입니다. 그 스프린트나 이슈에서 고치세요.',
      })
    }
    const event = await this.prisma.calendarEvent.findUnique({ where: { id } })
    if (!event) throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })
    return event
  }
}
