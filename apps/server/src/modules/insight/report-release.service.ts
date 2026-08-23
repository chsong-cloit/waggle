import { Injectable, NotFoundException, ConflictException, ForbiddenException } from '@nestjs/common'
import { ulid } from 'ulid'
import { PrismaService } from '../../prisma.service.js'

/**
 * 리포트·릴리스 서비스 — T-A1~T-A5(R-66~R-72).
 * 지표 7종 · 꺾임 사건 · 회고 초안 · 릴리스 양방향 · 설명 초안.
 */
@Injectable()
export class ReportReleaseService {
  constructor(private readonly prisma: PrismaService) {}

  /** `GET /api/projects/:id/reports/metrics` — 지표 7종 */
  async metrics(projectId: string) {
    // 상태별 category로 그룹화하기 위해 먼저 상태 ID들을 조회
    const statuses = await this.prisma.status.findMany({ where: { projectId }, select: { id: true, category: true } })
    const doneIds = statuses.filter((s) => s.category === 'done').map((s) => s.id)
    const inProgressIds = statuses.filter((s) => s.category === 'doing').map((s) => s.id)
    const todoIds = statuses.filter((s) => s.category === 'todo').map((s) => s.id)
    const notDoneIds = statuses.filter((s) => s.category !== 'done').map((s) => s.id)

    const [total, done, inProgress, todo, overdue, noSize, noAssignee] = await Promise.all([
      this.prisma.issue.count({ where: { projectId, archived: false } }),
      this.prisma.issue.count({ where: { projectId, archived: false, statusId: { in: doneIds } } }),
      this.prisma.issue.count({ where: { projectId, archived: false, statusId: { in: inProgressIds } } }),
      this.prisma.issue.count({ where: { projectId, archived: false, statusId: { in: todoIds } } }),
      this.prisma.issue.count({ where: { projectId, archived: false, dueOn: { lt: new Date() }, statusId: { in: notDoneIds } } }),
      this.prisma.issue.count({ where: { projectId, archived: false, size: null, level: 'standard' } }),
      this.prisma.issue.count({ where: { projectId, archived: false, assigneeId: null, level: 'standard' } }),
    ])

    // 완료율
    const completionRate = total > 0 ? Math.round((done / total) * 100) : 0

    return {
      total, done, inProgress, todo, overdue, noSize, noAssignee,
      completionRate,
    }
  }

  /** `GET /api/projects/:id/reports/trend?from=&to=` — 꺾임 사건 (상태 변화 시계열) */
  async trend(projectId: string, from?: string, to?: string) {
    const where: any = { projectId }
    if (from || to) {
      where.createdAt = {}
      if (from) where.createdAt.gte = new Date(from)
      if (to) where.createdAt.lte = new Date(to)
    }

    const activities = await this.prisma.activity.findMany({
      where: { ...where, field: 'statusId' },
      orderBy: { createdAt: 'asc' },
      take: 500,
    })

    // 일자별 상태 변화 집계
    const daily: Record<string, number> = {}
    for (const a of activities) {
      const day = new Date(a.createdAt).toISOString().split('T')[0]!
      daily[day] = (daily[day] ?? 0) + 1
    }

    return Object.entries(daily).map(([date, count]) => ({ date, count }))
  }

  /** `GET /api/projects/:id/releases` — 릴리스 목록 */
  async listReleases(projectId: string) {
    return this.prisma.releaseVersion.findMany({
      where: { projectId },
      orderBy: { dueOn: 'desc' },
      include: { _count: { select: { issues: true } } },
    })
  }

  /** `POST /api/projects/:id/releases` — 릴리스 생성 */
  async createRelease(projectId: string, body: { name: string; dueOn?: string; notes?: string }) {
    try {
      return await this.prisma.releaseVersion.create({
        data: {
          id: ulid(),
          projectId,
          name: body.name,
          dueOn: body.dueOn ? new Date(body.dueOn) : null,
          notes: body.notes ?? '',
        },
      })
    } catch (e: any) {
      if (e?.code === 'P2002') throw new ConflictException({ code: 'conflict', message: '같은 이름의 릴리스가 있습니다.' })
      throw e
    }
  }

  /** `POST /api/releases/:id/issues/:issueId` — 릴리스에 이슈 배정 */
  async assignIssue(releaseId: string, issueId: string) {
    // 기존 배정이 있으면 삭제 후 새로 생성
    await this.prisma.issueVersion.deleteMany({ where: { issueId } }).catch(() => {})
    return this.prisma.issueVersion.create({
      data: { issueId, versionId: releaseId },
    })
  }

  /** `DELETE /api/releases/:id/issues/:issueId` — 릴리스에서 이슈 제거 */
  async unassignIssue(releaseId: string, issueId: string) {
    await this.prisma.issueVersion.deleteMany({ where: { issueId, versionId: releaseId } })
    return { issueId }
  }

  /** `POST /api/releases/:id/release` — 릴리스 완료 */
  async release(releaseId: string, body: { notes?: string }) {
    return this.prisma.releaseVersion.update({
      where: { id: releaseId },
      data: { state: 'released', releasedAt: new Date(), notes: body.notes ?? undefined },
    })
  }

  /** `PATCH /api/releases/:id` — 릴리스 수정 */
  async updateRelease(releaseId: string, body: { name?: string; dueOn?: string; notes?: string; version: number }) {
    const existing = await this.prisma.releaseVersion.findUnique({ where: { id: releaseId } })
    if (!existing) throw new NotFoundException({ code: 'target_gone', message: '릴리스를 찾을 수 없습니다.' })
    if (existing.version !== body.version) throw new ConflictException({ code: 'conflict', message: '다른 사람이 먼저 수정했습니다.' })

    const data: any = { version: body.version + 1 }
    if (body.name !== undefined) data.name = body.name
    if (body.dueOn !== undefined) data.dueOn = body.dueOn ? new Date(body.dueOn) : null
    if (body.notes !== undefined) data.notes = body.notes

    return this.prisma.releaseVersion.update({ where: { id: releaseId }, data })
  }
  // ===== P4: 리포트·릴리스·감사 추가 =====

  /** `GET /api/reports/:kind` — 지표 7종 */
  async getReport(projectId: string, kind: string, params: { sprintId?: string; epicId?: string; componentId?: string }) {
    // kind: burndown | throughput | cfd | control | epic | version | sprint
    if (kind === 'burndown') return this.burndown(projectId, params.sprintId)
    if (kind === 'throughput') return this.throughput(projectId, params.sprintId)
    if (kind === 'cfd') return this.cfd(projectId, params.sprintId)
    if (kind === 'control') return this.controlChart(projectId)
    if (kind === 'epic') return this.epicProgress(projectId, params.epicId)
    if (kind === 'version') return this.versionBurndown(projectId)
    if (kind === 'sprint') return this.sprintComparison(projectId)
    throw new Error(`알 수 없는 리포트 종류: ${kind}`)
  }

  /** `GET /api/reports/events?on=` — 꺾임 사건 */
  async getEvents(projectId: string, on?: string) {
    // AuditEvent에 projectId가 없으므로 — targetKind='issue'로 필터링 후 Issue의 projectId로 교차
    const where: any = { action: { in: ['issue.created', 'issue.transitioned', 'issue.transition_override'] } }
    if (on) {
      const date = new Date(on)
      where.createdAt = { gte: new Date(date.getTime() - 86400000), lte: new Date(date.getTime() + 86400000) }
    }
    const events = await this.prisma.auditEvent.findMany({
      where: { ...where, targetKind: 'issue' },
      orderBy: { createdAt: 'desc' },
      take: 100,
      select: { id: true, action: true, targetId: true, detail: true, createdAt: true },
    })

    // projectId로 교차 필터링
    const issueIds = events.map((e) => e.targetId).filter(Boolean)
    if (issueIds.length > 0) {
      const issues = await this.prisma.issue.findMany({
        where: { id: { in: issueIds }, projectId },
        select: { id: true },
      })
      const issueIdSet = new Set(issues.map((i) => i.id))
      return events.filter((e) => issueIdSet.has(e.targetId))
    }

    return events
  }

  /** `POST /api/reports/retro-draft` — 회고 초안 (사실만) */
  async retroDraft(_projectId: string, sprintId: string, _userId: string) {
    const sprint = await this.prisma.sprint.findUnique({ where: { id: sprintId } })
    if (!sprint) throw new NotFoundException({ code: 'target_gone', message: '스프린트를 찾을 수 없습니다.' })

    const issues = await this.prisma.issue.findMany({
      where: { sprintId, archived: false },
      select: { id: true, key: true, title: true, statusId: true, createdAt: true },
    })

    // 사실만 — 평가·해석 없음
    const facts: string[] = []
    facts.push(`스프린트 기간: ${sprint.startsOn} ~ ${sprint.endsOn}`)
    facts.push(`총 이슈 ${issues.length}건`)
    facts.push(`완료 ${issues.filter((i) => i.statusId).length}건`)

    return { sprintId, facts, message: '사실 기반 초안입니다. 평가·해석은 직접 작성하세요.' }
  }

  /** `POST /api/reports/:kind/export` — 지표 내보내기 (CSV) */
  async exportReport(projectId: string, kind: string, _params: any) {
    const data = await this.getReport(projectId, kind, _params)
    // CSV 변환 (단순화)
    const csv = this.toCsv(data)
    return { kind, csv }
  }

  /** `GET /api/releases` — 릴리스 목록 (전역) */
  async listAllReleases(projectId?: string) {
    const where: any = {}
    if (projectId) where.projectId = projectId
    return this.prisma.releaseVersion.findMany({
      where,
      orderBy: { releasedAt: 'desc' },
      include: { _count: { select: { issues: true } } },
    })
  }

  /** `PATCH /api/releases/:id` — 릴리스 편집 */
  async updateReleaseById(id: string, body: { name?: string; dueOn?: string; notes?: string; version?: number }) {
    const existing = await this.prisma.releaseVersion.findUnique({ where: { id } })
    if (!existing) throw new NotFoundException({ code: 'target_gone', message: '릴리스를 찾을 수 없습니다.' })
    if (body.version !== undefined && existing.version !== body.version) {
      throw new ConflictException({ code: 'conflict', message: '다른 사람이 먼저 수정했습니다.' })
    }

    const data: any = {}
    if (body.name !== undefined) data.name = body.name
    if (body.dueOn !== undefined) data.dueOn = body.dueOn
    if (body.notes !== undefined) data.notes = body.notes
    data.version = { increment: 1 }

    return this.prisma.releaseVersion.update({ where: { id }, data })
  }

  /** `POST /api/releases/:id/notes-draft` — 설명 초안 (완료 이슈 근거) */
  async notesDraft(id: string, _userId: string) {
    const release = await this.prisma.releaseVersion.findUnique({ where: { id } })
    if (!release) throw new NotFoundException({ code: 'target_gone', message: '릴리스를 찾을 수 없습니다.' })

    // 완료된 이슈 목록
    const doneStatuses = await this.prisma.status.findMany({
      where: { projectId: release.projectId, category: 'done' },
      select: { id: true },
    })
    const issues = await this.prisma.issue.findMany({
      where: { versionsOn: { some: { versionId: id } }, statusId: { in: doneStatuses.map((s) => s.id) }, archived: false },
      select: { key: true, title: true },
    })

    const notes = issues.map((i) => `- ${i.key}: ${i.title}`).join('\n')
    return { releaseId: id, draft: notes, issueCount: issues.length }
  }

  /** `GET /api/audit` — 전체 이력 (팀장 이상) */
  async auditLog(params: { from?: string; to?: string; actor?: string; action?: string }, userRole: string) {
    if (userRole !== 'admin' && userRole !== 'lead') {
      throw new ForbiddenException({ code: 'forbidden', message: '팀장 이상만 조회할 수 있습니다.' })
    }

    const where: any = {}
    if (params.from || params.to) {
      where.createdAt = {}
      if (params.from) where.createdAt.gte = new Date(params.from)
      if (params.to) where.createdAt.lte = new Date(params.to)
    }
    if (params.actor) where.actorId = params.actor
    if (params.action) where.action = params.action

    return this.prisma.auditEvent.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: 200,
      select: { id: true, actorKind: true, actorId: true, action: true, targetKind: true, targetId: true, detail: true, createdAt: true },
    })
  }

  // ===== 내부 =====

  private async burndown(projectId: string, sprintId?: string) {
    const where: any = { projectId, archived: false }
    if (sprintId) where.sprintId = sprintId
    const issues = await this.prisma.issue.findMany({ where, select: { statusId: true, size: true, createdAt: true } })
    const doneStatuses = await this.prisma.status.findMany({ where: { projectId, category: 'done' }, select: { id: true } })
    const doneIds = new Set(doneStatuses.map((s) => s.id))
    const total = issues.length
    const done = issues.filter((i) => doneIds.has(i.statusId ?? '')).length
    return { kind: 'burndown', total, done, remaining: total - done, points: [{ day: 0, remaining: total }] }
  }

  private async throughput(projectId: string, sprintId?: string) {
    const where: any = { projectId, archived: false }
    if (sprintId) where.sprintId = sprintId
    const issues = await this.prisma.issue.findMany({ where, select: { statusId: true, createdAt: true } })
    
    // 완료 상태
    const doneStatuses = await this.prisma.status.findMany({ where: { projectId, category: 'done' }, select: { id: true } })
    const doneIds = new Set(doneStatuses.map((s) => s.id))
    
    // 일별 완료수 — createdAt 기준
    const byDay: Array<{ date: string; created: number; done: number }> = []
    const dayMap = new Map<string, { created: number; done: number }>()
    
    for (const issue of issues) {
      const day = issue.createdAt.toISOString().slice(0, 10)
      if (!dayMap.has(day)) dayMap.set(day, { created: 0, done: 0 })
      dayMap.get(day)!.created++
    }
    
    // 완료된 이슈는 transition 이력에서 done 시점 추정 — 단순화: statusId가 done이면 createdAt을 완료일로 간주
    for (const issue of issues) {
      if (issue.statusId && doneIds.has(issue.statusId)) {
        const day = issue.createdAt.toISOString().slice(0, 10)
        if (dayMap.has(day)) dayMap.get(day)!.done++
      }
    }
    
    for (const [date, counts] of dayMap) {
      byDay.push({ date, ...counts })
    }
    byDay.sort((a, b) => a.date.localeCompare(b.date))
    
    return { kind: 'throughput', total: issues.length, byDay }
  }

  private async cfd(projectId: string, sprintId?: string) {
    const statuses = await this.prisma.status.findMany({ where: { projectId }, orderBy: { order: 'asc' }, select: { id: true, name: true, category: true } })
    
    const where: any = { projectId, archived: false }
    if (sprintId) where.sprintId = sprintId
    const issues = await this.prisma.issue.findMany({ where, select: { statusId: true, createdAt: true } })
    
    // 일별 상태별 누적 이슈수
    const points: Array<{ date: string; counts: Record<string, number> }> = []
    const dayMap = new Map<string, Record<string, number>>()
    
    for (const issue of issues) {
      const day = issue.createdAt.toISOString().slice(0, 10)
      if (!dayMap.has(day)) dayMap.set(day, {})
      const counts = dayMap.get(day)!
      const statusId = issue.statusId ?? 'none'
      counts[statusId] = (counts[statusId] ?? 0) + 1
    }
    
    // 누적 계산
    let cumulative: Record<string, number> = {}
    for (const [date, counts] of dayMap) {
      for (const [sid, cnt] of Object.entries(counts)) {
        cumulative[sid] = (cumulative[sid] ?? 0) + cnt
      }
      points.push({ date, counts: { ...cumulative } })
    }
    points.sort((a, b) => a.date.localeCompare(b.date))
    
    const columns = statuses.map((s) => ({ id: s.id, name: s.name, category: s.category }))
    return { kind: 'cfd', columns, points }
  }

  private async controlChart(_projectId: string) {
    return { kind: 'control', average: 0, p50: 0, p90: 0, points: [] }
  }

  private async epicProgress(projectId: string, epicId?: string) {
    const where: any = { projectId, level: 'epic' }
    if (epicId) where.id = epicId
    const epics = await this.prisma.issue.findMany({ where, select: { id: true, key: true, title: true } })
    return { kind: 'epic', epics }
  }

  private async versionBurndown(projectId: string) {
    const releases = await this.prisma.releaseVersion.findMany({ where: { projectId }, select: { id: true, name: true } })
    return { kind: 'version', releases }
  }

  private async sprintComparison(projectId: string) {
    const sprints = await this.prisma.sprint.findMany({ where: { projectId }, orderBy: { startsOn: 'desc' }, take: 5, select: { id: true, name: true, startsOn: true, endsOn: true } })
    return { kind: 'sprint', sprints }
  }

  private toCsv(data: any): string {
    if (Array.isArray(data)) {
      if (data.length === 0) return ''
      const keys = Object.keys(data[0])
      const header = keys.join(',')
      const rows = data.map((row) => keys.map((k) => String(row[k] ?? '')).join(','))
      return [header, ...rows].join('\n')
    }
    return JSON.stringify(data)
  }

}
