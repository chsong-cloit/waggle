import { Controller, Get, Post, Delete, Patch, Body, Param, Query, Req } from '@nestjs/common'
import type { FastifyRequest } from 'fastify'
import { ExecutionHistoryService } from './execution-history.service.js'
import { ReportReleaseService } from './report-release.service.js'
import { PrismaService } from '../../prisma.service.js'

/** 리포트·릴리스·실행이력 컨트롤러 — T-91~T-A5 */
@Controller('api')
export class InsightController {
  constructor(
    private readonly history: ExecutionHistoryService,
    private readonly reports: ReportReleaseService,
    private readonly prisma: PrismaService,
  ) {}

  // ===== 실행 이력 (T-91~T-93) =====
  // GET /api/runs/:runId 는 epic-ai.controller.ts에서 이미 선언 — 중복 방지

  @Get('runs/:id/grounds/:artifactId')
  async getGrounds(@Param('id') id: string, @Param('artifactId') artifactId: string) {
    return this.history.getArtifactGrounds(id, artifactId)
  }

  @Get('runs')
  async listRuns(@Query('actorId') actorId?: string, @Query('kind') kind?: string, @Query('from') from?: string, @Query('to') to?: string) {
    return this.history.list({ actorId, kind, from, to })
  }

  // ===== 리포트 (T-A1~T-A2) =====

  @Get('projects/:id/reports/metrics')
  async metrics(@Param('id') id: string) {
    return this.reports.metrics(id)
  }

  @Get('projects/:id/reports/trend')
  async trend(@Param('id') id: string, @Query('from') from?: string, @Query('to') to?: string) {
    return this.reports.trend(id, from, to)
  }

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

  @Get('releases')
  async listAllReleases(@Query('projectId') projectId?: string) {
    return this.reports.listAllReleases(projectId)
  }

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
