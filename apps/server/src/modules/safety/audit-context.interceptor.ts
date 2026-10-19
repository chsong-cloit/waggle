import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common'
import type { Observable } from 'rxjs'
import { withRequestActor } from './audit.js'

/**
 * 요청마다 «지금 누른 사람» 을 감사 기록부에 담는다 — 전역 인터셉터(`SafetyModule`).
 *
 * 인증 가드(`AuthGuard`)가 끝난 뒤에 돈다 — `req.userId` 는 이미 앉아 있다. `@Public()` 길
 * (로그인·초대 수락·바깥 도구 `/api/mcp`)은 비어 있다: 거기서 적는 쪽은 행위자를 직접 준다.
 *
 * 핸들러는 `next.handle()` 안에서 돌고, Nest 는 그 경계에서 비동기 문맥을 이어 준다
 * (`InterceptorsConsumer` 의 `AsyncResource.bind`) — 그래서 서비스 깊은 곳의 `await` 뒤에서도 같은 값을 본다.
 */
@Injectable()
export class AuditContextInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') return next.handle()
    const userId = (context.switchToHttp().getRequest() as { userId?: unknown }).userId
    return withRequestActor(typeof userId === 'string' && userId ? userId : null, () => next.handle())
  }
}
