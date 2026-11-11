import { Body, Controller, Delete, Get, Param, Patch, Post, Req } from '@nestjs/common'
import type { FastifyRequest } from 'fastify'
import { ConventionAccept, ConventionInput } from '@waggle/contracts'
import { ZodPipe } from '../../zod.pipe.js'
import { PrismaService } from '../../prisma.service.js'
import { assertLeadOrAdmin } from '../work/guards.js'
import { ConventionService } from './convention.service.js'

/** 화면이 버튼을 감추는 것은 규칙이 아니다 — 서버가 같은 판정으로 막는다(`work/guards.ts`). */
export const CONVENTION_DENIED = '팀 컨벤션은 팀장, 관리자가 정합니다.'

/**
 * 팀 컨벤션 — 읽기는 누구나(코딩 세션의 정보 판), 적고 받아들이는 것은 팀장·관리자(프로젝트 설정),
 * 후보를 다듬어 내놓는 것은 그 후보의 주인(내 설정).
 */
@Controller('api')
export class ConventionController {
  constructor(
    private readonly conventions: ConventionService,
    private readonly prisma: PrismaService,
  ) {}

  private actor(req: FastifyRequest): string {
    return (req as any).userId as string
  }

  private lead(req: FastifyRequest): Promise<void> {
    return assertLeadOrAdmin(this.prisma, this.actor(req), CONVENTION_DENIED)
  }

  @Get('projects/:projectId/conventions')
  async list(@Req() req: FastifyRequest, @Param('projectId') projectId: string) {
    return this.conventions.list(projectId, this.actor(req))
  }

  @Post('projects/:projectId/conventions')
  async add(
    @Req() req: FastifyRequest,
    @Param('projectId') projectId: string,
    @Body(new ZodPipe(ConventionInput)) body: ConventionInput,
  ) {
    await this.lead(req)
    return this.conventions.add(projectId, this.actor(req), body.rule)
  }

  @Patch('conventions/:id')
  async update(@Req() req: FastifyRequest, @Param('id') id: string, @Body(new ZodPipe(ConventionInput)) body: ConventionInput) {
    await this.lead(req)
    return this.conventions.update(id, this.actor(req), body.rule)
  }

  @Delete('conventions/:id')
  async remove(@Req() req: FastifyRequest, @Param('id') id: string) {
    await this.lead(req)
    return this.conventions.remove(id, this.actor(req))
  }

  // ── 후보 ──

  /** 내가 여러 세션에서 되풀이한 정정 — 나만 본다. */
  @Get('me/convention-candidates')
  async mine(@Req() req: FastifyRequest) {
    return this.conventions.mine(this.actor(req))
  }

  @Post('convention-candidates/:id/propose')
  async propose(@Req() req: FastifyRequest, @Param('id') id: string, @Body(new ZodPipe(ConventionInput)) body: ConventionInput) {
    return this.conventions.propose(id, this.actor(req), body.rule)
  }

  @Post('convention-candidates/:id/dismiss')
  async dismiss(@Req() req: FastifyRequest, @Param('id') id: string) {
    return this.conventions.dismiss(id, this.actor(req))
  }

  @Post('convention-candidates/:id/accept')
  async accept(@Req() req: FastifyRequest, @Param('id') id: string, @Body(new ZodPipe(ConventionAccept)) body: ConventionAccept) {
    await this.lead(req)
    return this.conventions.accept(id, this.actor(req), body.rule)
  }

  @Post('convention-candidates/:id/decline')
  async decline(@Req() req: FastifyRequest, @Param('id') id: string) {
    await this.lead(req)
    return this.conventions.decline(id, this.actor(req))
  }
}
