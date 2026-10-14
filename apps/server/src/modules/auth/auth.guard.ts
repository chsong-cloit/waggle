import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common'
import { Reflector } from '@nestjs/core'
import type { FastifyRequest } from 'fastify'
import { AuthService } from './auth.service.js'
import { IS_PUBLIC } from './public.decorator.js'

/**
 * 인증 가드 — 미인증 401 + `session_expired` 코드(R-9).
 *
 * 전역 가드로 등록된다 — `@Public()` 데코레이터가 붙은 엔드포인트만 예외.
 * 이 가드는 인증(«누구인가»)만 판정하고, 권한(«무엇을 할 수 있나»)은 각 컨트롤러에서
 * `permissions[]` 기반으로 판정한다.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly auth: AuthService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [
      context.getHandler(),
      context.getClass(),
    ])
    if (isPublic) return true

    const req = context.switchToHttp().getRequest<FastifyRequest>()
    const token = extractToken(req)
    if (!token) {
      throw new UnauthorizedException({
        code: 'session_expired',
        message: '세션이 만료되어 다시 로그인해야 합니다.',
      })
    }

    const session = await this.auth.verifySession(token)
    if (!session) {
      throw new UnauthorizedException({
        code: 'session_expired',
        message: '세션이 만료되어 다시 로그인해야 합니다.',
      })
    }

    // 요청 컨텍스트에 사용자 정보 주입 — 컨트롤러에서 `req.user`로 접근
    ;(req as any).user = session.user
    ;(req as any).userId = session.userId
    return true
  }
}

/** `Authorization: Bearer …` 의 토큰. 가드와 같은 규칙으로 읽어야 하는 곳(스트림 재검증)이 쓴다. */
export function extractToken(req: FastifyRequest): string | null {
  const auth = req.headers.authorization
  if (!auth?.startsWith('Bearer ')) return null
  return auth.slice(7)
}
