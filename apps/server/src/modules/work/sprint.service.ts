import { Injectable, NotFoundException, ConflictException } from '@nestjs/common'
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
  async close(sprintId: string, body: { carryOver: 'sprint' | 'backlog'; targetSprintId?: string }) {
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

    if (body.carryOver === 'sprint' && body.targetSprintId) {
      await this.prisma.issue.updateMany({
        where: { id: { in: incomplete.map((i) => i.id) } },
        data: { sprintId: body.targetSprintId },
      })
    } else {
      // backlog — sprintId 제거
      await this.prisma.issue.updateMany({
        where: { id: { in: incomplete.map((i) => i.id) } },
        data: { sprintId: null },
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
  async board(projectId: string, sprintId: string, swimlane?: string, filters?: Record<string, unknown>) {
    // 열은 상태 정의에서 온다
    const statuses = await this.prisma.status.findMany({
      where: { projectId },
      orderBy: { order: 'asc' },
    })

    const where: Record<string, unknown> = {
      projectId,
      sprintId,
      archived: false,
      level: { not: 'epic' },
      ...(filters ?? {}),
    }

    const issues = await this.prisma.issue.findMany({ where: where as any })

    // 스윔레인 그룹핑
    const swimlaneField = swimlane ?? 'assigneeId'
    const grouped: Record<string, Array<{ id: string; key: string; title: string; statusId: string; assigneeId: string | null; size: number | null; priority: string }>> = {}

    for (const issue of issues) {
      const lane = String((issue as any)[swimlaneField] ?? 'unassigned')
      if (!grouped[lane]) grouped[lane] = []
      grouped[lane].push({
        id: issue.id,
        key: issue.key,
        title: issue.title,
        statusId: issue.statusId ?? '',
        assigneeId: issue.assigneeId,
        size: issue.size,
        priority: issue.priority,
      })
    }

    // WIP 확인 — 상태별 카드 수
    const wipMap: Record<string, number> = {}
    for (const issue of issues) {
      const sid = issue.statusId ?? ''
      wipMap[sid] = (wipMap[sid] ?? 0) + 1
    }

    return {
      columns: statuses.map((s) => ({
        id: s.id,
        name: s.name,
        category: s.category,
        wip: wipMap[s.id] ?? 0,
      })),
      swimlanes: Object.entries(grouped).map(([lane, cards]) => ({
        lane,
        cards,
      })),
    }
  }

  // ===== P8: 스프린트 추가 =====

  /** `GET /api/sprints/:id/capacity` — 용량 (담긴 크기 + 지난 N회 처리량) */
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
  async reorderBacklog(items: Array<{ id: string; order: number }>) {
    // 일괄 업데이트 — order 필드가 없으므로 priority로 대체
    for (const item of items) {
      await this.prisma.issue.update({
        where: { id: item.id },
        data: { priority: String(item.order) },
      })
    }
    return { reordered: items.length }
  }

}
