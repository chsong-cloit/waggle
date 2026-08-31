import { Injectable, NotFoundException, ConflictException, UnprocessableEntityException } from '@nestjs/common'
import { ulid } from 'ulid'
import { PrismaService } from '../../prisma.service.js'

/**
 * 목록 한 줄 — 날짜는 **화면이 쓰는 모양(YYYY-MM-DD)** 으로 내보낸다.
 * Date 객체를 그대로 실으면 JSON 에서 시각까지 붙어 나가고, 화면은 그걸 잘라 쓰다가
 * 시간대만큼 하루 어긋난다(이슈 한 장은 이미 이렇게 자르고 있다).
 */
function toRow<T extends { dueOn: Date | null }>(row: T): Omit<T, 'dueOn'> & { dueOn: string | null } {
  return { ...row, dueOn: row.dueOn ? row.dueOn.toISOString().slice(0, 10) : null }
}

/** 계획 목록의 줄이 들고 오는 칸. 백로그와 스프린트가 **같은 줄**을 그린다. */
const PLANNING_SELECT = {
  id: true, projectId: true, key: true, title: true, typeKey: true, level: true, statusId: true,
  assigneeId: true, epicId: true, parentId: true, size: true, priority: true,
  dueOn: true, rank: true, version: true,
} as const

/**
 * 계획 목록이 세는 것은 **이슈 단계**다 — 하위 이슈는 부모 줄 안에서 센다.
 *
 * 자식이 부모와 나란히 서면 「부모는 스프린트에 있는데 자식은 백로그에 있는」 줄이 생기고,
 * 크기 합계는 같은 일을 두 번 센다. 계층이 목록에서 평평해지면 무엇이 무엇의 일부인지 읽을 수 없다.
 *
 * 접는 것은 **부모가 살아 있을 때뿐이다.** 부모가 없거나(떼어냄) 부모가 보관된 하위 이슈는
 * 그대로 선다 — 접어 둔 부모가 사라지면 자식은 어느 목록에도 안 뜨고, 그건 일이 사라진 것이다.
 */
const PLANNING_ROWS = {
  archived: false,
  level: { not: 'epic' },
  NOT: { level: 'subtask', parent: { is: { archived: false } } },
}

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

  /**
   * 「아직 안 끝난 것」의 기준 **한 벌**. 미리보기와 실제 닫기가 같은 것을 봐야 한다.
   *
   * 예전에는 두 벌이었다 — 미리보기는 `statusId: null` 을 포함했고, 닫기는 `notIn` 만
   * 썼다. SQL 에서 `NOT IN` 은 NULL 을 통과시키지 않는다. 그래서 상태 없는 이슈는
   * 「어디로 보낼까요」를 **묻고 답까지 받아 놓고도 옮기지 않았다.** 닫힌 스프린트에
   * 그대로 남았고, 닫힌 스프린트는 계획 화면에 안 나오니 손이 닿지 않는 곳이 됐다.
   */
  private async openWhere(projectId: string, sprintId: string) {
    const doneIds = (
      await this.prisma.status.findMany({ where: { projectId, category: 'done' }, select: { id: true } })
    ).map((s) => s.id)
    return { sprintId, archived: false, OR: [{ statusId: null }, { statusId: { notIn: doneIds } }] }
  }

  /**
   * `GET /api/sprints/:id/incomplete` — 닫기 전에 «어디로 보낼지» 정할 대상.
   * 닫고 나서 어디로 갔는지 찾게 하지 않는다 — 먼저 보여 주고 고르게 한다(시안 Board7).
   */
  async incomplete(sprintId: string) {
    const sprint = await this.prisma.sprint.findUnique({ where: { id: sprintId }, select: { projectId: true } })
    if (!sprint) throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })

    return this.prisma.issue.findMany({
      where: await this.openWhere(sprint.projectId, sprintId),
      select: { id: true, key: true, title: true, statusId: true },
      orderBy: { key: 'asc' },
    })
  }

  /**
   * `POST /api/sprints/:id/close` — 닫기 (이월 처리).
   *
   * **행선지를 다 정하고 나서 움직인다.** 옮기다 말고 막히면 「일부만 빠져나간 채
   * 아직 안 닫힌 스프린트」가 남는다 — 그건 사람이 손으로 되돌릴 수 없는 상태다.
   */
  async close(sprintId: string, body: {
    carryOver: 'sprint' | 'backlog'
    targetSprintId?: string
    /** 한 건씩 정한 행선지. 있으면 이쪽이 이긴다 — 사람이 개별로 고른 것을 일괄이 덮지 않는다. */
    moves?: Array<{ issueId: string; to: 'backlog' | 'sprint'; targetSprintId?: string }>
  }) {
    const sprint = await this.prisma.sprint.findUnique({ where: { id: sprintId } })
    if (!sprint) throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })

    const incomplete = await this.prisma.issue.findMany({
      where: await this.openWhere(sprint.projectId, sprintId),
      select: { id: true },
    })

    const decided = new Map((body.moves ?? []).map((m) => [m.issueId, m]))
    const targets = new Map<string, string | null>()
    for (const issue of incomplete) {
      const m = decided.get(issue.id)
      const toSprint = m ? m.to === 'sprint' : body.carryOver === 'sprint'
      if (!toSprint) {
        targets.set(issue.id, null)
        continue
      }
      // 「다음 스프린트로」라고 해 놓고 그 스프린트가 없으면 **말없이 백로그로 보내지 않는다.**
      const to = m?.targetSprintId ?? body.targetSprintId ?? null
      if (!to) {
        throw new UnprocessableEntityException({ code: 'invalid', message: '옮길 스프린트를 고르지 않았습니다.' })
      }
      targets.set(issue.id, to)
    }

    // 옮길 곳이 **담을 수 있는 곳**인지 먼저 본다. 닫힌 스프린트로 보내면
    // 계획 화면에 안 나오는 자리에 두는 것이라 방금 고친 그 함정에 다시 빠진다.
    const targetIds = [...new Set([...targets.values()].filter((v): v is string => v !== null))]
    if (targetIds.length > 0) {
      const usable = await this.prisma.sprint.findMany({
        where: { id: { in: targetIds }, projectId: sprint.projectId, state: { not: 'closed' } },
        select: { id: true },
      })
      if (usable.length !== targetIds.length) {
        throw new UnprocessableEntityException({
          code: 'invalid',
          message: '옮길 수 없는 스프린트가 섞여 있습니다. 진행 중이거나 계획 중인 스프린트로만 보낼 수 있습니다.',
        })
      }
    }

    // 옮기기와 닫기는 한 덩어리다 — 둘 중 하나만 남으면 어느 쪽도 사실이 아니다.
    await this.prisma.$transaction([
      ...[...targets].map(([issueId, to]) =>
        this.prisma.issue.update({ where: { id: issueId }, data: { sprintId: to, version: { increment: 1 } } }),
      ),
      this.prisma.sprint.update({
        where: { id: sprintId },
        data: { state: 'closed', closedAt: new Date(), version: { increment: 1 } },
      }),
    ])

    return { carried: targets.size }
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

  /**
   * `GET /api/sprints/:id/capacity` — **전부 포인트**로 잰다.
   *
   * 「이번 담긴 포인트」와 「지난에 끝낸 포인트」를 나란히 놓는다. 예전에는 이번은
   * 크기 합, 지난은 «완료 건수»여서 13 과 17 이 서로 다른 단위로 붙어 있었다 —
   * 나란히 놓은 것끼리 단위가 다르면 그건 비교가 아니라 거짓말이다.
   *
   * 지난 것을 고르는 기준도 **닫은 순서**다. 시작일로 잘라내던 예전 조건은
   * 같은 날 시작한 스프린트를 방금 닫아도 목록에서 빠뜨렸다.
   */
  async capacity(sprintId: string) {
    const sprint = await this.prisma.sprint.findUnique({ where: { id: sprintId } })
    if (!sprint) throw new NotFoundException({ code: 'target_gone', message: '스프린트를 찾을 수 없습니다.' })

    // 담긴 포인트 합계. **목록과 같은 규칙으로 센다** — 화면이 더한 합계와 막대가
    // 다르면 어느 쪽이 맞는지 알 수 없다(하위 이슈를 두 번 세던 자리다).
    const issues = await this.prisma.issue.findMany({
      where: { sprintId, ...PLANNING_ROWS },
      select: { size: true },
    })
    const totalSize = issues.reduce((sum, i) => sum + (i.size ?? 0), 0)
    const counted = issues.filter((i) => i.size !== null).length

    // 지난 N회 — **닫은 차례**로. 방금 닫은 것이 맨 앞이다.
    const pastSprints = await this.prisma.sprint.findMany({
      where: { projectId: sprint.projectId, state: 'closed', id: { not: sprintId } },
      orderBy: [{ closedAt: { sort: 'desc', nulls: 'last' } }, { endsOn: 'desc' }],
      take: 3,
      select: { id: true, name: true },
    })

    const doneIds = (
      await this.prisma.status.findMany({
        where: { projectId: sprint.projectId, category: 'done' },
        select: { id: true },
      })
    ).map((s) => s.id)

    // 끝낸 것의 **포인트 합**. 크기가 없는 이슈는 0으로 들어간다 —
    // 지어내지 않고, 대신 `unsized` 로 몇 건이 빠졌는지 같이 말한다.
    const pastThroughput: Array<{ sprint: string; points: number; count: number; unsized: number }> = []
    for (const ps of pastSprints) {
      const done = doneIds.length
        ? await this.prisma.issue.findMany({
            // 이번과 지난이 **같은 규칙으로** 세어져야 나란히 놓을 수 있다
            where: { sprintId: ps.id, statusId: { in: doneIds }, ...PLANNING_ROWS },
            select: { size: true },
          })
        : []
      pastThroughput.push({
        sprint: ps.name,
        points: done.reduce((sum, i) => sum + (i.size ?? 0), 0),
        count: done.length,
        unsized: done.filter((i) => i.size === null).length,
      })
    }

    return {
      sprintId,
      totalSize,
      issueCount: issues.length,
      counted,
      pastThroughput,
      avgThroughput:
        pastThroughput.length > 0
          ? Math.round(pastThroughput.reduce((s, t) => s + t.points, 0) / pastThroughput.length)
          : 0,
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
      where: { sprintId, ...PLANNING_ROWS },
      orderBy: [{ rank: 'asc' }, { key: 'asc' }],
      select: PLANNING_SELECT,
    })
    return this.withChildren(rows)
  }

  /** `GET /api/backlog` — 스프린트에 담기지 않은 것. 순위 순. */
  async backlog(projectId: string) {
    const rows = await this.prisma.issue.findMany({
      where: { projectId, sprintId: null, ...PLANNING_ROWS },
      orderBy: [{ rank: 'asc' }, { key: 'asc' }],
      select: PLANNING_SELECT,
    })
    return this.withChildren(rows)
  }

  /**
   * 줄마다 «하위 몇 / 몇»을 붙인다.
   *
   * 하위 이슈를 목록에서 뺐으면 **그 자리에 있다는 사실은 남겨야** 한다 — 안 그러면
   * 하위가 딸린 줄과 없는 줄이 똑같아 보이고, 빠진 일이 어디로 갔는지 알 수 없다.
   */
  private async withChildren<T extends { id: string; projectId: string }>(rows: T[]) {
    if (rows.length === 0) return []
    const parentIds = rows.map((r) => r.id)
    const kids = await this.prisma.issue.findMany({
      where: { parentId: { in: parentIds }, archived: false },
      select: { parentId: true, statusId: true },
    })
    const doneIds = new Set(
      kids.length
        ? (await this.prisma.status.findMany({
            where: { projectId: rows[0].projectId, category: 'done' },
            select: { id: true },
          })).map((s) => s.id)
        : [],
    )
    const byParent = new Map<string, { total: number; done: number }>()
    for (const k of kids) {
      if (!k.parentId) continue
      const cur = byParent.get(k.parentId) ?? { total: 0, done: 0 }
      cur.total += 1
      if (k.statusId && doneIds.has(k.statusId)) cur.done += 1
      byParent.set(k.parentId, cur)
    }
    return rows.map((r) => ({ ...toRow(r as any), children: byParent.get(r.id) ?? { total: 0, done: 0 } }))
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
