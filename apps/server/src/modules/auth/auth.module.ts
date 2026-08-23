import { Module } from '@nestjs/common'
import { APP_GUARD } from '@nestjs/core'
import { AuthService } from './auth.service.js'
import { AuthController, MeController } from './auth.controller.js'
import { AuthGuard } from './auth.guard.js'

/**
 * v2 인증 모듈 — 서버 발급 계정 + 세션 토큰.
 *
 * A-18: 팀·계정·역할은 서버 구축 시점에 고정된다.
 * AuthGuard를 전역으로 등록 — `@Public()` 데코레이터로 예외 지정.
 */
@Module({
  controllers: [AuthController, MeController],
  providers: [
    AuthService,
    AuthGuard,
    { provide: APP_GUARD, useClass: AuthGuard },
  ],
  exports: [AuthService, AuthGuard],
})
export class AuthModule {}
