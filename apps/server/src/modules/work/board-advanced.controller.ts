import { Controller, Get, Post, Patch, Delete, Body, Param, Req } from '@nestjs/common'
import type { FastifyRequest } from 'fastify'
import { PrismaService } from '../../prisma.service.js'
import { BoardAdvancedService } from './board-advanced.service.js'
import { assertLeadOrAdmin, PROJECT_SETTINGS_DENIED } from './guards.js'
import { AuthService } from '../auth/auth.service.js'
import { assertMay } from './issue-permission.js'

/**
 * 보드 고도화 컨트롤러 — T-81~T-88
 *
 * 사용자 정의 필드의 **정의**(만들기·고치기·지우기)는 프로젝트 설정이다 — `ProjectController` 의
 * 다른 설정 쓰기와 같은 검사(팀장·관리자, 매 요청 DB 역할)를 지난다. 예전에는 검사가 없어 팀원이
 * API 로 이 프로젝트의 필드를 바꿀 수 있었다. 이슈 하나에 **값을 적는 것**은 이슈 편집이라 권한 스킴의
 * «이슈 편집»(`issue_edit`)을 지난다 — 이슈 화면의 다른 값 쓰기와 같은 판정(A-13.1).
 */
@Controller('api')
export class BoardAdvancedController {
  constructor(
    private readonly svc: BoardAdvancedService,
    private readonly prisma: PrismaService,
    private readonly auth: AuthService,
  ) {}

  private leadOnly(req: FastifyRequest): Promise<void> {
    return assertLeadOrAdmin(this.prisma, (req as any).userId as string, PROJECT_SETTINGS_DENIED)
  }

  @Get('projects/:id/custom-fields')
  async listCustomFields(@Param('id') id: string) {
    return this.svc.listCustomFields(id)
  }

  @Post('projects/:id/custom-fields')
  async createCustomField(@Req() req: FastifyRequest, @Param('id') id: string, @Body() body: any) {
    await this.leadOnly(req)
    return this.svc.createCustomField(id, body)
  }

  @Patch('projects/:id/custom-fields/:fieldId')
  async updateCustomField(@Req() req: FastifyRequest, @Param('id') id: string, @Param('fieldId') fieldId: string, @Body() body: any) {
    await this.leadOnly(req)
    return this.svc.updateCustomField(id, fieldId, body)
  }

  @Delete('projects/:id/custom-fields/:fieldId')
  async removeCustomField(@Req() req: FastifyRequest, @Param('id') id: string, @Param('fieldId') fieldId: string) {
    await this.leadOnly(req)
    return this.svc.removeCustomField(id, fieldId)
  }

  @Patch('issues/:id/custom-fields')
  async setCustomValue(@Req() req: FastifyRequest, @Param('id') id: string, @Body() body: { fieldId: string; value: unknown }) {
    const issue = await this.prisma.issue.findUnique({ where: { id }, select: { projectId: true } })
    if (issue) await assertMay(this.auth, (req as any).userId as string, 'issue_edit', issue.projectId)
    return this.svc.setCustomValue(id, body.fieldId, body.value)
  }

  @Get('issues/:id/custom-fields')
  async getCustomValues(@Param('id') id: string) {
    return this.svc.getCustomValues(id)
  }
}
