import {
  CanActivate,
  ExecutionContext,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common'
import type { FastifyRequest } from 'fastify'
import { TokenVerifier, type Principal } from './token-verifier.js'

export interface AuthedRequest extends FastifyRequest {
  principal?: Principal
}

/**
 * Bearer 토큰 가드. 통과하면 요청에 `principal` 이 실린다.
 *
 * 실패는 RFC 9457 problem+json 으로 나간다(컨벤션). 실패 사유를 클라이언트에
 * 자세히 흘리지 않는다 — 로그에만 남긴다.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(@Inject(TokenVerifier) private readonly verifier: TokenVerifier) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<AuthedRequest>()
    const header = req.headers.authorization

    if (!header?.startsWith('Bearer ')) {
      throw new UnauthorizedException('인증이 필요합니다')
    }

    try {
      req.principal = await this.verifier.verify(header.slice('Bearer '.length))
      return true
    } catch (error) {
      req.log?.warn({ err: error }, 'token verification failed')
      throw new UnauthorizedException('토큰이 유효하지 않습니다')
    }
  }
}
