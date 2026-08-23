import { Controller, Get, Post, Patch, Delete, Body, Param } from '@nestjs/common'
import { BoardAdvancedService } from './board-advanced.service.js'

/** 보드 고도화 컨트롤러 — T-81~T-88 */
@Controller('api')
export class BoardAdvancedController {
  constructor(private readonly svc: BoardAdvancedService) {}

  @Get('projects/:id/custom-fields')
  async listCustomFields(@Param('id') id: string) {
    return this.svc.listCustomFields(id)
  }

  @Post('projects/:id/custom-fields')
  async createCustomField(@Param('id') id: string, @Body() body: any) {
    return this.svc.createCustomField(id, body)
  }

  @Patch('projects/:id/custom-fields/:fieldId')
  async updateCustomField(@Param('id') id: string, @Param('fieldId') fieldId: string, @Body() body: any) {
    return this.svc.updateCustomField(id, fieldId, body)
  }

  @Delete('projects/:id/custom-fields/:fieldId')
  async removeCustomField(@Param('id') id: string, @Param('fieldId') fieldId: string) {
    return this.svc.removeCustomField(id, fieldId)
  }

  @Patch('issues/:id/custom-fields')
  async setCustomValue(@Param('id') id: string, @Body() body: { fieldId: string; value: unknown }) {
    return this.svc.setCustomValue(id, body.fieldId, body.value)
  }

  @Get('issues/:id/custom-fields')
  async getCustomValues(@Param('id') id: string) {
    return this.svc.getCustomValues(id)
  }
}
