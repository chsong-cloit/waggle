import { Controller, Get, Post, Delete, Patch, Body, Param, Query, Req, ForbiddenException, NotFoundException } from '@nestjs/common'
import type { FastifyRequest } from 'fastify'
import { ExecutionHistoryService } from './execution-history.service.js'
import { ReportReleaseService } from './report-release.service.js'
import { PrismaService } from '../../prisma.service.js'
import { RunService } from '../llm/run.service.js'
import { runListScope } from '../llm/run-access.js'

/** 리포트·릴리스·실행이력 컨트롤러 — T-91~T-A5 */
@Controller('api')
export class InsightController {
  constructor(
    private readonly history: ExecutionHistoryService,
    private readonly reports: ReportReleaseService,
    private readonly prisma: PrismaService,
    private readonly runs: RunService,
  ) {}

  // ===== 실행 이력 (T-91~T-93) =====
  // GET /api/runs/:runId 는 epic-ai.controller.ts에서 이미 선언 — 중복 방지

  /** 그때 것 보기 — 실행 상세와 같은 규칙으로 열린다. 볼 수 없으면 없는 것과 같다(404). */
  @Get('runs/:id/grounds/:artifactId')
  async getGrounds(@Req() req: FastifyRequest, @Param('id') id: string, @Param('artifactId') artifactId: string) {
    if (!(await this.runs.runFor(id, (req as any).userId as string, 'see'))) {
      throw new NotFoundException({ code: 'target_gone', message: '대상이 사라졌습니다.' })
    }
    return this.history.getArtifactGrounds(id, artifactId)
  }

  /**
   * 실행 이력 목록.
   *
   * **전체 조회는 팀장·관리자다**(SURFACES `trace`). 팀원은 제 실행만 받는다 — 예전에는 누구나
   * `actorId` 만 바꿔 남의 실행 목록을 받았다. 역할은 매 요청 DB 에서 읽는다.
   */
  @Get('runs')
  async listRuns(@Req() req: FastifyRequest, @Query('actorId') actorId?: string, @Query('kind') kind?: string, @Query('from') from?: string, @Query('to') to?: string) {
    const userId = (req as any).userId as string
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { role: true } })
    const scope = runListScope({ id: userId, role: user?.role }, actorId)
    if (!scope) throw new ForbiddenException({ code: 'forbidden', message: '다른 사람의 실행 이력은 팀장 이상만 볼 수 있습니다.' })
    return this.history.list(scope, { kind, from, to })
  }

  /*
   * ===== 리포트 =====
   *
   * 화면이 쓰는 입구는 `GET /api/reports/:kind` 하나다 — burndown · throughput ·
   * cfd · sprint · epic 이 거기서 갈린다.
   *
   * `projects/:id/reports/metrics` 와 `/trend` 는 그 이전에 만든 것이고 아무도 안
   * 불렀다. 지운다 — **같은 것을 묻는 길이 둘이면 두 답이 갈라진다.** 필요하면
   * `getReport` 에 종류를 하나 더 다는 편이 맞다.
   */

  // ===== 릴리스 (T-A4~T-A5) =====

  @Get('projects/:id/releases')
  async listReleases(@Param('id') id: string) {
    return this.reports.listReleases(id)
  }

  @Post('projects/:id/releases')
  async createRelease(@Param('id') id: string, @Body() body: any) {
    return this.reports.createRelease(id, body)
  }

  @Get('releases/:id/issues')
  async listReleaseIssues(@Param('id') id: string) {
    return this.reports.listReleaseIssues(id)
  }

  @Post('releases/:id/issues/:issueId')
  async assignIssue(@Param('id') id: string, @Param('issueId') issueId: string) {
    return this.reports.assignIssue(id, issueId)
  }

  @Delete('releases/:id/issues/:issueId')
  async unassignIssue(@Param('id') id: string, @Param('issueId') issueId: string) {
    return this.reports.unassignIssue(id, issueId)
  }

  @Post('releases/:id/release')
  async doRelease(@Param('id') id: string, @Body() body: any) {
    return this.reports.release(id, body)
  }

  // ===== P4: 리포트·릴리스·감사 추가 =====

  @Get('reports/:kind')
  async getReport(@Param('kind') kind: string, @Query('projectId') projectId: string, @Query('sprintId') sprintId?: string, @Query('epicId') epicId?: string, @Query('componentId') componentId?: string) {
    return this.reports.getReport(projectId, kind, { sprintId, epicId, componentId })
  }

  @Get('reports/events')
  async getEvents(@Query('projectId') projectId: string, @Query('on') on?: string) {
    return this.reports.getEvents(projectId, on)
  }

  @Post('reports/retro-draft')
  async retroDraft(@Body() body: { projectId: string; sprintId: string }, @Req() req: FastifyRequest) {
    return this.reports.retroDraft(body.projectId, body.sprintId, (req as any).userId as string)
  }

  @Post('reports/:kind/export')
  async exportReport(@Param('kind') kind: string, @Body() body: { projectId: string; params?: any }) {
    return this.reports.exportReport(body.projectId, kind, body.params ?? {})
  }

  /*
   * 릴리스 목록은 `GET /api/projects/:id/releases` 하나다 — 릴리스는 프로젝트에
   * 속하고, 프로젝트를 안 정하고 묻는 길은 아무도 안 썼다.
   */

  @Patch('releases/:id')
  async updateRelease(@Param('id') id: string, @Body() body: any) {
    return this.reports.updateReleaseById(id, body)
  }

  @Post('releases/:id/notes-draft')
  async notesDraft(@Param('id') id: string, @Req() req: FastifyRequest) {
    return this.reports.notesDraft(id, (req as any).userId as string)
  }

  @Get('audit')
  async audit(@Query() query: any, @Req() req: FastifyRequest) {
    const user = await this.prisma.user.findUnique({ where: { id: (req as any).userId as string }, select: { role: true } })
    return this.reports.auditLog(query, user?.role ?? 'member')
  }
}
