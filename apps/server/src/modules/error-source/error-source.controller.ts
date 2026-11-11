import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Req, type RawBodyRequest } from '@nestjs/common'
import type { FastifyRequest } from 'fastify'
import { ErrorSecretInput, ErrorSourceInput, ErrorSourcePatch } from '@waggle/contracts'
import { ZodPipe } from '../../zod.pipe.js'
import { PrismaService } from '../../prisma.service.js'
import { Public } from '../auth/public.decorator.js'
import { assertLeadOrAdmin } from '../work/guards.js'
import { ErrorSourceService } from './error-source.service.js'

/** 화면이 버튼을 감추는 것은 규칙이 아니다 — 서버가 같은 판정으로 막는다(`work/guards.ts`). */
export const ERROR_SOURCE_DENIED = '오류 추적 도구는 팀장, 관리자가 연결합니다.'

/**
 * 오류 추적 연동 — 연결은 프로젝트 설정(팀장·관리자), 이슈가 된 오류는 이슈 한 장(누구나).
 *
 * 목록도 팀장·관리자만 본다 — 웹훅 주소가 내려간다. 이슈 쪽(`errors`)은 연결의 속을 드러내지 않는다.
 */
@Controller('api')
export class ErrorSourceController {
  constructor(
    private readonly sources: ErrorSourceService,
    private readonly prisma: PrismaService,
  ) {}

  private actor(req: FastifyRequest): string {
    return (req as any).userId as string
  }

  private lead(req: FastifyRequest): Promise<void> {
    return assertLeadOrAdmin(this.prisma, this.actor(req), ERROR_SOURCE_DENIED)
  }

  @Get('projects/:projectId/error-sources')
  async list(@Req() req: FastifyRequest, @Param('projectId') projectId: string) {
    await this.lead(req)
    return this.sources.list(projectId)
  }

  @Post('projects/:projectId/error-sources')
  async create(
    @Req() req: FastifyRequest,
    @Param('projectId') projectId: string,
    @Body(new ZodPipe(ErrorSourceInput)) body: ErrorSourceInput,
  ) {
    await this.lead(req)
    return this.sources.create(projectId, this.actor(req), body)
  }

  @Patch('error-sources/:id')
  async update(@Req() req: FastifyRequest, @Param('id') id: string, @Body(new ZodPipe(ErrorSourcePatch)) body: ErrorSourcePatch) {
    await this.lead(req)
    return this.sources.update(id, this.actor(req), body)
  }

  @Delete('error-sources/:id')
  async remove(@Req() req: FastifyRequest, @Param('id') id: string) {
    await this.lead(req)
    return this.sources.remove(id, this.actor(req))
  }

  /** 웹훅 비밀 값 바꾸기 — 직접 보내기는 새 값이 이 응답에만 있고, Sentry 는 넣은 값을 쓴다. */
  @Post('error-sources/:id/hook-secret')
  async rotate(@Req() req: FastifyRequest, @Param('id') id: string, @Body(new ZodPipe(ErrorSecretInput)) body: ErrorSecretInput) {
    await this.lead(req)
    return this.sources.rotateSecret(id, this.actor(req), body.secret)
  }

  /** 이슈 한 장의 «오류» 절. */
  @Get('issues/:id/errors')
  async issueErrors(@Param('id') id: string) {
    return this.sources.issueErrors(id)
  }
}

/**
 * `/api/hooks/errors/:hookId` — **오류 추적 도구가 부르는 자리.**
 *
 * 전역 가드는 로그인 세션 토큰만 받는데, 부르는 것은 사람이 아니라 도구다. 그래서 `@Public()` 으로 비켜 두고
 * 연결마다 다른 비밀 값으로 **서명을 본다**(`ErrorSourceService.receive`). 서명은 받은 바이트 그대로에 대해 본다 —
 * api 가 원문 본문을 남겨 둔다(`entry/api.ts` 의 `rawBody`).
 */
@Controller('api/hooks/errors')
export class ErrorHookController {
  constructor(private readonly sources: ErrorSourceService) {}

  @Public()
  @Post(':hookId')
  @HttpCode(200)
  async receive(@Req() req: RawBodyRequest<FastifyRequest>, @Param('hookId') hookId: string, @Body() body: unknown) {
    return this.sources.receive(hookId, req.headers, req.rawBody, body)
  }
}
