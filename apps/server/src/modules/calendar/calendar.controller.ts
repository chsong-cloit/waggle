import { Controller, Get, Post, Patch, Delete, Body, Param, Query, Req } from '@nestjs/common'
import type { FastifyRequest } from 'fastify'
import { CalendarService } from './calendar.service.js'

/** 캘린더 컨트롤러 — T-C1~T-C3 */
@Controller('api')
export class CalendarController {
  constructor(private readonly svc: CalendarService) {}

  @Get('calendar')
  async list(@Query('from') from?: string, @Query('to') to?: string) {
    return this.svc.list({ from, to })
  }

  @Post('calendar/events')
  async createEvent(@Req() req: FastifyRequest, @Body() body: any) {
    return this.svc.createEvent(body, (req as any).userId as string)
  }

  @Patch('calendar/events/:id')
  async updateEvent(@Param('id') id: string, @Body() body: any) {
    return this.svc.updateEvent(id, body ?? {})
  }

  @Delete('calendar/events/:id')
  async removeEvent(@Param('id') id: string) {
    return this.svc.removeEvent(id)
  }

  // ===== P8: 캘린더 추가 =====

  @Post('calendar/events/:id/links')
  async linkEvent(@Param('id') id: string, @Body() body: { issueId: string }) {
    return this.svc.linkIssue(id, body?.issueId)
  }

}
