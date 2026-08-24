import { Controller, Get, Post, Patch, Delete, HttpCode, Body, Param, Query, Req } from '@nestjs/common'
import type { FastifyRequest } from 'fastify'
import { EpicService } from './epic.service.js'
import { PrismaService } from '../../prisma.service.js'
import { currentProjectId } from '../../current-project.js'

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
  ) {}

  /** `GET /api/epics?from=&to=` — 시간축 로드 */
  @Get()
  async list(@Query('from') from?: string, @Query('to') to?: string) {
    const projectId = await currentProjectId(this.prisma)
    return this.epics.list(projectId, from, to)
  }

  /** `POST /api/epics` — 새 에픽 */
  @Post()
  async create(@Req() req: FastifyRequest, @Body() body: { title: string; description?: string }) {
    const projectId = await currentProjectId(this.prisma)
    const actorId = (req as any).userId as string
    return this.epics.create(projectId, actorId, body.title, body.description)
  }

  /** `PATCH /api/epics/:id` — 기간·상세 편집 */
  @Patch(':id')
  async patch(@Param('id') id: string, @Body() body: {
    title?: string
    startsOn?: string
    endsOn?: string
    goal?: string
    scope?: string
    dod?: Array<{ id: string; text: string; checked: boolean }>
    version: number
  }) {
    return this.epics.patch(id, body)
  }

  /** `POST /api/epics/:id/deps` — 의존 추가 */
  @Post(':id/deps')
  async addDep(@Param('id') id: string, @Body() body: { dependsOn: string }) {
    return this.epics.addDep(id, body.dependsOn)
  }

  /** `DELETE /api/epics/:id/deps` — 의존 제거 */
  @Delete(':id/deps')
  async removeDep(@Param('id') id: string, @Body() body: { dependsOn: string }) {
    return this.epics.removeDep(id, body.dependsOn)
  }

  /** `DELETE /api/epics/:id` — 에픽 삭제 (하위 처리 먼저 확인) */
  @Delete(':id')
  @HttpCode(204)
  async remove(
    @Param('id') id: string,
    @Body() body: { childAction: 'detach' | 'delete'; confirmKey: string },
  ) {
    await this.epics.remove(id, body.childAction, body.confirmKey)
  }
}
