import { Controller, Get, Global, Module, Req, UseGuards } from '@nestjs/common'
import { loadConfig } from '../../config.js'
import { AuthGuard, type AuthedRequest } from './auth.guard.js'
import { TokenVerifier, type Principal } from './token-verifier.js'

@Controller('api')
class IdentityController {
  /** 헬스 체크는 공개 — 컨테이너 오케스트레이션이 인증 없이 찔러야 한다. */
  @Get('health')
  health(): { status: 'ok' } {
    return { status: 'ok' }
  }

  /**
   * 세션 확인 엔드포인트. **여기서 로그인시키지 않는다** — 이미 발급된 토큰이
   * 누구인지 되돌려줄 뿐이다. 자격 증명은 Keycloak 만 다룬다(AD-12).
   */
  @Get('me')
  @UseGuards(AuthGuard)
  me(@Req() req: AuthedRequest): Principal {
    return req.principal as Principal
  }
}

/**
 * identity — 리소스 서버의 토큰 검증(AD-12).
 *
 * 모든 서피스의 컨트롤러가 `AuthGuard` 를 쓰므로 `@Global` 로 둔다. 접근면(SPA·데스크톱·
 * MCP 클라이언트)마다 다른 인증 체계를 만들지 않는다는 계약의 코드 층위 표현이다.
 */
@Global()
@Module({
  controllers: [IdentityController],
  providers: [
    AuthGuard,
    { provide: TokenVerifier, useFactory: () => new TokenVerifier(loadConfig()) },
  ],
  exports: [AuthGuard, TokenVerifier],
})
export class IdentityModule {}
