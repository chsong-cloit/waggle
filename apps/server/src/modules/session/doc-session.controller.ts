import { Controller, Get, Post, Body, Param, Req, Query } from '@nestjs/common'
import type { FastifyRequest } from 'fastify'
import { DocSessionService } from './doc-session.service.js'

/** 문서 세션 컨트롤러 — T-71~T-72 */
@Controller('api/doc-sessions')
export class DocSessionController {
  constructor(private readonly sessions: DocSessionService) {}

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

  /** 도는 턴을 멈춘다 — 코딩 세션과 같은 모양. */
  @Post(':id/turns/:turnId/cancel')
  async cancelTurn(@Req() req: FastifyRequest, @Param('id') id: string, @Param('turnId') turnId: string) {
    return this.sessions.cancelTurn(id, turnId, (req as any).userId as string)
  }

  @Post(':id/close')
  async close(@Req() req: FastifyRequest, @Param('id') id: string) {
    return this.sessions.close(id, (req as any).userId as string)
  }
}
