import { Controller, Get, Post, Patch, Delete, Body, Param, Req } from '@nestjs/common'
import type { FastifyRequest } from 'fastify'
import { PermissionSchemeInput, RuleInput, RulePatch } from '@waggle/contracts'
import { ZodPipe } from '../../zod.pipe.js'
import { PrismaService } from '../../prisma.service.js'
import { OperationService } from './operation.service.js'

/**
 * 운영 스킴·자동화 컨트롤러 — T-B1~T-B4
 *
 * **바꾸는 것은 팀장·관리자만 한다.** 읽기는 열어 두고, 저장·생성·수정·삭제는
 * 매 요청 DB 의 역할로 판정한다 — 세션에 실린 역할은 강등 뒤에도 남는다.
 */
@Controller('api')
export class OperationController {
  constructor(private readonly svc: OperationService, private readonly prisma: PrismaService) {}

  private userId(req: FastifyRequest): string {
    return (req as any).userId as string
  }

  private async role(req: FastifyRequest): Promise<string> {
    const user = await this.prisma.user.findUnique({ where: { id: this.userId(req) }, select: { role: true } })
    return user?.role ?? 'member'
  }

  // ===== 권한 스킴 =====
  @Get('projects/:id/permission-scheme')
  async getPermissionScheme(@Param('id') id: string) {
    return this.svc.getPermissionScheme(id)
  }

  @Post('projects/:id/permission-scheme')
  async putPermissionScheme(
    @Req() req: FastifyRequest,
    @Param('id') id: string,
    @Body(new ZodPipe(PermissionSchemeInput)) body: PermissionSchemeInput,
  ) {
    return this.svc.putPermissionScheme(id, await this.role(req), body.rules)
  }

  // ===== 알림 스킴 =====
  @Get('projects/:id/notification-scheme')
  async getNotificationScheme(@Param('id') id: string) {
    return this.svc.getNotificationScheme(id)
  }

  @Post('projects/:id/notification-scheme')
  async putNotificationScheme(@Req() req: FastifyRequest, @Param('id') id: string, @Body() body: any) {
    return this.svc.putNotificationScheme(id, await this.role(req), body?.rules ?? body)
  }

  // ===== 자동화 =====
  @Get('projects/:id/rules')
  async listRules(@Param('id') id: string) {
    return this.svc.listRules(id)
  }

  @Post('projects/:id/rules')
  async createRule(@Req() req: FastifyRequest, @Param('id') id: string, @Body(new ZodPipe(RuleInput)) body: RuleInput) {
    return this.svc.createRule(id, this.userId(req), await this.role(req), body)
  }

  @Patch('projects/:id/rules/:ruleId')
  async updateRule(
    @Req() req: FastifyRequest,
    @Param('id') id: string,
    @Param('ruleId') ruleId: string,
    @Body(new ZodPipe(RulePatch)) body: RulePatch,
  ) {
    return this.svc.updateRule(id, ruleId, this.userId(req), await this.role(req), body)
  }

  @Delete('projects/:id/rules/:ruleId')
  async removeRule(@Req() req: FastifyRequest, @Param('id') id: string, @Param('ruleId') ruleId: string) {
    return this.svc.removeRule(id, ruleId, await this.role(req))
  }

  @Post('rules/:id/dry-run')
  async dryRunRule(@Param('id') id: string) {
    return this.svc.dryRunRule(id)
  }

  @Get('rules/:id/executions')
  async listExecutions(@Param('id') id: string) {
    return this.svc.listExecutions(id)
  }
}
