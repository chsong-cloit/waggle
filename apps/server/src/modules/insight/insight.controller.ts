import { Controller, Get, Post, Delete, Patch, Body, Param, Query, Req, ForbiddenException, NotFoundException, UnprocessableEntityException } from '@nestjs/common'
import type { FastifyRequest } from 'fastify'
import { ReportExportInput, ReportKind } from '@waggle/contracts'
import { ExecutionHistoryService } from './execution-history.service.js'
import { ReportReleaseService } from './report-release.service.js'
import { PrismaService } from '../../prisma.service.js'
import { RunService } from '../llm/run.service.js'
import { runListScope } from '../llm/run-access.js'
import { AuthService } from '../auth/auth.service.js'
import { currentProjectId } from '../../current-project.js'

/** 릴리스를 만들고 고치는 길의 거절 사유 — 화면은 권한이 없으면 그 단추를 그리지 않는다. */
export const RELEASE_MANAGE_DENIED = '릴리스는 팀장, 관리자만 관리할 수 있습니다.'

/** 리포트·릴리스·실행이력 컨트롤러 — T-91~T-A5 */
@Controller('api')
export class InsightController {
  constructor(
    private readonly history: ExecutionHistoryService,
    private readonly reports: ReportReleaseService,
    private readonly prisma: PrismaService,
    private readonly runs: RunService,
    /** 권한 스킴 판정 — `/me` 의 `permissions` 와 같은 함수(`AuthService.can`). */
    private readonly auth: AuthService,
  ) {}

  /**
   * **릴리스 관리는 권한 스킴의 `release_manage`** (기본 팀장·관리자 · A-13.1).
   *
   * 예전에는 릴리스 경로에 검사가 없어 팀원도 만들고 담고 «릴리스»까지 눌렀다. 화면이 단추를
   * 감추는 것만으로는 규칙이 아니다 — 주소를 아는 사람은 버튼 없이도 부른다.
   */
  private async mayManageReleases(req: FastifyRequest, projectId: string): Promise<void> {
    if (await this.auth.can((req as any).userId as string, 'release_manage', projectId)) return
    throw new ForbiddenException({ code: 'forbidden', message: RELEASE_MANAGE_DENIED })
  }

  /** 릴리스 id 로 오는 길 — 그 릴리스가 속한 프로젝트의 표로 판정한다. 없으면 404. */
  private async mayManageRelease(req: FastifyRequest, releaseId: string): Promise<void> {
    await this.mayManageReleases(req, await this.reports.releaseProjectId(releaseId))
  }

  /** 지표의 프로젝트 — 안 왔으면 «지금 프로젝트». 비워 둔 채 세면 `where.projectId` 가 빠져 프로젝트 구분 없이 센다. */
  private async projectOf(projectId?: string): Promise<string> {
    return projectId?.trim() || await currentProjectId(this.prisma)
  }

  // ===== 실행 이력 (T-91~T-93) =====
  // GET /api/runs/:runId 는 epic-ai.controller.ts에서 이미 선언 — 중복 방지

  /** 승인 당시 원문(근거마다 그때 판 · 지금 판) — 실행 상세와 같은 규칙으로 열린다. 볼 수 없으면 없는 것과 같다(404). */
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
  async createRelease(@Req() req: FastifyRequest, @Param('id') id: string, @Body() body: any) {
    await this.mayManageReleases(req, id)
    return this.reports.createRelease(id, body ?? {})
  }

  @Get('releases/:id/issues')
  async listReleaseIssues(@Param('id') id: string) {
    return this.reports.listReleaseIssues(id)
  }

  @Post('releases/:id/issues/:issueId')
  async assignIssue(@Req() req: FastifyRequest, @Param('id') id: string, @Param('issueId') issueId: string) {
    await this.mayManageRelease(req, id)
    return this.reports.assignIssue(id, issueId)
  }

  @Delete('releases/:id/issues/:issueId')
  async unassignIssue(@Req() req: FastifyRequest, @Param('id') id: string, @Param('issueId') issueId: string) {
    await this.mayManageRelease(req, id)
    return this.reports.unassignIssue(id, issueId)
  }

  @Post('releases/:id/release')
  async doRelease(@Req() req: FastifyRequest, @Param('id') id: string, @Body() body: any) {
    await this.mayManageRelease(req, id)
    return this.reports.release(id, body ?? {})
  }

  // ===== P4: 리포트·릴리스·감사 추가 =====

  /*
   * `reports/events` 는 `reports/:kind` 보다 **먼저** 선언한다 — 뒤에 두면 `:kind` 가 «events» 를
   * 집어 «알 수 없는 리포트 종류»로 떨어진다(라우터가 고정 경로를 먼저 고르더라도 읽는 사람이 헷갈리지 않게).
   */
  @Get('reports/events')
  async getEvents(@Query('projectId') projectId?: string, @Query('on') on?: string) {
    return this.reports.getEvents(await this.projectOf(projectId), on)
  }

  @Get('reports/:kind')
  async getReport(@Param('kind') kind: string, @Query('projectId') projectId?: string, @Query('sprintId') sprintId?: string, @Query('epicId') epicId?: string, @Query('componentId') componentId?: string) {
    return this.reports.getReport(await this.projectOf(projectId), kind, { sprintId, epicId, componentId })
  }

  @Post('reports/retro-draft')
  async retroDraft(@Body() body: { projectId?: string; sprintId: string }, @Req() req: FastifyRequest) {
    return this.reports.retroDraft(await this.projectOf(body?.projectId), body?.sprintId, (req as any).userId as string)
  }

  /**
   * 내보내기 — 본문은 지표 조회와 **같은 이름의 칸**이다(contracts `ReportExportInput`).
   * 예전에는 화면이 `{ sprintId }` 를 보내고 여기서는 `body.params` 를 읽어, 고른 스프린트가 버려졌다.
   */
  @Post('reports/:kind/export')
  async exportReport(@Param('kind') kind: string, @Body() body: unknown) {
    const k = ReportKind.safeParse(kind)
    if (!k.success) throw new UnprocessableEntityException({ code: 'validation_failed', message: `알 수 없는 리포트 종류입니다: ${kind}` })
    const input = ReportExportInput.safeParse(body ?? {})
    if (!input.success) throw new UnprocessableEntityException({ code: 'validation_failed', message: '내보낼 조건을 읽을 수 없습니다.' })
    const { projectId, ...params } = input.data
    return this.reports.exportReport(await this.projectOf(projectId), k.data, params)
  }

  /*
   * 릴리스 목록은 `GET /api/projects/:id/releases` 하나다 — 릴리스는 프로젝트에
   * 속하고, 프로젝트를 안 정하고 묻는 길은 아무도 안 썼다.
   */

  @Patch('releases/:id')
  async updateRelease(@Req() req: FastifyRequest, @Param('id') id: string, @Body() body: any) {
    await this.mayManageRelease(req, id)
    return this.reports.updateReleaseById(id, body ?? {})
  }

  @Post('releases/:id/notes-draft')
  async notesDraft(@Param('id') id: string, @Req() req: FastifyRequest) {
    await this.mayManageRelease(req, id)
    return this.reports.notesDraft(id, (req as any).userId as string)
  }

  @Get('audit')
  async audit(@Query() query: any, @Req() req: FastifyRequest) {
    const user = await this.prisma.user.findUnique({ where: { id: (req as any).userId as string }, select: { role: true } })
    return this.reports.auditLog(query, user?.role ?? 'member')
  }
}
