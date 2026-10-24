import { Controller, Get, Post, Patch, Delete, Body, Param, Query, Req } from '@nestjs/common'
import type { FastifyRequest } from 'fastify'
import { CalendarService } from './calendar.service.js'

/** 캘린더 컨트롤러 — T-C1~T-C3 */
@Controller('api')
export class CalendarController {
  constructor(private readonly svc: CalendarService) {}

  @Get('calendar')
  async list(@Req() req: FastifyRequest, @Query('from') from?: string, @Query('to') to?: string) {
    return this.svc.list({ from, to, userId: (req as any).userId as string })
  }

  @Post('calendar/events')
  async createEvent(@Req() req: FastifyRequest, @Body() body: any) {
    return this.svc.createEvent(body, (req as any).userId as string)
  }

  /** 만든 사람 · 팀장 · 관리자만 — 아니면 403 (`CalendarService.canEditEvent`) */
  @Patch('calendar/events/:id')
  async updateEvent(@Req() req: FastifyRequest, @Param('id') id: string, @Body() body: any) {
    return this.svc.updateEvent(id, body ?? {}, (req as any).userId as string)
  }

  @Delete('calendar/events/:id')
  async removeEvent(@Req() req: FastifyRequest, @Param('id') id: string) {
    return this.svc.removeEvent(id, (req as any).userId as string)
  }

  // ===== P8: 캘린더 추가 =====

  @Post('calendar/events/:id/links')
  async linkEvent(@Req() req: FastifyRequest, @Param('id') id: string, @Body() body: { issueId: string }) {
    return this.svc.linkIssue(id, body?.issueId, (req as any).userId as string)
  }

}
