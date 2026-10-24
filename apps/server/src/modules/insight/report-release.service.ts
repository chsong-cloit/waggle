import { BadRequestException, Injectable, NotFoundException, ConflictException, ForbiddenException, UnprocessableEntityException } from '@nestjs/common'
import { ulid } from 'ulid'
import { PrismaService } from '../../prisma.service.js'
import { josa } from '@waggle/contracts'
import { periodRange } from './period.js'
import { reportTable, toCsv } from './report-csv.js'

/**
 * 리포트·릴리스 서비스 — T-A1~T-A5(R-66~R-72).
 * 지표 7종 · 꺾임 사건 · 회고 초안 · 릴리스 양방향 · 설명 초안.
 */
@Injectable()
export class ReportReleaseService {
  constructor(private readonly prisma: PrismaService) {}



  /** `GET /api/projects/:id/releases` — 릴리스 목록 */
  async listReleases(projectId: string) {
    return this.prisma.releaseVersion.findMany({
      where: { projectId },
      orderBy: { dueOn: 'desc' },
      include: { _count: { select: { issues: true } } },
    })
  }

  /**
   * 그 릴리스가 속한 프로젝트 — 릴리스 id 로 오는 길의 권한 판정(`release_manage`)이 그 프로젝트의 표를 본다.
   * 없는 릴리스는 404 — 권한 판정 전에 없다고 말한다.
   */
  async releaseProjectId(releaseId: string): Promise<string> {
    const r = await this.prisma.releaseVersion.findUnique({ where: { id: releaseId }, select: { projectId: true } })
    if (!r) throw new NotFoundException({ code: 'target_gone', message: '릴리스를 찾을 수 없습니다.' })
    return r.projectId
  }

  /** `POST /api/projects/:id/releases` — 릴리스 생성 */
  async createRelease(projectId: string, body: { name?: string; dueOn?: string; notes?: string }) {
    const name = typeof body?.name === 'string' ? body.name.trim() : ''
    if (!name) throw new UnprocessableEntityException({ code: 'validation_failed', message: '릴리스 이름을 입력하세요.' })
    try {
      return await this.prisma.releaseVersion.create({
        data: {
          id: ulid(),
          projectId,
          name,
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
  /** `GET /api/releases/:id/issues` — 담긴 이슈. 없으면 화면이 릴리스를 그릴 수 없다. */
  async listReleaseIssues(releaseId: string) {
    const rows = await this.prisma.issueVersion.findMany({
      where: { versionId: releaseId },
      select: { issue: { select: { id: true, key: true, title: true, statusId: true, dueOn: true } } },
    })
    return rows.map((r) => ({
      ...r.issue,
      dueOn: r.issue.dueOn ? r.issue.dueOn.toISOString().slice(0, 10) : null,
    }))
  }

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
    // 고칠 수 있는 입력 실수다 — 500(서버 고장)으로 보이지 않게 422 로 말한다.
    throw new UnprocessableEntityException({ code: 'validation_failed', message: `알 수 없는 리포트 종류입니다: ${kind}` })
  }

  /**
   * `GET /api/reports/events?on=` — **그날 무슨 일이 있었나**.
   *
   * 추이가 꺾인 날의 점을 누르면 여기로 온다. 답해야 하는 것은 둘이다 —
   * 「그날 일이 늘었나」(작업 추가)와 「끝난 게 되돌아왔나」(되돌아간 카드).
   *
   * 예전에는 `AuditEvent` 에서 `issue.created`·`issue.transitioned` 를 찾았다.
   * **그 행을 쓰는 코드가 저장소에 하나도 없었다** — 그래서 어느 날을 눌러도
   * 늘 「기록된 사건이 없습니다」였다. 실제 기록은 이슈의 생성 시각과 활동 이력에
   * 있으므로 거기서 읽는다. 되짚기 화면(`audit`)과 회고 초안이 이미 쓰는 그 두 곳이다.
   */
  async getEvents(projectId: string, on?: string) {
    // 하루는 그 날 00:00 부터 다음 날 00:00 직전까지. 없으면 오늘로 본다.
    const day = on ? new Date(on) : new Date()
    const from = new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate()))
    const to = new Date(from.getTime() + 86_400_000)

    const [created, statuses] = await Promise.all([
      this.prisma.issue.findMany({
        where: { projectId, archived: false, createdAt: { gte: from, lt: to } },
        select: { id: true, key: true, title: true, createdAt: true },
      }),
      this.prisma.status.findMany({ where: { projectId }, select: { id: true, name: true, category: true } }),
    ])
    const nameOf = new Map(statuses.map((st) => [st.id, st.name]))
    const doneIds = new Set(statuses.filter((st) => st.category === 'done').map((st) => st.id))

    const moved = await this.prisma.activity.findMany({
      where: {
        createdAt: { gte: from, lt: to },
        field: { in: ['status', 'transition_override'] },
        issue: { projectId, archived: false },
      },
      orderBy: { createdAt: 'desc' },
      take: 200,
      select: {
        id: true, field: true, before: true, after: true, createdAt: true,
        issue: { select: { id: true, key: true, title: true } },
      },
    })

    type Row = {
      id: string; action: string; targetId: string; key: string; title: string
      detail: unknown; createdAt: Date
    }
    const rows: Row[] = []

    for (const i of created) {
      rows.push({
        id: `created:${i.id}`, action: 'issue.created', targetId: i.id,
        key: i.key, title: i.title, detail: null, createdAt: i.createdAt,
      })
    }

    for (const a of moved) {
      if (!a.issue) continue
      const before = typeof a.before === 'string' ? a.before : null
      const after = typeof a.after === 'string' ? a.after : null
      rows.push({
        id: a.id,
        action: a.field === 'transition_override' ? 'issue.transition_override' : 'issue.transitioned',
        targetId: a.issue.id,
        key: a.issue.key,
        title: a.issue.title,
        detail: {
          from: before ? nameOf.get(before) ?? null : null,
          to: after ? nameOf.get(after) ?? null : null,
          // 완료에서 나온 이동 — 추이가 꺾이는 진짜 이유다. 화면이 따로 표시한다.
          back: !!(before && after && doneIds.has(before) && !doneIds.has(after)),
        },
        createdAt: a.createdAt,
      })
    }

    return rows.sort((x, y) => y.createdAt.getTime() - x.createdAt.getTime()).slice(0, 100)
  }

  /**
   * `POST /api/reports/retro-draft` — 회고 초안.
   *
   * **평가·해석은 쓰지 않는다**(시안 Flow3). 「속도가 느렸다」가 아니라
   * 「8일차에 이슈 5건이 추가되었다」까지다. 판단은 사람이 회고에서 한다.
   *
   * 문장마다 근거가 붙는다 — 근거 없는 문장은 만들지 않는다.
   */
  async retroDraft(projectId: string, sprintId: string, _userId: string) {
    // 고른 프로젝트의 스프린트만 — 다른 프로젝트의 스프린트 id 로 그 팀의 회고를 읽지 않게.
    const sprint = sprintId ? await this.prisma.sprint.findUnique({ where: { id: sprintId } }) : null
    if (!sprint || (projectId && sprint.projectId !== projectId)) {
      throw new NotFoundException({ code: 'target_gone', message: '스프린트를 찾을 수 없습니다.' })
    }

    const [issues, doneStatuses] = await Promise.all([
      this.prisma.issue.findMany({
        where: { sprintId, archived: false },
        select: { id: true, key: true, title: true, statusId: true, size: true, createdAt: true },
      }),
      this.prisma.status.findMany({ where: { projectId: sprint.projectId, category: 'done' }, select: { id: true } }),
    ])
    const doneIds = new Set(doneStatuses.map((s) => s.id))
    // «완료»는 상태가 있다는 뜻이 아니라 **완료 범주**라는 뜻이다.
    // 예전에는 statusId 가 있기만 하면 완료로 셌다 — 회고가 틀린 숫자를 말했다.
    const done = issues.filter((i) => i.statusId && doneIds.has(i.statusId))

    const ids = issues.map((i) => i.id)
    const [reverted, overrides, added] = await Promise.all([
      ids.length ? this.prisma.activity.findMany({
        where: { issueId: { in: ids }, field: 'status' },
        select: { issueId: true, before: true, after: true, createdAt: true },
      }) : Promise.resolve([]),
      ids.length ? this.prisma.auditEvent.findMany({
        where: { targetKind: 'issue', targetId: { in: ids }, action: 'doc.rejected' },
        select: { targetId: true },
      }) : Promise.resolve([]),
      Promise.resolve(issues.filter((i) => i.createdAt > sprint.startsOn)),
    ])
    void overrides

    const overridden = ids.length
      ? await this.prisma.activity.findMany({
          where: { issueId: { in: ids }, field: 'transition_override' },
          select: { issueId: true, after: true },
        })
      : []

    // 되돌아감 — 완료 범주에서 완료가 아닌 범주로 간 전이
    const backwards = reverted.filter((a) =>
      typeof a.before === 'string' && typeof a.after === 'string'
      && doneIds.has(a.before) && !doneIds.has(a.after))

    const keyOf = new Map(issues.map((i) => [i.id, i.key]))
    const facts: Array<{ text: string; ground: string }> = []

    facts.push({
      text: `담긴 이슈 ${issues.length}건 중 ${done.length}건이 완료되었다.`,
      ground: '스프린트 집계',
    })
    const plannedSize = issues.reduce((n, i) => n + (i.size ?? 0), 0)
    const doneSize = done.reduce((n, i) => n + (i.size ?? 0), 0)
    if (plannedSize > 0) {
      facts.push({ text: `담긴 크기 ${plannedSize} 중 ${doneSize}이 완료되었다.`, ground: '스프린트 집계' })
    }
    if (added.length > 0) {
      facts.push({ text: `스프린트 시작 뒤에 이슈 ${added.length}건이 추가되었다.`, ground: '활동 이력' })
    }
    // 같은 이슈가 여러 번 되돌아갔어도 사실은 한 줄이면 된다 — 횟수를 함께 말한다
    const backCount = new Map<string, number>()
    for (const b of backwards) {
      const k = keyOf.get(b.issueId ?? '') ?? ''
      if (k) backCount.set(k, (backCount.get(k) ?? 0) + 1)
    }
    for (const [key, n] of backCount) {
      facts.push({
        text: `${key}${josa(key, '이/가')} 완료에서 되돌아갔다${n > 1 ? ` (${n}번)` : ''}.`,
        ground: key,
      })
    }
    if (overridden.length > 0) {
      const reasons = overridden
        .map((o) => (o.after as { reason?: string } | null)?.reason)
        .filter((r): r is string => !!r)
      facts.push({
        text: `예외 완료가 ${overridden.length}건 있었다.${reasons.length ? ` 사유 — ${reasons.join(' / ')}` : ''}`,
        ground: overridden.map((o) => keyOf.get(o.issueId ?? '') ?? '').filter(Boolean).join(' · ') || '활동 이력',
      })
    }

    return {
      sprintId,
      sprintName: sprint.name,
      facts,
      note: '평가·해석은 쓰지 않습니다. 판단은 회고에서 사람이 합니다.',
    }
  }

  /**
   * `POST /api/reports/:kind/export` — 지표 내보내기 (CSV).
   *
   * **화면의 표와 같은 열**로 낸다(`reportTable`). 예전에는 배열만 CSV 로 바꾸고 객체는
   * `JSON.stringify` 했는데, 지표 응답은 전부 객체라 «.csv» 이름으로 JSON 한 줄이 내려갔다 —
   * 표 프로그램에서 열면 칸 하나였다. 엑셀이 한글을 읽게 하는 BOM 은 화면이 파일로 만들 때 붙인다.
   */
  async exportReport(projectId: string, kind: string, params: { sprintId?: string; epicId?: string; componentId?: string }) {
    const data = await this.getReport(projectId, kind, params)
    return { kind, csv: toCsv(reportTable(data)) }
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

    const period = periodRange(params.from, params.to)
    if (!period) throw new BadRequestException({ code: 'validation_failed', message: '기간을 날짜로 읽을 수 없습니다.' })
    const where: any = {}
    if (period.range) where.createdAt = period.range
    if (params.actor) where.actorId = params.actor
    if (params.action) where.action = params.action

    return this.prisma.auditEvent.findMany({
      where,
      // 같은 시각이면 id 로 — 한 트랜잭션에서 적힌 기록은 시각이 같다.
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 200,
      select: { id: true, actorKind: true, actorId: true, action: true, targetKind: true, targetId: true, detail: true, createdAt: true },
    })
  }

  // ===== 내부 =====

  /**
   * 남은 양 추이.
   *
   * **점 하나가 하루다.** 예전에는 0일차 한 점만 돌려줬다 — 「추이」라는 이름이
   * 붙은 채로 추이가 없었다. 활동 이력의 상태 전이를 되짚어 날마다 계산한다.
   *
   * 기준은 **크기**다. 크기가 없는 이슈는 1로 세고 몇 건인지 함께 돌려준다 —
   * 조용히 0으로 세면 남은 양이 실제보다 적게 보인다.
   */
  private async burndown(projectId: string, sprintId?: string) {
    const where: any = { projectId, archived: false }
    if (sprintId) where.sprintId = sprintId

    const [issues, doneStatuses, sprint] = await Promise.all([
      this.prisma.issue.findMany({ where, select: { id: true, key: true, statusId: true, size: true, createdAt: true } }),
      this.prisma.status.findMany({ where: { projectId, category: 'done' }, select: { id: true } }),
      sprintId ? this.prisma.sprint.findUnique({ where: { id: sprintId } }) : Promise.resolve(null),
    ])
    const doneIds = new Set(doneStatuses.map((s) => s.id))
    const weightOf = (i: { size: number | null }) => i.size ?? 1
    const unsized = issues.filter((i) => i.size === null).length

    const total = issues.reduce((n, i) => n + weightOf(i), 0)
    const doneNow = issues.filter((i) => i.statusId && doneIds.has(i.statusId))
    const doneWeight = doneNow.reduce((n, i) => n + weightOf(i), 0)

    if (!sprint || issues.length === 0) {
      return { kind: 'burndown', total, done: doneWeight, remaining: total - doneWeight, unsized, points: [] }
    }

    // 날마다: 그날까지 담긴 양 − 그날까지 완료된 양
    const transitions = await this.prisma.activity.findMany({
      where: { issueId: { in: issues.map((i) => i.id) }, field: 'status' },
      select: { issueId: true, before: true, after: true, createdAt: true },
      orderBy: { createdAt: 'asc' },
    })
    const weight = new Map(issues.map((i) => [i.id, weightOf(i)]))

    const start = sprint.startsOn
    const now = new Date()
    const end = sprint.endsOn < now ? sprint.endsOn : now
    const points: Array<{ day: number; date: string; scope: number; remaining: number }> = []
    const doneAt = doneDates(transitions, doneIds)

    for (let d = 0; ; d++) {
      const dayStart = new Date(start.getTime() + d * 86_400_000)
      if (dayStart > end) break
      /*
        그 날의 **끝**으로 센다.

        하루의 시작으로 세면 오늘 일어난 일이 오늘 칸에 안 잡힌다 — 오늘 이슈를 담고
        오늘 완료로 옮겨도 그래프 오른쪽 끝은 어제 그대로다. 사람이 제일 많이 보는
        칸이 늘 하루 뒤처져 있으면, 방금 한 일이 반영 안 된 것을 보고 제품을 의심한다.
        아직 안 끝난 오늘은 «지금»까지만 센다.
      */
      const at = new Date(Math.min(dayStart.getTime() + 86_400_000 - 1, now.getTime()))
      const scope = issues.filter((i) => i.createdAt <= at).reduce((n, i) => n + (weight.get(i.id) ?? 1), 0)
      const finished = issues
        .filter((i) => { const t = doneAt.get(i.id); return t && t <= at })
        .reduce((n, i) => n + (weight.get(i.id) ?? 1), 0)
      points.push({ day: d + 1, date: dayStart.toISOString().slice(0, 10), scope, remaining: scope - finished })
    }

    return { kind: 'burndown', total, done: doneWeight, remaining: total - doneWeight, unsized, points }
  }

  /**
   * `kind=throughput` — 날마다 **몇 건 생기고 몇 건 끝났나**.
   *
   * 끝난 날은 **상태 이력에서** 읽는다. 예전에는 «완료 상태면 만든 날에 끝난 것으로
   * 친다»로 단순화해 뒀는데, 그러면 어제 만들어 오늘 끝낸 일이 어제 칸에 찍힌다 —
   * 처리량 그래프가 실제로 일한 날을 가리키지 않으면 그 그래프로는 아무것도 못 읽는다.
   * 완료로 갔다가 되돌아온 카드는 끝난 것으로 세지 않는다(`doneDates`).
   */
  private async throughput(projectId: string, sprintId?: string) {
    const where: any = { projectId, archived: false }
    if (sprintId) where.sprintId = sprintId
    const issues = await this.prisma.issue.findMany({ where, select: { id: true, createdAt: true } })

    const doneStatuses = await this.prisma.status.findMany({ where: { projectId, category: 'done' }, select: { id: true } })
    const doneIds = new Set(doneStatuses.map((s) => s.id))

    const transitions = issues.length === 0 ? [] : await this.prisma.activity.findMany({
      where: { issueId: { in: issues.map((i) => i.id) }, field: 'status' },
      select: { issueId: true, after: true, createdAt: true },
      orderBy: { createdAt: 'asc' },
    })
    const doneAt = doneDates(transitions, doneIds)

    const dayMap = new Map<string, { created: number; done: number }>()
    const bucket = (day: string) => {
      let row = dayMap.get(day)
      if (!row) { row = { created: 0, done: 0 }; dayMap.set(day, row) }
      return row
    }

    for (const issue of issues) bucket(issue.createdAt.toISOString().slice(0, 10)).created++
    for (const at of doneAt.values()) bucket(at.toISOString().slice(0, 10)).done++

    const byDay = [...dayMap.entries()]
      .map(([date, counts]) => ({ date, ...counts }))
      .sort((a, b) => a.date.localeCompare(b.date))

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

  /**
   * 에픽 리포트. 진척은 **하위 이슈로 센다**.
   * 하위가 없으면 0% 가 아니라 «하위 이슈 없음»이다 — 0% 는 «시작 안 함»이라는
   * 뜻이고, 하위가 없는 것은 «잴 수 없음»이라는 뜻이다.
   */
  private async epicProgress(projectId: string, epicId?: string) {
    const where: any = { projectId, level: 'epic', archived: false }
    if (epicId) where.id = epicId
    const [epics, doneStatuses] = await Promise.all([
      this.prisma.issue.findMany({ where, select: { id: true, key: true, title: true, epicEndsOn: true } }),
      this.prisma.status.findMany({ where: { projectId, category: 'done' }, select: { id: true } }),
    ])
    const doneIds = new Set(doneStatuses.map((s) => s.id))
    const children = epics.length
      ? await this.prisma.issue.findMany({
          where: { projectId, epicId: { in: epics.map((e) => e.id) }, archived: false, level: { not: 'epic' } },
          select: { epicId: true, statusId: true, size: true },
        })
      : []

    const today = new Date()
    return {
      kind: 'epic',
      epics: epics.map((e) => {
        const mine = children.filter((c) => c.epicId === e.id)
        const done = mine.filter((c) => c.statusId && doneIds.has(c.statusId))
        const total = mine.reduce((n, c) => n + (c.size ?? 1), 0)
        const doneW = done.reduce((n, c) => n + (c.size ?? 1), 0)
        return {
          id: e.id,
          key: e.key,
          title: e.title,
          // 하위가 없으면 null — 화면이 «하위 이슈 없음»으로 읽는다
          progress: mine.length === 0 ? null : { done: doneW, total, percent: Math.round((doneW / total) * 100) },
          remaining: mine.length === 0 ? null : total - doneW,
          late: !!e.epicEndsOn && e.epicEndsOn < today && doneW < total,
        }
      }),
    }
  }

  private async versionBurndown(projectId: string) {
    const releases = await this.prisma.releaseVersion.findMany({ where: { projectId }, select: { id: true, name: true } })
    return { kind: 'version', releases }
  }

  /**
   * 스프린트 간 비교.
   *
   * 이름만 돌려주고 있었다 — «비교»라고 불렀지만 비교할 숫자가 하나도 없었다.
   * 스프린트를 다섯 개 나열해 봐야 「지난번보다 나아졌나」에 답하지 못한다.
   *
   * 세 가지를 나란히 둔다: **담은 것 · 끝낸 것 · 끝낸 비율.** 크기를 안 적은 이슈는
   * 1로 센다(번다운과 같은 규칙) — 규칙이 화면마다 다르면 두 숫자가 어긋난다.
   */
  private async sprintComparison(projectId: string) {
    const [rows, doneStatuses] = await Promise.all([
      this.prisma.sprint.findMany({
        where: { projectId }, orderBy: { startsOn: 'desc' }, take: 5,
        select: { id: true, name: true, startsOn: true, endsOn: true, state: true },
      }),
      this.prisma.status.findMany({ where: { projectId, category: 'done' }, select: { id: true } }),
    ])
    const doneIds = new Set(doneStatuses.map((d) => d.id))

    const sprints = await Promise.all(rows.map(async (sp) => {
      const issues = await this.prisma.issue.findMany({
        where: { projectId, sprintId: sp.id, archived: false },
        select: { statusId: true, size: true },
      })
      const weight = (i: { size: number | null }) => i.size ?? 1
      const committed = issues.reduce((n, i) => n + weight(i), 0)
      const done = issues.filter((i) => i.statusId && doneIds.has(i.statusId)).reduce((n, i) => n + weight(i), 0)
      return {
        ...sp,
        issueCount: issues.length,
        doneCount: issues.filter((i) => i.statusId && doneIds.has(i.statusId)).length,
        committed,
        done,
        // 담은 것이 0이면 «0%» 가 아니라 «—» 다. 안 담은 것과 못 끝낸 것은 다르다.
        rate: committed > 0 ? Math.round((done / committed) * 100) : null,
      }
    }))
    return { kind: 'sprint', sprints }
  }

}

/**
 * 이슈별 **끝난 시각** — 상태 이력을 훑어서 잡는다.
 *
 * 완료로 갔다가 되돌아온 카드는 다시 «안 끝남»이 된다. 마지막 이동만 보는 것이
 * 아니라 시간 순으로 훑으며 지웠다 다시 넣는 이유다 — 완료 → 되돌림 → 완료 를
 * 거친 카드의 끝난 날은 **마지막으로 완료된 날**이어야 한다.
 *
 * 부르는 쪽은 `createdAt` 오름차순으로 정렬된 이력을 준다.
 */
function doneDates(
  transitions: ReadonlyArray<{ issueId: string | null; after: unknown; createdAt: Date }>,
  doneIds: ReadonlySet<string>,
): Map<string, Date> {
  const at = new Map<string, Date>()
  for (const t of transitions) {
    if (!t.issueId) continue
    const after = typeof t.after === 'string' ? t.after : ''
    if (doneIds.has(after)) at.set(t.issueId, t.createdAt)
    else at.delete(t.issueId) // 되돌아가면 다시 남은 양으로 돌아온다
  }
  return at
}
