import { Body, Controller, Delete, Get, Param, Patch, Post, Req } from '@nestjs/common'
import type { FastifyRequest } from 'fastify'
import { MessengerChannelInput, MessengerChannelPatch } from '@waggle/contracts'
import { ZodPipe } from '../../zod.pipe.js'
import { PrismaService } from '../../prisma.service.js'
import { assertLeadOrAdmin } from '../work/guards.js'
import { MessengerService } from './messenger.service.js'

/** 화면이 버튼을 감추는 것은 규칙이 아니다 — 서버가 같은 판정으로 막는다(`work/guards.ts`). */
export const MESSENGER_DENIED = '채팅방은 팀장, 관리자가 연결합니다.'

/**
 * 메신저 연동 — 프로젝트 설정 «알림» 탭의 «채팅방으로 보내기»(팀장·관리자).
 *
 * 목록도 팀장·관리자만 본다 — 주소의 흔적(호스트 · 끝 네 글자)이 내려간다.
 * 팀원이 스탠드업을 보낼 채팅방 이름은 스탠드업 쪽(`GET /api/me/standup`)이 따로 준다.
 */
@Controller('api')
export class MessengerController {
  constructor(
    private readonly messenger: MessengerService,
    private readonly prisma: PrismaService,
  ) {}

  private actor(req: FastifyRequest): string {
    return (req as any).userId as string
  }

  private lead(req: FastifyRequest): Promise<void> {
    return assertLeadOrAdmin(this.prisma, this.actor(req), MESSENGER_DENIED)
  }

  @Get('projects/:projectId/messenger-channels')
  async list(@Req() req: FastifyRequest, @Param('projectId') projectId: string) {
    await this.lead(req)
    return this.messenger.list(projectId)
  }

  @Post('projects/:projectId/messenger-channels')
  async create(
    @Req() req: FastifyRequest,
    @Param('projectId') projectId: string,
    @Body(new ZodPipe(MessengerChannelInput)) body: MessengerChannelInput,
  ) {
    await this.lead(req)
    return this.messenger.create(projectId, this.actor(req), body)
  }

  @Patch('messenger-channels/:id')
  async update(@Req() req: FastifyRequest, @Param('id') id: string, @Body(new ZodPipe(MessengerChannelPatch)) body: MessengerChannelPatch) {
    await this.lead(req)
    return this.messenger.update(id, this.actor(req), body)
  }

  @Delete('messenger-channels/:id')
  async remove(@Req() req: FastifyRequest, @Param('id') id: string) {
    await this.lead(req)
    return this.messenger.remove(id, this.actor(req))
  }

  /** 시험 메시지 — 채팅방이 받았는지를 그 자리에서 답한다. */
  @Post('messenger-channels/:id/test')
  async test(@Req() req: FastifyRequest, @Param('id') id: string) {
    await this.lead(req)
    return this.messenger.test(id)
  }
}
