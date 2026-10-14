import { Module } from '@nestjs/common'
import { APP_GUARD } from '@nestjs/core'
import { AuthService } from './auth.service.js'
import { AuthController, MeController } from './auth.controller.js'
import { AuthGuard } from './auth.guard.js'
import { LlmModule } from '../llm/llm.module.js'
import { AccessTokenService } from './access-token.service.js'
import { AccessTokenController } from './access-token.controller.js'

/**
 * v2 인증 모듈 — 서버 발급 계정 + 세션 토큰.
 *
 * A-18: 팀·계정·역할은 서버 구축 시점에 고정된다.
 * AuthGuard를 전역으로 등록 — `@Public()` 데코레이터로 예외 지정.
 * `LlmModule` 은 내 AI 키 화면(`/api/me/llm-key`) 때문에 들어온다.
 */
@Module({
  imports: [LlmModule],
  controllers: [AuthController, MeController, AccessTokenController],
  providers: [
    AuthService,
    AuthGuard,
    // 바깥 도구(MCP)가 쓰는 개인 토큰 — 세션 토큰과 같은 자리에서 다룬다(검증은 `/api/mcp` 가 한다).
    AccessTokenService,
    { provide: APP_GUARD, useClass: AuthGuard },
  ],
  exports: [AuthService, AuthGuard, AccessTokenService],
})
export class AuthModule {}
