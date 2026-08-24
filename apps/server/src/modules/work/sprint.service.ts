import { Injectable, NotFoundException, ConflictException, UnprocessableEntityException } from '@nestjs/common'
import { ulid } from 'ulid'
import { PrismaService } from '../../prisma.service.js'

/**
 * 스프린트 서비스 — `board` 화면(R-37~R-42).
 * 생성·시작(단일 활성)·담기 3경로·용량 비교·닫기(이월).
 */
@Injectable()
export class SprintService {
  constructor(private readonly prisma: PrismaService) {}

  /** `GET /api/sprints` — 스프린트 목록 */
  async list(projectId: string) {
    const sprints = await this.prisma.sprint.findMany({
      where: { projectId },
      orderBy: { startsOn: 'desc' },
    })
    return sprints.map((s) => ({
      id: s.id,
      name: s.name,
      goal: s.goal,
      state: s.state,
      startsOn: s.startsOn.toISOString().slice(0, 10),
      endsOn: s.endsOn.toISOString().slice(0, 10),
      closedAt: s.closedAt?.toISOString() ?? null,
      version: s.version,
    }))
  }

  /** `POST /api/sprints` — 스프린트 생성 */
  async create(projectId: string, body: { name: string; startsOn: string; endsOn: string; goal?: string }) {
    const sprint = await this.prisma.sprint.create({
      data: {
        id: ulid(),
        projectId,
        name: body.name,
        goal: body.goal ?? '',
        state: 'planned',
        startsOn: new Date(body.startsOn),
        endsOn: new Date(body.endsOn),
      },
    })
    return {
      id: sprint.id,
      name: sprint.name,
      state: sprint.state,
      startsOn: sprint.startsOn.toISOString().slice(0, 10),
      endsOn: sprint.endsOn.toISOString().slice(0, 10),
    }
  }

  /** `POST /api/sprints/:id/start` — 시작 (단일 활성 강제) */
  async start(sprintId: string) {
    const sprint = await this.prisma.sprint.findUnique({ where: { id: sprintId } })
    if (!sprint) throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })

    // 단일 활성 — 다른 활성 스프린트가 있으면 충돌
    const active = await this.prisma.sprint.findFirst({
      where: { projectId: sprint.projectId, state: 'active' },
    })
    if (active && active.id !== sprintId) {
      throw new ConflictException({
        code: 'conflict',
        message: '이미 활성 스프린트가 있습니다. 먼저 닫아야 합니다.',
      })
    }

    await this.prisma.sprint.update({
      where: { id: sprintId },
      data: { state: 'active', version: { increment: 1 } },
    })
  }

  /** `POST /api/sprints/:id/close` — 닫기 (이월 처리) */
  /**
   * `GET /api/sprints/:id/incomplete` — 닫기 전에 «어디로 보낼지» 정할 대상.
   * 닫고 나서 어디로 갔는지 찾게 하지 않는다 — 먼저 보여 주고 고르게 한다(시안 Board7).
   */
  async incomplete(sprintId: string) {
    const doneIds = (await this.prisma.status.findMany({ where: { category: 'done' }, select: { id: true } })).map((s) => s.id)
    const issues = await this.prisma.issue.findMany({
      where: { sprintId, archived: false, OR: [{ statusId: null }, { statusId: { notIn: doneIds } }] },
      select: { id: true, key: true, title: true, statusId: true },
      orderBy: { key: 'asc' },
    })
    return issues
  }

  async close(sprintId: string, body: {
    carryOver: 'sprint' | 'backlog'
    targetSprintId?: string
    /** 한 건씩 정한 행선지. 있으면 이쪽이 이긴다 — 사람이 개별로 고른 것을 일괄이 덮지 않는다. */
    moves?: Array<{ issueId: string; to: 'backlog' | 'sprint'; targetSprintId?: string }>
  }) {
    const sprint = await this.prisma.sprint.findUnique({ where: { id: sprintId } })
    if (!sprint) throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })

    // 미완료 이슈 이월 — 완료 범주가 아닌 상태의 이슈
    const doneStatuses = await this.prisma.status.findMany({
      where: { category: 'done' },
      select: { id: true },
    })
    const doneStatusIds = doneStatuses.map((s) => s.id)
    const incomplete = await this.prisma.issue.findMany({
      where: {
        sprintId,
        archived: false,
        statusId: { notIn: doneStatusIds },
      },
    })

    const decided = new Map((body.moves ?? []).map((m) => [m.issueId, m]))
    for (const issue of incomplete) {
      const m = decided.get(issue.id)
      const to = m
        ? (m.to === 'sprint' ? m.targetSprintId ?? body.targetSprintId ?? null : null)
        : (body.carryOver === 'sprint' ? body.targetSprintId ?? null : null)
      await this.prisma.issue.update({
        where: { id: issue.id },
        data: { sprintId: to, version: { increment: 1 } },
      })
    }

    await this.prisma.sprint.update({
      where: { id: sprintId },
      data: { state: 'closed', closedAt: new Date(), version: { increment: 1 } },
    })
  }

  /** `POST /api/issues/:id/sprint` — 스프린트 담기 */
  async assign(issueId: string, sprintId: string | null) {
    const issue = await this.prisma.issue.findUnique({ where: { id: issueId } })
    if (!issue || issue.archived) {
      throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })
    }

    if (sprintId) {
      const sprint = await this.prisma.sprint.findUnique({ where: { id: sprintId } })
      if (!sprint) throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })
    }

    await this.prisma.issue.update({
      where: { id: issueId },
      data: { sprintId, version: { increment: 1 } },
    })
  }

  /** `GET /api/board?sprintId=&swimlane=&filters=` — 보드 로드 */
  /**
   * `GET /api/board` — 판 한 장.
   *
   * **열은 상태가 정한다.** 판이 자기 열을 따로 갖지 않는다 — 워크플로에서 상태를
   * 지우면 열도 같이 사라져야 한다(그렇지 않으면 판이 없는 상태를 가리킨다).
   *
   * 카드가 들고 나오는 «블로킹됨»·«예외»는 **판에서 계산하지 않는다**. 링크와 활동에
   * 이미 있는 사실을 판이 다시 판단하면 두 화면이 다른 말을 하게 된다.
   */
  async board(projectId: string, sprintId: string, swimlane?: string, filters?: Record<string, unknown>) {
    const [statuses, config, sprint] = await Promise.all([
      this.prisma.status.findMany({ where: { projectId }, orderBy: { order: 'asc' } }),
      this.prisma.boardConfig.findUnique({ where: { projectId } }),
      sprintId ? this.prisma.sprint.findUnique({ where: { id: sprintId } }) : Promise.resolve(null),
    ])

    const base = { projectId, sprintId, archived: false, level: { not: 'epic' } }
    const [issues, total] = await Promise.all([
      this.prisma.issue.findMany({ where: { ...base, ...(filters ?? {}) } as any, orderBy: { priority: 'asc' } }),
      this.prisma.issue.count({ where: base as any }),
    ])
    const ids = issues.map((i) => i.id)

    // «블로킹됨» — 나를 막는 링크가 있고 그 대상이 아직 완료가 아닌 것만.
    // 이미 끝난 이슈가 막고 있다고 말하면 카드가 거짓말을 한다.
    const doneIds = statuses.filter((s) => s.category === 'done').map((s) => s.id)
    const links = ids.length
      ? await this.prisma.issueLink.findMany({ where: { dstId: { in: ids }, kind: 'blocks' } })
      : []
    const blockerIds = [...new Set(links.map((l) => l.srcId))]
    const blockers = blockerIds.length
      ? await this.prisma.issue.findMany({ where: { id: { in: blockerIds } }, select: { id: true, statusId: true, archived: true } })
      : []
    const openBlockers = new Set(
      blockers.filter((b) => !b.archived && (!b.statusId || !doneIds.includes(b.statusId))).map((b) => b.id),
    )
    const blocked = new Set(links.filter((l) => openBlockers.has(l.srcId)).map((l) => l.dstId))

    // «예외» 표식 — 검증을 건너뛰고 옮긴 기록이 있는 카드
    const overrides = ids.length
      ? await this.prisma.activity.findMany({
          where: { issueId: { in: ids }, field: 'transition_override' },
          select: { issueId: true },
        })
      : []
    const overridden = new Set(overrides.map((o) => o.issueId).filter((x): x is string => !!x))

    const laneBy = swimlane ?? config?.swimlaneBy ?? 'epic'
    const laneKeyOf = (i: (typeof issues)[number]): string => {
      if (laneBy === 'assignee') return i.assigneeId ?? '__none__'
      if (laneBy === 'priority') return i.priority
      if (laneBy === 'none') return '__all__'
      return i.epicId ?? '__none__'
    }

    const grouped = new Map<string, typeof issues>()
    for (const i of issues) {
      const k = laneKeyOf(i)
      if (!grouped.has(k)) grouped.set(k, [])
      grouped.get(k)!.push(i)
    }

    // 레인 이름·진척 — 에픽 레인은 «12/30 (40%)» 처럼 에픽 전체 진척을 함께 말한다.
    // 이 스프린트에 담긴 것만 세면 에픽이 얼마나 남았는지를 알 수 없다.
    const laneIds = [...grouped.keys()].filter((k) => !k.startsWith('__'))
    const [epicRows, userRows] = await Promise.all([
      laneBy === 'epic' && laneIds.length
        ? this.prisma.issue.findMany({ where: { id: { in: laneIds } }, select: { id: true, title: true } })
        : Promise.resolve([]),
      laneBy === 'assignee' && laneIds.length
        ? this.prisma.user.findMany({ where: { id: { in: laneIds } }, select: { id: true, name: true } })
        : Promise.resolve([]),
    ])

    const epicProgress = new Map<string, { done: number; total: number }>()
    if (laneBy === 'epic' && laneIds.length) {
      const all = await this.prisma.issue.findMany({
        where: { projectId, epicId: { in: laneIds }, archived: false, level: { not: 'epic' } },
        select: { epicId: true, statusId: true },
      })
      for (const c of all) {
        if (!c.epicId) continue
        const cur = epicProgress.get(c.epicId) ?? { done: 0, total: 0 }
        cur.total += 1
        if (c.statusId && doneIds.includes(c.statusId)) cur.done += 1
        epicProgress.set(c.epicId, cur)
      }
    }

    const NONE_LABEL: Record<string, string> = { epic: '에픽 없음', assignee: '담당 없음', priority: '우선순위 없음', none: '전체' }
    const PRIORITY_KO: Record<string, string> = { highest: '최고', high: '높음', normal: '보통', low: '낮음', lowest: '최저' }

    const wipLimits = (config?.wipLimits as Record<string, number>) ?? {}
    const count: Record<string, number> = {}
    for (const i of issues) count[i.statusId ?? ''] = (count[i.statusId ?? ''] ?? 0) + 1

    const daysLeft = sprint
      ? Math.max(0, Math.ceil((sprint.endsOn.getTime() - Date.now()) / 86_400_000))
      : null

    return {
      sprint: sprint
        ? { id: sprint.id, name: sprint.name, goal: sprint.goal, state: sprint.state, daysLeft }
        : null,
      swimlaneBy: laneBy,
      total,
      filtered: issues.length,
      columns: statuses.map((s) => ({
        id: s.id,
        name: s.name,
        category: s.category,
        count: count[s.id] ?? 0,
        limit: wipLimits[s.id] ?? null,
      })),
      swimlanes: [...grouped.entries()].map(([key, cards]) => {
        const p = epicProgress.get(key)
        return {
          key,
          label: key.startsWith('__')
            ? NONE_LABEL[laneBy] ?? '없음'
            : laneBy === 'epic' ? epicRows.find((e) => e.id === key)?.title ?? '알 수 없는 에픽'
            : laneBy === 'assignee' ? userRows.find((u) => u.id === key)?.name ?? '알 수 없는 사람'
            : PRIORITY_KO[key] ?? key,
          progress: p && p.total > 0 ? { done: p.done, total: p.total, percent: Math.round((p.done / p.total) * 100) } : null,
          cards: cards.map((i) => ({
            id: i.id,
            key: i.key,
            title: i.title,
            type: i.typeKey,
            statusId: i.statusId ?? '',
            assigneeId: i.assigneeId,
            epicId: i.epicId,
            priority: i.priority,
            size: i.size,
            dueOn: i.dueOn ? i.dueOn.toISOString().slice(0, 10) : null,
            blocked: blocked.has(i.id),
            overridden: overridden.has(i.id),
            version: i.version,
          })),
        }
      }),
    }
  }

  async capacity(sprintId: string) {
    const sprint = await this.prisma.sprint.findUnique({ where: { id: sprintId } })
    if (!sprint) throw new NotFoundException({ code: 'target_gone', message: '스프린트를 찾을 수 없습니다.' })

    // 담긴 이슈 크기 합계
    const issues = await this.prisma.issue.findMany({
      where: { sprintId, archived: false },
      select: { size: true, statusId: true },
    })
    const totalSize = issues.reduce((sum, i) => sum + (i.size ?? 0), 0)
    const counted = issues.filter((i) => i.size !== null).length

    // 지난 N회 처리량
    const pastSprints = await this.prisma.sprint.findMany({
      where: { projectId: sprint.projectId, state: 'closed', startsOn: { lt: sprint.startsOn } },
      orderBy: { startsOn: 'desc' },
      take: 3,
      select: { id: true, name: true },
    })

    const pastThroughput: Array<{ sprint: string; count: number }> = []
    for (const ps of pastSprints) {
      const doneStatuses = await this.prisma.status.findMany({ where: { projectId: sprint.projectId, category: 'done' }, select: { id: true } })
      const doneCount = await this.prisma.issue.count({
        where: { sprintId: ps.id, statusId: { in: doneStatuses.map((s) => s.id) } },
      })
      pastThroughput.push({ sprint: ps.name, count: doneCount })
    }

    return {
      sprintId,
      totalSize,
      issueCount: issues.length,
      counted,
      pastThroughput,
      avgThroughput: pastThroughput.length > 0 ? Math.round(pastThroughput.reduce((s, t) => s + t.count, 0) / pastThroughput.length) : 0,
    }
  }

  /** `POST /api/backlog/reorder` — 백로그 순서 (드래그·메뉴 공통) */
  /**
   * `POST /api/backlog/reorder` — 사람이 정한 순서.
   *
   * **순위는 우선순위가 아니다.** 예전 구현은 순서 번호를 `priority` 에 적어
   * 「높음」을 `"3"` 으로 덮어썼다 — 백로그를 정렬하면 우선순위가 사라졌다.
   */
  async reorderBacklog(items: Array<{ id: string; order: number }>) {
    if (!Array.isArray(items) || items.length === 0) return { reordered: 0 }

    // 한 건이라도 사라졌으면 **전부 되돌린다.** 절반만 매겨진 순서는
    // 사용자가 본 순서와도, 이전 순서와도 다르다.
    await this.prisma.$transaction(
      items.map((item) => this.prisma.issue.update({ where: { id: item.id }, data: { rank: item.order } })),
    )
    return { reordered: items.length }
  }

  /** `GET /api/sprints/:id/issues` — 이 스프린트에 담긴 것. 순위 순. */
  async issues(sprintId: string) {
    const rows = await this.prisma.issue.findMany({
      where: { sprintId, archived: false, level: { not: 'epic' } },
      orderBy: [{ rank: 'asc' }, { key: 'asc' }],
      select: {
        id: true, key: true, title: true, typeKey: true, statusId: true,
        assigneeId: true, epicId: true, size: true, priority: true, rank: true, version: true,
      },
    })
    return rows
  }

  /** `GET /api/backlog` — 스프린트에 담기지 않은 것. 순위 순. */
  async backlog(projectId: string) {
    const rows = await this.prisma.issue.findMany({
      where: { projectId, sprintId: null, archived: false, level: { not: 'epic' } },
      orderBy: [{ rank: 'asc' }, { key: 'asc' }],
      select: {
        id: true, key: true, title: true, typeKey: true, statusId: true,
        assigneeId: true, epicId: true, size: true, priority: true, rank: true, version: true,
      },
    })
    return rows
  }

  /** `PATCH /api/sprints/:id` — 이름·목표·기간. */
  async update(sprintId: string, body: { name?: string; goal?: string; startsOn?: string; endsOn?: string }) {
    const sprint = await this.prisma.sprint.findUnique({ where: { id: sprintId } })
    if (!sprint) throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })

    const startsOn = body.startsOn ? new Date(body.startsOn) : sprint.startsOn
    const endsOn = body.endsOn ? new Date(body.endsOn) : sprint.endsOn
    if (endsOn < startsOn) {
      throw new UnprocessableEntityException({
        code: 'validation_failed',
        message: '종료일이 시작일보다 앞설 수 없습니다.',
        detail: '종료일이 시작일보다 앞설 수 없습니다.',
      })
    }
    return this.prisma.sprint.update({
      where: { id: sprintId },
      data: {
        ...(body.name !== undefined ? { name: body.name } : {}),
        ...(body.goal !== undefined ? { goal: body.goal } : {}),
        startsOn, endsOn,
        version: { increment: 1 },
      },
      select: { id: true, name: true, goal: true, state: true, version: true },
    })
  }

  /**
   * `DELETE /api/sprints/:id` — 스프린트 지우기.
   *
   * 담긴 이슈는 **지우지 않고 백로그로 돌려보낸다.** 스프린트를 지웠다고
   * 그 안의 일이 없어지는 것은 아니다. 진행 중인 스프린트는 지울 수 없다 —
   * 지금 굴러가는 판을 소리 없이 없애지 않는다.
   */
  async remove(sprintId: string) {
    const sprint = await this.prisma.sprint.findUnique({ where: { id: sprintId } })
    if (!sprint) throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })
    if (sprint.state === 'active') {
      throw new UnprocessableEntityException({
        code: 'validation_failed',
        message: '진행 중인 스프린트는 지울 수 없습니다. 먼저 닫으세요.',
        detail: '진행 중인 스프린트는 지울 수 없습니다. 먼저 닫으세요.',
      })
    }
    const moved = await this.prisma.issue.updateMany({ where: { sprintId }, data: { sprintId: null } })
    await this.prisma.sprint.delete({ where: { id: sprintId } })
    return { id: sprintId, movedToBacklog: moved.count }
  }

}
