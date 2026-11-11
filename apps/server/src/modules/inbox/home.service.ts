import { Injectable, Logger } from '@nestjs/common'
import { PrismaService } from '../../prisma.service.js'
import { PUBLISHED_DOC_WHERE } from '../llm/grounding.js'
import { knownTimeZone, runtimeTimeZone, zonedDay } from './zoned-day.js'

/**
 * 홈 서비스 — `today` 화면(R-10 · R-11 · R-77~R-81 · R-85).
 *
 * 섹션별 부분 실패를 허용한다. 한 섹션이 죽어도 200으로 응답하고 그 섹션만 null.
 * 착지 화면이 통째로 죽으면 사람이 갈 곳이 없다.
 */
@Injectable()
export class HomeService {
  private readonly logger = new Logger(HomeService.name)

  constructor(private readonly prisma: PrismaService) {}

  /**
   * `GET /api/home?tz=` — 5섹션 + errors[]
   *
   * `tz` 는 화면을 보는 사람의 시간대 이름이다(브라우저가 실어 보낸다). «오늘 일정»과 «마감 지남»은
   * 그 사람의 하루로 자른다 — 서버 시계(UTC)의 자정으로 자르면 한국 시각 0~9시에 오늘 오후가 빠진다.
   * 모르는 이름이거나 없으면 이 런타임의 기본 시간대로 본다.
   */
  async getHome(userId: string, tz?: string): Promise<{
    waiting: unknown[] | null
    myIssues: unknown[] | null
    schedule: unknown[] | null
    sprint: unknown | null
    /** 이 팀이 아는 것 — 승인된 팀 문서 수. **AI 가 이미 읽고 있는 것**이 몇 건인지. */
    teamDocs: { count: number } | null
    errors: Array<{ section: string; code: string; message: string }>
  }> {
    const errors: Array<{ section: string; code: string; message: string }> = []
    const zone = knownTimeZone(tz) ?? runtimeTimeZone()
    const today = zonedDay(new Date(), zone)
    let waiting: unknown[] | null = null
    let myIssues: unknown[] | null = null
    let schedule: unknown[] | null = null
    let sprint: unknown | null = null
    let teamDocs: { count: number } | null = null

    // ① 나를 기다리는 것 — inbox 항목
    try {
      waiting = await this.getWaiting(userId)
    } catch (e) {
      errors.push({ section: 'waiting', code: 'unreachable', message: '대기 항목을 불러오지 못했습니다.' })
      this.logger.warn(`홈 waiting 섹션 실패: ${String(e)}`)
    }

    // ② 내 이슈 — 담당된 이슈
    try {
      myIssues = await this.getMyIssues(userId, today.ymd)
    } catch (e) {
      errors.push({ section: 'myIssues', code: 'unreachable', message: '내 이슈를 불러오지 못했습니다.' })
      this.logger.warn(`홈 myIssues 섹션 실패: ${String(e)}`)
    }

    // ③ 일정 — 팀 일정
    try {
      schedule = await this.getSchedule(today.end)
    } catch (e) {
      errors.push({ section: 'schedule', code: 'unreachable', message: '일정을 불러오지 못했습니다.' })
      this.logger.warn(`홈 schedule 섹션 실패: ${String(e)}`)
    }

    // ④ 스프린트 요약
    try {
      sprint = await this.getSprintSummary()
    } catch (e) {
      errors.push({ section: 'sprint', code: 'unreachable', message: '스프린트 정보를 불러오지 못했습니다.' })
      this.logger.warn(`홈 sprint 섹션 실패: ${String(e)}`)
    }

    /**
     * ⑤ 이 팀이 아는 것.
     *
     * 처음 들어온 사람이 제일 먼저 물어야 하는 것은 「우리 팀 컨벤션 문서 어디 있어요?」가
     * **아니라** 「내 AI 는 이미 무엇을 아는가」다. 그 숫자를 홈에 두면 묻지 않아도 된다.
     *
     * 승인본이 있는 것만 센다 — 개인 문서와 처음 올라와 검토 중인 문서는 세션에 안 흐른다.
     * 개정을 검토 중인 팀 문서는 **센다** — 그동안에도 승인본이 흐른다. 여기 숫자가 AI 가
     * 읽는 것과 다르면 이 카드는 거짓말이 된다.
     */
    try {
      teamDocs = { count: await this.prisma.doc.count({ where: PUBLISHED_DOC_WHERE }) }
    } catch (e) {
      errors.push({ section: 'teamDocs', code: 'unreachable', message: '팀 문서 수를 불러오지 못했습니다.' })
      this.logger.warn(`홈 teamDocs 섹션 실패: ${String(e)}`)
    }

    return { waiting, myIssues, schedule, sprint, teamDocs, errors }
  }

  private async getWaiting(userId: string) {
    const items = await this.prisma.inboxItem.findMany({
      where: { userId, resolvedAt: null },
      orderBy: { createdAt: 'desc' },
      take: 20,
    })
    return items.map((i) => ({
      id: i.id,
      kind: i.kind,
      title: i.title,
      deepLink: i.deepLink,
      notice: i.notice,
      /*
        **그 자리에서 처리할 수 있는 것만** 승인/반려 단추를 단다.

        전에는 `change`·`question` 도 켜 뒀는데, `change` 는 ««X» 팀 문서가
        되었습니다» 같은 **결과 알림**이다 — 이미 끝난 일에 「승인」을 내밀면
        사람은 자기가 뭘 승인하는지 모르는 채 누른다. `question` 은 그런 항목을
        만드는 코드가 아예 없다. 지금 실제로 처리할 수 있는 것은 팀 문서 승인
        요청(`promotion`) 하나뿐이다. 나머지는 «→»로 그 자리에 데려다준다.
      */
      inlineApprovable: i.kind === 'promotion' && i.refKind === 'doc' && !!i.refId,
      createdAt: i.createdAt.toISOString(),
    }))
  }

  /** `today` — 보는 사람의 시간대로 센 오늘(`YYYY-MM-DD`). 마감일이 그보다 앞이면 지난 것이다. */
  private async getMyIssues(userId: string, today: string) {
    const issues = await this.prisma.issue.findMany({
      where: { assigneeId: userId, archived: false },
      orderBy: { updatedAt: 'desc' },
      take: 20,
      select: {
        id: true, key: true, title: true, startsOn: true, dueOn: true,
        statusId: true, epicId: true,
      },
    })

    // 상태명·에픽명 조인
    const statusIds = [...new Set(issues.map((i) => i.statusId).filter(Boolean))] as string[]
    const epicIds = [...new Set(issues.map((i) => i.epicId).filter(Boolean))] as string[]

    const statuses = statusIds.length > 0
      ? await this.prisma.status.findMany({ where: { id: { in: statusIds } }, select: { id: true, name: true } })
      : []
    const epics = epicIds.length > 0
      ? await this.prisma.issue.findMany({ where: { id: { in: epicIds } }, select: { id: true, title: true } })
      : []

    const statusMap = new Map(statuses.map((s) => [s.id, s.name]))
    const epicMap = new Map(epics.map((e) => [e.id, e.title]))

    return issues.map((i) => ({
      id: i.id,
      key: i.key,
      title: i.title,
      statusName: statusMap.get(i.statusId ?? '') ?? '',
      epicTitle: i.epicId ? (epicMap.get(i.epicId) ?? null) : null,
      startsOn: i.startsOn ? i.startsOn.toISOString().slice(0, 10) : null,
      dueOn: i.dueOn ? i.dueOn.toISOString().slice(0, 10) : null,
      /*
        마감일은 날짜다 — **오늘이 마감이면 아직 안 지났다.** 예전에는 «그날 0시(UTC) < 지금»으로 재서
        마감 당일 아침부터 «마감 지남»이 떴다. 목록·판의 마감 칩(`DueChip`)과 같은 셈이다(날짜끼리 견준다).
      */
      overdue: i.dueOn ? i.dueOn.toISOString().slice(0, 10) < today : false,
    }))
  }

  /** 지금부터 **보는 사람의 오늘 끝**(`dayEnd`, 다음 날 0시)까지. */
  private async getSchedule(dayEnd: Date) {
    const now = new Date()
    const events = await this.prisma.calendarEvent.findMany({
      where: { startsAt: { gte: now, lt: dayEnd } },
      orderBy: { startsAt: 'asc' },
      take: 10,
    })

    return events.map((e) => ({
      id: e.id,
      at: e.startsAt.toISOString(),
      title: e.title,
      source: 'team' as const,
      deepLink: undefined,
    }))
  }

  /**
   * 이번 스프린트 — 숫자만이 아니라 **지금 무슨 일이 진행 중이고 방금 무엇이 움직였는지.**
   *
   * 스프린트는 사람이 옮기는 판이 아니라 코딩에서 흘러나오는 기록이다. 그러니 홈은 «누가 카드를 옮겼나» 가 아니라
   * «지금 무엇이 코딩되고 있나» 를 보여 준다. 상태는 범주(`todo`/`doing`/`done`)로만 가른다 — 이름은 프로젝트가 정한다(A-13).
   */
  private async getSprintSummary() {
    const sprint = await this.prisma.sprint.findFirst({
      where: { state: 'active' },
      orderBy: { startsOn: 'desc' },
    })
    if (!sprint) return null

    const [issues, statuses] = await Promise.all([
      this.prisma.issue.findMany({
        where: { sprintId: sprint.id, archived: false },
        orderBy: { updatedAt: 'desc' },
        select: { id: true, key: true, title: true, size: true, statusId: true, assigneeId: true },
      }),
      this.prisma.status.findMany({ where: { projectId: sprint.projectId }, select: { id: true, name: true, category: true } }),
    ])
    const statusOf = new Map(statuses.map((s) => [s.id, s]))
    const categoryOf = (statusId: string | null) => (statusId ? statusOf.get(statusId)?.category ?? null : null)
    const done = issues.filter((i) => categoryOf(i.statusId) === 'done')
    const doing = issues.filter((i) => categoryOf(i.statusId) === 'doing').slice(0, 8)

    const issueIds = issues.map((i) => i.id)
    const [coding, people, events] = await Promise.all([
      doing.length > 0
        ? this.prisma.sessionTurn.findMany({
            where: { state: 'running', issueId: { in: doing.map((i) => i.id) } },
            select: { issueId: true }, distinct: ['issueId'],
          })
        : Promise.resolve([]),
      this.prisma.user.findMany({
        where: { id: { in: [...new Set(doing.map((i) => i.assigneeId).filter((x): x is string => !!x))] } },
        select: { id: true, name: true },
      }),
      issueIds.length > 0
        ? this.prisma.activity.findMany({
            where: { issueId: { in: issueIds }, field: { in: ['created', 'status', 'dod', 'comment'] } },
            orderBy: { createdAt: 'desc' }, take: 8,
            select: { issueId: true, field: true, before: true, after: true, actorKind: true, refRunId: true, createdAt: true },
          })
        : Promise.resolve([]),
    ])
    const codingNow = new Set(coding.map((t) => t.issueId))
    const nameOf = new Map(people.map((u) => [u.id, u.name]))
    const issueOf = new Map(issues.map((i) => [i.id, i]))
    const statusName = (v: unknown) => (typeof v === 'string' ? statusOf.get(v)?.name ?? null : null)

    const daysLeft = Math.ceil((sprint.endsOn.getTime() - Date.now()) / 86_400_000)

    return {
      id: sprint.id,
      name: sprint.name,
      endsOn: sprint.endsOn.toISOString().slice(0, 10),
      daysLeft: Math.max(0, daysLeft),
      sizeCommitted: issues.reduce((sum, i) => sum + (i.size ?? 0), 0),
      sizeDone: done.reduce((sum, i) => sum + (i.size ?? 0), 0),
      issueCount: issues.length,
      issueDone: done.length,
      working: doing.map((i) => ({
        key: i.key, title: i.title,
        assignee: i.assigneeId ? nameOf.get(i.assigneeId) ?? null : null,
        coding: codingNow.has(i.id),
      })),
      recent: events.map((e) => {
        const issue = issueOf.get(e.issueId)
        const to = statusName(e.after)
        const text = e.field === 'created' ? '이슈 만듦'
          : e.field === 'status' ? (to ? `«${to}» 로 옮김` : '상태 옮김')
          : e.field === 'dod' ? '완료 조건 체크'
          : '코멘트 남김'
        return {
          at: e.createdAt.toISOString(),
          key: issue?.key ?? '', title: issue?.title ?? '', text,
          // 코딩 세션이 저절로 반영한 것 — 행위자가 AI 이거나, 어느 실행에서 나왔는지가 붙어 있다
          byAi: e.actorKind === 'ai' || !!e.refRunId,
        }
      }),
    }
  }
}
