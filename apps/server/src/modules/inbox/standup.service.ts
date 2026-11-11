import { Injectable } from '@nestjs/common'
import type { RepoProvider, StandupView } from '@waggle/contracts'
import { PrismaService } from '../../prisma.service.js'
import { currentProjectId } from '../../current-project.js'
import { AuditService } from '../safety/audit.service.js'
import { MessengerService } from '../messenger/messenger.service.js'
import { changeLabel } from '../repo/moves.js'
import { knownTimeZone, runtimeTimeZone, zonedDay, zonedStartOf, zonedYmd } from './zoned-day.js'
import { STALE_WORKDAYS, buildStandup, previousWorkday, sinceLabel, standupText, workdaysBetween, type IssueRef, type StandupFacts } from './standup.js'

/** 한 번에 읽는 줄 수 — 한 사람의 하루치(주말을 건너면 사흘치)로 넉넉하다. */
const TAKE = 300

/**
 * **스탠드업 초안** (R-147) — 어제 한 일 · 오늘 할 일 · 막힌 것을 기록에서 뽑는다.
 *
 * 읽는 것은 전부 **그 사람의 것**이다: 그 사람이 옮기고 만든 이슈, 그 사람의 코딩 세션, 그 사람이 맡은 이슈에 붙은 PR.
 * 남의 스탠드업을 보는 길은 없다 — 세션에서 한 일이 여기 섞여 있기 때문이다(A-10). 팀에 내놓는 것은 사람이
 * 고친 글을 «채팅방에 보내기» 로 보낼 때뿐이다.
 *
 * 모델을 부르지 않는다. 줄 세우는 판정은 `standup.ts`.
 */
@Injectable()
export class StandupService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly messenger: MessengerService,
    private readonly audit: AuditService,
  ) {}

  /** `GET /api/me/standup?tz=` */
  async get(userId: string, tz?: string): Promise<StandupView> {
    const zone = knownTimeZone(tz) ?? runtimeTimeZone()
    const today = zonedDay(new Date(), zone)
    const since = previousWorkday(today.ymd)
    // «어제» 는 앞선 근무일의 시작부터 오늘이 시작하기 전까지다 — 오늘 한 일은 내일의 «어제» 다
    const window = { gte: zonedStartOf(since, zone), lt: today.start }
    const projectId = await currentProjectId(this.prisma)

    const statuses = await this.prisma.status.findMany({ where: { projectId }, select: { id: true, name: true, category: true } })
    // 끝났는지 · 진행 중인지는 상태 이름이 아니라 범주로 본다(A-13)
    const category = new Map(statuses.map((s) => [s.id, s.category]))
    const statusName = new Map(statuses.map((s) => [s.id, s.name]))
    const idsOf = (c: string) => statuses.filter((s) => s.category === c).map((s) => s.id)

    const [moves, turns, mine, activeSprint] = await Promise.all([
      this.prisma.activity.findMany({
        where: { actorId: userId, createdAt: window, field: { in: ['status', 'created'] } },
        orderBy: { createdAt: 'asc' }, take: TAKE, select: { issueId: true, field: true, after: true },
      }),
      this.prisma.sessionTurn.findMany({
        where: { createdAt: window, issueId: { not: null }, session: { ownerId: userId, kind: 'code' } },
        take: TAKE, select: { issueId: true },
      }),
      // 끝나지 않은 내 이슈 — 오늘 할 일과 막힌 것의 재료
      this.prisma.issue.findMany({
        where: { projectId, assigneeId: userId, archived: false, level: { not: 'epic' }, statusId: { in: [...idsOf('todo'), ...idsOf('doing')] } },
        orderBy: [{ rank: 'asc' }, { updatedAt: 'desc' }], take: 100,
        select: { id: true, key: true, title: true, statusId: true, sprintId: true, dueOn: true, updatedAt: true },
      }),
      this.prisma.sprint.findFirst({ where: { projectId, state: 'active' }, select: { id: true } }),
    ])

    // ── 어제 한 일 ──
    // 한 이슈가 여러 번 옮겨졌으면 **마지막에 놓인 자리**로 본다 — 끝냈다 되돌린 이슈를 «끝냄» 으로 적지 않는다
    const lastMove = new Map<string, string>()
    const createdIds = new Set<string>()
    for (const m of moves) {
      if (m.field === 'created') createdIds.add(m.issueId)
      else if (typeof m.after === 'string') lastMove.set(m.issueId, category.get(m.after) ?? '')
    }
    const turnCount = new Map<string, number>()
    for (const t of turns) if (t.issueId) turnCount.set(t.issueId, (turnCount.get(t.issueId) ?? 0) + 1)

    // 내가 맡은 이슈에 붙은 PR — 어제 머지된 것 · 지금 검사가 실패한 것
    const [mergedLinks, failingLinks] = await Promise.all([
      this.prisma.codeRefLink.findMany({
        where: { dismissed: false, issue: { assigneeId: userId, projectId }, ref: { kind: 'change', state: 'merged', occurredAt: window } },
        take: 30, select: { issueId: true, ref: { select: { externalId: true, connection: { select: { provider: true } } } } },
      }),
      this.prisma.codeRefLink.findMany({
        where: { dismissed: false, issueId: { in: mine.map((i) => i.id) }, ref: { kind: 'change', state: 'open', checks: 'failure' } },
        take: 30, select: { issueId: true, ref: { select: { externalId: true, connection: { select: { provider: true } } } } },
      }),
    ])

    const wanted = new Set<string>([...lastMove.keys(), ...createdIds, ...turnCount.keys(), ...mergedLinks.map((l) => l.issueId)])
    const known = wanted.size > 0
      ? await this.prisma.issue.findMany({ where: { id: { in: [...wanted] }, level: { not: 'epic' } }, select: { id: true, key: true, title: true } })
      : []
    const refOf = new Map<string, IssueRef>([...known, ...mine].map((i) => [i.id, { key: i.key, title: i.title }]))
    const refs = (ids: Iterable<string>): IssueRef[] => [...ids].flatMap((id) => (refOf.has(id) ? [refOf.get(id)!] : []))
    const label = (l: { ref: { externalId: string; connection: { provider: string } } }) => changeLabel(l.ref.connection.provider as RepoProvider, l.ref.externalId)

    // ── 막힌 것 ── 조용한지는 이슈가 마지막으로 바뀐 때와 그 이슈로 보낸 마지막 요청 가운데 늦은 쪽으로 본다
    const doing = mine.filter((i) => category.get(i.statusId ?? '') === 'doing')
    const lastTurns = doing.length > 0
      ? await this.prisma.sessionTurn.groupBy({ by: ['issueId'], where: { issueId: { in: doing.map((i) => i.id) } }, _max: { createdAt: true } })
      : []
    const lastTurnAt = new Map(lastTurns.map((t) => [t.issueId ?? '', t._max.createdAt]))
    const quietDays = (i: { id: string; updatedAt: Date }): number => {
      const turnAt = lastTurnAt.get(i.id)
      const last = turnAt && turnAt > i.updatedAt ? turnAt : i.updatedAt
      return workdaysBetween(zonedYmd(last, zone), today.ymd)
    }
    const daysLate = (due: Date): number => Math.round((Date.parse(`${today.ymd}T00:00:00.000Z`) - Date.parse(`${due.toISOString().slice(0, 10)}T00:00:00.000Z`)) / 86_400_000)

    const facts: StandupFacts = {
      finished: refs([...lastMove].filter(([, c]) => c === 'done').map(([id]) => id)),
      started: refs([...lastMove].filter(([, c]) => c === 'doing').map(([id]) => id)),
      created: refs(createdIds),
      coded: [...turnCount].flatMap(([id, n]) => (refOf.has(id) ? [{ ...refOf.get(id)!, turns: n }] : [])),
      merged: mergedLinks.flatMap((l) => (refOf.has(l.issueId) ? [{ label: label(l), issue: refOf.get(l.issueId)! }] : [])),
      doing: doing.map((i) => ({ key: i.key, title: i.title, status: statusName.get(i.statusId ?? '') ?? '' })),
      // 다음 것 — 이번 스프린트에 담긴 «할 일» 만. 스프린트 밖의 백로그를 «오늘 할 일» 로 내밀지 않는다
      next: activeSprint
        ? mine.filter((i) => i.sprintId === activeSprint.id && category.get(i.statusId ?? '') === 'todo')
            .map((i) => ({ key: i.key, title: i.title, status: statusName.get(i.statusId ?? '') ?? '' }))
        : [],
      // 마감일은 날짜다 — 오늘이 마감이면 아직 안 지났다(홈의 «마감 지남» 과 같은 셈)
      overdue: mine.filter((i) => i.dueOn && i.dueOn.toISOString().slice(0, 10) < today.ymd)
        .map((i) => ({ key: i.key, title: i.title, days: daysLate(i.dueOn!) })),
      stale: doing.map((i) => ({ key: i.key, title: i.title, days: quietDays(i) })).filter((i) => i.days >= STALE_WORKDAYS),
      failing: failingLinks.flatMap((l) => (refOf.has(l.issueId) ? [{ label: label(l), issue: refOf.get(l.issueId)! }] : [])),
    }

    const standup = buildStandup(facts)
    const said = sinceLabel(today.ymd, since)
    return {
      date: today.ymd, since, sinceLabel: said,
      ...standup,
      text: standupText(standup, said),
      channels: projectId ? await this.messenger.standupChannels(projectId) : [],
    }
  }

  /**
   * `POST /api/me/standup/post` `{ channelId, text }` — 사람이 고친 글을 채팅방에 보낸다.
   *
   * 보내는 것은 그 글뿐이다(머리말에 보낸 사람의 이름과 날짜). 팀장이 스탠드업을 받기로 한 채팅방에만 간다.
   * 바깥으로 나가는 일이라 **보내기 전에** 기록한다(A-7) — 글은 싣지 않는다.
   */
  async post(userId: string, channelId: string, text: string, tz?: string): Promise<{ channel: string }> {
    const zone = knownTimeZone(tz) ?? runtimeTimeZone()
    const [user, projectId] = await Promise.all([
      this.prisma.user.findUnique({ where: { id: userId }, select: { name: true } }),
      currentProjectId(this.prisma),
    ])
    await this.audit.record({
      action: 'messenger.standup_posted', actorKind: 'human', actorId: userId,
      targetKind: 'messenger', targetId: channelId, detail: { chars: text.length },
    })
    return this.messenger.postNote(channelId, projectId, `${user?.name ?? '팀원'} 님의 스탠드업 (${zonedYmd(new Date(), zone)})`, text)
  }
}
