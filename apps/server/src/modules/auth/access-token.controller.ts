import { Body, Controller, Delete, Get, Param, Post, Req } from '@nestjs/common'
import type { FastifyRequest } from 'fastify'
import { AccessTokenInput } from '@waggle/contracts'
import { ZodPipe } from '../../zod.pipe.js'
import { AccessTokenService } from './access-token.service.js'

/**
 * 내 개인 접근 토큰 — 「내 설정 › 외부 도구 연결」.
 *
 * 본인 것만 다룬다. 관리자도 남의 토큰을 보거나 만들지 못한다 — 토큰은 그 사람 이름으로
 * 문서를 쓰는 열쇠라, 남이 만들 수 있으면 남의 이름으로 쓰는 길이 된다.
 */
@Controller('api')
export class AccessTokenController {
  constructor(private readonly tokens: AccessTokenService) {}

  @Get('me/access-tokens')
  async list(@Req() req: FastifyRequest) {
    return this.tokens.list((req as any).userId as string)
  }

  @Post('me/access-tokens')
  async create(@Req() req: FastifyRequest, @Body(new ZodPipe(AccessTokenInput)) body: AccessTokenInput) {
    return this.tokens.create((req as any).userId as string, body)
  }

  @Delete('me/access-tokens/:id')
  async revoke(@Req() req: FastifyRequest, @Param('id') id: string) {
    return this.tokens.revoke((req as any).userId as string, id)
  }
}
