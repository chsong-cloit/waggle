import { Controller, Get, Post, Patch, Delete, HttpCode, Body, Param, Query, Req } from '@nestjs/common'
import type { FastifyRequest } from 'fastify'
import { EpicService } from './epic.service.js'
import { PrismaService } from '../../prisma.service.js'
import { currentProjectId } from '../../current-project.js'
import { AuthService } from '../auth/auth.service.js'
import { assertMay, type WorkAction } from './issue-permission.js'

/**
 * 에픽 컨트롤러 — `epics` 화면(R-12 · R-13 · R-14).
 *
 * 에픽은 Issue level='epic' 항목이다. 담당·우선순위 필드가 없다.
 */
@Controller('api/epics')
export class EpicController {
  constructor(
    private readonly epics: EpicService,
    private readonly prisma: PrismaService,
    /** 권한 스킴 판정 — `/me` 의 `permissions` 와 같은 함수(`AuthService.can`, A-13.1). */
    private readonly auth: AuthService,
  ) {}

  /**
   * **에픽 쓰기도 권한 스킴을 지난다**(A-13.1). 에픽은 이슈 한 건(level='epic')이라 같은 칸을 본다 —
   * 만들기 `issue_create` · 고치기(기간·본문·선후) `issue_edit` · 지우기 `issue_delete`.
   * 예전에는 이 경로가 스킴을 안 읽어, 권한 탭에서 좁혀도 에픽 화면으로는 그대로 고쳐졌다. 표는 **그 에픽의 프로젝트** 것이다.
   */
  private async may(req: FastifyRequest, action: WorkAction, epicId?: string): Promise<void> {
    const projectId = epicId
      ? (await this.prisma.issue.findUnique({ where: { id: epicId }, select: { projectId: true } }))?.projectId
      : undefined
    await assertMay(this.auth, (req as any).userId as string, action, projectId ?? await currentProjectId(this.prisma))
  }

  /** `GET /api/epics?from=&to=` — 시간축 로드 */
  @Get()
  async list(@Query('from') from?: string, @Query('to') to?: string) {
    const projectId = await currentProjectId(this.prisma)
    return this.epics.list(projectId, from, to)
  }

  /** `POST /api/epics` — 새 에픽 */
  @Post()
  async create(@Req() req: FastifyRequest, @Body() body: { title: string; description?: string }) {
    await this.may(req, 'issue_create')
    const projectId = await currentProjectId(this.prisma)
    const actorId = (req as any).userId as string
    return this.epics.create(projectId, actorId, body.title, body.description)
  }

  /** `PATCH /api/epics/:id` — 기간·상세 편집 */
  @Patch(':id')
  async patch(@Req() req: FastifyRequest, @Param('id') id: string, @Body() body: {
    title?: string
    startsOn?: string
    endsOn?: string
    goal?: string
    scope?: string
    dod?: Array<{ id: string; text: string; checked: boolean }>
    version: number
  }) {
    await this.may(req, 'issue_edit', id)
    return this.epics.patch(id, body)
  }

  /** `GET /api/epics/:id/docs` — 이 에픽의 문서 (이 에픽 + 전체 공통의 승인본) */
  @Get(':id/docs')
  async docs(@Param('id') id: string) {
    return this.epics.docs(id)
  }

  /** `POST /api/epics/:id/deps` — 의존 추가 */
  @Post(':id/deps')
  async addDep(@Req() req: FastifyRequest, @Param('id') id: string, @Body() body: { dependsOn: string }) {
    await this.may(req, 'issue_edit', id)
    return this.epics.addDep(id, body.dependsOn)
  }

  /** `DELETE /api/epics/:id/deps` — 의존 제거 */
  @Delete(':id/deps')
  async removeDep(@Req() req: FastifyRequest, @Param('id') id: string, @Body() body: { dependsOn: string }) {
    await this.may(req, 'issue_edit', id)
    return this.epics.removeDep(id, body.dependsOn)
  }

  /** `DELETE /api/epics/:id` — 에픽 삭제 (하위 처리 먼저 확인) */
  @Delete(':id')
  @HttpCode(204)
  async remove(
    @Req() req: FastifyRequest,
    @Param('id') id: string,
    @Body() body: { childAction: 'detach' | 'delete'; confirmKey: string },
  ) {
    await this.may(req, 'issue_delete', id)
    await this.epics.remove(id, body.childAction, body.confirmKey)
  }
}
