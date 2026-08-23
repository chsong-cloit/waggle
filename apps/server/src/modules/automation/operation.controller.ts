import { Controller, Get, Post, Patch, Delete, Body, Param } from '@nestjs/common'
import { OperationService } from './operation.service.js'

/** 운영 스킴·자동화 컨트롤러 — T-B1~T-B4 */
@Controller('api')
export class OperationController {
  constructor(private readonly svc: OperationService) {}

  // ===== 권한 스킴 =====
  @Get('projects/:id/permission-scheme')
  async getPermissionScheme(@Param('id') id: string) {
    return this.svc.getPermissionScheme(id)
  }

  @Post('projects/:id/permission-scheme')
  async putPermissionScheme(@Param('id') id: string, @Body() body: any) {
    return this.svc.putPermissionScheme(id, body.rules ?? body)
  }

  // ===== 알림 스킴 =====
  @Get('projects/:id/notification-scheme')
  async getNotificationScheme(@Param('id') id: string) {
    return this.svc.getNotificationScheme(id)
  }

  @Post('projects/:id/notification-scheme')
  async putNotificationScheme(@Param('id') id: string, @Body() body: any) {
    return this.svc.putNotificationScheme(id, body.rules ?? body)
  }

  // ===== 자동화 =====
  @Get('projects/:id/rules')
  async listRules(@Param('id') id: string) {
    return this.svc.listRules(id)
  }

  @Post('projects/:id/rules')
  async createRule(@Param('id') id: string, @Body() body: any) {
    return this.svc.createRule(id, body)
  }

  @Patch('projects/:id/rules/:ruleId')
  async updateRule(@Param('id') id: string, @Param('ruleId') ruleId: string, @Body() body: any) {
    return this.svc.updateRule(id, ruleId, body)
  }

  @Delete('projects/:id/rules/:ruleId')
  async removeRule(@Param('id') id: string, @Param('ruleId') ruleId: string) {
    return this.svc.removeRule(id, ruleId)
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
