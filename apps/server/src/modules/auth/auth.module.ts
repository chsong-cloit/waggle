import { Module } from '@nestjs/common'
import { APP_GUARD } from '@nestjs/core'
import { AuthService } from './auth.service.js'
import { AuthController, MeController } from './auth.controller.js'
import { AuthGuard } from './auth.guard.js'
import { LlmModule } from '../llm/llm.module.js'

/**
 * v2 인증 모듈 — 서버 발급 계정 + 세션 토큰.
 *
 * A-18: 팀·계정·역할은 서버 구축 시점에 고정된다.
 * AuthGuard를 전역으로 등록 — `@Public()` 데코레이터로 예외 지정.
 * `LlmModule` 은 내 AI 키 화면(`/api/me/llm-key`) 때문에 들어온다.
 */
@Module({
  imports: [LlmModule],
  controllers: [AuthController, MeController],
  providers: [
    AuthService,
    AuthGuard,
    { provide: APP_GUARD, useClass: AuthGuard },
  ],
  exports: [AuthService, AuthGuard],
})
export class AuthModule {}
