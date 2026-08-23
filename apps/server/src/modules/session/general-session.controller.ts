import { Controller, Get, Post, Body, Param, Req, Query } from '@nestjs/common'
import type { FastifyRequest } from 'fastify'
import { GeneralSessionService } from './general-session.service.js'

/** 일반 세션 컨트롤러 — T-71~T-72 */
@Controller('api/general-sessions')
export class GeneralSessionController {
  constructor(private readonly sessions: GeneralSessionService) {}

  @Post()
  async create(@Req() req: FastifyRequest, @Body() body: { epicId: string; title?: string }) {
    return this.sessions.create((req as any).userId as string, body)
  }

  @Get()
  async list(@Req() req: FastifyRequest, @Query('kind') kind?: string) {
    return this.sessions.list((req as any).userId as string, kind)
  }

  @Get(':id')
  async get(@Req() req: FastifyRequest, @Param('id') id: string) {
    return this.sessions.get(id, (req as any).userId as string)
  }

  @Post(':id/turns')
  async createTurn(@Req() req: FastifyRequest, @Param('id') id: string, @Body() body: { input: string }) {
    return this.sessions.createTurn(id, (req as any).userId as string, body.input)
  }

  @Post(':id/close')
  async close(@Req() req: FastifyRequest, @Param('id') id: string) {
    return this.sessions.close(id, (req as any).userId as string)
  }
}
