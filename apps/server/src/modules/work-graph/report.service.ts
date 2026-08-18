import { Injectable, NotFoundException } from '@nestjs/common'
import type {
  BurndownPoint,
  CumulativeFlowPoint,
  Principal,
  VelocityEntry,
} from '@waggle/contracts'
import { PrismaService } from '../../prisma.service.js'
import { ProjectService } from './project.service.js'

/**
 * 리포트 (FR-33) — 번다운·벨로시티·누적 흐름도.
 *
 * 스프린트 진행 상황과 팀 벨로시티를 시각화한다. 데이터는 Prisma 에서 직접
 * 조회하여 클라이언트가 그릴 수 있는 포인트 배열로 반환한다.
 *
 * 번다운은 스프린트별로, 벨로시티는 종료된 스프린트 기준으로,
 * 누적 흐름도는 최근 90일간의 상태별 항목 수를 제공한다.
 */
@Injectable()
export class ReportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectService,
  ) {}

  /* ── 번다운 ───────────────────────────────────────────── */

  /**
   * 번다운 — 스프린트별 남은 포인트 추이.
   * 스프린트 시작일부터 종료일까지 일자별로 remaining points 를 계산한다.
   * 항목이 done 으로 바뀐 시점(updatedAt)에 포인트가 소진된 것으로 본다.
   */
  async burndown(
    projectId: string,
    sprintId: string,
    viewer: Principal,
  ): Promise<BurndownPoint[]> {
    await this.projects.assertMember(projectId, viewer.id)
    const sprint = await this.prisma.sprint.findUnique({ where: { id: sprintId } })
    if (!sprint || sprint.projectId !== projectId) {
      throw new NotFoundException('스프린트를 찾을 수 없습니다')
    }

    const items = await this.prisma.workItem.findMany({
      where: { sprintId, draft: false },
      select: { id: true, points: true, status: true, updatedAt: true },
    })
    const totalPoints = items.reduce((sum, i) => sum + (i.points ?? 0), 0)

    const start = sprint.startsOn ?? new Date()
    const end = sprint.endsOn ?? new Date()
    const days = this.dateRange(new Date(start), new Date(end))

    const points: BurndownPoint[] = []
    for (const day of days) {
      const dayEnd = new Date(day)
      dayEnd.setHours(23, 59, 59, 999)
      let completed = 0
      for (const item of items) {
        if (item.status === 'done' && item.updatedAt <= dayEnd) {
          completed += item.points ?? 0
        }
      }
      points.push({
        date: day.toISOString().slice(0, 10),
        totalPoints,
        remainingPoints: totalPoints - completed,
      })
    }
    return points
  }

  /* ── 벨로시티 ─────────────────────────────────────────── */

  /** 벨로시티 — 종료된 스프린트별 완료 포인트. 최근 20개 스프린트. */
  async velocity(projectId: string, viewer: Principal): Promise<VelocityEntry[]> {
    await this.projects.assertMember(projectId, viewer.id)
    const sprints = await this.prisma.sprint.findMany({
      where: { projectId, state: 'closed' },
      orderBy: { createdAt: 'desc' },
      take: 20,
    })

    const entries: VelocityEntry[] = []
    for (const sprint of sprints) {
      const items = await this.prisma.workItem.findMany({
        where: { sprintId: sprint.id, draft: false },
        select: { points: true, status: true },
      })
      const committedPoints = items.reduce((sum, i) => sum + (i.points ?? 0), 0)
      const completedPoints = items
        .filter((i) => i.status === 'done')
        .reduce((sum, i) => sum + (i.points ?? 0), 0)
      entries.push({
        sprintId: sprint.id,
        sprintName: sprint.name,
        committedPoints,
        completedPoints,
      })
    }
    return entries
  }

  /* ── 누적 흐름도 ──────────────────────────────────────── */

  /**
   * 누적 흐름도 — 일자별 상태별 항목 수.
   * 최근 90일간의 데이터를 반환한다. updatedAt 기준으로 해당 날짜의 상태를 추정한다.
   */
  async cumulativeFlow(
    projectId: string,
    viewer: Principal,
  ): Promise<CumulativeFlowPoint[]> {
    await this.projects.assertMember(projectId, viewer.id)
    const items = await this.prisma.workItem.findMany({
      where: { projectId, draft: false },
      select: { id: true, status: true, createdAt: true, updatedAt: true },
    })

    const today = new Date()
    const startDate = new Date(today)
    startDate.setDate(startDate.getDate() - 90)
    const days = this.dateRange(startDate, today)

    const points: CumulativeFlowPoint[] = []
    for (const day of days) {
      const dayEnd = new Date(day)
      dayEnd.setHours(23, 59, 59, 999)
      let backlog = 0
      let inProgress = 0
      let review = 0
      let done = 0
      for (const item of items) {
        if (item.createdAt > dayEnd) continue // 아직 생성되지 않은 항목
        if (item.updatedAt <= dayEnd) {
          switch (item.status) {
            case 'backlog':
              backlog++
              break
            case 'in_progress':
              inProgress++
              break
            case 'review':
              review++
              break
            case 'done':
              done++
              break
          }
        }
      }
      points.push({
        date: day.toISOString().slice(0, 10),
        backlog,
        inProgress,
        review,
        done,
      })
    }
    return points
  }

  /* ── 유틸 ──────────────────────────────────────────────── */

  /** 두 날짜 사이의 일자 배열을 생성한다 (양끝 포함). */
  private dateRange(start: Date, end: Date): Date[] {
    const days: Date[] = []
    const current = new Date(start)
    current.setHours(0, 0, 0, 0)
    const endDay = new Date(end)
    endDay.setHours(0, 0, 0, 0)
    while (current <= endDay) {
      days.push(new Date(current))
      current.setDate(current.getDate() + 1)
    }
    return days
  }
}
