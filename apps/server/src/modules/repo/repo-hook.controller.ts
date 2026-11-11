import { Body, Controller, HttpCode, Param, Post, Req, type RawBodyRequest } from '@nestjs/common'
import type { FastifyRequest } from 'fastify'
import { Public } from '../auth/public.decorator.js'
import { RepoSyncService } from './repo-sync.service.js'

/**
 * `/api/hooks/repo/:hookId` — **코드 저장소 호스트가 부르는 자리.**
 *
 * 왜 `@Public()` 인가: 전역 가드는 로그인 세션 토큰만 받는데, 부르는 것은 사람이 아니라 GitHub · GitLab 이다.
 * 대신 연결마다 다른 비밀 값으로 **서명을 본다**(`RepoSyncService.receive`) — GitHub 은 본문의 HMAC,
 * GitLab 은 머리의 토큰. 주소의 `hookId` 는 추측할 수 없는 값이고 연결 id 와 다르다.
 *
 * 서명은 **받은 바이트 그대로**에 대해 본다. 그래서 api 는 원문 본문을 남겨 둔다(`entry/api.ts` 의 `rawBody`) —
 * 파싱한 JSON 을 다시 글자로 만들면 빈칸·키 차례가 달라 서명이 맞지 않는다.
 */
@Controller('api/hooks/repo')
export class RepoHookController {
  constructor(private readonly sync: RepoSyncService) {}

  @Public()
  @Post(':hookId')
  @HttpCode(200)
  async receive(@Req() req: RawBodyRequest<FastifyRequest>, @Param('hookId') hookId: string, @Body() body: unknown) {
    return this.sync.receive(hookId, req.headers, req.rawBody, body)
  }
}
